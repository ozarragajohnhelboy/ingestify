/** How long to keep retrying after a network outage before surfacing Retry UI. */
export const NETWORK_RETRY_WINDOW_MS = 5 * 60 * 1000;

const RETRY_POLL_MS = 2000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function formatNetworkWaitRemaining(remainingMs) {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

/**
 * @param {import("react").Dispatch<import("react").SetStateAction<object | null>>} setUploadProgress
 */
export function createNetworkWaitProgressHandler(setUploadProgress) {
  return ({ waiting, remainingMs }) => {
    if (!waiting) return;
    setUploadProgress((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        activeLabel: `Waiting for connection (${formatNetworkWaitRemaining(remainingMs)})`,
        networkWaiting: true,
      };
    });
  };
}

export function isTransientHttpStatus(status) {
  return status === 429 || status === 502 || status === 503 || status === 504 || status === 500;
}

/**
 * @param {unknown} err
 * @returns {boolean}
 */
export function isRetryableNetworkError(err) {
  if (!err || err?.name === "AbortError") return false;
  if (err?.code === "NETWORK_RETRY_TIMEOUT") return false;

  const status = err?.response?.status;
  if (isTransientHttpStatus(status)) return true;

  if (!err?.response) {
    const code = err?.code;
    if (code === "ECONNABORTED" || code === "ERR_NETWORK") return true;
    if (err instanceof TypeError) return true;
    if (err?.retryable === true) return true;
    // fetch() failures (no HTTP response)
    return true;
  }

  return false;
}

/**
 * Retry `attemptFn` while the network is down, up to {@link NETWORK_RETRY_WINDOW_MS}
 * per outage. Timer resets after a successful attempt.
 *
 * @template T
 * @param {() => Promise<T>} attemptFn
 * @param {{ signal?: AbortSignal; onWaiting?: (state: { waiting: boolean; remainingMs: number }) => void; isRetryable?: (err: unknown) => boolean }} [options]
 * @returns {Promise<T>}
 */
export async function withNetworkRetryWindow(attemptFn, options = {}) {
  const { signal, onWaiting, isRetryable = isRetryableNetworkError } = options;
  let outageStartedAt = null;

  while (true) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    try {
      const result = await attemptFn();
      outageStartedAt = null;
      onWaiting?.({ waiting: false, remainingMs: NETWORK_RETRY_WINDOW_MS });
      return result;
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      if (err?.code === "NETWORK_RETRY_TIMEOUT") throw err;
      if (!isRetryable(err)) throw err;

      const now = Date.now();
      if (outageStartedAt == null) outageStartedAt = now;
      const remainingMs = NETWORK_RETRY_WINDOW_MS - (now - outageStartedAt);

      if (remainingMs <= 0) {
        onWaiting?.({ waiting: false, remainingMs: 0 });
        const timeoutErr = new Error("Network connection unavailable for 5 minutes.");
        timeoutErr.code = "NETWORK_RETRY_TIMEOUT";
        throw timeoutErr;
      }

      onWaiting?.({ waiting: true, remainingMs });
      await sleep(Math.min(RETRY_POLL_MS, remainingMs));
    }
  }
}
