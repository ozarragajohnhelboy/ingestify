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
  const typeMatch = stem.match(/^\d{2}-\d{6}\s+(.+)-\d{1,3}(?:-\d+)*$/i);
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
  if (/^\d{2}-\d{6}-\d{3}$/i.test(stem)) return false;
  return /^\d{2}-\d{6}\s+.+\-\d{1,3}(?:-\d+)*$/i.test(stem);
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

const PROJECT_WRAPPER_RE = /^\d{2}-\d{6}\b/i;
/** "CSV", "Day 1 CSV", "Day 2 CSV" — not a substring inside an unrelated word. */
const CSV_IN_FOLDER_RE = /\bcsv\b/i;
/** Parents allowed directly above a folder named exactly CSV. */
const ALLOWED_CSV_PARENT_KEYS = new Set(["", "flowed", "data archive bt/flowed"]);
/** Flowed/CSV is not canonical when Flowed sits under these folders (e.g. Export/Flowed/CSV). */
const BT_NON_CANONICAL_FLOWED_PARENTS = new Set([
  "export",
  "exports",
  "processed",
  "processed original",
]);
/** Data Archive BT/Flowed/CSV anywhere in an upload path (any depth). */
const DATA_ARCHIVE_FLOWED_CSV_PATH_RE = /(?:^|\/)data archive bt\/flowed\/csv(?:\/|$)/i;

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
 * @param {string} path
 */
