const ISSUE_SECTIONS = [
  { key: "missing_intervals", label: "Missing intervals", detail: (item) => item.interval },
  { key: "db_missing_intervals", label: "Missing intervals in database", detail: (item) => item.interval },
  { key: "empty_cells", label: "Empty count cells", detail: (item) => `${item.time} · ${item.column}` },
  {
    key: "invalid_numeric_cells",
    label: "Non-numeric count cells",
    detail: (item) => `${item.time} · ${item.column} = "${item.value}"`,
  },
  { key: "null_count_values", label: "Null count values in database", detail: (item) => `${item.interval} · ${item.column}` },
];

/**
 * BT Upload validation part 2 — tbl_job_trans / CSV data quality results.
 */
export function BtDbValidationPanel({ result, loading, error, onClose, theme, d }) {
  const boxCls = d ? "border-[#1e3052] bg-[#0a1525]/70" : "border-slate-200 bg-slate-50/90";
  const innerCls = d ? "border-[#1e3052] bg-[#070d1a]/60" : "border-slate-200 bg-white/70";

  return (
    <div className={`mb-5 rounded-xl border p-4 space-y-4 ${boxCls}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${theme.text}`}>Database validation (Part 2)</p>
          <p className={`mt-1 text-xs leading-relaxed ${theme.textSub}`}>
            Checks missing 15-minute intervals, empty count cells, non-numeric values, and null counts in{" "}
            <span className="font-mono">tbl_job_trans</span>.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={`flex-shrink-0 rounded-lg border px-2.5 py-1 text-xs font-semibold ${theme.textSub} hover:text-blue-400`}
        >
          Close
        </button>
      </div>

      {loading ? <p className={`text-sm ${theme.textMuted}`}>Checking database records…</p> : null}

      {error ? (
        <div className={`rounded-lg border px-3 py-2 text-sm ${theme.errBox}`}>
          <p>{error.summary}</p>
          {error.technical ? (
            <pre className={`mt-2 whitespace-pre-wrap text-xs font-mono ${theme.textMuted}`}>{error.technical}</pre>
          ) : null}
        </div>
      ) : null}

      {!loading && !error && result ? (
        <>
          <div className={`rounded-lg border px-3 py-2 text-sm ${result.ok ? theme.success : theme.warning}`}>
            {result.ok ? (
              <p>No data quality issues found in {result.files_checked} CSV file(s).</p>
            ) : (
              <p>
                Found {result.total_issues} issue(s) across {result.files_with_issues} of {result.files_checked}{" "}
                checked file(s).
              </p>
            )}
          </div>

          <ul className="space-y-3 max-h-[28rem] overflow-y-auto">
            {result.results
              ?.filter((file) => !file.skipped)
              .map((file) => {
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
                        {file.ok ? "OK" : `${fileIssueTotal} issue(s)`}
                      </span>
                    </div>

                    {!file.ok ? (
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
                                  <li className={`${theme.textMuted} not-italic font-sans`}>
                                    +{items.length - 12} more
                                  </li>
                                ) : null}
                              </ul>
                            </details>
                          );
                        })}
                      </div>
                    ) : null}
                  </li>
                );
              })}
          </ul>

          {result.results?.some((file) => file.skipped) ? (
            <div className={`rounded-lg border px-3 py-2 text-xs ${theme.cardInner}`}>
              <p className={`font-semibold ${theme.textSub}`}>Skipped files</p>
              <ul className={`mt-1 space-y-1 ${theme.textMuted}`}>
                {result.results
                  .filter((file) => file.skipped)
                  .map((file) => (
                    <li key={`skip-${file.object_name}`} className="font-mono break-all">
                      {file.file_name}: {file.skip_reason}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}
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
      title="Database validation (Part 2)"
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
