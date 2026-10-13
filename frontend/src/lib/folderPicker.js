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
  await walkDirectoryHandle(dirHandle, basePath, items, options);
  return { items };
}

async function walkDirectoryHandle(dirHandle, basePath, items, options) {
  for await (const [name, handle] of dirHandle.entries()) {
    const path = basePath + name;
    if (handle.kind === "file") {
      const file = await handle.getFile();
      items.push({ file, relativePath: path });
      await noteCollectedFile(options);
      if (options.onProgress && items.length % READ_PROGRESS_EVERY === 0) {
        options.onProgress({ done: items.length, total: 0, unit: "files" });
        await yieldToMain();
      }
    } else if (handle.kind === "directory") {
      await walkDirectoryHandle(handle, `${path}/`, items, options);
    }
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
  const reader = dirEntry.createReader();

  while (true) {
    const batch = await new Promise((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch.length) break;

    for (const entry of batch) {
      const path = basePath + entry.name;
      if (entry.isFile) {
        const file = await new Promise((resolve, reject) => {
          /** @type {FileSystemFileEntry} */ (entry).file(resolve, reject);
        });
        items.push({ file, relativePath: path });
        await noteCollectedFile(options);
      } else if (entry.isDirectory) {
        const nested = await collectFilesFromDropDirectory(
          /** @type {FileSystemDirectoryEntry} */ (entry),
          `${path}/`,
          options,
        );
        items.push(...nested);
      }
    }
    options.onProgress?.({ done: items.length, total: 0, unit: "files" });
    await yieldToMain();
  }

  return items;
}

/**
 * Collect files from a drag-and-drop DataTransfer, auto-detecting folders and loose files.
 * @param {DataTransfer | null | undefined} dataTransfer
 * @param {{ onFile?: () => void | Promise<void> }} [options]
 * @returns {Promise<FileItem[]>}
 */
export async function collectItemsFromDataTransfer(dataTransfer, options) {
  const dtItems = [...(dataTransfer?.items || [])];
  const collected = [];

  for (const dtItem of dtItems) {
    const entry = typeof dtItem.webkitGetAsEntry === "function" ? dtItem.webkitGetAsEntry() : null;
    if (entry?.isDirectory) {
      const nested = await collectFilesFromDropDirectory(
        /** @type {FileSystemDirectoryEntry} */ (entry),
        `${entry.name}/`,
        options,
      );
      collected.push(...nested);
      continue;
    }
    if (entry?.isFile || typeof dtItem.getAsFile === "function") {
      const file = typeof dtItem.getAsFile === "function" ? dtItem.getAsFile() : null;
      if (file) {
        collected.push({ file, relativePath: file.name });
        await noteCollectedFile(options);
      }
    }
  }

  if (collected.length) return collected;

  const fallback = [];
  for (const file of Array.from(dataTransfer?.files || [])) {
    fallback.push({
      file,
      relativePath: file.webkitRelativePath || file.name,
    });
    await noteCollectedFile(options);
  }
  return fallback;
}

/** @param {FileItem[]} items */
export function computeFolderSelectionSummary(items) {
  if (!items?.length) return null;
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
