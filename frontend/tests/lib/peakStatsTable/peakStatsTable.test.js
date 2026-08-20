import { describe, expect, it } from "vitest";
import {
  buildPeakStatsTable,
  buildPeakBoundSeries,
  buildBtPeakHoursModel,
  buildPeakStatsGroups,
  computePeakHourWindow,
  filterIntervalIndexesByPeriod,
  formatIntervalGranularityLabel,
  groupMovementsNsew,
  resolveActiveMovements,
} from "@/lib/peakStatsTable.js";

const intervals = [
  "01/01/2024 06:00", "01/01/2024 06:15", "01/01/2024 06:30", "01/01/2024 06:45",
  "01/01/2024 07:00", "01/01/2024 07:15", "01/01/2024 07:30", "01/01/2024 07:45",
  "01/01/2024 08:00", "01/01/2024 08:15", "01/01/2024 08:30", "01/01/2024 08:45",
  "01/01/2024 16:00", "01/01/2024 16:15",
];
const amIntervals = intervals.slice(0, 12);
const fill = (n, tail = 0) => Array.from({ length: 12 }, (_, i) => (i < n ? i + 1 : tail));

const sampleFile = {
  intervals,
  movements: ["NL", "NT", "SL", "ST"],
  series: {
    NL: { values: [1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 2, 1, 0, 0] },
    NT: { values: [1, 1, 1, 1, 1, 1, 8, 8, 8, 8, 1, 1, 0, 0] },
    SL: { values: [2, 2, 2, 2, 2, 2, 5, 5, 5, 5, 2, 2, 1, 1] },
    ST: { values: [0, 0, 0, 0, 0, 0, 4, 4, 4, 4, 0, 0, 1, 1] },
  },
};

