import { describe, expect, it } from "vitest";
import {
  buildHorizontalVolumeChartRenderData,
  capVerticalChartHeight,
  clampChartBrushRange,
  collectVolumeChartNumericKeys,
  downsampleChartSeries,
  filterAnalyticsRows,
  isTrjLargeUpload,
  mapVolumeBrushChangeToTimestamps,
  MAX_CHART_RENDER_POINTS,
  TRJ_LARGE_UPLOAD_FILE_THRESHOLD,
  TRJ_SPLIT_ANALYTICS_FILE_THRESHOLD,
  TRJ_SPLIT_ANALYTICS_ROW_THRESHOLD,
  trjExpectsSplitAnalytics,
  volumeChartIntervalPx,
  volumeChartScrollLayout,
  volumeChartVisibleIntervals,
  VOLUME_CHART_VISIBLE_INTERVALS,
} from "@/lib/analyticsPerformance.js";

describe("filterAnalyticsRows", () => {
  const rows = [
    { interval_start: "2025-10-04T08:00:00.000Z", movement: "NB", lane: "1", types: ["FHWA2"], count_value: 5 },
    { interval_start: "2025-10-05T08:00:00.000Z", movement: "SB", lane: "2", types: ["BIKE"], count_value: 1 },
  ];

  it("returns empty arrays for invalid input", () => {
    expect(filterAnalyticsRows(null)).toEqual([]);
    expect(filterAnalyticsRows([])).toEqual([]);
  });

  it("filters by movement and date", () => {
    const filtered = filterAnalyticsRows(rows, {
      movement: "NB",
      dateFilter: "2025-10-04",
      isAllWeekdays: () => true,
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].movement).toBe("NB");
  });

  it("filters bikes, weekdays, lane, class, and direction", () => {
    const filtered = filterAnalyticsRows(rows, {
      includeBikes: false,
      lane: "2",
      classType: "BIKE",
      direction: "3",
      selectedDays: [6],
      isAllWeekdays: () => false,
      weekdayFromIso: () => 6,
      rowIsBike: (row) => row.types?.includes("BIKE"),
      movement: "all",
      dateFilter: "all",
    });
    expect(filtered).toHaveLength(0);
  });

  it("uses built-in weekday and bike helpers when custom hooks are omitted", () => {
    const bike = [{ interval_start: "2025-10-04T08:00:00.000Z", types: ["BIKE"] }];
    expect(filterAnalyticsRows(bike)).toEqual(bike);
    expect(filterAnalyticsRows(bike, { includeBikes: false })).toEqual(bike);
    expect(filterAnalyticsRows(rows, { selectedDays: [0] })).toEqual(rows);
  });

  it("filters weekday-restricted rows when weekday helpers are provided", () => {
    const filtered = filterAnalyticsRows(rows, {
      selectedDays: [6],
      isAllWeekdays: () => false,
      weekdayFromIso: (iso) => (String(iso).startsWith("2025-10-04") ? 6 : null),
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].movement).toBe("NB");
  });

  it("filters rows by start/end interval timestamps", () => {
    const filtered = filterAnalyticsRows(rows, {
      startTs: "2025-10-05T08:00:00.000Z",
      endTs: "2025-10-05T08:00:00.000Z",
      isAllWeekdays: () => true,
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].movement).toBe("SB");
  });

  it("filters rows by start/end calendar dates", () => {
    const filtered = filterAnalyticsRows(rows, {
      startDate: "2025-10-05",
      endDate: "2025-10-05",
      isAllWeekdays: () => true,
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].movement).toBe("SB");
    expect(filterAnalyticsRows(rows, {
      startDate: "2025-10-06",
      isAllWeekdays: () => true,
    })).toEqual([]);
  });

  it("drops rows when weekday lookup returns null under a weekday filter", () => {
    expect(filterAnalyticsRows(rows, {
      selectedDays: [0],
      isAllWeekdays: () => false,
    })).toEqual([]);
  });
});

