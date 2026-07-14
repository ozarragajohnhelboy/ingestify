export function exportMcAnalyticsCsv(rows) {
  const csvData = rows
    .map((r) => `${r.interval_start || ""},${r.count_value || 0},${r.movement || ""},${r.lane || ""}`)
    .join("\n");
  const blob = new Blob([`Timestamp,Count,Movement,Lane\n${csvData}`], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `metrocount-export-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
