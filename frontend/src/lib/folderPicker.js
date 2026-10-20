/** @typedef {{ file: File; relativePath: string; reread?: () => Promise<File> }} FileItem */
/** @typedef {{ relativePath: string; message: string }} UnreadableFile */

import { isStaleFileReadError } from "./readFileBytes.js";
import { frameBudget, yieldIfNeeded, yieldToMain } from "./yieldToMain.js";

const FILE_LIST_CHUNK = 400;
const READ_PROGRESS_EVERY = 100;
const DIRECTORY_READ_CONCURRENCY = 6;
const GET_FILE_TIMEOUT_MS = 12_000;
const GET_FILE_ATTEMPTS = 3;
const OS_JUNK_BASENAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** @param {{ onFile?: () => void | Promise<void> } | undefined} options */
async function noteCollectedFile(options) {
  if (typeof options?.onFile === "function") await options.onFile();
}

/** @param {{ onUnreadable?: (entry: UnreadableFile) => void } | undefined} options */
function noteUnreadable(options, relativePath, err) {
  if (typeof options?.onUnreadable !== "function") return;
  options.onUnreadable({
    relativePath: String(relativePath || ""),
    message: err?.message || "A requested file or directory could not be found at the time an operation was processed.",
  });
}

/**
 * @param {Promise<T>} promise
 * @param {number} ms
 * @template T
 */
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error("Timed out while reading the file.");
      err.code = "FILE_READ_TIMEOUT";
      reject(err);
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * OS metadata that shows up inside project folders and is not part of the upload.
 * @param {{ relativePath?: string; file?: { name?: string } } | null | undefined} item
 */
export function isIgnorableOsUploadFile(item) {
  const path = String(item?.relativePath || item?.file?.name || "").replace(/\\/g, "/");
  const base = path.split("/").filter(Boolean).pop() || "";
  return OS_JUNK_BASENAMES.has(base.toLowerCase());
}

function uploadItemPath(item) {
  return String(item?.relativePath || item?.file?.name || item || "").replace(/\\/g, "/");
}

/** Zero-byte CSV. Path rules decide whether it blocks upload. */
export function isEmptyCsvUploadItem(item) {
  const base = uploadItemPath(item).split("/").filter(Boolean).pop() || "";
  return (!item?.file || Number(item.file.size) === 0) && base.toLowerCase().endsWith(".csv");
}

/**
 * Drop OS junk only. Empty files stay so path rules can block or upload them.
 * @param {FileItem[]} items
 */
export function prepareFolderUploadItems(items) {
  const skippedJunk = [];
  const kept = [];
  for (const item of items || []) {
    if (isIgnorableOsUploadFile(item)) {
      skippedJunk.push(item);
      continue;
    }
    kept.push(item);
  }
  return {
    items: kept,
    skippedJunk,
    skippedEmpty: [],
    keptRealFiles: kept.length > 0,
  };
}

/**
 * @param {UnreadableFile[] | null | undefined} unreadable
 * @param {FileItem[] | null | undefined} skippedEmpty
 */
export function partialFolderReadHint(unreadable, skippedEmpty = []) {
  const notes = [];
  const empty = Array.isArray(skippedEmpty) ? skippedEmpty : [];
  if (empty.length) {
    const names = empty.map(uploadItemPath).filter(Boolean);
    notes.push(
      `${names.length} empty CSV file${names.length === 1 ? "" : "s"} in Flowed/CSV or directly under the uploaded folder. Upload stays disabled:\n${names.join("\n")}`,
    );
  }
  const missed = Array.isArray(unreadable) ? unreadable : [];
  if (missed.length) {
    const lines = missed.map((entry) => {
      const path = uploadItemPath(entry);
      const message = String(entry?.message || "").trim();
      return message && path ? `${path} — ${message}` : path;
    }).filter(Boolean);
    notes.push(
      `${lines.length} file${lines.length === 1 ? "" : "s"} could not be read and ${lines.length === 1 ? "was" : "were"} left out:\n${lines.join("\n")}`,
    );
  }
  return notes.join("\n\n");
}

/**
 * @param {UnreadableFile[] | null | undefined} unreadable
 * @param {string} [folderName]
 */
export function folderReadFailureSummary(unreadable, folderName) {
  const name = String(folderName || "").trim() || "folder";
  const count = unreadable?.length || 0;
  if (!count) {
    return `The selected folder "${name}" is empty. Select a folder that contains files.`;
  }
  const detail = String(unreadable[0]?.message || "").trim();
  const noun = count === 1 ? "file" : "files";
  const base = `Could not read ${count} ${noun} in "${name}".`;
  return detail ? `${base} ${detail}` : base;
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
 *   onUnreadable?: (entry: UnreadableFile) => void;
 *   onProgress?: (progress: { done: number, total: number, unit: "files" }) => void;
 * }} [options]
 */
