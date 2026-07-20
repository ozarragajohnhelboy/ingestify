import { describe, expect, it } from "vitest";
import {
  buildGapLeadBridgeValues,
  buildGapSpans,
  buildMissingIntervalKeys,
  buildTrailingGapMarkers,
  computeIntervalCoverageTimeline,
  computeMcDailyStatistics,
  computePeakHourEntries,
  coverageSlotColor,
  coverageSlotMinutesFromRows,
  expandMissingIntervalDetailRows,
  expandTimeSeriesToIntervalGrid,
  formatCoverageSlotTooltip,
  formatMcQualityRowLabel,
  normalizeMcAnalyticsRows,
  parseMcRawTextQualityIssues,
  parseMcSourceQualityIssues,
  surveyDayGridBounds,
  validationIntervalIso,
} from "@/components/mcAnalytics/utils.js";

const ROWS = [
  { interval_start: "2026-05-04T00:00:00", count_value: 5 },
  { interval_start: "2026-05-04T00:15:00", count_value: 2 },
  { interval_start: "2026-05-04T00:45:00", count_value: null },
];

describe("coverageSlotMinutesFromRows", () => {
  it("detects 15-minute native interval", () => {
    expect(coverageSlotMinutesFromRows(ROWS)).toBe(15);
  });

  it("detects hourly native interval", () => {
    const hourly = [
      { interval_start: "2026-05-04T00:00:00", count_value: 10 },
      { interval_start: "2026-05-04T01:00:00", count_value: 12 },
      { interval_start: "2026-05-04T02:00:00", count_value: 8 },
    ];
    expect(coverageSlotMinutesFromRows(hourly)).toBe(60);
  });
});

describe("computeIntervalCoverageTimeline", () => {
  it("returns null when fewer than two unique timestamps exist", () => {
    expect(computeIntervalCoverageTimeline([ROWS[0]])).toBeNull();
    expect(computeIntervalCoverageTimeline([])).toBeNull();
  });

  it("classifies present, missing data, and missing timestamp slots", () => {
    const missingKeys = new Set(["2026-05-04T00:30:00"]);
    const timeline = computeIntervalCoverageTimeline(ROWS, missingKeys, {
      days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
      slotMinutes: 15,
    });

    expect(timeline).not.toBeNull();
    expect(timeline.slotMinutes).toBe(15);
    expect(timeline.slotsPerDay).toBe(96);
    expect(timeline.present).toBeGreaterThan(0);
    expect(timeline.missingData).toBe(1);
    expect(timeline.missingTimestamp).toBeGreaterThan(0);
    expect(timeline.coverage).toBeGreaterThan(0);

    const day = timeline.rows.find((row) => row.key === "2026-05-04");
    expect(day).toBeTruthy();
    expect(day.slots).toHaveLength(96);
    const statuses = day.slots.filter(Boolean).map((slot) => slot.status);
    expect(statuses).toContain("present");
    expect(statuses).toContain("missing_data");
    expect(statuses).toContain("missing_timestamp");
  });

  it("uses 24 hourly windows for hourly files", () => {
    const hourly = [
      { interval_start: "2026-05-04T00:00:00", count_value: 10 },
      { interval_start: "2026-05-04T01:00:00", count_value: 12 },
      { interval_start: "2026-05-04T03:00:00", count_value: 8 },
    ];
    const timeline = computeIntervalCoverageTimeline(hourly, new Set(), {
      days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
      slotMinutes: 60,
    });
    const day = timeline.rows[0];
    expect(timeline.slotMinutes).toBe(60);
    expect(day.slots).toHaveLength(24);
    const twoAm = day.slots[2];
    expect(twoAm?.status).toBe("missing_timestamp");
  });

  it("treats zero counts as with data", () => {
    const timeline = computeIntervalCoverageTimeline(
      [
        { interval_start: "2026-05-04T00:00:00", count_value: 0 },
        { interval_start: "2026-05-04T00:15:00", count_value: 3 },
      ],
      new Set(),
      { slotMinutes: 15 },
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
      15,
    );
    expect(tip.status).toBe("With data");
    expect(tip.detail).toMatch(/Count is 0/i);
  });

  it("describes hourly window from interval_start", () => {
    const tip = formatCoverageSlotTooltip(
      { status: "present", count: 42, ts: "2026-05-04T00:00:00" },
      "Sun 5/4",
      0,
      60,
    );
    expect(tip.title).toMatch(/12:00 AM – 1:00 AM/);
  });

  it("describes missing data and missing timestamp distinctly", () => {
    const missingData = formatCoverageSlotTooltip(
      { status: "missing_data", count: null, ts: "2026-05-04T00:30:00" },
      "Sun 5/4",
      30,
      15,
    );
    const missingTimestamp = formatCoverageSlotTooltip(
      { status: "missing_timestamp", count: null, ts: "2026-05-04T01:00:00" },
      "Sun 5/4",
      60,
      60,
    );
    expect(missingData.status).toBe("Missing data");
    expect(missingData.detail).toMatch(/count_value is null/i);
    expect(missingTimestamp.status).toBe("Missing timestamp");
    expect(missingTimestamp.detail).toMatch(/no timestamp was found in the source upload/i);
  });
});

