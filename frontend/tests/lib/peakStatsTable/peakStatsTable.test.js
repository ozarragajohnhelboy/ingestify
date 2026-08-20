import { describe, expect, it } from "vitest";
import {
  buildPeakStatsTable,
  buildPeakBoundSeries,
  buildBtPeakHoursModel,
  computePeakHourWindow,
  filterIntervalIndexesByPeriod,
  groupMovementsNsew,
} from "@/lib/peakStatsTable.js";

const sampleFile = {
  intervals: [
    "01/01/2024 06:00",
    "01/01/2024 06:15",
    "01/01/2024 06:30",
    "01/01/2024 06:45",
    "01/01/2024 07:00",
    "01/01/2024 07:15",
    "01/01/2024 07:30",
    "01/01/2024 07:45",
    "01/01/2024 08:00",
    "01/01/2024 08:15",
    "01/01/2024 08:30",
    "01/01/2024 08:45",
    "01/01/2024 16:00",
    "01/01/2024 16:15",
  ],
  series: {
    NL: { values: [1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 2, 1, 0, 0] },
    NT: { values: [1, 1, 1, 1, 1, 1, 8, 8, 8, 8, 1, 1, 0, 0] },
    SL: { values: [2, 2, 2, 2, 2, 2, 5, 5, 5, 5, 2, 2, 1, 1] },
    ST: { values: [0, 0, 0, 0, 0, 0, 4, 4, 4, 4, 0, 0, 1, 1] },
  },
};