describe("peakStatsTable", () => {
  it("filters AM intervals from CSV times", () => {
    const idx = filterIntervalIndexesByPeriod(intervals, "AM");
    expect(idx).toHaveLength(12);
    expect(idx[0].label).toContain("06:00");
    expect(idx[11].label).toContain("08:45");
  });

  it("computes peak hour as best 4-interval running total", () => {
    const table = buildPeakStatsTable(sampleFile, "AM");
    expect(table.intervalRows).toHaveLength(12);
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

  it("finds max 4-interval window and labels a full hour", () => {
    const rows = [
      { rowTotal: 10 }, { rowTotal: 10 }, { rowTotal: 50 }, { rowTotal: 50 },
      { rowTotal: 50 }, { rowTotal: 50 }, { rowTotal: 5 },
    ];
    expect(computePeakHourWindow(rows).volume).toBe(200);
    expect(computePeakHourWindow([], 15).label).toBe("—");

    const labeled = [
      { label: "01/01/2024 07:15", rowTotal: 362 },
      { label: "01/01/2024 07:30", rowTotal: 324 },
      { label: "01/01/2024 07:45", rowTotal: 236 },
      { label: "01/01/2024 08:00", rowTotal: 227 },
      { label: "01/01/2024 08:15", rowTotal: 239 },
    ];
    const peak = computePeakHourWindow(labeled, 15);
    expect(peak.volume).toBe(1149);
    expect(peak.label).toMatch(/7:15 am/i);
    expect(peak.label).toMatch(/8:15 am/i);
  });

  it("builds per-bound interval series for line graph", () => {
    const table = buildPeakStatsTable(sampleFile, "AM");
    const chart = buildPeakBoundSeries(table);
    expect(chart.intervals).toHaveLength(12);
    expect(chart.bounds.map((b) => b.id)).toEqual(["NB", "SB", "TOTAL"]);
    expect(chart.bounds[0].values[6]).toBe(18);
    expect(buildPeakBoundSeries({ intervalRows: [] }).bounds).toEqual([]);
  });

  it("groups movements NSEW with direction headers and other columns", () => {
    const { groups, ordered } = groupMovementsNsew(["EL", "WT", "NL", "ST", "NT", "SL", "NEB"]);
    expect(ordered).toEqual(["NL", "NT", "SL", "ST", "EL", "WT", "NEB"]);
    expect(groups.at(-1).id).toBe("OTHER");
    expect(groups[0].options.map((o) => o.value)).toEqual(["NL", "NT"]);
  });

  it("builds full-day peak hours model with AM/Noon/PM blocks and PHF on peaks only", () => {
    const amModel = buildBtPeakHoursModel(sampleFile, "AM");
    expect(amModel.hasIntervals).toBe(true);
    expect(amModel.blocks.map((b) => b.key)).toEqual([
      "amPeriod", "amPeak", "noonPeriod", "noonPeak", "pmPeriod", "pmPeak",
    ]);
    expect(amModel.chartIntervals).toHaveLength(14);
    expect(amModel.focusBlockKey).toBe("amPeak");

    const amPeriod = amModel.blocks.find((b) => b.key === "amPeriod");
    const amPeak = amModel.blocks.find((b) => b.key === "amPeak");
    expect(amPeriod?.cols?.TOTAL?.phf).toBeNull();
    expect(amPeak?.covered).toBe(true);
    expect(amPeak?.note).toMatch(/7:30 AM/i);
    expect(amPeak?.cols?.TOTAL?.volume).toBe(114);
    expect(amPeak?.cols?.TOTAL?.phf).toBeGreaterThan(0);
    expect(amModel.chartIntervals.filter((it) => it.wins.includes("amPeak"))).toHaveLength(4);

    const pmModel = buildBtPeakHoursModel(sampleFile, "PM");
    expect(pmModel.focusBlockKey).toBe("pmPeak");
    expect(pmModel.blocks.find((b) => b.key === "pmPeak")?.cols?.SB?.peakHour).toBeNull();
  });

  it("builds ATR peak hours model with fixed periods and sliding peaks", () => {
    const atrModel = buildBtPeakHoursModel(sampleFile, "AM", "all", [0, 1, 2, 3, 4, 5, 6], "atr");
    expect(atrModel.peakMode).toBe("atr");
    expect(atrModel.blocks.map((b) => b.key)).toEqual(["amPeriod", "pmPeriod", "amPeak", "pmPeak"]);
    const amPeriod = atrModel.blocks.find((b) => b.key === "amPeriod");
    const amPeak = atrModel.blocks.find((b) => b.key === "amPeak");
    expect(amPeriod?.note).toBe("7 – 9 AM");
    expect(amPeak?.cols?.TOTAL?.volume).toBeLessThanOrEqual(amPeriod?.cols?.TOTAL?.volume ?? Infinity);
  });

  it("computes peak insights only from hours with data", () => {
    const model = buildBtPeakHoursModel(sampleFile, "AM");
    expect(model.insights.activeHours).toBeGreaterThan(0);
    expect(model.insights.busiest3h).toBeTruthy();
    expect(model.insights.quietest3h.count).toBeLessThanOrEqual(model.insights.busiest3h.count);
  });

  it("uses class-file columns like heat map (peds + synchro bikes)", () => {
    const peds = {
      movements: ["NEB", "NWB", "SEB", "SWB"],
      intervals,
      series: {
        NEB: { values: fill(6, 10).concat([0, 0]) },
        NWB: { values: fill(6, 6).concat([0, 0]) },
        SEB: { values: fill(6, 3).concat([0, 0]) },
        SWB: { values: fill(6, 2).concat([0, 0]) },
      },
    };
    expect(resolveActiveMovements(peds)).toEqual(["NEB", "NWB", "SEB", "SWB"]);
    expect(buildPeakStatsGroups(resolveActiveMovements(peds))[0].id).toBe("OTHER");
    expect(buildPeakStatsTable(peds, "AM").grandTotal).toBeGreaterThan(0);
    expect(buildBtPeakHoursModel(peds, "AM").cols).toEqual(["NEB", "NWB", "SEB", "SWB", "TOTAL"]);

    const bike = {
      movements: ["NBL", "NBT", "NBR", "SBL", "SBT"],
      intervals,
      series: {
        NBL: { values: sampleFile.series.NL.values },
        NBT: { values: sampleFile.series.NT.values },
        NBR: { values: sampleFile.series.ST.values },
        SBL: { values: sampleFile.series.SL.values },
        SBT: { values: sampleFile.series.ST.values },
      },
    };
    expect(buildPeakStatsGroups(resolveActiveMovements(bike)).map((g) => g.id)).toEqual(["NB", "SB"]);
    expect(buildBtPeakHoursModel(bike, "AM").cols).toEqual(["NB", "SB", "TOTAL"]);
  });

  it("maps extra-leg and mixed columns; honors date/weekday filters", () => {
    const mixed = {
      movements: ["NL", "NEB", "NL2"],
      intervals: amIntervals,
      series: {
        NL: { values: fill(12, 2) },
        NEB: { values: fill(12, 1) },
        NL2: { values: fill(12, 3) },
      },
    };
    expect(buildPeakStatsGroups(["NL2"])[0].id).toBe("NB");
    expect(buildPeakStatsGroups(resolveActiveMovements(mixed)).map((g) => g.id)).toEqual(["NB", "OTHER"]);
    expect(buildBtPeakHoursModel(mixed, "AM").cols).toEqual(["NB", "OTHER", "TOTAL"]);

    expect(buildPeakStatsTable(sampleFile, "AM", "2024-01-01").intervalRows.length).toBeGreaterThan(0);
    expect(buildPeakStatsTable(sampleFile, "AM", "all", [0]).intervalRows).toEqual([]);
    expect(buildPeakStatsTable(sampleFile, "PM").intervalRows).toHaveLength(2);
    expect(buildBtPeakHoursModel(sampleFile, "AM", "2024-01-01").chartIntervals.length).toBeGreaterThan(0);
    expect(buildBtPeakHoursModel(sampleFile, "AM", "all", [0]).chartIntervals).toEqual([]);
    expect(resolveActiveMovements({ movements: ["NL", "NL", ""], series: { NL: { values: [1] } } })).toEqual(["NL"]);
    expect(formatIntervalGranularityLabel(1)).toBe("1-min");
    expect(formatIntervalGranularityLabel(30)).toBe("30-min");
  });
});
