/**
 * BT Upload folder/file selection validation (before upload starts).
 */

import {
  btGeneratedObjectPath,
  buildBtGeneratedUploadPlan,
  collectMalformedProjectIdHints,
  extractProjectCodeFromPath,
  findCsvFilesWithMalformedProjectId,
  getBaseName,
  getExtension,
  isBtLocationsListPath,
  isBtCanonicalFlowedDirectoryCsvPath,
  isBtStandaloneCsvDirectoryPath,
  isBtDayFolderCsvDirectoryPath,
  isBtFlowedCsvDatabasePath,
  isBtPreUploadCheckCsvPath,
  resolveBtPreUploadCsvMode,
  isBtManualCountCsvFileName,
  isBtCountFolderCsvValidationPath,
  btSelectionPathFlags,
  btMixedFolderPickRequiresFlowedCsvLayout,
  isBtManualCountCsvInScope,
  selectionPathsIncludeFlowedFolder,
  normalizeTypedProjectBase,
  resolveBtManualCountCsvScope,
} from "./uploadClassification.js";
import {
  extractCollisionBranchFolder,
  extractLocIndexForClassification,
  extractLocIndexForTree,
} from "./btFileTree.js";
import { buildUploadTokenGuardKey, resolveBtClassificationToken } from "./btClassificationKeywords.js";
import { uploadedAtEpoch } from "./uploadHistory.js";
import {
  isFlowCompareFile,
  normalizeClassificationTypeKey,
  parseVehicleTypeTokenFromFileName,
  preferredClassificationDisplayName,
} from "./flowCompareCore.js";
import { validateUploadCsvs } from "../api/upload.js";
import { sha256HexOfFiles } from "./fileHash.js";
import { isEmptyCsvUploadItem } from "./folderPicker.js";
import { isStaleFileReadError, readFileSlice } from "./readFileBytes.js";
import { frameBudget, yieldForInput, yieldIfNeeded } from "./yieldToMain.js";
import {
  buildBtDataQualityModel,
  displayBtValidationFileLabel,
  formatMissingClassFileDisplayLabel,
  normalizeValidationObjectName,
  sourceFolderFromUploadPath,
} from "./btDbValidationModel.js";
import { attachCountDates, fileUploadDayFolder, sortUploadDayFolders } from "./uploadDayScope.js";
import {
  findDisallowedBtUploadFiles,
  formatDisallowedBtUploadFilesAlert,
} from "./btUploadExtensions.js";

export { normalizeClassificationTypeKey };

/**
 * @param {{ relativePath: string; fileName: string; projectIdHint: string }[]} rows
 */
export function formatMalformedProjectIdAlert(rows) {
  if (!rows?.length) return null;
  const preview = rows
    .slice(0, 8)
    .map((row) => `${row.fileName} (found ${row.projectIdHint})`)
    .join("\n");
  const more = rows.length > 8 ? `\n(+${rows.length - 8} more)` : "";
  const fileLabel = rows.length === 1 ? "1 CSV file has" : `${rows.length} CSV files have`;
  return {
    summary: `${fileLabel} an invalid Project ID in the filename. Use YY- plus at least 6 letters/digits (for example 26-030014 — not 26-30014).`,
    technical: `${preview}${more}`,
  };
}

/**
 * Whether BT folder validation must find at least one plottable manual-count CSV.
 * Matches mixed-project picker behavior: when the user has chosen/entered a project,
 * supporting-only selections (e.g. a single Excel) may upload to GCS without CSVs.
 *
 * @param {{ mixedProjectCodes?: object | null; projectIdValid?: boolean; projectCode?: string | null }} ctx
 */
export function btFolderRequiresPlottableCsv(ctx = {}) {
  if (ctx.mixedProjectCodes) return false;
  if (ctx.projectCode) return false;
  if (ctx.projectIdValid) return false;
  return true;
}

export const BT_FLOWED_MISSING_CSV_FOLDER_SUMMARY =
  "No folder named 'CSV' for data to be extracted.";

export const BT_MIXED_FOLDER_REQUIRES_FLOWED_CSV_SUMMARY =
  "This folder includes files other than valid traffic count CSVs. Upload requires a Flowed/CSV folder layout.";

/**
 * Flowed folder pick must include a direct child folder named exactly CSV (case-insensitive).
 *
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {string | null | undefined} pickRoot
 */
export function btFlowedFolderPickLacksCsvSubfolder(fileItems, pickRoot) {
  if (String(pickRoot || "").trim().toLowerCase() !== "flowed") return false;
  if (!fileItems?.length) return true;
  return !fileItems.some((item) => {
    const candidates = [item.relativePath, item.file?.name].filter(Boolean);
    return candidates.some((raw) => {
      const norm = String(raw).replace(/\\/g, "/").replace(/^\/+/, "");
      if (isBtCanonicalFlowedDirectoryCsvPath(norm)) return true;
      const parts = norm.split("/").filter(Boolean);
      return parts.length >= 2 && String(parts[0]).toLowerCase() === "csv";
    });
  });
}

export function formatBtFlowedMissingCsvFolderAlert() {
  return {
    severity: "warning",
    summary: BT_FLOWED_MISSING_CSV_FOLDER_SUMMARY,
  };
}

export function formatBtMixedFolderRequiresFlowedCsvAlert() {
  return {
    severity: "warning",
    summary: BT_MIXED_FOLDER_REQUIRES_FLOWED_CSV_SUMMARY,
  };
}

export const BT_CSV_FOLDER_NO_VALID_COUNTS_SUMMARY =
  "This CSV folder has no valid traffic count CSV files. Upload is disabled until files use valid manual-count filenames (for example 26-030014 Cars-001.csv).";

export function formatBtCsvFolderNoValidCountsAlert() {
  return { summary: BT_CSV_FOLDER_NO_VALID_COUNTS_SUMMARY };
}

/**
 * Warning when CSVs are present but none qualify for database plotting (GCS-only upload).
 * Direct CSV folder picks with no plottable counts are blocked in validateBtFolderStructure instead.
 *
 * @param {{ pickRoot?: string | null; plottableCsv?: number; csvFiles?: number }} options
 */
export function formatBtGcsOnlyNoDatabasePlotAlert(options = {}) {
  const plottableCsv = Number(options.plottableCsv || 0);
  const csvFiles = Number(options.csvFiles || 0);
  if (plottableCsv > 0 || csvFiles <= 0) return null;
  if (String(options.pickRoot || "").trim().toLowerCase() === "csv") return null;
  return {
    severity: "warning",
    summary:
      "Files will upload to cloud storage, but traffic counts will not be saved to the database. No valid manual-count CSVs were found for database plotting. Traffic data files must be in Flowed/CSV.",
  };
}

/**
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
export function btSelectionIncludesFlowedOrCsvFolder(fileItems) {
  for (const item of fileItems || []) {
    for (const raw of [item.relativePath, item.file?.name].filter(Boolean)) { 
      const norm = String(raw).replace(/\\/g, "/");
      if (isBtCanonicalFlowedDirectoryCsvPath(norm)) return true;
      const parts = norm.split("/").filter(Boolean);
      for (const part of parts) {
        const key = String(part).toLowerCase();
        if (key === "flowed" || key === "csv") return true;
      }
    }
  }
  return false;
}

export function formatBtMissingFlowedCsvLayoutWarning() {
  return {
    severity: "warning",
    summary:
      "This folder does not include Flowed or CSV folders. Files can upload to cloud storage, but traffic counts will not be saved to the database and Analytics will not be available unless you use a Flowed/CSV layout or valid count CSVs that plot successfully.",
  };
}

/**
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ ok?: boolean; plottableCsv?: number }} structural
 * @param {{ filePickMode?: "folder" | "files" }} [options]
 */
export function formatBtMissingFlowedCsvLayoutWarningIfNeeded(fileItems, structural, options = {}) {
  if (options.filePickMode === "files") return null;
  if (!structural?.ok) return null;
  if (Number(structural.plottableCsv || 0) > 0) return null;
  if (btSelectionIncludesFlowedOrCsvFolder(fileItems)) return null;
  return formatBtMissingFlowedCsvLayoutWarning();
}

/**
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ filePickMode?: "folder" | "files"; requirePlottableCsv?: boolean; pickRoot?: string | null }} [options]
 */
