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

function isGapPoint(row, dataKey = "count", missingKey = "missingFile") {
  if (isMissingFileGapPoint(row, missingKey)) return true;
  return row?.[dataKey] == null;
}

/**
 * Volume line values across missing-file bands: extend one interval into the gray
 * area from the previous present bucket at the band start and from the next present
 * bucket at the band end. Interior missing slots stay null so the line never spans
 * the whole shaded region.
 */
export function buildMissingFileGapLineValues(
  data,
  dataKey = "count",
  missingKey = "missingFile",
) {
  if (!Array.isArray(data) || !data.length) return [];

  const lineValues = data.map((row) => (
    isGapPoint(row, dataKey, missingKey) ? null : row[dataKey] ?? null
  ));

  let i = 0;
  while (i < data.length) {
    if (!isGapPoint(data[i], dataKey, missingKey)) {
      i += 1;
      continue;
    }

    const runStart = i;
    while (i < data.length && isGapPoint(data[i], dataKey, missingKey)) i += 1;
    const runEnd = i - 1;

    const prevIdx = runStart - 1;
    if (prevIdx >= 0 && !isGapPoint(data[prevIdx], dataKey, missingKey)) {
      const prevValue = Number(data[prevIdx][dataKey]);
      if (Number.isFinite(prevValue)) lineValues[runStart] = prevValue;
    }

    const nextIdx = i;
    if (nextIdx < data.length && !isGapPoint(data[nextIdx], dataKey, missingKey)) {
      const nextValue = Number(data[nextIdx][dataKey]);
      if (Number.isFinite(nextValue)) {
        if (runStart === runEnd) {
          if (lineValues[runStart] == null) lineValues[runStart] = nextValue;
        } else {
          lineValues[runEnd] = nextValue;
        }
      }
    }
  }

  return lineValues;
}
