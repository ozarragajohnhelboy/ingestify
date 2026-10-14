/** Chunk size for GCS JSON resumable uploads (bytes). Must be a multiple of 256 KiB. */
import { isTransientHttpStatus, isNetworkInterruptionError } from "./networkRetry.js";
import { readFileSlice } from "./readFileBytes.js";

const CHUNK_SIZE = 32 * 1024 * 1024;
const CHUNK_UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const CHUNK_TIMEOUT_RETRIES = 3;

function resolveChunkSize(fileSize, chunkSize) {
  if (chunkSize) return chunkSize;
  if (fileSize > 0 && fileSize <= CHUNK_SIZE) return fileSize;
  return CHUNK_SIZE;
}

const GCS_429_MAX_RETRIES = 5;
const GCS_429_BASE_DELAY_MS = 400;
const GCS_TRANSIENT_HTTP_MAX_RETRIES = 4;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchUpload(uploadUrl, init, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHUNK_UPLOAD_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal?.addEventListener?.("abort", onAbort);
  try {
    return await fetch(uploadUrl, { ...init, signal: controller.signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    if (controller.signal.aborted) {
      const timeoutErr = new Error("GCS upload chunk timed out.");
      timeoutErr.code = "GCS_CHUNK_TIMEOUT";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.("abort", onAbort);
  }
}

async function putWithNetworkRetry(uploadUrl, init, options = {}) {
  const { signal } = options;
  let last429 = null;
  let attempt429 = 0;
  let transientHttpAttempts = 0;
  let timeoutAttempts = 0;

  while (attempt429 <= GCS_429_MAX_RETRIES) {
    try {
      const res = await fetchUpload(uploadUrl, init, signal);
      if (res.status === 429) {
        last429 = res;
        if (attempt429 === GCS_429_MAX_RETRIES) break;
        const retryAfter = Number(res.headers.get("Retry-After"));
        const waitMs = Number.isFinite(retryAfter) && retryAfter >= 0
          ? Math.min(8000, retryAfter < 100 ? retryAfter * 1000 : retryAfter)
          : Math.min(8000, GCS_429_BASE_DELAY_MS * 2 ** attempt429);
        attempt429 += 1;
        await sleep(waitMs);
        continue;
      }
      if (isTransientHttpStatus(res.status)) {
        transientHttpAttempts += 1;
        if (transientHttpAttempts <= GCS_TRANSIENT_HTTP_MAX_RETRIES) {
          await sleep(Math.min(8000, GCS_429_BASE_DELAY_MS * 2 ** (transientHttpAttempts - 1)));
          continue;
        }
        throw new Error(`GCS upload failed (HTTP ${res.status}).`);
      }
      transientHttpAttempts = 0;
      return res;
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      const msg = String(e?.message || "");
      if (msg.startsWith("GCS upload failed (HTTP")) throw e;
      if (e?.code === "GCS_CHUNK_TIMEOUT") {
        timeoutAttempts += 1;
        if (timeoutAttempts <= CHUNK_TIMEOUT_RETRIES) {
          await sleep(Math.min(8000, GCS_429_BASE_DELAY_MS * 2 ** (timeoutAttempts - 1)));
          continue;
        }
        throw e;
      }
      if (isNetworkInterruptionError(e)) {
        const interrupted = new Error("Network interruption detected. Upload incomplete.");
        interrupted.code = "NETWORK_INTERRUPTED";
        throw interrupted;
      }
      throw e;
    }
  }
  const bodyText = last429 ? await last429.text().catch(() => "") : "";
  throw new Error(
    `GCS upload failed (HTTP 429). ${bodyText ? bodyText.slice(0, 240) : "Too many requests"}`.trim()
  );
}

/**
 * Upload a File to a GCS resumable session URL using chunked PUT + Content-Range.
 * @param {string} uploadUrl
 * @param {File} file
 * @param {{ onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal; chunkSize?: number; onNetworkWait?: (state: { waiting: boolean; remainingMs: number }) => void }} [options]
 */
export async function uploadFileResumable(uploadUrl, file, options = {}) {
  const { onProgress, signal, onNetworkWait } = options;
  const chunkSize = resolveChunkSize(file.size, options.chunkSize);
  const total = file.size;
  let offset = 0;
  let source = file;

  const report = (loaded) => onProgress?.(Math.min(loaded, total), total);

  if (total === 0) {
    const res = await putWithNetworkRetry(
      uploadUrl,
      {
        method: "PUT",
        headers: {
          "Content-Length": "0",
          "Content-Range": "bytes */0",
        },
        body: new Blob([]),
      },
      { signal, onNetworkWait }
    );
    if (res.ok || res.status === 200 || res.status === 201 || res.status === 308) {
      report(total);
      return;
    }
    const bodyText = await res.text().catch(() => "");
    throw new Error(
      `GCS upload failed (HTTP ${res.status}). ${bodyText ? bodyText.slice(0, 240) : ""}`.trim()
    );
  }

  while (offset < total) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const end = Math.min(offset + chunkSize, total) - 1;
    const len = end - offset + 1;
    const chunk = await readFileSlice(source, offset, end + 1, {
      signal,
      reread: async () => {
        const refresh = options.reread || source?.reread;
        if (typeof refresh !== "function") return null;
        const fresh = await refresh();
        if (fresh) source = fresh;
        return fresh;
      },
    });
    const contentRange = `bytes ${offset}-${end}/${total}`;

    const res = await putWithNetworkRetry(
      uploadUrl,
      {
        method: "PUT",
        headers: {
          "Content-Length": String(len),
          "Content-Range": contentRange,
        },
        body: chunk,
      },
      { signal, onNetworkWait }
    );

    if (res.status === 308) {
      const range = res.headers.get("Range");
      if (range) {
        const m = /^bytes=0-(\d+)$/.exec(range.trim());
        if (m) offset = Number.parseInt(m[1], 10) + 1;
        else offset = end + 1;
      } else {
        offset = end + 1;
      }
      report(offset);
      continue;
    }

    if (res.status === 200 || res.status === 201) {
      offset = total;
      report(total);
      return;
    }

    const bodyText = await res.text().catch(() => "");
    throw new Error(
      `GCS upload failed (HTTP ${res.status}). ${bodyText ? bodyText.slice(0, 240) : ""}`.trim()
    );
  }
}

/**
 * Run async tasks with a max concurrency pool.
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
export async function mapPool(items, concurrency, worker) {
  const limit = Math.max(1, Math.floor(concurrency));
  const results = new Array(items.length);
  let next = 0;

  async function runner() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(runners);
  return results;
}