export function validateBtFolderStructure(fileItems, options = {}) {
  if (!fileItems?.length) {
    return {
      ok: false,
      summary: "No files found in this folder.",
      plottableCsv: 0,
      plottableExcel: 0,
      csvFiles: 0,
    };
  }

  const disallowedFiles = findDisallowedBtUploadFiles(fileItems);
  if (disallowedFiles.length > 0) {
    const alert = formatDisallowedBtUploadFilesAlert(disallowedFiles);
    return {
      ok: false,
      summary: alert.summary,
      technical: alert.technical,
      plottableCsv: 0,
      plottableExcel: 0,
      csvFiles: 0,
      disallowedFileCount: disallowedFiles.length,
    };
  }

  if (
    options.requirePlottableCsv !== false
    && options.filePickMode !== "files"
    && btMixedFolderPickRequiresFlowedCsvLayout(fileItems, {
      filePickMode: options.filePickMode,
      pickRoot: options.pickRoot,
    })
  ) {
    const alert = formatBtMixedFolderRequiresFlowedCsvAlert();
    return {
      ok: false,
      summary: alert.summary,
      severity: alert.severity,
      plottableCsv: 0,
      plottableExcel: 0,
      csvFiles: 0,
      mixedFolderRequiresFlowedCsv: true,
    };
  }

  if (
    options.filePickMode !== "files"
    && btFlowedFolderPickLacksCsvSubfolder(fileItems, options.pickRoot)
  ) {
    const alert = formatBtFlowedMissingCsvFolderAlert();
    return {
      ok: false,
      summary: alert.summary,
      severity: alert.severity,
      plottableCsv: 0,
      plottableExcel: 0,
      csvFiles: 0,
      missingFlowedCsvFolder: true,
    };
  }

  const plan = buildBtGeneratedUploadPlan(fileItems, {
    filePickMode: options.filePickMode,
    pickRoot: options.pickRoot,
  });
  let plottableCsv = 0;
  let plottableExcel = 0;
  let csvFiles = 0;

  for (const { relativePath } of fileItems) {
    if (getExtension(getBaseName(relativePath)) === ".csv") csvFiles += 1;
  }

  const scopeOptions = {
    filePickMode: options.filePickMode ?? (options.pickRoot ? "folder" : undefined),
    pickRoot: options.pickRoot,
  };
  const generatedPaths = plan.uploadItems.map((r) => r.generatedPath);
  const scopeProbePaths = plan.uploadItems.flatMap((row) => {
    const paths = [row.generatedPath, row.relativePath].filter(Boolean);
    return [...new Set(paths.map((p) => String(p).replace(/\\/g, "/")))];
  });
  const mixedFolderRequiresFlowedCsvLayout = btMixedFolderPickRequiresFlowedCsvLayout(fileItems, {
    filePickMode: options.filePickMode,
    pickRoot: options.pickRoot,
  });
  const csvScope = resolveBtManualCountCsvScope(scopeProbePaths, scopeOptions);
  const bucketExtras = {
    mixedFolderRequiresFlowedCsvLayout,
    selectionHasFlowed: selectionPathsIncludeFlowedFolder(scopeProbePaths),
  };
  for (const row of plan.uploadItems) {
    if (
      isBtManualCountCsvInScope(row.generatedPath, csvScope, {
        ...scopeOptions,
        relativePath: row.relativePath,
        selectionPaths: scopeProbePaths,
        ...bucketExtras,
      })
    ) {
      plottableCsv += 1;
    }
    else if (isBtLocationsListPath(row.generatedPath)) plottableExcel += 1;
  }

  // Folder pick: malformed Project ID only on count-folder CSVs (ignore Export/Processed/etc.).
  // File(s) pick: every selected CSV is in scope for that check.
  const malformedProjectIds = findCsvFilesWithMalformedProjectId(fileItems, {
    plottableOnly: options.filePickMode !== "files",
  });
  if (malformedProjectIds.length > 0) {
    const alert = formatMalformedProjectIdAlert(malformedProjectIds);
    return {
      ok: false,
      summary: alert.summary,
      technical: alert.technical,
      plottableCsv: 0,
      plottableExcel,
      csvFiles,
      plan,
    };
  }

  if (plottableCsv === 0) {
    // Supporting-only / GCS-only picks (Excel, Processed/CSV, Export, etc.).
    if (options.requirePlottableCsv === false && csvFiles === 0) {
      return {
        ok: true,
        summary: null,
        plottableCsv: 0,
        plottableExcel,
        csvFiles,
        plan,
      };
    }
    if (csvFiles > 0) {
      if (
        options.filePickMode !== "files"
        && String(options.pickRoot || "").trim().toLowerCase() === "csv"
      ) {
        const alert = formatBtCsvFolderNoValidCountsAlert();
        return {
          ok: false,
          summary: alert.summary,
          plottableCsv: 0,
          plottableExcel,
          csvFiles,
          plan,
          csvFolderNoValidCounts: true,
        };
      }
      return {
        ok: true,
        summary: null,
        plottableCsv: 0,
        plottableExcel,
        csvFiles,
        plan,
        gcsOnlyCsv: true,
      };
    }
    return {
      ok: false,
      summary: "No manual-count CSV files were found in this folder.",
      plottableCsv: 0,
      plottableExcel,
      csvFiles,
      plan,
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

/**
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ filePickMode?: "folder" | "files" }} [options]
 */
export function plottableCsvUploadRows(fileItems, options = {}) {
  const plan = buildBtGeneratedUploadPlan(fileItems, options);
  const scopeOptions = {
    filePickMode: options.filePickMode,
    pickRoot: options.pickRoot,
  };
  const generatedPaths = plan.uploadItems.map((r) => r.generatedPath);
  const mixedFolderRequiresFlowedCsvLayout = btMixedFolderPickRequiresFlowedCsvLayout(fileItems, scopeOptions);
  const csvScope = resolveBtManualCountCsvScope(generatedPaths, scopeOptions);
  return plan.uploadItems.filter((row) =>
    isBtManualCountCsvInScope(row.generatedPath, csvScope, {
      ...scopeOptions,
      relativePath: row.relativePath,
      selectionPaths: generatedPaths,
      mixedFolderRequiresFlowedCsvLayout,
      selectionHasFlowed: selectionPathsIncludeFlowedFolder(generatedPaths),
    }),
  );
}

/**
 * Plottable DB CSVs that pre-upload content validation checks.
 * Flowed/CSV files are checked when that folder is in the upload.
 * A CSV that is a direct child of the uploaded folder is checked only when the
 * upload has no Flowed/CSV folder. Nested class/day/export files stay unchecked.
 *
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ filePickMode?: "folder" | "files"; pickRoot?: string | null }} [options]
 */
export function preUploadCheckCsvRows(fileItems, options = {}) {
  const mode = resolveBtPreUploadCsvMode(fileItems, options);
  const seen = new Set();
  const rows = [];
  const add = (row) => {
    const relativePath = String(row.relativePath || "").replace(/\\/g, "/");
    const generatedPath = String(row.generatedPath || relativePath).replace(/\\/g, "/");
    if (!isBtPreUploadCheckCsvPath(relativePath, generatedPath, mode)) return;
    const fileName = getBaseName(generatedPath || relativePath);
    if (!isBtManualCountCsvFileName(fileName)) return;
    const key = relativePath || generatedPath;
    if (!key || seen.has(key)) return;
    seen.add(key);
    rows.push(row);
  };
  for (const row of plottableCsvUploadRows(fileItems, options)) add(row);
  for (const row of allCsvUploadRows(fileItems, options)) add(row);
  return rows;
}

/**
 * Every CSV pre-upload may review. Flowed/CSV when that folder is present; a direct
 * child of the uploaded folder only when Flowed/CSV is absent. Includes files left
 * out of the plot queue so empty and corrupt files in those locations are still
 * reported. Nested class, day, and export files stay out.
 *
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ filePickMode?: "folder" | "files"; pickRoot?: string | null }} [options]
 */
export function preUploadReviewCsvRows(fileItems, options = {}) {
  const mode = resolveBtPreUploadCsvMode(fileItems, options);
  return allCsvUploadRows(fileItems, options).filter((row) =>
    isBtPreUploadCheckCsvPath(row.relativePath, row.generatedPath, mode),
  );
}

/**
 * CSV rows in Flowed/CSV or CSV count folders (includes paths omitted from the plot queue).
 * Used for empty/corrupt preflight, separate from the narrower pre-upload content check.
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
export function countFolderCsvPreflightRows(fileItems, options = {}) {
  const plan = buildBtGeneratedUploadPlan(fileItems, options);
  const generatedPaths = plan.uploadItems.map((row) => row.generatedPath);
  const selectionFlags = btSelectionPathFlags(generatedPaths, options.pickRoot);
  const scopeOptions = {
    filePickMode: options.filePickMode,
    pickRoot: options.pickRoot,
    selectionPaths: generatedPaths,
    ...selectionFlags,
  };
  return allCsvUploadRows(fileItems, options).filter((row) => {
    const generatedPath = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    const relativePath = String(row.relativePath || "").replace(/\\/g, "/");
    return isBtCountFolderCsvValidationPath(generatedPath, {
      ...scopeOptions,
      relativePath,
    });
  });
}

const PLAN_YIELD_STRIDE = 128;

async function yieldStride(budget, index) {
  if ((index & (PLAN_YIELD_STRIDE - 1)) === PLAN_YIELD_STRIDE - 1) await yieldIfNeeded(budget);
}

/** Same plan as buildBtGeneratedUploadPlan, but it returns to the browser every few milliseconds. */
async function buildUploadPlanYielding(items) {
  const queued = items || [];
  const uploadItems = new Array(queued.length);
  const budget = frameBudget(8);
  for (let i = 0; i < queued.length; i += 1) {
    const item = queued[i];
    const relativePath = item.relativePath;
    uploadItems[i] = {
      ...item,
      generatedPath: btGeneratedObjectPath(relativePath),
      generatedFolder: null,
      fileName: getBaseName(relativePath),
    };
    await yieldStride(budget, i);
  }
  return { uploadItems, totalClassified: uploadItems.length };
}

/**
 * True when local CSV preflight has at least one count-folder CSV.
 * Stops at the first match so project select does not scan 20k paths up front.
 */
export function hasCountFolderCsvPreflight(fileItems, options = {}) {
  const list = fileItems || [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const relativePath = String(item.relativePath || item.file?.name || "").replace(/\\/g, "/");
    if (getExtension(getBaseName(relativePath)) !== ".csv") continue;
    const generatedPath = btGeneratedObjectPath(relativePath);
    if (
      isBtCanonicalFlowedDirectoryCsvPath(generatedPath)
      || isBtCanonicalFlowedDirectoryCsvPath(relativePath)
      || isBtStandaloneCsvDirectoryPath(generatedPath)
      || isBtStandaloneCsvDirectoryPath(relativePath)
      || isBtDayFolderCsvDirectoryPath(generatedPath)
      || isBtDayFolderCsvDirectoryPath(relativePath)
    ) {
      return true;
    }
  }
  return countFolderCsvPreflightRows(list, options).length > 0;
}

/** @param {import("./uploadClassification.js").FileItem[]} fileItems */
export async function allCsvUploadRowsAsync(fileItems, options = {}) {
  const plan = await buildUploadPlanYielding(fileItems);
  const byPath = new Map();
  const budget = frameBudget(8);
  const rows = plan.uploadItems;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const pathKey = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    if (getExtension(getBaseName(pathKey)) === ".csv") byPath.set(pathKey, row);
    await yieldStride(budget, i);
  }
  const list = fileItems || [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const relativePath = item.relativePath || item.file?.name || "";
    if (getExtension(getBaseName(relativePath)) !== ".csv") continue;
    const generatedPath = btGeneratedObjectPath(relativePath);
    const pathKey = String(generatedPath || relativePath).replace(/\\/g, "/");
    if (!byPath.has(pathKey)) {
      byPath.set(pathKey, {
        ...item,
        generatedPath: pathKey,
        fileName: getBaseName(relativePath),
      });
    }
    await yieldStride(budget, i);
  }
  return [...byPath.values()];
}

/** @param {import("./uploadClassification.js").FileItem[]} fileItems */
export async function plottableCsvUploadRowsAsync(fileItems, options = {}) {
  const plan = await buildUploadPlanYielding(fileItems);
  await yieldForInput();
  const scopeOptions = {
    filePickMode: options.filePickMode,
    pickRoot: options.pickRoot,
  };
  const generatedPaths = plan.uploadItems.map((row) => row.generatedPath);
  const mixedFolderRequiresFlowedCsvLayout = btMixedFolderPickRequiresFlowedCsvLayout(fileItems, scopeOptions);
  const csvScope = resolveBtManualCountCsvScope(generatedPaths, scopeOptions);
  const selectionHasFlowed = selectionPathsIncludeFlowedFolder(generatedPaths);
  const budget = frameBudget(8);
  const out = [];
  const rows = plan.uploadItems;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (
      isBtManualCountCsvInScope(row.generatedPath, csvScope, {
        ...scopeOptions,
        relativePath: row.relativePath,
        selectionPaths: generatedPaths,
        mixedFolderRequiresFlowedCsvLayout,
        selectionHasFlowed,
      })
    ) {
      out.push(row);
    }
    await yieldStride(budget, i);
  }
  return out;
}

/** @param {import("./uploadClassification.js").FileItem[]} fileItems */
export async function countFolderCsvPreflightRowsAsync(fileItems, options = {}) {
  const plan = await buildUploadPlanYielding(fileItems);
  await yieldForInput();
  const generatedPaths = plan.uploadItems.map((row) => row.generatedPath);
  const selectionFlags = btSelectionPathFlags(generatedPaths, options.pickRoot);
  const scopeOptions = {
    filePickMode: options.filePickMode,
    pickRoot: options.pickRoot,
    selectionPaths: generatedPaths,
    ...selectionFlags,
  };
  const csvRows = await allCsvUploadRowsAsync(fileItems, options);
  const budget = frameBudget(8);
  const out = [];
  for (let i = 0; i < csvRows.length; i += 1) {
    const row = csvRows[i];
    const generatedPath = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    const relativePath = String(row.relativePath || "").replace(/\\/g, "/");
    if (
      isBtCountFolderCsvValidationPath(generatedPath, {
        ...scopeOptions,
        relativePath,
      })
    ) {
      out.push(row);
    }
    await yieldStride(budget, i);
  }
  return out;
}

const MAX_VALIDATE_FILES = 30;
const MAX_BYTES_PER_FILE = 5 * 1024 * 1024;
/** Parallel POST /validate-csvs batches during pre-upload (interleaved rows preserved per batch). */
export const CSV_VALIDATE_BATCH_CONCURRENCY = 3;
/** Parallel file reads for local preflight and payload build. */
export const CSV_PREFLIGHT_READ_CONCURRENCY = 6;
/** First N bytes for client-side UTF-8 / TIME header checks (full parse stays on server). */
const LOCAL_PREFLIGHT_READ_MAX_BYTES = 512 * 1024;

/**
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} fn
 * @param {AbortSignal | undefined} signal
 * @param {{ onProgress?: (progress: { done: number, total: number }) => void }} [options]
 * @returns {Promise<R[]>}
 */
export async function mapWithConcurrency(items, concurrency, fn, signal, options = {}) {
  const list = items || [];
  if (!list.length) return [];
  const limit = Math.max(1, Math.floor(concurrency));
  const results = new Array(list.length);
  const budget = frameBudget();
  let next = 0;
  let done = 0;

  async function worker() {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const i = next++;
      if (i >= list.length) return;
      results[i] = await fn(list[i], i);
      done += 1;
      options.onProgress?.({ done, total: list.length });
      if (done % 8 === 0) await yieldForInput();
      else await yieldIfNeeded(budget);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, () => worker()),
  );
  return results;
}

