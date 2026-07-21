/**
 * Format an anomaly percent with an explicit +/− sign.
 * `pctChange` is the magnitude (already rounded); sign comes from `change`.
 */
export function formatSignedPctChange(change, pctChange) {
  const sign = Number(change) > 0 ? "+" : "-";
  return `${sign}${pctChange}%`;
}
