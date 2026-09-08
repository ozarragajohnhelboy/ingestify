import { useMemo, useState } from "react";

const RUN_ISSUE_SECTIONS = [
  { key: "missing_latest_run", label: "Latest TRJ run found", group: "Run status", detail: (item) => item.detail },
  { key: "missing_intervals", label: "Missing expected file time windows", group: "Missing source files", detail: (item) => item.detail },
  {
    key: "db_missing_intervals",
    label: "Missing 15-minute data",
    group: "Missing saved data",
    detail: (item) => `${item.detail}${item.file_name ? ` Source file: ${item.file_name}.` : ""}`,
  },
  {
    key: "files_without_capture_time",
    label: "Files with unreadable timestamp",
    group: "File naming",
    detail: (item) => `${item.file_name} - ${item.detail}`,
  },
];

const FILE_ISSUE_SECTIONS = [
  { key: "empty_intervals", label: "Files with no trajectory data", group: "Missing saved data", detail: (item) => item.detail },
  { key: "null_intervals", label: "Trajectory records missing time", group: "Saved record completeness", detail: (item) => `${item.interval} - ${item.count} record(s)` },
  { key: "null_movements", label: "Trajectory records missing movement direction", group: "Saved record completeness", detail: (item) => `${item.interval} - ${item.count} record(s)` },
  { key: "null_count_values", label: "Trajectory records missing vehicle count", group: "Saved record completeness", detail: (item) => `${item.interval} - ${item.count} record(s)` },
  { key: "unexpected_count_values", label: "Vehicle movement records with invalid count", group: "Saved record consistency", detail: (item) => `${item.interval} - ${item.count} record(s)` },
  { key: "invalid_type_codes", label: "Vehicle records with invalid type code", group: "Saved record consistency", detail: (item) => item.detail || `${item.interval} - ${item.count} record(s)` },
  { key: "missing_entry_exit", label: "Trajectory records missing entry/exit direction", group: "Saved record consistency", detail: (item) => `${item.interval} - ${item.count} value(s)` },
  {
    key: "row_count_mismatches",
    label: "File trajectory count does not match saved records",
    group: "Saved record consistency",
    detail: (item) => `${item.interval} - expected ${item.expected}, saved ${item.actual}`,
  },
];

function issueCount(items) {
  return Array.isArray(items) ? items.length : 0;
}

function issueTotal(issues) {
  return Object.values(issues || {}).reduce((sum, items) => sum + issueCount(items), 0);
}

