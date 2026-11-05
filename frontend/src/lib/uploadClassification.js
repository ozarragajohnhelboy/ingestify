import { EXCEL_EXTENSIONS, GENERATED_FOLDERS, GENERATED_ROOT_PREFIX, MANUAL_COUNT_FOLDERS } from "./uploadConstants.js";
import {
  isUnicodeIdentifierInput,
  notFollowedByAlnum,
  sanitizeUnicodeIdentifierInput,
  toSearchableToken,
  unicodeAlnumClass,
} from "./textChars.js";

const ALNUM6 = unicodeAlnumClass("{6,}");
const ALNUM1_5 = unicodeAlnumClass("{1,5}");
const ALNUM_PLUS = unicodeAlnumClass("+");
const NOT_ALNUM = notFollowedByAlnum();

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

const BT_PATH_SKIP_FOLDERS = new Set([
  "csv",
  "flowed",
  "manual-counts",
  "manual counts",
  "export",
  "exports",
]);

function normalizeBtUploadPath(path) {
  return String(path || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function isBtPathSkipFolder(segment) {
  return BT_PATH_SKIP_FOLDERS.has(String(segment || "").trim().toLowerCase());
}

/** Day 1, Day 2 CSV, Counted Data 26-510022 Day 3, day1. */
export function isDayFolderSegment(segment) {
  const text = String(segment || "").trim();
  if (!text) return false;
  return (
    /\bday\s*\d+\b/i.test(text)
    || /^day\d+\b/i.test(text)
    || /^day[-_\s]+\d+\b/i.test(text)
  );
}

function folderMatchesFileTypeToken(segment, fileName) {
  const folder = String(segment || "").trim();
  const name = String(fileName || "").trim();
  if (!folder || !name) return false;
  if (MANUAL_COUNT_FOLDERS.some((item) => item.toLowerCase() === folder.toLowerCase())) {
    return true;
  }
  const stem = name.replace(/\.[^.]+$/i, "").replace(/\(\d+\)$/i, "").trim();
  const typeMatch = stem.match(/^\d{2}-\d{6}\s+(.+)-\d+$/i);
  if (!typeMatch) return false;
  return typeMatch[1].trim().toLowerCase() === folder.toLowerCase();
}

function isPlacementFolderSegment(segment, fileName) {
  if (!segment || isBtPathSkipFolder(segment)) return false;
  if (folderMatchesFileTypeToken(segment, fileName)) return false;
  return true;
}

function innerHasFlowedOrManualCounts(innerFolders) {
  return innerFolders.some((segment) => {
    const text = String(segment || "").trim().toLowerCase();
    return text === "flowed" || text === "manual-counts" || text === "manual counts";
  });
}

/**
 * GCS object path for a BT folder pick.
 * Keep the day/placement folder so Day 1 and Day 2 files with the same basename
 * stay distinct. Strip the selected root only when a day folder (or Flowed /
 * Manual-counts layout) already remains underneath.
 *
 * @param {string} relativePath
 */
export function btGeneratedObjectPath(relativePath) {
  const parts = normalizeBtUploadPath(relativePath).split("/").filter(Boolean);
  if (!parts.length) return "";
  if (parts.length === 1) return parts[0];

  const fileName = parts[parts.length - 1];
  const root = parts[0];
  const rest = parts.slice(1);
  const innerFolders = rest.slice(0, -1);

  if (innerFolders.some((segment) => isDayFolderSegment(segment))) {
    return rest.join("/");
  }
  if (isDayFolderSegment(root)) {
    return parts.join("/");
  }
  if (
    isPlacementFolderSegment(root, fileName) &&
    !innerHasFlowedOrManualCounts(innerFolders) &&
    innerFolders.every(
      (segment) => isBtPathSkipFolder(segment) || folderMatchesFileTypeToken(segment, fileName),
    )
  ) {
    return parts.join("/");
  }
  // Flowed/ pick root: webkitRelativePath is CSV/26-120066 Bikes-001.csv — keep CSV/ for scope + GCS.
  if (String(root || "").trim().toLowerCase() === "csv") {
    return parts.join("/");
  }
  return rest.join("/");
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

/** BT project ID: YY- + at least 6 alphanumeric chars, optional extension (26-360050, 26-380034NYS, 26-360050-001). */
export function isNumericProjectIdInput(value) {
  const trimmed = value.trim();
  if (!trimmed || !isSafePathSegment(trimmed)) return false;

  const parts = trimmed.split("-");
  if (parts.length < 2) return false;
  if (!/^\d{2}$/.test(parts[0])) return false;
  if (!new RegExp(`^${unicodeAlnumClass("{6,}")}$`, "iu").test(parts[1])) return false;
  for (let i = 2; i < parts.length; i++) {
    if (!parts[i] || !new RegExp(`^${unicodeAlnumClass("+")}$`, "iu").test(parts[i])) return false;
  }
  return true;
}

/** Keep Unicode letters, digits, and hyphens; uppercase while typing in the Project ID field. */
export function sanitizeProjectIdInput(value) {
  return sanitizeUnicodeIdentifierInput(value);
}

function padLocationId(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  return String(Number.parseInt(digits, 10)).padStart(3, "0");
}

function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseLocationIdAdjacentToProject(stem, projectId) {
  const text = String(stem || "").trim();
  const project = String(projectId || "").trim();
  if (!text || !project) return "";
  const re = new RegExp(`${escapeRegex(project)}\\s*[-_\\s]+(\\d{1,8})(?!\\d)`, "i");
  const match = text.match(re);
  return match ? padLocationId(match[1]) : "";
}

function parseCompactPrnLocationId(stem) {
  const text = String(stem || "").trim().toUpperCase();
  if (!text) return "";
  // Compact PRN names keep the full leading numeric site token:
  // "19284N.prn" -> 19284, "311000284.prn" -> 311000284, "32333E1.prn" -> 32333.
  const compactWithDirection = text.match(/^(\d+)([NSEW])B?\d*$/);
  if (compactWithDirection) return padLocationId(compactWithDirection[1]);
  const bareNumeric = text.match(/^(\d+)$/);
  if (bareNumeric) return padLocationId(bareNumeric[1]);
  return "";
}

/** Location index from deliverable filename when not attached to a project code. */
function parseLocationIdFromDeliverableStem(stem) {
  const text = String(stem || "").trim();
  if (!text) return "";

  const prnCompact = parseCompactPrnLocationId(text);
  if (prnCompact) return prnCompact;

  const bracket = text.match(/\[(\d{1,3})\]/);
  if (bracket) return padLocationId(bracket[1]);

  const dashMatches = [...text.matchAll(/(?:^|[^\d])-\s*(\d{1,8})(?!\d)/g)];
  if (dashMatches.length) {
    return padLocationId(dashMatches[dashMatches.length - 1][1]);
  }

  const tail = text.match(/[_\s-]+(\d{1,3})$/);
  if (tail) return padLocationId(tail[1]);

  return "";
}

/** Deliverable filename → `{ projectId: YY-XXXXXX…, locationId: NNN }` (location optional). */
export function parseDeliverableIdsFromFileName(fileName) {
  const stem = getBaseName(String(fileName || "")).replace(/\.[^.]+$/i, "");
  const digitMatch = stem.match(/(\d{2}-\d{6})(?:-(\d{1,4}))?(?!\d)/i);
  if (digitMatch) {
    const projectId = digitMatch[1].toUpperCase();
    return {
      projectId,
      locationId: digitMatch[2]
        ? padLocationId(digitMatch[2])
        : (
          parseLocationIdAdjacentToProject(stem, projectId)
          || parseLocationIdFromDeliverableStem(stem)
        ),
    };
  }
  const match = stem.match(new RegExp(`(\\d{2}-${ALNUM6})(?:-(\\d{1,4}))?`, "iu"));
  if (match) {
    const projectId = match[1].toUpperCase();
    return {
      projectId,
      locationId: match[2]
        ? padLocationId(match[2])
        : (
          parseLocationIdAdjacentToProject(stem, projectId)
          || parseLocationIdFromDeliverableStem(stem)
        ),
    };
  }
  return {
    projectId: "",
    locationId: parseLocationIdFromDeliverableStem(stem),
  };
}

/** TRJ Project ID and Location / Custom ID: Unicode letters, numbers, and hyphens. */
export function isTrjIdInput(value) {
  const trimmed = String(value ?? "").trim();
  return Boolean(trimmed) && isSafePathSegment(trimmed) && isUnicodeIdentifierInput(trimmed);
}

/** Uppercase and strip disallowed characters except hyphen for TRJ / location IDs. */
export function sanitizeTrjIdInput(value) {
  return sanitizeUnicodeIdentifierInput(value);
}

export function parseProjectInput(value) {
  const trimmed = value.trim();
  if (!isNumericProjectIdInput(trimmed)) return null;

  const parts = trimmed.split("-");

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
  const searchable = toSearchableToken(fileName);
  return /\blocations?\s*list\b/.test(searchable);
}

const KMZ_EXTENSIONS = new Set([".kmz", ".kml"]);

/** @param {string} fileName @param {string} ext */
export function isKmzFile(fileName, ext) {
  const suffix = String(ext || getExtension(fileName) || "").toLowerCase();
  return KMZ_EXTENSIONS.has(suffix);
}

/**
 * BT KMZ/KML map file from any path (All Flow pin source).
 * @param {string} generatedPath
 */
export function isBtKmzPath(generatedPath) {
  const fileName = getBaseName(String(generatedPath || "").replace(/\\/g, "/"));
  return isKmzFile(fileName, getExtension(fileName));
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
 * Manual-count CSV recognizable from basename shape:
 * ``YY-NNNNNN <any type token>-<loc>.csv`` (e.g. SUV, Bobtail, Fork lift).
 * Type token is NOT whitelisted — matches backend ``parse_vehicle_type_token_from_filename``.
 *
 * @param {string} fileName
 */
export function isBtManualCountCsvFileName(fileName) {
  const ext = getExtension(fileName);
  if (ext !== ".csv") return false;
  if (!extractProjectCodeFromFileName(fileName)) return false;
  const stem = String(fileName || "")
    .replace(/\.[^.]+$/i, "")
    .replace(/\(\d+\)$/i, "")
    .trim();
  // Project-loc only (26-040072-003) — no type token.
  if (/^\d{2}-\d{6}-\d+$/i.test(stem)) return false;
  return /^\d{2}-\d{6}\s+.+\-\d+$/i.test(stem);
}

/** @param {string} generatedPath */
export function isBtPlottableManualCountCsvPath(generatedPath) {
  const norm = generatedPath.replace(/\\/g, "/");
  const folders = MANUAL_COUNT_FOLDERS.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  if (new RegExp(`^Manual-counts\\/(${folders})\\/[^/]+\\.csv$`, "i").test(norm)) {
    return true;
  }
  // Flexible type names (SUV, Bobtail, …) — not limited to MANUAL_COUNT_FOLDERS.
  return isBtManualCountCsvFileName(getBaseName(norm));
}

/** Flowed/CSV is not canonical when Flowed sits under these folders (e.g. Export/Flowed/CSV). */
const BT_NON_CANONICAL_FLOWED_PARENTS = new Set([
  "export",
  "exports",
  "processed",
  "processed original",
]);

/**
 * Path includes a Flowed/CSV directory pair (CSV is the direct child of Flowed).
 *
 * @param {string} path
 */
export function isBtCanonicalFlowedDirectoryCsvPath(path) {
  const norm = String(path || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const folders = norm.split("/").filter(Boolean);
  if (folders.length) folders.pop();
  for (let i = 0; i < folders.length - 1; i += 1) {
    if (String(folders[i] || "").toLowerCase() !== "flowed") continue;
    if (String(folders[i + 1] || "").toLowerCase() !== "csv") continue;
    const parentOfFlowed =
      i > 0 ? String(folders[i - 1] || "").trim().toLowerCase() : "";
    if (BT_NON_CANONICAL_FLOWED_PARENTS.has(parentOfFlowed)) continue;
    return true;
  }
  return false;
}

/**
 * @param {string[]} selectionPaths
 */
function selectionHasCanonicalFlowedCsvDirectory(selectionPaths) {
  return (selectionPaths || []).some((p) => isBtCanonicalFlowedDirectoryCsvPath(p));
}

/**
 * Scan a selection once. Per-file checks must reuse this — scanning every path
 * for every file freezes the tab on a 20k-file folder.
 * @param {string[]} selectionPaths
 * @param {string | null | undefined} pickRoot
 */
export function btSelectionPathFlags(selectionPaths, pickRoot) {
  const paths = selectionPaths || [];
  return {
    hasCanonicalFlowedCsv: selectionHasCanonicalFlowedCsvDirectory(paths),
    csvDirectoryUpload: batchIsCsvDirectoryUpload(paths, pickRoot),
  };
}

/**
 * CSV/… without Flowed/ in the path (user picked Flowed→CSV or the CSV folder).
 *
 * @param {string} path
 */
export function isBtStandaloneCsvDirectoryPath(path) {
  const norm = String(path || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (getExtension(getBaseName(norm)) !== ".csv") return false;
  const folders = norm.split("/").filter(Boolean);
  folders.pop();
  if (!folders.length) return false;
  if (String(folders[0] || "").toLowerCase() !== "csv") return false;
  return !folders.some((part) => String(part || "").toLowerCase() === "flowed");
}

/**
 * CSV under a day-folder count tree (Day 1 CSV/…, …/Day N/CSV/…, Counted Data … Day 3/…).
 *
 * @param {string} path
 */
export function isBtDayFolderCsvDirectoryPath(path) {
  const norm = normalizeBtUploadPath(path);
  const fileName = getBaseName(norm);
  if (getExtension(fileName) !== ".csv") return false;
  const folders = norm.split("/").filter(Boolean);
  folders.pop();
  if (!folders.length) return false;

  for (let d = 0; d < folders.length; d += 1) {
    if (!isDayFolderSegment(folders[d])) continue;
    const tail = folders.slice(d + 1);
    if (!tail.length) return true;
    if (String(tail[0] || "").toLowerCase() === "csv") return true;
    if (tail.every((seg) => folderMatchesFileTypeToken(seg, fileName))) return true;
  }
  return false;
}

/**
 * Whether empty/corrupt CSV preflight should run for this path.
 * Folder picks: Flowed/CSV, CSV/, or day-folder CSV/ trees only — not sibling archive CSVs.
 *
 * @param {string} path Generated or relative upload path
 * @param {{
 *   relativePath?: string;
 *   filePickMode?: "folder" | "files";
 *   pickRoot?: string | null;
 *   selectionPaths?: string[];
 * }} [options]
 */
export function isBtCountFolderCsvValidationPath(path, options = {}) {
  const norm = normalizeBtUploadPath(path);
  if (getExtension(getBaseName(norm)) !== ".csv") return false;

  if (options.filePickMode === "files") {
    const segments = norm.split("/").filter(Boolean);
    if (segments.length === 1) {
      return isBtManualCountCsvFileName(getBaseName(norm));
    }
  }

  const relativePath = options.relativePath
    ? normalizeBtUploadPath(options.relativePath)
    : norm;
  const candidates = [norm, relativePath].filter((p, index, list) => list.indexOf(p) === index);
  // Do not normalize the whole selection here. This runs once per file, and copying
  // 20k paths each time froze the tab during "Preparing pre-upload check".
  const selectionPaths = options.selectionPaths || candidates.map((p) => normalizeBtUploadPath(p));

  for (const candidate of candidates) {
    if (isBtCanonicalFlowedDirectoryCsvPath(candidate)) return true;
  }
  for (const candidate of candidates) {
    if (isBtStandaloneCsvDirectoryPath(candidate)) return true;
  }
  for (const candidate of candidates) {
    if (isBtDayFolderCsvDirectoryPath(candidate)) return true;
  }
  for (const candidate of candidates) {
    if (
      isBtStrictCountCsvFolderPathForSelection(candidate, selectionPaths, {
        pickRoot: options.pickRoot,
        hasCanonicalFlowedCsv: options.hasCanonicalFlowedCsv,
        csvDirectoryUpload: options.csvDirectoryUpload,
      })
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Selection looks like a CSV-folder pick (not a mixed project tree).
 *
 * @param {string[]} selectionPaths
 * @param {string | null | undefined} pickRoot
 */
function batchLooksLikeCsvFolderPick(selectionPaths, pickRoot) {
  const key = String(pickRoot || "").trim().toLowerCase();
  if (key === "csv") return true;
  const items = (selectionPaths || []).filter(Boolean);
  if (!items.length) return false;
  return items.every((raw) => {
    const norm = String(raw || "").replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = norm.split("/").filter(Boolean);
    if (parts.length <= 1) {
      return isBtManualCountCsvFileName(getBaseName(norm));
    }
    return String(parts[0] || "").toLowerCase() === "csv";
  });
}

/**
 * @param {string[]} selectionPaths
 * @param {string | null | undefined} [pickRoot]
 */
function batchIsCsvDirectoryUpload(selectionPaths, pickRoot) {
  if (!batchLooksLikeCsvFolderPick(selectionPaths, pickRoot)) return false;
  const countCsvs = (selectionPaths || []).filter((raw) => {
    const norm = String(raw || "").replace(/\\/g, "/");
    if (getExtension(getBaseName(norm)) !== ".csv") return false;
    return isBtManualCountCsvFileName(getBaseName(norm));
  });
  if (!countCsvs.length) return false;
  return countCsvs.every(
    (norm) =>
      isBtStandaloneCsvDirectoryPath(norm)
      || isBtBareFilePickManualCountCsvPath(norm),
  );
}

/**
 * Strict count-folder check; when the selection includes Flowed/CSV, ignore sibling CSV/ folders.
 *
 * @param {string} path
 * @param {string[]} selectionPaths
 */
export function isBtStrictCountCsvFolderPathForSelection(path, selectionPaths, options = {}) {
  if (isBtStrictCountCsvFolderPath(path)) return true;
  const hasCanonical = options.hasCanonicalFlowedCsv
    ?? selectionHasCanonicalFlowedCsvDirectory(selectionPaths);
  if (hasCanonical) return false;
  const csvDirectoryUpload = options.csvDirectoryUpload
    ?? batchIsCsvDirectoryUpload(selectionPaths, options.pickRoot);
  if (!csvDirectoryUpload) return false;
  return isBtStandaloneCsvDirectoryPath(path);
}

/** Folder pick roots that only queue data-count CSVs from a specific count directory. */
const BT_RESTRICTED_FOLDER_PICK_ROOTS = new Set(["data archive bt", "flowed", "csv"]);

const BT_NON_PLOT_PATH_SEGMENTS = new Set([
  "export",
  "exports",
  "processed",
  "processed original",
]);

/** @param {string | null | undefined} path */
export function pathHasBtNonPlotSegment(path) {
  return String(path || "")
    .replace(/\\/g, "/")
    .split("/")
    .some((seg) => BT_NON_PLOT_PATH_SEGMENTS.has(String(seg || "").trim().toLowerCase()));
}

/**
 * Manual-count CSV under Flowed/ but not in a Flowed/CSV/ directory (GCS-only siblings).
 *
 * @param {string | null | undefined} path
 */
export function isBtFlowedNonCsvSiblingCountPath(path) {
  const parts = String(path || "").replace(/\\/g, "/").split("/").filter(Boolean);
  const flowedIndex = parts.findIndex((seg) => String(seg || "").toLowerCase() === "flowed");
  if (flowedIndex < 0) return false;
  return String(parts[flowedIndex + 1] || "").toLowerCase() !== "csv";
}

/**
 * @param {string | null | undefined} root
 */
export function isBtRestrictedFolderPickRoot(root) {
  return BT_RESTRICTED_FOLDER_PICK_ROOTS.has(String(root || "").trim().toLowerCase());
}

/**
 * @param {import("./uploadClassification.js").FileItem[]} items
 * @returns {string | null} single webkit root segment when the pick is one folder
 */
export function inferBtFolderPickRootFromItems(items) {
  const roots = new Set();
  for (const item of items || []) {
    const parts = normalizeBtUploadPath(item.relativePath || item.file?.name || "")
      .split("/")
      .filter(Boolean);
    if (parts[0]) roots.add(parts[0]);
  }
  if (roots.size !== 1) return null;
  return [...roots][0];
}

/**
 * True when the upload path sits under any Flowed/CSV directory (uses relative path when
 * the generated path omits the Flowed segment, e.g. Flowed folder pick → CSV/…).
 *
 * @param {string} generatedPath
 * @param {string} [relativePath]
 */
export function isBtFlowedCsvDatabasePath(generatedPath, relativePath, options = {}) {
  const candidates = [generatedPath, relativePath]
    .filter(Boolean)
    .map((p) => String(p).replace(/\\/g, "/").replace(/^\/+/, ""));
  const key = String(options.pickRoot || "").trim().toLowerCase();
  if (key === "csv") {
    return candidates.some((p) => isBtManualCountCsvFileName(getBaseName(p)));
  }
  if (key === "flowed") {
    return candidates.some((p) => {
      if (isBtCanonicalFlowedDirectoryCsvPath(p)) return true;
      return p.toLowerCase().startsWith("csv/");
    });
  }
  if (candidates.some((p) => isBtCanonicalFlowedDirectoryCsvPath(p))) return true;
  const selectionPaths = options.selectionPaths || candidates;
  const hasCanonical = options.hasCanonicalFlowedCsv
    ?? selectionHasCanonicalFlowedCsvDirectory(selectionPaths);
  if (hasCanonical) return false;
  const csvDirectoryUpload = options.csvDirectoryUpload
    ?? batchIsCsvDirectoryUpload(selectionPaths, options.pickRoot);
  if (!csvDirectoryUpload) return false;
  return candidates.some((p) => isBtStandaloneCsvDirectoryPath(p));
}

/**
 * Whether a generated GCS path should be queued when the user picked Data Archive BT or Flowed.
 *
 * @param {string} generatedPath
 * @param {string} pickRoot
 * @param {{ relativePath?: string }} [options]
 */
export function shouldQueueBtRestrictedFolderPickPath(generatedPath, pickRoot, options = {}) {
  const norm = String(generatedPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (getExtension(getBaseName(norm)) !== ".csv") return false;
  if (!isBtManualCountCsvFileName(getBaseName(norm))) return false;
  return isBtFlowedCsvDatabasePath(norm, options.relativePath, { pickRoot });
}

/**
 * Folder picks: whether a manual-count CSV is extracted/plotted to the DB (not GCS queue scope).
 * All folder picks limit database scope to CSVs under Flowed/CSV directories.
 *
 * @param {string} generatedPath
 * @param {string} pickRoot
 */
export const BT_UPLOAD_FILE_BUCKET = {
  PLOT: "plot",
  ARCHIVE: "archive",
};

/**
 * @param {string[]} paths
 */
export function selectionPathsIncludeFlowedFolder(paths) {
  for (const raw of paths || []) {
    const norm = String(raw || "").replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = norm.split("/").filter(Boolean);
    if (parts.some((seg) => String(seg || "").toLowerCase() === "flowed")) return true;
  }
  return false;
}

/** Valid traffic-count CSV basename (manual-count filename shape). */
export function isBtManualCountPlottableCsvPath(path) {
  const fileName = getBaseName(String(path || "").replace(/\\/g, "/"));
  return getExtension(fileName) === ".csv" && isBtManualCountCsvFileName(fileName);
}

/**
 * Folder pick contains only traffic-count CSV files (no Excel, notes, or other CSV names).
 *
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
export function btFolderPickIsPlottableCsvOnly(fileItems) {
  const items = fileItems || [];
  if (!items.length) return false;
  return items.every((item) => {
    const path = item.relativePath || item.file?.name || "";
    return path && isBtManualCountPlottableCsvPath(path);
  });
}

/**
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
export function btFolderPickIncludesCanonicalFlowedCsv(fileItems) {
  return (fileItems || []).some((item) => {
    const path = item.relativePath || item.file?.name || "";
    return isBtCanonicalFlowedDirectoryCsvPath(path);
  });
}

/**
 * Mixed folder picks (non-count files present) require a Flowed/CSV path in the selection.
 *
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ filePickMode?: "folder" | "files"; pickRoot?: string | null }} [options]
 */
export function btMixedFolderPickRequiresFlowedCsvLayout(fileItems, options = {}) {
  if (options.filePickMode === "files") return false;
  if (isBtRestrictedFolderPickRoot(options.pickRoot)) return false;
  // CSVs that sit only in the selected folder are a valid fallback when Flowed/CSV is absent.
  if (resolveBtPreUploadCsvMode(fileItems, options) === "direct") return false;
  if (btFolderPickIsPlottableCsvOnly(fileItems)) return false;
  return !btFolderPickIncludesCanonicalFlowedCsv(fileItems);
}

/**
 * Plot (DB + validate) vs archive (GCS only) for one manual-count CSV path.
 *
 * @param {string} generatedPath
 * @param {{
 *   relativePath?: string;
 *   filePickMode?: "folder" | "files";
 *   pickRoot?: string | null;
 *   selectionHasFlowed?: boolean;
 *   selectionPaths?: string[];
 * }} options
 * @returns {"plot" | "archive"}
 */
export function classifyBtUploadFileBucket(generatedPath, options = {}) {
  const norm = String(generatedPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const relativePath = String(options.relativePath || generatedPath || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  const fileName = getBaseName(norm);
  if (getExtension(fileName) !== ".csv") return BT_UPLOAD_FILE_BUCKET.ARCHIVE;
  if (!isBtManualCountCsvFileName(fileName)) return BT_UPLOAD_FILE_BUCKET.ARCHIVE;

  if (options.filePickMode === "files") {
    return isBtManualCountCsvFileName(fileName)
      ? BT_UPLOAD_FILE_BUCKET.PLOT
      : BT_UPLOAD_FILE_BUCKET.ARCHIVE;
  }

  const pickRoot = options.pickRoot;
  if (isDayFolderSegment(pickRoot)) {
    const pickKey = String(pickRoot || "").trim().toLowerCase();
    const firstSeg = relativePath.split("/").filter(Boolean)[0]?.toLowerCase();
    if (firstSeg !== pickKey) return BT_UPLOAD_FILE_BUCKET.ARCHIVE;
  }

  const key = String(pickRoot || "").trim().toLowerCase();
  if (key === "data archive bt" || key === "flowed" || key === "csv") {
    return shouldQueueBtRestrictedFolderPickPath(generatedPath, pickRoot, { relativePath })
      ? BT_UPLOAD_FILE_BUCKET.PLOT
      : BT_UPLOAD_FILE_BUCKET.ARCHIVE;
  }

  if (pathHasBtNonPlotSegment(relativePath) || pathHasBtNonPlotSegment(norm)) {
    return BT_UPLOAD_FILE_BUCKET.ARCHIVE;
  }
  if (isBtFlowedNonCsvSiblingCountPath(relativePath) || isBtFlowedNonCsvSiblingCountPath(norm)) {
    return BT_UPLOAD_FILE_BUCKET.ARCHIVE;
  }

  const probePaths = options.selectionPaths || [relativePath, norm];
  const selectionHasFlowed =
    options.selectionHasFlowed ?? selectionPathsIncludeFlowedFolder(probePaths);
  if (options.mixedFolderRequiresFlowedCsvLayout) {
    return isBtCanonicalFlowedDirectoryCsvPath(relativePath)
      || isBtCanonicalFlowedDirectoryCsvPath(norm)
      ? BT_UPLOAD_FILE_BUCKET.PLOT
      : BT_UPLOAD_FILE_BUCKET.ARCHIVE;
  }
  if (selectionHasFlowed) {
    return isBtCanonicalFlowedDirectoryCsvPath(relativePath)
      || isBtCanonicalFlowedDirectoryCsvPath(norm)
      ? BT_UPLOAD_FILE_BUCKET.PLOT
      : BT_UPLOAD_FILE_BUCKET.ARCHIVE;
  }

  if (norm.toLowerCase().startsWith("manual-counts/")) return BT_UPLOAD_FILE_BUCKET.ARCHIVE;
  return BT_UPLOAD_FILE_BUCKET.PLOT;
}

/**
 * @param {string} generatedPath
 * @param {object} options
 */
export function isBtUploadPlotBucket(generatedPath, options = {}) {
  return classifyBtUploadFileBucket(generatedPath, options) === BT_UPLOAD_FILE_BUCKET.PLOT;
}

export function shouldQueueBtFolderUploadDatabasePath(generatedPath, pickRoot, options = {}) {
  const relativePath = String(options.relativePath || "").replace(/\\/g, "/");
  const selectionPaths = options.selectionPaths;
  return isBtUploadPlotBucket(generatedPath, {
    relativePath,
    pickRoot,
    filePickMode: options.filePickMode,
    selectionHasFlowed: options.selectionHasFlowed,
    selectionPaths,
  });
}

/**
 * Folder picks: data-count CSVs eligible for DB extract/plot (upload queue uses all allowed files).
 *
 * @param {import("./uploadClassification.js").FileItem[]} items
 * @param {{ filePickMode?: "folder" | "files"; pickRoot?: string | null }} [options]
 */
export function filterBtRestrictedFolderPickItems(items, options = {}) {
  const { filePickMode, pickRoot: pickRootArg } = options;
  if (filePickMode === "files") return items || [];
  const pickRoot = pickRootArg ?? null;
  if (!pickRoot) return items || [];
  return (items || []).filter((item) => {
    const relativePath = item.relativePath || item.file?.name || "";
    const generatedPath = btGeneratedObjectPath(relativePath);
    return shouldQueueBtFolderUploadDatabasePath(generatedPath, pickRoot, { relativePath });
  });
}

export function isBtStrictCountCsvFolderPath(generatedPath) {
  const norm = String(generatedPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (getExtension(getBaseName(norm)) !== ".csv") return false;
  return isBtCanonicalFlowedDirectoryCsvPath(norm);
}

/**
 * CSV under a Flowed/CSV directory (Export/Processed parents excluded).
 */
export function isBtFlowedCsvPath(generatedPath) {
  return isBtStrictCountCsvFolderPath(generatedPath);
}

/** Any .csv in the upload (fallback when no Flowed/ CSV is present). */
export function isBtAnyCsvPath(generatedPath) {
  const norm = String(generatedPath || "").replace(/\\/g, "/");
  return getExtension(getBaseName(norm)) === ".csv";
}

/**
 * File(s) pick: a single path segment whose basename is a data-count CSV (no CSV/ folder).
 *
 * @param {string} generatedPath
 */
export function isBtBareFilePickManualCountCsvPath(generatedPath) {
  const norm = String(generatedPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = norm.split("/").filter(Boolean);
  if (segments.length !== 1) return false;
  return isBtManualCountCsvFileName(segments[0]);
}

/**
 * CSV that sits directly in the folder the user uploaded, or a loose File(s) pick.
 * Nested paths (Day 1 CSV/, Bikes/, Export/, …) are not direct children.
 *
 * @param {string | null | undefined} relativePath webkit/drop path, including the selected root
 */
export function isBtDirectChildOfUploadedFolder(relativePath) {
  const norm = String(relativePath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!norm || getExtension(getBaseName(norm)) !== ".csv") return false;
  const inside = getPathInsideSelectedRoot(norm);
  return Boolean(inside) && !inside.includes("/");
}

/**
 * Which CSVs a folder selection may pre-check, in order:
 * - "flowed"  → Flowed/CSV exists, so only those files are checked and uploaded as counts
 * - "direct"  → no Flowed/CSV, and every CSV sits directly in the selected folder
 * - "blocked" → no Flowed/CSV, and some CSV is nested; only direct children are checked
 * - "files"   → File(s) pick
 * - "none"    → no CSV files
 *
 * @param {Array<{ relativePath?: string; generatedPath?: string; file?: { name?: string } }> | string[]} fileItems
 * @param {{ filePickMode?: "folder" | "files" }} [options]
 * @returns {"flowed" | "direct" | "blocked" | "files" | "none"}
 */
export function resolveBtPreUploadCsvMode(fileItems, options = {}) {
  if (options.filePickMode === "files") return "files";
  let hasFlowed = false;
  let hasNestedCsv = false;
  let hasDirectCsv = false;
  for (const item of fileItems || []) {
    const relativePath = String(
      typeof item === "string" ? item : (item?.relativePath || item?.file?.name || ""),
    ).replace(/\\/g, "/");
    const generatedPath = String(
      typeof item === "string" ? "" : (item?.generatedPath || ""),
    ).replace(/\\/g, "/");
    const names = [relativePath, generatedPath].filter(Boolean);
    if (!names.some((p) => getExtension(getBaseName(p)) === ".csv")) continue;
    if (names.some((p) => isBtCanonicalFlowedDirectoryCsvPath(p))) {
      hasFlowed = true;
      continue;
    }
    const primary = relativePath || generatedPath;
    if (isBtDirectChildOfUploadedFolder(primary)) {
      hasDirectCsv = true;
      continue;
    }
    const countName = isBtManualCountCsvFileName(getBaseName(primary));
    const underArchive = names.some((p) => {
      const folders = p.split("/").filter(Boolean);
      folders.pop();
      return folders.some((seg) =>
        BT_NON_CANONICAL_FLOWED_PARENTS.has(String(seg || "").trim().toLowerCase()),
      );
    });
    if (underArchive) continue;
    if (countName) hasNestedCsv = true;
  }
  if (hasFlowed) return "flowed";
  if (hasNestedCsv) return "blocked";
  if (hasDirectCsv) return "direct";
  return "none";
}

/**
 * Pre-upload checks follow resolveBtPreUploadCsvMode.
 * With no mode, a single path matches Flowed/CSV or a direct child.
 *
 * @param {string | null | undefined} relativePath
 * @param {string | null | undefined} [generatedPath]
 * @param {"flowed" | "direct" | "blocked" | "files" | "none" | null} [mode]
 */
export function isBtPreUploadCheckCsvPath(relativePath, generatedPath = "", mode = null) {
  const rel = String(relativePath || "").replace(/\\/g, "/");
  const gen = String(generatedPath || "").replace(/\\/g, "/");
  const flowed = isBtCanonicalFlowedDirectoryCsvPath(rel) || isBtCanonicalFlowedDirectoryCsvPath(gen);
  const direct = isBtDirectChildOfUploadedFolder(rel);
  if (mode === "flowed") return flowed;
  if (mode === "direct" || mode === "blocked") return direct;
  if (mode === "files") return flowed || direct;
  if (mode === "none") return false;
  return flowed || direct;
}

/**
 * Strict count-folder scope for a folder/file selection.
 * - "flowed" → at least one CSV under a folder whose name contains CSV
 * - "files"  → File(s) pick with bare data-count basenames only (no count folder in path)
 * - "none"   → no plottable manual-count CSV scope
 *
 * @param {string[]} generatedPaths
 * @param {{ filePickMode?: "folder" | "files" }} [options]
 * @returns {"flowed" | "files" | "none"}
 */
export function resolveBtManualCountCsvScope(generatedPaths, options = {}) {
  const paths = (generatedPaths || []).map((p) => String(p || "").replace(/\\/g, "/"));
  const { filePickMode, pickRoot, mixedFolderRequiresFlowedCsvLayout } = options;
  const selectionHasFlowed = selectionPathsIncludeFlowedFolder(paths);
  const mixedLayout =
    mixedFolderRequiresFlowedCsvLayout
    ?? btMixedFolderPickRequiresFlowedCsvLayout(
      paths.map((relativePath) => ({ relativePath })),
      { filePickMode, pickRoot },
    );
  const bucketCtx = {
    filePickMode,
    pickRoot,
    selectionHasFlowed,
    selectionPaths: paths,
    mixedFolderRequiresFlowedCsvLayout: mixedLayout,
  };
  const hasPlot = paths.some((p) =>
    classifyBtUploadFileBucket(p, { ...bucketCtx, relativePath: p }) === BT_UPLOAD_FILE_BUCKET.PLOT,
  );
  if (!hasPlot) return "none";
  if (filePickMode === "files") return "files";
  if (paths.length > 0 && paths.every((p) => isBtBareFilePickManualCountCsvPath(p))) return "files";
  return "flowed";
}

/**
 * Data-count CSV in scope for the current selection.
 * Folder picks: under CSV/, Flowed/CSV/, Day N CSV/, etc.
 * File(s) pick: basename-only paths with a valid manual-count filename.
 *
 * @param {string} generatedPath
 * @param {"flowed" | "files" | "none"} scope
 * @param {{ filePickMode?: "folder" | "files" }} [options]
 */
export function isBtManualCountCsvInScope(generatedPath, scope, options = {}) {
  const norm = String(generatedPath || "").replace(/\\/g, "/");
  const fileName = getBaseName(norm);
  const { filePickMode, pickRoot, relativePath } = options;
  // Resolve once. Re-copying selectionPaths on every file is quadratic for large folders.
  const selectionHasFlowed = options.selectionHasFlowed ?? selectionPathsIncludeFlowedFolder(
    options.selectionPaths?.length ? options.selectionPaths : [norm],
  );
  const bucketOpts = {
    relativePath: relativePath || norm,
    filePickMode,
    pickRoot,
    selectionHasFlowed,
    mixedFolderRequiresFlowedCsvLayout: options.mixedFolderRequiresFlowedCsvLayout,
  };
  if (filePickMode === "files") {
    return classifyBtUploadFileBucket(norm, bucketOpts) === BT_UPLOAD_FILE_BUCKET.PLOT;
  }
  if (scope === "none") return false;
  if (scope === "files") {
    return isBtBareFilePickManualCountCsvPath(norm) && isBtManualCountCsvFileName(fileName);
  }
  if (scope !== "flowed") return false;
  return classifyBtUploadFileBucket(norm, bucketOpts) === BT_UPLOAD_FILE_BUCKET.PLOT;
}

/**
 * Plot-type resolver for one BT upload selection (Flowed-first, else all CSV).
 *
 * @param {{ generatedPath: string }[]} uploadItems
 * @returns {(generatedPath: string) => "excel" | "csv" | null}
 */
export function createBtDbPlotTypeFn(uploadItems, options = {}) {
  const paths = (uploadItems || []).map((r) => r.generatedPath);
  const csvScope = resolveBtManualCountCsvScope(paths, options);
  const selectionHasFlowed = selectionPathsIncludeFlowedFolder(paths);
  const pathByGenerated = new Map(
    (uploadItems || []).map((row) => [row.generatedPath, row.relativePath || ""]),
  );
  return (generatedPath) => {
    const norm = generatedPath.replace(/\\/g, "/");
    const fileName = getBaseName(norm);
    const ext = getExtension(fileName);
    if (isKmzFile(fileName, ext)) return "kmz";
    if (isLocationsListExcel(fileName, ext)) return "excel";
    if (
      isBtManualCountCsvInScope(generatedPath, csvScope, {
        ...options,
        relativePath: pathByGenerated.get(generatedPath) || "",
        selectionHasFlowed,
      })
    ) {
      return "csv";
    }
    return null;
  };
}

/**
 * Single-path helper (no selection context). Prefer createBtDbPlotTypeFn for uploads.
 *
 * @param {string} generatedPath
 * @returns {"excel" | "kmz" | "csv" | null}
 */
export function btDbPlotType(generatedPath) {
  const norm = String(generatedPath || "").replace(/\\/g, "/");
  const fileName = getBaseName(norm);
  const ext = getExtension(fileName);
  if (isKmzFile(fileName, ext)) return "kmz";
  if (isLocationsListExcel(fileName, ext)) return "excel";
  if (!isBtManualCountCsvFileName(fileName)) return null;
  if (isBtStrictCountCsvFolderPath(norm) || isBtBareFilePickManualCountCsvPath(norm)) {
    return "csv";
  }
  return null;
}

/**
 * @param {{ filename: string }[]} uploadedItems
 */
export function filterBtPlottableCsvUploads(uploadedItems, options = {}) {
  const list = uploadedItems || [];
  if (!list.length) return [];
  const filenames = list.map((item) => item.filename);
  const scope = resolveBtManualCountCsvScope(filenames, options);
  const selectionHasFlowed = selectionPathsIncludeFlowedFolder(filenames);
  return list.filter((item) =>
    isBtManualCountCsvInScope(item.filename, scope, {
      ...options,
      selectionHasFlowed,
    }),
  );
}

/**
 * BT upload plan.
 * - folder mode: preserve each file's relative path under the selected root
 * BT upload: preserve each file's relative path (folder and File(s) pick modes).
 *
 * @param {import("./uploadClassification.js").FileItem[]} items
 * @param {{ filePickMode?: "folder" | "files"; pickRoot?: string | null }} [options]
 */
export function buildBtGeneratedUploadPlan(items, options = {}) {
  const queuedItems = items || [];
  const uploadItems = queuedItems.map((item) => {
    const fileName = getBaseName(item.relativePath);
    const generatedPath = btGeneratedObjectPath(item.relativePath);
    return { ...item, generatedPath, generatedFolder: null, fileName };
  });
  return { uploadItems, totalClassified: uploadItems.length };
}

/** @param {string} fileName */
export function extractProjectCodesFromFileName(fileName) {
  const text = String(fileName || "");
  const seen = new Set();
  const out = [];
  const add = (raw) => {
    const code = String(raw || "").toUpperCase();
    if (!code || seen.has(code)) return;
    seen.add(code);
    out.push(code);
  };
  // Prefer YY-NNNNNN. Letter suffixes glued on (ALT, SYNCHRO, TRAFFIX, NYS, …)
  // are file/tool variants of the same project — not distinct project IDs.
  for (const match of text.matchAll(/\d{2}-\d{6}(?!\d)/g)) add(match[0]);
  if (out.length) return out;
  const alphaRe = new RegExp(`\\d{2}-${ALNUM6}${NOT_ALNUM}`, "giu");
  for (const match of text.matchAll(alphaRe)) add(match[0]);
  return out;
}

export function extractProjectCodeFromFileName(fileName) {
  return extractProjectCodesFromFileName(fileName)[0] || null;
}

/**
 * Project ID fragment in a filename or folder segment that looks like YY-… but is not YY-XXXXXX….
 * @param {string} text
 * @returns {string | null}
 */
export function extractMalformedProjectIdToken(text) {
  const value = String(text || "");
  if (!value || new RegExp(`\\d{2}-${ALNUM6}`, "iu").test(value)) return null;

  const shortToken = value.match(new RegExp(`\\b(\\d{2}-${ALNUM1_5})${NOT_ALNUM}`, "iu"));
  if (shortToken) return shortToken[1].toUpperCase();

  return null;
}

/**
 * Collect malformed project ID tokens from a CSV path (basename and parent folders).
 * @param {string} relativePath
 * @returns {string[]}
 */
export function collectMalformedProjectIdHints(relativePath) {
  const path = String(relativePath || "").replace(/\\/g, "/");
  const fileName = getBaseName(path);
  const hints = new Set();

  if (!extractProjectCodeFromFileName(fileName)) {
    const fileHint = extractMalformedProjectIdToken(fileName);
    if (fileHint) hints.add(fileHint);
  }

  for (const segment of path.split("/").filter(Boolean)) {
    if (segment === fileName) continue;
    if (new RegExp(`^(\\d{2}-${ALNUM6})(?:-${ALNUM_PLUS})?$`, "iu").test(segment)) continue;
    const segmentHint = extractMalformedProjectIdToken(segment);
    if (segmentHint) hints.add(segmentHint);
  }

  return [...hints];
}

/**
 * CSV files whose path/filename contains a project ID that is not valid YY-XXXXXX.
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 * @param {{ plottableOnly?: boolean }} [options]
 *   plottableOnly — when true, only .csv files under a Flowed/CSV directory (ignore Export, Bikes, etc.)
 * @returns {{ relativePath: string; fileName: string; projectIdHint: string }[]}
 */
export function findCsvFilesWithMalformedProjectId(fileItems, options = {}) {
  let items = fileItems || [];
  if (options.plottableOnly) {
    const plan = buildBtGeneratedUploadPlan(items);
    const generatedPaths = plan.uploadItems.map((row) => row.generatedPath);
    const selectionFlags = btSelectionPathFlags(generatedPaths, options.pickRoot);
    items = plan.uploadItems.filter((row) =>
      isBtStrictCountCsvFolderPathForSelection(row.generatedPath, generatedPaths, {
        pickRoot: options.pickRoot,
        ...selectionFlags,
      })
      || isBtFlowedCsvDatabasePath(row.generatedPath, row.relativePath, {
        pickRoot: options.pickRoot,
        selectionPaths: generatedPaths,
        ...selectionFlags,
      }),
    );
  }

  const results = [];
  for (const item of items) {
    const relativePath = item.relativePath || item.file?.name || "";
    const fileName = getBaseName(relativePath);
    if (getExtension(fileName) !== ".csv") continue;
    if (extractProjectCodeFromPath(relativePath)) continue;

    const hints = collectMalformedProjectIdHints(relativePath);
    if (!hints.length) continue;

    results.push({
      relativePath,
      fileName,
      projectIdHint: hints.join(", "),
    });
  }
  return results;
}

/**
 * Project code from filename, or from a parent folder segment (e.g. 26-450017/Cars/file.csv).
 * @param {string} relativePath
 */
export function extractProjectCodeFromPath(relativePath) {
  const path = String(relativePath || "").replace(/\\/g, "/");
  const fileName = getBaseName(path);
  const fromFileName = extractProjectCodeFromFileName(fileName);
  if (fromFileName) return fromFileName;

  for (const segment of path.split("/").filter(Boolean)) {
    if (segment === fileName) continue;
    // Folder names like 26-120066ALT / 26-120066-Manual still resolve to YY-NNNNNN.
    const digit = segment.match(/^(\d{2}-\d{6})(?!\d)/i);
    if (digit) return digit[1].toUpperCase();
    const exact = segment.match(new RegExp(`^(\\d{2}-${ALNUM6})(?:-${ALNUM_PLUS})?$`, "iu"));
    if (exact) return exact[1].toUpperCase();
  }
  return null;
}

/** Files whose paths lack an NN-XXXXXX project code (filename or folder). */
export function findFilesWithoutProjectCode(items) {
  return items
    .filter((item) => !extractProjectCodeFromPath(item.relativePath || item.file?.name || ""))
    .map((item) => ({
      relativePath: item.relativePath || item.file?.name || "",
      fileName: getBaseName(item.relativePath || item.file?.name || ""),
    }));
}

/** Normalize typed Project ID to base NN-XXXXXX for filename comparison. */
export function normalizeTypedProjectBase(typedProjectId) {
  const normalized = String(typedProjectId || "").trim().toUpperCase();
  if (!normalized) return null;
  // Prefer YY-NNNNNN core (26-380034NYS / 26-430064-001 → 26-380034 / 26-430064).
  const digitBase = normalized.match(/^(\d{2}-\d{6})/);
  if (digitBase) return digitBase[1];
  const baseMatch = normalized.match(new RegExp(`^(\\d{2}-${ALNUM6})`, "u"));
  return baseMatch ? baseMatch[1] : normalized;
}

/**
 * Files whose project code (filename or folder) differs from the typed Project ID.
 */
export function findFilesWithProjectCodeMismatch(items, typedProjectId) {
  const expected = normalizeTypedProjectBase(typedProjectId);
  if (!expected) return [];

  const mismatched = [];
  for (const item of items) {
    const relativePath = item.relativePath || item.file?.name || "";
    const fileName = getBaseName(relativePath);
    const code = extractProjectCodeFromPath(relativePath);
    if (!code) continue;
    if (code.toUpperCase() !== expected) {
      mismatched.push({
        relativePath,
        fileName,
        fileProjectCode: code,
        expectedProjectCode: expected,
      });
    }
  }
  return mismatched;
}

/**
 * Summary when the selection contains multiple distinct project codes.
 * @returns {{ codes: { code: string, count: number }[] } | null}
 */
export function getMixedProjectCodesSummary(items) {
  const counts = countProjectCodesInFiles(items);
  if (counts.size <= 1) return null;
  const codes = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([code, count]) => ({ code, count }));
  return { codes };
}

/** @param {FileItem[]} items */
function summarizeFileItemsByExtension(items) {
  const byExt = new Map();
  for (const item of items || []) {
    const fileName = getBaseName(item.relativePath || item.file?.name || "");
    const ext = getExtension(fileName) || "(no extension)";
    byExt.set(ext, (byExt.get(ext) || 0) + 1);
  }
  return [...byExt.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * Group BT folder/file selections by detected project code for multi-project picks.
 * @param {FileItem[]} items
 * @returns {{ code: string | null, label: string, count: number, byExtension: [string, number][] }[]}
 */
export function buildBtProjectCodeGroups(items) {
  const groups = new Map();
  const unassigned = [];

  for (const item of items || []) {
    const path = item.relativePath || item.file?.name || "";
    const code = extractProjectCodeFromPath(path);
    if (!code) {
      unassigned.push(item);
      continue;
    }
    const key = code.toUpperCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const result = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([code, groupItems]) => ({
      code,
      label: code,
      count: groupItems.length,
      byExtension: summarizeFileItemsByExtension(groupItems),
    }));

  if (unassigned.length) {
    result.push({
      code: null,
      label: "Unassigned",
      count: unassigned.length,
      byExtension: summarizeFileItemsByExtension(unassigned),
    });
  }

  return result;
}

/** Keep only files whose path/filename resolves to the given project code. */
export function filterFileItemsByProjectCode(items, projectCode) {
  const expected = String(projectCode || "").trim().toUpperCase();
  if (!expected) return [];
  return (items || []).filter((item) => {
    const path = item.relativePath || item.file?.name || "";
    const code = extractProjectCodeFromPath(path);
    return code?.toUpperCase() === expected;
  });
}

/** Stable identity for a project-scoped file selection (paths, sizes, lastModified). */
export function btProjectFileSignature(items) {
  const list = items || [];
  if (!list.length) return "";
  const parts = new Array(list.length);
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const path = String(item.relativePath || item.file?.name || "").replace(/\\/g, "/");
    parts[i] = `${path}:${item.file?.size ?? 0}:${item.file?.lastModified ?? 0}`;
  }
  parts.sort();
  let hash = 0x811c9dc5;
  for (let p = 0; p < parts.length; p += 1) {
    const part = parts[p];
    for (let i = 0; i < part.length; i += 1) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0x7c;
    hash = Math.imul(hash, 0x01000193);
  }
  return `${parts.length}:${hash >>> 0}`;
}

/** Count NN-NNNNNN codes across selected files (filename or folder path). */
function countProjectCodesInFiles(items) {
  const counts = new Map();
  for (const item of items) {
    const path = item.relativePath || item.file?.name || "";
    const code = extractProjectCodeFromPath(path);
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
 * Infer TRJ Project ID from a local folder pick (root folder name and/or file paths).
 * @param {FileItem[]} items
 * @param {string} rootName
 */
export function inferTrjProjectIdFromLocalFolder(items, rootName) {
  const root = String(rootName || "").trim();
  const fromRoot = extractProjectCodeFromPath(root) || extractProjectCodeFromFileName(root);
  if (fromRoot) return fromRoot.toUpperCase();
  const dominant = inferDominantProjectCode(items);
  return dominant?.code ? dominant.code.toUpperCase() : "";
}

/** Infer an exact YY-XXXXXX project code from a selected GCS folder path. */
export function extractProjectCodeFromTrjFolder(prefix) {
  const match = String(prefix || "").match(
    /(?:^|[^\p{L}\p{N}])([\p{L}\p{N}]{2}-[\p{L}\p{N}]{6})(?=$|[^\p{L}\p{N}])/u,
  );
  return match?.[1] || "";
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
  const baseId = normalizeTypedProjectBase(typedProjectId);
  if (!baseId) return null;

  const dominant = inferDominantProjectCode(items);
  if (!dominant) return null;

  return {
    hasMismatch: dominant.code.toUpperCase() !== baseId,
    dominantCode: dominant.code,
    dominantCount: dominant.count,
    totalWithCode: dominant.total,
  };
}

/** Dominant NN-NNNNNN from manual-count CSV filenames (for Locations List dim_loc project). */
export function inferDominantManualCountProject(items) {
  const counts = new Map();
  for (const item of items) {
    const path = item.relativePath || item.file?.name || "";
    const name = getBaseName(path);
    if (!name.toLowerCase().endsWith(".csv")) continue;
    const code = extractProjectCodeFromPath(path);
    if (code) counts.set(code, (counts.get(code) || 0) + 1);
  }
  if (!counts.size) return null;
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

export function classifyFileItem(item) {
  const fileName = getBaseName(item.relativePath);
  const searchableName = toSearchableToken(fileName);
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
  // Data-count CSVs under a folder whose name contains CSV (CSV, Flowed/CSV, Day 1 CSV, …).
  return btDbPlotType(generatedPath);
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
