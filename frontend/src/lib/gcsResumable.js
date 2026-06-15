/** Default chunk size for GCS JSON resumable uploads (bytes). */
const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Upload a File to a GCS resumable session URL using chunked PUT + Content-Range.
 * @param {string} uploadUrl
 * @param {File} file
 * @param {{ onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal; chunkSize?: number }} [options]
 */
export async function uploadFileResumable(uploadUrl, file, options = {}) {
  const { onProgress, signal, chunkSize = DEFAULT_CHUNK_SIZE } = options;
  const total = file.size;
  let offset = 0;

  const report = (loaded) => onProgress?.(Math.min(loaded, total), total);

  if (total === 0) {
    let attempt = 0;
    while (true) {
      attempt += 1;
      if (attempt > 12) throw new Error("Too many retries while uploading to GCS.");
      const res = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Length": "0",
          "Content-Range": "bytes */0",
        },
        body: new Blob([]),
        signal,
      });
      if (res.ok || res.status === 200 || res.status === 201) {
        report(total);
        return;
      }
      if (res.status === 308) {
        report(total);
        return;
      }
      await sleep(250 * Math.min(attempt, 6));
    }
  }

  while (offset < total) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const end = Math.min(offset + chunkSize, total) - 1;
    const chunk = file.slice(offset, end + 1);
    const len = end - offset + 1;
    const contentRange = `bytes ${offset}-${end}/${total}`;

    let attempt = 0;
    while (true) {
      attempt += 1;
      if (attempt > 12) {
        throw new Error("Too many retries while uploading to GCS.");
      }

      let res;
      try {
        res = await fetch(uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Length": String(len),
            "Content-Range": contentRange,
          },
          body: chunk,
          signal,
        });
      } catch (e) {
        if (e?.name === "AbortError") throw e;
        await sleep(250 * Math.min(attempt, 6));
        continue;
      }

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
        break;
      }

      if (res.status === 200 || res.status === 201) {
        offset = total;
        report(total);
        return;
      }

      const bodyText = await res.text().catch(() => "");
      if (res.status === 503 || res.status === 502 || res.status === 500 || res.status === 429) {
        await sleep(300 * Math.min(attempt, 8));
        continue;
      }

      throw new Error(
        `GCS upload failed (HTTP ${res.status}). ${bodyText ? bodyText.slice(0, 240) : ""}`.trim()
      );
    }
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
