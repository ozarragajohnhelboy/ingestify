/**
 * In-memory warm cache for deliverable queue files.
 *
 * Files picked from slow network shares (UNC paths) are read once into memory;
 * hash, detect, and upload then reuse the cached bytes instead of re-reading
 * from the share on every operation.
 */

/** @typedef {"pending" | "loading" | "ready" | "error"} DeliverableFileReadStatus */

/** @type {WeakMap<File, { status: DeliverableFileReadStatus, error: string | null, promise: Promise<File> | null, cached: File | null }>} */
const entries = new WeakMap();

const DEFAULT_READ_CONCURRENCY = 2;

function entryFor(file) {
  if (!file) return null;
  let entry = entries.get(file);
  if (!entry) {
    entry = { status: "pending", error: null, promise: null, cached: null };
    entries.set(file, entry);
  }
  return entry;
}

/**
 * @param {File} file
 * @param {File} cached
 */
function markReady(file, cached) {
  const entry = entryFor(file);
  if (!entry) return;
  entry.status = "ready";
  entry.error = null;
  entry.cached = cached;
}

/**
 * @param {File} file
 * @param {string} message
 */
function markError(file, message) {
  const entry = entryFor(file);
  if (!entry) return;
  entry.status = "error";
  entry.error = message;
  entry.cached = null;
  entry.promise = null;
}

/**
 * @param {File} source
 * @returns {Promise<File>}
 */
async function readIntoMemory(source) {
  const buffer = await source.arrayBuffer();
  return new File([buffer], source.name, {
    type: source.type || "application/octet-stream",
    lastModified: source.lastModified,
  });
}

/**
 * Start reading a file into memory (idempotent).
 * @param {File} file
 * @returns {Promise<File>}
 */
export function warmDeliverableFile(file) {
  if (!file) return Promise.reject(new Error("Missing file."));
  const entry = entryFor(file);
  if (!entry) return Promise.reject(new Error("Missing file."));
  if (entry.status === "ready" && entry.cached) {
    return Promise.resolve(entry.cached);
  }
  if (entry.promise) return entry.promise;

  entry.status = "loading";
  entry.error = null;
  entry.promise = readIntoMemory(file)
    .then((cached) => {
      markReady(file, cached);
      return cached;
    })
    .catch((err) => {
      const message = err?.message || "Could not read file from disk.";
      markError(file, message);
      throw err;
    });

  return entry.promise;
}

/**
 * @param {File} file
 * @returns {DeliverableFileReadStatus}
 */
export function deliverableFileReadStatus(file) {
  return entryFor(file)?.status || "pending";
}

/**
 * @param {File} file
 * @returns {string | null}
 */
export function deliverableFileReadError(file) {
  return entryFor(file)?.error || null;
}

/**
 * Warm multiple files with limited concurrency (gentler on SMB/network shares).
 * @param {File[]} files
 * @param {{ concurrency?: number }} [options]
 */
export async function warmDeliverableFiles(files, options = {}) {
  const list = (files || []).filter(Boolean);
  if (!list.length) return;

  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_READ_CONCURRENCY);
  let index = 0;

  async function worker() {
    while (index < list.length) {
      const current = list[index];
      index += 1;
      try {
        await warmDeliverableFile(current);
      } catch {
        /* status recorded on entry */
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, list.length) }, () => worker());
  await Promise.all(workers);
}

/**
 * Return a memory-backed File, waiting for warm if needed.
 * @param {File} file
 * @returns {Promise<File>}
 */
export async function getCachedDeliverableFile(file) {
  return warmDeliverableFile(file);
}

/**
 * Return cached bytes for hashing (waits for warm).
 * @param {File} file
 * @returns {Promise<ArrayBuffer>}
 */
export async function getCachedDeliverableBuffer(file) {
  const cached = await getCachedDeliverableFile(file);
  return cached.arrayBuffer();
}

/**
 * @param {File} file
 */
export function invalidateDeliverableFileCache(file) {
  if (file) entries.delete(file);
}

/**
 * Max detect timeout for a batch (largest file in the set).
 * @param {Array<{ file?: File }>} tasks
 * @param {(file: File) => number} timeoutForFile
 */
export function maxDetectTimeoutMs(tasks, timeoutForFile) {
  let max = 0;
  for (const task of tasks || []) {
    max = Math.max(max, timeoutForFile(task?.file));
  }
  return max || timeoutForFile();
}