describe("validationIntervalIso", () => {
  it("parses full datetime labels", () => {
    expect(validationIntervalIso("05/04/2026 01:00")).toBe("2026-05-04T01:00:00");
  });

  it("expands clock-only labels using survey dates", () => {
    const parsed = validationIntervalIso("02:00", ["2026-05-04"]);
    expect(parsed).toEqual(["2026-05-04T02:00:00"]);
  });
});

describe("buildMissingIntervalKeys", () => {
  it("collects validation missing interval labels with date context", () => {
    const keys = buildMissingIntervalKeys({
      details: {
        missing_interval_timestamps: ["02:00"],
      },
    }, [{ interval_start: "2026-05-04T00:00:00" }]);
    expect(keys.size).toBe(1);
    expect([...keys][0]).toMatch(/^2026-05-04T02:00:00$/);
  });
});

describe("expandMissingIntervalDetailRows", () => {
  it("includes gap ranges that are not already listed as missing intervals", () => {
    const rows = expandMissingIntervalDetailRows(
      ["02:00"],
      [{ interval_start: "2026-05-04T00:00:00" }],
      [{ start: "02:00", end: "03:00" }, { start: "05:00", end: "08:00" }],
    );
    expect(rows.filter((row) => row.badge.label === "Missing interval")).toHaveLength(1);
    expect(rows.filter((row) => row.badge.label.includes("Gap"))).toHaveLength(1);
    expect(rows.some((row) => row.badge.label.includes("Gap 02:00"))).toBe(false);
    expect(rows.some((row) => row.badge.label.includes("Gap 05:00"))).toBe(true);
  });
});

describe("computeMcDailyStatistics", () => {
  it("returns null PHF for class hourly data on the UTC grid", () => {
    const rows = [];
    for (let h = 7; h <= 9; h += 1) {
      for (let c = 1; c <= 13; c += 1) {
        rows.push({
          interval_start: `2026-05-04T${String(h - 1).padStart(2, "0")}:00:00.000Z`,
          count_value: 10 + c + (h === 8 ? 40 : 0),
          movement: "NT",
          lane: 1,
          types: [`FHWA${c}`],
        });
      }
    }
    const stats = computeMcDailyStatistics(rows, { intervalMinutes: 60, kind: "class" });
    const amPeak = stats[0]?.blocks?.find((block) => block.key === "amPeak");

    expect(amPeak?.covered).toBe(true);
    expect(amPeak?.cols?.TOTAL?.peakHour).toBe("7am");
    expect(amPeak?.cols?.TOTAL?.phf).toBeNull();
    expect(amPeak?.cols?.TOTAL?.volume).toBeGreaterThan(0);
  });

  it("keeps class 2400 rows on the survey day, not the next calendar day", () => {
    const rows = [
      {
        interval_start: "2025-11-19T23:00:00.000Z",
        count_value: 83,
        movement: "NT",
      },
    ];
    const stats = computeMcDailyStatistics(rows, { intervalMinutes: 60, kind: "class" });

    expect(stats).toHaveLength(1);
    expect(stats[0].dayKey).toBe("2025-11-19");
    expect(stats[0].intervals[0].total).toBe(0);
    expect(stats[0].intervals.at(-1).total).toBe(83);
  });

  it("computes PHF for volume 15-minute data on the UTC grid", () => {
    const rows = [];
    for (let h = 7; h <= 9; h += 1) {
      for (let q = 0; q < 4; q += 1) {
        rows.push({
          interval_start: `2026-05-04T${String(h).padStart(2, "0")}:${String(q * 15).padStart(2, "0")}:00.000Z`,
          count_value: 10 + q + (h === 8 && q === 2 ? 30 : 0),
          movement: "NT",
        });
      }
    }
    const stats = computeMcDailyStatistics(rows, { intervalMinutes: 15, kind: "volume" });
    const amPeak = stats[0]?.blocks?.find((block) => block.key === "amPeak");

    expect(amPeak?.covered).toBe(true);
    expect(amPeak?.cols?.TOTAL?.phf).toBeGreaterThan(0);
    expect(amPeak?.cols?.TOTAL?.phf).toBeLessThan(1);
  });

  it("buckets normalized DB rows by UTC, not GMT+8 wall clock", () => {
    const rows = normalizeMcAnalyticsRows([
      { interval_start: "2026-05-04T07:00:00", count_value: 42, movement: "NT" },
    ]);
    const stats = computeMcDailyStatistics(rows, { intervalMinutes: 15, kind: "volume" });
    const day = stats[0];

    expect(day?.dayKey).toBe("2026-05-03");
    expect(day?.intervals?.[28]?.total ?? 0).toBe(0);
    expect(day?.intervals?.[92]?.total).toBe(42);
  });
});

