/** BT DB Check issue categories — same data as backend validate-job-trans. */
function linePrefix(item) {
  const line = item?.line;
  if (line == null || line === "") return "";
  return `Line ${line} · `;
}

export function normalizeValidationObjectName(name) {
  return String(name || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function fileNameFromObjectName(name) {
  const norm = normalizeValidationObjectName(name);
  const parts = norm.split("/").filter(Boolean);
  return parts[parts.length - 1] || norm || "—";
}

/**
 * Label for upload / Data Quality file lines.
 * Nested picks (day1/day2/…) keep the path under the selected root.
 * A flat folder of files only shows the filename.
 */
export function displayBtValidationFileLabel(objectName, fileName) {
  const objectParts = normalizeValidationObjectName(objectName).split("/").filter(Boolean);
  if (objectParts.length > 1) return objectParts.join("/");
  const named = String(fileName || "").trim();
  if (named) return named;
  return objectParts[0] || "—";
}

/** First nested folder under the selected root, or "" for a flat file list. */
export function sourceFolderFromUploadPath(path) {
  const parts = normalizeValidationObjectName(path).split("/").filter(Boolean);
  return parts.length > 1 ? parts[0] : "";
}

function excelColumnLetter(index1based) {
  let n = Number(index1based);
  if (!Number.isFinite(n) || n < 1) return "";
  n = Math.floor(n);
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * Spreadsheet locator for a validation issue, e.g. "row 40, col A".
 */
export function formatBtIssueCellRef(item = {}, { defaultColumn = "" } = {}) {
  const line = item?.line != null && item.line !== "" && item.line !== "—" ? String(item.line) : "";
  const colName = String(item?.column || defaultColumn || "").trim();
  let letter = String(item?.column_letter || "").trim().toUpperCase();
  if (!letter && /^TIME$/i.test(colName)) letter = "A";
  const detail = String(item?.detail || "");
  const namedCol = detail.match(/\bcol\s+\d+\s*\(([A-Za-z]+)\)/i);
  const letterCol = detail.match(/\bcol\s+([A-Za-z]+)\b/i);
  const numberedCol = detail.match(/\bcol\s+(\d+)\b/i);
  if (!letter && namedCol) letter = namedCol[1].toUpperCase();
  else if (!letter && letterCol && !/^\d+$/.test(letterCol[1])) letter = letterCol[1].toUpperCase();
  else if (!letter && numberedCol) letter = excelColumnLetter(Number(numberedCol[1]));
  const parts = [];
  if (line) parts.push(`row ${line}`);
  if (letter) parts.push(`col ${letter}`);
  else if (colName && colName !== "(blank)") parts.push(`column ${colName}`);
  return parts.join(", ");
}

function prefixDetailWithCellRef(item, detail, extra = {}) {
  const text = String(detail || "").trim();
  const ref = formatBtIssueCellRef({ ...item, detail: text, ...extra }, extra);
  if (!ref) return text;
  if (text.toLowerCase().startsWith(ref.toLowerCase())) return text;
  const hasRow = /\b(row|line)\s+\d+\b/i.test(text);
  const hasCol = /\bcol\s+(\d+|[A-Z]+)\b/i.test(text);
  if (hasRow && hasCol) return text;
  return text ? `${ref}: ${text}` : ref;
}

function invalidTimeRowDetail(item) {
  const body = item?.detail
    || (!item?.time || item.time === "(blank)"
      ? "Missing required TIME value (row not plotted)"
      : `Invalid TIME / date format "${item.time}" (row not plotted)`);
  return prefixDetailWithCellRef({ ...item, column: item?.column || "TIME" }, body, { defaultColumn: "TIME" });
}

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
    label: "Invalid Time / Date format",
    detail: invalidTimeRowDetail,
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
    label: "Duplicate Time rows",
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
  {
    key: "missing_class_files",
    label: "Missing Class File",
    detail: (item) => item.detail || "Expected manual-count CSV is not in the upload.",
  },
  {
    key: "misspelled_classifications",
    label: "Misspelled Classification",
    detail: (item) => item.detail || "Unknown or misspelled vehicle class in filename.",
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
  missing_class_files: { light: "#475569", dark: "#cbd5e1" },
  misspelled_classifications: { light: "#b45309", dark: "#fbbf24" },
};

function missingClassFilePath(gap) {
  const generated = String(gap?.exampleGeneratedPath || "").trim();
  if (generated) {
    return displayBtValidationFileLabel(generated, gap?.exampleFileName);
  }
  const name = String(gap?.exampleFileName || "").trim();
  const folder = String(gap?.sourceFolder || "").trim();
  if (!name) return folder || "—";
  return folder ? `${folder}/${name}` : name;
}

/** User-facing path for a missing manual-count CSV (folder + file when known). */
export function formatMissingClassFileDisplayLabel(gap) {
  return missingClassFilePath(gap);
}

/** @param {{ loc: string; type: string; exampleFileName: string; sourceFolder?: string }} gap */
export function missingClassFileToTableRow(gap) {
  const fileName = missingClassFilePath(gap);
  const location = gap?.loc ? String(gap.loc) : "—";
  const classLabel = gap?.type ? String(gap.type) : "—";
  return { fileName, classLabel, location };
}

/** @param {{ loc: string; fileName: string; token: string; expected: string; generatedPath?: string; displayLabel?: string }} row */
export function misspelledClassificationToTableRow(row) {
  const fileName =
    row.displayLabel || displayBtValidationFileLabel(row.generatedPath, row.fileName);
  const location = row?.loc ? String(row.loc) : "—";
  const token = row?.token ? String(row.token) : "—";
  const expected = row?.expected ? String(row.expected) : "—";
  const classLabel = expected !== "—" ? expected : token;
  return { fileName, classLabel, location };
}

function applyClassificationIssuesToModel(model, classificationIssues) {
  const misspellings = classificationIssues?.misspellings || [];
  const gaps = classificationIssues?.gaps || [];
  const misspelledRows = misspellings.map(misspelledClassificationToTableRow);
  const missingRows = gaps.map(missingClassFileToTableRow);

  model.detailRowsByKey.misspelled_classifications = misspelledRows;
  model.detailRowsByKey.missing_class_files = missingRows;

  for (const item of model.issueBreakdown) {
    if (item.key === "misspelled_classifications") item.count = misspelledRows.length;
    if (item.key === "missing_class_files") item.count = missingRows.length;
  }

  const extraIssues = misspelledRows.length + missingRows.length;
  model.totalIssues += extraIssues;
  model.categoriesAffected = model.issueBreakdown.filter((item) => item.count > 0).length;

  const affectedPaths = new Set(model._filesWithIssueLabels || []);
  for (const row of misspelledRows) affectedPaths.add(row.fileName);
  for (const row of missingRows) affectedPaths.add(row.fileName);
  model.filesWithIssues = affectedPaths.size;

  if (model.totalIssues > 0) {
    model.validationStatus = "WARNING";
    model.qualityScore = Math.max(0, 100 - Math.min(99, Math.round(model.totalIssues * 2)));
  }

  delete model._filesWithIssueLabels;
  return model;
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
      detail = prefixDetailWithCellRef(
        { ...item, column },
        item.detail
          || (!item.time || item.time === "(blank)"
            ? "Missing required TIME value (row not plotted)"
            : `Invalid TIME / date format "${item.time}" (row not plotted)`),
        { defaultColumn: "TIME" },
      );
      badge = { label: "Invalid TIME", tone: "default" };
      break;
    case "unknown_columns":
      column = item.column || "—";
      detail = prefixDetailWithCellRef(
        item,
        item.detail
          || (item.column
            ? `${item.column} (not plotted to database)`
            : "Unknown column (not plotted to database)"),
      );
      badge = { label: "Extra column", tone: "default" };
      break;
    case "duplicate_time_rows":
      time = item.time || "—";
      column = item.column || "TIME";
      detail = prefixDetailWithCellRef(
        { ...item, column },
        item.detail || "Duplicate TIME (not plotted to database)",
        { defaultColumn: "TIME" },
      );
      badge = { label: "Duplicate", tone: "default" };
      break;
    case "out_of_order_time_rows":
      time = item.time || "—";
      column = item.column || "TIME";
      detail = prefixDetailWithCellRef(
        { ...item, column },
        item.detail || "Plotted to database",
        { defaultColumn: "TIME" },
      );
      badge = { label: "Out of order", tone: "warning" };
      break;
    case "nonstandard_time_format":
      time = item.time || "—";
      column = item.column || "TIME";
      {
        let body = item.detail || "Non-standard format (plotted to database)";
        if (item.time && !String(body).includes(String(item.time))) {
          body = `${item.time} — ${body}`;
        }
        detail = prefixDetailWithCellRef({ ...item, column }, body, { defaultColumn: "TIME" });
      }
      badge = { label: "Format", tone: "warning" };
      break;
    case "duplicate_column_headers":
      column = item.column || "—";
      detail = prefixDetailWithCellRef(item, item.detail || "Values summed when plotting");
      badge = { label: "Dup column", tone: "default" };
      break;
    case "blank_column_headers":
      column = item.column || "(blank)";
      detail = prefixDetailWithCellRef(item, item.detail || "Counts not plotted");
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
      detail = prefixDetailWithCellRef(
        item,
        item.value != null && item.value !== "" ? String(item.value) : sectionKey === "empty_cells" ? "Empty" : "—",
      );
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

/** Issue buckets populated from upload-level classification checks, not per-file API rows. */
const BT_UPLOAD_CLASSIFICATION_ISSUE_KEYS = new Set([
  "missing_class_files",
  "misspelled_classifications",
]);

export function countBtDisplayedIssues(file) {
  const issues = foldNullCountsIntoEmptyCells(file.issues || {});
  let total = 0;
  for (const section of BT_ISSUE_SECTIONS) {
    if (BT_UPLOAD_CLASSIFICATION_ISSUE_KEYS.has(section.key)) continue;
    total += (issues[section.key] || []).length;
  }
  return total;
}

export function shouldIncludeBtValidationFile(file) {
  return !file?.skipped || countBtDisplayedIssues(file) > 0;
}

/**
 * API-shaped validate-job-trans summary; totals come only from buildBtDataQualityModel.
 */
export function buildBtDbValidationResult({
  fileResults = [],
  totalFiles = 0,
  classification_issues = null,
  project_code = "",
} = {}) {
  const checked = (fileResults || []).filter(shouldIncludeBtValidationFile);
  const qualityTotals = buildBtDataQualityModel({
    files_checked: checked.length,
    results: checked,
    ...(classification_issues ? { classification_issues } : {}),
  });
  return {
    ok: checked.length > 0 && qualityTotals.totalIssues === 0,
    project_code,
    files_checked: checked.length,
    files_with_issues: qualityTotals.filesWithIssues,
    total_issues: qualityTotals.totalIssues,
    total_files: totalFiles,
    results: checked,
    ...(classification_issues ? { classification_issues } : {}),
  };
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
        rows.push(
          issueToTableRow(
            displayBtValidationFileLabel(file.object_name, file.file_name),
            section.key,
            item,
          ),
        );
      }
    }
    detailRowsByKey[section.key] = rows;
    issueBreakdown.push({
      key: section.key,
      label: section.label,
      count: rows.length,
    });
  }

  let totalIssues = issueBreakdown.reduce((sum, item) => sum + item.count, 0);
  let categoriesAffected = issueBreakdown.filter((item) => item.count > 0).length;
  let validationStatus = totalIssues === 0 && filesChecked > 0 ? "PASSED" : totalIssues > 0 ? "WARNING" : "PASSED";
  let qualityScore =
    totalIssues === 0 ? 100 : Math.max(0, 100 - Math.min(99, Math.round(totalIssues * 2)));

  const issueLabels = files
    .filter((f) => countBtDisplayedIssues(f) > 0)
    .map((f) => displayBtValidationFileLabel(f.object_name, f.file_name));

  const baseModel = {
    filesChecked,
    filesWithIssues,
    totalIssues,
    categoriesAffected,
    validationStatus,
    qualityScore,
    issueBreakdown,
    detailRowsByKey,
    _filesWithIssueLabels: issueLabels,
  };

  if (result?.classification_issues) {
    return applyClassificationIssuesToModel(baseModel, result.classification_issues);
  }

  const { _filesWithIssueLabels, ...model } = baseModel;
  return model;
}
