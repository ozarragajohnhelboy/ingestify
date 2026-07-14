/** BT DB Check issue categories — same data as backend validate-job-trans. */
export const BT_ISSUE_SECTIONS = [
  {
    key: "empty_cells",
    label: "Empty count cells",
    detail: (item) => `${linePrefix(item)}${item.time} · ${item.column}`,
  },
  {
    key: "decimal_count_cells",
    label: "Decimal count cells",
    detail: (item) =>
      `${linePrefix(item)}${item.time} · ${item.column} = "${item.value}" (must be whole number)`,
  },
  {
    key: "negative_count_cells",
    label: "Negative count cells",
    detail: (item) =>
      `${linePrefix(item)}${item.time} · ${item.column} = "${item.value}" (saved to database)`,
  },
  {
    key: "invalid_numeric_cells",
    label: "Non-numeric count cells",
    detail: (item) => `${linePrefix(item)}${item.time} · ${item.column} = "${item.value}"`,
  },
  {
    key: "invalid_time_rows",
    label: "Invalid TIME / date format (skipped rows)",
    detail: (item) =>
      `${linePrefix(item)}TIME = "${item.time}" (not plotted; fix format and re-upload)`,
  },
  {
    key: "unknown_columns",
    label: "Unknown / extra columns",
    detail: (item) =>
      item.column
        ? `${item.column}${item.detail ? ` — ${item.detail}` : " (not plotted to database)"}`
        : item.detail || "Unknown column (not plotted to database)",
  },
  {
    key: "duplicate_time_rows",
    label: "Duplicate TIME rows",
    detail: (item) =>
      `${linePrefix(item)}${item.time || "TIME"}${item.detail ? ` — ${item.detail}` : " (not plotted to database)"}`,
  },
  {
    key: "out_of_order_time_rows",
    label: "Out-of-order TIME rows",
    detail: (item) =>
      `${linePrefix(item)}${item.time || "TIME"}${item.detail ? ` — ${item.detail}` : " (plotted to database)"}`,
  },
  {
    key: "duplicate_column_headers",
    label: "Duplicate column headers",
    detail: (item) =>
      item.column
        ? `${linePrefix(item)}${item.column}${item.detail ? ` — ${item.detail}` : " (values summed when plotting)"}`
        : item.detail || "Duplicate column header (values summed when plotting)",
  },
  {
    key: "null_count_values",
    label: "Null count values in database",
    detail: (item) => `${linePrefix(item)}${item.interval} · ${item.column}`,
  },
  {
    key: "validation_incomplete",
    label: "Validation could not run",
    detail: (item) => item.detail || "Could not read source cell metadata from the database.",
  },
];

export const BT_CATEGORY_COLORS = {
  empty_cells: { light: "#64748b", dark: "#94a3b8" },
  decimal_count_cells: { light: "#f97316", dark: "#fb923c" },
  negative_count_cells: { light: "#db2777", dark: "#ec4899" },
  invalid_numeric_cells: { light: "#e11d48", dark: "#f43f5e" },
  invalid_time_rows: { light: "#dc2626", dark: "#ef4444" },
  unknown_columns: { light: "#8b5cf6", dark: "#a78bfa" },
  duplicate_time_rows: { light: "#0891b2", dark: "#22d3ee" },
  out_of_order_time_rows: { light: "#0d9488", dark: "#2dd4bf" },
  duplicate_column_headers: { light: "#7c3aed", dark: "#a78bfa" },
  null_count_values: { light: "#64748b", dark: "#94a3b8" },
  validation_incomplete: { light: "#d97706", dark: "#f59e0b" },
};

function linePrefix(item) {
  const line = item?.line;
  if (line == null || line === "") return "";
  return `Line ${line} · `;
}

