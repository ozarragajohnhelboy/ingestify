import { describe, expect, it } from "vitest";
import {
  buildMissingIntervalKeys,
  computeIntervalCoverageTimeline,
  coverageSlotColor,
  formatCoverageSlotTooltip,
} from "./utils.js";

const ROWS = [
  { interval_start: "2026-05-04T00:00:00", count_value: 5 },
  { interval_start: "2026-05-04T00:15:00", count_value: 2 },
  { interval_start: "2026-05-04T00:45:00", count_value: null },
];

describe("computeIntervalCoverageTimeline", () => {
  it("returns null when fewer than two unique timestamps exist", () => {
    expect(computeIntervalCoverageTimeline([ROWS[0]])).toBeNull();
    expect(computeIntervalCoverageTimeline([])).toBeNull();
  });

  it("classifies present, missing data, and missing timestamp slots", () => {
    const missingKeys = new Set(["2026-05-04T00:30:00"]);
    const timeline = computeIntervalCoverageTimeline(ROWS, missingKeys, {
      days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    });

    expect(timeline).not.toBeNull();
    expect(timeline.present).toBeGreaterThan(0);
    expect(timeline.missingData).toBe(1);
    expect(timeline.missingTimestamp).toBe(1);
    expect(timeline.empty).toBeUndefined();
    expect(timeline.coverage).toBeGreaterThan(0);

    const day = timeline.rows.find((row) => row.key === "2026-05-04");
    expect(day).toBeTruthy();
    const statuses = day.slots.filter(Boolean).map((slot) => slot.status);
    expect(statuses).toContain("present");
    expect(statuses).toContain("missing_data");
    expect(statuses).toContain("missing_timestamp");
  });

  it("treats zero counts as with data", () => {
    const timeline = computeIntervalCoverageTimeline(
      [
        { interval_start: "2026-05-04T00:00:00", count_value: 0 },
        { interval_start: "2026-05-04T00:15:00", count_value: 3 },
      ],
      new Set(),
    );
    const day = timeline.rows[0];
    const zeroSlot = day.slots.find((slot) => slot?.count === 0);
    expect(zeroSlot?.status).toBe("present");
  });
});

describe("coverageSlotColor", () => {
  it("maps statuses to distinct colors", () => {
    expect(coverageSlotColor({ status: "present" }, false)).toBe("#16a34a");
    expect(coverageSlotColor({ status: "missing_data" }, false)).toBe("#64748b");
    expect(coverageSlotColor({ status: "missing_timestamp" }, false)).toBe("#dc2626");
    expect(coverageSlotColor(null, false)).toMatch(/rgba/);
  });
});

describe("formatCoverageSlotTooltip", () => {
  it("describes zero-count present intervals as recorded data", () => {
    const tip = formatCoverageSlotTooltip(
      { status: "present", count: 0, ts: "2026-05-04T00:15:00" },
      "Sun 5/4",
      15,
    );
    expect(tip.status).toBe("With data");
    expect(tip.detail).toMatch(/Count is 0/i);
  });

  it("describes missing data and missing timestamp distinctly", () => {
    const missingData = formatCoverageSlotTooltip(
      { status: "missing_data", count: null, ts: "2026-05-04T00:30:00" },
      "Sun 5/4",
      30,
    );
    const missingTimestamp = formatCoverageSlotTooltip(
      { status: "missing_timestamp", count: null, ts: "2026-05-04T01:00:00" },
      "Sun 5/4",
      60,
    );
    expect(missingData.status).toBe("Missing data");
    expect(missingData.detail).toMatch(/count_value is null/i);
    expect(missingTimestamp.status).toBe("Missing timestamp");
    expect(missingTimestamp.detail).toMatch(/no timestamp was found in the source upload/i);
  });
});

describe("buildMissingIntervalKeys", () => {
  it("collects validation missing interval labels", () => {
    const keys = buildMissingIntervalKeys({
      details: {
        missing_interval_timestamps: ["05/04/2026 01:00"],
      },
    });
    expect(keys.size).toBe(1);
    expect([...keys][0]).toMatch(/^2026-05-04T01:00:00$/);
  });
});
