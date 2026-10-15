/** @typedef {{ file: File; relativePath: string }} FileItem */

import { yieldToMain } from "./yieldToMain.js";

const FILE_LIST_CHUNK = 400;
const READ_PROGRESS_EVERY = 100;

/** @param {{ onFile?: () => void | Promise<void> } | undefined} options */
async function noteCollectedFile(options) {
  if (typeof options?.onFile === "function") await options.onFile();
}

/**
 * Copy a folder `<input>` FileList in slices so a large pick can paint progress.
 * @param {FileList | ArrayLike<File> | null | undefined} fileList
 * @param {(progress: { done: number, total: number, unit: "files" }) => void} [onProgress]
 * @returns {Promise<FileItem[]>}
 */
export async function fileItemsFromFileList(fileList, onProgress) {
  const total = fileList?.length || 0;
  const items = new Array(total);
  for (let offset = 0; offset < total; offset += FILE_LIST_CHUNK) {
    const end = Math.min(total, offset + FILE_LIST_CHUNK);
    for (let i = offset; i < end; i += 1) {
      const file = fileList[i];
      items[i] = { file, relativePath: file.webkitRelativePath || file.name };
    }
    onProgress?.({ done: end, total, unit: "files" });
    if (end < total) await yieldToMain();
  }
  return items;
}

/** Chromium NotFoundError text from both the File System Access API and drag-and-drop entries. */
const FS_NOT_FOUND_RE = /could not be found at the time an operation was processed/i;

export function isFsNotFoundError(err) {
  return err?.name === "NotFoundError" || FS_NOT_FOUND_RE.test(String(err?.message || ""));
}

function unreadableFolderMessage() {
  return "Could not read that folder. A file or directory was missing when it was opened. If the folder is still online-only in OneDrive, download it first. On Windows, a very long folder path can cause this too — move the folder closer to the drive root and try again.";
}

export function folderReadErrorMessage(err, fallback) {
  if (isFsNotFoundError(err)) return unreadableFolderMessage();
  return err?.message || fallback;
}

/**
 * Windows Chrome throws NotFoundError from getFile() on some deep handles
 * (path length). Resolving the same relative path from the picked root often still works.
 * @param {FileSystemDirectoryHandle} rootHandle
 * @param {string} relativePath
 */
async function readFileFromRoot(rootHandle, relativePath) {
  const parts = String(relativePath || "").split("/").filter(Boolean);
  if (!rootHandle || typeof rootHandle.getDirectoryHandle !== "function" || parts.length < 2) {
    const err = new Error("File is not under the selected folder.");
    err.name = "NotFoundError";
    throw err;
  }
  let dir = rootHandle;
  const start = parts[0] === rootHandle.name ? 1 : 0;
  for (let i = start; i < parts.length - 1; i += 1) {
    dir = await dir.getDirectoryHandle(parts[i]);
  }
  const fileHandle = await dir.getFileHandle(parts[parts.length - 1]);
  return fileHandle.getFile();
}

/**
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {string} basePath
 * @param {{
 *   onFile?: () => void | Promise<void>;
 *   onProgress?: (progress: { done: number, total: number, unit: "files" }) => void;
 * }} [options]
 */
export async function collectFilesFromDirectoryHandle(dirHandle, basePath = "", options = {}) {
  const items = [];
  const skipped = [];
  try {
    await walkDirectoryHandle(dirHandle, basePath, items, skipped, options, dirHandle);
  } catch (err) {
    if (!isFsNotFoundError(err)) throw err;
    const wrapped = new Error(unreadableFolderMessage());
    wrapped.name = "NotFoundError";
    wrapped.skipped = skipped;
    throw wrapped;
  }
  if (!items.length && skipped.length) {
    const err = new Error(unreadableFolderMessage());
    err.name = "NotFoundError";
    err.skipped = skipped;
    throw err;
  }
  return { items, skipped };
}

