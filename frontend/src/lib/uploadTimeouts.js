/**
 * MetroCount upload timeout knobs — edit these values to tune wait/retry behavior.
 * All values are in milliseconds.
 */

/** How long the UI polls/waits for each MetroCount async DB-save job. */
const METROCOUNT_JOB_WAIT_TIMEOUT_MS_DEFAULT = 60_000;

/**
 * After a network issue, show a countdown for this long before offering manual Retry.
 * Shared by BT, TRJ, and tube-count (MetroCount) raw uploads.
 */
const RAW_UPLOAD_NETWORK_RETRY_WAIT_MS_DEFAULT = 60_000;

export const METROCOUNT_JOB_WAIT_TIMEOUT_MS = METROCOUNT_JOB_WAIT_TIMEOUT_MS_DEFAULT;
export const RAW_UPLOAD_NETWORK_RETRY_WAIT_MS = RAW_UPLOAD_NETWORK_RETRY_WAIT_MS_DEFAULT;
/** @deprecated Use RAW_UPLOAD_NETWORK_RETRY_WAIT_MS */
export const METROCOUNT_NETWORK_WAIT_TIMEOUT_MS = RAW_UPLOAD_NETWORK_RETRY_WAIT_MS;

/** @param {number} ms */
export function formatUploadCountdown(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}