/**
 * Spread nested folders through the validation queue so Day 3 is not left
 * until after hundreds of Day 1/Day 2 files (a failed later batch used to
 * skip a whole subfolder).
 * @param {{ generatedPath?: string; relativePath?: string }[]} rows
 */
export function interleaveRowsBySourceFolder(rows) {
  const list = rows || [];
  const groups = new Map();
  for (const row of list) {
    const folder = sourceFolderFromUploadPath(row.generatedPath || row.relativePath) || "";
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(row);
  }
  if (groups.size <= 1) return list;
  const queues = [...groups.values()];
  const out = [];
  let added = true;
  while (added) {
    added = false;
    for (const queue of queues) {
      if (!queue.length) continue;
      out.push(queue.shift());
      added = true;
    }
  }
  return out;
}

function incompleteValidationResult(objectName, message) {
  const detail = String(message || "Could not pre-check this file.").trim();
  return {
    object_name: objectName,
    ok: true,
    errors: [],
    issues: {
      validation_incomplete: [{ detail }],
    },
    issue_counts: { validation_incomplete: 1 },
  };
}

/**
 * Every .csv in the folder/file pick — including paths filtered out of the upload plan
 * (e.g. corrupt root CSV under Flowed/ while only Flowed/CSV/* is queued).
 */
export function allCsvUploadRows(fileItems, options = {}) {
  const plan = buildBtGeneratedUploadPlan(fileItems, options);
  /** @type {Map<string, import("./uploadClassification.js").FileItem & { generatedPath?: string; fileName?: string }>} */
  const byPath = new Map();
  for (const row of plan.uploadItems) {
    const pathKey = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    if (getExtension(getBaseName(pathKey)) !== ".csv") continue;
    byPath.set(pathKey, row);
  }
  for (const item of fileItems || []) {
    const relativePath = item.relativePath || item.file?.name || "";
    if (getExtension(getBaseName(relativePath)) !== ".csv") continue;
    const generatedPath = btGeneratedObjectPath(relativePath);
    const pathKey = String(generatedPath || relativePath).replace(/\\/g, "/");
    if (byPath.has(pathKey)) continue;
    byPath.set(pathKey, {
      ...item,
      generatedPath: pathKey,
      fileName: getBaseName(relativePath),
    });
  }
  return [...byPath.values()];
}

export function btFlowedCsvDatabaseRows(fileItems, options = {}) {
  return allCsvUploadRows(fileItems, options).filter((row) =>
    isBtFlowedCsvDatabasePath(
      row.generatedPath || "",
      row.relativePath || "",
      { pickRoot: options.pickRoot },
    ),
  );
}

/**
 * Files in scope for local CSV byte preflight.
 * When a project is selected, `items` is that project's files and the banner must
 * ignore empty or corrupt CSVs that belong to other projects in the same folder.
 * The full folder is used only when no scoped list was passed.
 */
export function btCsvLocalPreflightFileItems(allItems, items) {
  if (items?.length) return items;
  return allItems?.length ? allItems : items;
}

/**
 * Empty CSVs that are in the current pre-upload check scope.
 * Other empty files stay in the pick and do not block upload.
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ filePickMode?: "folder" | "files"; pickRoot?: string | null }} [options]
 */