async function walkDirectoryHandle(dirHandle, basePath, items, skipped, options, rootHandle) {
  for await (const [name, handle] of dirHandle.entries()) {
    const path = basePath + name;
    if (handle.kind === "file") {
      let file = null;
      try {
        file = await handle.getFile();
      } catch (err) {
        if (!isFsNotFoundError(err)) throw err;
        try {
          file = await readFileFromRoot(rootHandle, path);
        } catch {
          skipped.push(path);
        }
      }
      if (file) {
        items.push({ file, relativePath: path });
        await noteCollectedFile(options);
      }
      if (options.onProgress && items.length > 0 && items.length % READ_PROGRESS_EVERY === 0) {
        options.onProgress({ done: items.length, total: 0, unit: "files" });
        await yieldToMain();
      }
    } else if (handle.kind === "directory") {
      await walkDirectoryHandle(handle, `${path}/`, items, skipped, options, rootHandle);
    }
  }
}

function readEntryBatch(reader) {
  return new Promise((resolve, reject) => {
    reader.readEntries(resolve, reject);
  });
}

function fileFromDropEntry(entry) {
  return new Promise((resolve, reject) => {
    /** @type {FileSystemFileEntry} */ (entry).file(resolve, reject);
  });
}

function reportDropProgress(items, options) {
  options.onProgress?.({ done: items.length, total: 0, unit: "files" });
}

/**
 * Read one dropped directory.
 * Chrome throws NotFoundError if readEntries() is resumed after scheduler.yield
 * or setTimeout, so this directory's reader is drained with no macrotask yield.
 * File loading and the progress pause start only after that reader is finished,
 * then each subfolder gets its own reader.
 * @param {FileSystemDirectoryEntry} dirEntry
 * @param {string} basePath
 * @param {FileItem[]} items
 * @param {string[]} skipped
 */
async function readDropDirectory(dirEntry, basePath, items, skipped, options) {
  const reader = dirEntry.createReader();
  /** @type {{ entry: FileSystemFileEntry, path: string }[]} */
  const files = [];
  /** @type {{ entry: FileSystemDirectoryEntry, path: string }[]} */
  const dirs = [];

  while (true) {
    let batch;
    try {
      batch = await readEntryBatch(reader);
    } catch (err) {
      if (!isFsNotFoundError(err)) throw err;
      const wrapped = new Error(unreadableFolderMessage());
      wrapped.name = "NotFoundError";
      throw wrapped;
    }
    if (!batch.length) break;
    for (const entry of batch) {
      const path = basePath + entry.name;
      if (entry.isFile) files.push({ entry, path });
      else if (entry.isDirectory) dirs.push({ entry, path });
    }
  }

  let sincePaint = 0;
  for (const { entry, path } of files) {
    try {
      const file = await fileFromDropEntry(entry);
      items.push({ file, relativePath: path });
      await noteCollectedFile(options);
    } catch (err) {
      if (!isFsNotFoundError(err)) throw err;
      skipped.push(path);
    }
    sincePaint += 1;
    if (sincePaint >= READ_PROGRESS_EVERY) {
      reportDropProgress(items, options);
      sincePaint = 0;
      await yieldToMain();
    }
  }
  if (sincePaint > 0) {
    reportDropProgress(items, options);
    await yieldToMain();
  }

  for (const { entry, path } of dirs) {
    await readDropDirectory(entry, `${path}/`, items, skipped, options);
  }
}

/**
 * @param {FileSystemDirectoryEntry} dirEntry
 * @param {string} basePath
 * @param {{
 *   onFile?: () => void | Promise<void>;
 *   onProgress?: (progress: { done: number, total: number, unit: "files" }) => void;
 * }} [options]
 * @returns {Promise<FileItem[]>}
 */
export async function collectFilesFromDropDirectory(dirEntry, basePath, options = {}) {
  const items = [];
  const skipped = [];
  await readDropDirectory(dirEntry, basePath, items, skipped, options);

  if (!items.length && skipped.length) {
    const err = new Error(unreadableFolderMessage());
    err.name = "NotFoundError";
    err.skipped = skipped;
    throw err;
  }

  return items;
}

/**
 * Copy drop entries during the drop event. Chrome clears DataTransfer after the
 * event task, so this must run before any await.
 * @param {DataTransfer | null | undefined} dataTransfer
 */
export function planDataTransfer(dataTransfer) {
  const dtItems = [...(dataTransfer?.items || [])];
  const planned = dtItems.map((dtItem) => {
    const entry = typeof dtItem.webkitGetAsEntry === "function" ? dtItem.webkitGetAsEntry() : null;
    const file = !entry?.isDirectory && typeof dtItem.getAsFile === "function" ? dtItem.getAsFile() : null;
    return { entry, file };
  });
  const fallbackFiles = Array.from(dataTransfer?.files || []);
  return { planned, fallbackFiles };
}

