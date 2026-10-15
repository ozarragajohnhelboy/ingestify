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
 * Delay before retrying a 429/5xx response. Honors Retry-After when present.
 * @param {unknown} err
 * @param {number} attempt zero-based retry count
 * @param {{ baseMs?: number; maxMs?: number }} [options]
 */
export function retryDelayMsFromError(err, attempt, options = {}) {
  const baseMs = options.baseMs ?? 400;
  const maxMs = options.maxMs ?? 8000;
  const headers = err?.response?.headers;
  const raw =
    headers?.["retry-after"] ??
    headers?.["Retry-After"] ??
    (typeof headers?.get === "function" ? headers.get("Retry-After") : null);
  if (raw == null || raw === "") {
    return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  }
  const fromHeader = Number(raw);
  if (Number.isFinite(fromHeader) && fromHeader >= 0) {
    return Math.min(maxMs, fromHeader < 100 ? fromHeader * 1000 : fromHeader);
  }
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
}

/**
 * Retry an HTTP call that failed with a transient status (429 / 5xx).
 * Unlike withNetworkRetryWindow this does not wait for a connectivity probe.
 *
 * @template T
 * @param {() => Promise<T>} attemptFn
 * @param {{
 *   maxAttempts?: number;
 *   isRetryable?: (err: unknown) => boolean;
 *   onWaiting?: (state: { waiting: boolean; remainingMs: number }) => void;
 *   signal?: AbortSignal;
 * }} [options]
 * @returns {Promise<T>}
 */
export async function withTransientStatusRetry(attemptFn, options = {}) {
  const {
    maxAttempts = 5,
    isRetryable = (err) => isTransientHttpStatus(err?.response?.status),
    onWaiting,
    signal,
  } = options;
  let lastErr;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const result = await attemptFn();
      if (attempt > 0) onWaiting?.({ waiting: false, remainingMs: 0 });
      return result;
    } catch (err) {
      lastErr = err;
      if (err?.name === "AbortError") throw err;
      if (!isRetryable(err) || attempt === maxAttempts - 1) throw err;
      const waitMs = retryDelayMsFromError(err, attempt);
      onWaiting?.({ waiting: true, remainingMs: waitMs });
      await sleep(waitMs, signal);
    }
  }
  throw lastErr;
}

/**
 * Transport-level failure during an upload/API request (no HTTP response).
 * Server 5xx responses are not treated as the user's network being down.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isUploadTransportFailure(err) {
  if (!err || err?.name === "AbortError") return false;
  if (err?.response?.status) return false;

  const code = String(err?.code || "").toUpperCase();
  if (code === "ERR_NETWORK" || code === "ECONNABORTED") return true;

  if (err instanceof TypeError) return true;

  const message = String(err?.message || "").toLowerCase();
  return (
    message.includes("network error")
    || message.includes("failed to fetch")
    || message.includes("load failed")
    || message.includes("internet connection")
    || message.includes("connection refused")
    || message.includes("connection reset")
    || message.includes("network is unreachable")
    || message.includes("could not connect to server")
    || message.includes("no network connection")
  );
}

/**
 * Detects network interruption conditions where the current upload run
 * should be stopped and surfaced as incomplete.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isNetworkInterruptionError(err) {
  if (!err) return false;
  const code = String(err?.code || "").toUpperCase();
  if (code === "NETWORK_INTERRUPTED") return true;
  return isUploadTransportFailure(err);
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

export function isRawUploadNetworkFailure(err) {
  if (!err) return false;
  if (err?.code === "NETWORK_INTERRUPTED") return true;
  return isUploadTransportFailure(err);
}

export function isRawUploadNetworkBanner(alert) {
  if (!alert) return false;
  const text = [
    alert.summary,
    alert.technical,
    ...(Array.isArray(alert.findings) ? alert.findings : []),
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  if (!text) return false;
  return (
    text.includes("network interruption")
    || text.includes("network connection")
    || text.includes("network issue")
    || text.includes("network error")
    || text.includes("no internet connection")
    || text.includes("no network connection")
    || text.includes("connection dropped")
    || text.includes("connection lost")
    || text.includes("connection to the upload service")
    || text.includes("failed to fetch")
    || text.includes("network retry timeout")
    || text.includes("reconnect wait")
    || text.includes("upload interrupted")
  );
}

export function rawUploadNetworkPanelActive(u) {
  return Boolean(
    u?.networkInterruptionActive
    ?? u?.networkRetryActive
    ?? u?.metrocountNetworkIssueActive,
  );
}

export function shouldShowRawUploadBannerAlert(u) {
  if (!u?.bannerAlert) return false;
  if (!rawUploadNetworkPanelActive(u)) return true;
  return !isRawUploadNetworkBanner(u.bannerAlert);
}

/** BT structured pre-upload panel — only after CSV/content validation finishes. */
export function shouldShowBtPreUploadValidationLoading(u) {
  if (!u?.isBtUpload || !u?.csvValidating) return false;
  if (u.btPrecheckProgress) return true;
  return Boolean(
    (u?.fileItems?.length ?? 0) > 0
    && u?.btFolderValid
    && (u?.btFolderValidation?.plottableCsv ?? 0) > 0,
  );
}

export function shouldShowBtPreUploadValidationReport(u) {
  return Boolean(
    u?.isBtUpload
    && u?.bannerAlert?.locationReport
    && !u?.csvValidating,
  );
}

/** BT Upload stays disabled until pre-upload validation finishes (review panel can render). */
export function shouldBlockBtUploadWhileCsvValidating(u) {
  return Boolean(u?.isBtUpload && u?.csvValidating);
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
