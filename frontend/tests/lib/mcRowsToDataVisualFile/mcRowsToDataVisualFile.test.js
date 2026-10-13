import { describe, expect, it } from "vitest";
import { mcRowsToDataVisualFile } from "@/lib/mcRowsToDataVisualFile.js";
import { buildPeakStatsTable } from "@/lib/peakStatsTable.js";

describe("mcRowsToDataVisualFile", () => {
  it("builds intervals and movement series for PeakStatsTable", () => {
    const file = mcRowsToDataVisualFile([
      { interval_start: "2026-01-02T08:00:00", movement: "NT", count_value: 10 },
      { interval_start: "2026-01-02T08:15:00", movement: "ST", count_value: 5 },
      { interval_start: "2026-01-02T08:00:00", movement: "ST", count_value: 2 },
    ]);
    expect(file.intervals.length).toBe(2);
    expect(file.series.NT.values[0]).toBe(10);
    expect(file.series.ST.values[0]).toBe(2);
    expect(file.series.ST.values[1]).toBe(5);

    const table = buildPeakStatsTable(file, "ALL");
    expect(table.intervalRows.length).toBe(2);
    expect(table.grandTotal).toBe(17);
  });

  it("keeps channel volume when movement was not stored", () => {
    const file = mcRowsToDataVisualFile([
      { interval_start: "2026-06-01T11:00:00+00:00", lane: "1", count_value: 21 },
      { interval_start: "2026-06-01T11:00:00+00:00", lane: "2", count_value: 14 },
      { interval_start: "2026-06-01T11:15:00+00:00", count_value: 9 },
    ]);
    expect(file.series.CH_1.values[0]).toBe(21);
    expect(file.series.CH_2.values[0]).toBe(14);
    expect(file.series.VOLUME.values[1]).toBe(9);

    const table = buildPeakStatsTable(file, "ALL");
    expect(table.grandTotal).toBe(44);
  });
});
