export function buildTrjAnalyticsRows(validationResult) {
  const results = Array.isArray(validationResult?.results) ? validationResult.results : [];
  const runTransId = validationResult?.run_trans_id || null;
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

  const allRows = fileRows.flatMap((row) => row.rows || []);
  if (!allRows.length) return fileRows;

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

  return [
    {
      id: `trj-all-${runTransId || "latest"}`,
      fileName: "All TRJ files",
      kind: "volume",
      rows: allRows,
      run_trans_id: runTransId,
      source_trans_id: null,
    },
    ...[...dayRows.values()].sort((a, b) => String(a.id).localeCompare(String(b.id))),
  ];
}
