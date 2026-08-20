import { isTrjLargeUpload, MAX_TRJ_DAY_FILE_ENTRIES } from "./analyticsPerformance.js";

function buildCombinedTrjEntry({ runTransId, rows, fileCount = 0, largeUpload = false }) {
  return {
    id: `trj-all-${runTransId || "latest"}`,
    fileName: "All TRJ files",
    kind: "volume",
    rows,
    run_trans_id: runTransId,
    source_trans_id: null,
    ...(largeUpload ? { largeUpload: true, fileCount } : {}),
  };
}

export function buildTrjAnalyticsRows(validationResult) {
  const results = Array.isArray(validationResult?.results) ? validationResult.results : [];
  const runTransId = validationResult?.run_trans_id || null;
  const filesChecked = Number(validationResult?.files_checked) || 0;

  if (validationResult?.analytics_mode === "aggregated") {
    const aggregated = results.find((row) => Array.isArray(row.rows) && row.rows.length > 0);
    if (!aggregated) return [];
    return [
      buildCombinedTrjEntry({
        runTransId,
        rows: aggregated.rows,
        fileCount: filesChecked || results.length,
        largeUpload: true,
      }),
    ];
  }

  const fileRows = results
    .filter((row) => Array.isArray(row.rows) && row.rows.length > 0)
    .map((row, index) => ({
      id: `trj-${row.trans_id || row.file_name || index}`,
      fileName: row.file_name || `TRJ file ${index + 1}`,
      kind: "volume",
      rows: row.rows,
      run_trans_id: runTransId,
      source_trans_id: row.trans_id || null,
    }));

  if (!fileRows.length) return [];

  const largeUpload = isTrjLargeUpload(filesChecked || fileRows.length);
  if (largeUpload) {
    // Never flatMap thousands of per-file row arrays — that exhausts browser memory.
    return [
      buildCombinedTrjEntry({
        runTransId,
        rows: fileRows.length === 1 ? fileRows[0].rows : [],
        fileCount: filesChecked || fileRows.length,
        largeUpload: true,
      }),
    ];
  }

  const allRows = fileRows.flatMap((row) => row.rows || []);

  const dayRows = new Map();
  for (const row of allRows) {
    const match = String(row.interval_start || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) continue;
    const [, year, month, day] = match;
    const key = `${year}-${month}-${day}`;
    if (!dayRows.has(key)) {
      dayRows.set(key, {
        id: `trj-day-${key}`,
        fileName: `${Number(month)}/${Number(day)} files`,
        kind: "volume",
        rows: [],
        run_trans_id: runTransId,
        source_trans_id: null,
      });
    }
    dayRows.get(key).rows.push(row);
  }

  const dayEntries = [...dayRows.values()]
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const includeDayEntries = dayEntries.length <= MAX_TRJ_DAY_FILE_ENTRIES;

  return [
    buildCombinedTrjEntry({ runTransId, rows: allRows }),
    ...(includeDayEntries ? dayEntries : []),
  ];
}
