/**
 * Builds a simplified IDE-style folder tree for Data Visual.
 *
 * Display structure (no CSV wrapper folder):
 *   {projectId}/
 *     [{dayLabel}/]               when upload path includes a Day N folder
 *     {locIndex}/                 e.g. 001
 *       [{branch}/]               only when same loc+filename collides (non-day)
 *         file.csv
 *
 * Vehicle-type folders from the upload (Bikes / Other / Peds Screenline) are
 * NOT re-created under a different detectFlowType name — that was splitting
 * "Peds Screenline" into Peds Screenline → Peds and "Other" into Other → Others.
 *
 * Collision branch = the user folder that distinguishes two same-named CSVs
 * (e.g. "Counted Data 26-510022 Day 3" above CSV/).
 */

import { detectFlowType, normalizeClassificationTypeKey, normalizeLocIndex, parseVehicleTypeTokenFromFileName } from "./flowCompareCore.js";
import { displayUploadFileName } from "./uploadHistory.js";
import { fileUploadDayFolder, formatUploadDayLabel } from "./uploadDayScope.js";
import { toSearchableToken } from "./textChars.js";

const SKIP_FOLDER_NAMES = new Set([
  "csv",
  "flowed",
  "manual-counts",
  "manual counts",
  "export",
  "exports",
]);

/** Archive wrappers that must not appear as sidebar folders after upload. */
const STRUCTURAL_SIDEBAR_BRANCHES = new Set([
  ...SKIP_FOLDER_NAMES,
  "data archive bt",
  "processed",
  "processed original",
]);

function sidebarCollisionBranch(branch) {
  const name = String(branch || "").trim();
  if (!name || STRUCTURAL_SIDEBAR_BRANCHES.has(name.toLowerCase())) return "";
  return name;
}

function normalizePathParts(file, fallbackIndex) {
  const raw = String(file?.object_name || file?.file_name || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  const parts = raw.split("/").filter(Boolean);
  if (!parts.length) parts.push(file?.file_name || `file-${fallbackIndex}`);
  return parts;
}

function fileBaseName(file, fallbackIndex = 0) {
  const parts = normalizePathParts(file, fallbackIndex);
  return parts[parts.length - 1];
}

/** Basename shown in the tree (GCS append like (16) stripped). */
function displayFileBaseName(file, fallbackIndex = 0) {
  return displayUploadFileName(fileBaseName(file, fallbackIndex)) || fileBaseName(file, fallbackIndex);
}

/** Location index from the CSV basename (Cars-001.csv → 001). */
export function extractLocIndexForTree(file, fallbackIndex = 0) {
  const name = fileBaseName(file, fallbackIndex);
  const matches = [...String(name).matchAll(/-(\d+)(?=\(|$|-|\.)/g)];
  if (matches.length) return normalizeLocIndex(matches[matches.length - 1][1]);
  return "unknown";
}

/**
 * Loc index for upload validation: basename first, then …/002/… parent folders
 * (common when Flowed/CSV uses per-location directories).
 */
export function extractLocIndexForClassification(file, fallbackIndex = 0) {
  const fromName = extractLocIndexForTree(file, fallbackIndex);
  if (fromName && fromName !== "unknown") return fromName;
  const parts = normalizePathParts(file, fallbackIndex);
  if (parts.length < 2) return fromName;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const seg = String(parts[i] || "").trim();
    if (/^\d+$/.test(seg)) return normalizeLocIndex(seg);
    if (SKIP_FOLDER_NAMES.has(seg.toLowerCase())) continue;
    if (/^\d{2}-\d{6}/i.test(seg)) break;
  }
  return fromName;
}

export { parseVehicleTypeTokenFromFileName };

function normalizeFolderKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/\s+/g, " ");
}

/**
 * True when `folderName` is the upload's vehicle-type folder for this file
 * (Bikes, Other, Peds Screenline, Bobtail, SUV, …) — not a Day/Site placement folder.
 *
 * Uses flexible filename tokens so unrecognized types still skip the type folder
 * and place Day 1 / Day 2 as the collision branch.
 */
