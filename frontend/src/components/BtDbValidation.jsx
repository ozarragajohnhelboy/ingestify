/** Max issue rows shown per category; additional issues are summarized below. */
const ISSUE_PREVIEW_ROWS = 3;

function linePrefix(item) {
  const line = item?.line;
  if (line == null || line === "") return "";
  return `Line ${line} · `;
}

const ISSUE_SECTIONS = [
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
    key: "null_count_values",
    label: "Null count values in database",
    detail: (item) => `${linePrefix(item)}${item.interval} · ${item.column}`,
  },
  {
    key: "validation_incomplete",
    label: "Validation could not run",
    detail: (item) => item.detail || "Could not read uploaded CSV cell data.",
  },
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
  const filesWithProblems = files.filter((f) => !f.ok);
  const totalFiles = result?.total_files || files.length;
  const readyCount = result?.files_checked || files.length;
  const hasReadyFiles = files.length > 0;

  const filesWithIssues = filesWithProblems.length;
  const hasProblems = !loading && filesWithIssues > 0;
  const nothingChecked = !loading && readyCount === 0 && totalFiles > 0;

  return (
    <div className={`rounded-xl border p-4 space-y-4 ${boxCls}`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${theme.text}`}>DB Check</p>
          <p className={`mt-1 text-xs leading-relaxed ${theme.textSub}`}>
            Validates records in the database.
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

      {/* Project meta */}
      <div className={`rounded-lg border px-3 py-3 ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
        <p className={`text-[10px] font-bold uppercase tracking-wider ${theme.textMuted}`}>Project ID</p>
        <p className={`mt-1 font-mono text-sm ${theme.text}`}>{projectId.trim() || "—"}</p>
      </div>

      {/* Loading spinner */}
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

      {/* No records yet */}
      {nothingChecked ? (
        <p className={`text-sm leading-relaxed ${theme.textMuted}`}>{DB_CHECK_NO_RECORDS_MESSAGE}</p>
      ) : null}

      {hasReadyFiles ? (
        <>
          {/* Summary bar */}
          {!loading ? (
            <div className={`rounded-lg border px-3 py-2 text-sm ${hasProblems ? theme.warning : theme.success}`}>
              {hasProblems ? (
                <p>
                  Validation found issues in {filesWithIssues} of {readyCount} checked file(s) (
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

          {/* Global issue instruction (only for non-acknowledged real problems) */}
          {hasProblems ? (
            <p className={`text-sm leading-relaxed border-l-2 pl-3 ${d ? "border-amber-500/70" : "border-amber-400"}`}>
              {DB_CHECK_ISSUE_MESSAGE}
            </p>
          ) : null}

          {/* Per-file list — only files with issues */}
          {filesWithProblems.length > 0 ? (
          <ul className="space-y-3 max-h-[28rem] overflow-y-auto">
            {filesWithProblems.map((file) => {
              const fileIssueTotal = Object.values(file.issue_counts || {}).reduce((a, b) => a + b, 0);

              return (
                <li key={file.object_name} className={`rounded-lg border p-3 ${innerCls}`}>
                  <div className="flex items-start justify-between gap-2">
                    <p className={`font-mono text-xs break-all font-medium ${theme.text}`}>{file.file_name}</p>
                    <span className="flex-shrink-0 text-[10px] font-bold uppercase tracking-wide text-amber-400">
                      {fileIssueTotal} issue(s)
                    </span>
                  </div>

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
                            {items.slice(0, ISSUE_PREVIEW_ROWS).map((item, idx) => (
                              <li key={`${key}-${idx}`} className="break-all">
                                {detail(item)}
                              </li>
                            ))}
                          </ul>
                          {items.length > ISSUE_PREVIEW_ROWS ? (
                            <p className={`mt-1 text-[11px] font-sans ${theme.textMuted}`}>
                              +{items.length - ISSUE_PREVIEW_ROWS} more issue
                              {items.length - ISSUE_PREVIEW_ROWS === 1 ? "" : "s"} in this category
                            </p>
                          ) : null}
                        </details>
                      );
                    })}
                  </div>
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

/**
 * Floating left-side tab to open database validation after a successful BT upload.
 */
export function BtDbValidationTab({ open, onClick, loading, hasIssues, issueCount, theme, d }) {
  const base =
    "flex flex-col items-center justify-center gap-1 rounded-l-xl rounded-r-md border px-2 py-3 text-[10px] font-bold uppercase tracking-wider shadow-lg transition-all duration-150 w-[42px]";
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
