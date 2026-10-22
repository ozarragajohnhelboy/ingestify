import { describe, expect, it } from "vitest";
import {
  aggregateBtIntervalSeries,
  aggregateBtVisualFile,
  allowedIntervalPresets,
  bucketBtIntervalMs,
  clampCustomIntervalMinutes,
  isCustomIntervalBelowNativeMinimum,
  formatBtIntervalLabel,
  intervalFilterActive,
  intervalFilterBadge,
  intervalMinutesToPreset,
  isCustomIntervalValue,
  nearestAllowedIntervalMinutes,
  parseBtIntervalMs,
  parseIntervalMinutes,
  sanitizeCustomIntervalInput,
} from "../../../src/lib/analyticsIntervalFilter.js";
import { analyticsFilterActiveCount } from "../../../src/components/analytics/AnalyticsFiltersButton.jsx";
import { ALL_WEEKDAYS } from "../../../src/lib/analyticsDateFilter.js";

describe("analyticsIntervalFilter", () => {
  it("parses preset and custom interval values", () => {
    expect(parseIntervalMinutes("15m")).toBe(15);
    expect(parseIntervalMinutes("1h")).toBe(60);
    expect(parseIntervalMinutes("24h")).toBe(1440);
    expect(parseIntervalMinutes("custom:45")).toBe(45);
    expect(parseIntervalMinutes("custom:2880")).toBe(1440);
    expect(parseIntervalMinutes("custom:0")).toBe(15);
    expect(parseIntervalMinutes("30m")).toBe(30);
    expect(parseIntervalMinutes("", 15)).toBe(15);
    expect(parseIntervalMinutes(null, 60)).toBe(60);
    expect(parseIntervalMinutes("nope", 15)).toBe(15);
  });

  it("round-trips minutes to preset keys", () => {
    expect(intervalMinutesToPreset(15)).toBe("15m");
    expect(intervalMinutesToPreset(60)).toBe("1h");
    expect(intervalMinutesToPreset(1440)).toBe("24h");
    expect(intervalMinutesToPreset(90)).toBe("custom:90");
    expect(intervalMinutesToPreset(0)).toBe("15m");
  });

  it("snaps disallowed presets up to the native floor", () => {
    expect(nearestAllowedIntervalMinutes("15m", 15)).toBe("15m");
    expect(nearestAllowedIntervalMinutes("15m", 60)).toBe("1h");
    expect(nearestAllowedIntervalMinutes("custom:10", 15)).toBe("15m");
    expect(nearestAllowedIntervalMinutes("custom:5", 1)).toBe("custom:5");
    expect(nearestAllowedIntervalMinutes("1h", 15)).toBe("1h");
    expect(nearestAllowedIntervalMinutes("30m", 15)).toBe("custom:30");
    expect(nearestAllowedIntervalMinutes("24h", 60)).toBe("24h");
    expect(nearestAllowedIntervalMinutes("", 15)).toBe("15m");
    expect(nearestAllowedIntervalMinutes("custom:2000", 15)).toBe("24h");
    expect(nearestAllowedIntervalMinutes("15m", 99999)).toBe("24h");
  });

  it("lists allowed presets and custom values", () => {
    expect(allowedIntervalPresets(15).map((opt) => opt.value)).toEqual(["15m", "1h", "24h"]);
    expect(allowedIntervalPresets(60).map((opt) => opt.value)).toEqual(["1h", "24h"]);
    expect(isCustomIntervalValue("custom:45")).toBe(true);
    expect(isCustomIntervalValue("1h")).toBe(false);
  });

  it("treats the native interval as inactive", () => {
    expect(intervalFilterActive("15m", 15)).toBe(false);
    expect(intervalFilterActive("1h", 15)).toBe(true);
    expect(intervalFilterActive("1h", 60)).toBe(false);
    expect(intervalFilterActive("custom:15", 15)).toBe(false);
    expect(intervalFilterActive("", 15)).toBe(false);
    expect(intervalFilterBadge("24h")).toBe("Daily");
    expect(intervalFilterBadge("custom:2880")).toBe("Daily");
    expect(intervalFilterBadge("custom:120")).toBe("2h");
    expect(intervalFilterBadge("custom:90")).toBe("90m");
  });

  it("allows emptying the custom interval field and caps typed minutes at one day", () => {
    expect(sanitizeCustomIntervalInput("")).toBe("");
    expect(sanitizeCustomIntervalInput("   ")).toBe("");
    expect(sanitizeCustomIntervalInput("12")).toBe(12);
    expect(sanitizeCustomIntervalInput("1440")).toBe(1440);
    expect(sanitizeCustomIntervalInput("1441")).toBe(1440);
    expect(sanitizeCustomIntervalInput("24", { max: 24 })).toBe(24);
    expect(sanitizeCustomIntervalInput("25", { max: 24 })).toBe(24);
    expect(sanitizeCustomIntervalInput("12a")).toBeNull();
    expect(sanitizeCustomIntervalInput("-5")).toBeNull();
    expect(clampCustomIntervalMinutes(90, 15)).toBe(90);
    expect(clampCustomIntervalMinutes(10, 15)).toBe(15);
    expect(clampCustomIntervalMinutes(5, 1)).toBe(5);
    expect(clampCustomIntervalMinutes(0, 1)).toBe(1);
    expect(clampCustomIntervalMinutes(2000, 15)).toBe(1440);
    expect(clampCustomIntervalMinutes("", 15)).toBe(15);
  });

  it("marks a typed interval below the data interval as too short", () => {
    expect(isCustomIntervalBelowNativeMinimum(10, "min", 15)).toBe(true);
    expect(isCustomIntervalBelowNativeMinimum(15, "min", 15)).toBe(false);
    expect(isCustomIntervalBelowNativeMinimum(30, "min", 15)).toBe(false);
    expect(isCustomIntervalBelowNativeMinimum(1, "hr", 15)).toBe(false);
    expect(isCustomIntervalBelowNativeMinimum(0, "hr", 60)).toBe(true);
    expect(isCustomIntervalBelowNativeMinimum(5, "min", 1)).toBe(false);
    expect(isCustomIntervalBelowNativeMinimum("", "min", 15)).toBe(false);
  });

  it("parses and buckets BT interval labels", () => {
    const ms = parseBtIntervalMs("4/28/2026 7:00");
    expect(formatBtIntervalLabel(ms)).toBe("4/28/2026 7:00");
    expect(bucketBtIntervalMs(parseBtIntervalMs("4/28/2026 7:15"), 60)).toBe(
      parseBtIntervalMs("4/28/2026 7:00"),
    );
    expect(Number.isNaN(parseBtIntervalMs("not-a-time"))).toBe(true);
    expect(formatBtIntervalLabel(NaN)).toBe("");
    expect(bucketBtIntervalMs(NaN, 15)).toBeNaN();
    const noon = parseBtIntervalMs("4/28/2026 12:15");
    expect(bucketBtIntervalMs(noon, 1440)).toBe(parseBtIntervalMs("4/28/2026 0:00"));
  });

  it("aggregates BT series into coarser buckets", () => {
    const intervals = [
      "4/28/2026 7:00",
      "4/28/2026 7:15",
      "4/28/2026 7:30",
      "4/28/2026 7:45",
    ];
    const values = [1, 2, 3, 4];
    const aggregated = aggregateBtIntervalSeries(intervals, [values], 60, 15);
    expect(aggregated.intervals).toEqual(["4/28/2026 7:00"]);
    expect(aggregated.valueArrays[0]).toEqual([10]);
    expect(aggregateBtIntervalSeries([], [[1]], 60, 15).intervals).toEqual([]);
    expect(aggregateBtIntervalSeries(["bad"], [[1]], 60, 15).intervals).toEqual([]);
  });

  it("covers interval helper fallbacks and incomplete BT files", () => {
    expect(parseIntervalMinutes("custom:", 30)).toBe(30);
    expect(parseIntervalMinutes("raw")).toBe(0);
    expect(clampCustomIntervalMinutes(Number.NaN, 0)).toBe(1);
    expect(nearestAllowedIntervalMinutes("1h", 0)).toBe("1h");
    expect(nearestAllowedIntervalMinutes("custom:0", 15)).toBe("15m");
    expect(nearestAllowedIntervalMinutes("custom:45", 60)).toBe("1h");
    expect(allowedIntervalPresets(0).map((opt) => opt.value)).toEqual(["15m", "1h", "24h"]);
    expect(isCustomIntervalValue(null)).toBe(false);
    expect(intervalFilterActive("1h", 0)).toBe(true);
    expect(intervalFilterBadge("1h")).toBe("1h");
    expect(intervalFilterBadge("15m")).toBe("15m");
    expect(aggregateBtIntervalSeries(["4/28/2026 7:00"], null, 60, 15).valueArrays).toEqual([]);
    expect(aggregateBtIntervalSeries(["4/28/2026 7:00", "bad"], [[2, 3], [4]], 60, 15).valueArrays[0]).toEqual([2]);

    const incomplete = aggregateBtVisualFile({ intervals: ["4/28/2026 7:00", "4/28/2026 7:15"], series: { NT: {} } }, 60);
    expect(incomplete.series.NT.values).toEqual([0]);
    expect(aggregateBtVisualFile({ series: { NT: { values: [1] } } }, null).interval_minutes).toBe(15);
    expect(aggregateBtVisualFile({ interval_minutes: 15, intervals: [], series: {} }, 60).interval_minutes).toBe(60);
  });

  it("leaves native-resolution BT files unchanged", () => {
    const file = {
      interval_minutes: 15,
      intervals: ["4/28/2026 7:00", "4/28/2026 7:15"],
      series: { NT: { values: [5, 6] } },
    };
    const same = aggregateBtVisualFile(file, 15);
    expect(same.intervals).toEqual(file.intervals);
    expect(same.series.NT.values).toEqual([5, 6]);
    expect(aggregateBtVisualFile(null, 60)).toBeNull();
  });

  it("rolls BT visual files up to hourly buckets", () => {
    const file = {
      interval_minutes: 15,
      intervals: ["4/28/2026 7:00", "4/28/2026 7:15"],
      series: { NT: { values: [5, 6] } },
    };
    const hourly = aggregateBtVisualFile(file, 60);
    expect(hourly.intervals).toEqual(["4/28/2026 7:00"]);
    expect(hourly.series.NT.values).toEqual([11]);
    expect(hourly.interval_minutes).toBe(60);
    expect(aggregateBtVisualFile({ interval_minutes: 15, intervals: [], series: { NT: { values: [] } } }, 60).intervals).toEqual([]);
  });
});

describe("analyticsFilterActiveCount with interval", () => {
  it("counts a non-native interval as an active filter", () => {
    expect(analyticsFilterActiveCount("all", ALL_WEEKDAYS, null)).toBe(0);
    expect(analyticsFilterActiveCount("all", ALL_WEEKDAYS, null, "15m", 15)).toBe(0);
    expect(analyticsFilterActiveCount("all", ALL_WEEKDAYS, null, "1h", 15)).toBe(1);
    expect(analyticsFilterActiveCount("2024-03-15", ALL_WEEKDAYS, null, "24h", 15)).toBe(2);
    expect(analyticsFilterActiveCount("all", ALL_WEEKDAYS, null, "15m", 15, true)).toBe(1);
  });

  it("counts weekday filters against dates that actually exist", () => {
    const dates = ["2024-03-15", "2024-03-16"];
    expect(analyticsFilterActiveCount("all", ALL_WEEKDAYS, dates, "15m", 15)).toBe(0);
    expect(analyticsFilterActiveCount("all", [5], dates, "15m", 15)).toBe(1);
    expect(analyticsFilterActiveCount("all", [], dates, "15m", 15)).toBe(1);
  });
});