export function btPreUploadEmptyCsvItems(fileItems, options = {}) {
  const mode = resolveBtPreUploadCsvMode(fileItems, options);
  return (fileItems || []).filter((item) => {
    if (!isEmptyCsvUploadItem(item)) return false;
    const relativePath = item?.relativePath || item?.file?.name || "";
    return isBtPreUploadCheckCsvPath(relativePath, item?.generatedPath || "", mode);
  });
}

export function looksLikeBinaryCsvBytes(bytes) {
  if (!bytes?.length) return false;
  if (bytes.includes(0)) return true;
  // ZIP (xlsx etc.) / OLE Compound File — common “Corrupted.csv” fixtures with no NUL.
  if (
    (bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)) ||
    (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)
  ) {
    return true;
  }
  // Garbled binary often has many C0 controls even when UTF-8-decodable and NUL-free.
  const n = Math.min(bytes.length, 4096);
  if (n >= 64) {
    let weird = 0;
    for (let i = 0; i < n; i += 1) {
      const b = bytes[i];
      if (b === 9 || b === 10 || b === 13) continue;
      if (b < 32 || b === 127) weird += 1;
    }
    if (weird / n > 0.3) return true;
  }
  return false;
}

export function csvTextHasTimeHeader(text) {
  for (const line of String(text || "").split(/\r?\n/)) {
    const first = line.split(",")[0]?.trim().toUpperCase();
    if (first === "TIME") return true;
  }
  return false;
}

/**
 * True when at least one CSV cell has non-whitespace text (headers or data).
 * Comma/tab/semicolon-only rows with no real values are treated as empty.
 * @param {string} text
 */
export function csvTextHasMeaningfulCellContent(text) {
  const raw = String(text ?? "");
  if (!raw.trim()) return false;
  for (const line of raw.split(/\r?\n/)) {
    const trimmedLine = line.trim();
    if (!trimmedLine) continue;
    for (const cell of trimmedLine.split(/[,;\t]/)) {
      if (cell.trim()) return true;
    }
  }
  return false;
}

/**
 * Quick client-side checks before server parse (empty, binary, unreadable UTF-8).
 * Only database-upload locations are checked: Flowed/CSV when that folder is in the
 * upload, or a CSV that is a direct child of the uploaded folder when Flowed/CSV is
 * absent. Nested class, day, and export files stay unchecked.
 * A TIME header is required only for plottable DB CSVs.
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @returns {Promise<{ label: string; error: string }[]>}
 */
export async function validatePlottableCsvsLocally(fileItems, options = {}) {
  const { signal } = options;
  const mode = resolveBtPreUploadCsvMode(fileItems, options);
  const rowsToScan = (await allCsvUploadRowsAsync(fileItems, options)).filter((row) =>
    isBtPreUploadCheckCsvPath(row.relativePath, row.generatedPath, mode),
  );
  await yieldForInput();
  const plottablePathKeys = new Set(
    (await plottableCsvUploadRowsAsync(fileItems, options)).map((row) =>
      String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/"),
    ),
  );

  const rowFailures = await mapWithConcurrency(
    rowsToScan,
    CSV_PREFLIGHT_READ_CONCURRENCY,
    async (row) => {
      const relativePath = String(row.relativePath || "").replace(/\\/g, "/");
      const generatedPath = String(row.generatedPath || relativePath).replace(/\\/g, "/");
      const pathKey = generatedPath || relativePath;
      const displayPath = relativePath.split("/").filter(Boolean).length
        >= generatedPath.split("/").filter(Boolean).length
        ? relativePath
        : generatedPath;
      const baseName = getBaseName(relativePath) || getBaseName(pathKey) || "CSV file";
      const label = displayBtValidationFileLabel(displayPath || pathKey, baseName);
      const path = displayPath || pathKey;
      const fail = (error) => ({ label, path, error });
      const file = row.file;
      if (!file || file.size === 0) {
        return fail("File is empty or corrupted.");
      }

      const readLen = Math.min(file.size, LOCAL_PREFLIGHT_READ_MAX_BYTES);
      let bytes;
      try {
        bytes = new Uint8Array(await readFileSlice(file, 0, readLen, {
          signal,
          reread: row.reread || file?.reread,
        }));
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        if (isStaleFileReadError(err)) {
          return fail("The browser could not read this file. Select the folder again.");
        }
        throw err;
      }

      if (looksLikeBinaryCsvBytes(bytes)) {
        return fail("Corrupted or invalid CSV (binary content detected).");
      }

      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return fail("Corrupted or unreadable CSV (not valid UTF-8 text).");
      }

      if (!text.trim() || !csvTextHasMeaningfulCellContent(text)) {
        return fail("File is empty or corrupted.");
      }

      if (plottablePathKeys.has(pathKey) && !csvTextHasTimeHeader(text)) {
        return fail("Missing required TIME header row.");
      }
      return null;
    },
    signal,
    {
      onProgress: options.onProgress
        ? ({ done, total }) => options.onProgress({
          done,
          total,
          unit: "files",
          label: "Checking CSV files for corruption…",
        })
        : undefined,
    },
  );

  return rowFailures.filter(Boolean);
}

function locForValidationNotice(path, label) {
  const objectName = String(path || label || "");
  const fileName = getBaseName(objectName) || String(label || "");
  const loc = extractLocIndexForClassification({
    object_name: objectName,
    file_name: fileName,
  });
  return loc && loc !== "unknown" ? loc : "unknown";
}

/**
 * @param {{ label: string; path?: string; error: string }[]} failures
 */
export function formatLocalCsvValidationAlert(failures) {
  if (!failures.length) return null;
  const lines = failures.slice(0, 5).map((f) => `${f.label}: ${f.error}`);
  const more = failures.length > 5 ? ` (+${failures.length - 5} more)` : "";
  const items = failures.map((failure) => formatLocFileItem(
    locForValidationNotice(failure.path || failure.label, failure.label),
    failure.label,
    failure.error,
  ));
  return {
    summary: `${failures.length} CSV file(s) are empty or corrupted.${more}`,
    technical: lines.join("\n"),
    categories: [{ name: "Invalid CSV", items }],
  };
}

/**
 * Group plottable CSVs that share identical raw bytes (SHA-256) but different paths/names.
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @returns {Promise<{ files: string[]; content_hash: string }[]>}
 */
export async function findDuplicateContentGroupsAmongPlottableCsvs(fileItems, options = {}) {
  const { signal } = options;
  const mode = resolveBtPreUploadCsvMode(fileItems, options);
  const rows = (await plottableCsvUploadRowsAsync(fileItems, options)).filter((row) =>
    isBtPreUploadCheckCsvPath(row.relativePath, row.generatedPath, mode),
  );
  if (rows.length < 2) return [];
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const files = rows.map((row) => row.file);
  const totalBytes = files.reduce((sum, file) => sum + (Number(file?.size) || 0), 0);
  let doneBytes = 0;
  options.onProgress?.({
    done: 0,
    total: totalBytes,
    unit: "bytes",
    label: "Comparing CSV contents…",
  });
  const hashes = await sha256HexOfFiles(files, {
    signal,
    onSlice: (byteLength) => {
      doneBytes += byteLength;
      options.onProgress?.({
        done: doneBytes,
        total: totalBytes,
        unit: "bytes",
        label: "Comparing CSV contents…",
      });
    },
  });
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const byHash = new Map();

  for (let index = 0; index < rows.length; index += 1) {
    const hash = String(hashes[index] || "").trim().toLowerCase();
    if (!hash) continue;
    const row = rows[index];
    const generatedPath = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    const label = displayBtValidationFileLabel(
      generatedPath,
      getBaseName(generatedPath) || "CSV file",
    );
    const bucket = byHash.get(hash) || [];
    if (!bucket.some((entry) => entry.toLowerCase() === label.toLowerCase())) {
      bucket.push(label);
    }
    byHash.set(hash, bucket);
  }

  const groups = [];
  for (const [content_hash, files] of byHash.entries()) {
    if (files.length < 2) continue;
    groups.push({ files: [...files].sort((a, b) => a.localeCompare(b)), content_hash });
  }
  groups.sort((a, b) => a.files[0].localeCompare(b.files[0]));
  return groups;
}

/**
 * @param {string | null | undefined} loc
 * @param {string} fileName
 * @param {string} [detail]
 */
export function formatLocFileItem(loc, fileName, detail) {
  const base = loc ? `Location ${loc} · ${fileName}` : fileName;
  return detail ? `${base} (${detail})` : base;
}

/** @param {{ name: string; items: string[] }[]} categories */
function uploadAlertFromCategories({ severity = "warning", summary, categories, technical }) {
  const present = (categories || []).filter((cat) => cat.items?.length);
  if (!present.length && !summary) return null;
  return {
    severity,
    summary: summary || null,
    categories: present,
    technical: technical || null,
    findings: present.flatMap((cat) => [cat.name, ...cat.items.map((item) => `- ${item}`)]),
  };
}

