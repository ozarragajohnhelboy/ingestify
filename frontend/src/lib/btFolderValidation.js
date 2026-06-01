/**
 * BT Upload folder/file selection validation (before upload starts).
 */

import {
  btDbPlotType,
  buildBtGeneratedUploadPlan,
  getBaseName,
  getExtension,
} from "./uploadClassification.js";
import { validateUploadCsvs } from "../api/upload.js";

/** Video extensions not allowed in BT Upload folder selection. */
const BLOCKED_VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".avi",
  ".mkv",
  ".webm",
  ".wmv",
  ".flv",
  ".m4v",
  ".mpeg",
  ".mpg",
  ".3gp",
  ".ogv",
  ".ts",
  ".mts",
  ".m2ts",
  ".f4v",
  ".asf",
]);

/** Audio / music extensions not allowed in BT Upload folder selection. */
const BLOCKED_AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".flac",
  ".aac",
  ".ogg",
  ".oga",
  ".wma",
  ".m4a",
  ".opus",
  ".aiff",
  ".aif",
  ".mid",
  ".midi",
  ".ape",
  ".wv",
  ".weba",
  ".caf",
]);

/**
 * File types present in a standard BT project upload (reference: 26-450017).
 * Only these extensions are accepted when selecting a folder.
 */
export const BT_ALLOWED_EXTENSIONS = [
  ".csv",
  ".jpg",
  ".jpeg",
  ".kmz",
  ".pdf",
  ".png",
  ".txt",
  ".xls",
  ".xlsm",
  ".xlsx",
  ".zraw",
  ".zip",
];

const BT_ALLOWED_EXTENSION_SET = new Set(BT_ALLOWED_EXTENSIONS);

/**
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
export function findDisallowedBtFileTypes(fileItems) {
  if (!fileItems?.length) return [];
  const out = [];
  for (const item of fileItems) {
    const relativePath = item.relativePath || item.file?.name || "";
    const fileName = getBaseName(relativePath);
    const ext = getExtension(fileName);
    if (BT_ALLOWED_EXTENSION_SET.has(ext)) continue;
    out.push({
      relativePath,
      fileName,
      extension: ext || "(no extension)",
    });
  }
  return out;
}

function formatExtensionCounts(items) {
  const counts = new Map();
  for (const item of items) {
    const key = item.extension;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([ext, count]) => `${ext} (${count})`)
    .join(", ");
}

function formatDisallowedFileTypesAlert(disallowed) {
  const preview = disallowed
    .slice(0, 8)
    .map((f) => f.relativePath)
    .join("\n");
  const more = disallowed.length > 8 ? `\n(+${disallowed.length - 8} more)` : "";
  const allowed = BT_ALLOWED_EXTENSIONS.join(", ");
  return {
    summary: `BT Upload does not accept unsupported file types (${formatExtensionCounts(disallowed)}). Only these types are allowed: ${allowed}. Remove the unsupported files from this folder and try again.`,
    technical: `${preview}${more}`,
    disallowedCount: disallowed.length,
  };
}

/**
 * @param {import("./uploadClassification.js").FileItem} item
 * @returns {"video" | "audio" | null}
 */
export function blockedMediaKind(item) {
  const name = getBaseName(item.relativePath || item.file?.name || "");
  const ext = getExtension(name);
  if (BLOCKED_VIDEO_EXTENSIONS.has(ext)) return "video";
  if (BLOCKED_AUDIO_EXTENSIONS.has(ext)) return "audio";

  const mime = String(item.file?.type || "").toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";

  return null;
}