/**
 * Collect files from a drag-and-drop DataTransfer, auto-detecting folders and loose files.
 * @param {DataTransfer | null | undefined} dataTransfer
 * @param {{ onFile?: () => void | Promise<void> }} [options]
 * @returns {Promise<FileItem[]>}
 */
export async function collectItemsFromDataTransfer(dataTransfer, options = {}) {
  return collectPlannedDrop(planDataTransfer(dataTransfer), options);
}

/**
 * @param {ReturnType<typeof planDataTransfer>} plan
 * @param {{ onFile?: () => void | Promise<void> }} [options]
 * @returns {Promise<FileItem[]>}
 */
export async function collectPlannedDrop(plan, options = {}) {
  const planned = plan?.planned || [];
  const collected = [];

  for (const { entry, file } of planned) {
    if (entry?.isDirectory) {
      const nested = await collectFilesFromDropDirectory(
        /** @type {FileSystemDirectoryEntry} */ (entry),
        `${entry.name}/`,
        options,
      );
      collected.push(...nested);
      continue;
    }
    if (file) {
      collected.push({ file, relativePath: file.name });
      await noteCollectedFile(options);
      continue;
    }
    if (entry?.isFile) {
      try {
        const read = await fileFromDropEntry(entry);
        collected.push({ file: read, relativePath: entry.name || read.name });
        await noteCollectedFile(options);
      } catch (err) {
        if (!isFsNotFoundError(err)) throw err;
      }
    }
  }

  if (collected.length) return collected;

  const fallback = [];
  for (const file of plan?.fallbackFiles || []) {
    fallback.push({
      file,
      relativePath: file.webkitRelativePath || file.name,
    });
    await noteCollectedFile(options);
  }
  return fallback;
}

/**
 * @param {FileItem[]} items
 * @param {{ nested?: boolean }} [options]
 *   nested — count every subfolder. Skip it for the BT file-type summary; building
 *   that index on an 18k-file project is a visible hitch when the project changes.
 */
export function computeFolderSelectionSummary(items, options = {}) {
  if (!items?.length) return null;
  const includeNested = options.nested !== false;
  const byExt = new Map();
  /** @type {Map<string, number>} */
  const dirFileCounts = new Map();
  const firstPath = String(items[0].relativePath || "").replace(/\\/g, "/");
  const rootSeg = firstPath.split("/").filter(Boolean)[0] || "";
  const rootPrefix = rootSeg ? `${rootSeg}/` : "";

  for (const { relativePath } of items) {
    const norm = String(relativePath || "").replace(/\\/g, "/");
    const parts = norm.split("/").filter(Boolean);
    if (!parts.length) continue;
    const fileName = parts[parts.length - 1];
    const dotIx = fileName.lastIndexOf(".");
    const ext = dotIx > 0 ? fileName.slice(dotIx).toLowerCase() : "(no extension)";
    byExt.set(ext, (byExt.get(ext) || 0) + 1);
    if (!includeNested) continue;
    let prefix = "";
    for (let i = 0; i < parts.length - 1; i += 1) {
      prefix += `${parts[i]}/`;
      dirFileCounts.set(prefix, (dirFileCounts.get(prefix) || 0) + 1);
    }
  }

  const nestedFull = [...dirFileCounts.keys()]
    .filter((p) => (
      rootPrefix
        ? p.length > rootPrefix.length && p.startsWith(rootPrefix)
        : p.split("/").filter(Boolean).length > 1
    ))
    .sort();

  const nestedRelative = nestedFull.map((p) =>
    rootPrefix && p.startsWith(rootPrefix) ? p.slice(rootPrefix.length) : p
  );

  const byExtSorted = [...byExt.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );

  const nestedFoldersWithCounts = nestedRelative
    .map((rel) => ({
      path: rel,
      fileCount: dirFileCounts.get(`${rootPrefix}${rel}`) || 0,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  return {
    totalFiles: items.length,
    byExtension: byExtSorted,
    nestedFoldersWithCounts,
    nestedCount: nestedRelative.length,
    rootName: rootSeg,
  };
}