function locFromFileName(fileName, objectName = fileName) {
  const loc = extractLocIndexForTree({ object_name: objectName, file_name: fileName });
  return loc && loc !== "unknown" ? loc : null;
}

/**
 * @param {{ files: string[]; content_hash?: string }[]} groups
 */
export function formatDuplicateContentAlert(groups) {
  if (!groups?.length) return null;
  const items = groups.slice(0, 6).flatMap((group) => {
    const [first, ...rest] = group.files;
    if (!rest.length) return [first];
    return rest.map((name) => {
      const loc = locFromFileName(name);
      return formatLocFileItem(loc, name, `same content as ${first}`);
    });
  });
  const lines = groups.slice(0, 6).map((group) => {
    const [first, ...rest] = group.files;
    return rest.length ? `${rest.join(", ")} — same content as ${first}` : first;
  });
  const more = groups.length > 6 ? `\n(+${groups.length - 6} more groups)` : "";
  const fileCount = groups.reduce((sum, group) => sum + group.files.length, 0);
  const groupLabel = groups.length === 1 ? "1 set" : `${groups.length} sets`;
  return uploadAlertFromCategories({
    summary: `${fileCount} manual-count CSV file(s) in ${groupLabel} share the same data under different filenames.`,
    categories: [{ name: "Duplicate Content", items }],
    technical: `${lines.join("\n")}${more}`,
  });
}

/**
 * Scope for comparing missing/misspelled classes across locations.
 * Day folders (Day 1 CSV, …) take precedence; otherwise use the same collision
 * branch as the BT file tree (NorthGate, wednesday, Data Archive BT, …).
 */
/** @param {string} path Upload relative or generated object path */
export function btClassificationScopeFromUploadPath(path) {
  return classificationScopeFromPath(path);
}

/** Type token when basename has project + class only (loc lives in a parent folder). */
function parsePlainClassificationTypeFromFileName(fileName) {
  const base = getBaseName(String(fileName || ""));
  const stem = base.replace(/\.[^.]+$/i, "").replace(/\(\d+\)$/i, "").trim();
  const match = stem.match(/^(\d{2}-\d{6})\s+(.+)$/i);
  const token = match ? String(match[2] || "").trim() : "";
  return token || null;
}

function classificationScopeFromPath(path, options = {}) {
  const normalized = String(path || "").replace(/\\/g, "/");
  const fileName = getBaseName(normalized);
  const pickRoot = String(options.pickRoot || "").trim().toLowerCase();
  if (pickRoot === "data archive bt" || pickRoot === "flowed") {
    if (isBtFlowedCsvDatabasePath(normalized, path, { pickRoot: options.pickRoot })) return "";
  }
  const dayFolder = fileUploadDayFolder({ object_name: normalized });
  if (dayFolder) return dayFolder;
  // Branch scopes (NorthGate, wednesday, Data Archive BT, …) apply under …/CSV/…
  // only — not project/001/file layouts where the folder is a location index.
  if (!/\/csv(?:\/|$)/i.test(normalized)) return "";
  const branch = extractCollisionBranchFolder({
    object_name: normalized,
    file_name: fileName,
  });
  // …/CSV/001/file — the folder is a location index, not a day/site branch.
  if (/^\d{1,3}$/.test(String(branch || "").trim())) return "";
  return branch || "";
}

function matchesClassificationScope(scope, filter) {
  if (filter === undefined) return true;
  return (scope || "") === (filter || "");
}

function classificationCsvRowsForOptions(fileItems, options = {}) {
  const rows = options.csvRows
    ? options.csvRows
    : options.preUploadScope
      ? preUploadCheckCsvRows(fileItems, options)
      : allCsvUploadRows(fileItems, options);
  // preUploadScope still applies when a full csvRows list is passed (upload
  // validation builds that list asynchronously for every CSV in the pick).
  // Flowed/CSV limits that list to Flowed/CSV. Direct children are included
  // only when the upload has no Flowed/CSV folder.
  if (!options.preUploadScope) return rows;
  const mode = resolveBtPreUploadCsvMode(fileItems, options);
  return rows.filter((row) =>
    isBtPreUploadCheckCsvPath(row.relativePath, row.generatedPath, mode),
  );
}

/** @param {(meta: { loc: string; fileName: string; type: string; generatedPath: string; sourceFolder: string }) => void} fn */
function forEachClassificationCsvType(fileItems, options, fn) {
  // An explicit csvRows list keeps day-folder and full manual-count scans.
  // preUploadScope checks Flowed/CSV and direct children only, even when that
  // list includes archive / processed / nested CSVs.
  const scopeFilter = options.sourceFolder;
  const rows = classificationCsvRowsForOptions(fileItems, options);
  for (const row of rows) {
    const generatedPath = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    const fileName = getBaseName(generatedPath);
    const loc = extractLocIndexForClassification({ object_name: generatedPath, file_name: fileName });
    const type = parseVehicleTypeTokenFromFileName(fileName)
      || parsePlainClassificationTypeFromFileName(fileName);
    if (!loc || loc === "unknown" || !type) continue;
    const sourceFolder = classificationScopeFromPath(generatedPath, options);
    if (!matchesClassificationScope(sourceFolder, scopeFilter)) continue;
    fn({
      loc,
      fileName,
      type,
      generatedPath,
      sourceFolder,
    });
  }
}

/**
 * Distinct classification scopes among manual-count CSVs (day folder, collision branch, or "").
 * When any CSV is outside named scopes (e.g. Data Archive BT/Flowed/CSV), include "" so
 * missing-class checks still run alongside Day 1 / Day 2 folders in the same pick.
 */
export function collectClassificationSourceFolders(fileItems, options = {}) {
  const folders = new Set();
  let includesDefaultScope = false;
  forEachClassificationCsvType(fileItems, options, ({ sourceFolder }) => {
    if (sourceFolder) folders.add(sourceFolder);
    else includesDefaultScope = true;
  });
  if (!folders.size) return [""];
  const sorted = sortUploadDayFolders([...folders]);
  return includesDefaultScope ? ["", ...sorted] : sorted;
}

/** @returns {{ byLoc: Map, misspellings: object[], locs: Set<string> }} */
function collectClassificationUploadMeta(fileItems, options = {}) {
  const byLoc = new Map();
  const misspellings = [];
  const locs = new Set();
  /** @type {Map<string, number>} */
  const uploadTokenCounts = new Map();

  forEachClassificationCsvType(fileItems, options, ({ loc, type, sourceFolder }) => {
    const guardKey = buildUploadTokenGuardKey({ sourceFolder, loc, token: type });
    uploadTokenCounts.set(guardKey, (uploadTokenCounts.get(guardKey) || 0) + 1);
  });

  forEachClassificationCsvType(fileItems, options, ({
    loc, fileName, type, generatedPath, sourceFolder,
  }) => {
    locs.add(loc);
    const guardKey = buildUploadTokenGuardKey({ sourceFolder, loc, token: type });
    const resolution = resolveBtClassificationToken(type, { uploadTokenCounts, uploadTokenGuardKey: guardKey });
    const displayLabel = displayBtValidationFileLabel(generatedPath, fileName);
    if (resolution.status === "misspelled") {
      misspellings.push({
        loc,
        fileName,
        generatedPath,
        sourceFolder,
        displayLabel,
        token: resolution.token,
        expected: resolution.suggestedDisplay,
        canonicalKey: resolution.canonicalKey,
        typoKey: normalizeClassificationTypeKey(type),
      });
      return;
    }
    if (resolution.status === "invalid") return;
    if (!byLoc.has(loc)) byLoc.set(loc, new Map());
    byLoc.get(loc).set(resolution.canonicalKey, {
      fileName,
      displayName: resolution.displayName,
      token: type,
      generatedPath,
    });
  });

  return { byLoc, misspellings, locs };
}

/**
 * @param {Map<string, Map<string, { generatedPath?: string; fileName?: string }>>} byLoc
 * @param {string[]} locs
 * @param {string} key
 * @param {string} excludeLoc
 */
function referenceClassificationPathForKey(byLoc, locs, key, excludeLoc) {
  for (const loc of locs) {
    if (loc === excludeLoc) continue;
    const entry = byLoc.get(loc)?.get(key);
    if (entry?.generatedPath) return { ...entry, loc };
  }
  for (const loc of locs) {
    const entry = byLoc.get(loc)?.get(key);
    if (entry?.generatedPath) return { ...entry, loc };
  }
  return null;
}

/**
 * @param {{ generatedPath: string; fileName?: string; loc?: string }} reference
 * @param {string} exampleFileName
 * @param {string} missingLoc
 */
function inferMissingClassGeneratedPath(reference, exampleFileName, missingLoc) {
  const norm = String(reference.generatedPath || "").replace(/\\/g, "/");
  const slash = norm.lastIndexOf("/");
  const dir = slash >= 0 ? norm.slice(0, slash + 1) : "";
  let path = `${dir}${exampleFileName}`;
  const refLoc = reference.loc;
  if (refLoc && missingLoc && refLoc !== missingLoc) {
    path = path
      .split("/")
      .map((seg) => (seg === refLoc ? missingLoc : seg))
      .join("/");
  }
  return path.replace(/^\/+/, "");
}

