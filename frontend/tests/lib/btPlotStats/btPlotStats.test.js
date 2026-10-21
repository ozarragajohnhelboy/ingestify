import { describe, expect, it } from "vitest";
import {
  btPlotStatsEnableAnalytics,
  emptyBtPlotStats,
  mergeBtPlotStats,
  summarizeBtPlotFiles,
} from "@/lib/btPlotStats.js";

describe("btPlotStats", () => {
  it("does not treat Locations List or KMZ plots as traffic counts", () => {
    const stats = summarizeBtPlotFiles([
      { object_name: "26-480104_Locations_List.xls", plot_type: "excel", plotted: true, rows_inserted: 4 },
      { object_name: "26-480104_ATR Google Map.kmz", plot_type: "kmz", plotted: true, rows_inserted: 2 },
      { object_name: "cover.pdf", plot_type: null, plotted: false, skipped_reason: "File not eligible for DB plotting" },
    ]);
    expect(stats).toEqual({
      plotted: 2,
      csvPlotted: 0,
      failed: 1,
      failures: [{ object_name: "cover.pdf", reason: "File not eligible for DB plotting" }],
    });
    expect(btPlotStatsEnableAnalytics(stats)).toBe(false);
  });

  it("enables Analytics only after a traffic-count CSV is saved", () => {
    const stats = summarizeBtPlotFiles([
      { object_name: "Flowed/CSV/26-480104 Cars-001.csv", plot_type: "csv", plotted: true, rows_inserted: 96 },
      { object_name: "26-480104_Locations_List.xls", plot_type: "excel", plotted: true, rows_inserted: 2 },
    ]);
    expect(stats.csvPlotted).toBe(1);
    expect(stats.plotted).toBe(2);
    expect(btPlotStatsEnableAnalytics(stats)).toBe(true);
    expect(btPlotStatsEnableAnalytics(emptyBtPlotStats())).toBe(false);
    expect(btPlotStatsEnableAnalytics(null)).toBe(false);
  });

  it("merges csv counts across plot batches", () => {
    const merged = mergeBtPlotStats(
      summarizeBtPlotFiles([
        { object_name: "a.csv", plot_type: "csv", plotted: true },
      ]),
      summarizeBtPlotFiles([
        { object_name: "list.xls", plot_type: "excel", plotted: true },
        { object_name: "b.csv", plot_type: "csv", plotted: false, skipped_reason: "Parse error" },
      ]),
    );
    expect(merged).toEqual({
      plotted: 2,
      csvPlotted: 1,
      failed: 1,
      failures: [{ object_name: "b.csv", reason: "Parse error" }],
    });
  });
});
