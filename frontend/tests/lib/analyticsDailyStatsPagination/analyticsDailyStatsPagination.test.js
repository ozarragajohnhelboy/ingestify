import { describe, expect, it } from "vitest";
import {
  clampDailyStatsPage,
  COVERAGE_PAGE_SIZE,
  DAILY_STATS_PAGE_SIZE,
  filterDailyStatisticsByDate,
  paginateCoverageRows,
  paginateDailyStatistics,
} from "@/lib/analyticsDailyStatsPagination.js";

const makeDays = (count) => Array.from({ length: count }, (_, i) => ({
  dayKey: `2025-10-${String(i + 1).padStart(2, "0")}`,
  label: `Day ${i + 1}`,
}));

describe("filterDailyStatisticsByDate", () => {
  const days = makeDays(3);

  it("returns all days when filter is all", () => {
    expect(filterDailyStatisticsByDate(days, "all")).toHaveLength(3);
  });

  it("returns only the selected day", () => {
    expect(filterDailyStatisticsByDate(days, "2025-10-02")).toEqual([days[1]]);
  });

  it("returns empty for invalid input", () => {
    expect(filterDailyStatisticsByDate(null)).toEqual([]);
    expect(filterDailyStatisticsByDate([], "2025-10-01")).toEqual([]);
  });
});

describe("clampDailyStatsPage", () => {
  it("clamps page into range", () => {
    expect(clampDailyStatsPage(-1, 3)).toBe(0);
    expect(clampDailyStatsPage(99, 3)).toBe(2);
    expect(clampDailyStatsPage(1, 3)).toBe(1);
    expect(clampDailyStatsPage(Number.NaN, 3)).toBe(0);
    expect(clampDailyStatsPage(1, 0)).toBe(0);
  });
});

describe("paginateDailyStatistics", () => {
  it("shows all days when fewer than page size", () => {
    const days = makeDays(4);
    const result = paginateDailyStatistics(days, { dateFilter: "all", page: 0 });
    expect(result.visibleDays).toHaveLength(4);
    expect(result.showPagination).toBe(false);
    expect(result.totalPages).toBe(1);
  });

  it("paginates when there are page size or more days", () => {
    const days = makeDays(12);
    const page0 = paginateDailyStatistics(days, { dateFilter: "all", page: 0 });
    expect(page0.visibleDays).toHaveLength(DAILY_STATS_PAGE_SIZE);
    expect(page0.showPagination).toBe(true);
    expect(page0.totalPages).toBe(3);
    expect(page0.rangeLabel).toBe("Days 1–5 of 12");

    const page2 = paginateDailyStatistics(days, { dateFilter: "all", page: 2 });
    expect(page2.visibleDays).toHaveLength(2);
    expect(page2.rangeLabel).toBe("Days 11–12 of 12");
  });

  it("does not paginate when a single date filter is applied", () => {
    const days = makeDays(12);
    const result = paginateDailyStatistics(days, { dateFilter: "2025-10-03", page: 5 });
    expect(result.visibleDays).toEqual([days[2]]);
    expect(result.showPagination).toBe(false);
    expect(result.page).toBe(0);
  });

  it("clamps out-of-range pages", () => {
    const days = makeDays(7);
    const result = paginateDailyStatistics(days, { dateFilter: "all", page: 99 });
    expect(result.page).toBe(1);
    expect(result.visibleDays).toHaveLength(2);
  });

  it("returns empty range labels when no days match", () => {
    const result = paginateDailyStatistics([], { dateFilter: "all", page: 0 });
    expect(result.visibleDays).toEqual([]);
    expect(result.rangeStart).toBe(0);
    expect(result.rangeEnd).toBe(0);
    expect(result.rangeLabel).toBeNull();
  });
});

describe("paginateCoverageRows", () => {
  it("shows all rows when seven days or fewer", () => {
    const rows = makeDays(7);
    const result = paginateCoverageRows(rows, { page: 0 });
    expect(result.visibleRows).toHaveLength(7);
    expect(result.showPagination).toBe(false);
  });

  it("paginates one week per page when more than seven days", () => {
    const rows = makeDays(15);
    const page0 = paginateCoverageRows(rows, { page: 0 });
    expect(page0.visibleRows).toHaveLength(COVERAGE_PAGE_SIZE);
    expect(page0.showPagination).toBe(true);
    expect(page0.totalPages).toBe(3);
    expect(page0.rangeLabel).toBe("Days 1–7 of 15");

    const page1 = paginateCoverageRows(rows, { page: 1 });
    expect(page1.visibleRows).toHaveLength(COVERAGE_PAGE_SIZE);
    expect(page1.rangeLabel).toBe("Days 8–14 of 15");
  });

  it("treats non-array rows as empty", () => {
    const result = paginateCoverageRows(undefined, { page: 0 });
    expect(result.visibleRows).toEqual([]);
    expect(result.showPagination).toBe(false);
    expect(result.rangeLabel).toBeNull();
  });
});
