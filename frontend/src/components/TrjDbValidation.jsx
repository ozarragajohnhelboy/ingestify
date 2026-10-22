import { useMemo, useState } from "react";

function countPhrase(count, singular, plural) {
  const n = Number(count) || 0;
  return `${n.toLocaleString()} ${n === 1 ? singular : plural}`;
}

const RUN_ISSUE_SECTIONS = [
  { key: "missing_intervals", label: "Missing Files", detail: (item) => item.detail },
  {
    key: "db_missing_intervals",
    label: "Missing Data",
    detail: (item) => item.detail,
  },
];

const FILE_ISSUE_SECTIONS = [
  { key: "empty_intervals", label: "No Trajectory Data", detail: (item) => item.detail },
  { key: "null_intervals", label: "Missing Time", detail: (item) => `${item.interval} — ${countPhrase(item.count, "record", "records")}` },
  { key: "null_movements", label: "Missing Movement", detail: (item) => `${item.interval} — ${countPhrase(item.count, "record", "records")}` },
  { key: "null_count_values", label: "Missing Count", detail: (item) => `${item.interval} — ${countPhrase(item.count, "record", "records")}` },
  { key: "unexpected_count_values", label: "Invalid Count", detail: (item) => `${item.interval} — ${countPhrase(item.count, "record", "records")}` },
  { key: "invalid_type_codes", label: "Invalid Type Code", detail: (item) => item.detail || `${item.interval} — ${countPhrase(item.count, "record", "records")}` },
  { key: "missing_entry_exit", label: "Missing Entry or Exit", detail: (item) => `${item.interval} — ${countPhrase(item.count, "value", "values")}` },
  {
    key: "row_count_mismatches",
    label: "Count Mismatch",
    detail: (item) => `${item.interval} — expected ${item.expected}, saved ${item.actual}`,
  },
];

function issueCount(items) {
  return Array.isArray(items) ? items.length : 0;
}

function issueTotal(issues) {
  return Object.values(issues || {}).reduce((sum, items) => sum + issueCount(items), 0);
}

function allIssueRows(result) {
  const rows = [];
  for (const section of RUN_ISSUE_SECTIONS) {
    for (const item of result.run_issues?.[section.key] || []) {
      rows.push({
        key: `run-${section.key}-${rows.length}`,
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
          issue: section.label,
          file: file.file_name,
          detail: section.detail(item),
        });
      }
    }
  }
  return rows;
}

function IssueChip({ count, d }) {
  if (!(count > 0)) {
    return (
      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums ${
        d ? "border-emerald-800/40 bg-emerald-950/30 text-emerald-300" : "border-emerald-200 bg-emerald-50 text-emerald-700"
      }`}>
        None
      </span>
    );
  }
  return (
    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums ${
      d ? "border-red-700/40 bg-red-500/15 text-red-300" : "border-red-200 bg-red-50 text-red-700"
    }`}>
      {count.toLocaleString()} issue{count === 1 ? "" : "s"}
    </span>
  );
}