export async function collectFilesFromDirectoryHandle(dirHandle, basePath = "", options = {}) {
  const items = [];
  const fileJobs = [];
  const pending = [{ handle: dirHandle, prefix: basePath }];
  const budget = frameBudget();

  // List every directory before calling getFile(). Chrome deadlocks or throws
  // NotFoundError when getFile() runs while a directory iterator is still open.
  while (pending.length) {
    const current = pending.shift();
    let children = [];
    try {
      children = await listDirectoryChildren(current.handle);
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      noteUnreadable(options, current.prefix || basePath, err);
      continue;
    }
    for (const child of children) {
      const path = `${current.prefix}${child.name}`;
      if (child.handle.kind === "directory") {
        pending.push({ handle: child.handle, prefix: `${path}/` });
      } else if (child.handle.kind === "file") {
        fileJobs.push({ handle: child.handle, path });
      }
    }
    await yieldIfNeeded(budget);
  }

  let readCount = 0;
  await mapLimited(fileJobs, DIRECTORY_READ_CONCURRENCY, async (job) => {
    try {
      const file = await readFileFromHandle(job.handle, job.path);
      const reread = () => readFileFromHandle(job.handle, job.path);
      try {
        Object.defineProperty(file, "reread", { value: reread, enumerable: false });
      } catch {
        /* File may be sealed; upload still has the first snapshot. */
      }
      items.push({ file, relativePath: job.path, reread });
      await noteCollectedFile(options);
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      noteUnreadable(options, job.path, err);
    }
    readCount += 1;
    if (
      options.onProgress
      && (readCount % READ_PROGRESS_EVERY === 0 || readCount === fileJobs.length)
    ) {
      options.onProgress({ done: readCount, total: fileJobs.length, unit: "files" });
      await yieldToMain();
    }
  });

  return { items };
}

async function listDirectoryChildren(dirHandle) {
  let lastErr;
  for (let attempt = 0; attempt < GET_FILE_ATTEMPTS; attempt += 1) {
    const children = [];
    try {
      for await (const [name, handle] of dirHandle.entries()) {
        if (!name || name === "." || name === "..") continue;
        children.push({ name, handle });
      }
      return children;
    } catch (err) {
      lastErr = err;
      if (err?.name === "AbortError" || !isStaleFileReadError(err) || attempt === GET_FILE_ATTEMPTS - 1) {
        throw err;
      }
      await delay(40 * (attempt + 1));
    }
  }
  throw lastErr;
}

async function readFileFromHandle(handle, relativePath) {
  let lastErr;
  for (let attempt = 0; attempt < GET_FILE_ATTEMPTS; attempt += 1) {
    try {
      return await withTimeout(handle.getFile(), GET_FILE_TIMEOUT_MS);
    } catch (err) {
      lastErr = err;
      if (err?.name === "AbortError") throw err;
      if (err?.code === "FILE_READ_TIMEOUT") break;
      if (!isStaleFileReadError(err) || attempt === GET_FILE_ATTEMPTS - 1) break;
      await delay(40 * (attempt + 1));
    }
  }
  const wrapped = lastErr instanceof Error ? lastErr : new Error(String(lastErr || "Could not read file."));
  throw wrapped;
}

async function mapLimited(items, limit, fn) {
  const list = items || [];
  if (!list.length) return;
  const workers = Math.max(1, Math.min(limit, list.length));
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const index = next;
      next += 1;
      await fn(list[index], index);
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()));
}

/**
 * @param {FileSystemDirectoryEntry} dirEntry
 * @param {string} basePath
 * @param {{
 *   onFile?: () => void | Promise<void>;
 *   onUnreadable?: (entry: UnreadableFile) => void;
 *   onProgress?: (progress: { done: number, total: number, unit: "files" }) => void;
 * }} [options]
 * @returns {Promise<FileItem[]>}
 */
export async function collectFilesFromDropDirectory(dirEntry, basePath, options = {}) {
  const items = [];
  const reader = dirEntry.createReader();

  while (true) {
    let batch;
    try {
      batch = await readDirectoryEntries(reader);
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      noteUnreadable(options, basePath, err);
      break;
    }
    if (!batch.length) break;

    const fileTasks = [];
    const directories = [];
    for (const entry of batch) {
      const path = basePath + entry.name;
      if (entry.isFile) {
        // Start file() before any await. A delayed call becomes NotFoundError.
        fileTasks.push({
          path,
          entry,
          pending: readDropEntryFile(entry, path),
        });
      } else if (entry.isDirectory) {
        directories.push({ entry, path });
      }
    }

    for (const task of fileTasks) {
      try {
        const file = await task.pending;
        const reread = () => readDropEntryFile(task.entry, task.path);
        try {
          Object.defineProperty(file, "reread", { value: reread, enumerable: false });
        } catch {
          /* ignore */
        }
        items.push({ file, relativePath: task.path, reread });
        await noteCollectedFile(options);
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        noteUnreadable(options, task.path, err);
      }
    }

    for (const dir of directories) {
      const nested = await collectFilesFromDropDirectory(
        /** @type {FileSystemDirectoryEntry} */ (dir.entry),
        `${dir.path}/`,
        options,
      );
      items.push(...nested);
    }
    options.onProgress?.({ done: items.length, total: 0, unit: "files" });
    await yieldToMain();
  }

  return items;
}

