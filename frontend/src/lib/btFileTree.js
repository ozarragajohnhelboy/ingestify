/**
 * Builds a simplified IDE-style folder tree for Data Visual.
 *
 * Display structure:
 *   {projectId}/
 *     CSV/
 *       {locIndex}/          e.g. 001
 *         [{uploadFolder}/]  only when same loc+type+filename collides
 *         {vehicleType}/     e.g. Cars, Bikes
 *           file.csv
 *
 * Upload roots like "Data Archive BT" / "Flowed" are never shown as the main
 * tree. When two CSVs would land on the same loc/type/name path (same filename
 * dropped into different user folders), the distinguishing folder name is
 * inserted under the location index so both stay selectable.
 */

import { detectFlowType, normalizeLocIndex } from "./flowCompareCore.js";

const SKIP_FOLDER_NAMES = new Set([
  "csv",
  "flowed",
  "manual-counts",
  "manual counts",
  "export",
  "exports",
]);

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

/** Location index from the CSV basename (Cars-001.csv → 001). */
export function extractLocIndexForTree(file, fallbackIndex = 0) {
  const name = fileBaseName(file, fallbackIndex);
  const matches = [...String(name).matchAll(/-(\d{1,3})(?=\(|$|-|\.)/g)];
  if (matches.length) return normalizeLocIndex(matches[matches.length - 1][1]);
  return "unknown";
}

/** Vehicle type from filename tokens, else from an immediate Cars/Bikes-style parent folder. */
export function extractVehicleTypeForTree(file, fallbackIndex = 0) {
  const name = fileBaseName(file, fallbackIndex);
  const fromName = detectFlowType(name);
  if (fromName) return fromName;

  const parts = normalizePathParts(file, fallbackIndex);
  if (parts.length >= 2) {
    const parent = parts[parts.length - 2];
    if (parent && parent.toLowerCase() !== "csv") {
      const fromFolder = detectFlowType(parent);
      if (fromFolder) return fromFolder;
      // Folder named exactly like a type token (Cars, Bikes, …)
      if (/^[A-Za-z][A-Za-z0-9 _-]*$/.test(parent) && !SKIP_FOLDER_NAMES.has(parent.toLowerCase())) {
        return parent;
      }
    }
  }
  return "Other";
}

/**
 * Last user folder that held this CSV — nearest path segment before the file,
 * skipping CSV / Flowed / Manual-counts / the vehicle-type folder.
 *
 * Example: …/CSV/wednesday/26-023421 Bikes-001.csv → "wednesday"
 * Not a fixed label like "Site-A"; whatever the user named that folder.
 */
export function extractUploadBranchFolder(file, vehicleType = "", fallbackIndex = 0) {
  const parts = normalizePathParts(file, fallbackIndex);
  if (parts.length < 2) return "";
  const typeNorm = String(vehicleType || "").trim().toLowerCase();

  const isUseful = (seg) => {
    const s = String(seg || "").trim();
    if (!s) return false;
    const lower = s.toLowerCase();
    if (SKIP_FOLDER_NAMES.has(lower)) return false;
    if (typeNorm && lower === typeNorm) return false;
    return true;
  };

  let csvIdx = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].toLowerCase() === "csv") {
      csvIdx = i;
      break;
    }
  }

  // 1) Prefer the last folder under CSV (nearest to the file).
  //    …/CSV/wednesday/file.csv → wednesday
  //    …/CSV/wednesday/Bikes/file.csv → wednesday (Bikes skipped as type)
  if (csvIdx >= 0) {
    for (let i = parts.length - 2; i > csvIdx; i--) {
      if (isUseful(parts[i])) return parts[i];
    }
  }

  // 2) Fallback: last useful folder walking up (for collision across
  //    Site-A/Flowed/CSV/… vs Site-B/Flowed/CSV/…).
  for (let i = parts.length - 2; i >= 0; i--) {
    if (isUseful(parts[i])) return parts[i];
  }
  return "";
}

