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
});
