/** @typedef {{ file: File; relativePath: string }} FileItem */

/** @param {{ onFile?: () => void | Promise<void> } | undefined} options */
async function noteCollectedFile(options) {
  if (typeof options?.onFile === "function") await options.onFile();
}

/**
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {string} basePath
 * @param {{ onFile?: () => void | Promise<void> }} [options]
 */
export async function collectFilesFromDirectoryHandle(dirHandle, basePath = "", options) {
  const items = [];
  for await (const [name, handle] of dirHandle.entries()) {
    const path = basePath + name;
    if (handle.kind === "file") {
      const file = await handle.getFile();
      items.push({ file, relativePath: path });
      await noteCollectedFile(options);
    } else if (handle.kind === "directory") {
      const sub = await collectFilesFromDirectoryHandle(handle, `${path}/`, options);
      items.push(...sub.items);
    }
  }
  return { items };
}

/**
 * @param {FileSystemDirectoryEntry} dirEntry
 * @param {string} basePath
 * @param {{ onFile?: () => void | Promise<void> }} [options]
 * @returns {Promise<FileItem[]>}
 */
export async function collectFilesFromDropDirectory(dirEntry, basePath, options) {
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
  if (!items.length) return null;
  const byExt = new Map();
  const dirPrefixes = new Set();
  const firstPath = items[0].relativePath.replace(/\\/g, "/");
  const rootSeg = firstPath.split("/").filter(Boolean)[0] || "";

  for (const { relativePath } of items) {
    const norm = relativePath.replace(/\\/g, "/");
    const parts = norm.split("/").filter(Boolean);
    if (!parts.length) continue;
    const fileName = parts[parts.length - 1];
    const dotIx = fileName.lastIndexOf(".");
    const ext = dotIx > 0 ? fileName.slice(dotIx).toLowerCase() : "(no extension)";
    byExt.set(ext, (byExt.get(ext) || 0) + 1);
    for (let i = 1; i < parts.length; i++) {
      dirPrefixes.add(`${parts.slice(0, i).join("/")}/`);
    }
  }

  const rootPrefix = rootSeg ? `${rootSeg}/` : "";
  const nestedFull = Array.from(dirPrefixes)
    .filter((p) => (rootPrefix ? p.length > rootPrefix.length && p.startsWith(rootPrefix) : p.split("/").filter(Boolean).length > 1))
    .sort();

  const nestedRelative = nestedFull.map((p) =>
    rootPrefix && p.startsWith(rootPrefix) ? p.slice(rootPrefix.length) : p
  );

  const byExtSorted = Array.from(byExt.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );

  const rootPrefixForCount = rootSeg ? `${rootSeg}/` : "";
  const nestedFoldersWithCounts = nestedRelative
    .map((rel) => {
      const absPrefix = rootPrefixForCount + rel;
      let fileCount = 0;
      for (const { relativePath } of items) {
        const norm = relativePath.replace(/\\/g, "/");
        if (norm.startsWith(absPrefix)) fileCount += 1;
      }
      return { path: rel, fileCount };
    })
    .sort((a, b) => a.path.localeCompare(b.path));

  return {
    totalFiles: items.length,
    byExtension: byExtSorted,
    nestedFoldersWithCounts,
    nestedCount: nestedRelative.length,
    rootName: rootSeg,
  };
}
