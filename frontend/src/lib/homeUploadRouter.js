import { getBaseName, getExtension, inferDominantProjectCode } from "./uploadClassification.js";
import { detectMetrocountKind } from "../hooks/metrocountUpload.js";

/** @typedef {{ file: File; relativePath: string }} FileItem */

export const HOME_UPLOAD_TARGET = {
  BT: "bt",
  METROCOUNT: "metrocount",
  TRJ: "trj",
  TRJ_CLOUD: "trj-cloud",
};

const IGNORED_BASENAMES = new Set([
  ".ds_store",
  "thumbs.db",
  "desktop.ini",
]);

/** Tube-count PRN/TXT names: 00011394.txt, 00011394 E.txt, 00011394 EB.txt, 00011394 W_corrupted.txt */
export function isMetrocountTubeFilename(fileName) {
  const base = getBaseName(String(fileName || ""));
  // 8-digit site ID, optional 1–2 letter bound, optional _/- fixture suffix (_corrupted, -copy, …).
  // Corrupt QA fixtures must still route to MetroCount (not BT content-sniff fallback).
  return /^\d{8}(?:(?:[\s_-]+[A-Za-z]{1,2})(?:[_\-].*)?|[_\-].+)?\.(txt|prn)$/i.test(base);
}

function isIgnorableItem(item) {
  const base = getBaseName(item.relativePath || item.file?.name || "").toLowerCase();
  return IGNORED_BASENAMES.has(base);
}

/**
 * @param {FileItem} item
 * @returns {"bt" | "metrocount" | "trj" | "ambiguous-txt" | "ignore"}
 */
function classifyItemSync(item) {
  if (isIgnorableItem(item)) return "ignore";

  const fileName = getBaseName(item.relativePath || item.file?.name || "");
  const ext = getExtension(fileName);

  if (ext === ".trj") return "trj";
  if (ext === ".prn") return "metrocount";
  if (ext === ".txt") {
    if (isMetrocountTubeFilename(fileName)) return "metrocount";
    return "ambiguous-txt";
  }
  return "bt";
}

/**
 * @param {Set<string>} kinds
 * @returns {string}
 */
function mixedUploadMessage(kinds) {
  const hasBt = kinds.has("bt");
  const hasTube = kinds.has("metrocount");
  const hasTrj = kinds.has("trj");

  if (hasBt && hasTube && !hasTrj) {
    return "This folder mixes Tube counts (.prn/.txt) with BT Manual counts. Upload Tube counts or BT Manual counts separately — not both together.";
  }
  if (hasBt && hasTrj && !hasTube) {
    return "This folder mixes BT Manual counts with TRJ files. Upload BT Manual counts or TRJ files separately — not both together.";
  }
  if (hasTube && hasTrj && !hasBt) {
    return "This folder mixes Tube counts (.prn/.txt) with TRJ files. Upload Tube counts or TRJ files separately — not both together.";
  }
  return "This folder mixes Tube counts (.prn/.txt), BT Manual counts, and TRJ files. Upload only one source type at a time.";
}

/**
 * Classify a local file/folder selection and pick a single upload tab.
 *
 * @param {FileItem[]} items
 * @returns {Promise<
 *   | { ok: true; target: string; items: FileItem[]; pickMode: "folder" | "files"; rootName: string; files?: File[] }
 *   | { ok: false; reason: "empty" | "mixed" | "unsupported"; message: string; kinds?: string[] }
 * >}
 */
export async function routeHomeUpload(items) {
  const usable = (items || []).filter((item) => item?.file);
  if (!usable.length) {
    return { ok: false, reason: "empty", message: "The selected folder is empty." };
  }

  const syncKinds = new Map();
  const ambiguousTxt = [];

  for (const item of usable) {
    const kind = classifyItemSync(item);
    if (kind === "ignore") continue;
    if (kind === "ambiguous-txt") {
      ambiguousTxt.push(item);
      continue;
    }
    syncKinds.set(kind, (syncKinds.get(kind) || 0) + 1);
  }

  for (const item of ambiguousTxt) {
    const kind = await detectMetrocountKind(item.file);
    if (kind === "class" || kind === "volume") {
      syncKinds.set("metrocount", (syncKinds.get("metrocount") || 0) + 1);
    } else {
      syncKinds.set("bt", (syncKinds.get("bt") || 0) + 1);
    }
  }

  const kinds = new Set(syncKinds.keys());
  if (!kinds.size) {
    return {
      ok: false,
      reason: "unsupported",
      message: "No supported upload files were found. Use BT folders, tube-count .txt/.prn, or .trj folders.",
    };
  }
  if (kinds.size > 1) {
    return {
      ok: false,
      reason: "mixed",
      message: mixedUploadMessage(kinds),
      kinds: [...kinds],
    };
  }

  const target = [...kinds][0];
  const rootName = deriveRootName(usable);
  const pickMode = inferPickMode(usable, target);

  let routedItems = usable.filter((item) => !isIgnorableItem(item));
  if (target === "metrocount") {
    routedItems = routedItems.filter((item) => {
      const fileName = getBaseName(item.relativePath || item.file?.name || "");
      const ext = getExtension(fileName);
      return ext === ".txt" || ext === ".prn";
    });
  } else if (target === "trj") {
    routedItems = routedItems.filter((item) => getExtension(getBaseName(item.relativePath || item.file?.name || "")) === ".trj");
  }

  if (!routedItems.length) {
    return {
      ok: false,
      reason: "unsupported",
      message: "No valid files remained after filtering for the selected upload type.",
    };
  }

  return {
    ok: true,
    target,
    items: routedItems,
    pickMode,
    rootName,
    files: target === "metrocount" ? routedItems.map((item) => item.file) : undefined,
  };
}

/** @param {FileItem[]} items */
function deriveRootName(items) {
  const first = items[0]?.relativePath || items[0]?.file?.name || "upload";
  const norm = String(first).replace(/\\/g, "/");
  const parts = norm.split("/").filter(Boolean);
  if (parts.length > 1) return parts[0];
  if (items.length === 1) return parts[0] || "upload";
  return `${items.length} files`;
}

/** @param {FileItem[]} items @param {string} target */
function inferPickMode(items, target) {
  if (target === "metrocount" || target === "trj") return "files";
  const hasNested = items.some((item) => {
    const norm = String(item.relativePath || item.file?.name || "").replace(/\\/g, "/");
    return norm.split("/").filter(Boolean).length > 1;
  });
  return hasNested ? "folder" : "files";
}

/** @param {FileItem[]} items */
export function inferHomeProjectId(items) {
  const dominant = inferDominantProjectCode(items);
  return dominant?.code || "";
}