/**
 * Build location → classification map from plottable manual-count CSVs.
 * @returns {Map<string, Map<string, { fileName: string; displayName: string }>>}
 */
export function buildLocationClassificationMatrix(fileItems, options = {}) {
  return collectClassificationUploadMeta(fileItems, options).byLoc;
}

/** @returns {{ loc: string; fileName: string; token: string; expected: string; canonicalKey: string; generatedPath?: string; sourceFolder?: string; displayLabel?: string }[]} */
export function findMisspelledClassificationsInUpload(fileItems, options = {}) {
  return collectClassificationUploadMeta(fileItems, options).misspellings.map(
    ({
      loc, fileName, token, expected, canonicalKey, generatedPath, sourceFolder, displayLabel,
    }) => ({
      loc,
      fileName,
      token,
      expected,
      canonicalKey,
      generatedPath,
      sourceFolder,
      displayLabel,
    }),
  );
}

/**
 * Files All Flow should read for one location and vehicle class.
 * A later append wins. When the times tie, or neither file has a time, the
 * corrected spelling wins over the misspelling (`Cars` over an older `cas`).
 * Day folders stay separate.
 * @param {object[]} files
 */
export function latestAllFlowClassFiles(files) {
  const list = Array.isArray(files) ? files : [];
  /** @type {Map<string, { file: object, epoch: number, misspelled: boolean }[]>} */
  const groups = new Map();
  const loose = new Set();
  // Peds files are grouped too. Whether a file counts as Peds can change once
  // its movements load, and a corrected Peds re-upload must still hide the
  // older misspelling while one of them is a stub.
  for (const file of list) {
    if (!file) {
      loose.add(file);
      continue;
    }
    const objectName = String(file.object_name || file.file_name || "").replace(/\\/g, "/");
    const fileName = String(file.file_name || getBaseName(objectName) || "");
    const loc = extractLocIndexForClassification({ object_name: objectName, file_name: fileName });
    const type = parseVehicleTypeTokenFromFileName(fileName)
      || parsePlainClassificationTypeFromFileName(fileName);
    const resolution = type ? resolveBtClassificationToken(type) : null;
    const classKey = resolution?.canonicalKey;
    if (!loc || loc === "unknown" || !classKey || resolution.status === "invalid") {
      loose.add(file);
      continue;
    }
    const scope = classificationScopeFromPath(objectName || fileName);
    const slot = `${scope}|${loc}|${classKey}`;
    if (!groups.has(slot)) groups.set(slot, []);
    groups.get(slot).push({
      file,
      epoch: uploadedAtEpoch(file.created_at),
      misspelled: resolution.status === "misspelled",
    });
  }
  const chosen = new Set(loose);
  for (const rows of groups.values()) {
    const maxEpoch = rows.reduce((max, row) => Math.max(max, row.epoch), 0);
    let winners = maxEpoch > 0 ? rows.filter((row) => row.epoch === maxEpoch) : rows;
    if (winners.some((row) => !row.misspelled)) {
      winners = winners.filter((row) => !row.misspelled);
    }
    for (const row of winners) chosen.add(row.file);
  }
  return attachCountDates(list.filter((file) => chosen.has(file)), files?.countDates);
}

/**
 * Misspelled vehicle-class tokens among project BT files loaded into All Flow.
 * A later append that corrects the class replaces the older misspelling.
 * @param {object[]} btFiles API file records ({ file_name, object_name, movements?, created_at? })
 */
export function findMisspelledClassificationsInAllFlowFiles(btFiles) {
  const items = latestAllFlowClassFiles(btFiles)
    .filter(isFlowCompareFile)
    .map((file) => ({
      relativePath: String(file.object_name || file.file_name || "").replace(/\\/g, "/"),
      createdAt: file.created_at,
    }))
    .filter((item) => item.relativePath);
  return findMisspelledClassificationsInUpload(items);
}

/**
 * Missing classes within one day/source folder — locations are not compared across days.
 * @returns {{ loc: string; type: string; exampleFileName: string; exampleGeneratedPath?: string; sourceFolder?: string }[]}
 */
function findMissingClassificationsInSourceFolder(fileItems, options = {}) {
  const { byLoc, misspellings, locs: locSet } = collectClassificationUploadMeta(fileItems, options);
  const locs = [...locSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (locs.length < 2) return [];
  const sourceFolder = options.sourceFolder || "";

  /** @type {Map<string, Set<string>>} canonical class present as a misspelling at this loc */
  const misspelledCanonicalByLoc = new Map();
  /** @type {Map<string, Map<string, number>>} */
  const displayCountsByKey = new Map();

  const addDisplay = (key, displayName) => {
    if (!key || !displayName) return;
    if (!displayCountsByKey.has(key)) displayCountsByKey.set(key, new Map());
    const counts = displayCountsByKey.get(key);
    counts.set(displayName, (counts.get(displayName) || 0) + 1);
  };

  for (const row of misspellings) {
    if (!row.canonicalKey) continue;
    if (!misspelledCanonicalByLoc.has(row.loc)) misspelledCanonicalByLoc.set(row.loc, new Set());
    misspelledCanonicalByLoc.get(row.loc).add(row.canonicalKey);
    addDisplay(row.canonicalKey, row.expected);
  }

  /** @type {Map<string, Set<string>>} */
  const presentKeysByLoc = new Map();
  for (const loc of locs) {
    const keys = new Set();
    for (const [key, entry] of (byLoc.get(loc) || new Map()).entries()) {
      if (!key) continue;
      keys.add(key);
      addDisplay(key, entry.token || entry.displayName || key);
    }
    presentKeysByLoc.set(loc, keys);
  }

  const allKeys = [...displayCountsByKey.keys()];
  if (allKeys.length === 0) return [];

  const displayNameForKey = (key) => preferredClassificationDisplayName(displayCountsByKey.get(key));
  const sortedKeys = [...allKeys].sort((a, b) => displayNameForKey(a).localeCompare(displayNameForKey(b)));

  const projectPrefix = (() => {
    for (const typeMap of byLoc.values()) {
      for (const entry of typeMap.values()) {
        const match = String(entry.fileName || "").match(/^(\d{2}-\d{6})\s+/i);
        if (match) return match[1];
      }
    }
    for (const row of misspellings) {
      const match = String(row.fileName || "").match(/^(\d{2}-\d{6})\s+/i);
      if (match) return match[1];
    }
    return null;
  })();

  const gaps = [];
  for (const loc of locs) {
    const present = presentKeysByLoc.get(loc) || new Set();
    const misspelledHere = misspelledCanonicalByLoc.get(loc) || new Set();
    for (const key of sortedKeys) {
      if (present.has(key)) continue;
      // Same loc already has a misspelling of this class — that's the misspelled
      // warning, not a missing file.
      if (misspelledHere.has(key)) continue;
      const type = displayNameForKey(key);
      if (!type) continue;
      const exampleFileName = projectPrefix
        ? `${projectPrefix} ${type}-${loc}.csv`
        : `${type}-${loc}.csv`;
      const reference = referenceClassificationPathForKey(byLoc, locs, key, loc);
      const exampleGeneratedPath = reference
        ? inferMissingClassGeneratedPath(reference, exampleFileName, loc)
        : null;
      gaps.push({
        loc,
        type,
        exampleFileName,
        exampleGeneratedPath,
        sourceFolder: sourceFolder || null,
      });
    }
  }

  return gaps;
}

/**
 * Find classification types missing at one or more locations, evaluated separately per day folder.
 * Singular/plural spellings of the same class (Bike/Bikes, Bus/Buses) are treated as one type.
 * @returns {{ loc: string; type: string; exampleFileName: string; exampleGeneratedPath?: string; sourceFolder?: string }[]}
 */
export function findMissingClassificationsAcrossLocations(fileItems, options = {}) {
  // Keep an explicit row list, and keep pre-upload scope when that is the only
  // instruction. Otherwise share one full manual-count scan across day folders.
  const scoped = options.csvRows || options.preUploadScope
    ? options
    : { ...options, csvRows: allCsvUploadRows(fileItems, options) };
  const folders = collectClassificationSourceFolders(fileItems, scoped);
  if (!folders.length) return [];
  return folders.flatMap((sourceFolder) =>
    findMissingClassificationsInSourceFolder(fileItems, { ...scoped, sourceFolder }),
  );
}

/**
 * @param {{ loc: string; fileName: string; token: string; expected: string }[]} rows
 * @param {{ context?: "upload" | "allFlow" }} [options]
 */
export function formatMisspelledClassificationAlert(rows, options = {}) {
  if (!rows?.length) return null;
  const { context = "upload" } = options;
  const fileLabel = (row) => row.displayLabel || row.fileName;
  const items = rows
    .slice(0, 10)
    .map((row) => formatLocFileItem(row.loc, fileLabel(row), `expected ${row.expected}`));
  const lines = rows.slice(0, 10).map(
    (row) =>
      `Location ${row.loc}: Misspelled Classification: ${row.token} in ${fileLabel(row)} (Expected ${row.expected})`,
  );
  const more = rows.length > 10 ? `\n(+${rows.length - 10} more)` : "";
  const locCount = new Set(rows.map((row) => row.loc)).size;
  const locLabel = locCount === 1 ? "1 location" : `${locCount} locations`;
  const categoryName = context === "allFlow" ? "Unknown vehicle class" : "Misspelled Classification";
  const summary = context === "allFlow"
    ? `${rows.length} unknown or misspelled vehicle class(es) at ${locLabel}. Correct filenames before using All Flow.`
    : `${rows.length} misspelled classification keyword(s) at ${locLabel}. Fix filenames before relying on missing-file checks.`;
  return uploadAlertFromCategories({
    summary,
    categories: [{ name: categoryName, items }],
    technical: `${lines.join("\n")}${more}`,
  });
}

/**
 * @param {{ loc: string; type: string; exampleFileName: string }[]} gaps
 */
export function formatMissingClassificationAlert(gaps) {
  if (!gaps?.length) return null;
  const gapLabel = (gap) => formatMissingClassFileDisplayLabel(gap);
  const items = gaps.slice(0, 10).map((gap) => formatLocFileItem(gap.loc, gapLabel(gap)));
  const lines = gaps.slice(0, 10).map(
    (gap) => `Location ${gap.loc}: Missing Class File: ${gapLabel(gap)}`,
  );
  const more = gaps.length > 10 ? `\n(+${gaps.length - 10} more)` : "";
  const locCount = new Set(gaps.map((g) => g.loc)).size;
  const locLabel = locCount === 1 ? "1 location" : `${locCount} locations`;
  return uploadAlertFromCategories({
    summary: `${gaps.length} classification file(s) appear to be missing across ${locLabel}. Each location should include the same vehicle/classification types found elsewhere in this upload.`,
    categories: [{ name: "Missing Class File", items }],
    technical: `${lines.join("\n")}${more}`,
  });
}

/**
 * @param {File} file
 * @param {number} maxBytes
 */
export async function readFileBase64Limited(file, maxBytes = MAX_BYTES_PER_FILE, options = {}) {
  const readLen = Math.min(Number(file?.size) || 0, maxBytes);
  const buffer = await readFileSlice(file, 0, readLen, {
    signal: options.signal,
    reread: options.reread || file?.reread,
  });
  const bytes = new Uint8Array(buffer);
  const parts = [];
  const chunk = 0x8000;
  const budget = frameBudget();
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunk)));
    await yieldIfNeeded(budget);
  }
  return btoa(parts.join(""));
}

