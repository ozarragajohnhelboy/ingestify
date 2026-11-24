/** A project code like 26-770145, with an optional location suffix like 26-770145-001. */
const PROJECT_CODE = /(?<![\p{L}\p{N}])[\p{L}\p{N}]{2}-[\p{L}\p{N}]{6}(?:-(\d{1,4}))?(?![\p{L}\p{N}])/gu;
/** A 3-digit (001, 002) or 6-digit number that stands alone. */
const STANDALONE_ID = /(?<!\d)(\d{6}|\d{3})(?!\d)/g;

function unique(values) {
  return [...new Set(values)];
}

function suffixLocationId(suffix) {
  return suffix.length < 3 ? suffix.padStart(3, "0") : suffix;
}

/** Location / custom IDs named in one piece of text. The project code itself is not an ID. */
export function locationIdsFromText(text) {
  const ids = [];
  const rest = String(text ?? "").replace(PROJECT_CODE, (_match, suffix) => {
    if (suffix) ids.push(suffixLocationId(suffix));
    return " ";
  });
  for (const match of rest.matchAll(STANDALONE_ID)) ids.push(match[1]);
  return unique(ids);
}

function pathSegments(path) {
  return String(path ?? "").replace(/\\/g, "/").split("/").map((part) => part.trim()).filter(Boolean);
}

/** The IDs in the deepest folder name that has any. */
function deepestFolderIds(folderPath) {
  const segments = pathSegments(folderPath);
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const ids = locationIdsFromText(segments[index]);
    if (ids.length) return ids;
  }
  return [];
}

/** IDs found across folder paths, in natural order (001, 002, 010). */
export function locationIdsFromFolderPaths(folderPaths) {
  const ids = (Array.isArray(folderPaths) ? folderPaths : []).flatMap(deepestFolderIds);
  return unique(ids).sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
}

function folderOfFile(relativePath) {
  return pathSegments(relativePath).slice(0, -1).join("/");
}

/** Folder paths of the picked local files, led by the picked root folder name. */
export function localTrjFolderPaths(items, rootName) {
  const root = String(rootName ?? "").trim();
  const all = Array.isArray(items) ? items : [];
  const trjFiles = all.filter((item) => /\.trj$/i.test(item?.relativePath || item?.file?.name || ""));
  const folders = (trjFiles.length ? trjFiles : all).map((item) => {
    const folder = folderOfFile(item?.relativePath || "");
    if (!root) return folder;
    return folder === root || folder.startsWith(`${root}/`) ? folder : [root, folder].filter(Boolean).join("/");
  });
  return unique(folders.length ? folders : [root].filter(Boolean));
}

function lastFolderName(prefix) {
  return String(prefix ?? "").replace(/\\/g, "/").split("/").filter(Boolean).pop() || "";
}

/** Child folders from a detect response. The selected folder name is only a fallback. */
export function cloudFolderCountsFromDetect(data, selectedPrefix) {
  const children = (Array.isArray(data?.folder_counts) ? data.folder_counts : []).filter((entry) => entry?.folder);
  if (children.length) return children;
  const folder = lastFolderName(selectedPrefix);
  if (!folder) return [];
  return [{ folder, trj_file_count: Number(data?.trj_file_count || 0) }];
}

/** Folder paths of picked cloud folders and the sub-folders found inside them. */
export function cloudTrjFolderPaths(prefixes, folderCounts) {
  const children = (Array.isArray(folderCounts) ? folderCounts : []).map((entry) => entry?.folder);
  return unique([...(Array.isArray(prefixes) ? prefixes : []), ...children].filter(Boolean));
}

/** Duplicate user-entered location IDs (case-insensitive, ignoring surrounding whitespace). */
export function duplicateTrjLocationIds(values) {
  const seen = new Set();
  const duplicates = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const id = String(value ?? "").trim();
    if (!id) continue;
    const key = id.toUpperCase();
    if (seen.has(key)) duplicates.add(id);
    else seen.add(key);
  }
  return [...duplicates];
}

/** Shown after TRJ folder names fill location/custom IDs, before Process. */
export const TRJ_ALG_LOCATION_MATCH_NOTE =
  "Ensure location IDs with the location IDs of ALG report (for Spotcheck / All Flow).";

export function sameLocationIds(left, right) {
  const clean = (values) => (Array.isArray(values) ? values : []).map((value) => String(value ?? "").trim());
  const a = clean(left);
  const b = clean(right);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
