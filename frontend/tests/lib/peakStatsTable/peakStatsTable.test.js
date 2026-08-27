import { describe, expect, it } from "vitest";
import {
  buildPeakStatsTable,
  buildPeakBoundSeries,
  buildBtPeakHoursModel,
  buildPeakStatsGroups,
  formatIntervalGranularityLabel,
  resolveActiveMovements,
  computeBtPeakBlockCols,
  computePeakHourWindow,
  filterIntervalIndexesByPeriod,
  filterRowsByPeakChartPeriod,
  groupMovementsNsew,
  PEAK_PERIOD_DEFAULTS,
  PEAK_CHART_PERIOD_DEFAULTS,
  PEAK_STATS_PERIOD_OPTIONS,
} from "@/lib/peakStatsTable.js";
import { DAILY_PEAK_BLOCKS } from "@/lib/dailyPeakBlocks.js";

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
  it("exposes ALL as the first peak-hours time filter option", () => {
    expect(PEAK_STATS_PERIOD_OPTIONS[0]).toEqual({ id: "ALL", label: "All" });
    expect(PEAK_STATS_PERIOD_OPTIONS.map((o) => o.id)).toEqual(["ALL", "AM", "NOON", "PM"]);
  });

  it("filters AM intervals from CSV times", () => {
    const idx = filterIntervalIndexesByPeriod(intervals, "AM");
    expect(idx).toHaveLength(12);
    expect(idx[0].label).toContain("06:00");
    expect(idx[11].label).toContain("08:45");
  });

  it("returns all intervals when ALL period is selected", () => {
    const idx = filterIntervalIndexesByPeriod(sampleFile.intervals, "ALL");
    expect(idx.length).toBe(sampleFile.intervals.length);
    expect(idx.map(({ label }) => label)).toEqual(sampleFile.intervals);
  });

  it("builds peak stats table for all time ranges when ALL is selected", () => {
    const table = buildPeakStatsTable(sampleFile, "ALL");
    expect(table.periodId).toBe("ALL");
    expect(table.intervalRows.length).toBe(sampleFile.intervals.length);
    expect(table.grandTotal).toBeGreaterThan(
      buildPeakStatsTable(sampleFile, "AM").grandTotal,
    );
  });

  it("uses shared peak period windows for tables and charts only", () => {
    expect(PEAK_PERIOD_DEFAULTS).toBe(PEAK_CHART_PERIOD_DEFAULTS);
    expect(PEAK_PERIOD_DEFAULTS.AM).toEqual({ from: 0, to: 585 });
    expect(PEAK_PERIOD_DEFAULTS.NOON).toEqual({ from: 600, to: 825 });
    expect(PEAK_PERIOD_DEFAULTS.PM).toEqual({ from: 840, to: 1425 });

    const rows = [
      { label: "01/01/2024 09:45", minutes: 585, rowTotal: 1 },
      { label: "01/01/2024 10:00", minutes: 600, rowTotal: 2 },
      { label: "01/01/2024 10:15", minutes: 615, rowTotal: 3 },
      { label: "01/01/2024 13:45", minutes: 825, rowTotal: 4 },
      { label: "01/01/2024 14:00", minutes: 840, rowTotal: 5 },
      { label: "01/01/2024 23:45", minutes: 1425, rowTotal: 6 },
      { label: "01/02/2024 00:00", minutes: 0, rowTotal: 7 },
    ];

    expect(filterRowsByPeakChartPeriod(rows, "AM").map((r) => r.minutes)).toEqual([585, 0]);
    expect(filterRowsByPeakChartPeriod(rows, "NOON").map((r) => r.minutes)).toEqual([600, 615, 825]);
    expect(filterRowsByPeakChartPeriod(rows, "PM").map((r) => r.minutes)).toEqual([840, 1425]);

    const fileWithTenAm = {
      ...sampleFile,
      intervals: [...sampleFile.intervals, "01/01/2024 10:00"],
      series: Object.fromEntries(
        Object.entries(sampleFile.series).map(([code, s]) => ({
          [code]: { values: [...s.values, 99] },
        })),
      ),
    };
    const amTable = buildPeakStatsTable(fileWithTenAm, "AM");
    const amModel = buildBtPeakHoursModel(fileWithTenAm, "AM");
    expect(amTable.intervalRows.length).toBe(12);
    expect(amModel.chartIntervals.length).toBe(12);
  });

  it("keeps user-facing block labels while tables use precise interval cutoffs", () => {
    expect(DAILY_PEAK_BLOCKS.find((b) => b.key === "amPeriod")?.note).toBe("12 AM – 10 AM");
    expect(DAILY_PEAK_BLOCKS.find((b) => b.key === "noonPeriod")?.note).toBe("10 AM – 2 PM");
    expect(DAILY_PEAK_BLOCKS.find((b) => b.key === "pmPeriod")?.note).toBe("2 PM – 12 AM");

    const fileWithTenAm = {
      ...sampleFile,
      intervals: [...sampleFile.intervals, "01/01/2024 10:00"],
      series: Object.fromEntries(
        Object.entries(sampleFile.series).map(([code, s]) => ({
          [code]: { values: [...s.values, 99] },
        })),
      ),
    };
    const amModel = buildBtPeakHoursModel(fileWithTenAm, "AM");
    expect(amModel.blocks.find((b) => b.key === "amPeriod")?.note).toBe("12 AM – 10 AM");
    expect(amModel.chartIntervals.some((it) => String(it.fullLabel).includes("10:00"))).toBe(false);
    expect(amModel.visibleBlocks.map((b) => b.key)).toEqual(["amPeriod", "amPeak"]);
  });

  it("filters NOON and PM chart intervals to precise period windows", () => {
    const noonFile = {
      intervals: [
        "01/01/2024 09:45",
        "01/01/2024 10:00",
        "01/01/2024 13:45",
        "01/01/2024 14:00",
      ],
      series: {
        NL: { values: [1, 2, 3, 4] },
      },
    };
    const noonModel = buildBtPeakHoursModel(noonFile, "NOON");
    expect(noonModel.chartIntervals.map((it) => it.fullLabel)).toEqual([
      "01/01/2024 10:00",
      "01/01/2024 13:45",
    ]);
    expect(noonModel.visibleBlocks.map((b) => b.key)).toEqual(["noonPeriod", "noonPeak"]);

    const pmModel = buildBtPeakHoursModel(sampleFile, "PM");
    expect(pmModel.chartIntervals.map((it) => it.fullLabel)).toEqual([
      "01/01/2024 16:00",
      "01/01/2024 16:15",
    ]);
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

  it("prefers latest tied peak hour and windows aligned to interval rows", () => {
    const tiedRows = [
      { label: "01/01/2024 08:00", rowTotal: 10 },
      { label: "01/01/2024 08:15", rowTotal: 10 },
      { label: "01/01/2024 08:30", rowTotal: 10 },
      { label: "01/01/2024 08:45", rowTotal: 10 },
      { label: "01/01/2024 09:00", rowTotal: 10 },
      { label: "01/01/2024 09:15", rowTotal: 10 },
      { label: "01/01/2024 09:30", rowTotal: 10 },
      { label: "01/01/2024 09:45", rowTotal: 10 },
    ];
    const tiedPeak = computePeakHourWindow(tiedRows, 15);
    expect(tiedPeak.volume).toBe(40);
    expect(tiedPeak.label).toMatch(/9:00 am/i);
    expect(tiedPeak.label).toMatch(/10:00 am/i);

    const sparseBikeFile = {
      intervals: [
        "4/28/2026 7:00", "4/28/2026 7:15", "4/28/2026 7:30", "4/28/2026 7:45",
        "4/28/2026 8:00", "4/28/2026 8:15", "4/28/2026 8:30", "4/28/2026 8:45",
        "4/28/2026 16:00", "4/28/2026 16:15", "4/28/2026 16:30", "4/28/2026 16:45",
      ],
      series: {
        WR: { values: [0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0] },
        SL: { values: [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0] },
        ET: { values: [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0] },
        NR: { values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0] },
      },
    };
    const amPeak = buildBtPeakHoursModel(sparseBikeFile, "AM").blocks.find((b) => b.key === "amPeak");
    const pmPeak = buildBtPeakHoursModel(sparseBikeFile, "PM").blocks.find((b) => b.key === "pmPeak");
    expect(amPeak?.cols?.TOTAL?.volume).toBe(1);
    expect(amPeak?.peakStartMinutes).toBe(8 * 60);
    expect(amPeak?.note).toMatch(/8 AM/i);
    expect(amPeak?.note).toMatch(/9 AM/i);
    expect(amPeak?.note).not.toMatch(/9:15 AM/i);
    expect(pmPeak?.cols?.TOTAL?.volume).toBe(4);
    expect(pmPeak?.peakStartMinutes).toBe(16 * 60);
  });

  it("builds per-bound interval series for line graph", () => {
    const table = buildPeakStatsTable(sampleFile, "AM");
    const chart = buildPeakBoundSeries(table);
    expect(chart.intervals).toHaveLength(12);
    expect(chart.bounds.map((b) => b.id)).toEqual(["NB", "SB", "TOTAL"]);
    expect(chart.bounds[0].values[6]).toBe(18);
    expect(buildPeakBoundSeries({ intervalRows: [] }).bounds).toEqual([]);
  });

  it("maps non-TMC movement codes to cardinal directions by first letter", () => {
    expect(buildPeakStatsGroups(["ENB"]).map((g) => g.id)).toEqual(["EB"]);
    expect(buildPeakStatsGroups(["NEB", "SWB"]).map((g) => g.id)).toEqual(["NB", "SB"]);
  });

  it("groups movements NSEW with direction headers and first-letter fallback", () => {
    const { groups, ordered } = groupMovementsNsew(["EL", "WT", "NL", "ST", "NT", "SL", "NEB", "ENB"]);
    expect(ordered).toEqual(["NL", "NT", "NEB", "SL", "ST", "EL", "ENB", "WT"]);
    expect(groups.find((g) => g.id === "NB")?.options.map((o) => o.value)).toEqual(["NL", "NT", "NEB"]);
    expect(groups.find((g) => g.id === "EB")?.options.map((o) => o.value)).toEqual(["EL", "ENB"]);
    expect(groups.some((g) => g.id === "OTHER")).toBe(false);
    expect(groups[0].options.map((o) => o.value)).toEqual(["NL", "NT", "NEB"]);
  });

  it("builds full-day peak hours model with AM/Noon/PM blocks and PHF on peaks only", () => {
    const allModel = buildBtPeakHoursModel(sampleFile, "ALL");
    expect(allModel.hasIntervals).toBe(true);
    expect(allModel.focusBlockKey).toBeNull();
    expect(allModel.chartIntervals.length).toBe(14);
    expect(allModel.periodIntervalCount).toBe(14);
    expect(allModel.periodTotal).toBe(allModel.dailyTotal);
    expect(allModel.visibleBlocks.map((b) => b.key)).toEqual([
      "amPeriod",
      "amPeak",
      "noonPeriod",
      "noonPeak",
      "pmPeriod",
      "pmPeak",
    ]);
    expect(allModel.legendItems).toHaveLength(6);
    expect(allModel.displayTotal).toBe(allModel.dailyTotal);

    const amModel = buildBtPeakHoursModel(sampleFile, "AM");
    expect(amModel.hasIntervals).toBe(true);
    expect(amModel.blocks.map((b) => b.key)).toEqual([
      "amPeriod", "amPeak", "noonPeriod", "noonPeak", "pmPeriod", "pmPeak",
    ]);
    expect(amModel.chartIntervals).toHaveLength(12);
    expect(amModel.focusBlockKey).toBe("amPeak");
    expect(amModel.visibleBlocks.map((b) => b.key)).toEqual(["amPeriod", "amPeak"]);
    expect(amModel.legendItems.map(([key]) => key)).toEqual(["amPeriod", "amPeak"]);
    expect(amModel.displayTotal).toBe(amModel.periodTotal);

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
    expect(pmModel.visibleBlocks.map((b) => b.key)).toEqual(["pmPeriod", "pmPeak"]);
    expect(pmModel.legendItems.map(([key]) => key)).toEqual(["pmPeriod", "pmPeak"]);
    expect(pmModel.displayTotal).toBe(pmModel.periodTotal);
    expect(pmModel.blocks.find((b) => b.key === "pmPeak")?.cols?.SB?.peakHour).toBeNull();
    expect(pmModel.chartIntervals.length).toBe(2);
    expect(pmModel.chartIntervals.every((it) => it.wins.every((w) => w.startsWith("pm")))).toBe(true);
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
    expect(buildPeakStatsGroups(resolveActiveMovements(peds)).map((g) => g.id)).toEqual(["NB", "SB"]);
    expect(buildPeakStatsTable(peds, "AM").grandTotal).toBeGreaterThan(0);
    expect(buildBtPeakHoursModel(peds, "AM").cols).toEqual(["NB", "SB", "TOTAL"]);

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
    expect(buildPeakStatsGroups(resolveActiveMovements(mixed)).map((g) => g.id)).toEqual(["NB"]);
    expect(buildBtPeakHoursModel(mixed, "AM").cols).toEqual(["NB", "TOTAL"]);

    expect(buildPeakStatsTable(sampleFile, "AM", "2024-01-01").intervalRows.length).toBeGreaterThan(0);
    expect(buildPeakStatsTable(sampleFile, "AM", "all", [0]).intervalRows).toEqual([]);
    expect(buildPeakStatsTable(sampleFile, "PM").intervalRows).toHaveLength(2);
    expect(buildBtPeakHoursModel(sampleFile, "AM", "2024-01-01").chartIntervals.length).toBeGreaterThan(0);
    expect(buildBtPeakHoursModel(sampleFile, "AM", "all", [0]).chartIntervals).toEqual([]);
    expect(resolveActiveMovements({ movements: ["NL", "NL", ""], series: { NL: { values: [1] } } })).toEqual(["NL"]);
    expect(formatIntervalGranularityLabel(1)).toBe("1-min");
    expect(formatIntervalGranularityLabel(30)).toBe("30-min");
  });

  it("filters peak hours model by weekday selection", () => {
    const multiDayFile = {
      intervals: ["01/01/2024 06:00", "01/07/2024 06:00"],
      series: { NL: { values: [10, 20] } },
    };
    const mondayOnly = buildBtPeakHoursModel(multiDayFile, "ALL", "all", [1]);
    expect(mondayOnly.chartIntervals).toHaveLength(1);
    expect(mondayOnly.chartIntervals[0].total).toBe(10);
  });

  it("computes fixed-window peak block columns separately from sliding TMC peaks", () => {
    const intervalRows = [
      { label: "01/01/2024 07:00", index: 0, minutes: 420, rowTotal: 10, cells: { NL: 10 } },
      { label: "01/01/2024 07:15", index: 1, minutes: 435, rowTotal: 20, cells: { NL: 20 } },
      { label: "01/01/2024 07:30", index: 2, minutes: 450, rowTotal: 30, cells: { NL: 30 } },
      { label: "01/01/2024 07:45", index: 3, minutes: 465, rowTotal: 40, cells: { NL: 40 } },
    ];
    const groups = [{
      id: "NB",
      movements: [{ code: "NL" }],
    }];
    const fixed = computeBtPeakBlockCols(
      intervalRows,
      groups,
      ["NB", "TOTAL"],
      {
        key: "amPeak",
        kind: "peak",
        fixedWindow: true,
        start: 0,
        end: 10 * 60,
        note: "12 AM – 10 AM",
      },
      15,
    );
    expect(fixed.covered).toBe(true);
    expect(fixed.cols.TOTAL.volume).toBe(100);
    expect(fixed.cols.TOTAL.peakVolume).toBeGreaterThan(0);
    expect(fixed.cols.TOTAL.phf).toBeGreaterThan(0);
    expect(fixed.note).toBe("12 AM – 10 AM");

    const empty = computeBtPeakBlockCols(
      intervalRows,
      groups,
      ["TOTAL"],
      {
        key: "noonPeak",
        kind: "peak",
        fixedWindow: true,
        start: 10 * 60,
        end: 14 * 60,
        note: "10 AM – 2 PM",
      },
      15,
    );
    expect(empty.covered).toBe(false);
    expect(empty.note).toBe("N/A");
  });
});