function isBtDayNamedCountFolderPath(path) {
  const norm = String(path || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const folders = norm.split("/").filter(Boolean);
  if (folders.length) folders.pop();
  return folders.some((part) => {
    const text = String(part || "").trim();
    return CSV_IN_FOLDER_RE.test(text) && text.toLowerCase() !== "csv";
  });
}

/**
 * @param {string[]} selectionPaths
 */
function selectionHasCanonicalFlowedCsvDirectory(selectionPaths) {
  return (selectionPaths || []).some((p) => isBtCanonicalFlowedDirectoryCsvPath(p));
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
 * @param {string} path
 */
function isBtCsvDirectoryUnderDayFolder(path) {
  const norm = String(path || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const folders = norm.split("/").filter(Boolean);
  if (folders.length) folders.pop();
  for (let i = 0; i < folders.length; i += 1) {
    if (String(folders[i] || "").toLowerCase() !== "csv") continue;
    const before = folders.slice(0, i);
    if (before.length === 1 && isDayFolderSegment(before[0])) return true;
  }
  return false;
}

/**
 * Strict count-folder check; when the selection includes Flowed/CSV, ignore sibling CSV/ folders.
 *
 * @param {string} path
 * @param {string[]} selectionPaths
 */
export function isBtStrictCountCsvFolderPathForSelection(path, selectionPaths, options = {}) {
  if (isBtStrictCountCsvFolderPath(path)) return true;
  if (selectionHasCanonicalFlowedCsvDirectory(selectionPaths)) return false;
  if (!batchIsCsvDirectoryUpload(selectionPaths, options.pickRoot)) return false;
  return isBtStandaloneCsvDirectoryPath(path);
}

/**
 * Folders directly above a segment named CSV — allows nested project/extra folders
 * before Flowed/CSV or Data Archive BT/Flowed/CSV.
 *
 * @param {string[]} beforeFolders
 */
function isAllowedCsvParentChain(beforeFolders) {
  const before = [...beforeFolders];
  while (before.length && PROJECT_WRAPPER_RE.test(String(before[0] || "").trim())) {
    before.shift();
  }
  const key = before.map((part) => String(part || "").toLowerCase()).join("/");
  if (ALLOWED_CSV_PARENT_KEYS.has(key)) return true;
  const lower = before.map((part) => String(part || "").trim().toLowerCase());
  if (lower.length >= 2 && lower[lower.length - 1] === "flowed" && lower[lower.length - 2] === "data archive bt") {
    return true;
  }
  if (lower.length >= 1 && lower[lower.length - 1] === "flowed") {
    const parentOfFlowed = lower.length >= 2 ? lower[lower.length - 2] : "";
    if (BT_NON_CANONICAL_FLOWED_PARENTS.has(parentOfFlowed)) return false;
    return true;
  }
  if (!lower.length) return true;
  return false;
}

/**
 * Count-data CSV directory.
 * Allowed: CSV/, Flowed/CSV/, Data Archive BT/Flowed/CSV/, Day 1 CSV/, Day 3/CSV/.
 * A leading project folder may wrap those. Processed/CSV/ and Export/ do not match.
 *
 * @param {string} generatedPath
 */
/** Folder pick roots that only queue data-count CSVs from a specific count directory. */
const BT_RESTRICTED_FOLDER_PICK_ROOTS = new Set(["data archive bt", "flowed", "csv"]);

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
 * Manual-count CSV paths under Data Archive BT/Flowed/CSV (after {@link btGeneratedObjectPath}).
 *
 * @param {string} generatedPath
 */
export function isBtDataArchiveFlowedCsvDatabasePath(path) {
  const norm = String(path || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!norm) return false;
  return DATA_ARCHIVE_FLOWED_CSV_PATH_RE.test(norm);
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
  if (selectionHasCanonicalFlowedCsvDirectory(selectionPaths)) return false;
  if (!batchIsCsvDirectoryUpload(selectionPaths, options.pickRoot)) return false;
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
export function shouldQueueBtFolderUploadDatabasePath(generatedPath, pickRoot, options = {}) {
  const relativePath = String(options.relativePath || "").replace(/\\/g, "/");
  const key = String(pickRoot || "").trim().toLowerCase();
  if (key === "data archive bt" || key === "flowed" || key === "csv") {
    return shouldQueueBtRestrictedFolderPickPath(generatedPath, pickRoot, { relativePath });
  }
  if (!isBtManualCountCsvFileName(getBaseName(String(generatedPath || "").replace(/\\/g, "/")))) {
    return false;
  }
  if (isDayFolderSegment(pickRoot) && !relativePath) return false;
  return isBtFlowedCsvDatabasePath(generatedPath, relativePath);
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
  const paths = generatedPaths || [];
  const { filePickMode, pickRoot } = options;
  if (filePickMode === "folder" && pickRoot) {
    const key = String(pickRoot || "").trim().toLowerCase();
    if (key === "data archive bt" || key === "flowed" || key === "csv") {
      if (paths.some((p) => isBtFlowedCsvDatabasePath(p, null, { pickRoot }))) return "flowed";
      return "none";
    }
    if (paths.some((p) => isBtCanonicalFlowedDirectoryCsvPath(p))) return "flowed";
    return "none";
  }
  if (paths.some((p) => isBtStrictCountCsvFolderPathForSelection(p, paths, options))) return "flowed";
  if (filePickMode === "files") {
    const hasManualCountBasename = paths.some((p) =>
      isBtManualCountCsvFileName(getBaseName(String(p || "").replace(/\\/g, "/"))),
    );
    return hasManualCountBasename ? "files" : "none";
  }
  if (paths.some((p) => isBtBareFilePickManualCountCsvPath(p))) return "files";
  return "none";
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
  const fileName = getBaseName(String(generatedPath || "").replace(/\\/g, "/"));
  const { filePickMode, pickRoot, relativePath } = options;
  if (filePickMode === "files") {
    return isBtManualCountCsvFileName(fileName);
  }
  if (filePickMode === "folder" && pickRoot) {
    if (!isBtManualCountCsvFileName(fileName)) return false;
    return shouldQueueBtFolderUploadDatabasePath(generatedPath, pickRoot, {
      relativePath: relativePath || generatedPath,
    });
  }
  if (scope === "files") {
    if (options.filePickMode === "files") {
      return isBtManualCountCsvFileName(fileName);
    }
    return isBtBareFilePickManualCountCsvPath(generatedPath);
  }
  if (scope !== "flowed") return false;
  if (
    !isBtFlowedCsvDatabasePath(generatedPath, relativePath, {
      pickRoot: options.pickRoot,
      selectionPaths: options.selectionPaths,
    })
  ) {
    return false;
  }
  return isBtManualCountCsvFileName(fileName);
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
        selectionPaths: paths,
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
  return list.filter((item) =>
    isBtManualCountCsvInScope(item.filename, scope, {
      ...options,
      selectionPaths: filenames,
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
export function extractProjectCodeFromFileName(fileName) {
  const text = String(fileName || "");
  // Prefer YY-NNNNNN. Letter suffixes glued on (ALT, SYNCHRO, TRAFFIX, NYS, …)
  // are file/tool variants of the same project — not distinct project IDs.
  const digitMatch = text.match(/\d{2}-\d{6}(?!\d)/);
  if (digitMatch) return digitMatch[0].toUpperCase();

  const alphaMatch = text.match(new RegExp(`\\d{2}-${ALNUM6}${NOT_ALNUM}`, "iu"));
  return alphaMatch ? alphaMatch[0].toUpperCase() : null;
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
    items = plan.uploadItems.filter((row) =>
      isBtStrictCountCsvFolderPathForSelection(row.generatedPath, generatedPaths, {
        pickRoot: options.pickRoot,
      })
      || isBtFlowedCsvDatabasePath(row.generatedPath, row.relativePath, {
        pickRoot: options.pickRoot,
        selectionPaths: generatedPaths,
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
  return (items || [])
    .map((item) => {
      const path = String(item.relativePath || item.file?.name || "").replace(/\\/g, "/");
      const size = item.file?.size ?? 0;
      const modified = item.file?.lastModified ?? 0;
      return `${path}:${size}:${modified}`;
    })
    .sort()
    .join("|");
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
