/** Max days rendered at once in Statistics-per-Day (peak hours). */
export const DAILY_STATS_PAGE_SIZE = 5;

/** One week per page in Data Quality interval coverage. */
export const COVERAGE_PAGE_SIZE = 7;

/**
 * Restrict daily stats to a single calendar day when the date filter is set.
 */
export function filterDailyStatisticsByDate(dailyStatistics, dateFilter = "all") {
  if (!Array.isArray(dailyStatistics) || !dailyStatistics.length) return [];
  if (dateFilter && dateFilter !== "all") {
    return dailyStatistics.filter((day) => day.dayKey === dateFilter);
  }
  return dailyStatistics;
}

export function clampDailyStatsPage(page, totalPages) {
  const total = Math.max(1, Number(totalPages) || 1);
  if (!Number.isFinite(page)) return 0;
  return Math.min(Math.max(0, Math.round(page)), total - 1);
}

/**
 * Slice daily statistics for paginated rendering.
 * Pagination applies only when dateFilter is "all" and there are pageSize+ days.
 */
export function paginateDailyStatistics(
  dailyStatistics,
  { dateFilter = "all", page = 0, pageSize = DAILY_STATS_PAGE_SIZE } = {},
) {
  const filtered = filterDailyStatisticsByDate(dailyStatistics, dateFilter);
  const totalDays = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalDays / pageSize));
  const safePage = clampDailyStatsPage(page, totalPages);
  const showPagination = dateFilter === "all" && totalDays >= pageSize;
  const start = showPagination ? safePage * pageSize : 0;
  const end = showPagination ? Math.min(start + pageSize, totalDays) : totalDays;
  const visibleDays = filtered.slice(start, end);

  return {
    visibleDays,
    filteredDays: filtered,
    page: safePage,
    totalPages,
    totalDays,
    showPagination,
    rangeStart: totalDays > 0 ? start + 1 : 0,
    rangeEnd: end,
    rangeLabel: showPagination
      ? `Days ${start + 1}–${end} of ${totalDays}`
      : null,
  };
}

/** Paginate interval-coverage day rows (one week per page when > 7 days). */
export function paginateCoverageRows(rows, { page = 0, pageSize = COVERAGE_PAGE_SIZE } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const totalDays = list.length;
  const totalPages = Math.max(1, Math.ceil(totalDays / pageSize));
  const safePage = clampDailyStatsPage(page, totalPages);
  const showPagination = totalDays > pageSize;
  const start = showPagination ? safePage * pageSize : 0;
  const end = showPagination ? Math.min(start + pageSize, totalDays) : totalDays;
  return {
    visibleRows: list.slice(start, end),
    page: safePage,
    totalPages,
    showPagination,
    rangeLabel: showPagination ? `Days ${start + 1}–${end} of ${totalDays}` : null,
  };
}
