/**
 * BT Upload folder/file selection validation (before upload starts).
 */

import {
  buildGeneratedUploadPlan,
  dbPlotType,
  getBaseName,
  getExtension,
} from "./uploadClassification.js";

/**
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
export function validateBtFolderStructure(fileItems) {
  if (!fileItems?.length) {
    return {
      ok: false,
      summary: "No files found in this folder.",
      plottableCsv: 0,
      plottableExcel: 0,
      csvFiles: 0,
    };
  }

  const plan = buildGeneratedUploadPlan(fileItems);
  let plottableCsv = 0;
  let plottableExcel = 0;
  let csvFiles = 0;

  for (const { relativePath } of fileItems) {
    if (getExtension(getBaseName(relativePath)) === ".csv") csvFiles += 1;
  }

  for (const row of plan.uploadItems) {
    const plotType = dbPlotType(row.generatedPath);
    if (plotType === "csv") plottableCsv += 1;
    else if (plotType === "excel") plottableExcel += 1;
  }

  if (csvFiles === 0 && plottableExcel === 0) {
    return {
      ok: false,
      summary:
        "This folder has no CSV files. BT Upload needs manual-count CSV files (for example Cars, Bikes, Buses).",
      plottableCsv,
      plottableExcel,
      csvFiles,
    };
  }

  if (plottableCsv === 0 && plottableExcel === 0) {
    return {
      ok: false,
      summary:
        'No recognizable manual-count CSV files. Names should include the count type and location, e.g. "26-430064 Cars-001.csv". Other files alone (images, WTD, etc.) are not enough.',
      plottableCsv,
      plottableExcel,
      csvFiles,
    };
  }

  return {
    ok: true,
    summary: null,
    plottableCsv,
    plottableExcel,
    csvFiles,
    plan,
  };
}

/** @param {import("./uploadClassification.js").FileItem[]} fileItems */
export function plottableCsvUploadRows(fileItems) {
  const plan = buildGeneratedUploadPlan(fileItems);
  return plan.uploadItems.filter((row) => dbPlotType(row.generatedPath) === "csv");
}

const MAX_VALIDATE_FILES = 24;
const MAX_BYTES_PER_FILE = 5 * 1024 * 1024;

/**
 * @param {File} file
 * @param {number} maxBytes
 */
export async function readFileBase64Limited(file, maxBytes = MAX_BYTES_PER_FILE) {
  const slice = file.size > maxBytes ? file.slice(0, maxBytes) : file;
  const buffer = await slice.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Build payload for POST /api/upload/validate-csvs (capped file count/size).
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
export async function buildCsvValidationPayload(fileItems) {
  const rows = plottableCsvUploadRows(fileItems).slice(0, MAX_VALIDATE_FILES);
  const items = [];
  for (const row of rows) {
    items.push({
      object_name: row.generatedPath,
      content_b64: await readFileBase64Limited(row.file),
      truncated: row.file.size > MAX_BYTES_PER_FILE,
    });
  }
  return items;
}

/**
 * @param {{ results?: { object_name: string; ok: boolean; errors: string[] }[] }} data
 */
export function formatCsvValidationAlert(data) {
  const bad = (data?.results || []).filter((r) => !r.ok);
  if (!bad.length) return null;
  const lines = bad.slice(0, 5).map((r) => {
    const name = r.object_name.split("/").pop();
    const err = (r.errors || [])[0] || "Invalid CSV";
    return `${name}: ${err}`;
  });
  const more = bad.length > 5 ? ` (+${bad.length - 5} more)` : "";
  return {
    summary: `${bad.length} manual-count CSV file(s) failed validation.${more}`,
    technical: lines.join("\n"),
  };
}