describe("downsampleChartSeries", () => {
  it("returns the original series when under the cap", () => {
    const data = [{ label: "a", count: 1 }, { label: "b", count: 2 }];
    expect(downsampleChartSeries(data, MAX_CHART_RENDER_POINTS)).toBe(data);
  });

  it("merges buckets and sums numeric values", () => {
    const data = Array.from({ length: 1200 }, (_, i) => ({ label: String(i), count: 1 }));
    const out = downsampleChartSeries(data, 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out.reduce((sum, point) => sum + point.count, 0)).toBe(1200);
  });

  it("preserves partial missing-file buckets", () => {
    const data = Array.from({ length: 1200 }, (_, i) => ({
      label: String(i),
      count: 1,
      missingFile: i % 2 === 0,
    }));
    const out = downsampleChartSeries(data, 100);
    expect(out.some((point) => point.missingFile === false)).toBe(true);
  });

  it("sums movement keys when provided", () => {
    const data = Array.from({ length: 1200 }, (_, i) => ({
      label: String(i),
      count: 1,
      NB: 2,
      SB: 3,
    }));
    const out = downsampleChartSeries(data, 100, ["count", "NB", "SB"]);
    expect(out.reduce((sum, point) => sum + point.count, 0)).toBe(1200);
    expect(out.reduce((sum, point) => sum + point.NB, 0)).toBe(2400);
    expect(out.reduce((sum, point) => sum + point.SB, 0)).toBe(3600);
  });
});

describe("collectVolumeChartNumericKeys", () => {
  it("includes count and movement keys but skips overlay keys", () => {
    const keys = collectVolumeChartNumericKeys([
      { count: 1, NB: 2, label: "a", ts: "t", NBFlatline0: 0 },
    ]);
    expect(keys).toContain("count");
    expect(keys).toContain("NB");
    expect(keys).not.toContain("NBFlatline0");
  });
});

describe("clampChartBrushRange", () => {
  it("clamps inverted and out-of-bounds indices", () => {
    expect(clampChartBrushRange(-5, 999, 100)).toEqual({ startIndex: 0, endIndex: 99 });
    expect(clampChartBrushRange(80, 20, 100)).toEqual({ startIndex: 80, endIndex: 80 });
  });
});