/**
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
export function findBlockedMediaInSelection(fileItems) {
  if (!fileItems?.length) return [];
  return fileItems
    .map((item) => {
      const kind = blockedMediaKind(item);
      if (!kind) return null;
      return {
        kind,
        relativePath: item.relativePath || item.file?.name || "",
        fileName: getBaseName(item.relativePath || item.file?.name || ""),
      };
    })
    .filter(Boolean);
}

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

  const disallowed = findDisallowedBtFileTypes(fileItems);
  if (disallowed.length > 0) {
    return {
      ok: false,
      ...formatDisallowedFileTypesAlert(disallowed),
      plottableCsv: 0,
      plottableExcel: 0,
      csvFiles: 0,
    };
  }

  const blockedMedia = findBlockedMediaInSelection(fileItems);
  if (blockedMedia.length > 0) {
    const videoCount = blockedMedia.filter((f) => f.kind === "video").length;
    const audioCount = blockedMedia.filter((f) => f.kind === "audio").length;
    const parts = [];
    if (videoCount) parts.push(`${videoCount} video`);
    if (audioCount) parts.push(`${audioCount} audio`);
    const preview = blockedMedia
      .slice(0, 6)
      .map((f) => f.relativePath)
      .join("\n");
    const more = blockedMedia.length > 6 ? `\n(+${blockedMedia.length - 6} more)` : "";
    return {
      ok: false,
      summary: `BT Upload does not accept video or audio files (${parts.join(", ")}). Remove files such as .mp4, .mov, .mp3, .wav, etc. from this folder and try again.`,
      technical: `${preview}${more}`,
      plottableCsv: 0,
      plottableExcel: 0,
      csvFiles: 0,
      blockedMediaCount: blockedMedia.length,
    };
  }

  const plan = buildBtGeneratedUploadPlan(fileItems);
  let plottableCsv = 0;
  let plottableExcel = 0;
  let csvFiles = 0;

  for (const { relativePath } of fileItems) {
    if (getExtension(getBaseName(relativePath)) === ".csv") csvFiles += 1;
  }

  for (const row of plan.uploadItems) {
    const plotType = btDbPlotType(row.generatedPath);
    if (plotType === "csv") plottableCsv += 1;
    else if (plotType === "excel") plottableExcel += 1;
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
  const plan = buildBtGeneratedUploadPlan(fileItems);
  return plan.uploadItems.filter((row) => btDbPlotType(row.generatedPath) === "csv");
}

const MAX_VALIDATE_FILES = 24;
const MAX_BYTES_PER_FILE = 5 * 1024 * 1024;
const LOCAL_READ_MAX_BYTES = MAX_BYTES_PER_FILE;

/**
 * Quick client-side checks before server parse (empty, binary, unreadable UTF-8).
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @returns {Promise<{ label: string; error: string }[]>}
 */
export async function validatePlottableCsvsLocally(fileItems) {
  const rows = plottableCsvUploadRows(fileItems);
  const failures = [];

  for (const row of rows) {
    const label =
      getBaseName(row.relativePath || "") ||
      getBaseName(row.generatedPath || "") ||
      row.generatedPath ||
      "CSV file";
    const file = row.file;
    if (!file || file.size === 0) {
      failures.push({ label, error: "File is empty." });
      continue;
    }

    const readLen = Math.min(file.size, LOCAL_READ_MAX_BYTES);
    const bytes = new Uint8Array(await file.slice(0, readLen).arrayBuffer());

    if (bytes.includes(0)) {
      failures.push({ label, error: "Corrupted or invalid CSV (binary content detected)." });
      continue;
    }

    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      failures.push({ label, error: "Corrupted or unreadable CSV (not valid UTF-8 text)." });
      continue;
    }

    if (!text.trim()) {
      failures.push({ label, error: "File is empty." });
      continue;
    }

    if (file.size <= LOCAL_READ_MAX_BYTES) {
      const lines = text.replace(/\r\n/g, "\n").split("\n");
      let seenTime = false;
      let dataRows = 0;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const firstCell = trimmed.split(",")[0].replace(/^"|"$/g, "").trim().toUpperCase();
        if (firstCell === "TIME") {
          seenTime = true;
          continue;
        }
        if (seenTime) dataRows += 1;
      }
      if (!seenTime) {
        failures.push({ label, error: "Invalid CSV format (missing TIME row)." });
      } else if (dataRows === 0) {
        failures.push({
          label,
          error: "No count data in file (empty after header or no data rows).",
        });
      }
    }
  }

  return failures;
}

/**
 * @param {{ label: string; error: string }[]} failures
 */
export function formatLocalCsvValidationAlert(failures) {
  if (!failures.length) return null;
  const lines = failures.slice(0, 5).map((f) => `${f.label}: ${f.error}`);
  const more = failures.length > 5 ? ` (+${failures.length - 5} more)` : "";
  return {
    summary: `${failures.length} manual-count CSV file(s) are empty or corrupted.${more}`,
    technical: lines.join("\n"),
  };
}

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
/**
 * @param {ReturnType<typeof plottableCsvUploadRows>} rows
 */
export async function buildCsvValidationPayloadFromRows(rows) {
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

/** @param {import("./uploadClassification.js").FileItem[]} fileItems */
export async function buildCsvValidationPayload(fileItems) {
  return buildCsvValidationPayloadFromRows(
    plottableCsvUploadRows(fileItems).slice(0, MAX_VALIDATE_FILES)
  );
}

/**
 * Validate every plottable manual-count CSV (batched API calls).
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {string | undefined} requestId
 */
export async function validateAllPlottableCsvs(fileItems, requestId) {
  const rows = plottableCsvUploadRows(fileItems);
  const allResults = [];

  for (let offset = 0; offset < rows.length; offset += MAX_VALIDATE_FILES) {
    const batch = rows.slice(offset, offset + MAX_VALIDATE_FILES);
    const items = await buildCsvValidationPayloadFromRows(batch);
    if (!items.length) continue;
    const data = await validateUploadCsvs(items, requestId);
    allResults.push(...(data?.results || []));
  }

  return { results: allResults };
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
    summary: `${bad.length} manual-count CSV file(s) are empty, corrupted, or invalid.${more}`,
    technical: lines.join("\n"),
  };
}
