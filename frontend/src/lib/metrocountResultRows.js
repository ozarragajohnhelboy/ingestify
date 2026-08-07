import { extractMcLocIndexFromFilename } from "../components/mcAnalytics/utils.js";
import {
  buildMetrocountDisplaySections,
  metrocountCheckIssueCounts,
} from "./metrocountValidationDisplay.js";

export function normalizeMetrocountKind(kind) {
  const value = String(kind || "").toLowerCase();
  if (value === "class") return "CLASS";
  if (value === "volume") return "VOLUME";
  return "UNKNOWN";
}

export function metrocountSourceFormat(fileName, fallbackFormat) {
  const raw = String(fallbackFormat || "").replace(/^\./, "").trim();
  if (raw) return raw.toUpperCase();
  const match = String(fileName || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1].toUpperCase() : "TXT/PRN";
}

export function metrocountErrorMessage(summary, technical) {
  const safeSummary = String(summary || "").trim();
  const safeTechnical = String(technical || "").trim();
  const genericSummary = new Set([
    "metrocount enqueue skipped.",
    "metrocount enqueue failed.",
    "metrocount job failed.",
    "metrocount async bulk response missing file result.",
  ]);

  const techLines = safeTechnical
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const bestTechLine = techLines.find((line) => !/^request id\s*:/i.test(line)) || techLines[0] || "";

  if (bestTechLine) {
    if (safeSummary && !genericSummary.has(safeSummary.toLowerCase())) {
      return `${safeSummary} ${bestTechLine}`;
    }
    return bestTechLine;
  }
  if (safeSummary) return safeSummary;
  return "Upload failed.";
}

function conceptFromMessage(message) {
  const text = String(message || "").toLowerCase();
  if (text.includes("duplicate timestamp")) return "duplicate_timestamp";
  if (text.includes("unexpected timestamp gap") || text.includes("gap of")) return "timestamp_gap";
  if (text.includes("non-numeric") || text.includes("malformed count")) return "non_numeric_value";
  if (text.includes("missing timestamp")) return "missing_timestamp";
  if (text.includes("invalid timestamp")) return "invalid_timestamp";
  if (text.includes("empty count") || text.includes("null count")) return "empty_count";
  return "general";
}

function isSummaryLikeIssue(message) {
  const text = String(message || "").toLowerCase();
  return (
    text.includes(" key(s) were detected") ||
    text.includes(" unexpected timestamp gap(s) detected") ||
    (text.includes("validation found") && text.includes("error(s)")) ||
    text.endsWith("were detected.") ||
    (text.endsWith("detected.") && !text.startsWith("gap "))
  );
}

export function metrocountValidationSummary(report) {
  const fallback = {
    status: "pass",
    label: "Validation Passed",
    message: "Validation checks passed.",
    checks: [],
    issues: [],
    groupedIssues: [],
    issueGroups: [],
    displaySections: [],
    checkIssueCounts: {},
    passedCount: 0,
    warningCount: 0,
    errorCount: 0,
  };
  if (!report || typeof report !== "object") return fallback;
  const status = String(report.status || "pass").toLowerCase();
  const summary = String(report.summary || "").trim();
  const messages = Array.isArray(report.messages) ? report.messages : [];
  const firstMessage = String(messages[0]?.message || "").trim();
  const checksObject = report.checks && typeof report.checks === "object" ? report.checks : {};
  const checks = [
    { key: "column_mapping", label: "Mapping", status: String(checksObject.column_mapping || "pass").toLowerCase() },
    { key: "timestamps", label: "Timestamps", status: String(checksObject.timestamps || "pass").toLowerCase() },
    { key: "values", label: "Values", status: String(checksObject.values || "pass").toLowerCase() },
    { key: "source", label: "Source", status: String(checksObject.source || "pass").toLowerCase() },
  ];
  const issuesRaw = messages
    .filter((item) => item && typeof item === "object")
    .map((item, index) => ({
      id: `${item.category || "issue"}-${index}`,
      severity: String(item.severity || "warning").toLowerCase(),
      category: String(item.category || "general"),
      message: String(item.message || "").trim(),
    }))
    .filter((item) => item.message);

  const groupedByConcept = new Map();
  for (const issue of issuesRaw) {
    const concept = conceptFromMessage(issue.message);
    if (!groupedByConcept.has(concept)) groupedByConcept.set(concept, []);
    groupedByConcept.get(concept).push(issue);
  }

  const issues = [];
  for (const conceptIssues of groupedByConcept.values()) {
    const detailed = conceptIssues.filter((issue) => !isSummaryLikeIssue(issue.message));
    const selected = detailed.length > 0 ? detailed : conceptIssues;
    const seenMsgs = new Set();
    for (const issue of selected) {
      const key = issue.message.toLowerCase();
      if (seenMsgs.has(key)) continue;
      seenMsgs.add(key);
      issues.push(issue);
    }
  }
  const groupedMap = new Map();
  for (const issue of issues) {
    const key = issue.category || "general";
    if (!groupedMap.has(key)) groupedMap.set(key, []);
    groupedMap.get(key).push(issue);
  }
  const groupedIssues = Array.from(groupedMap.entries()).map(([category, entries]) => ({
    category,
    entries,
    errorCount: entries.filter((entry) => entry.severity === "error").length,
    warningCount: entries.filter((entry) => entry.severity === "warning").length,
  }));
  const issueGroups = Array.isArray(report.issue_groups) ? report.issue_groups : [];
  const displaySections = buildMetrocountDisplaySections(report);
  const checkIssueCounts = metrocountCheckIssueCounts(issueGroups);
  const errorCount = Number(report.error_count || 0);
  const warningCount = Number(report.warning_count || 0);
  const passedCount = checks.filter((item) => item.status === "pass").length;

  const displayMessage = issues.length > 0
    ? (issues[0]?.message || summary || firstMessage)
    : (summary || firstMessage || "Validation checks passed.");

  if (status === "error") {
    return {
      status: "error",
      label: "Validation warning",
      message: displayMessage || "Validation warnings were detected.",
      checks,
      issues,
      groupedIssues,
      issueGroups,
      displaySections,
      checkIssueCounts,
      passedCount,
      warningCount,
      errorCount,
    };
  }
  if (status === "warning") {
    return {
      status: "warning",
      label: "Validation warning",
      message: displayMessage || "Validation warnings were detected.",
      checks,
      issues,
      groupedIssues,
      issueGroups,
      displaySections,
      checkIssueCounts,
      passedCount,
      warningCount,
      errorCount,
    };
  }
  return {
    status: "pass",
    label: "Validation Passed",
    message: summary || "Validation checks passed.",
    checks,
    issues,
    groupedIssues,
    issueGroups,
    displaySections,
    checkIssueCounts,
    passedCount,
    warningCount,
    errorCount,
  };
}