describe("computePeakHourEntries", () => {
  it("uses interval start clock when ranking class peak hour", () => {
    const rows = [
      { interval_start: "2026-05-04T07:00:00.000Z", count_value: 50 },
      { interval_start: "2026-05-04T08:00:00.000Z", count_value: 125 },
      { interval_start: "2026-05-04T09:00:00.000Z", count_value: 60 },
    ];
    const peak = computePeakHourEntries(rows, 60, "class")[0];
    expect(peak.hour).toBe("8am");
    expect(peak.count).toBe(125);
  });
});

describe("parseMcRawTextQualityIssues", () => {
  it("detects duplicate class timestamps from raw source text", () => {
    const rawText = [
      "*BEGIN",
      "251119 0100 1 0001 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
      "251119 0100 2 0002 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
      "251119 0100 1 0003 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
    ].join("\n");
    const issues = parseMcRawTextQualityIssues(rawText, "class");
    expect(issues.duplicateTimestamps).toHaveLength(1);
    expect(issues.duplicateTimestamps[0].label).toBe("251119 0100");
    expect(issues.duplicateTimestamps[0].lane).toBe(1);
  });

  it("classifies invalid date/time with counts as missing timestamps", () => {
    const rawText = [
      "*BEGIN",
      "2511xx 0100 1 0001 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
      "251119 9999 2 0002 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
    ].join("\n");
    const issues = parseMcRawTextQualityIssues(rawText, "class");
    expect(issues.missingTimestampRows).toHaveLength(2);
    expect(issues.missingDataRows).toHaveLength(0);
  });

  it("classifies valid date/time without counts as missing data", () => {
    const rawText = [
      "*BEGIN",
      "251119 0100 1",
      "251119 0200 2",
    ].join("\n");
    const issues = parseMcRawTextQualityIssues(rawText, "class");
    expect(issues.missingTimestampRows).toHaveLength(0);
    expect(issues.missingDataRows).toHaveLength(2);
    expect(issues.missingDataRows[0].badge.label).toBe("Missing count");
  });

  it("detects duplicate volume timestamps and missing counts", () => {
    const rawText = [
      "2026-05-04,00:00, 5, 2",
      "2026-05-04,00:00, 1, 1",
      "2026-05-04,01:00, , ",
    ].join("\n");
    const issues = parseMcRawTextQualityIssues(rawText, "volume");
    expect(issues.duplicateTimestamps).toHaveLength(1);
    expect(issues.missingDataRows).toHaveLength(1);
  });

  it("merges validation duplicate messages with raw text parsing", () => {
    const issues = parseMcSourceQualityIssues("", "class", {
      messages: [{ message: "Duplicate class row: 251119 0100 direction 2" }],
    });
    expect(issues.duplicateTimestamps).toHaveLength(1);
    expect(formatMcQualityRowLabel(issues.duplicateTimestamps[0])).toBe("251119 0100");
    expect(issues.duplicateTimestamps[0].lane).toBe(2);
  });

  it("does not treat paired class directions at the same hour as duplicates", () => {
    const rawText = [
      "*BEGIN",
      "251119 0100 1 0001 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
      "251119 0100 2 0002 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
    ].join("\n");
    const issues = parseMcRawTextQualityIssues(rawText, "class");
    expect(issues.duplicateTimestamps).toHaveLength(0);
  });
});

