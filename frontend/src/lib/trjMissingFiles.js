/**
 * Align skipped/missing TRJ files across analytics.
 *
 * Each missing TRJ is a 30-minute source file. Charts still gap both 15-minute
 * slots inside that window so the skip does not look like a real zero. Counts
 * (issue breakdown, coverage legend, volume badge) stay at one file.
 */

function validationIntervalIso(label) {
  const match = String(label || "").match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  if (!match) return null;
  const [, month, day, year, hour, minute] = match;
  const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 19) : null;
}

/**
 * @param {{ interval?: string; covered_intervals?: string[] } | null | undefined} item
 * @returns {string[]}
 */
export function trjMissingFileCoveredLabels(item) {
  const covered = Array.isArray(item?.covered_intervals) ? item.covered_intervals : [];
  const labels = covered.map((label) => String(label || "").trim()).filter(Boolean);
  if (labels.length) return labels;
  const interval = String(item?.interval || "").trim();
  return interval ? [interval] : [];
}

/**
 * 15-minute ISO keys that charts should render as a missing-file gap.
 * @param {{ interval?: string; covered_intervals?: string[] }[]} issues
 * @returns {Set<string>}
 */
export function trjMissingFileIsoKeys(issues) {
  const keys = new Set();
  for (const item of issues || []) {
    for (const label of trjMissingFileCoveredLabels(item)) {
      const iso = validationIntervalIso(label);
      if (iso) keys.add(iso);
    }
  }
  return keys;
}

/**
 * Count missing TRJ files that overlap the rendered missing 15-minute slots.
 * @param {{ interval?: string; covered_intervals?: string[] }[]} issues
 * @param {Iterable<string>} missingIsoKeys
 */
export function countTrjMissingFileWindows(issues, missingIsoKeys) {
  const missing = missingIsoKeys instanceof Set ? missingIsoKeys : new Set(missingIsoKeys || []);
  if (!missing.size) return 0;
  let count = 0;
  for (const item of issues || []) {
    const keys = trjMissingFileCoveredLabels(item)
      .map((label) => validationIntervalIso(label))
      .filter(Boolean);
    if (keys.some((key) => missing.has(key))) count += 1;
  }
  return count;
}