export function isLikelyVehicleTypeFolder(folderName, fileName) {
  const folder = String(folderName || "").trim();
  const name = String(fileName || "").trim();
  if (!folder || !name) return false;

  // Flexible: folder === type token from basename (Bobtail, Fork lift Tow, SUV, …).
  const token = parseVehicleTypeTokenFromFileName(name);
  if (token && normalizeFolderKey(folder) === normalizeFolderKey(token)) {
    return true;
  }

  const detected = detectFlowType(name);
  if (!detected) return false;

  const folderType = detectFlowType(folder);
  if (folderType && folderType === detected) return true;
  if (normalizeClassificationTypeKey(detected) === normalizeClassificationTypeKey(folder)) return true;

  const searchable = toSearchableToken(folder);
  if (detected === "Peds" && /\bpeds?\b/.test(searchable)) return true;
  if (detected === "Others" && /\bothers?\b/.test(searchable)) return true;
  if (/\btotals?\b/.test(toSearchableToken(detected)) && /\btotals?\b/.test(searchable)) return true;
  if (detected.toLowerCase() === folder.toLowerCase()) return true;
  return false;
}

/**
 * Folder that distinguishes same-named CSVs across different upload placements.
 *
 * Examples:
 *   Counted Data … Day 3/CSV/Bikes/file.csv → "Counted Data … Day 3"
 *   Archive/CSV/wednesday/file.csv → "wednesday"
 *   NorthGate/Flowed/CSV/file.csv → "NorthGate"
 */
export function extractCollisionBranchFolder(file, fallbackIndex = 0) {
  const parts = normalizePathParts(file, fallbackIndex);
  if (parts.length < 2) return "";
  const fileName = parts[parts.length - 1];

  const isSkip = (seg) => SKIP_FOLDER_NAMES.has(String(seg || "").trim().toLowerCase());

  let csvIdx = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].toLowerCase() === "csv") {
      csvIdx = i;
      break;
    }
  }

  if (csvIdx >= 0) {
    const underCsv = parts.slice(csvIdx + 1, -1);

    // …/CSV/wednesday/file or …/CSV/wednesday/Bikes/file → wednesday
    if (underCsv.length >= 2) return underCsv[0];
    if (underCsv.length === 1 && !isLikelyVehicleTypeFolder(underCsv[0], fileName)) {
      return underCsv[0];
    }

    // …/Day 3/CSV/Bikes/file → Day 3 (parent above CSV, skipping Flowed/etc.)
    for (let i = csvIdx - 1; i >= 0; i--) {
      if (!isSkip(parts[i])) return parts[i];
    }
  }

  for (let i = parts.length - 2; i >= 0; i--) {
    if (isSkip(parts[i])) continue;
    if (isLikelyVehicleTypeFolder(parts[i], fileName)) continue;
    return parts[i];
  }
  return "";
}

/** @deprecated use extractCollisionBranchFolder */
export function extractUploadBranchFolder(file, _vehicleType = "", fallbackIndex = 0) {
  return extractCollisionBranchFolder(file, fallbackIndex);
}

/** @deprecated vehicle-type folders are no longer nested in the sidebar tree */
export function extractVehicleTypeForTree(file, fallbackIndex = 0) {
  const name = fileBaseName(file, fallbackIndex);
  return detectFlowType(name) || "Other";
}

function sortNodes(nodes) {
  return [...nodes]
    .map((node) => (node.type === "folder" ? { ...node, children: sortNodes(node.children) } : node))
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      if (/^\d+$/.test(a.name) && /^\d+$/.test(b.name)) {
        return parseInt(a.name, 10) - parseInt(b.name, 10);
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    });
}

function shouldNestCollisionBranch(branch, dayRaw, dayLabel) {
  if (!branch) return false;
  if (!dayRaw && !dayLabel) return true;
  if (dayRaw && branch === dayRaw) return false;
  if (dayLabel && formatUploadDayLabel(branch) === dayLabel) return false;
  return true;
}

