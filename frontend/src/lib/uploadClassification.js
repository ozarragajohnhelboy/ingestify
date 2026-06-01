import { EXCEL_EXTENSIONS, GENERATED_FOLDERS, GENERATED_ROOT_PREFIX, MANUAL_COUNT_FOLDERS } from "./uploadConstants.js";

/** @typedef {{ file: File; relativePath: string }} FileItem */

export function getBaseName(path) {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).pop() || path;
}

export function getExtension(fileName) {
  const dotIx = fileName.lastIndexOf(".");
  return dotIx > 0 ? fileName.slice(dotIx).toLowerCase() : "";
}

export function getPathInsideSelectedRoot(path) {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.length > 1 ? parts.slice(1).join("/") : getBaseName(path);
}

/**
 * Results UI: show picked root + inner path without repeating the root segment
 * (webkitRelativePath and directory pickers already include the root folder name).
 *
 * @param {string} sourceFolder  parent directory from relativePath
 * @param {string} [pickedFolderLabel]  selected root folder name
 */
export function formatFromFolderDisplayPath(sourceFolder, pickedFolderLabel) {
  const src = String(sourceFolder || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const label = String(pickedFolderLabel || "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (!label) return src;
  if (!src) return label;
  if (src === label || src.startsWith(`${label}/`)) return src;
  return `${label}/${src}`;
}

export function isSafePathSegment(value) {
  const trimmed = value.trim();
  return Boolean(trimmed) && !/[\\/]/.test(trimmed) && trimmed !== "." && trimmed !== "..";
}

export function parseProjectInput(value) {
  const trimmed = value.trim();
  if (!isSafePathSegment(trimmed)) return null;

  const parts = trimmed.split("-");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;

  if (parts.length >= 3) {
    return [parts.slice(0, 2).join("-"), parts.slice(2).join("-")];
  }

  return [trimmed];
}

export function buildDestinationPrefix(projectPathSegments, locationId) {
  const location = locationId.trim();
  return projectPathSegments && location
    ? `${GENERATED_ROOT_PREFIX}/${projectPathSegments.join("/")}/${location}`
    : "";
}

/**
 * BT-only destination prefix — no Location/Custom ID segment.
 * Resolves to  moved-from-storage/{project}  or  moved-from-storage/{project}/{sub}
 */
export function buildBtDestinationPrefix(projectPathSegments) {
  return projectPathSegments?.length
    ? `${GENERATED_ROOT_PREFIX}/${projectPathSegments.join("/")}`
    : "";
}

export function isLocationsListExcel(fileName, ext) {
  if (!EXCEL_EXTENSIONS.has(ext)) return false;
  const searchable = fileName.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  return /\blocations?\s*list\b/.test(searchable);
}

/** @param {string} generatedPath */
export function isLocationsListPlotPath(generatedPath) {
  const norm = generatedPath.replace(/\\/g, "/");
  if (!/^Manual-counts\/[^/]+$/i.test(norm)) return false;
  const fileName = getBaseName(norm);
  return isLocationsListExcel(fileName, getExtension(fileName));
}

/**
 * BT new-flow variant: Locations List Excel from *any* path (not just Manual-counts/).
 * @param {string} generatedPath  the original relative path preserved from the upload root
 */
export function isBtLocationsListPath(generatedPath) {
  const fileName = getBaseName(generatedPath.replace(/\\/g, "/"));
  return isLocationsListExcel(fileName, getExtension(fileName));
}

/**
 * Manual-count CSV recognizable from filename (NN-NNNNNN + Cars/Bikes/… token).
 * Used for File(s) pick mode where there is no Flowed/CSV/ folder in the path.
 *
 * @param {string} fileName
 */
export function isBtManualCountCsvFileName(fileName) {
  const ext = getExtension(fileName);
  if (ext !== ".csv") return false;
  if (!extractProjectCodeFromFileName(fileName)) return false;
  const route = classifyFileItem({ relativePath: fileName });
  return (
    route.folder.startsWith("Manual-counts/") &&
    route.folder !== "Manual-counts" &&
    route.folder !== "Supporting-files"
  );
}

/** @param {string} generatedPath */
export function isBtPlottableManualCountCsvPath(generatedPath) {
  const norm = generatedPath.replace(/\\/g, "/");
  const folders = MANUAL_COUNT_FOLDERS.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  if (new RegExp(`^Manual-counts\\/(${folders})\\/[^/]+\\.csv$`, "i").test(norm)) {
    return true;
  }
  return isBtManualCountCsvFileName(getBaseName(norm));
}

/**
 * BT new-flow plot-type resolver.
 * - "excel"  →  any Locations List Excel file (from any subfolder)
 * - "csv"    →  Flowed/CSV/ path, Manual-counts/<Type>/*.csv, or classifiable manual-count filename
 * - null     →  not plottable
 *
 * @param {string} generatedPath  original relative path from the selected root folder
 * @returns {"excel" | "csv" | null}
 */
export function btDbPlotType(generatedPath) {
  const norm = generatedPath.replace(/\\/g, "/");
  const fileName = getBaseName(norm);
  const ext = getExtension(fileName);
  if (isLocationsListExcel(fileName, ext)) return "excel";
  if (/\/flowed\/csv\//i.test(norm) && ext === ".csv") return "csv";
  if (isBtPlottableManualCountCsvPath(norm)) return "csv";
  return null;
}

/**
 * BT upload plan.
 * - folder mode: preserve each file's relative path under the selected root
 * BT upload: preserve each file's relative path (folder and File(s) pick modes).
 *
 * @param {import("./uploadClassification.js").FileItem[]} items
 */
export function buildBtGeneratedUploadPlan(items) {
  const uploadItems = items.map((item) => {
    const fileName = getBaseName(item.relativePath);
    const innerPath = getPathInsideSelectedRoot(item.relativePath).replace(/\\/g, "/");
    return { ...item, generatedPath: innerPath, generatedFolder: null, fileName };
  });
  return { uploadItems, totalClassified: uploadItems.length };
}

/** @param {string} fileName */
export function extractProjectCodeFromFileName(fileName) {
  const match = fileName.match(/\d{2}-\d{6}/);
  return match ? match[0] : null;
}

/** Files whose names lack an NN-NNNNNN project code (File(s) pick mode). */
export function findFilesWithoutProjectCode(items) {
  return items
    .filter((item) => !extractProjectCodeFromFileName(getBaseName(item.relativePath || "")))
    .map((item) => ({
      relativePath: item.relativePath || item.file?.name || "",
      fileName: getBaseName(item.relativePath || item.file?.name || ""),
    }));
}

/** Count NN-NNNNNN codes across selected files (any filename with a project code). */
function countProjectCodesInFiles(items) {
  const counts = new Map();
  for (const item of items) {
    const name = getBaseName(item.relativePath || "");
    const code = extractProjectCodeFromFileName(name);
    if (code) counts.set(code, (counts.get(code) || 0) + 1);
  }
  return counts;
}

/**
 * Dominant NN-NNNNNN from selected filenames (majority by file count).
 * @returns {{ code: string, count: number, total: number } | null}
 */
export function inferDominantProjectCode(items) {
  const counts = countProjectCodesInFiles(items);
  if (!counts.size) return null;
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const [code, count] = sorted[0];
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  return { code, count, total };
}

/**
 * Compare typed Project ID against the majority project code in selected files.
 * Minority outliers do not trigger a warning on their own.
 *
 * @param {{ relativePath: string }[]} items
 * @param {string} typedProjectId
 * @returns {{ hasMismatch: boolean, dominantCode: string, dominantCount: number, totalWithCode: number } | null}
 */
export function checkProjectIdMajorityMismatch(items, typedProjectId) {
  const normalized = typedProjectId.trim().toLowerCase();
  if (!normalized) return null;

  const baseMatch = normalized.match(/^(\d{2}-\d{6})/);
  const baseId = baseMatch ? baseMatch[1] : normalized;

  const dominant = inferDominantProjectCode(items);
  if (!dominant) return null;

  return {
    hasMismatch: dominant.code.toLowerCase() !== baseId,
    dominantCode: dominant.code,
    dominantCount: dominant.count,
    totalWithCode: dominant.total,
  };
}

/** @deprecated Use checkProjectIdMajorityMismatch — kept for compatibility if imported elsewhere. */
export function detectProjectIdMismatch(items, typedProjectId) {
  const result = checkProjectIdMajorityMismatch(items, typedProjectId);
  if (!result?.hasMismatch) return new Set();
  return new Set([result.dominantCode]);
}

/** Dominant NN-NNNNNN from manual-count CSV filenames (for Locations List dim_loc project). */
export function inferDominantManualCountProject(items) {
  const counts = new Map();
  for (const item of items) {
    const name = getBaseName(item.relativePath || "");
    if (!name.toLowerCase().endsWith(".csv")) continue;
    const code = extractProjectCodeFromFileName(name);
    if (code) counts.set(code, (counts.get(code) || 0) + 1);
  }
  if (!counts.size) return null;
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

export function classifyFileItem(item) {
  const fileName = getBaseName(item.relativePath);
  const searchableName = fileName.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const ext = getExtension(fileName);

  if (isLocationsListExcel(fileName, ext)) {
    return { folder: "Manual-counts", fileName };
  }

  if (ext !== ".csv") {
    return { folder: "Supporting-files", fileName: getPathInsideSelectedRoot(item.relativePath) };
  }

  const classMatch = searchableName.match(/\bclass\s+(\d{1,2})\b/);
  if (classMatch) {
    const n = parseInt(classMatch[1], 10);
    if (n >= 1 && n <= 13) {
      return { folder: `Manual-counts/Class ${n}`, fileName };
    }
  }

  const manualRules = [
    { folder: "Manual-counts/TTST", pattern: /\bttst\b/ },
    { folder: "Manual-counts/Duals", pattern: /\bduals?\b/ },
    { folder: "Manual-counts/Trucks", pattern: /\b(?:trucks?|ht)\b/ },
    { folder: "Manual-counts/Buses", pattern: /\bbus(?:es)?\b/ },
    { folder: "Manual-counts/Peds", pattern: /\b(?:peds?|pedestrian)\b/ },
    { folder: "Manual-counts/Bikes", pattern: /\bbikes?\b/ },
    { folder: "Manual-counts/Cars", pattern: /\bcars?\b/ },
    { folder: "Manual-counts/Totals", pattern: /\btotals?\b/ },
    { folder: "Manual-counts/RTOR", pattern: /\brtor\b/ },
    { folder: "Manual-counts/C-E-scooter", pattern: /\bc[\s-]?e[\s-]?scooter\b/ },
    { folder: "Manual-counts/C-scooter", pattern: /\bc[\s-]?scooter\b/ },
    { folder: "Manual-counts/E-scooter", pattern: /\be[\s-]?scooter\b/ },
    { folder: "Manual-counts/Scooter", pattern: /\bscooter\b/ },
    { folder: "Manual-counts/Golf-cart", pattern: /\bgolf[\s-]?cart\b/ },
    { folder: "Manual-counts/Others", pattern: /\bothers?\b/ },
  ];

  const match = manualRules.find((rule) => rule.pattern.test(searchableName));
  return match ? { folder: match.folder, fileName } : { folder: "Supporting-files", fileName };
}

export function buildGeneratedUploadPlan(items) {
  const byFolder = new Map(GENERATED_FOLDERS.map((folder) => [folder, []]));
  const uploadItems = [];

  for (const item of items) {
    const route = classifyFileItem(item);
    const generatedPath = `${route.folder}/${route.fileName}`;
    const row = { ...item, generatedPath, generatedFolder: route.folder, fileName: route.fileName };
    byFolder.get(route.folder)?.push(row);
    uploadItems.push(row);
  }

  return {
    byFolder: GENERATED_FOLDERS.map((folder) => ({ folder, files: byFolder.get(folder) || [] })),
    uploadItems,
    totalClassified: uploadItems.length,
  };
}

/** @returns {"excel" | "csv" | null} */
export function dbPlotType(generatedPath) {
  if (isLocationsListPlotPath(generatedPath)) return "excel";
  const folders = MANUAL_COUNT_FOLDERS.join("|");
  if (new RegExp(`^Manual-counts\\/(${folders})\\/.+\\.csv$`, "i").test(generatedPath)) return "csv";
  return null;
}

/** @param {{ filename?: string }[] | undefined} uploaded */
export function summarizeUploadedByExtension(uploaded) {
  if (!Array.isArray(uploaded) || !uploaded.length) return [];
  const counts = new Map();
  for (const item of uploaded) {
    const fileName = getBaseName(item.filename || "");
    const ext = getExtension(fileName) || "(no extension)";
    counts.set(ext, (counts.get(ext) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([ext, count]) => ({ ext, count }));
}

/**
 * Group uploaded files by extension for expandable result dropdowns.
 * @param {{ filename?: string; relativePath?: string }[] | undefined} uploaded
 */
export function groupUploadedByExtension(uploaded) {
  if (!Array.isArray(uploaded) || !uploaded.length) return [];

  /** @type {Map<string, { fileName: string; path: string; sourceFolder: string }[]>} */
  const groups = new Map();

  for (const item of uploaded) {
    const path = String(item.filename || "").replace(/\\/g, "/");
    const fileName = getBaseName(path);
    const ext = getExtension(fileName) || "(no extension)";
    const relative = String(item.relativePath || "").replace(/\\/g, "/");
    const sourceFolder = relative.includes("/") ? relative.split("/").slice(0, -1).join("/") : "";

    if (!groups.has(ext)) groups.set(ext, []);
    groups.get(ext).push({
      fileName,
      path,
      sourceFolder,
    });
  }

  return Array.from(groups.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([ext, files]) => ({
      ext,
      count: files.length,
      files: files.sort((a, b) => a.fileName.localeCompare(b.fileName)),
    }));
}

/* ------------------------------------------------------------------ */
/* BT upload completeness check                                         */
/* ------------------------------------------------------------------ */

function normBtPath(p) {
  return (p || "").replace(/\\/g, "/").toLowerCase();
}

/**
 * When the user picks a folder, paths may be `file.pdf` or `26-450017/file.pdf`.
 * Returns the shared first-segment prefix (with trailing slash) when present.
 */
function inferSelectionRootPrefix(paths) {
  if (!paths.length) return "";
  const first = normBtPath(paths[0]);
  const seg = first.split("/").filter(Boolean)[0];
  if (!seg) return "";
  const prefix = `${seg}/`;
  const allUnderPrefix = paths.every((p) => {
    const n = normBtPath(p);
    return n === seg || n.startsWith(prefix);
  });
  return allUnderPrefix ? prefix : "";
}

function stripRootPrefix(p, rootPrefix) {
  const n = normBtPath(p);
  return rootPrefix && n.startsWith(rootPrefix) ? n.slice(rootPrefix.length) : n;
}

/** True when relPath contains folderRelPath as a path segment (works with any pick root). */
function pathContainsFolder(relPath, folderRelPath) {
  const target = folderRelPath.toLowerCase().replace(/\\/g, "/").replace(/\/?$/, "/");
  const rel = relPath.toLowerCase().replace(/\\/g, "/");
  return rel.startsWith(target) || rel.includes(`/${target}`);
}

/** True when at least one selected file lives under the given folder path. */
function hasFolder({ paths, rootPrefix }, folderRelPath) {
  return paths.some((p) => {
    const rel = stripRootPrefix(p, rootPrefix);
    return pathContainsFolder(rel, folderRelPath) || pathContainsFolder(normBtPath(p), folderRelPath);
  });
}

/**
 * Match a specific expected file by location + filename pattern.
 * @param {BtCompletenessContext} ctx
 * @param {{ atRoot?: boolean, underFolder?: string, namePattern: RegExp, extPattern?: RegExp }} spec
 */
function hasFile(ctx, { atRoot = false, underFolder = null, namePattern, extPattern = null }) {
  return ctx.paths.some((p) => {
    const rel = stripRootPrefix(p, ctx.rootPrefix);
    const full = normBtPath(p);

    if (atRoot && rel.includes("/")) return false;

    if (underFolder) {
      const folder = underFolder.toLowerCase().replace(/\\/g, "/");
      if (!pathContainsFolder(rel, folder) && !pathContainsFolder(full, folder)) return false;
    }

    const filePart = rel.includes("/") ? rel.slice(rel.lastIndexOf("/") + 1) : rel;
    const base = getBaseName(filePart);
    const dotIx = base.lastIndexOf(".");
    const stem = dotIx > 0 ? base.slice(0, dotIx) : base;
    const nameTarget = extPattern ? stem : base;
    if (!namePattern.test(nameTarget)) return false;
    if (extPattern && !extPattern.test(filePart)) return false;
    return true;
  });
}

/**
 * @typedef {{ paths: string[], rootPrefix: string }} BtCompletenessContext
 */

/** Expected standard files in a BT project upload (26-450017 layout). */
export const BT_EXPECTED_FILE_CHECKS = [
  {
    key: "cover_sheet",
    label: "Cover Sheet",
    description: "Cover Sheet PDF at the project root",
    test: (ctx) =>
      hasFile(ctx, {
        atRoot: true,
        namePattern: /cover.?sheet/i,
        extPattern: /\.pdf$/i,
      }),
  },
  {
    key: "locations_list",
    label: "Locations List",
    description: "Locations List Excel at the project root",
    test: (ctx) =>
      hasFile(ctx, {
        atRoot: true,
        namePattern: /locations[_\s-]*list/i,
        extPattern: /\.(xls|xlsx)$/i,
      }),
  },
  {
    key: "map_kmz",
    label: "Project Map (.kmz)",
    description: "Project map KMZ at the project root",
    test: (ctx) =>
      hasFile(ctx, {
        atRoot: true,
        namePattern: /(?:_map\b|map v\d)/i,
        extPattern: /\.kmz$/i,
      }),
  },
  {
    key: "tmc_google_map_kmz",
    label: "TMC Google Map (.kmz)",
    description: "TMC Google Map KMZ at the project root",
    test: (ctx) =>
      hasFile(ctx, {
        atRoot: true,
        namePattern: /tmc.*google.?map|google.?map.*tmc/i,
        extPattern: /\.kmz$/i,
      }),
  },
  {
    key: "notes_txt",
    label: "Notes.txt",
    description: "Notes.txt file at the project root",
    test: (ctx) =>
      hasFile(ctx, {
        atRoot: true,
        namePattern: /^notes$/i,
        extPattern: /\.txt$/i,
      }),
  },
  {
    key: "notes_png",
    label: "Notes.png",
    description: "Notes.png image at the project root",
    test: (ctx) =>
      hasFile(ctx, {
        atRoot: true,
        namePattern: /^notes$/i,
        extPattern: /\.png$/i,
      }),
  },
  {
    key: "flowed_csv",
    label: "Flowed/CSV files",
    description: "Plottable CSV files inside Data Archive BT/Flowed/CSV/",
    test: (ctx) =>
      hasFile(ctx, {
        underFolder: "Data Archive BT/Flowed/CSV",
        namePattern: /.+/,
        extPattern: /\.csv$/i,
      }),
  },
  {
    key: "spotcheck",
    label: "Spotcheck file",
    description: "Spotcheck Excel in Data Archive BT/Raw/",
    test: (ctx) =>
      hasFile(ctx, {
        underFolder: "Data Archive BT/Raw",
        namePattern: /spotcheck/i,
        extPattern: /\.(xls|xlsx)$/i,
      }),
  },
  {
    key: "raw_wtd",
    label: "Raw WTD data (.zraw)",
    description: "Raw sensor files (.zraw) inside Data Archive BT/Raw/WTD/",
    test: (ctx) =>
      hasFile(ctx, {
        underFolder: "Data Archive BT/Raw/WTD",
        namePattern: /.+/,
        extPattern: /\.zraw$/i,
      }),
  },
  {
    key: "count_notations",
    label: "Count Notations",
    description: "Count Notations Excel inside Notes BT/",
    test: (ctx) =>
      hasFile(ctx, {
        underFolder: "Notes BT",
        namePattern: /count.?notations/i,
        extPattern: /\.(xls|xlsx)$/i,
      }),
  },
  {
    key: "screenshot_001",
    label: "Screenshot — Location 001",
    description: "North-facing photo for location 001 in Notes BT/Screenshots/",
    test: (ctx) =>
      hasFile(ctx, {
        underFolder: "Notes BT/Screenshots",
        namePattern: /-001.*north|001.*north/i,
        extPattern: /\.(jpe?g|png)$/i,
      }),
  },
  {
    key: "screenshot_002",
    label: "Screenshot — Location 002",
    description: "North-facing photo for location 002 in Notes BT/Screenshots/",
    test: (ctx) =>
      hasFile(ctx, {
        underFolder: "Notes BT/Screenshots",
        namePattern: /-002.*north|002.*north/i,
        extPattern: /\.(jpe?g|png)$/i,
      }),
  },
  {
    key: "screenshot_003",
    label: "Screenshot — Location 003",
    description: "North-facing photo for location 003 in Notes BT/Screenshots/",
    test: (ctx) =>
      hasFile(ctx, {
        underFolder: "Notes BT/Screenshots",
        namePattern: /-003.*north|003.*north/i,
        extPattern: /\.(jpe?g|png)$/i,
      }),
  },
];

/** Standard folders expected in a typical BT project upload (26-450017 layout). */
export const BT_EXPECTED_FOLDER_CHECKS = [
  {
    key: "folder_data_archive_bt",
    label: "Data Archive BT folder",
    description: "Main count-data folder (Data Archive BT/)",
    test: (ctx) => hasFolder(ctx, "Data Archive BT"),
  },
  {
    key: "folder_notes_bt",
    label: "Notes BT folder",
    description: "Field notes folder (Notes BT/)",
    test: (ctx) => hasFolder(ctx, "Notes BT"),
  },
  {
    key: "folder_export",
    label: "Export folder",
    description: "Data Archive BT/Export/ subfolder",
    test: (ctx) => hasFolder(ctx, "Data Archive BT/Export"),
  },
  {
    key: "folder_flowed",
    label: "Flowed folder",
    description: "Data Archive BT/Flowed/ subfolder",
    test: (ctx) => hasFolder(ctx, "Data Archive BT/Flowed"),
  },
  {
    key: "folder_flowed_csv",
    label: "Flowed/CSV folder",
    description: "Data Archive BT/Flowed/CSV/ subfolder (plottable CSV location)",
    test: (ctx) => hasFolder(ctx, "Data Archive BT/Flowed/CSV"),
  },
  {
    key: "folder_raw",
    label: "Raw folder",
    description: "Data Archive BT/Raw/ subfolder",
    test: (ctx) => hasFolder(ctx, "Data Archive BT/Raw"),
  },
  {
    key: "folder_raw_wtd",
    label: "Raw/WTD folder",
    description: "Data Archive BT/Raw/WTD/ subfolder (raw sensor data)",
    test: (ctx) => hasFolder(ctx, "Data Archive BT/Raw/WTD"),
  },
  {
    key: "folder_processed",
    label: "Processed folder",
    description: "Data Archive BT/Processed/ subfolder",
    test: (ctx) => hasFolder(ctx, "Data Archive BT/Processed"),
  },
  {
    key: "folder_processed_original",
    label: "Processed Original folder",
    description: "Data Archive BT/Processed Original/ subfolder",
    test: (ctx) => hasFolder(ctx, "Data Archive BT/Processed Original"),
  },
  {
    key: "folder_screenshots",
    label: "Screenshots folder",
    description: "Notes BT/Screenshots/ subfolder (intersection photos)",
    test: (ctx) => hasFolder(ctx, "Notes BT/Screenshots"),
  },
];

/** File + folder completeness checks (folder pick mode only). */
export const BT_ALL_EXPECTED_CHECKS = [
  ...BT_EXPECTED_FILE_CHECKS,
  ...BT_EXPECTED_FOLDER_CHECKS,
];

/**
 * Check a BT upload selection for missing standard files and folders.
 *
 * @param {{ relativePath: string }[]} items
 * @returns {{ key: string, label: string, description: string }[]}  missing items (empty = all present)
 */
export function checkBtUploadCompleteness(items) {
  const paths = items.map((item) => normBtPath(item.relativePath));
  const rootPrefix = inferSelectionRootPrefix(paths);
  const ctx = { paths, rootPrefix };
  return BT_ALL_EXPECTED_CHECKS.filter((check) => !check.test(ctx));
}