describe("surveyDayGridBounds", () => {
  it("extends hourly span to midnight start and 11pm end bucket", () => {
    const bounds = surveyDayGridBounds(
      "2026-05-04T01:00:00.000Z",
      "2026-05-04T22:00:00.000Z",
      60,
    );
    expect(bounds.start).toBe("2026-05-04T00:00:00.000Z");
    expect(bounds.end).toBe("2026-05-04T23:00:00.000Z");
  });

  it("extends 15-minute span to 00:00 and 23:45", () => {
    const bounds = surveyDayGridBounds(
      "2026-05-04T00:15:00.000Z",
      "2026-05-04T23:30:00.000Z",
      15,
    );
    expect(bounds.start).toBe("2026-05-04T00:00:00.000Z");
    expect(bounds.end).toBe("2026-05-04T23:45:00.000Z");
  });
});

describe("expandTimeSeriesToIntervalGrid", () => {
  it("pads leading and trailing missing intervals onto the x-axis", () => {
    const points = [
      { ts: "2026-05-04T01:00:00.000Z", count: 10 },
      { ts: "2026-05-04T02:00:00.000Z", count: 12 },
      { ts: "2026-05-04T22:00:00.000Z", count: 8 },
    ];
    const expanded = expandTimeSeriesToIntervalGrid(
      points,
      60,
      { start: points[0].ts, end: points[2].ts },
    );
    expect(expanded).toHaveLength(24);
    expect(expanded[0]).toMatchObject({ ts: "2026-05-04T00:00:00.000Z", count: null });
    expect(expanded.at(-1)).toMatchObject({ ts: "2026-05-04T23:00:00.000Z", count: null });
    expect(expanded.find((p) => p.ts === "2026-05-04T01:00:00.000Z")?.count).toBe(10);
  });

  it("fills middle gaps between observed points", () => {
    const points = [
      { ts: "2026-05-04T10:00:00.000Z", count: 5 },
      { ts: "2026-05-04T12:00:00.000Z", count: 7 },
    ];
    const expanded = expandTimeSeriesToIntervalGrid(
      points,
      60,
      { start: points[0].ts, end: points[1].ts },
      { padToSurveyDays: false },
    );
    expect(expanded).toHaveLength(3);
    expect(expanded[1]).toMatchObject({ ts: "2026-05-04T11:00:00.000Z", count: null });
  });
});

describe("buildGapLeadBridgeValues", () => {
  it("bridges from the last present interval into the first missing slot", () => {
    const data = [
      { label: "5pm", count: 120 },
      { label: "6pm", count: null },
      { label: "7pm", count: 95 },
    ];
    expect(buildGapLeadBridgeValues(data)).toEqual([120, 120, null]);
  });

  it("bridges only at gap starts, not between consecutive missing slots", () => {
    const data = [
      { label: "5pm", count: 120 },
      { label: "6pm", count: null },
      { label: "7pm", count: null },
      { label: "8pm", count: 80 },
    ];
    expect(buildGapLeadBridgeValues(data)).toEqual([120, 120, null, null]);
  });

  it("does not bridge leading survey-day gaps before the first present point", () => {
    const data = [
      { label: "12am", count: null },
      { label: "1am", count: 10 },
    ];
    expect(buildGapLeadBridgeValues(data)).toEqual([null, null]);
  });
});

describe("buildGapSpans", () => {
  it("does not shade trailing end gaps without an exclusive end tick", () => {
    const data = [
      { label: "10 PM", count: 8 },
      { label: "11 PM", count: null },
    ];
    expect(buildGapSpans(data)).toEqual([]);
  });

  it("shades leading missing interval between 12 AM and 1 AM", () => {
    const data = [
      { label: "12 AM", count: null },
      { label: "1 AM", count: 10 },
      { label: "2 AM", count: 12 },
    ];
    expect(buildGapSpans(data)).toEqual([
      { x1: "12 AM", x2: "1 AM" },
    ]);
  });
});

describe("buildTrailingGapMarkers", () => {
  it("marks trailing missing 11 PM for a vertical end-of-day line", () => {
    const data = [
      { label: "10 PM", count: 8 },
      { label: "11 PM", count: null },
    ];
    expect(buildTrailingGapMarkers(data)).toEqual(["11 PM"]);
  });
});
