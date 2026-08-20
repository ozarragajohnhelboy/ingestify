import { describe, expect, it } from "vitest";
import {
  buildGapLeadBridgeValues,
  buildGapSpans,
  buildCoverageIssueRows,
  buildMissingFileSpans,
  buildMissingIntervalKeys,
  buildTrailingGapMarkers,
  getLastTrailingGapLabel,
  computeIntervalCoverageTimeline,
  computeMcDailyStatistics,
  computePeakHourEntries,
  coverageSlotColor,
  coverageSlotMinutesFromRows,
  expandMissingIntervalDetailRows,
  expandTimeSeriesToIntervalGrid,
  formatCoverageSlotTooltip,
  formatMcQualityRowLabel,
  isMissingFileGapPoint,
  mcFhwaClassFromRow,
  mcFhwaClassFromToken,
  normalizeMcAnalyticsRows,
  normalizeMcTypeTokens,
  parseMcRawTextQualityIssues,
  parseMcSourceQualityIssues,
  surveyDayGridBounds,
  timeOfDaySlotIndex,
  timeOfDaySlotLabel,
  timeOfDaySlots,
  validationIntervalIso,
  stripIntervalTimezone,
} from "@/components/mcAnalytics/utils.js";
import { extractRowQualityDetails } from "@/components/mcAnalytics/useMcAnalyticsData.js";

const ROWS = [
  { interval_start: "2026-05-04T00:00:00", count_value: 5 },
  { interval_start: "2026-05-04T00:15:00", count_value: 2 },
  { interval_start: "2026-05-04T00:45:00", count_value: null },
];

describe("normalizeMcTypeTokens", () => {
  it("parses FHWA arrays, JSON strings, and comma-separated tokens", () => {
    expect(normalizeMcTypeTokens(["FHWA2"])).toEqual(["FHWA2"]);
    expect(normalizeMcTypeTokens('["FHWA1","FHWA3"]')).toEqual(["FHWA1", "FHWA3"]);
    expect(normalizeMcTypeTokens("FHWA4, C5")).toEqual(["FHWA4", "FHWA5"]);
    expect(normalizeMcTypeTokens("02")).toEqual(["FHWA2"]);
    expect(normalizeMcTypeTokens(null)).toEqual([]);
  });
});

