import { describe, expect, it } from "vitest";
import {
  availableDatesFromBtIntervals,
  availableDatesFromRows,
  availableWeekdaysFromDateKeys,
  coalesceAvailableWeekdays,
  enabledWeekdaysFromAvailable,
  ANALYTICS_DATE_PAGE_SIZE,
  ANALYTICS_DATE_SEARCH_THRESHOLD,
  ANALYTICS_FILTERS_BUTTON_LABEL,
  btIntervalDateKey,
  buildAnalyticsDateOptions,
  clampBtDateScopedRange,
  computeSpeedPercentilesFromRows,
  DEFAULT_SPEED_PERCENTILE_RANK,
  filterAnalyticsDateOptions,
  filterBtIntervalsByAnalyticsFilters,
  filterBtIntervalsByDate,
  filterRowsByAnalyticsFilters,
  filterRowsByDateFilter,
  formatAnalyticsAllDatesLabel,
  visibleCountForSelectedAnalyticsDate,
  formatAnalyticsDateLabel,
  formatPercentileCardLabel,
  formatSpeedStat,
  hasTrjSpeedValue,
  hasNoWeekdaysSelected,
  intervalDateKey,
  isAllWeekdays,
  isAnalyticsDateFilterScoped,
  pruneSelectedWeekdays,
  resolvedAvailableWeekdays,
  selectedDaysForAnalyticsDateFilter,
  shouldResetWeekdaysWhenDateFilterOpens,
  SPEED_PERCENTILE_PRESETS,
  speedPercentileSelectValue,
  summarizeAnalyticsDates,
  toggleAnalyticsWeekday,
  weekdayForAnalyticsDateFilter,
  weekdayFromBtLabel,
  weekdayFromDateKey,
  weekdayFromIso,
  weekdaysSelectionEqual,
} from "../../../src/lib/analyticsDateFilter.js";