function issueToTableRow(fileName, sectionKey, item) {
  const line = item?.line != null && item.line !== "" ? String(item.line) : "—";
  const badgeTone =
    sectionKey === "negative_count_cells"
      ? "warning"
      : sectionKey === "empty_cells" || sectionKey === "null_count_values"
        ? "missing"
        : "default";

  let time = "—";
  let column = "—";
  let detail = "—";
  let badge = null;

  switch (sectionKey) {
    case "invalid_time_rows":
      time = item.time || "—";
      column = item.column || "TIME";
      detail = item.detail || "Not plotted";
      badge = { label: "Invalid TIME", tone: "default" };
      break;
    case "unknown_columns":
      column = item.column || "—";
      detail = item.detail || "Not plotted";
      badge = { label: "Extra column", tone: "default" };
      break;
    case "duplicate_time_rows":
      time = item.time || "—";
      column = item.column || "TIME";
      detail = item.detail || "Not plotted";
      badge = { label: "Duplicate", tone: "default" };
      break;
    case "out_of_order_time_rows":
      time = item.time || "—";
      column = item.column || "TIME";
      detail = item.detail || "Plotted to database";
      badge = { label: "Out of order", tone: "warning" };
      break;
    case "duplicate_column_headers":
      column = item.column || "—";
      detail = item.detail || "Values summed when plotting";
      badge = { label: "Dup column", tone: "default" };
      break;
    case "validation_incomplete":
      detail = item.detail || "Incomplete";
      badge = { label: "Incomplete", tone: "missing" };
      break;
    case "null_count_values":
      time = item.time || item.interval || "—";
      column = item.column || "—";
      detail = item.detail || "Null in DB";
      badge = { label: "Null", tone: "missing" };
      break;
    default:
      time = item.time || "—";
      column = item.column || "—";
      detail = item.value != null ? String(item.value) : sectionKey === "empty_cells" ? "Empty" : "—";
      if (sectionKey === "negative_count_cells") {
        badge = { label: item.value != null ? String(item.value) : "Negative", tone: "warning" };
      } else if (sectionKey === "decimal_count_cells") {
        badge = { label: "Decimal", tone: "default" };
      } else if (sectionKey === "invalid_numeric_cells") {
        badge = { label: "Non-numeric", tone: "default" };
      } else if (sectionKey === "empty_cells") {
        badge = { label: "Empty", tone: "missing" };
      }
      break;
  }

  return { fileName, line, time, column, detail, badge, badgeTone };
}

export function countBtDisplayedIssues(file) {
  let total = 0;
  for (const section of BT_ISSUE_SECTIONS) {
    total += (file.issues?.[section.key] || []).length;
  }
  return total;
}

/**
 * Aggregate validate-job-trans API result into MetroCount-style data quality model.
 */
export function buildBtDataQualityModel(result) {
  const files = result?.results || [];
  const filesChecked = result?.files_checked ?? files.length;
  const filesWithIssues = files.filter((f) => countBtDisplayedIssues(f) > 0).length;

  const issueBreakdown = [];
  const detailRowsByKey = {};

  for (const section of BT_ISSUE_SECTIONS) {
    const rows = [];
    for (const file of files) {
      const items = file.issues?.[section.key] || [];
      for (const item of items) {
        rows.push(issueToTableRow(file.file_name || file.object_name || "—", section.key, item));
      }
    }
    detailRowsByKey[section.key] = rows;
    issueBreakdown.push({
      key: section.key,
      label: section.label,
      count: rows.length,
    });
  }

  const totalIssues = issueBreakdown.reduce((sum, item) => sum + item.count, 0);
  const categoriesAffected = issueBreakdown.filter((item) => item.count > 0).length;
  const validationStatus = totalIssues === 0 && filesChecked > 0 ? "PASSED" : totalIssues > 0 ? "WARNING" : "PASSED";
  const qualityScore =
    totalIssues === 0 ? 100 : Math.max(0, 100 - Math.min(99, Math.round(totalIssues * 2)));

  return {
    filesChecked,
    filesWithIssues,
    totalIssues,
    categoriesAffected,
    validationStatus,
    qualityScore,
    issueBreakdown,
    detailRowsByKey,
  };
}
