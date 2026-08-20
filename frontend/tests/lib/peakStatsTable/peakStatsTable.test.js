import { describe, expect, it } from "vitest";
import {
  buildPeakStatsTable,
  buildPeakBoundSeries,
  buildBtPeakHoursModel,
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
  it("exposes ALL as the first peak-hours time filter option", () => {
    expect(PEAK_STATS_PERIOD_OPTIONS[0]).toEqual({ id: "ALL", label: "All" });
    expect(PEAK_STATS_PERIOD_OPTIONS.map((o) => o.id)).toEqual(["ALL", "AM", "NOON", "PM"]);
  });

  it("filters AM intervals from CSV times", () => {
    const idx = filterIntervalIndexesByPeriod(sampleFile.intervals, "AM");
    expect(idx.length).toBe(12);
    expect(idx[0].label).toContain("06:00");
    expect(idx[idx.length - 1].label).toContain("08:45");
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
      "amPeriod",
      "amPeak",
      "noonPeriod",
      "noonPeak",
      "pmPeriod",
      "pmPeak",
    ]);
    expect(amModel.chartIntervals.length).toBe(12);
    expect(amModel.focusBlockKey).toBe("amPeak");
    expect(amModel.visibleBlocks.map((b) => b.key)).toEqual(["amPeriod", "amPeak"]);
    expect(amModel.legendItems.map(([key]) => key)).toEqual(["amPeriod", "amPeak"]);
    expect(amModel.displayTotal).toBe(amModel.periodTotal);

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
  });
});