/** True when the last folder sits under a CSV/ segment (user placement folder). */
export function hasCsvChildBranchFolder(file, vehicleType = "", fallbackIndex = 0) {
  const parts = normalizePathParts(file, fallbackIndex);
  let csvIdx = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].toLowerCase() === "csv") {
      csvIdx = i;
      break;
    }
  }
  if (csvIdx < 0) return false;
  const branch = extractUploadBranchFolder(file, vehicleType, fallbackIndex);
  if (!branch) return false;
  for (let i = csvIdx + 1; i < parts.length - 1; i++) {
    if (parts[i] === branch) return true;
  }
  return false;
}

function sortNodes(nodes) {
  return [...nodes]
    .map((node) => (node.type === "folder" ? { ...node, children: sortNodes(node.children) } : node))
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      // Location indexes: numeric order (001, 002, …)
      if (/^\d{3}$/.test(a.name) && /^\d{3}$/.test(b.name)) {
        return parseInt(a.name, 10) - parseInt(b.name, 10);
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    });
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
    const fileName = fileBaseName(file, index);
    const locIndex = extractLocIndexForTree(file, index);
    const vehicleType = extractVehicleTypeForTree(file, index);
    const branch = extractUploadBranchFolder(file, vehicleType, index);
    const branchUnderCsv = hasCsvChildBranchFolder(file, vehicleType, index);
    return { file, index, fileName, locIndex, vehicleType, branch, branchUnderCsv };
  });

  // Collision key without upload-branch: same loc + type + filename from different folders.
  const byBaseKey = new Map();
  for (const entry of entries) {
    const key = `${entry.locIndex}\0${entry.vehicleType}\0${entry.fileName}`;
    if (!byBaseKey.has(key)) byBaseKey.set(key, []);
    byBaseKey.get(key).push(entry);
  }
  const needsBranchForCollision = new Set();
  for (const group of byBaseKey.values()) {
    if (group.length < 2) continue;
    const branches = new Set(group.map((e) => e.branch || ""));
    if (branches.size > 1) {
      for (const e of group) {
        if (e.branch) needsBranchForCollision.add(e.index);
      }
    }
  }

  const rootChildren = new Map();
  for (const entry of entries) {
    const parts = [projectId, "CSV", entry.locIndex];
    // Always show last folder under CSV (e.g. wednesday). Above-CSV folders
    // (Site-A/Flowed/CSV) only appear when needed to resolve a name collision.
    const showBranch =
      entry.branch
      && (entry.branchUnderCsv || needsBranchForCollision.has(entry.index));
    if (showBranch) {
      parts.push(entry.branch);
    }
    parts.push(entry.vehicleType, entry.fileName);
    insertPath(rootChildren, parts, entry.index);
  }

  const materialize = (map) =>
    [...map.values()].map((node) =>
      node.type === "folder" ? { ...node, children: materialize(node.children) } : node,
    );

  return { children: sortNodes(materialize(rootChildren)) };
}

/** True when CSV has no location / type nesting (shouldn't happen with the new structure). */
export function isBtFileTreeFlat(tree) {
  const root = tree?.children?.[0];
  if (!root || root.type !== "folder") return true;
  const csv = root.children?.find((n) => n.type === "folder" && n.name === "CSV");
  if (!csv) return (root.children || []).every((n) => n.type === "file");
  return (csv.children || []).every((n) => n.type === "file");
}

/** @deprecated kept for older tests — prefer extractLocIndexForTree + extractVehicleTypeForTree */
export function csvScopedDisplayParts(file, fallbackIndex = 0) {
  const loc = extractLocIndexForTree(file, fallbackIndex);
  const type = extractVehicleTypeForTree(file, fallbackIndex);
  const name = fileBaseName(file, fallbackIndex);
  return [loc, type, name];
}
