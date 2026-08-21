/** Guardrails for raw-upload analytics (TRJ large uploads). */

export const MAX_CHART_RENDER_POINTS = 600;
export const MAX_VERTICAL_CHART_HEIGHT = 2400;
export const MAX_TRJ_DAY_FILE_ENTRIES = 31;
/** TRJ-only perf guardrails kick in at this source-file count (thousands-scale uploads). */
export const TRJ_LARGE_UPLOAD_FILE_THRESHOLD = 1000;
/** Backend skips inline analytics rows above these limits (see trj_validate). */
export const TRJ_SPLIT_ANALYTICS_FILE_THRESHOLD = 75;
export const TRJ_SPLIT_ANALYTICS_ROW_THRESHOLD = 25000;

export function isTrjLargeUpload(fileCount) {
  return Number(fileCount) >= TRJ_LARGE_UPLOAD_FILE_THRESHOLD;
}

export function trjExpectsSplitAnalytics(fileCount, trajectoryCount = 0) {
  const files = Number(fileCount) || 0;
  const rows = Number(trajectoryCount) || 0;
  return files > TRJ_SPLIT_ANALYTICS_FILE_THRESHOLD || rows > TRJ_SPLIT_ANALYTICS_ROW_THRESHOLD;
}

/**
 * Shared row filter for TRJ analytics views (volume, daily stats, distribution).
 */
function passthroughWeekdayFilter() {
  return true;
}

function nullWeekdayLookup() {
  return null;
}

function neverBikeRow() {
  return false;
}

export function filterAnalyticsRows(
  rows,
  {
    includeBikes = true,
    movement = "all",
    lane = "all",
    classType = "all",
    direction = "all",
    dateFilter = "all",
    selectedDays = null,
    isAllWeekdays,
    weekdayFromIso,
    rowIsBike,
  } = {},
) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const weekdayFilter = typeof isAllWeekdays === "function" ? isAllWeekdays : passthroughWeekdayFilter;
  const weekdayLookup = typeof weekdayFromIso === "function" ? weekdayFromIso : nullWeekdayLookup;
  const bikeCheck = typeof rowIsBike === "function" ? rowIsBike : neverBikeRow;
  const allWeekdays = selectedDays == null || weekdayFilter(selectedDays);
  return rows.filter((row) => {
    if (!includeBikes && bikeCheck(row)) return false;
    if (movement !== "all" && row.movement !== movement) return false;
    if (lane !== "all" && String(row.lane) !== lane) return false;
    if (classType !== "all" && (!row.types || !row.types.includes(classType))) return false;
    if (direction !== "all" && String(row.payload?.direction) !== direction) return false;
    if (dateFilter !== "all" && String(row.interval_start).slice(0, 10) !== dateFilter) return false;
    if (!allWeekdays) {
      const dow = weekdayLookup(row.interval_start);
      if (dow == null || !selectedDays.includes(dow)) return false;
    }
    return true;
  });
}

/**
 * Merge consecutive chart points into buckets so Recharts never receives tens of thousands of bars.
 * Numeric fields are summed; the first point in each bucket supplies labels/metadata.
 */
export function downsampleChartSeries(
  data,
  maxPoints = MAX_CHART_RENDER_POINTS,
  numericKeys = ["count", "total", "value"],
) {
  if (!Array.isArray(data) || data.length <= maxPoints) return data;
  const bucketSize = Math.ceil(data.length / maxPoints);
  const out = [];
  for (let start = 0; start < data.length; start += bucketSize) {
    const chunk = data.slice(start, start + bucketSize);
    const base = { ...chunk[0] };
    for (const key of numericKeys) {
      let sum = 0;
      let hasValue = false;
      for (const point of chunk) {
        const value = point?.[key];
        if (value != null && Number.isFinite(Number(value))) {
          sum += Number(value);
          hasValue = true;
        }
      }
      base[key] = hasValue ? sum : null;
    }
    if (chunk.some((point) => point?.missingFile)) {
      base.missingFile = chunk.every((point) => point?.missingFile);
    }
    out.push(base);
  }
  return out;
}

export function capVerticalChartHeight(
  pointCount,
  rowPx = 12,
  minHeight = 270,
  maxHeight = MAX_VERTICAL_CHART_HEIGHT,
) {
  const normalizedRowPx = Math.max(6, Math.min(28, rowPx));
  return Math.min(maxHeight, Math.max(minHeight, Math.round(pointCount * normalizedRowPx)));
}
