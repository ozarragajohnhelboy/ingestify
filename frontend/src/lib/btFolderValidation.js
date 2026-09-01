/**
 * BT Upload folder/file selection validation (before upload starts).
 */

import {
  buildBtGeneratedUploadPlan,
  findCsvFilesWithMalformedProjectId,
  getBaseName,
  getExtension,
  isBtLocationsListPath,
  isBtManualCountCsvInScope,
  resolveBtManualCountCsvScope,
} from "./uploadClassification.js";
import { extractLocIndexForTree } from "./btFileTree.js";
import { resolveBtClassificationToken } from "./btClassificationKeywords.js";
import {
  isFlowCompareFile,
  normalizeClassificationTypeKey,
  parseVehicleTypeTokenFromFileName,
  preferredClassificationDisplayName,
} from "./flowCompareCore.js";
import { validateUploadCsvs } from "../api/upload.js";
import { sha256HexOfFiles } from "./fileHash.js";
import { buildBtDataQualityModel } from "./btDbValidationModel.js";

export { normalizeClassificationTypeKey };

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
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ filePickMode?: "folder" | "files" }} [options]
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

  const csvScope = resolveBtManualCountCsvScope(plan.uploadItems.map((r) => r.generatedPath));
  for (const row of plan.uploadItems) {
    if (isBtManualCountCsvInScope(row.generatedPath, csvScope)) plottableCsv += 1;
    else if (isBtLocationsListPath(row.generatedPath)) plottableExcel += 1;
  }

  // Always block malformed YY-NNNNNN tokens, even when all-csv scope marks every .csv plottable.
  const malformedProjectIds = findCsvFilesWithMalformedProjectId(fileItems);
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
    const csvHint =
      csvFiles > 0
        ? `${csvFiles} CSV file(s) were found, but none are valid manual-count CSVs for BT Upload.`
        : "No manual-count CSV files were found in this folder.";
    return {
      ok: false,
      summary: `${csvHint} Add at least one valid manual-count CSV (e.g. under Manual-counts/ or Flowed/csv/) before uploading.`,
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
  const plan = buildBtGeneratedUploadPlan(fileItems);
  const csvScope = resolveBtManualCountCsvScope(plan.uploadItems.map((r) => r.generatedPath));
  return plan.uploadItems.filter((row) => isBtManualCountCsvInScope(row.generatedPath, csvScope));
}

const MAX_VALIDATE_FILES = 24;
const MAX_BYTES_PER_FILE = 5 * 1024 * 1024;
const LOCAL_READ_MAX_BYTES = MAX_BYTES_PER_FILE;

/** Every .csv in the selection (including files outside Flowed/csv plot scope). */
export function allCsvUploadRows(fileItems) {
  const plan = buildBtGeneratedUploadPlan(fileItems);
  return plan.uploadItems.filter(
    (row) => getExtension(getBaseName(row.generatedPath || row.relativePath || "")) === ".csv",
  );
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

/** True when a manual-count CSV has at least one non-empty, non-zero count cell. */
export function csvTextHasMeaningfulCounts(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2 || !csvTextHasTimeHeader(lines[0])) return false;

  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(",");
    for (let j = 1; j < cols.length; j += 1) {
      const cell = cols[j]?.trim();
      if (!cell) continue;
      const n = Number(cell);
      if (!Number.isNaN(n) && n !== 0) return true;
    }
  }
  return false;
}