describe("mapVolumeBrushChangeToTimestamps", () => {
  const fullData = Array.from({ length: 10 }, (_, i) => ({
    ts: `2025-01-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
    label: String(i),
  }));

  it("maps relative brush indices through the window offset", () => {
    expect(mapVolumeBrushChangeToTimestamps(fullData, 2, { startIndex: 1, endIndex: 4 })).toEqual({
      startTs: "2025-01-04T00:00:00.000Z",
      endTs: "2025-01-07T00:00:00.000Z",
    });
  });

  it("returns empty timestamps at the series extremes", () => {
    expect(mapVolumeBrushChangeToTimestamps(fullData, 0, { startIndex: 0, endIndex: 9 })).toEqual({
      startTs: "",
      endTs: "",
    });
  });

  it("returns empty timestamps for invalid input", () => {
    expect(mapVolumeBrushChangeToTimestamps(null, 0, { startIndex: 0, endIndex: 1 })).toEqual({
      startTs: "",
      endTs: "",
    });
    expect(mapVolumeBrushChangeToTimestamps(fullData, 0, null)).toEqual({
      startTs: "",
      endTs: "",
    });
  });
});

describe("buildHorizontalVolumeChartRenderData", () => {
  const fullData = Array.from({ length: 5000 }, (_, i) => ({
    ts: `2025-01-01T${String(i % 24).padStart(2, "0")}:00:00.000Z`,
    label: String(i),
    count: 1,
    NB: 1,
  }));

  it("downsamples large windows and keeps brush indices in range", () => {
    const plan = buildHorizontalVolumeChartRenderData(fullData, { startIndex: 1000, endIndex: 4000 });
    expect(plan.chartData.length).toBeLessThanOrEqual(MAX_CHART_RENDER_POINTS);
    expect(plan.brushStartIndex).toBe(0);
    expect(plan.brushEndIndex).toBe(plan.chartData.length - 1);
    expect(plan.chartData.reduce((sum, point) => sum + point.count, 0)).toBe(3001);
    expect(plan.chartData.reduce((sum, point) => sum + point.NB, 0)).toBe(3001);
  });

  it("preserves small windows without downsampling", () => {
    const small = fullData.slice(0, 120);
    const plan = buildHorizontalVolumeChartRenderData(small, { startIndex: 0, endIndex: 119 });
    expect(plan.chartData).toHaveLength(120);
    expect(plan.brushEndIndex).toBe(119);
  });

  it("returns an empty plan for invalid input", () => {
    expect(buildHorizontalVolumeChartRenderData([], { startIndex: 0, endIndex: 0 })).toEqual({
      chartData: [],
      brushStartIndex: 0,
      brushEndIndex: 0,
    });
  });
});

describe("capVerticalChartHeight", () => {
  it("caps extremely tall charts", () => {
    expect(capVerticalChartHeight(10000, 24)).toBe(2400);
    expect(capVerticalChartHeight(10, 24)).toBeGreaterThanOrEqual(270);
  });
});

describe("volumeChartIntervalPx", () => {
  it("scales row/column size from interval minutes with a 12-interval viewport floor", () => {
    expect(volumeChartIntervalPx(15, "vertical")).toBe(23);
    expect(volumeChartIntervalPx(60, "vertical")).toBe(24);
    expect(volumeChartIntervalPx(15, "horizontal")).toBeGreaterThanOrEqual(23);
  });
});

describe("volumeChartVisibleIntervals", () => {
  it("returns a fixed 12-interval window regardless of bucket size", () => {
    expect(volumeChartVisibleIntervals(15)).toBe(VOLUME_CHART_VISIBLE_INTERVALS);
    expect(volumeChartVisibleIntervals(60)).toBe(VOLUME_CHART_VISIBLE_INTERVALS);
    expect(volumeChartVisibleIntervals(1440)).toBe(VOLUME_CHART_VISIBLE_INTERVALS);
  });
});

describe("volumeChartScrollLayout", () => {
  it("fills the viewport within the 12-interval window", () => {
    expect(volumeChartScrollLayout(12, 60, "vertical").needsScroll).toBe(false);
    expect(volumeChartScrollLayout(12, 15, "horizontal").needsScroll).toBe(false);
  });

  it("extends content vertically after 12 intervals", () => {
    const layout = volumeChartScrollLayout(13, 60, "vertical");
    expect(layout.needsScroll).toBe(true);
    expect(layout.viewportSpan).toBe(12 * layout.slotPx + 16);
    expect(layout.scrollContentHeight).toBeGreaterThan(layout.viewportSpan);
    expect(layout.scrollContentWidth).toBeNull();
  });

  it("extends content horizontally after 12 intervals", () => {
    const layout = volumeChartScrollLayout(13, 15, "horizontal");
    expect(layout.needsScroll).toBe(true);
    expect(layout.viewportSpan).toBe(12 * layout.slotPx + 16);
    expect(layout.scrollContentWidth).toBeGreaterThan(layout.viewportSpan);
    expect(layout.scrollContentHeight).toBeNull();
  });

  it("derives slot size from a measured viewport", () => {
    const layout = volumeChartScrollLayout(24, 15, "vertical", { viewportSpanPx: 600 });
    expect(layout.viewportSpan).toBe(600);
    expect(layout.slotPx).toBeCloseTo((600 - 16) / 12, 5);
    expect(layout.needsScroll).toBe(true);
    expect(layout.scrollContentHeight).toBeGreaterThan(600);
  });
});

describe("isTrjLargeUpload", () => {
  it("treats uploads below the threshold as normal", () => {
    expect(isTrjLargeUpload(TRJ_LARGE_UPLOAD_FILE_THRESHOLD - 1)).toBe(false);
    expect(isTrjLargeUpload(10)).toBe(false);
  });

  it("treats uploads at or above the threshold as large", () => {
    expect(isTrjLargeUpload(TRJ_LARGE_UPLOAD_FILE_THRESHOLD)).toBe(true);
    expect(isTrjLargeUpload(TRJ_LARGE_UPLOAD_FILE_THRESHOLD + 500)).toBe(true);
  });
});

describe("trjExpectsSplitAnalytics", () => {
  it("splits when file count exceeds backend inline limit", () => {
    expect(trjExpectsSplitAnalytics(TRJ_SPLIT_ANALYTICS_FILE_THRESHOLD)).toBe(false);
    expect(trjExpectsSplitAnalytics(TRJ_SPLIT_ANALYTICS_FILE_THRESHOLD + 1)).toBe(true);
  });

  it("splits when trajectory rows exceed backend inline limit", () => {
    expect(trjExpectsSplitAnalytics(10, TRJ_SPLIT_ANALYTICS_ROW_THRESHOLD)).toBe(false);
    expect(trjExpectsSplitAnalytics(10, TRJ_SPLIT_ANALYTICS_ROW_THRESHOLD + 1)).toBe(true);
  });
});