describe("peakStatsTable", () => {
  it("filters AM intervals from CSV times", () => {
    const idx = filterIntervalIndexesByPeriod(sampleFile.intervals, "AM");
    expect(idx.length).toBe(12);
    expect(idx[0].label).toContain("06:00");
    expect(idx[idx.length - 1].label).toContain("08:45");
  });

  it("computes peak hour as best 4-interval running total", () => {
    const table = buildPeakStatsTable(sampleFile, "AM");
    expect(table.intervalRows.length).toBe(12);
    expect(table.peakHour.volume).toBeGreaterThan(0);
    expect(table.peakHour.label).toMatch(/7:30 am/i);
    expect(table.grandTotal).toBeGreaterThan(0);
  });

  it("returns no peak rows when all weekdays are unselected", () => {
    const table = buildPeakStatsTable(sampleFile, "AM", "all", []);
    expect(table.intervalRows).toEqual([]);
    expect(table.grandTotal).toBe(0);
  });

  it("computes approach percentages per direction", () => {
    const table = buildPeakStatsTable(sampleFile, "AM");
    const nbTotal = table.groupTotals.NB;
    expect(nbTotal).toBe(table.columnTotals.NL + table.columnTotals.NT);
    expect(table.approachPcts.NL).toBeCloseTo((table.columnTotals.NL / nbTotal) * 100, 5);
  });

  it("finds max 4-interval window", () => {
    const rows = [
      { rowTotal: 10 },
      { rowTotal: 10 },
      { rowTotal: 50 },
      { rowTotal: 50 },
      { rowTotal: 50 },
      { rowTotal: 50 },
      { rowTotal: 5 },
    ];
    expect(computePeakHourWindow(rows).volume).toBe(200);
  });

  it("labels peak hour as a full 60-minute window for users", () => {
    const rows = [
      { label: "01/01/2024 07:15", rowTotal: 362 },
      { label: "01/01/2024 07:30", rowTotal: 324 },
      { label: "01/01/2024 07:45", rowTotal: 236 },
      { label: "01/01/2024 08:00", rowTotal: 227 },
      { label: "01/01/2024 08:15", rowTotal: 239 },
    ];
    const peak = computePeakHourWindow(rows, 15);
    expect(peak.volume).toBe(1149);
    expect(peak.label).toMatch(/7:15 am/i);
    expect(peak.label).toMatch(/8:15 am/i);
  });

  it("builds per-bound interval series for line graph", () => {
    const table = buildPeakStatsTable(sampleFile, "AM");
    const chart = buildPeakBoundSeries(table);
    expect(chart.intervals.length).toBe(12);
    expect(chart.bounds.map((b) => b.id)).toEqual(["NB", "SB", "TOTAL"]);
    expect(chart.bounds[0].values[6]).toBe(18);
    expect(chart.bounds[1].values[6]).toBe(9);
    expect(chart.bounds[2].values[6]).toBe(27);
  });

  it("groups movements NSEW with direction headers", () => {
    const shuffled = ["EL", "WT", "NL", "ST", "NT", "SL"];
    const { groups, ordered } = groupMovementsNsew(shuffled);
    expect(ordered).toEqual(["NL", "NT", "SL", "ST", "EL", "WT"]);
    expect(groups.map((g) => g.label)).toEqual([
      "Northbound",
      "Southbound",
      "Eastbound",
      "Westbound",
    ]);
    expect(groups[0].options.map((o) => o.value)).toEqual(["NL", "NT"]);
  });

  it("builds full-day peak hours model with AM/Noon/PM blocks and PHF on peaks only", () => {
    const amModel = buildBtPeakHoursModel(sampleFile, "AM");
    expect(amModel.hasIntervals).toBe(true);
    expect(amModel.blocks.map((b) => b.key)).toEqual([
      "amPeriod",
      "amPeak",
      "noonPeriod",
      "noonPeak",
      "pmPeriod",
      "pmPeak",
    ]);
    expect(amModel.chartIntervals.length).toBe(14);
    expect(amModel.focusBlockKey).toBe("amPeak");

    const amPeriod = amModel.blocks.find((b) => b.key === "amPeriod");
    expect(amPeriod?.cols?.TOTAL?.phf).toBeNull();
    expect(amPeriod?.cols?.TOTAL?.peakHour).toBeNull();

    const amPeak = amModel.blocks.find((b) => b.key === "amPeak");
    expect(amPeak?.covered).toBe(true);
    expect(amPeak?.note).toMatch(/7:30 AM/i);
    expect(amPeak?.cols?.TOTAL?.volume).toBe(114);
    expect(amPeak?.cols?.TOTAL?.peakHour).toMatch(/7:30 am/i);
    expect(amPeriod?.cols?.TOTAL?.volume).toBeGreaterThan(amPeak?.cols?.TOTAL?.volume);
    expect(amPeak?.cols?.TOTAL?.phf).toBeGreaterThan(0);
    expect(amPeak?.cols?.TOTAL?.phf).toBeLessThanOrEqual(1);

    const amPeakBars = amModel.chartIntervals.filter((it) => it.wins.includes("amPeak"));
    expect(amPeakBars.length).toBe(4);
    expect(amModel.peaks.amPeak?.vol).toBe(114);
    expect(amModel.peaks.amPeriod?.vol).toBe(amPeriod?.cols?.TOTAL?.volume);
    expect(amModel.peaks.amPeriod?.hour).toBe(amPeriod?.note);
    expect(amModel.peaks.pmPeriod?.vol).toBe(
      amModel.blocks.find((b) => b.key === "pmPeriod")?.cols?.TOTAL?.volume,
    );

    const pmModel = buildBtPeakHoursModel(sampleFile, "PM");
    expect(pmModel.focusBlockKey).toBe("pmPeak");
    expect(pmModel.blocks.find((b) => b.key === "pmPeak")?.cols?.SB?.peakHour).toBeNull();
    expect(pmModel.chartIntervals.length).toBe(14);
  });

  it("builds ATR peak hours model with fixed periods and sliding peaks", () => {
    const atrModel = buildBtPeakHoursModel(sampleFile, "AM", "all", [0, 1, 2, 3, 4, 5, 6], "atr");
    expect(atrModel.peakMode).toBe("atr");
    expect(atrModel.blocks.map((b) => b.key)).toEqual([
      "amPeriod",
      "pmPeriod",
      "amPeak",
      "pmPeak",
    ]);
    const amPeriod = atrModel.blocks.find((b) => b.key === "amPeriod");
    const amPeak = atrModel.blocks.find((b) => b.key === "amPeak");
    expect(amPeriod?.note).toBe("7 – 9 AM");
    expect(amPeak?.fixedWindow).toBeFalsy();
    expect(amPeak?.note).toMatch(/7:/i);
    expect(amPeak?.cols?.TOTAL?.volume).toBeLessThanOrEqual(amPeriod?.cols?.TOTAL?.volume ?? Infinity);
    expect(atrModel.blocks.some((b) => String(b.key).includes("noon"))).toBe(false);
  });

  it("computes peak insights only from hours with data", () => {
    const model = buildBtPeakHoursModel(sampleFile, "AM");
    expect(model.insights.activeHours).toBeGreaterThan(0);
    expect(model.insights.busiest3h).toBeTruthy();
    expect(model.insights.busiest3h.count).toBeGreaterThan(0);
    // Quietest 3h must also be fully covered (no empty overnight zeros).
    expect(model.insights.quietest3h).toBeTruthy();
    expect(model.insights.quietest3h.count).toBeLessThanOrEqual(model.insights.busiest3h.count);
  });
});
