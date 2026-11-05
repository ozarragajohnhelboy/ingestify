import { describe, expect, it } from "vitest";
import { filterAnalyticsRows } from "../../../src/lib/analyticsPerformance.js";
import { computeTrjPeakInterval, trjPeakCardLabel } from "../../../src/lib/trjPeakStats.js";

describe("TRJ peak interval statistics", () => {
  it("uses only rows that pass the selected date filter", () => {
    const rows = [
      { interval_start: "2026-10-14T08:00:00", count_value: 500 },
      { interval_start: "2026-10-15T08:00:00", count_value: 20 },
      { interval_start: "2026-10-15T08:15:00", count_value: 30 },
      { interval_start: "2026-10-16T09:00:00", count_value: 80 },
    ];
    const filtered = filterAnalyticsRows(rows, { dateFilter: "2026-10-15" });

    expect(computeTrjPeakInterval(filtered, 15)).toEqual(["2026-10-15T08:15:00", 30]);
  });

  it("groups peak volume by the selected interval", () => {
    const rows = [
      { interval_start: "2026-10-15T08:00:00", count_value: 40 },
      { interval_start: "2026-10-15T08:15:00", count_value: 40 },
      { interval_start: "2026-10-15T09:00:00", count_value: 70 },
    ];

    expect(computeTrjPeakInterval(rows, 15)).toEqual(["2026-10-15T09:00:00", 70]);
    expect(computeTrjPeakInterval(rows, 60)).toEqual(["2026-10-15T08:00:00", 80]);
  });

  it("reports the peak day and labels a Daily interval as Peak Day", () => {
    const rows = [
      { interval_start: "2026-10-14T08:00:00", count_value: 40 },
      { interval_start: "2026-10-14T09:00:00", count_value: 40 },
      { interval_start: "2026-10-15T08:00:00", count_value: 70 },
    ];

    expect(computeTrjPeakInterval(rows, 1440)).toEqual(["2026-10-14T00:00:00", 80]);
    expect(trjPeakCardLabel(1440)).toBe("Peak Day");
    expect(trjPeakCardLabel(60)).toBe("Peak Hour");
  });
});
