const ISSUE_SECTIONS = [
  { key: "missing_intervals", label: "Missing intervals", detail: (item) => item.interval },
  { key: "empty_cells", label: "Empty count cells", detail: (item) => `${item.time} · ${item.column}` },
  {
    key: "invalid_numeric_cells",
    label: "Non-numeric count cells",
    detail: (item) => `${item.time} · ${item.column} = "${item.value}"`,
  },
  { key: "null_count_values", label: "Null count values in database", detail: (item) => `${item.interval} · ${item.column}` },
];

const DB_CHECK_ISSUE_MESSAGE =
  "to changed the data fixed the files that had a problem ang re-upload again the folder";

const DB_CHECK_NO_RECORDS_MESSAGE =
  "No database records found for the uploaded CSV files yet.";

/**
 * BT Upload validation part 2 — full-screen view when DB Check tab is open.
 */
export function BtDbValidationPanel({
  projectId,
  locationId,
  result,
  loading,
  onClose,
  onRecheck,
  theme,
  d,
}) {
  const boxCls = d ? "border-[#1e3052] bg-[#0a1525]/70" : "border-slate-200 bg-slate-50/90";
  const innerCls = d ? "border-[#1e3052] bg-[#070d1a]/60" : "border-slate-200 bg-white/70";
  const files = result?.results || [];
  const totalFiles = result?.total_files || files.length;
  const readyCount = result?.files_checked || files.length;
  const hasProblems = !loading && Boolean(result?.files_with_issues);
  const allClear = !loading && readyCount > 0 && !result?.files_with_issues;
  const nothingChecked = !loading && readyCount === 0 && totalFiles > 0;
  const hasReadyFiles = files.length > 0;

  return (
    <div className={`rounded-xl border p-4 space-y-4 ${boxCls}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${theme.text}`}>DB Check</p>
          <p className={`mt-1 text-xs leading-relaxed ${theme.textSub}`}>
            Validates <span className="font-mono">tbl_job_trans</span> records in the database.
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onRecheck}
            disabled={loading}
            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              d
                ? "border-blue-500/50 text-blue-300 hover:border-blue-400 hover:text-blue-200"
                : "border-blue-300 text-blue-700 hover:border-blue-400 hover:text-blue-800"
            }`}
          >
            Recheck
          </button>
          <button
            type="button"
            onClick={onClose}
            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${theme.textSub} hover:text-blue-400`}
          >
            Close
          </button>
        </div>
      </div>

      <div className={`grid gap-3 sm:grid-cols-2 rounded-lg border px-3 py-3 ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
        <div>
          <p className={`text-[10px] font-bold uppercase tracking-wider ${theme.textMuted}`}>Project ID</p>
          <p className={`mt-1 font-mono text-sm ${theme.text}`}>{projectId.trim() || "—"}</p>
        </div>
        <div>
          <p className={`text-[10px] font-bold uppercase tracking-wider ${theme.textMuted}`}>Location / Custom ID</p>
          <p className={`mt-1 font-mono text-sm ${theme.text}`}>{locationId.trim() || "—"}</p>
        </div>
      </div>

      {loading ? (
        <div className={`flex items-center gap-2 text-sm ${theme.textMuted}`}>
          <span className="inline-block h-3 w-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
          <span>
            {hasReadyFiles
              ? `Validating database records… ${readyCount} of ${totalFiles} ready`
              : "Validating database records…"}
          </span>
        </div>
      ) : null}

      {nothingChecked ? (
        <p className={`text-sm leading-relaxed ${theme.textMuted}`}>{DB_CHECK_NO_RECORDS_MESSAGE}</p>
      ) : null}

      {hasReadyFiles ? (
        <>
          {!loading ? (
            <div className={`rounded-lg border px-3 py-2 text-sm ${hasProblems ? theme.warning : theme.success}`}>
              {hasProblems ? (
                <p>
                  Validation found issues in {result.files_with_issues} of {readyCount} checked file(s) (
                  {result.total_issues} total).
                </p>
              ) : (
                <p>
                  Validation passed — {readyCount} file{readyCount === 1 ? "" : "s"} checked in the database with no
                  data quality issues.
                </p>
              )}
            </div>
          ) : (
            <div className={`rounded-lg border px-3 py-2 text-sm ${theme.cardInner}`}>
              <p className={theme.textSub}>
                {result.files_with_issues > 0
                  ? `${result.total_issues} issue(s) found so far in ${readyCount} file(s). Still validating…`
                  : `${readyCount} file(s) validated so far with no issues. Still validating…`}
              </p>
            </div>
          )}

          {hasProblems ? (
            <p className={`text-sm leading-relaxed border-l-2 pl-3 ${d ? "border-amber-500/70" : "border-amber-400"}`}>
              {DB_CHECK_ISSUE_MESSAGE}
            </p>
          ) : null}

          <ul className="space-y-3 max-h-[28rem] overflow-y-auto">
            {files.map((file) => {
              const fileIssueTotal = Object.values(file.issue_counts || {}).reduce((a, b) => a + b, 0);
              return (
                <li key={file.object_name} className={`rounded-lg border p-3 ${innerCls}`}>
                  <div className="flex items-start justify-between gap-2">
                    <p className={`font-mono text-xs break-all font-medium ${theme.text}`}>{file.file_name}</p>
                    <span
                      className={`flex-shrink-0 text-[10px] font-bold uppercase tracking-wide ${
                        file.ok ? "text-emerald-500" : "text-amber-400"
                      }`}
                    >
                      {file.ok ? "Validated" : `${fileIssueTotal} issue(s)`}
                    </span>
                  </div>

                  {file.ok ? (
                    <p className={`mt-2 text-xs ${theme.textSub}`}>
                      Database records look good — no missing intervals, empty counts, or invalid values found.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {ISSUE_SECTIONS.map(({ key, label, detail }) => {
                        const items = file.issues?.[key] || [];
                        if (!items.length) return null;
                        return (
                          <details key={key} className="group" open>
                            <summary className={`cursor-pointer text-xs font-semibold ${theme.textSub}`}>
                              {label}{" "}
                              <span className="tabular-nums text-amber-400/90">({items.length})</span>
                            </summary>
                            <ul className={`mt-1.5 space-y-1 text-xs font-mono ${theme.textMuted}`}>
                              {items.slice(0, 12).map((item, idx) => (
                                <li key={`${key}-${idx}`} className="break-all">
                                  {detail(item)}
                                </li>
                              ))}
                              {items.length > 12 ? (
                                <li className="font-sans not-italic">+{items.length - 12} more</li>
                              ) : null}
                            </ul>
                          </details>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/**
 * Floating left-side tab to open database validation after a successful BT upload.
 */
export function BtDbValidationTab({ open, onClick, loading, hasIssues, issueCount, theme, d }) {
  const base =
    "absolute left-0 top-8 z-20 -translate-x-[calc(100%-6px)] flex flex-col items-center justify-center gap-1 rounded-l-xl rounded-r-md border px-2 py-3 text-[10px] font-bold uppercase tracking-wider shadow-lg transition-all duration-150";
  const tone = open
    ? "border-blue-500 bg-blue-600 text-white"
    : hasIssues === false
      ? d
        ? "border-emerald-700/60 bg-emerald-950/90 text-emerald-300 hover:border-emerald-500"
        : "border-emerald-300 bg-emerald-50 text-emerald-700 hover:border-emerald-400"
      : hasIssues === true
        ? d
          ? "border-amber-600/60 bg-amber-950/90 text-amber-300 hover:border-amber-500"
          : "border-amber-300 bg-amber-50 text-amber-800 hover:border-amber-400"
        : d
          ? "border-[#1e3052] bg-[#0a1525] text-slate-200 hover:border-blue-500/60"
          : "border-slate-300 bg-white text-slate-700 hover:border-blue-400";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label="Open database validation"
      title="DB Check"
      className={`${base} ${tone}`}
    >
      <span className="[writing-mode:vertical-rl] rotate-180">DB Check</span>
      {loading ? <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" /> : null}
      {!loading && issueCount > 0 ? (
        <span className="tabular-nums text-[9px] font-bold">{issueCount > 99 ? "99+" : issueCount}</span>
      ) : null}
    </button>
  );
}
