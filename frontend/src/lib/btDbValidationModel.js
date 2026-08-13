/** BT DB Check issue categories — same data as backend validate-job-trans. */
export const BT_ISSUE_SECTIONS = [
  {
    key: "empty_cells",
    label: "Empty or missing count values",
    detail: (item) => `${linePrefix(item)}${item.time || item.interval} · ${item.column}`,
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
    detail: (item) => {
      if (item.detail) {
        return `${linePrefix(item)}${item.detail}`;
      }
      return `${linePrefix(item)}TIME = "${item.time}" (not plotted; fix format and re-upload)`;
    },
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
    key: "nonstandard_time_format",
    label: "Non-standard TIME format",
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
    key: "blank_column_headers",
    label: "Blank column headers",
    detail: (item) =>
      item.detail
        ? `${linePrefix(item)}${item.detail}`
        : `${linePrefix(item)}Blank column header (counts not plotted)`,
  },
  {
    key: "validation_incomplete",
    label: "Validation could not run",
    detail: (item) => item.detail || "Could not read source cell metadata from the database.",
  },
  {
    key: "not_plotted_to_db",
    label: "Not saved to database",
    detail: (item) =>
      item.detail || "File was uploaded but not plotted to the database.",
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
  nonstandard_time_format: { light: "#ca8a04", dark: "#facc15" },
  duplicate_column_headers: { light: "#7c3aed", dark: "#a78bfa" },
  blank_column_headers: { light: "#9333ea", dark: "#c084fc" },
  validation_incomplete: { light: "#d97706", dark: "#f59e0b" },
  not_plotted_to_db: { light: "#dc2626", dark: "#f87171" },
};

function linePrefix(item) {
  const line = item?.line;
  if (line == null || line === "") return "";
  return `Line ${line} · `;
}

function issueCellKey(item) {
  const time = String(item?.time || item?.interval || "").trim();
  const column = String(item?.column || "").trim().toUpperCase();
  return `${time}::${column}`;
}

/** Empty CSV cells are stored as NULL — fold the DB-null duplicate into empty_cells. */
export function foldNullCountsIntoEmptyCells(issues = {}) {
  const empty = [...(issues.empty_cells || [])];
  const covered = new Set();
  for (const item of [
    ...empty,
    ...(issues.decimal_count_cells || []),
    ...(issues.invalid_numeric_cells || []),
  ]) {
    covered.add(issueCellKey(item));
  }
  for (const item of issues.null_count_values || []) {
    const key = issueCellKey(item);
    if (covered.has(key)) continue;
    covered.add(key);
    empty.push({
      ...item,
      time: item.time || item.interval || "",
      value: item.value ?? "",
    });
  }
  return {
    ...issues,
    empty_cells: empty,
    null_count_values: [],
  };
}

function issueToTableRow(fileName, sectionKey, item) {
  const line = item?.line != null && item.line !== "" ? String(item.line) : "—";
  const badgeTone =
    sectionKey === "negative_count_cells"
      ? "warning"
      : sectionKey === "empty_cells"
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
    case "nonstandard_time_format":
      time = item.time || "—";
      column = item.column || "TIME";
      detail = item.detail || "Non-standard format (plotted to database)";
      badge = { label: "Format", tone: "warning" };
      break;
    case "duplicate_column_headers":
      column = item.column || "—";
      detail = item.detail || "Values summed when plotting";
      badge = { label: "Dup column", tone: "default" };
      break;
    case "blank_column_headers":
      column = item.column || "(blank)";
      detail = item.detail || "Counts not plotted";
      badge = { label: "Blank header", tone: "missing" };
      break;
    case "validation_incomplete":
      detail = item.detail || "Incomplete";
      badge = { label: "Incomplete", tone: "missing" };
      break;
    case "not_plotted_to_db":
      detail = item.detail || "File was uploaded but not saved to the database.";
      badge = { label: "Not in DB", tone: "default" };
      break;
    default:
      time = item.time || item.interval || "—";
      column = item.column || "—";
      detail = item.value != null && item.value !== "" ? String(item.value) : sectionKey === "empty_cells" ? "Empty" : "—";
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
  const issues = foldNullCountsIntoEmptyCells(file.issues || {});
  let total = 0;
  for (const section of BT_ISSUE_SECTIONS) {
    total += (issues[section.key] || []).length;
  }
  return total;
}

function normalizeValidationObjectName(name) {
  return String(name || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function fileNameFromObjectName(name) {
  const norm = normalizeValidationObjectName(name);
  const parts = norm.split("/").filter(Boolean);
  return parts[parts.length - 1] || norm || "—";
}

/**
 * Attach plot-settlement failures (e.g. Duplicate TIME) onto DB Check results
 * so folder uploads can show "not saved to database" without a top red banner.
 */
export function enrichBtValidationWithPlotFailures(results, plotFailures = []) {
  const pending = new Map();
  for (const failure of plotFailures || []) {
    const key = normalizeValidationObjectName(failure.object_name);
    if (!key) continue;
    const reason = String(failure.reason || "").trim() || "File was uploaded but not saved to the database.";
    pending.set(key, reason);
    pending.set(fileNameFromObjectName(key), reason);
  }

  const takeReason = (objectName) => {
    const key = normalizeValidationObjectName(objectName);
    const base = fileNameFromObjectName(key);
    const reason = pending.get(key) || pending.get(base);
    if (!reason) return null;
    pending.delete(key);
    pending.delete(base);
    return reason;
  };

  const next = (results || []).map((file) => {
    const failReason = takeReason(file.object_name || file.file_name);
    const noPlotSkip =
      file.skipped && /no database plot/i.test(String(file.skip_reason || ""));
    if (!failReason && !noPlotSkip) return file;
    const reason =
      failReason ||
      String(file.skip_reason || "").trim() ||
      "File was uploaded but not saved to the database.";
    return {
      ...file,
      ok: false,
      skipped: false,
      skip_reason: reason,
      issues: {
        ...(file.issues || {}),
        not_plotted_to_db: [{ detail: reason }],
      },
      issue_counts: {
        ...(file.issue_counts || {}),
        not_plotted_to_db: 1,
      },
    };
  });

  const emitted = new Set();
  for (const [objectName, reason] of pending) {
    const base = fileNameFromObjectName(objectName);
    if (emitted.has(base)) continue;
    // Prefer full object paths over bare basenames when synthesizing rows.
    if (objectName === base && [...pending.keys()].some((k) => k !== base && fileNameFromObjectName(k) === base)) {
      continue;
    }
    emitted.add(base);
    next.push({
      object_name: objectName,
      file_name: base,
      ok: false,
      skipped: false,
      skip_reason: reason,
      issues: {
        not_plotted_to_db: [{ detail: reason }],
      },
      issue_counts: {
        not_plotted_to_db: 1,
      },
    });
  }

  return next;
}

/**
 * Aggregate validate-job-trans API result into MetroCount-style data quality model.
 */
export function buildBtDataQualityModel(result) {
  const files = (result?.results || []).map((file) => ({
    ...file,
    issues: foldNullCountsIntoEmptyCells(file.issues || {}),
  }));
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
