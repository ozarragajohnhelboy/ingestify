/**
 * Read bytes from a picked File.
 * Chrome's folder picker can throw NotFoundError, or never settle, after a large
 * project folder is opened. Retry those reads and give up instead of hanging.
 */

const READ_ATTEMPTS = 3;

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function isStaleFileReadError(err) {
  if (!err || err?.name === "AbortError") return false;
  if (err?.code === "FILE_READ_TIMEOUT") return true;
  if (String(err?.name || "") === "NotFoundError") return true;
  return String(err?.message || "")
    .toLowerCase()
    .includes("could not be found at the time an operation was processed");
}

function timeoutForBytes(size) {
  const mb = Math.max(1, Math.ceil((Number(size) || 0) / (1024 * 1024)));
  return Math.min(120_000, Math.max(20_000, mb * 4_000));
}

function withTimeout(promise, ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      const err = new Error("Timed out while reading the file.");
      err.code = "FILE_READ_TIMEOUT";
      reject(err);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener?.("abort", onAbort, { once: true });
    const settle = (fn, value) => {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      fn(value);
    };
    promise.then(
      (value) => settle(resolve, value),
      (err) => settle(reject, err),
    );
  });
}

/**
 * @param {Blob | File | { slice: Function, size?: number, reread?: () => Promise<Blob | File | null> }} file
 * @param {number} [start]
 * @param {number} [end]
 * @param {{ timeoutMs?: number, signal?: AbortSignal, reread?: () => Promise<Blob | File | null> }} [options]
 * @returns {Promise<ArrayBuffer>}
 */
export async function readFileSlice(file, start = 0, end, options = {}) {
  let current = file;
  let lastErr;
  let timedOut = false;
  const finish = end == null ? Number(file?.size) || 0 : end;

  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const slice = current.slice(start, finish);
      const size = Number(slice?.size);
      const byteSize = Number.isFinite(size) ? size : Math.max(0, finish - start);
      return await withTimeout(
        slice.arrayBuffer(),
        options.timeoutMs ?? timeoutForBytes(byteSize),
        options.signal,
      );
    } catch (err) {
      if (err?.name === "AbortError" && options.signal?.aborted) throw err;
      lastErr = err?.name === "AbortError"
        ? Object.assign(new Error("Timed out while reading the file."), { code: "FILE_READ_TIMEOUT" })
        : err;
      const stale = isStaleFileReadError(lastErr);
      const timeout = lastErr?.code === "FILE_READ_TIMEOUT";
      if (!stale && !timeout) throw lastErr;
      if (timeout && timedOut) break;
      if (timeout) timedOut = true;
      if (attempt === READ_ATTEMPTS - 1) break;
      const refresh = options.reread || current?.reread;
      if (typeof refresh === "function") {
        try {
          const fresh = await refresh();
          if (fresh) current = fresh;
        } catch (refreshErr) {
          if (refreshErr?.name === "AbortError" && options.signal?.aborted) throw refreshErr;
          lastErr = refreshErr;
          if (!isStaleFileReadError(refreshErr) && refreshErr?.code !== "FILE_READ_TIMEOUT") break;
        }
      }
      await delay(40 * (attempt + 1));
    }
  }

  throw lastErr;
}
