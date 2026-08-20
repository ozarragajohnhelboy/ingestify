import { describe, expect, it } from "vitest";
import { buildMissingFileSpans, isMissingFileGapPoint } from "@/lib/analyticsGapSpans.js";
import { computeMcDailyStatistics } from "@/components/mcAnalytics/utils.js";

describe("isMissingFileGapPoint", () => {
  it("returns false when the point is not flagged missing", () => {
    expect(isMissingFileGapPoint({ missingFile: false, total: 0 })).toBe(false);
    expect(isMissingFileGapPoint(null)).toBe(false);
  });

  it("returns false when missing is flagged but volume data exists", () => {
    expect(isMissingFileGapPoint({ missingFile: true, total: 42 })).toBe(false);
    expect(isMissingFileGapPoint({ missingFile: true, count: 18 })).toBe(false);
  });

  it("returns true for missing slots with zero or null volume", () => {
    expect(isMissingFileGapPoint({ missingFile: true, total: 0 })).toBe(true);
    expect(isMissingFileGapPoint({ missingFile: true, count: null })).toBe(true);
    expect(isMissingFileGapPoint({ missingFile: true })).toBe(true);
    expect(isMissingFileGapPoint({ missingFile: true, count: 0 })).toBe(true);
  });

  it("honors a custom missing flag key", () => {
    expect(isMissingFileGapPoint({ gap: true, count: 0 }, "gap")).toBe(true);
    expect(isMissingFileGapPoint({ gap: true, count: 5 }, "gap")).toBe(false);
  });
});

describe("buildMissingFileSpans", () => {
  it("returns an empty list for empty or non-array input", () => {
    expect(buildMissingFileSpans([])).toEqual([]);
    expect(buildMissingFileSpans(null)).toEqual([]);
  });

  it("skips intervals flagged missing when they still have volume data", () => {
    const data = [
      { label: "4:45 AM", total: 0, missingFile: false },
      { label: "5:00 AM", total: 42, missingFile: true },
      { label: "5:15 AM", total: 0, missingFile: true },
      { label: "5:30 AM", total: 0, missingFile: false },
    ];
    expect(buildMissingFileSpans(data)).toEqual([
      { x1: "5:15 AM", x2: "5:15 AM" },
    ]);
  });

  it("does not extend gray bands into the interval before a gap", () => {
    const data = [
      { label: "4:30 AM", total: 18, missingFile: false },
      { label: "4:45 AM", total: 0, missingFile: true },
      { label: "5:00 AM", total: 0, missingFile: true },
      { label: "5:15 AM", total: 12, missingFile: false },
    ];
    expect(buildMissingFileSpans(data)).toEqual([
      { x1: "4:45 AM", x2: "5:00 AM" },
    ]);
  });

  it("merges consecutive missing slots into one span", () => {
    const data = [
      { label: "8:00 PM", total: 0, missingFile: true },
      { label: "8:15 PM", total: 0, missingFile: true },
      { label: "8:30 PM", total: 0, missingFile: true },
      { label: "8:45 PM", total: 9, missingFile: false },
    ];
    expect(buildMissingFileSpans(data)).toEqual([
      { x1: "8:00 PM", x2: "8:30 PM" },
    ]);
  });

  it("supports alternate label and missing keys", () => {
    const data = [
      { hour: "7 PM", count: null, missingFile: true },
      { hour: "8 PM", count: 4, missingFile: false },
    ];
    expect(buildMissingFileSpans(data, "hour")).toEqual([
      { x1: "7 PM", x2: "7 PM" },
    ]);
  });

  it("covers a trailing missing run through the final interval", () => {
    const data = [
      { label: "9 PM", total: 12, missingFile: false },
      { label: "10 PM", total: 0, missingFile: true },
      { label: "11 PM", total: 0, missingFile: true },
    ];
    expect(buildMissingFileSpans(data)).toEqual([
      { x1: "10 PM", x2: "11 PM" },
    ]);
  });

  it("does not mark missing-file slots that already have saved rows", () => {
    const rows = [
      { interval_start: "2025-10-04T05:00:00.000Z", count_value: 42 },
    ];
    const stats = computeMcDailyStatistics(rows, {
      intervalMinutes: 15,
      kind: "volume",
      missingFileKeys: new Set([
        "2025-10-04T05:00:00.000Z",
        "2025-10-04T05:15:00.000Z",
        "2025-10-04T05:30:00.000Z",
      ]),
    });
    const day = stats[0];
    expect(day.intervals[20].missingFile).toBe(false);
    expect(day.intervals[21].missingFile).toBe(true);
    expect(day.intervals[22].missingFile).toBe(true);
    expect(buildMissingFileSpans(day.intervals)).toEqual([
      { x1: day.intervals[21].label, x2: day.intervals[22].label },
    ]);
  });
});