/**
 * Build payload for POST /api/upload/validate-csvs (capped file count/size).
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
/**
 * @param {ReturnType<typeof plottableCsvUploadRows>} rows
 */
export async function buildCsvValidationPayloadFromRows(rows, options = {}) {
  const { signal } = options;
  return mapWithConcurrency(
    rows || [],
    CSV_PREFLIGHT_READ_CONCURRENCY,
    async (row) => {
      const item = {
        object_name: row.generatedPath,
        content_b64: await readFileBase64Limited(row.file, MAX_BYTES_PER_FILE, {
          signal,
          reread: row.reread || row.file?.reread,
        }),
        truncated: row.file.size > MAX_BYTES_PER_FILE,
      };
      options.onFile?.();
      return item;
    },
    signal,
  );
}

/** @param {import("./uploadClassification.js").FileItem[]} fileItems */
export async function buildCsvValidationPayload(fileItems) {
  return buildCsvValidationPayloadFromRows(
    preUploadCheckCsvRows(fileItems).slice(0, MAX_VALIDATE_FILES)
  );
}

/**
 * Pre-upload plottable CSV check: project ID + folder path only (no file contents).
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ filePickMode?: "folder" | "files"; projectCode?: string | null; typedProjectId?: string | null; signal?: AbortSignal }} [options]
 * @returns {{ results: { object_name: string; ok: boolean; errors: string[]; issues?: object; issue_counts?: object }[] }}
 */
export function validatePlottableCsvPathNames(fileItems, options = {}) {
  const { filePickMode, pickRoot, projectCode, typedProjectId, signal } = options;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const rows = options.rows
    ?? interleaveRowsBySourceFolder(preUploadCheckCsvRows(fileItems, { filePickMode, pickRoot }));
  const expected = normalizeTypedProjectBase(projectCode || typedProjectId || "");

  const results = [];
  for (const row of rows) {
    const object_name = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    const relativePath = row.relativePath || object_name;

    const malformed = collectMalformedProjectIdHints(relativePath);
    if (malformed.length) {
      results.push({
        object_name,
        ok: false,
        errors: [`Invalid Project ID in filename (${malformed.join(", ")}).`],
      });
      continue;
    }

    const code = extractProjectCodeFromPath(relativePath);
    if (!code) {
      results.push({
        object_name,
        ok: false,
        errors: ["No project ID (YY-NNNNNN) in filename or folder path."],
      });
      continue;
    }

    if (expected && code.toUpperCase() !== expected) {
      results.push({
        object_name,
        ok: false,
        errors: [`Project ID in path (${code}) does not match ${expected}.`],
      });
      continue;
    }

    results.push({
      object_name,
      ok: true,
      errors: [],
      issues: {},
      issue_counts: {},
    });
  }

  return { results };
}

/**
 * Validate every plottable manual-count CSV (path checks + batched content API).
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {string | undefined} requestId
 * @param {{ filePickMode?: "folder" | "files"; projectCode?: string | null; typedProjectId?: string | null; signal?: AbortSignal }} [options]
 */
export async function validateAllPlottableCsvs(fileItems, requestId, options = {}) {
  const { signal, filePickMode, pickRoot, projectCode, typedProjectId } = options;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const mode = resolveBtPreUploadCsvMode(fileItems, { filePickMode, pickRoot });
  const rows = interleaveRowsBySourceFolder(
    (await allCsvUploadRowsAsync(fileItems, { filePickMode, pickRoot })).filter((row) => {
      const relativePath = String(row.relativePath || "").replace(/\\/g, "/");
      const generatedPath = String(row.generatedPath || relativePath).replace(/\\/g, "/");
      return isBtPreUploadCheckCsvPath(relativePath, generatedPath, mode)
        && isBtManualCountCsvFileName(getBaseName(generatedPath || relativePath));
    }),
  );
  await yieldForInput();
  const pathData = validatePlottableCsvPathNames(fileItems, { ...options, rows });
  const pathByName = new Map(
    pathData.results.map((row) => [String(row.object_name || "").replace(/\\/g, "/"), row]),
  );
  if (!rows.length) return { results: [] };

  const apiRows = rows.filter((row) => {
    const name = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    return pathByName.get(name)?.ok === true;
  });

  const apiResultsByName = new Map();
  if (apiRows.length) {
    const batchSlices = [];
    for (let offset = 0; offset < apiRows.length; offset += MAX_VALIDATE_FILES) {
      batchSlices.push(apiRows.slice(offset, offset + MAX_VALIDATE_FILES));
    }

    let filesDone = 0;
    options.onProgress?.({
      done: 0,
      total: apiRows.length,
      unit: "files",
      label: "Checking CSV data quality…",
    });
    const noteFile = () => {
      filesDone += 1;
      options.onProgress?.({
        done: filesDone,
        total: apiRows.length,
        unit: "files",
        label: "Checking CSV data quality…",
      });
    };
    const batchResultLists = await mapWithConcurrency(
      batchSlices,
      CSV_VALIDATE_BATCH_CONCURRENCY,
      async (batch) => {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        try {
          const items = await buildCsvValidationPayloadFromRows(batch, { signal, onFile: noteFile });
          if (!items.length) return [];
          const data = await validateUploadCsvs(items, requestId, signal, {
            project_code: projectCode || typedProjectId || null,
          });
          return data?.results || [];
        } catch (err) {
          if (signal?.aborted || err?.name === "AbortError" || err?.code === "ERR_CANCELED") {
            throw new DOMException("Aborted", "AbortError");
          }
          const message =
            err?.message ||
            "Validation request failed for this batch; other folders were still checked.";
          return batch.map((row) =>
            incompleteValidationResult(row.generatedPath, message),
          );
        }
      },
      signal,
    );

    for (const row of batchResultLists.flat()) {
      const name = String(row.object_name || "").replace(/\\/g, "/");
      apiResultsByName.set(name, row);
    }
  }

  const results = rows.map((row) => {
    const name = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    const pathResult = pathByName.get(name);
    if (pathResult && !pathResult.ok) return pathResult;
    return apiResultsByName.get(name) || pathResult;
  });

  return { results };
}

/**
 * Map validate-csvs API payload into the same shape as validate-job-trans for Data Quality UI.
 * @param {{ results?: object[] } | null | undefined} data
 */
export function preUploadDataQualityResultFromCsvValidation(data) {
  const results = (data?.results || [])
    .filter((r) => r.ok)
    .map((r) => ({
      object_name: r.object_name,
      file_name: displayBtValidationFileLabel(r.object_name, r.file_name),
      ok: Object.values(r.issue_counts || {}).reduce((sum, count) => sum + (count || 0), 0) === 0,
      issues: r.issues || {},
      issue_counts: r.issue_counts || {},
    }));
  return {
    files_checked: results.length,
    results,
  };
}