describe("mcFhwaClassFromRow", () => {
  it("reads class number from types or class_type", () => {
    expect(mcFhwaClassFromToken("C7")).toBe(7);
    expect(mcFhwaClassFromRow({ types: '["FHWA2"]' })).toBe(2);
    expect(mcFhwaClassFromRow({ class_type: "FHWA13" })).toBe(13);
    expect(mcFhwaClassFromRow({ types: [] })).toBeNull();
  });

  it("normalizes class PRN-style types onto analytics rows", () => {
    const rows = normalizeMcAnalyticsRows([
      { interval_start: "2025-11-17T07:00:00", types: '["FHWA2"]', count_value: 256 },
    ]);
    expect(rows[0].types).toEqual(["FHWA2"]);
    expect(mcFhwaClassFromRow(rows[0])).toBe(2);
  });
});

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
  it("returns null when no timestamps exist", () => {
    expect(computeIntervalCoverageTimeline([])).toBeNull();
  });

  it("builds a full-day grid even with one timestamp", () => {
    const timeline = computeIntervalCoverageTimeline([ROWS[0]], new Set(), { slotMinutes: 15 });
    expect(timeline).not.toBeNull();
    expect(timeline.rows[0].slots).toHaveLength(96);
  });

  it("classifies present, missing data, and missing timestamp slots", () => {
    const timeline = computeIntervalCoverageTimeline(ROWS, new Set(), {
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

  it("matches upload coverage after GMT+8 DB timestamps are normalized to UTC", () => {
    // Upload / validation wall clocks (UTC-tagged file hours).
    const uploadRows = [
      { interval_start: "2025-11-18T00:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T01:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T03:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T06:00:00+00:00", count_value: 5 },
      { interval_start: "2025-11-18T08:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T10:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T12:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T14:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T16:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T18:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T20:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T22:00:00+00:00", count_value: 1 },
      { interval_start: "2025-11-18T23:00:00+00:00", count_value: 1 },
    ];
    // Same instants as returned from a GMT+8 DB session (+8h wall / next calendar day).
    const dbRows = [
      { interval_start: "2025-11-18T08:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-18T09:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-18T11:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-18T14:00:00+08:00", count_value: 5 },
      { interval_start: "2025-11-18T16:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-18T18:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-18T20:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-18T22:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-19T00:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-19T02:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-19T04:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-19T06:00:00+08:00", count_value: 1 },
      { interval_start: "2025-11-19T07:00:00+08:00", count_value: 1 },
    ];

    const opts = {
      days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
      slotMinutes: 60,
    };
    const uploadTimeline = computeIntervalCoverageTimeline(
      normalizeMcAnalyticsRows(uploadRows),
      new Set(),
      opts,
    );
    const explorerTimeline = computeIntervalCoverageTimeline(
      normalizeMcAnalyticsRows(dbRows),
      new Set(),
      opts,
    );
    const stripOnlyTimeline = computeIntervalCoverageTimeline(
      dbRows.map((row) => ({
        ...row,
        interval_start: stripIntervalTimezone(row.interval_start),
      })),
      new Set(),
      opts,
    );

    expect(uploadTimeline.rows).toHaveLength(1);
    expect(explorerTimeline.rows).toHaveLength(1);
    expect(uploadTimeline.present).toBe(explorerTimeline.present);
    expect(uploadTimeline.missingData + uploadTimeline.missingTimestamp)
      .toBe(explorerTimeline.missingData + explorerTimeline.missingTimestamp);
    // Strip-only (old Explorer quality path) invents a second day and phantom gaps.
    expect(stripOnlyTimeline.rows.length).toBeGreaterThan(1);
    expect(stripOnlyTimeline.missingData + stripOnlyTimeline.missingTimestamp)
      .toBeGreaterThan(uploadTimeline.missingData + uploadTimeline.missingTimestamp);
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
    expect(coverageSlotColor({ status: "missing_data" }, false)).toBe("#dc2626");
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
    expect(missingTimestamp.status).toBe("Missing data");
    expect(missingTimestamp.detail).toMatch(/No interval_start row exists/i);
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
    expect(amPeak?.note).toMatch(/7 AM/i);
    expect(amPeak?.cols?.TOTAL?.volume).toBeGreaterThan(0);
    expect(amPeak?.cols?.TOTAL?.phf).toBeNull();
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
    const amPeriod = stats[0]?.blocks?.find((block) => block.key === "amPeriod");
    const amPeak = stats[0]?.blocks?.find((block) => block.key === "amPeak");

    expect(amPeriod?.cols?.TOTAL?.phf).toBeNull();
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

  it("includes period blocks in daily legend peaks", () => {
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
    const day = stats[0];

    expect(day.peaks.amPeriod).toMatchObject({
      hour: expect.any(String),
      vol: expect.any(Number),
    });
    expect(day.peaks.amPeriod.vol).toBeGreaterThan(0);
    expect(day.peaks.amPeak).toMatchObject({
      hour: expect.any(String),
      vol: expect.any(Number),
    });
    expect(day.peaks.amPeak.vol).toBeGreaterThan(0);
    expect(day.peaks.pmPeriod).toBeNull();
  });

  it("excludes present slots from missing-file indicators and counts", () => {
    const rows = [
      { interval_start: "2025-10-04T05:00:00.000Z", count_value: 42, movement: "NT" },
    ];
    const stats = computeMcDailyStatistics(rows, {
      intervalMinutes: 15,
      kind: "volume",
      missingFileKeys: new Set([
        "2025-10-04T05:00:00.000Z",
        "2025-10-04T05:15:00.000Z",
      ]),
    });
    const day = stats[0];
    expect(day.intervals[20].missingFile).toBe(false);
    expect(day.intervals[20].total).toBe(42);
    expect(day.intervals[21].missingFile).toBe(true);
    expect(day.missingCount).toBe(1);
    expect(buildMissingFileSpans(day.intervals)).toEqual([
      { x1: day.intervals[21].label, x2: day.intervals[21].label },
    ]);
  });
});

describe("missing-file gap spans", () => {
  it("re-exports overlap-safe span builders from analyticsGapSpans", () => {
    const data = [
      { label: "4:30 AM", total: 18, missingFile: false },
      { label: "4:45 AM", total: 0, missingFile: true },
      { label: "5:00 AM", total: 0, missingFile: true },
      { label: "5:15 AM", total: 12, missingFile: false },
    ];
    expect(buildMissingFileSpans(data)).toEqual([
      { x1: "4:45 AM", x2: "5:00 AM" },
    ]);
    expect(isMissingFileGapPoint({ missingFile: true, total: 42 })).toBe(false);
    expect(isMissingFileGapPoint({ missingFile: true, count: 0 })).toBe(true);
  });
});

describe("timeOfDaySlots", () => {
  it("splits a day into 15-minute clock slots", () => {
    expect(timeOfDaySlots(15).slotsPerDay).toBe(96);
    expect(timeOfDaySlotIndex(8, 15, 15)).toBe(33);
    expect(timeOfDaySlotLabel(33, 15)).toBe("8:15am");
    expect(timeOfDaySlots(1440).slotsPerDay).toBe(1);
    expect(timeOfDaySlotLabel(0, 1440)).toBe("All day");
    expect(timeOfDaySlotLabel(0, 120)).toMatch(/am|pm/);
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

  it("ranks native 15-minute slots instead of rolling 60-minute windows", () => {
    const rows = [
      { interval_start: "2026-05-04T08:00:00.000Z", count_value: 10 },
      { interval_start: "2026-05-04T08:15:00.000Z", count_value: 40 },
      { interval_start: "2026-05-04T08:30:00.000Z", count_value: 5 },
    ];
    const peak = computePeakHourEntries(rows, 15, "volume")[0];
    expect(peak.hour).toBe("8:15am");
    expect(peak.count).toBe(40);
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

describe("interval coverage and missing data consistency", () => {
  it("marks missing lane as missing_data in coverage and issue breakdown", () => {
    const rows = [
      { interval_start: "2025-11-17T19:00:00", lane: 1, count_value: 420 },
      { interval_start: "2025-11-17T20:00:00", lane: 1, count_value: 10 },
      { interval_start: "2025-11-17T20:00:00", lane: 2, count_value: 5 },
    ];
    const timeline = computeIntervalCoverageTimeline(rows, new Set(), { slotMinutes: 60, kind: "class" });
    const slot1900 = timeline.rows[0].slots[19];
    expect(slot1900?.status).toBe("missing_data");
    expect(slot1900?.missingLanes).toEqual([2]);

    const { missingDataRows } = buildCoverageIssueRows(timeline, rows, "class");
    expect(missingDataRows).toContainEqual(expect.objectContaining({
      timestamp: "2025-11-17T19:00:00",
      lane: 2,
    }));
    expect(missingDataRows.length).toBe(timeline.missingData + timeline.missingTimestamp);
  });

  it("flags missing full-day intervals as missing_timestamp in both views", () => {
    const hourly = [
      { interval_start: "2026-05-04T00:00:00", lane: 1, count_value: 10 },
      { interval_start: "2026-05-04T01:00:00", lane: 1, count_value: 12 },
      { interval_start: "2026-05-04T03:00:00", lane: 1, count_value: 8 },
    ];
    const timeline = computeIntervalCoverageTimeline(hourly, new Set(), { slotMinutes: 60, kind: "volume" });
    expect(timeline.rows[0].slots[2]?.status).toBe("missing_timestamp");

    const { missingDataRows } = buildCoverageIssueRows(timeline, hourly, "volume");
    expect(missingDataRows).toContainEqual(expect.objectContaining({
      timestamp: "2026-05-04T02:00:00",
      lane: null,
      missingTimestamp: true,
    }));
    expect(missingDataRows.length).toBe(timeline.missingData + timeline.missingTimestamp);
  });
});

describe("buildCoverageIssueRows", () => {
  it("merges coverage slots into missing data rows", () => {
    const qualityRows = [
      { interval_start: "2025-11-17T02:00:00", movement: "NT", lane: 1, count_value: null },
    ];
    const coverageTimeline = {
      rows: [{
        key: "2025-11-17",
        label: "Mon 11/17",
        slots: [
          { status: "missing_timestamp", ts: "2025-11-17T01:00:00" },
          { status: "missing_data", ts: "2025-11-17T02:00:00" },
          { status: "present", ts: "2025-11-17T04:00:00", count: 10 },
          { status: "missing_timestamp", ts: "2025-11-17T05:00:00" },
        ],
      }],
      present: 1,
      missingTimestamp: 2,
      missingData: 1,
    };
    const { missingDataRows } = buildCoverageIssueRows(coverageTimeline, qualityRows, "volume");
    expect(missingDataRows).toHaveLength(3);
    expect(missingDataRows[0]).toMatchObject({ timestamp: "2025-11-17T01:00:00" });
    expect(missingDataRows[1]).toMatchObject({ lane: 1 });
    expect(missingDataRows[2]).toMatchObject({ timestamp: "2025-11-17T05:00:00" });
  });
});

describe("stripIntervalTimezone", () => {
  it("removes timezone suffixes without shifting wall clock", () => {
    expect(stripIntervalTimezone("2025-11-17T05:00:00.000Z")).toBe("2025-11-17T05:00:00.000");
    expect(stripIntervalTimezone("2025-11-17T05:00:00.000 ET")).toBe("2025-11-17T05:00:00.000");
    expect(stripIntervalTimezone("2025-11-17T05:00:00+00:00")).toBe("2025-11-17T05:00:00");
  });
});

describe("extractRowQualityDetails", () => {
  it("flags duplicate class rows per timestamp and lane only", () => {
    const transId = "file-a";
    const base = {
      interval_start: "2025-11-17T05:00:00",
      movement: "NT",
      lane: 1,
      count_value: 10,
    };
    const rows = [
      { ...base, types: ["FHWA1"] },
      { ...base, types: ["FHWA2"] },
      { ...base, types: ["FHWA3"] },
      { ...base, types: ["FHWA1"] },
      { ...base, types: ["FHWA2"] },
      { ...base, types: ["FHWA3"] },
    ];
    const issues = extractRowQualityDetails(rows, "class", transId);
    expect(issues.duplicateTimestamps).toHaveLength(1);
    expect(issues.duplicateTimestamps[0].timestamp).toBe("2025-11-17T05:00:00");
    expect(issues.duplicateTimestamps[0].lane).toBe(1);
  });

  it("enumerates null counts per timestamp movement and lane", () => {
    const rows = [
      {
        interval_start: "2025-11-17T05:00:00",
        movement: "NT",
        lane: 1,
        count_value: null,
      },
      {
        interval_start: "2025-11-17T05:00:00",
        movement: "ST",
        lane: 2,
        count_value: null,
      },
    ];
    const issues = extractRowQualityDetails(rows, "volume", "file-a");
    expect(issues.nullValueRows).toHaveLength(2);
    expect(issues.nullValueRows[0]).toMatchObject({ movement: "NT", lane: 1 });
    expect(issues.nullValueRows[1]).toMatchObject({ movement: "ST", lane: 2 });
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

  it("does not bridge into consecutive trailing end gaps (shaded instead)", () => {
    const data = [
      { label: "9pm", count: 1 },
      { label: "10pm", count: null },
      { label: "11pm", count: null },
    ];
    expect(buildGapLeadBridgeValues(data)).toEqual([null, null, null]);
  });

  it("still bridges a single trailing end gap from the last present interval", () => {
    const data = [
      { label: "10pm", count: 8 },
      { label: "11pm", count: null },
    ];
    expect(buildGapLeadBridgeValues(data)).toEqual([8, 8]);
  });
});

describe("buildGapSpans", () => {
  it("does not shade a single trailing end gap (uses end-interval line instead)", () => {
    const data = [
      { label: "10 PM", count: 8 },
      { label: "11 PM", count: null },
    ];
    expect(buildGapSpans(data)).toEqual([]);
  });

  it("shades consecutive trailing end gaps from last present through final null", () => {
    const data = [
      { label: "9 PM", count: 1 },
      { label: "10 PM", count: null },
      { label: "11 PM", count: null },
    ];
    expect(buildGapSpans(data)).toEqual([{ x1: "9 PM", x2: "11 PM" }]);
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

  it("keeps back-to-back null runs as separate shaded spans", () => {
    const data = [
      { label: "1 AM", count: 10 },
      { label: "2 AM", count: null },
      { label: "3 AM", count: null },
      { label: "4 AM", count: 8 },
      { label: "5 AM", count: null },
      { label: "6 AM", count: null },
      { label: "7 AM", count: 12 },
    ];
    expect(buildGapSpans(data)).toEqual([
      { x1: "2 AM", x2: "4 AM" },
      { x1: "5 AM", x2: "7 AM" },
    ]);
  });

  it("builds spans for dense and large null-gap series within budget", () => {
    const data = Array.from({ length: 3000 }, (_, i) => ({
      label: `t-${i}`,
      count: i % 19 === 0 ? null : 5 + (i % 9),
    }));
    const start = performance.now();
    const spans = buildGapSpans(data);
    expect(spans.length).toBeGreaterThan(50);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("buildTrailingGapMarkers", () => {
  it("marks a single trailing missing 11 PM for a vertical end-of-day line", () => {
    const data = [
      { label: "10 PM", count: 8 },
      { label: "11 PM", count: null },
    ];
    expect(buildTrailingGapMarkers(data)).toEqual(["11 PM"]);
    expect(getLastTrailingGapLabel(data)).toBe("11 PM");
  });

  it("does not emit dashed markers for consecutive trailing gaps (shaded instead)", () => {
    const data = [
      { label: "9 PM", count: 1 },
      { label: "10 PM", count: null },
      { label: "11 PM", count: null },
    ];
    expect(buildTrailingGapMarkers(data)).toEqual([]);
    expect(getLastTrailingGapLabel(data)).toBe(null);
  });
});