function readDirectoryEntries(reader) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const read = () => {
      reader.readEntries(resolve, (err) => {
        attempts += 1;
        if (isStaleFileReadError(err) && attempts < GET_FILE_ATTEMPTS) {
          setTimeout(read, 40 * attempts);
          return;
        }
        reject(err);
      });
    };
    read();
  });
}

function readDropEntryFile(entry, relativePath) {
  const once = () => new Promise((resolve, reject) => {
    /** @type {FileSystemFileEntry} */ (entry).file(resolve, reject);
  });
  return (async () => {
    let lastErr;
    for (let attempt = 0; attempt < GET_FILE_ATTEMPTS; attempt += 1) {
      try {
        return await withTimeout(once(), GET_FILE_TIMEOUT_MS);
      } catch (err) {
        lastErr = err;
        if (err?.name === "AbortError") throw err;
        if (err?.code === "FILE_READ_TIMEOUT") break;
        if (!isStaleFileReadError(err) || attempt === GET_FILE_ATTEMPTS - 1) break;
        await delay(40 * (attempt + 1));
      }
    }
    const wrapped = lastErr instanceof Error ? lastErr : new Error(String(lastErr || "Could not read file."));
    wrapped.relativePath = relativePath;
    throw wrapped;
  })();
}

/**
 * Copy loose files synchronously. Chrome clears DataTransfer after the drop handler
 * yields, and getAsFile() then returns only the first file.
 * @param {DataTransfer | null | undefined} dataTransfer
 * @returns {File[]}
 */
function snapshotDataTransferFiles(dataTransfer) {
  try {
    return Array.from(dataTransfer?.files || []);
  } catch {
    return [];
  }
}

/**
 * @param {DataTransferItem} dtItem
 * @returns {FileSystemEntry | null}
 */
function entryFromDataTransferItem(dtItem) {
  if (typeof dtItem?.webkitGetAsEntry !== "function") return null;
  try {
    return dtItem.webkitGetAsEntry();
  } catch {
    return null;
  }
}

/**
 * Collect files from a drag-and-drop DataTransfer, auto-detecting folders and loose files.
 * Directory entries and the loose-file list are captured before the first await so a
 * multi-file drop is not reduced to the first CSV.
 * @param {DataTransfer | null | undefined} dataTransfer
 * @param {{ onFile?: () => void | Promise<void> }} [options]
 * @returns {Promise<FileItem[]>}
 */
export async function collectItemsFromDataTransfer(dataTransfer, options) {
  const looseFiles = snapshotDataTransferFiles(dataTransfer);
  const dtItems = [...(dataTransfer?.items || [])];
  const directoryEntries = [];
  const fileEntries = [];

  for (const dtItem of dtItems) {
    const entry = entryFromDataTransferItem(dtItem);
    if (entry?.isDirectory) {
      directoryEntries.push(/** @type {FileSystemDirectoryEntry} */ (entry));
    } else if (entry?.isFile) {
      fileEntries.push(/** @type {FileSystemFileEntry} */ (entry));
    }
  }

  const collected = [];

  for (const entry of directoryEntries) {
    const nested = await collectFilesFromDropDirectory(entry, `${entry.name}/`, options);
    collected.push(...nested);
  }

  // A successful folder walk already has the right relative paths. Only use the
  // flat file list when nothing was collected (loose files, or a walk that
  // produced no entries).
  if (collected.length) return collected;

  if (looseFiles.length) {
    for (const file of looseFiles) {
      collected.push({
        file,
        relativePath: file.webkitRelativePath || file.name,
      });
      await noteCollectedFile(options);
    }
    return collected;
  }

  for (const entry of fileEntries) {
    try {
      const file = await readDropEntryFile(entry, entry.name);
      collected.push({ file, relativePath: entry.name || file.name });
      await noteCollectedFile(options);
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      noteUnreadable(options, entry.name, err);
    }
  }
  return collected;
}

/**
 * Multi-file picker. Returns every chosen file, or null when the user cancels.
 * `undefined` means the File System Access API is unavailable and the caller
 * should open an `<input type="file" multiple>` instead.
 * @returns {Promise<File[] | null | undefined>}
 */
export async function pickMultipleLocalFiles() {
  const showOpenFilePicker = globalThis.showOpenFilePicker;
  if (typeof showOpenFilePicker !== "function") return undefined;
  try {
    const handles = await showOpenFilePicker({ multiple: true });
    const files = [];
    for (const handle of handles || []) {
      files.push(await handle.getFile());
    }
    return files;
  } catch (err) {
    if (err?.name === "AbortError") return null;
    return undefined;
  }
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
