import { formatUploadCountdown, RAW_UPLOAD_NETWORK_RETRY_WAIT_MS } from "./uploadTimeouts.js";
import { probeUploadConnectivity } from "./connectivityProbe.js";

/** How long to keep retrying after a network outage before surfacing Retry UI. */
export const NETWORK_RETRY_WINDOW_MS = RAW_UPLOAD_NETWORK_RETRY_WAIT_MS;

const RETRY_POLL_MS = 2000;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

/**
 * Wait until connectivity probe succeeds, browser comes online, or timeout elapses.
 * Resolves quickly after LAN is plugged back in even when navigator.onLine never flipped.
 */
async function waitUntilConnected(ms, signal) {
  const deadline = Date.now() + Math.max(0, ms);
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (await probeUploadConnectivity(1200)) return "online";
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(400, remaining), signal);
  }
  return "timeout";
}

export function formatNetworkWaitRemaining(remainingMs) {
  return formatUploadCountdown(remainingMs);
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
 * Detects network/service interruption conditions where the current upload run
 * should be stopped and surfaced as incomplete.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isNetworkInterruptionError(err) {
  if (!err) return false;
  const code = String(err?.code || "").toUpperCase();
  const status = Number(err?.response?.status || 0);
  const message = String(err?.message || "").toLowerCase();

  if (
    code === "NETWORK_INTERRUPTED"
    || code === "NETWORK_CONNECTION_LOST"
    || code === "JOB_CONNECTION_LOST"
    || code === "ERR_NETWORK"
    || code === "ECONNABORTED"
    || code === "ERR_CANCELED"
  ) {
    return true;
  }
  if (status === 502 || status === 503 || status === 504) return true;
  if (err instanceof TypeError && !err?.response) return true;
  return (
    message.includes("network error")
    || message.includes("failed to fetch")
    || message.includes("load failed")
    || message.includes("internet connection")
    || message.includes("connection refused")
    || message.includes("connection reset")
    || message.includes("network is unreachable")
    || message.includes("could not connect to server")
    || message.includes("upload interrupted")
  );
}

/**
 * @param {unknown} err
 * @returns {boolean}
 */
export function isRetryableNetworkError(err) {
  if (!err || err?.name === "AbortError") return false;
  if (err?.code === "NETWORK_RETRY_TIMEOUT") return false;
  if (err?.code === "MC_RETRY_ABORT") return false;

  const status = err?.response?.status;
  if (isTransientHttpStatus(status)) return true;

  if (!err?.response) {
    const code = err?.code;
    if (code === "ECONNABORTED" || code === "ERR_NETWORK" || code === "ERR_CANCELED") return true;
    if (err instanceof TypeError) return true;
    if (err?.retryable === true) return true;
    // fetch() failures (no HTTP response)
    return true;
  }

  return false;
}

/**
 * Retry `attemptFn` while the network is down, up to `windowMs` per outage.
 * Resumes immediately when the browser fires `online` during the wait.
 * Timer resets after a successful attempt.
 *
 * @template T
 * @param {() => Promise<T>} attemptFn
 * @param {{
 *   signal?: AbortSignal;
 *   windowMs?: number;
 *   onWaiting?: (state: { waiting: boolean; remainingMs: number }) => void;
 *   isRetryable?: (err: unknown) => boolean;
 * }} [options]
 * @returns {Promise<T>}
 */
export async function withNetworkRetryWindow(attemptFn, options = {}) {
  const {
    signal,
    onWaiting,
    isRetryable = isRetryableNetworkError,
    windowMs = NETWORK_RETRY_WINDOW_MS,
  } = options;
  let outageStartedAt = null;
  let wasWaiting = false;

  while (true) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    try {
      const result = await attemptFn();
      outageStartedAt = null;
      if (wasWaiting) {
        wasWaiting = false;
        onWaiting?.({ waiting: false, remainingMs: windowMs });
      }
      return result;
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      if (err?.code === "NETWORK_RETRY_TIMEOUT") throw err;
      if (!isRetryable(err)) throw err;

      const now = Date.now();
      if (outageStartedAt == null) outageStartedAt = now;
      const remainingMs = windowMs - (now - outageStartedAt);

      if (remainingMs <= 0) {
        wasWaiting = false;
        onWaiting?.({ waiting: false, remainingMs: 0 });
        const timeoutErr = new Error(
          `Network connection unavailable for ${Math.round(windowMs / 1000)} seconds.`,
        );
        timeoutErr.code = "NETWORK_RETRY_TIMEOUT";
        throw timeoutErr;
      }

      wasWaiting = true;
      onWaiting?.({ waiting: true, remainingMs });
      // Probe-based wait: recovers quickly after LAN reconnect even when
      // navigator.onLine never flipped to false.
      await waitUntilConnected(Math.min(RETRY_POLL_MS, remainingMs), signal);
      if (await probeUploadConnectivity(1200)) {
        await sleep(150, signal);
      }
    }
  }
}
