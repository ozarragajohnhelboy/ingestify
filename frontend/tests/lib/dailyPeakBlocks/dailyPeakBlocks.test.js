import { describe, expect, it } from "vitest";
import {
  ATR_DAILY_PEAK_BLOCKS,
  buildDailyPeakLegendPeaks,
  computeDailyPeakBlockCol,
  computeDailyPeakBlockCols,
  DAILY_PEAK_BLOCKS,
  DAILY_PEAK_NO_DATA_NOTE,
  dailyPeakBlocksForMode,
  dailyPeakLegendItemsForPeriod,
  dailyPeakWinsForMinute,
  dailyPeakWinsForSlot,
  filterPeakBlocksByPeriod,
  focusPeakBlockKeyForPeriod,
} from "@/lib/dailyPeakBlocks.js";
import { PEAK_PERIOD_DEFAULTS } from "@/lib/peakStatsTable.js";

describe("dailyPeakBlocks", () => {
  it("defines three periods and three peak-hour blocks", () => {
    expect(DAILY_PEAK_BLOCKS.map((b) => b.key)).toEqual([
      "amPeriod",
      "amPeak",
      "noonPeriod",
      "noonPeak",
      "pmPeriod",
      "pmPeak",
    ]);
    expect(DAILY_PEAK_BLOCKS.filter((b) => b.kind === "period")).toHaveLength(3);
    expect(DAILY_PEAK_BLOCKS.filter((b) => b.kind === "peak")).toHaveLength(3);
    expect(DAILY_PEAK_BLOCKS.find((b) => b.key === "amPeriod")).toMatchObject({
      note: "12 AM – 10 AM",
      start: 0,
      end: 10 * 60,
    });
    expect(DAILY_PEAK_BLOCKS.find((b) => b.key === "noonPeriod")).toMatchObject({
      note: "10 AM – 2 PM",
      start: 10 * 60,
      end: 14 * 60,
    });
    expect(DAILY_PEAK_BLOCKS.find((b) => b.key === "pmPeriod")).toMatchObject({
      note: "2 PM – 12 AM",
      start: 14 * 60,
      end: 24 * 60,
    });
  });

  it("uses rounded block bounds distinct from precise table/chart interval filters", () => {
    expect(PEAK_PERIOD_DEFAULTS.AM.to).toBe(9 * 60 + 45);
    expect(DAILY_PEAK_BLOCKS.find((b) => b.key === "amPeriod")?.end).toBe(10 * 60);
    expect(PEAK_PERIOD_DEFAULTS.NOON.from).toBe(10 * 60);
    expect(PEAK_PERIOD_DEFAULTS.PM.to).toBe(23 * 60 + 45);
    expect(DAILY_PEAK_BLOCKS.find((b) => b.key === "pmPeriod")?.end).toBe(24 * 60);
  });

  it("returns volume only for period blocks", () => {
    const arr = new Array(96).fill(0);
    arr[28] = 10;
    arr[29] = 20;
    const block = DAILY_PEAK_BLOCKS.find((b) => b.key === "amPeriod");
    const col = computeDailyPeakBlockCol(arr, block, { slotMinutes: 15, labels: [] });
    expect(col.volume).toBe(30);
    expect(col.peakHour).toBeNull();
    expect(col.phf).toBeNull();
  });

  it("selects best sliding 60-minute peak hour strictly within period bounds", () => {
    const arr = new Array(96).fill(0);
    // Valid 9:00–10:00 window (slots 36–39) = 400 total.
    for (let s = 36; s <= 39; s += 1) arr[s] = 100;
    // Higher valid 8:45–9:45 window (slots 35–38) should win.
    arr[35] = 150;
    arr[36] = 130;
    arr[37] = 130;
    arr[38] = 130;

    const block = DAILY_PEAK_BLOCKS.find((b) => b.key === "amPeak");
    const col = computeDailyPeakBlockCol(arr, block, {
      slotMinutes: 15,
      labels: arr.map((_, i) => `${Math.floor(i / 4)}:${String((i % 4) * 15).padStart(2, "0")}`),
    });

    expect(col.peakStartMinutes).toBe(8 * 60 + 45);
    expect(col.volume).toBe(540);
    expect(col.peakVolume).toBe(540);
    expect(col.phf).toBeGreaterThan(0);
  });

  it("tags chart wins with full periods and computed peak windows", () => {
    const blocks = DAILY_PEAK_BLOCKS.map((blockDef) => {
      const arr = new Array(96).fill(0);
      if (blockDef.key === "amPeak") {
        for (let s = 28; s < 32; s += 1) arr[s] = 5;
      }
      return {
        ...blockDef,
        startSlot: blockDef.start / 15,
        endSlot: blockDef.end / 15,
        cols: {
          TOTAL: computeDailyPeakBlockCol(arr, blockDef, { slotMinutes: 15, labels: [] }),
        },
      };
    });
    const winsAtSeven = dailyPeakWinsForSlot(28, blocks, 4);
    expect(winsAtSeven).toContain("amPeriod");
    expect(winsAtSeven).toContain("amPeak");
  });

  it("defines ATR blocks without noon and with fixed period windows", () => {
    expect(ATR_DAILY_PEAK_BLOCKS.map((b) => b.key)).toEqual([
      "amPeriod",
      "pmPeriod",
      "amPeak",
      "pmPeak",
    ]);
    expect(ATR_DAILY_PEAK_BLOCKS.every((b) => !String(b.key).includes("noon"))).toBe(true);
    expect(ATR_DAILY_PEAK_BLOCKS.find((b) => b.key === "amPeriod")?.note).toBe("7 – 9 AM");
    expect(ATR_DAILY_PEAK_BLOCKS.find((b) => b.key === "pmPeriod")?.note).toBe("4 – 6 PM");
    expect(ATR_DAILY_PEAK_BLOCKS.find((b) => b.key === "amPeak")?.fixedWindow).toBeUndefined();
    expect(dailyPeakBlocksForMode("atr")).toBe(ATR_DAILY_PEAK_BLOCKS);
    expect(dailyPeakBlocksForMode("tmc")).toBe(DAILY_PEAK_BLOCKS);
  });

  it("finds sliding peak hour within ATR period bounds", () => {
    const arr = new Array(96).fill(0);
    for (let s = 28; s < 32; s += 1) arr[s] = 100; // 7:00–8:00
    arr[35] = 150; // 8:45 boosts 8:45–9:45 window but only 8:45–9:00 fits in 7–9
    const block = ATR_DAILY_PEAK_BLOCKS.find((b) => b.key === "amPeak");
    const { cols, note } = computeDailyPeakBlockCols(
      { TOTAL: arr },
      ["TOTAL"],
      block,
      { slotMinutes: 15, labels: [] },
    );
    expect(note).not.toBe("7 – 9 AM");
    expect(cols.TOTAL.volume).toBeGreaterThan(0);
    expect(cols.TOTAL.phf).toBeGreaterThan(0);
  });

  it("buildDailyPeakLegendPeaks includes period and peak blocks", () => {
    const arr = new Array(96).fill(0);
    for (let s = 28; s < 32; s += 1) arr[s] = 10;
    const blocks = DAILY_PEAK_BLOCKS.map((blockDef) => {
      if (blockDef.kind === "period") {
        const col = computeDailyPeakBlockCol(arr, blockDef, { slotMinutes: 15, labels: [] });
        return {
          key: blockDef.key,
          note: blockDef.note,
          covered: true,
          cols: { TOTAL: col },
        };
      }
      const { cols, note } = computeDailyPeakBlockCols(
        { TOTAL: arr },
        ["TOTAL"],
        blockDef,
        { slotMinutes: 15, labels: [] },
      );
      return {
        key: blockDef.key,
        note,
        covered: true,
        cols,
      };
    });
    const peaks = buildDailyPeakLegendPeaks(blocks, DAILY_PEAK_BLOCKS);
    const amPeriodBlock = blocks.find((b) => b.key === "amPeriod");
    const amPeakBlock = blocks.find((b) => b.key === "amPeak");
    expect(peaks.amPeriod?.hour).toBe("12 AM – 10 AM");
    expect(peaks.amPeriod?.vol).toBe(amPeriodBlock.cols.TOTAL.volume);
    expect(peaks.amPeak?.hour).toBe(amPeakBlock.note);
    expect(peaks.amPeak?.vol).toBe(amPeakBlock.cols.TOTAL.volume);
    expect(peaks.pmPeriod?.hour).toBe("2 PM – 12 AM");
  });

  it("omits uncovered blocks and blocks without volume from legend peaks", () => {
    const blocks = DAILY_PEAK_BLOCKS.map((blockDef) => ({
      key: blockDef.key,
      note: blockDef.key === "noonPeak" ? DAILY_PEAK_NO_DATA_NOTE : blockDef.note,
      covered: blockDef.key !== "noonPeak",
      cols: {
        TOTAL: blockDef.key === "noonPeak"
          ? { volume: null, phf: null, peakHour: null }
          : { volume: 12, phf: null, peakHour: null },
      },
    }));
    const peaks = buildDailyPeakLegendPeaks(blocks, DAILY_PEAK_BLOCKS);
    expect(peaks.noonPeak).toBeNull();
    expect(peaks.amPeriod).toEqual({ hour: "12 AM – 10 AM", vol: 12 });
  });

  it("filters peak blocks and legend items by period", () => {
    const blocks = DAILY_PEAK_BLOCKS.map((blockDef) => ({ key: blockDef.key }));
    expect(filterPeakBlocksByPeriod(blocks, "ALL").map((b) => b.key)).toEqual(
      DAILY_PEAK_BLOCKS.map((b) => b.key),
    );
    expect(filterPeakBlocksByPeriod(blocks, "AM").map((b) => b.key)).toEqual([
      "amPeriod",
      "amPeak",
    ]);
    expect(filterPeakBlocksByPeriod(blocks, "NOON").map((b) => b.key)).toEqual([
      "noonPeriod",
      "noonPeak",
    ]);
    expect(filterPeakBlocksByPeriod(blocks, "PM").map((b) => b.key)).toEqual([
      "pmPeriod",
      "pmPeak",
    ]);
    expect(filterPeakBlocksByPeriod(blocks, "NOON", "atr")).toEqual([]);

    expect(dailyPeakLegendItemsForPeriod("AM").map(([key]) => key)).toEqual([
      "amPeriod",
      "amPeak",
    ]);
    expect(dailyPeakLegendItemsForPeriod("ALL")).toHaveLength(6);
  });

  it("focuses the matching peak block for AM, NOON, and PM filters", () => {
    expect(focusPeakBlockKeyForPeriod("ALL")).toBeNull();
    expect(focusPeakBlockKeyForPeriod("AM")).toBe("amPeak");
    expect(focusPeakBlockKeyForPeriod("NOON")).toBe("noonPeak");
    expect(focusPeakBlockKeyForPeriod("PM")).toBe("pmPeak");
    expect(focusPeakBlockKeyForPeriod("NOON", "atr")).toBeNull();
  });

  it("tags fixed-window peak wins for minute and slot chart helpers", () => {
    const fixedPeak = {
      key: "amPeak",
      kind: "peak",
      fixedWindow: true,
      start: 7 * 60,
      end: 9 * 60,
      startSlot: 28,
      endSlot: 36,
      cols: { TOTAL: {} },
    };
    expect(dailyPeakWinsForMinute(7 * 60 + 15, { amPeak: fixedPeak }, 60)).toEqual(["amPeak"]);
    expect(dailyPeakWinsForSlot(30, [fixedPeak], 4)).toEqual(["amPeak"]);
  });
});
