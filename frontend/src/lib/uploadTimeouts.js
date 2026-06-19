/**
 * MetroCount upload timeout knobs — edit these values to tune wait/retry behavior.
 * All values are in milliseconds.
 */

/** How long the UI polls/waits for each MetroCount async DB-save job. */
const METROCOUNT_JOB_WAIT_TIMEOUT_MS_DEFAULT = 300_000; 

/**
 * After a network issue or upload error, show a countdown for this long before
 * offering the manual in-upload retry button.
 */
const METROCOUNT_NETWORK_WAIT_TIMEOUT_MS_DEFAULT = 300_000; 

export const METROCOUNT_JOB_WAIT_TIMEOUT_MS = METROCOUNT_JOB_WAIT_TIMEOUT_MS_DEFAULT;
export const METROCOUNT_NETWORK_WAIT_TIMEOUT_MS = METROCOUNT_NETWORK_WAIT_TIMEOUT_MS_DEFAULT;

/** @param {number} ms */
export function formatUploadCountdown(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}
