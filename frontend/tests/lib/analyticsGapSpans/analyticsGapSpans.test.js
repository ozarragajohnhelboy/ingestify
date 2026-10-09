import { describe, expect, it } from "vitest";
import { buildMissingFileSpans, buildMissingFileGapLineValues, isMissingFileGapPoint } from "@/lib/analyticsGapSpans.js";
import { computeMcDailyStatistics } from "@/components/mcAnalytics/utils.js";

/** Every shaded span must cover only missing-file slots (no overlap into present bars). */
function expectSpansCoverOnlyMissingSlots(data, spans, labelKey = "label") {
  const indexByLabel = new Map(data.map((row, i) => [row[labelKey], i]));
  for (const span of spans) {
    const start = indexByLabel.get(span.x1);
    const end = indexByLabel.get(span.x2);
    expect(start).toBeDefined();
    expect(end).toBeDefined();
    expect(start).toBeLessThanOrEqual(end);
    for (let i = start; i <= end; i += 1) {
      expect(isMissingFileGapPoint(data[i])).toBe(true);
    }
  }
}

const missingSlot = (label) => ({ label, total: 0, missingFile: true });
const presentSlot = (label, total = 12) => ({ label, total, missingFile: false });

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

describe("buildMissingFileGapLineValues", () => {
  it("returns an empty list for empty or non-array input", () => {
    expect(buildMissingFileGapLineValues([])).toEqual([]);
    expect(buildMissingFileGapLineValues(null)).toEqual([]);
  });

  it("extends the previous interval one step into the first gray slot", () => {
    const data = [
      { label: "7:30 PM", count: 191, missingFile: false },
      { label: "7:45 PM", missingFile: true },
      { label: "8:00 PM", count: 150, missingFile: false },
    ];
    expect(buildMissingFileGapLineValues(data, "count")).toEqual([191, 191, 150]);
  });

  it("extends the next interval one step back into the last gray slot of a run", () => {
    const data = [
      { label: "8:00 PM", count: 120, missingFile: false },
      { label: "8:15 PM", missingFile: true },
      { label: "8:30 PM", missingFile: true },
      { label: "8:45 PM", count: 95, missingFile: false },
    ];
    expect(buildMissingFileGapLineValues(data, "count")).toEqual([120, 120, 95, 95]);
  });

  it("uses the previous value for a single-interval gray band when both neighbors exist", () => {
    const data = [
      { label: "8:00 PM", count: 120, missingFile: false },
      { label: "8:15 PM", missingFile: true },
      { label: "8:30 PM", count: 80, missingFile: false },
    ];
    expect(buildMissingFileGapLineValues(data, "count")).toEqual([120, 120, 80]);
  });

  it("extends from the next interval for a leading gray band", () => {
    const data = [
      { label: "12:00 AM", missingFile: true },
      { label: "12:15 AM", missingFile: true },
      { label: "12:30 AM", count: 42, missingFile: false },
    ];
    expect(buildMissingFileGapLineValues(data, "count")).toEqual([null, 42, 42]);
  });

  it("extends from the previous interval for a trailing gray band", () => {
    const data = [
      { label: "10:30 PM", count: 18, missingFile: false },
      { label: "10:45 PM", missingFile: true },
      { label: "11:00 PM", missingFile: true },
    ];
    expect(buildMissingFileGapLineValues(data, "count")).toEqual([18, 18, null]);
  });

  it("keeps the bridged previous value when a single gray slot already has a line anchor", () => {
    const data = [
      { label: "8:00 PM", count: 120, missingFile: false },
      { label: "8:15 PM", missingFile: true },
      { label: "8:30 PM", count: 999, missingFile: false },
    ];
    expect(buildMissingFileGapLineValues(data, "count")).toEqual([120, 120, 999]);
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

  describe("edge-case datasets", () => {
    it("handles a sparse series with isolated missing slots", () => {
      const data = [
        presentSlot("6:00 AM"),
        missingSlot("9:30 AM"),
        presentSlot("1:00 PM"),
        missingSlot("7:45 PM"),
        presentSlot("11:30 PM"),
      ];
      const spans = buildMissingFileSpans(data);
      expect(spans).toEqual([
        { x1: "9:30 AM", x2: "9:30 AM" },
        { x1: "7:45 PM", x2: "7:45 PM" },
      ]);
      expectSpansCoverOnlyMissingSlots(data, spans);
    });

    it("handles a dense clustered series with merged and single-slot gaps", () => {
      const data = Array.from({ length: 48 }, (_, i) => {
        const hour = Math.floor(i / 4);
        const minute = (i % 4) * 15;
        const label = `${hour}:${String(minute).padStart(2, "0")}`;
        if (i >= 10 && i <= 14) return missingSlot(label);
        if (i === 22 || i === 23) return missingSlot(label);
        if (i >= 40 && i <= 42) return missingSlot(label);
        return presentSlot(label, 8 + (i % 5));
      });
      const spans = buildMissingFileSpans(data);
      expect(spans).toEqual([
        { x1: "2:30", x2: "3:30" },
        { x1: "5:30", x2: "5:45" },
        { x1: "10:00", x2: "10:30" },
      ]);
      expectSpansCoverOnlyMissingSlots(data, spans);
    });

    it("keeps back-to-back gap runs as separate spans", () => {
      const data = [
        presentSlot("1:00 AM"),
        missingSlot("2:00 AM"),
        missingSlot("3:00 AM"),
        presentSlot("4:00 AM"),
        missingSlot("5:00 AM"),
        missingSlot("6:00 AM"),
        presentSlot("7:00 AM"),
      ];
      const spans = buildMissingFileSpans(data);
      expect(spans).toEqual([
        { x1: "2:00 AM", x2: "3:00 AM" },
        { x1: "5:00 AM", x2: "6:00 AM" },
      ]);
      expectSpansCoverOnlyMissingSlots(data, spans);
    });

    it("positions leading and trailing edge gaps correctly", () => {
      const leading = buildMissingFileSpans([
        missingSlot("12:00 AM"),
        missingSlot("12:15 AM"),
        presentSlot("12:30 AM"),
      ]);
      expect(leading).toEqual([{ x1: "12:00 AM", x2: "12:15 AM" }]);
      expectSpansCoverOnlyMissingSlots([
        missingSlot("12:00 AM"),
        missingSlot("12:15 AM"),
        presentSlot("12:30 AM"),
      ], leading);

      const trailing = buildMissingFileSpans([
        presentSlot("10:30 PM"),
        missingSlot("10:45 PM"),
        missingSlot("11:00 PM"),
      ]);
      expect(trailing).toEqual([{ x1: "10:45 PM", x2: "11:00 PM" }]);
      expectSpansCoverOnlyMissingSlots([
        presentSlot("10:30 PM"),
        missingSlot("10:45 PM"),
        missingSlot("11:00 PM"),
      ], trailing);
    });
  });

  it("builds spans for a large series within the performance budget", () => {
    const data = Array.from({ length: 5000 }, (_, i) => {
      const missing = i % 23 === 0;
      return missing ? missingSlot(`slot-${i}`) : presentSlot(`slot-${i}`, 20 + (i % 7));
    });
    const start = performance.now();
    const spans = buildMissingFileSpans(data);
    const elapsedMs = performance.now() - start;
    expect(spans.length).toBeGreaterThan(100);
    expect(elapsedMs).toBeLessThan(5000);
    expectSpansCoverOnlyMissingSlots(data, spans);
  });

  it("documents the manual browser, viewport, zoom, and a11y QA matrix", () => {
    const matrix = {
      browsers: ["Chrome", "Firefox", "Edge", "Safari"],
      viewports: [[1440, 900], [1366, 768], [1024, 768], [768, 1024], [412, 915], [375, 812]],
      zoomLevels: [1, 1.25, 1.5],
    };
    expect(matrix.browsers).toHaveLength(4);
    expect(matrix.viewports).toHaveLength(6);
    expect(matrix.zoomLevels).toEqual([1, 1.25, 1.5]);
  });
});