async function readCsvTextSample(file, maxBytes = LOCAL_READ_MAX_BYTES) {
  const readLen = Math.min(file.size, maxBytes);
  const bytes = new Uint8Array(await file.slice(0, readLen).arrayBuffer());
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/**
 * Quick client-side checks before server parse (empty, binary, unreadable UTF-8).
 * Scans every selected .csv — not only Flowed/csv plottable ones — so batch folders
 * that mix a root corrupted CSV with Flowed counts still get blocked (DEV-175 / REG21).
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @returns {Promise<{ label: string; error: string }[]>}
 */
export async function validatePlottableCsvsLocally(fileItems, options = {}) {
  const allRows = allCsvUploadRows(fileItems);
  const plottablePaths = new Set(
    plottableCsvUploadRows(fileItems, options).map((row) =>
      String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/"),
    ),
  );
  const failures = [];

  for (const row of allRows) {
    const label =
      getBaseName(row.relativePath || "") ||
      getBaseName(row.generatedPath || "") ||
      row.generatedPath ||
      "CSV file";
    const pathKey = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    const file = row.file;
    if (!file || file.size === 0) {
      failures.push({ label, error: "File is empty." });
      continue;
    }

    const readLen = Math.min(file.size, LOCAL_READ_MAX_BYTES);
    const bytes = new Uint8Array(await file.slice(0, readLen).arrayBuffer());

    if (looksLikeBinaryCsvBytes(bytes)) {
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

    // Required TIME header — only for plot-scope CSVs (other CSVs may be notes/exports).
    if (plottablePaths.has(pathKey) && !csvTextHasTimeHeader(text)) {
      failures.push({ label, error: "Missing required TIME header row." });
    }
  }

  return failures;
}

/**
 * @param {{ label: string; error: string }[]} failures
 */
export function formatLocalCsvValidationAlert(failures) {
  if (!failures.length) return null;
  const items = failures.slice(0, 5).map((f) => formatLocFileItem(locFromFileName(f.label), f.label, f.error));
  const lines = failures.slice(0, 5).map((f) => `${f.label}: ${f.error}`);
  const more = failures.length > 5 ? ` (+${failures.length - 5} more)` : "";
  return uploadAlertFromCategories({
    severity: undefined,
    summary: `${failures.length} manual-count CSV file(s) are empty or corrupted.${more}`,
    categories: [{ name: "Empty or Corrupted CSV", items }],
    technical: lines.join("\n"),
  });
}

/**
 * Group plottable CSVs that share identical raw bytes (SHA-256) but different paths/names.
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @returns {Promise<{ files: string[]; content_hash: string }[]>}
 */
export async function findDuplicateContentGroupsAmongPlottableCsvs(fileItems, options = {}) {
  const rows = plottableCsvUploadRows(fileItems, options);
  if (rows.length < 2) return [];

  const hashes = await sha256HexOfFiles(rows.map((row) => row.file));
  const byHash = new Map();
  /** @type {Map<string, File>} */
  const fileByLabel = new Map();

  for (let index = 0; index < rows.length; index += 1) {
    const hash = String(hashes[index] || "").trim().toLowerCase();
    if (!hash) continue;
    const row = rows[index];
    const label =
      getBaseName(row.generatedPath || "") ||
      getBaseName(row.relativePath || "") ||
      row.generatedPath ||
      "CSV file";
    fileByLabel.set(label.toLowerCase(), row.file);
    const bucket = byHash.get(hash) || [];
    if (!bucket.some((entry) => entry.toLowerCase() === label.toLowerCase())) {
      bucket.push(label);
    }
    byHash.set(hash, bucket);
  }

  const groups = [];
  for (const [content_hash, files] of byHash.entries()) {
    if (files.length < 2) continue;
    const sampleFile = fileByLabel.get(files[0].toLowerCase());
    if (sampleFile) {
      const text = await readCsvTextSample(sampleFile);
      if (!csvTextHasMeaningfulCounts(text)) continue;
    }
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

/** Collapse repeated rows for the same file into one alert line per category. */
function summarizeDataQualityRowsByFile(rows, sectionKey) {
  /** @type {Map<string, { row: object; count: number }>} */
  const byFile = new Map();
  for (const row of rows) {
    const bucket = byFile.get(row.fileName);
    if (!bucket) byFile.set(row.fileName, { row, count: 1 });
    else bucket.count += 1;
  }
  return [...byFile.values()].map(({ row, count }) => {
    let detail =
      row.detail && row.detail !== "—" ? String(row.detail) : `${row.time} · ${row.column}`;
    if (count > 1) {
      if (sectionKey === "empty_cells" && /^empty$/i.test(detail.trim())) {
        detail = `Empty (${count} cells)`;
      } else {
        detail = `${detail} (+${count - 1} more)`;
      }
    }
    return { ...row, detail };
  });
}

/** @param {{ files: string[]; content_hash?: string }[]} groups */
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

/** @param {(meta: { loc: string; fileName: string; type: string }) => void} fn */
function forEachPlottableCsvType(fileItems, options, fn) {
  for (const row of plottableCsvUploadRows(fileItems, options)) {
    const generatedPath = String(row.generatedPath || row.relativePath || "").replace(/\\/g, "/");
    const fileName = getBaseName(generatedPath);
    const loc = extractLocIndexForTree({ object_name: generatedPath, file_name: fileName });
    const type = parseVehicleTypeTokenFromFileName(fileName);
    if (!loc || loc === "unknown" || !type) continue;
    fn({ loc, fileName, type });
  }
}

/** @returns {{ byLoc: Map, misspellings: object[], locs: Set<string> }} */
function collectClassificationUploadMeta(fileItems, options = {}) {
  const byLoc = new Map();
  const misspellings = [];
  const locs = new Set();
  /** @type {Map<string, number>} */
  const uploadTokenCounts = new Map();

  forEachPlottableCsvType(fileItems, options, ({ type }) => {
    uploadTokenCounts.set(type, (uploadTokenCounts.get(type) || 0) + 1);
  });

  forEachPlottableCsvType(fileItems, options, ({ loc, fileName, type }) => {
    locs.add(loc);
    const resolution = resolveBtClassificationToken(type, { uploadTokenCounts });
    if (resolution.status === "misspelled") {
      misspellings.push({
        loc,
        fileName,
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
    });
  });

  return { byLoc, misspellings, locs };
}

/** @returns {Map<string, Map<string, { fileName: string; displayName: string }>>} */
export function buildLocationClassificationMatrix(fileItems, options = {}) {
  return collectClassificationUploadMeta(fileItems, options).byLoc;
}

/** @returns {{ loc: string; fileName: string; token: string; expected: string; canonicalKey: string }[]} */
export function findMisspelledClassificationsInUpload(fileItems, options = {}) {
  return collectClassificationUploadMeta(fileItems, options).misspellings.map(
    ({ loc, fileName, token, expected, canonicalKey }) => ({
      loc,
      fileName,
      token,
      expected,
      canonicalKey,
    }),
  );
}

/**
 * Misspelled vehicle-class tokens among project BT files loaded into All Flow.
 * @param {object[]} btFiles API file records ({ file_name, object_name, movements? })
 */
export function findMisspelledClassificationsInAllFlowFiles(btFiles) {
  const items = (btFiles || [])
    .filter(isFlowCompareFile)
    .map((file) => ({
      relativePath: String(file.object_name || file.file_name || "").replace(/\\/g, "/"),
    }));
  return findMisspelledClassificationsInUpload(items);
}

/**
 * Find classification types that appear in the upload but are missing at one or more locations.
 * Singular/plural spellings of the same class (Bike/Bikes, Bus/Buses) are treated as one type.
 * @returns {{ loc: string; type: string; exampleFileName: string }[]}
 */
export function findMissingClassificationsAcrossLocations(fileItems, options = {}) {
  const { byLoc, misspellings, locs: locSet } = collectClassificationUploadMeta(fileItems, options);
  const locs = [...locSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (locs.length < 2) return [];

  const typoNormKeys = new Set(misspellings.map((m) => m.typoKey));
  const misspelledTokens = new Set(misspellings.map((m) => m.token.toLowerCase()));

  /** @type {Map<string, Set<string>>} */
  const misspelledKeysByLoc = new Map();
  for (const row of misspellings) {
    if (!misspelledKeysByLoc.has(row.loc)) misspelledKeysByLoc.set(row.loc, new Set());
    const keys = misspelledKeysByLoc.get(row.loc);
    keys.add(row.canonicalKey);
    keys.add(row.typoKey);
  }

  /** @type {Map<string, Map<string, number>>} */
  const displayCountsByKey = new Map();
  /** @type {Map<string, Set<string>>} */
  const presentKeysByLoc = new Map();

  for (const loc of locs) {
    const keys = new Set();
    for (const [key, entry] of (byLoc.get(loc) || new Map()).entries()) {
      if (!key || typoNormKeys.has(key)) continue;
      keys.add(key);
      if (!displayCountsByKey.has(key)) displayCountsByKey.set(key, new Map());
      const counts = displayCountsByKey.get(key);
      const displayName = entry.displayName || key;
      if (misspelledTokens.has(displayName.toLowerCase())) continue;
      counts.set(displayName, (counts.get(displayName) || 0) + 1);
    }
    presentKeysByLoc.set(loc, keys);
  }

  const allKeys = [...displayCountsByKey.keys()].filter((key) => !typoNormKeys.has(key));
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
    return null;
  })();

  const gaps = [];
  for (const loc of locs) {
    const present = presentKeysByLoc.get(loc);
    const misspelledKeys = misspelledKeysByLoc.get(loc) || new Set();
    for (const key of sortedKeys) {
      if (present.has(key)) continue;
      if (misspelledKeys.has(key)) continue;
      const type = displayNameForKey(key);
      if (!type || misspelledTokens.has(type.toLowerCase())) continue;
      const exampleFileName = projectPrefix
        ? `${projectPrefix} ${type}-${loc}.csv`
        : `${type}-${loc}.csv`;
      if ([...misspelledTokens].some((token) => exampleFileName.toLowerCase().includes(token))) continue;
      gaps.push({ loc, type, exampleFileName });
    }
  }

  return gaps;
}

/**
 * @param {{ loc: string; fileName: string; token: string; expected: string }[]} rows
 * @param {{ context?: "upload" | "allFlow" }} [options]
 */
export function formatMisspelledClassificationAlert(rows, options = {}) {
  if (!rows?.length) return null;
  const { context = "upload" } = options;
  const items = rows
    .slice(0, 10)
    .map((row) => formatLocFileItem(row.loc, row.fileName, `expected ${row.expected}`));
  const lines = rows.slice(0, 10).map(
    (row) =>
      `Location ${row.loc}: Misspelled Classification: ${row.token} in ${row.fileName} (Expected ${row.expected})`,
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
  const items = gaps.slice(0, 10).map((gap) => formatLocFileItem(gap.loc, gap.exampleFileName));
  const lines = gaps.slice(0, 10).map((gap) => `Location ${gap.loc}: Missing File: ${gap.exampleFileName}`);
  const more = gaps.length > 10 ? `\n(+${gaps.length - 10} more)` : "";
  const locCount = new Set(gaps.map((g) => g.loc)).size;
  const locLabel = locCount === 1 ? "1 location" : `${locCount} locations`;
  return uploadAlertFromCategories({
    summary: `${gaps.length} classification file(s) appear to be missing across ${locLabel}. Each location should include the same vehicle/classification types found elsewhere in this upload.`,
    categories: [{ name: "Missing File", items }],
    technical: `${lines.join("\n")}${more}`,
  });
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
 * @param {{ filePickMode?: "folder" | "files" }} [options]
 */
export async function validateAllPlottableCsvs(fileItems, requestId, options = {}) {
  const rows = plottableCsvUploadRows(fileItems, options);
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
 * Map validate-csvs API payload into the same shape as validate-job-trans for Data Quality UI.
 * @param {{ results?: object[] } | null | undefined} data
 */
export function preUploadDataQualityResultFromCsvValidation(data) {
  const results = (data?.results || [])
    .filter((r) => r.ok)
    .map((r) => ({
      object_name: r.object_name,
      file_name: String(r.object_name || "").split("/").pop() || r.object_name,
      ok: Object.values(r.issue_counts || {}).reduce((sum, count) => sum + (count || 0), 0) === 0,
      issues: r.issues || {},
      issue_counts: r.issue_counts || {},
    }));
  return {
    files_checked: results.length,
    results,
  };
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
export function formatBtPreUploadDataQualityAlert(data) {
  const results = data?.results || [];
  if (!results.some((r) => r.issues || r.issue_counts)) {
    return formatCsvWarningsAlert(data);
  }

  const model = buildBtDataQualityModel(preUploadDataQualityResultFromCsvValidation(data));
  if (!model.totalIssues) return null;

  const breakdown = model.issueBreakdown.filter((item) => item.count > 0);
  const filesWithIssues = model.filesWithIssues || 0;
  const categories = breakdown.slice(0, 6).map((item) => ({
    name: item.label,
    items: summarizeDataQualityRowsByFile(model.detailRowsByKey[item.key] || [], item.key)
      .slice(0, 5)
      .map((row) => {
        const detail = row.detail && row.detail !== "—" ? row.detail : `${row.time} · ${row.column}`;
        return formatLocFileItem(locFromFileName(row.fileName), row.fileName, detail);
      }),
  }));
  const categoryLines = breakdown.map((item) => `${item.label}: ${item.count.toLocaleString()}`);
  const sampleRows = breakdown
    .flatMap((item) => (model.detailRowsByKey[item.key] || []).slice(0, 2))
    .slice(0, 8)
    .map((row) => {
      const detail = row.detail && row.detail !== "—" ? row.detail : `${row.time} · ${row.column}`;
      return `${row.fileName}: ${detail}`;
    });
  const moreCategories = breakdown.length > 6 ? `\n(+${breakdown.length - 6} more categories)` : "";
  const moreSamples = sampleRows.length >= 8 ? `\n(+more issues)` : "";

  return uploadAlertFromCategories({
    summary: `${model.totalIssues.toLocaleString()} data quality issue${model.totalIssues === 1 ? "" : "s"} across ${filesWithIssues} file${filesWithIssues === 1 ? "" : "s"}. You can still upload — the same checks appear in Data Quality after upload.`,
    categories,
    technical: `${categoryLines.slice(0, 6).join("\n")}${moreCategories}${sampleRows.length ? `\n\n${sampleRows.join("\n")}${moreSamples}` : ""}`,
  });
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
  const items = flagged.slice(0, 5).map((r) => {
    const fileName = r.object_name.split("/").pop();
    return formatLocFileItem(locFromFileName(fileName, r.object_name), fileName, (r.warnings || []).join(" "));
  });
  const lines = flagged.slice(0, 5).map((r) => {
    const name = r.object_name.split("/").pop();
    return `${name}: ${(r.warnings || []).join(" ")}`;
  });
  const more = flagged.length > 5 ? `\n(+${flagged.length - 5} more)` : "";
  return uploadAlertFromCategories({
    summary: `${flagged.length} manual-count CSV file(s) contain missing or unplottable values (empty counts, invalid TIME format, special characters, or non-numeric counts). Empty counts are stored as null; invalid rows and cells are skipped.`,
    categories: [{ name: "Data Quality", items }],
    technical: `${lines.join("\n")}${more}`,
  });
}

/**
 * @param {{ summary?: string; findings?: string[] } | null | undefined} alert
 * @returns {string[]}
 */
export function uploadAlertFindingLines(alert) {
  if (!alert) return [];
  if (Array.isArray(alert.categories) && alert.categories.length) {
    return alert.categories.flatMap((cat) => [cat.name, ...cat.items.map((item) => `- ${item}`)]);
  }
  if (Array.isArray(alert.findings) && alert.findings.length) {
    return alert.findings.map((line) => String(line || "").trim()).filter(Boolean);
  }
  return String(alert.summary || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * @param {({ severity?: string; summary: string; technical?: string; findings?: string[]; categories?: { name: string; items: string[] }[] } | null)[]} alerts
 */
export function mergeUploadAlerts(alerts) {
  const present = alerts.filter(Boolean);
  if (!present.length) return null;
  const categories = present.flatMap((alert) => alert.categories || []);
  const summaries = present.map((alert) => alert.summary).filter(Boolean);
  const findings = categories.length
    ? categories.flatMap((cat) => [cat.name, ...cat.items.map((item) => `- ${item}`)])
    : present.flatMap((alert) => uploadAlertFindingLines(alert));
  if (present.length === 1) {
    return { ...present[0], categories, findings };
  }
  return {
    severity: present.some((a) => a.severity !== "warning") ? undefined : "warning",
    summary: summaries.join(" "),
    categories,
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
  const bad = (data?.results || []).filter((r) => !r.ok);
  if (!bad.length) return null;
  const items = bad.slice(0, 5).map((r) => {
    const fileName = r.object_name.split("/").pop();
    return formatLocFileItem(locFromFileName(fileName, r.object_name), fileName, (r.errors || [])[0] || "Invalid CSV");
  });
  const lines = bad.slice(0, 5).map((r) => {
    const name = r.object_name.split("/").pop();
    const err = (r.errors || [])[0] || "Invalid CSV";
    return `${name}: ${err}`;
  });
  const more = bad.length > 5 ? ` (+${bad.length - 5} more)` : "";
  return uploadAlertFromCategories({
    severity: undefined,
    summary: `${bad.length} manual-count CSV file(s) are empty or corrupted.${more}`,
    categories: [{ name: "Invalid CSV", items }],
    technical: lines.join("\n"),
  });
}