export function metrocountCheckTone(status, d) {
  const value = String(status || "pass").toLowerCase();
  if (value === "error") {
    return d
      ? "border-red-500/70 bg-red-900/40 text-red-100"
      : "border-red-400 bg-red-100 text-red-800";
  }
  if (value === "warning") {
    return d
      ? "border-amber-500/70 bg-amber-900/40 text-amber-100"
      : "border-amber-400 bg-amber-100 text-amber-800";
  }
  return d
    ? "border-emerald-500/70 bg-emerald-900/35 text-emerald-100"
    : "border-emerald-400 bg-emerald-100 text-emerald-800";
}

export function buildMetrocountResultRows(u) {
  if (!u.isMetrocountUpload) return [];

  return [
    ...(Array.isArray(u.result?.dbRows)
      ? u.result.dbRows.map((row, i) => {
          const resolvedProjectId = String(row.projectCode || row.projectId || row.project_id || "").trim();
          const resolvedLocationId = String(
            row.locIndex || row.loc_index || extractMcLocIndexFromFilename(row.fileName) || "",
          ).trim();
          return {
            validation: metrocountValidationSummary(row.validation_report),
            id: row.run_trans_id || `ok-${row.fileName}-${i}`,
            fileName: row.fileName,
            projectId: resolvedProjectId,
            projectCode: resolvedProjectId,
            project_id: resolvedProjectId,
            locIndex: resolvedLocationId || null,
            loc_index: resolvedLocationId || null,
            location_id: resolvedLocationId || null,
            status: row.db_saved ? "Saved" : row.duplicate_skipped ? "Duplicate skipped" : "Not saved",
            isDuplicateSkipped: !!row.duplicate_skipped,
            isNotSaved: !row.db_saved && !row.duplicate_skipped,
            kind: normalizeMetrocountKind(row.kind),
            sourceFormat: metrocountSourceFormat(row.fileName),
            isFailed: false,
            error: "",
            rows: Array.isArray(row.rows) ? row.rows : [],
            validation_report: row.validation_report || null,
            raw_text: row.raw_text || null,
            run_trans_id: row.run_trans_id || null,
            source_trans_id: row.source_trans_id || null,
            transId: row.source_trans_id || row.run_trans_id || null,
            existing_trans_id: row.existing_trans_id || null,
          };
        })
      : []),
    ...(Array.isArray(u.result?.errorItems)
      ? u.result.errorItems.map((item, i) => ({
          id: `err-${item.path}-${i}`,
          fileName: item.path,
          projectId: item.projectId || "",
          status: "Failed",
          kind: normalizeMetrocountKind(item.kind),
          sourceFormat: metrocountSourceFormat(item.path, item.source_format),
          isFailed: true,
          validation: null,
          error: metrocountErrorMessage(item.summary, item.technical),
          technical: String(item.technical || "").trim(),
        }))
      : []),
    ...(Array.isArray(u.result?.skipped)
      ? u.result.skipped.map((entry, i) => {
          const raw = String(entry || "").trim();
          const matched = raw.match(/^([^:]+):\s*(.+)$/);
          const fileName = matched?.[1]?.trim() || `validation-${i + 1}`;
          const reason = matched?.[2]?.trim() || raw || "Validation failed.";
          const isExistingSkip = reason.includes("already exists in database");
          return {
            id: `skip-${fileName}-${i}`,
            fileName,
            status: isExistingSkip ? "Skipped" : "Validation failed",
            kind: "UNKNOWN",
            sourceFormat: metrocountSourceFormat(fileName),
            isFailed: !isExistingSkip,
            isSkippedExisting: isExistingSkip,
            validation: null,
            error: reason,
            technical: "",
          };
        })
      : []),
  ].sort((a, b) => String(a.fileName || "").localeCompare(String(b.fileName || "")));
}
