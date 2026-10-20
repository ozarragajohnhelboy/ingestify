/** Plot totals for one BT upload. csvPlotted counts traffic-count CSVs only. */
export function emptyBtPlotStats() {
  return { plotted: 0, csvPlotted: 0, failed: 0, failures: [] };
}

/**
 * Tally one bulk-plot response.
 * Locations List (excel) and KMZ plots are not traffic counts.
 * @param {object[] | null | undefined} files
 */
export function summarizeBtPlotFiles(files) {
  const stats = emptyBtPlotStats();
  for (const row of Array.isArray(files) ? files : []) {
    if (row?.plotted) {
      stats.plotted += 1;
      if (row.plot_type === "csv") stats.csvPlotted += 1;
    } else {
      stats.failed += 1;
      if (row?.skipped_reason) {
        stats.failures.push({
          object_name: row.object_name,
          reason: row.skipped_reason,
        });
      }
    }
  }
  return stats;
}

/** @param {object | null | undefined} acc @param {object | null | undefined} part */
export function mergeBtPlotStats(acc, part) {
  return {
    plotted: Number(acc?.plotted || 0) + Number(part?.plotted || 0),
    csvPlotted: Number(acc?.csvPlotted || 0) + Number(part?.csvPlotted || 0),
    failed: Number(acc?.failed || 0) + Number(part?.failed || 0),
    failures: [...(acc?.failures || []), ...(part?.failures || [])],
  };
}

/**
 * Analytics stays disabled unless a traffic-count CSV was saved.
 * A Locations List or KMZ plot alone does not count.
 * @param {{ csvPlotted?: number } | null | undefined} stats
 */
export function btPlotStatsEnableAnalytics(stats) {
  return Number(stats?.csvPlotted || 0) > 0;
}