function displayPath(path) {
  const parts = String(path || "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length < 3) return String(path || "");
  return parts.slice(-3).join("/");
}

function allIssueRows(result) {
  const rows = [];
  for (const section of RUN_ISSUE_SECTIONS) {
    for (const item of result.run_issues?.[section.key] || []) {
      rows.push({
        key: `run-${section.key}-${rows.length}`,
        scope: "Run",
        group: section.group,
        issue: section.label,
        file: item.file_name || "",
        detail: section.detail(item),
      });
    }
  }
  for (const file of result.results || []) {
    for (const section of FILE_ISSUE_SECTIONS) {
      for (const item of file.issues?.[section.key] || []) {
        rows.push({
          key: `${file.trans_id || file.object_name}-${section.key}-${rows.length}`,
          scope: "File",
          group: section.group,
          issue: section.label,
          file: file.file_name,
          detail: section.detail(item),
        });
      }
    }
  }
  return rows;
}

function validationRows(result) {
  const fileIssueCounts = FILE_ISSUE_SECTIONS.reduce((acc, section) => {
    acc[section.key] = (result.results || []).reduce(
      (total, file) => total + issueCount(file.issues?.[section.key]),
      0
    );
    return acc;
  }, {});

  return [
    ...RUN_ISSUE_SECTIONS.map((section) => ({
      key: `run-${section.key}`,
      label: section.label,
      group: section.group,
      count: issueCount(result.run_issues?.[section.key]),
    })),
    ...FILE_ISSUE_SECTIONS.map((section) => ({
      key: `file-${section.key}`,
      label: section.label,
      group: section.group,
      count: fileIssueCounts[section.key] || 0,
    })),
  ];
}

function IssueList({ sections, issues, theme }) {
  return (
    <div className="mt-3 space-y-2">
      {sections.map(({ key, label, detail }) => {
        const items = issues?.[key] || [];
        if (!items.length) return null;
        return (
          <details key={key} className="group" open>
            <summary className={`cursor-pointer text-xs font-semibold ${theme.textSub}`}>
              {label} <span className="tabular-nums text-amber-400/90">({items.length} issue{items.length === 1 ? "" : "s"})</span>
            </summary>
            <ul className={`mt-1.5 space-y-1 text-xs font-mono ${theme.textMuted}`}>
              {items.slice(0, 8).map((item, idx) => (
                <li key={`${key}-${idx}`} className="break-all">
                  {detail(item)}
                </li>
              ))}
              {items.length > 8 ? (
                <li className={`${theme.textMuted} not-italic font-sans`}>+{items.length - 8} more</li>
              ) : null}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

function StatusCards({ result, issueRows, theme, d }) {
  const cardCls = d ? "border-[#1e3052] bg-[#070d1a]/70" : "border-slate-200 bg-white/80";
  const affectedFiles = new Set(issueRows.map((row) => row.file).filter(Boolean)).size;
  const cards = [
    {
      label: "Latest run",
      value: result.run_trans_id ? "VALIDATED" : "Not found",
      tone: result.run_trans_id ? "text-emerald-500" : "text-amber-400",
    },
    { label: "Files checked", value: result.files_checked || 0, tone: theme.text },
    { label: "Issues found", value: result.total_issues || 0, tone: result.total_issues > 0 ? "text-amber-400" : "text-emerald-500" },
    { label: "Files needing review", value: affectedFiles, tone: affectedFiles > 0 ? "text-amber-400" : "text-emerald-500" },
  ];

  return (
    <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
      {cards.map((card) => (
        <div key={card.label} className={`rounded-lg border px-3 py-2 min-w-0 overflow-hidden ${cardCls}`}>
          <p className={`text-[10px] font-semibold uppercase tracking-wide leading-tight truncate ${theme.textMuted}`}>{card.label}</p>
          <p
            className={`mt-1 text-base sm:text-lg font-bold tabular-nums leading-tight break-words ${card.tone}`}
            title={String(card.value)}
          >
            {card.value}
          </p>
        </div>
      ))}
    </div>
  );
}

function ValidationSummary({ rows, theme, d }) {
  const summaryCls = d ? "border-[#1e3052] bg-[#070d1a]/60" : "border-slate-200 bg-white/70";
  const issueRows = rows.filter((row) => row.count > 0);
  const grouped = issueRows.reduce((acc, row) => {
    acc[row.group] = acc[row.group] || [];
    acc[row.group].push(row);
    return acc;
  }, {});

  return (
    <div className={`rounded-lg border p-3 ${summaryCls}`}>
      <p className={`text-xs font-semibold ${theme.textSub}`}>Validation summary</p>
      {issueRows.length ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Object.entries(grouped).map(([group, groupRows]) => (
            <div key={group} className="space-y-2 rounded-md border border-slate-700/30 p-2">
              <p className={`text-[11px] font-bold uppercase tracking-wide ${theme.textMuted}`}>{group}</p>
              {groupRows.map((row) => (
                <div key={row.key} className={`flex items-center justify-between gap-3 text-xs ${theme.textSub}`}>
                  <span>{row.label}</span>
                  <span className="flex-shrink-0 font-bold uppercase tracking-wide text-amber-400">
                    {row.count} issue{row.count === 1 ? "" : "s"}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className={`mt-3 rounded-md border px-3 py-3 ${theme.success}`}>
          <p className="text-sm font-semibold">All TRJ validation checks passed.</p>
          <p className={`mt-1 text-xs ${theme.textSub}`}>
            No missing files, missing saved data, or record consistency issues were found.
          </p>
        </div>
      )}
    </div>
  );
}

function IssueTable({ issueRows, theme, d }) {
  const [open, setOpen] = useState(false);
  const tableCls = d ? "border-[#1e3052] bg-[#070d1a]/60" : "border-slate-200 bg-white/70";
  const rows = issueRows.slice(0, 24);
  if (!issueRows.length) return null;

  return (
    <div className={`rounded-lg border p-3 ${tableCls}`}>
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setOpen((next) => !next)}
          className={`text-left text-xs font-semibold ${theme.textSub}`}
        >
          {open ? "▼" : "▶"} Needs review
        </button>
        <div className="flex items-center gap-3">
          {issueRows.length > rows.length ? (
            <span className={`text-xs ${theme.textMuted}`}>Showing {rows.length} of {issueRows.length}</span>
          ) : null}
          <span className="text-xs font-bold uppercase tracking-wide text-amber-400">
            {issueRows.length} issue{issueRows.length === 1 ? "" : "s"}
          </span>
        </div>
      </div>
      {open ? <div className={`mt-3 overflow-x-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}>
        <table className="w-full min-w-[44rem] text-left text-xs">
          <thead className={theme.textMuted}>
            <tr className="border-b border-slate-700/40">
              <th className="py-2 pr-3 font-semibold">Issue</th>
              <th className="py-2 pr-3 font-semibold">File</th>
              <th className="py-2 pr-3 font-semibold">What to check</th>
            </tr>
          </thead>
          <tbody className={theme.textSub}>
            {rows.map((row) => (
              <tr key={row.key} className="border-b border-slate-700/25 last:border-b-0">
                <td className="py-2 pr-3 align-top font-semibold text-amber-400">{row.issue}</td>
                <td className="py-2 pr-3 align-top font-mono break-all">{row.file || row.scope}</td>
                <td className="py-2 pr-3 align-top">{row.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div> : null}
    </div>
  );
}

/**
 * TRJ Upload validation part 2 - latest-run database-only quality results.
 */
export function TrjDbValidationPanel({ result, loading, error, onClose, onRecheck, theme, d }) {
  const [showAllFiles, setShowAllFiles] = useState(false);
  const boxCls = d ? "border-[#1e3052] bg-[#0a1525]/70" : "border-slate-200 bg-slate-50/90";
  const innerCls = d ? "border-[#1e3052] bg-[#070d1a]/60" : "border-slate-200 bg-white/70";
  const issueRows = useMemo(() => (result ? allIssueRows(result) : []), [result]);
  const summaryRows = useMemo(() => (result ? validationRows(result) : []), [result]);
  const files = result?.results || [];
  const filesToShow = showAllFiles ? files : files.filter((file) => issueTotal(file.issues) > 0);

  return (
    <div className={`mb-5 rounded-xl border p-4 space-y-4 ${boxCls}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${theme.text}`}>Database validation (Part 2)</p>
          <p className={`mt-1 text-xs leading-relaxed ${theme.textSub}`}>
            Reviews the latest TRJ upload and highlights missing files, missing time windows, and files that need attention.
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          {onRecheck ? (
            <button
              type="button"
              onClick={onRecheck}
              disabled={loading}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${theme.textSub} hover:text-blue-400 disabled:cursor-not-allowed disabled:opacity-50`}
            >
              Recheck
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${theme.textSub} hover:text-blue-400`}
            >
              Close
            </button>
          ) : null}
        </div>
      </div>

      {loading ? (
        <p className={`text-sm ${theme.textMuted}`}>
          {result ? "Refreshing TRJ database records..." : "Checking latest TRJ database records..."}
        </p>
      ) : null}

      {error ? (
        <div className={`rounded-lg border px-3 py-2 text-sm ${theme.errBox}`}>
          <p>{error.summary}</p>
          {result ? (
            <p className={`mt-1 text-xs ${theme.textMuted}`}>
              Showing the last successful File Results below.
            </p>
          ) : null}
          {error.technical ? (
            <pre className={`mt-2 whitespace-pre-wrap text-xs font-mono ${theme.textMuted}`}>{error.technical}</pre>
          ) : null}
        </div>
      ) : null}

      {result ? (
        <>
          <div className={`rounded-lg border px-3 py-2 text-sm ${result.ok ? theme.success : theme.warning}`}>
            {result.ok ? (
              <p>No data quality issues found in {result.files_checked} TRJ file(s).</p>
            ) : (
              <p>
                {result.total_issues} issue{result.total_issues === 1 ? "" : "s"} need review across the latest TRJ upload.
              </p>
            )}
            {result.run_created_at ? (
              <p className={`mt-1 text-xs ${theme.textMuted}`}>Latest run: {result.run_created_at}</p>
            ) : null}
          </div>

          <StatusCards result={result} issueRows={issueRows} theme={theme} d={d} />
          <ValidationSummary rows={summaryRows} theme={theme} d={d} />
          <IssueTable issueRows={issueRows} theme={theme} d={d} />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className={`text-xs font-semibold ${theme.textSub}`}>
              {showAllFiles ? "All TRJ files" : "Files needing review"}
            </p>
            <div className={`inline-flex rounded-lg border p-1 ${innerCls}`}>
              <button
                type="button"
                onClick={() => setShowAllFiles(false)}
                className={`rounded-md px-3 py-1 text-xs font-semibold ${!showAllFiles ? "bg-blue-600 text-white" : theme.textSub}`}
              >
                Issues only
              </button>
              <button
                type="button"
                onClick={() => setShowAllFiles(true)}
                className={`rounded-md px-3 py-1 text-xs font-semibold ${showAllFiles ? "bg-blue-600 text-white" : theme.textSub}`}
              >
                All files
              </button>
            </div>
          </div>

          <ul className={`space-y-3 max-h-[28rem] overflow-y-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}>
            {filesToShow.map((file) => {
              const fileIssueTotal = issueTotal(file.issues);
              return (
                <li key={file.trans_id || file.object_name} className={`rounded-lg border p-3 ${innerCls}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className={`font-mono text-xs break-all font-medium ${theme.text}`}>{file.file_name}</p>
                      <p className={`mt-1 text-[11px] ${theme.textMuted}`}>
                        <span className="font-semibold">File path:</span>{" "}
                        <span className="font-mono break-all">{displayPath(file.object_name) || file.object_name || file.file_name}</span>
                      </p>
                      <p className={`mt-1 text-[11px] ${theme.textMuted}`}>
                        {file.capture_interval || "No capture time"} - {file.row_count} trajectory record(s)
                      </p>
                    </div>
                    <span
                      className={`flex-shrink-0 text-[10px] font-bold uppercase tracking-wide ${
                        file.ok ? "text-emerald-500" : "text-amber-400"
                      }`}
                    >
                      {file.ok ? "VALIDATED" : `NEEDS REVIEW (${fileIssueTotal})`}
                    </span>
                  </div>

                  {!file.ok ? <IssueList sections={FILE_ISSUE_SECTIONS} issues={file.issues} theme={theme} /> : null}
                </li>
              );
            })}
            {!filesToShow.length ? (
              <li className={`rounded-lg border p-3 text-sm ${innerCls} ${theme.textSub}`}>
                No files need review.
              </li>
            ) : null}
          </ul>
        </>
      ) : null}
    </div>
  );
}
