/**
 * Missing-file gap bands for raw-upload interval charts (TRJ, MetroCount, BT).
 * A slot flagged missing must not overlap intervals that already have volume data.
 */

/** True when a chart point is a missing-file gap (no uploaded source file), not real data. */
export function isMissingFileGapPoint(point, missingKey = "missingFile") {
  if (!point?.[missingKey]) return false;
  const volume = point.total ?? point.count;
  if (volume != null && Number(volume) > 0) return false;
  return true;
}

/**
 * Contiguous missing-file spans → {x1,x2} label pairs for gray ReferenceArea bands.
 * `missingKey` selects which field flags a gap (default `missingFile`);
 * `labelKey` selects the x-axis category field (default `label`).
 */
export function buildMissingFileSpans(data, labelKey = "label", missingKey = "missingFile") {
  if (!Array.isArray(data) || !data.length) return [];
  const spans = [];
  let start = null;
  for (let i = 0; i < data.length; i++) {
    const miss = isMissingFileGapPoint(data[i], missingKey);
    if (miss && start === null) start = i;
    if (!miss && start !== null) {
      spans.push({ x1: data[start][labelKey], x2: data[i - 1][labelKey] });
      start = null;
    }
  }
  if (start !== null) {
    spans.push({ x1: data[start][labelKey], x2: data[data.length - 1][labelKey] });
  }
  return spans;
}