function FileIssueList({ issues, theme, d }) {
  return (
    <div className="mt-2 space-y-2">
      {FILE_ISSUE_SECTIONS.map(({ key, label, detail }) => {
        const items = issues?.[key] || [];
        if (!items.length) return null;
        return (
          <div key={key}>
            <div className="flex items-center justify-between gap-2">
              <p className={`text-xs font-semibold ${theme.text}`}>{label}</p>
              <IssueChip count={items.length} d={d} />
            </div>
            <ul className={`mt-1 space-y-0.5 text-xs font-mono ${theme.textMuted}`}>
              {items.slice(0, 8).map((item, idx) => (
                <li key={`${key}-${idx}`} className="break-all">{detail(item)}</li>
              ))}
              {items.length > 8 ? (
                <li className={`${theme.textMuted} not-italic font-sans`}>+{items.length - 8} more</li>
              ) : null}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/**
 * TRJ File Results — latest-run database checks after upload.
 */
export function TrjDbValidationPanel({ result, loading, error, onClose, onRecheck, theme, d }) {
  const [showAllFiles, setShowAllFiles] = useState(false);
  const boxCls = d ? "border-[#1e3052] bg-[#0a1525]/70" : "border-slate-200 bg-slate-50/90";
  const innerCls = d ? "border-[#1e3052] bg-[#070d1a]/60" : "border-slate-200 bg-white/70";
  const issueRows = useMemo(() => (result ? allIssueRows(result) : []), [result]);
  const files = result?.results || [];
  const filesWithIssues = useMemo(
    () => files.filter((file) => issueTotal(file.issues) > 0),
    [files],
  );
  const totalIssues = issueRows.length;
  const filesChecked = result?.files_checked || files.length;

  const groupedIssues = useMemo(() => {
    const groups = [];
    const indexByLabel = new Map();
    for (const row of issueRows) {
      let idx = indexByLabel.get(row.issue);
      if (idx == null) {
        idx = groups.length;
        indexByLabel.set(row.issue, idx);
        groups.push({ issue: row.issue, rows: [] });
      }
      groups[idx].rows.push(row);
    }
    return groups.sort((a, b) => b.rows.length - a.rows.length);
  }, [issueRows]);

  return (
    <div className={`mb-5 rounded-xl border p-4 space-y-3 ${boxCls}`}>
      <div className="flex items-center justify-between gap-3">
        <p className={`text-xs font-bold uppercase tracking-wider ${theme.text}`}>File Validation Results</p>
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
          {result ? "Refreshing…" : "Checking saved TRJ records…"}
        </p>
      ) : null}

      {error ? (
        <div className={`rounded-lg border px-3 py-2 text-sm ${theme.errBox}`}>
          <p>{error.summary}</p>
          {error.technical ? (
            <pre className={`mt-2 whitespace-pre-wrap text-xs font-mono ${theme.textMuted}`}>{error.technical}</pre>
          ) : null}
        </div>
      ) : null}

      {result ? (
        <>
          <p className={`text-sm font-semibold ${totalIssues > 0 ? (d ? "text-amber-300" : "text-amber-800") : (d ? "text-emerald-300" : "text-emerald-700")}`}>
            {totalIssues > 0
              ? `${countPhrase(totalIssues, "issue", "issues")} · ${countPhrase(filesChecked, "file checked", "files checked")}`
              : `No issues · ${countPhrase(filesChecked, "file checked", "files checked")}`}
          </p>

          {groupedIssues.length > 0 ? (
            <div className={`rounded-lg border p-3 space-y-3 ${innerCls}`}>
              {groupedIssues.map((group) => (
                <div key={group.issue}>
                  <div className="flex items-center justify-between gap-2">
                    <p className={`text-xs font-semibold ${theme.text}`}>{group.issue}</p>
                    <IssueChip count={group.rows.length} d={d} />
                  </div>
                  <ul className={`mt-1.5 space-y-1 text-xs ${theme.textSub}`}>
                    {group.rows.slice(0, 8).map((row) => (
                      <li key={row.key} className="break-all">
                        {row.detail}
                        {row.file ? (
                          <span className={`ml-1 font-mono ${theme.textMuted}`}>{row.file}</span>
                        ) : null}
                      </li>
                    ))}
                    {group.rows.length > 8 ? (
                      <li className={theme.textMuted}>+{group.rows.length - 8} more</li>
                    ) : null}
                  </ul>
                </div>
              ))}
            </div>
          ) : null}

          {files.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowAllFiles((open) => !open)}
              className={`text-xs font-semibold ${theme.textSub} hover:text-blue-400`}
            >
              {showAllFiles ? "Hide files" : `Show ${countPhrase(files.length, "file", "files")}`}
              {filesWithIssues.length > 0 ? ` · ${countPhrase(filesWithIssues.length, "with issues", "with issues")}` : ""}
            </button>
          ) : null}

          {showAllFiles ? (
            <ul className={`space-y-2 max-h-[28rem] overflow-y-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}>
              {files.map((file) => {
                const fileIssueTotal = issueTotal(file.issues);
                return (
                  <li key={file.trans_id || file.object_name} className={`rounded-lg border p-3 ${innerCls}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className={`font-mono text-xs break-all font-medium ${theme.text}`}>{file.file_name}</p>
                        <p className={`mt-0.5 text-[11px] ${theme.textMuted}`}>
                          {file.capture_interval || "No capture time"} · {countPhrase(file.row_count, "record", "records")}
                        </p>
                      </div>
                      <IssueChip count={fileIssueTotal} d={d} />
                    </div>
                    {fileIssueTotal > 0 ? <FileIssueList issues={file.issues} theme={theme} d={d} /> : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
