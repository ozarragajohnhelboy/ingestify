/** Guardrails for raw-upload analytics (TRJ large uploads). */

export const MAX_CHART_RENDER_POINTS = 600;
export const MAX_VERTICAL_CHART_HEIGHT = 2400;
/** Default hours of data visible in Volume Over Time before scrolling. */
export const VOLUME_CHART_VISIBLE_HOURS = 12;
export const MAX_TRJ_DAY_FILE_ENTRIES = 31;
/** TRJ-only perf guardrails kick in at this source-file count (thousands-scale uploads). */
export const TRJ_LARGE_UPLOAD_FILE_THRESHOLD = 1000;

export function isTrjLargeUpload(fileCount) {
  return Number(fileCount) >= TRJ_LARGE_UPLOAD_FILE_THRESHOLD;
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
    startDate = "",
    endDate = "",
    startTs = "",
    endTs = "",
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
    const intervalIso = String(row.interval_start || "");
    const rowDate = intervalIso.slice(0, 10);
    if (startDate && rowDate < String(startDate)) return false;
    if (endDate && rowDate > String(endDate)) return false;
    if (startTs && intervalIso < String(startTs)) return false;
    if (endTs && intervalIso > String(endTs)) return false;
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
export function collectVolumeChartNumericKeys(points) {
  const keys = new Set(["count", "total", "value"]);
  const sample = (Array.isArray(points) ? points : []).find((point) => point && !point.missingFile)
    || (Array.isArray(points) ? points[0] : null);
  if (!sample) return [...keys];
  for (const [key, value] of Object.entries(sample)) {
    if (key === "ts" || key === "label" || key === "missingFile") continue;
    if (key.includes("SuddenChange") || key.includes("Flatline")) continue;
    if (typeof value === "number" && Number.isFinite(value)) keys.add(key);
  }
  return [...keys];
}

/**
 * Clamp a brush range so Recharts never receives out-of-bounds indices.
 */
export function clampChartBrushRange(startIndex, endIndex, dataLength) {
  const lastIdx = Math.max(Number(dataLength) - 1, 0);
  let start = Number.isFinite(Number(startIndex)) ? Number(startIndex) : 0;
  let end = Number.isFinite(Number(endIndex)) ? Number(endIndex) : lastIdx;
  start = Math.max(0, Math.min(start, lastIdx));
  end = Math.max(start, Math.min(end, lastIdx));
  return { startIndex: start, endIndex: end };
}

/**
 * Map brush drag indices (relative to the visible chart window) back to full-series timestamps.
 */
export function mapVolumeBrushChangeToTimestamps(fullData, windowStartOffset, range) {
  if (!Array.isArray(fullData) || !fullData.length || !range) {
    return { startTs: "", endTs: "" };
  }
  const lastFullIdx = fullData.length - 1;
  const offset = Math.max(0, Number(windowStartOffset) || 0);
  const absStart = offset + (range.startIndex ?? 0);
  const absEnd = offset + (range.endIndex ?? lastFullIdx);
  return {
    startTs: absStart > 0 ? (fullData[Math.min(absStart, lastFullIdx)]?.ts ?? "") : "",
    endTs: absEnd < lastFullIdx ? (fullData[Math.min(absEnd, lastFullIdx)]?.ts ?? "") : "",
  };
}

/**
 * Build the horizontal Volume Over Time chart payload.
 * Brush indices must stay relative to `chartData`; the selected window is applied via slicing first.
 */
export function buildHorizontalVolumeChartRenderData(
  fullData,
  brushRange,
  maxPoints = MAX_CHART_RENDER_POINTS,
) {
  if (!Array.isArray(fullData) || !fullData.length) {
    return { chartData: [], brushStartIndex: 0, brushEndIndex: 0 };
  }
  const { startIndex, endIndex } = clampChartBrushRange(
    brushRange?.startIndex,
    brushRange?.endIndex,
    fullData.length,
  );
  const windowSlice = fullData.slice(startIndex, endIndex + 1);
  const numericKeys = collectVolumeChartNumericKeys(windowSlice);
  const chartData = downsampleChartSeries(windowSlice, maxPoints, numericKeys);
  const brushEndIndex = Math.max(chartData.length - 1, 0);
  return { chartData, brushStartIndex: 0, brushEndIndex };
}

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

/** Pixel size of one interval row/column on the Volume Over Time chart. */
export function volumeChartIntervalPx(intervalMinutes, orientation = "vertical") {
  const minutes = Math.max(15, Number(intervalMinutes) || 15);
  if (orientation === "horizontal") {
    if (minutes >= 1440) return 36;
    return Math.max(22, Math.min(36, Math.round((24 * minutes) / 60) + 10));
  }
  return Math.max(6, Math.min(28, (24 * minutes) / 60));
}

/** Interval bucket count that spans the default visible hour window. */
export function volumeChartVisibleIntervals(
  intervalMinutes,
  visibleHours = VOLUME_CHART_VISIBLE_HOURS,
) {
  const minutes = Math.max(15, Number(intervalMinutes) || 15);
  return Math.max(1, Math.round((visibleHours * 60) / minutes));
}

/**
 * Scrollable Volume Over Time content sizing.
 * The viewport fills its parent; content grows along one axis past the visible hour window.
 */
export function volumeChartScrollLayout(
  pointCount,
  intervalMinutes,
  orientation = "vertical",
  {
    visibleHours = VOLUME_CHART_VISIBLE_HOURS,
    chartPadding = 16,
    horizontalMargin = 56,
  } = {},
) {
  const points = Math.max(Number(pointCount) || 0, 0);
  const slotPx = volumeChartIntervalPx(intervalMinutes, orientation);
  const visibleIntervals = volumeChartVisibleIntervals(intervalMinutes, visibleHours);
  const needsScroll = points > visibleIntervals;
  const contentSpan = Math.max(points, 1) * slotPx + chartPadding;

  if (orientation === "horizontal") {
    return {
      slotPx,
      needsScroll,
      scrollContentWidth: needsScroll ? contentSpan + horizontalMargin : null,
      scrollContentHeight: null,
    };
  }

  return {
    slotPx,
    needsScroll,
    scrollContentWidth: null,
    scrollContentHeight: needsScroll ? contentSpan : null,
  };
}
