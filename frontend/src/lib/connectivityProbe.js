/**
 * Reachability checks for raw uploads.
 *
 * - App probe (`/api/health`): backend/process reachability. Local backends still
 *   answer this when the machine has no internet.
 * - Internet probe: external no-cors fetch. Use this to detect real outages and
 *   to decide when Upload may be re-enabled after an interruption.
 */

const DEFAULT_PROBE_TIMEOUT_MS = 1500;

/** Active-upload watch: probe often with a short timeout for fast outage detection. */
export const UPLOAD_CONNECTIVITY_WATCH_INTERVAL_MS = 300;
export const UPLOAD_CONNECTIVITY_PROBE_TIMEOUT_MS = 400;

/** Public endpoints that return quickly and work with mode: "no-cors". */
const INTERNET_PROBE_URLS = [
  "https://www.gstatic.com/generate_204",
  "https://connectivitycheck.gstatic.com/generate_204",
  "https://cloudflare.com/cdn-cgi/trace",
];

export function browserReportsOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

/**
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
export async function probeUploadConnectivity(timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  if (!browserReportsOnline()) return false;
  if (typeof fetch !== "function") return browserReportsOnline();

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? window.setTimeout(() => controller.abort(), Math.max(250, timeoutMs))
    : null;

  try {
    const headers = {};
    const token = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("bt_jwt") : "";
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`/api/health?probe=${Date.now()}`, {
      method: "GET",
      headers,
      cache: "no-store",
      credentials: "same-origin",
      signal: controller?.signal,
    });
    // Any HTTP response means the app is reachable (including auth challenges).
    return response.status > 0;
  } catch {
    return false;
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

/**
 * True when the browser can reach the public internet (not just localhost).
 * Probes several endpoints in parallel so offline fails in ~timeoutMs.
 *
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
export async function probeInternetConnectivity(timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  if (!browserReportsOnline()) return false;
  if (typeof fetch !== "function") return false;

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? window.setTimeout(() => controller.abort(), Math.max(250, timeoutMs))
    : null;

  try {
    await Promise.any(
      INTERNET_PROBE_URLS.map((baseUrl) =>
        fetch(`${baseUrl}?_=${Date.now()}`, {
          method: "GET",
          mode: "no-cors",
          cache: "no-store",
          signal: controller?.signal,
        }),
      ),
    );
    return true;
  } catch {
    return false;
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

/**
 * Watch for internet loss during an active upload. Fires `onLost` once, then
 * stops. Prefer this over waiting for hung GCS/XHR timeouts.
 *
 * @param {{
 *   onLost?: () => void;
 *   intervalMs?: number;
 *   probeTimeoutMs?: number;
 *   failuresBeforeLost?: number;
 * }} [options]
 * @returns {() => void} stop
 */
export function startUploadConnectivityWatch(options = {}) {
  const {
    onLost,
    intervalMs = UPLOAD_CONNECTIVITY_WATCH_INTERVAL_MS,
    probeTimeoutMs = UPLOAD_CONNECTIVITY_PROBE_TIMEOUT_MS,
    failuresBeforeLost = 1,
    /** "internet" = public endpoints; "app" = /api/health (backend reachability). */
    probe = "internet",
  } = options;

  const runProbe = probe === "app"
    ? () => probeUploadConnectivity(probeTimeoutMs)
    : () => probeInternetConnectivity(probeTimeoutMs);

  let stopped = false;
  let probing = false;
  let failures = 0;
  let fired = false;
  let timer = null;

  const fireLost = () => {
    if (stopped || fired) return;
    fired = true;
    try {
      onLost?.();
    } catch {
      /* ignore listener errors */
    }
  };

  const scheduleNext = (delayMs = intervalMs) => {
    if (stopped || fired) return;
    timer = window.setTimeout(() => {
      void check();
    }, Math.max(100, delayMs));
  };

  const check = async () => {
    if (stopped || fired) return;
    if (!browserReportsOnline()) {
      fireLost();
      return;
    }
    if (probing) {
      scheduleNext();
      return;
    }
    probing = true;
    try {
      const ok = await runProbe();
      if (stopped || fired) return;
      if (ok) {
        failures = 0;
      } else {
        failures += 1;
        if (failures >= failuresBeforeLost) {
          fireLost();
          return;
        }
      }
    } finally {
      probing = false;
      scheduleNext();
    }
  };

  const onOffline = () => fireLost();
  window.addEventListener("offline", onOffline);
  void check();

  return () => {
    stopped = true;
    if (timer != null) window.clearTimeout(timer);
    window.removeEventListener("offline", onOffline);
  };
}