describe("analyticsDateFilter", () => {
  it("parses BT interval labels into ISO date keys", () => {
    expect(btIntervalDateKey("03/15/2024 07:00")).toBe("2024-03-15");
    expect(btIntervalDateKey("invalid")).toBeNull();
  });

  it("collects sorted unique dates from BT intervals and TRJ rows", () => {
    expect(
      availableDatesFromBtIntervals([
        "03/15/2024 07:00",
        "03/16/2024 07:00",
        "03/15/2024 08:00",
      ]),
    ).toEqual(["2024-03-15", "2024-03-16"]);

    expect(
      availableDatesFromRows([
        { interval_start: "2024-03-16T08:00:00" },
        { interval_start: "2024-03-15T07:00:00" },
      ]),
    ).toEqual(["2024-03-15", "2024-03-16"]);
  });

  it("filters TRJ rows and BT interval entries by date", () => {
    const rows = [
      { interval_start: "2024-03-15T07:00:00", count_value: 1 },
      { interval_start: "2024-03-16T07:00:00", count_value: 2 },
    ];
    expect(filterRowsByDateFilter(rows, "2024-03-15")).toHaveLength(1);

    const intervals = ["03/15/2024 07:00", "03/16/2024 07:00"];
    expect(filterBtIntervalsByDate(intervals, "2024-03-16")).toEqual([
      { label: "03/16/2024 07:00", index: 1 },
    ]);
  });

  it("filters by day of week (Monday–Sunday multi-select)", () => {
    // 2024-03-15 = Friday (5), 2024-03-16 = Saturday (6)
    expect(weekdayFromDateKey("2024-03-15")).toBe(5);
    expect(isAllWeekdays([0, 1, 2, 3, 4, 5, 6])).toBe(true);

    const intervals = ["03/15/2024 07:00", "03/16/2024 07:00"];
    expect(filterBtIntervalsByAnalyticsFilters(intervals, "all", [5])).toEqual([
      { label: "03/15/2024 07:00", index: 0 },
    ]);

    const rows = [
      { interval_start: "2024-03-15T07:00:00" },
      { interval_start: "2024-03-16T07:00:00" },
    ];
    expect(filterRowsByAnalyticsFilters(rows, "all", [6])).toHaveLength(1);
    expect(filterRowsByAnalyticsFilters(rows, "all", [])).toEqual([]);
    expect(hasNoWeekdaysSelected([])).toBe(true);
    expect(hasNoWeekdaysSelected([0, 1, 2, 3, 4, 5, 6])).toBe(false);
  });

  it("clamps BT ranges to a date-scoped interval list", () => {
    const entries = [
      { label: "03/15/2024 07:00", index: 4 },
      { label: "03/15/2024 08:00", index: 8 },
    ];
    expect(clampBtDateScopedRange(null, null, entries)).toEqual({ start: 4, end: 8 });
    expect(clampBtDateScopedRange(5, 7, entries)).toEqual({ start: 5, end: 7 });
    expect(clampBtDateScopedRange(9, 9, entries)).toEqual({ start: 4, end: 8 });
    expect(clampBtDateScopedRange(0, 1, [])).toEqual({ start: 0, end: -1 });
  });

  it("computes weighted speed percentiles", () => {
    const rows = [
      { speed_value: 10, count_value: 1 },
      { speed_value: 20, count_value: 1 },
      { speed_value: 30, count_value: 8 },
    ];
    const stats = computeSpeedPercentilesFromRows(rows);
    expect(stats.sampleSize).toBe(10);
    expect(stats.avg).toBe(27);
    expect(stats.p50).toBe(30);
    expect(stats.p15).toBe(20);
    expect(stats.p85).toBe(30);
    expect(stats.p95).toBe(30);
    expect(stats.valueAt(85)).toBe(30);
    expect(stats.valueAt(0)).toBe(10);
    expect(stats.valueAt(1)).toBe(10);
    expect(stats.valueAt(100)).toBe(30);
    expect(stats.valueAt(-1)).toBeNull();
    expect(stats.valueAt(101)).toBeNull();
    expect(computeSpeedPercentilesFromRows([]).sampleSize).toBe(0);
    expect(computeSpeedPercentilesFromRows([]).valueAt(50)).toBeNull();
    expect(formatSpeedStat(27.125)).toBe("27.13");
    expect(formatSpeedStat(null)).toBe("—");
    expect(formatSpeedStat(-0)).toBe("0");
    expect(formatSpeedStat(0)).toBe("0");
    expect(formatSpeedStat(-3)).toBe("-3");
    expect(formatSpeedStat(-1)).toBe("-1");
  });

  it("treats only null/empty speed as missing (0 and negatives are valid)", () => {
    expect(hasTrjSpeedValue(null)).toBe(false);
    expect(hasTrjSpeedValue(undefined)).toBe(false);
    expect(hasTrjSpeedValue("")).toBe(false);
    expect(hasTrjSpeedValue(0)).toBe(true);
    expect(hasTrjSpeedValue(-1)).toBe(true);
    expect(hasTrjSpeedValue(-0)).toBe(true);
    expect(hasTrjSpeedValue(42)).toBe(true);
    expect(hasTrjSpeedValue("0")).toBe(true);

    const stats = computeSpeedPercentilesFromRows([
      { speed_value: 0, count_value: 5 },
      { speed_value: -1, count_value: 5 },
    ]);
    expect(stats.sampleSize).toBe(10);
    expect(stats.avg).toBe(-0.5);
    expect(stats.p50).toBe(-1);
  });

  it("exposes preset percentile dropdown helpers", () => {
    expect(SPEED_PERCENTILE_PRESETS).toEqual([15, 50, 85, 95]);
    expect(DEFAULT_SPEED_PERCENTILE_RANK).toBe(85);
    expect(speedPercentileSelectValue(85)).toBe("85");
    expect(speedPercentileSelectValue("15")).toBe("15");
    expect(speedPercentileSelectValue(50)).toBe("50");
    expect(speedPercentileSelectValue(95)).toBe("95");
    expect(speedPercentileSelectValue(85, true)).toBe("custom");
    expect(speedPercentileSelectValue(42)).toBe("custom");
    expect(speedPercentileSelectValue("")).toBe("custom");
    expect(formatPercentileCardLabel("85")).toBe("85th Percentile");
    expect(formatPercentileCardLabel("")).toBe("Percentile");
    expect(formatPercentileCardLabel(null)).toBe("Percentile");
  });

  it("derives available weekdays from date keys", () => {
    // 2024-03-15 = Friday, 2024-03-16 = Saturday
    const days = availableWeekdaysFromDateKeys(["2024-03-15", "2024-03-16", "2024-03-15"]);
    expect(days.has(5)).toBe(true);
    expect(days.has(6)).toBe(true);
    expect(days.has(0)).toBe(false);
  });

  it("formats analytics date labels", () => {
    expect(formatAnalyticsDateLabel("2024-03-15")).toMatch(/Mar/);
    expect(formatAnalyticsDateLabel("all")).toBe("All dates");
    expect(intervalDateKey("2024-03-15T07:00:00")).toBe("2024-03-15");
    expect(intervalDateKey("")).toBeNull();
    expect(filterRowsByDateFilter([{ interval_start: "2024-03-15T07:00:00" }], "all")).toHaveLength(1);
  });

  it("maps weekdays from ISO and BT labels and toggles day chips", () => {
    expect(weekdayFromIso("2024-03-15T07:00:00")).toBe(5);
    expect(weekdayFromBtLabel("03/16/2024 07:00")).toBe(6);
    expect(weekdayFromDateKey("nope")).toBeNull();
    expect(isAllWeekdays([1, 2, 3])).toBe(false);
    expect(toggleAnalyticsWeekday([1, 2, 3], 4).sort()).toEqual([1, 2, 3, 4]);
    expect(toggleAnalyticsWeekday([1, 2, 3], 2)).toEqual([1, 3]);
    expect(toggleAnalyticsWeekday([5], 5)).toEqual([]);
    expect(toggleAnalyticsWeekday([], 1)).toEqual([1]);
    expect(toggleAnalyticsWeekday(null, 1)).not.toContain(1);
    expect(filterRowsByAnalyticsFilters([{ interval_start: "nope" }], "all", [5])).toHaveLength(0);
    expect(filterRowsByAnalyticsFilters([{ interval_start: "2024-03-15T07:00:00" }], "2024-03-16", [5])).toHaveLength(0);
    expect(filterBtIntervalsByAnalyticsFilters(["bad-label"], "all", [5])).toEqual([]);
  });

  it("skips invalid speed samples and empty row collections", () => {
    expect(availableDatesFromBtIntervals(null)).toEqual([]);
    expect(availableDatesFromRows(null)).toEqual([]);
    expect(availableDatesFromRows([{ interval_start: "not-a-date" }])).toEqual([]);
    expect(filterRowsByDateFilter(null, "all")).toEqual([]);
    expect(filterBtIntervalsByDate(null, "all")).toEqual([]);
    expect(btIntervalDateKey("03/15/2024")).toBeNull();
    expect(btIntervalDateKey("03-15-2024 07:00")).toBeNull();
    expect(weekdayFromIso(null)).toBeNull();
    expect(weekdayFromBtLabel("bad")).toBeNull();
    expect(availableWeekdaysFromDateKeys(null).size).toBe(0);
    expect(formatAnalyticsDateLabel("")).toBe("All dates");
    expect(formatSpeedStat(Number.NaN)).toBe("—");
    expect(formatSpeedStat(10)).toBe("10");

    const stats = computeSpeedPercentilesFromRows([
      { speed_value: "fast", count_value: 4 },
      { speed_value: 20, count_value: 0 },
      { speed_value: 40, count_value: 2 },
    ]);
    expect(stats.sampleSize).toBe(2);
    expect(stats.valueAt("50")).toBe(40);
    expect(stats.valueAt(Number.NaN)).toBeNull();
    expect(filterRowsByAnalyticsFilters(null, "all")).toEqual([]);
    expect(filterBtIntervalsByAnalyticsFilters(null, "all")).toEqual([]);
  });

  it("does not clear day-of-week selection when no dates are known yet", () => {
    const allDays = [0, 1, 2, 3, 4, 5, 6];
    expect(pruneSelectedWeekdays(allDays, new Set())).toBe(allDays);
    expect(pruneSelectedWeekdays(allDays, [])).toBe(allDays);
    expect(pruneSelectedWeekdays(allDays, null)).toBe(allDays);
    expect(pruneSelectedWeekdays(allDays, new Set([1]))).toEqual([1]);
    expect(pruneSelectedWeekdays([], new Set([1]))).toEqual([]);
    expect(pruneSelectedWeekdays(null, new Set([1]))).toEqual([1]);
    expect(availableDatesFromRows([
      { interval_start: "2025-11-17T06:00:00.000Z" },
      { interval_start: "2025-11-17T07:00:00.000Z" },
    ])).toEqual(["2025-11-17"]);
  });

  it("treats empty weekday availability as unknown instead of disabling all days", () => {
    expect(coalesceAvailableWeekdays(new Set())).toBeNull();
    expect(coalesceAvailableWeekdays([])).toBeNull();
    expect(coalesceAvailableWeekdays(null)).toBeNull();
    expect(coalesceAvailableWeekdays(new Set([5]))).toEqual(new Set([5]));
    expect(resolvedAvailableWeekdays([])).toBeNull();
    expect(resolvedAvailableWeekdays(["2024-03-15"])).toEqual(new Set([5]));
    expect(enabledWeekdaysFromAvailable(new Set([5, 6]))).toEqual([5, 6]);
    expect(enabledWeekdaysFromAvailable(null)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("falls back to available weekdays instead of clearing a stale selection", () => {
    expect(pruneSelectedWeekdays([1, 2, 3], new Set([5, 6]))).toEqual([5, 6]);
    expect(weekdaysSelectionEqual([1, 2, 3], [3, 2, 1])).toBe(true);
    expect(weekdaysSelectionEqual([1, 2, 3], [1, 2])).toBe(false);
  });

  it("maps TRJ speed percentile presets and custom ranks", () => {
    expect(SPEED_PERCENTILE_PRESETS).toEqual([15, 50, 85, 95]);
    expect(DEFAULT_SPEED_PERCENTILE_RANK).toBe(85);
    expect(speedPercentileSelectValue(85)).toBe("85");
    expect(speedPercentileSelectValue(42, true)).toBe("custom");
    expect(speedPercentileSelectValue(42)).toBe("custom");
    expect(formatPercentileCardLabel(85)).toBe("85th Percentile");
    expect(formatPercentileCardLabel("")).toBe("Percentile");
  });

  it("builds and filters scalable date options for large date lists", () => {
    const dates = Array.from({ length: 15 }, (_, i) => `2025-10-${String(i + 1).padStart(2, "0")}`);
    const options = buildAnalyticsDateOptions(dates);
    expect(options).toHaveLength(15);
    expect(options[0]).toEqual({
      dayKey: "2025-10-01",
      label: formatAnalyticsDateLabel("2025-10-01"),
    });
    expect(ANALYTICS_DATE_SEARCH_THRESHOLD).toBe(10);

    const capped = filterAnalyticsDateOptions(options, "", { visibleCount: 5 });
    expect(capped.items).toHaveLength(5);
    expect(capped.total).toBe(15);
    expect(capped.truncated).toBe(true);
    expect(capped.hasMore).toBe(true);
    expect(capped.loadedCount).toBe(5);

    const nextPage = filterAnalyticsDateOptions(options, "", { visibleCount: 10 });
    expect(nextPage.items).toHaveLength(10);
    expect(nextPage.hasMore).toBe(true);

    const allLoaded = filterAnalyticsDateOptions(options, "", { visibleCount: 50 });
    expect(allLoaded.items).toHaveLength(15);
    expect(allLoaded.hasMore).toBe(false);
    expect(ANALYTICS_DATE_PAGE_SIZE).toBe(50);

    const searched = filterAnalyticsDateOptions(options, "oct 12");
    expect(searched.items).toHaveLength(1);
    expect(searched.total).toBe(1);
    expect(searched.truncated).toBe(false);

    expect(filterAnalyticsDateOptions(options, "2025-10-01").items).toHaveLength(1);
    expect(filterAnalyticsDateOptions(options, "2025-10-1").items.map((opt) => opt.dayKey)).toEqual([
      "2025-10-10",
      "2025-10-11",
      "2025-10-12",
      "2025-10-13",
      "2025-10-14",
      "2025-10-15",
    ]);

    expect(visibleCountForSelectedAnalyticsDate(options, "all")).toBe(ANALYTICS_DATE_PAGE_SIZE);
    expect(visibleCountForSelectedAnalyticsDate(options, "2025-10-03")).toBe(ANALYTICS_DATE_PAGE_SIZE);
    expect(visibleCountForSelectedAnalyticsDate(options, "missing")).toBe(ANALYTICS_DATE_PAGE_SIZE);
    const many = buildAnalyticsDateOptions(
      Array.from({ length: 80 }, (_, i) => `2025-01-${String(i + 1).padStart(2, "0")}`),
    );
    expect(visibleCountForSelectedAnalyticsDate(many, many[69].dayKey)).toBe(70 + ANALYTICS_DATE_PAGE_SIZE);
    expect(visibleCountForSelectedAnalyticsDate(null, "2025-10-01", { pageSize: 10 })).toBe(10);
    expect(visibleCountForSelectedAnalyticsDate(options, "", { pageSize: 0 })).toBe(ANALYTICS_DATE_PAGE_SIZE);
    expect(visibleCountForSelectedAnalyticsDate(options, "2025-10-03", { pageSize: Number.NaN })).toBe(ANALYTICS_DATE_PAGE_SIZE);
  });

  it("summarizes date spans and all-dates labels", () => {
    expect(summarizeAnalyticsDates([])).toEqual({
      total: 0,
      first: null,
      last: null,
      rangeLabel: null,
    });
    const summary = summarizeAnalyticsDates(["2025-10-01", "2025-10-15"]);
    expect(summary.total).toBe(2);
    expect(summary.first).toBe("2025-10-01");
    expect(summary.last).toBe("2025-10-15");
    expect(summary.rangeLabel).toContain("Oct 1");
    expect(summary.rangeLabel).toContain("Oct 15");
    expect(formatAnalyticsAllDatesLabel(1)).toBe("All dates");
    expect(formatAnalyticsAllDatesLabel(12)).toBe("All dates (12)");
    expect(ANALYTICS_FILTERS_BUTTON_LABEL).toBe("Date Filters");
    expect(summarizeAnalyticsDates(["2025-10-01"]).rangeLabel).toBe(
      formatAnalyticsDateLabel("2025-10-01"),
    );
  });

  it("locks weekday selection when a single date is scoped", () => {
    expect(isAnalyticsDateFilterScoped("all")).toBe(false);
    expect(isAnalyticsDateFilterScoped("2024-03-15")).toBe(true);
    expect(weekdayForAnalyticsDateFilter("2024-03-15")).toBe(5);
    expect(selectedDaysForAnalyticsDateFilter("all", [1, 2])).toEqual([1, 2]);
    expect(selectedDaysForAnalyticsDateFilter("2024-03-15", [1, 2])).toEqual([5]);
  });

  it("detects when weekday filters should reset after returning to all dates", () => {
    expect(shouldResetWeekdaysWhenDateFilterOpens("all", "all")).toBe(false);
    expect(shouldResetWeekdaysWhenDateFilterOpens("all", "2024-03-15")).toBe(false);
    expect(shouldResetWeekdaysWhenDateFilterOpens("2024-03-15", "2024-03-16")).toBe(false);
    expect(shouldResetWeekdaysWhenDateFilterOpens("2024-03-15", "all")).toBe(true);
  });
});