function insertPath(rootChildren, parts, index) {
  let bucket = rootChildren;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    let node = bucket.get(part);
    if (!node || node.type !== "folder") {
      node = { type: "folder", name: part, children: new Map() };
      bucket.set(part, node);
    }
    bucket = node.children;
  }
  const leafName = parts[parts.length - 1];
  bucket.set(`${leafName}\u0000${index}`, { type: "file", name: leafName, index });
}

/**
 * @param {Array<{ file_name?: string, object_name?: string }>} files
 * @param {{ projectId?: string }} [options]
 */
export function buildBtFileTree(files, options = {}) {
  const list = Array.isArray(files) ? files : [];
  const projectId = String(options.projectId || "").trim() || "Project";

  const entries = list.map((file, index) => {
    const fileName = displayFileBaseName(file, index);
    const locIndex = extractLocIndexForTree(file, index);
    const branch = sidebarCollisionBranch(extractCollisionBranchFolder(file, index));
    const dayRaw = fileUploadDayFolder(file);
    const dayLabel = dayRaw ? formatUploadDayLabel(dayRaw) : "";
    return { file, index, fileName, locIndex, branch, dayRaw, dayLabel };
  });

  // Collision = same loc + same filename from different upload branches.
  const byBaseKey = new Map();
  for (const entry of entries) {
    const key = `${entry.locIndex}\0${entry.fileName}`;
    if (!byBaseKey.has(key)) byBaseKey.set(key, []);
    byBaseKey.get(key).push(entry);
  }
  const needsBranch = new Set();
  for (const group of byBaseKey.values()) {
    if (group.length < 2) continue;
    const branches = new Set(group.map((e) => e.branch || ""));
    if (branches.size > 1) {
      for (const e of group) {
        if (e.branch) needsBranch.add(e.index);
      }
    }
  }

  const rootChildren = new Map();
  for (const entry of entries) {
    const parts = [projectId];
    if (entry.dayLabel) parts.push(entry.dayLabel);
    parts.push(entry.locIndex);
    if (
      needsBranch.has(entry.index)
      && shouldNestCollisionBranch(entry.branch, entry.dayRaw, entry.dayLabel)
    ) {
      parts.push(entry.branch);
    }
    parts.push(entry.fileName);
    insertPath(rootChildren, parts, entry.index);
  }

  const materialize = (map) =>
    [...map.values()].map((node) =>
      node.type === "folder" ? { ...node, children: materialize(node.children) } : node,
    );

  return { children: sortNodes(materialize(rootChildren)) };
}

/** Index in `files` of the first file row shown in the sidebar tree (top-to-bottom). */
export function firstBtFileTreeIndex(files, options = {}) {
  const walk = (nodes) => {
    for (const node of nodes || []) {
      if (node.type === "file") return node.index;
      const nested = walk(node.children);
      if (nested != null) return nested;
    }
    return null;
  };
  const tree = buildBtFileTree(files, options);
  const idx = walk(tree.children);
  return idx ?? 0;
}

function isLocFolderNode(node) {
  const name = String(node?.name || "");
  const hasChildren = Boolean(node?.children?.length);
  return node?.type === "folder" && hasChildren && (/^\d+$/.test(name) || name === "unknown");
}

function locHasOnlyFileLeaves(locNode) {
  return (locNode?.children || []).every((n) => n.type === "file");
}

/** True when loc folders only contain files (no branch nesting under loc). Day → loc → files is still flat. */
export function isBtFileTreeFlat(tree) {
  const project = tree?.children?.[0];
  if (!project || project.type !== "folder") return true;

  for (const child of project.children || []) {
    if (child.type !== "folder") continue;
    if (isLocFolderNode(child)) {
      if (!locHasOnlyFileLeaves(child)) return false;
      continue;
    }
    const locsUnderDay = (child.children || []).filter(isLocFolderNode);
    if (locsUnderDay.length) {
      if (!locsUnderDay.every(locHasOnlyFileLeaves)) return false;
      continue;
    }
    if ((child.children || []).some((n) => n.type === "folder")) return false;
  }
  return true;
}