/** Pre-upload validate-csvs rows scoped to uploaded object paths (instant Data Quality seed). */
export function csvValidationFileResultsForObjectNames(data, objectNames) {
  const allow = new Set(
    (objectNames || []).map((name) => normalizeValidationObjectName(name)).filter(Boolean),
  );
  if (!allow.size) return [];
  return preUploadDataQualityResultFromCsvValidation(data).results.filter((row) =>
    allow.has(normalizeValidationObjectName(row.object_name)),
  );
}

/**
 * True when pre-upload validation returned structured Data Quality issues.
 * Falls back to legacy string warnings when issues are absent (older API).
 * @param {{ results?: object[] } | null | undefined} data
 */
export function preUploadHasDataQualityIssues(data) {
  const results = data?.results || [];
  if (results.some((r) => r.issues || r.issue_counts)) {
    return buildBtDataQualityModel(preUploadDataQualityResultFromCsvValidation(data)).totalIssues > 0;
  }
  return results.some((r) => r.ok && (r.warnings || []).length > 0);
}

/**
 * Pre-upload alert using the same categories as post-upload Data Quality analytics.
 * Informational only — upload is not blocked (same as duplicate/missing-class warnings).
 * @param {{ results?: object[] } | null | undefined} data
 */
function issueSampleLine(row) {
  const detail = row.detail && row.detail !== "—" ? row.detail : `${row.time} · ${row.column}`;
  return `${row.fileName}: ${detail}`;
}

function dataQualityCategoriesFromModel(model) {
  const categories = [];
  for (const item of model.issueBreakdown.filter((row) => row.count > 0)) {
    const rows = model.detailRowsByKey[item.key] || [];
    const seen = new Set();
    const items = [];
    for (const row of rows) {
      const fileName = row.fileName;
      const loc = locFromFileName(getBaseName(fileName), fileName);
      const detail =
        row.detail && row.detail !== "—"
          ? row.detail
          : row.badge?.label || null;
      const dedupeKey = `${item.key}|${fileName}|${detail || ""}|${row.time || ""}|${row.column || ""}|${row.line || ""}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      items.push(formatLocFileItem(loc, fileName, detail));
    }
    if (items.length) categories.push({ name: item.label, items });
  }
  return categories;
}

function pickFolderDiverseSamples(rows, maxTotal = 8) {
  const byFolder = new Map();
  for (const row of rows || []) {
    const folder = sourceFolderFromUploadPath(row.fileName) || row.fileName || "";
    if (!byFolder.has(folder)) byFolder.set(folder, []);
    byFolder.get(folder).push(row);
  }
  const folders = [...byFolder.keys()];
  const unique = [];
  const seen = new Set();
  let index = 0;
  while (unique.length < maxTotal) {
    let added = false;
    for (const folder of folders) {
      const row = byFolder.get(folder)[index];
      if (!row) continue;
      const line = issueSampleLine(row);
      if (seen.has(line)) continue;
      seen.add(line);
      unique.push(line);
      added = true;
      if (unique.length >= maxTotal) break;
    }
    if (!added) break;
    index += 1;
  }
  return unique;
}

/**
 * Pre-upload alert using the same categories as post-upload Data Quality analytics.
 * Informational only — upload is not blocked (same as duplicate/missing-class warnings).
 * @param {{ results?: object[] } | null | undefined} data
 */
export function formatBtPreUploadDataQualityAlert(data) {
  const results = data?.results || [];
  if (!results.some((r) => r.issues || r.issue_counts)) {
    return formatCsvWarningsAlert(data);
  }

  const model = buildBtDataQualityModel(preUploadDataQualityResultFromCsvValidation(data));
  if (!model.totalIssues) return null;

  const breakdown = model.issueBreakdown.filter((item) => item.count > 0);
  const filesWithIssues = model.filesWithIssues || 0;
  const categoryLines = breakdown.map((item) => `${item.label}: ${item.count.toLocaleString()}`);
  const folderIssueCounts = new Map();
  for (const item of breakdown) {
    for (const row of model.detailRowsByKey[item.key] || []) {
      const folder = sourceFolderFromUploadPath(row.fileName);
      if (!folder) continue;
      folderIssueCounts.set(folder, (folderIssueCounts.get(folder) || 0) + 1);
    }
  }
  const folderLines = [...folderIssueCounts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([folder, count]) => `${folder}: ${count.toLocaleString()} issue${count === 1 ? "" : "s"}`);
  const sampleRows = breakdown
    .flatMap((item) => pickFolderDiverseSamples(model.detailRowsByKey[item.key] || [], 6))
    .slice(0, 12);

  const moreCategories = breakdown.length > 6 ? `\n(+${breakdown.length - 6} more categories)` : "";
  const moreSamples = sampleRows.length >= 12 ? `\n(+more issues)` : "";
  const folderNote =
    folderLines.length > 1 ? `\n\nFolders with issues:\n${folderLines.join("\n")}` : "";
  const folderSummary =
    folderLines.length > 1 ? ` in ${folderLines.length} folders` : "";

  const categories = dataQualityCategoriesFromModel(model);

  return {
    severity: "warning",
    summary: `${model.totalIssues.toLocaleString()} data quality issue${model.totalIssues === 1 ? "" : "s"} across ${filesWithIssues} file${filesWithIssues === 1 ? "" : "s"}${folderSummary}. You can still upload — the same checks appear in Data Quality after upload.`,
    findings: [...categoryLines.slice(0, 6), ...(folderLines.length > 1 ? folderLines.slice(0, 6) : [])],
    categories,
    technical: `${categoryLines.slice(0, 6).join("\n")}${moreCategories}${folderNote}${sampleRows.length ? `\n\n${sampleRows.join("\n")}${moreSamples}` : ""}`,
  };
}

/**
 * Non-blocking findings (invalid TIME rows, empty counts, unplottable cells).
 * Invalid TIME rows are skipped on plot; empty counts are stored as null.
 * The upload screen is the first place they can be reported.
 * @param {{ results?: { object_name: string; warnings?: string[] }[] }} data
 */
export function formatCsvWarningsAlert(data) {
  const flagged = (data?.results || []).filter((r) => (r.warnings || []).length);
  if (!flagged.length) return null;
  const lines = flagged.slice(0, 5).map((r) => {
    const name = displayBtValidationFileLabel(r.object_name, r.file_name);
    return `${name}: ${(r.warnings || []).join(" ")}`;
  });
  const more = flagged.length > 5 ? `\n(+${flagged.length - 5} more)` : "";
  return {
    severity: "warning",
    summary: `${flagged.length} manual-count CSV file(s) contain missing or unplottable values (empty counts, invalid TIME format, special characters, or non-numeric counts). Empty counts are stored as null; invalid rows and cells are skipped.`,
    technical: `${lines.join("\n")}${more}`,
  };
}

/**
 * @param {{ summary?: string; findings?: string[] } | null | undefined} alert
 * @returns {string[]}
 */
export function uploadAlertFindingLines(alert) {
  if (!alert) return [];
  if (Array.isArray(alert.findings) && alert.findings.length) {
    return alert.findings.map((line) => String(line || "").trim()).filter(Boolean);
  }
  return String(alert.summary || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * @param {({ severity?: string; summary: string; technical?: string; findings?: string[] } | null)[]} alerts
 */
export function mergeUploadAlerts(alerts) {
  const present = alerts.filter(Boolean);
  if (!present.length) return null;
  const findings = present.flatMap((alert) => uploadAlertFindingLines(alert));
  if (present.length === 1) {
    return { ...present[0], findings };
  }
  return {
    severity: present.some((a) => a.severity !== "warning") ? undefined : "warning",
    summary: findings.join("\n"),
    findings,
    technical: present
      .map((a) => a.technical)
      .filter(Boolean)
      .join("\n\n"),
  };
}

/**
 * @param {{ results?: { object_name: string; ok: boolean; errors: string[] }[] }} data
 */
export function formatCsvValidationAlert(data) {
  const bad = (data?.results || []).filter((r) => {
    if (r.ok) return false;
    const errors = r.errors || [];
    return !errors.some((err) => /not in scope for validation/i.test(String(err)));
  });
  if (!bad.length) return null;
  const lines = bad.slice(0, 5).map((r) => {
    const name = displayBtValidationFileLabel(r.object_name, r.file_name);
    const err = (r.errors || [])[0] || "Invalid CSV";
    return `${name}: ${err}`;
  });
  const items = bad.map((r) => {
    const path = String(r.object_name || r.file_name || "");
    const name = displayBtValidationFileLabel(path, r.file_name);
    const err = (r.errors || [])[0] || "Invalid CSV";
    return formatLocFileItem(locForValidationNotice(path, name), name, err);
  });
  const more = bad.length > 5 ? ` (+${bad.length - 5} more)` : "";
  return {
    summary: `${bad.length} manual-count CSV file(s) are empty, corrupted, or have a path/project ID problem.${more}`,
    technical: lines.join("\n"),
    categories: [{ name: "Invalid CSV", items }],
  };
}
