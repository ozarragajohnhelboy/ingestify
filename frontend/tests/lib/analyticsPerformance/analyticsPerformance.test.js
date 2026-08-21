import { describe, expect, it } from "vitest";
import {
  capVerticalChartHeight,
  downsampleChartSeries,
  filterAnalyticsRows,
  isTrjLargeUpload,
  MAX_CHART_RENDER_POINTS,
  TRJ_LARGE_UPLOAD_FILE_THRESHOLD,
  TRJ_SPLIT_ANALYTICS_FILE_THRESHOLD,
  TRJ_SPLIT_ANALYTICS_ROW_THRESHOLD,
  trjExpectsSplitAnalytics,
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
});

describe("capVerticalChartHeight", () => {
  it("caps extremely tall charts", () => {
    expect(capVerticalChartHeight(10000, 24)).toBe(2400);
    expect(capVerticalChartHeight(10, 24)).toBeGreaterThanOrEqual(270);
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
