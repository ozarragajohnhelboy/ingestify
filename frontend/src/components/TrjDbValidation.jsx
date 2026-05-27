const RUN_ISSUE_SECTIONS = [
  { key: "missing_latest_run", label: "Latest TRJ run found", detail: (item) => item.detail },
  { key: "missing_intervals", label: "Missing file coverage", detail: (item) => item.detail },
  {
    key: "db_missing_intervals",
    label: "Missing data intervals",
    detail: (item) => `${item.detail}${item.file_name ? ` Source file: ${item.file_name}.` : ""}`,
  },
  { key: "files_without_capture_time", label: "Files without capture time", detail: (item) => `${item.file_name} - ${item.detail}` },
];

const FILE_ISSUE_SECTIONS = [
  { key: "empty_intervals", label: "Missing data in file", detail: (item) => item.detail },
  { key: "null_intervals", label: "Rows without interval_start", detail: (item) => `${item.interval} - ${item.count} row(s)` },
  { key: "null_movements", label: "Rows without movement", detail: (item) => `${item.interval} - ${item.count} row(s)` },
  { key: "null_count_values", label: "Rows with null count_value", detail: (item) => `${item.interval} - ${item.count} row(s)` },
  { key: "unexpected_count_values", label: "Rows with unexpected count_value", detail: (item) => `${item.interval} - ${item.count} row(s)` },
  { key: "missing_entry_exit", label: "Rows missing entry/exit", detail: (item) => `${item.interval} - ${item.count} value(s)` },
  {
    key: "row_count_mismatches",
    label: "Row count mismatches",
    detail: (item) => `${item.interval} - expected ${item.expected}, found ${item.actual}`,
  },
];

function issueCount(items) {
  return Array.isArray(items) ? items.length : 0;
}

function IssueList({ sections, issues, theme, showPassed = false }) {
  return (
    <div className="mt-3 space-y-2">
      {sections.map(({ key, label, detail }) => {
        const items = issues?.[key] || [];
        if (!items.length) {
          if (!showPassed) return null;
          return (
            <div key={key} className={`flex items-center justify-between gap-3 text-xs ${theme.textSub}`}>
              <span>{label}</span>
              <span className="flex-shrink-0 font-bold uppercase tracking-wide text-emerald-500">✓ Passed</span>
            </div>
          );
        }
        return (
          <details key={key} className="group" open>
            <summary className={`cursor-pointer text-xs font-semibold ${theme.textSub}`}>
              {label} <span className="tabular-nums text-amber-400/90">({items.length} issue{items.length === 1 ? "" : "s"})</span>
            </summary>
            <ul className={`mt-1.5 space-y-1 text-xs font-mono ${theme.textMuted}`}>
              {items.slice(0, 12).map((item, idx) => (
                <li key={`${key}-${idx}`} className="break-all">
                  {detail(item)}
                </li>
              ))}
              {items.length > 12 ? (
                <li className={`${theme.textMuted} not-italic font-sans`}>+{items.length - 12} more</li>
              ) : null}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

function ValidationSummary({ result, theme, d }) {
  const summaryCls = d ? "border-[#1e3052] bg-[#070d1a]/60" : "border-slate-200 bg-white/70";
  const fileIssueCounts = FILE_ISSUE_SECTIONS.reduce((acc, section) => {
    acc[section.key] = (result.results || []).reduce(
      (total, file) => total + issueCount(file.issues?.[section.key]),
      0
    );
    return acc;
  }, {});
  const rows = [
    ...RUN_ISSUE_SECTIONS.map((section) => ({
      key: `run-${section.key}`,
      label: section.label,
      count: issueCount(result.run_issues?.[section.key]),
    })),
    ...FILE_ISSUE_SECTIONS.map((section) => ({
      key: `file-${section.key}`,
      label: section.label,
      count: fileIssueCounts[section.key] || 0,
    })),
  ];

  return (
    <div className={`rounded-lg border p-3 ${summaryCls}`}>
      <p className={`text-xs font-semibold ${theme.textSub}`}>Validation summary</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <div key={row.key} className={`flex items-center justify-between gap-3 text-xs ${theme.textSub}`}>
            <span>{row.label}</span>
            {row.count > 0 ? (
              <span className="flex-shrink-0 font-bold uppercase tracking-wide text-amber-400">
                {row.count} issue{row.count === 1 ? "" : "s"}
              </span>
            ) : (
              <span className="flex-shrink-0 font-bold uppercase tracking-wide text-emerald-500">✓ Passed</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * TRJ Upload validation part 2 - latest-run database-only quality results.
 */
export function TrjDbValidationPanel({ result, loading, error, onClose, theme, d }) {
  const boxCls = d ? "border-[#1e3052] bg-[#0a1525]/70" : "border-slate-200 bg-slate-50/90";
  const innerCls = d ? "border-[#1e3052] bg-[#070d1a]/60" : "border-slate-200 bg-white/70";

  return (
    <div className={`mb-5 rounded-xl border p-4 space-y-4 ${boxCls}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${theme.text}`}>Database validation (Part 2)</p>
          <p className={`mt-1 text-xs leading-relaxed ${theme.textSub}`}>
            Checks the latest TRJ ingest run only, using the saved database records.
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

      {loading ? <p className={`text-sm ${theme.textMuted}`}>Checking latest TRJ database records...</p> : null}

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
              <p>No data quality issues found in {result.files_checked} TRJ file(s).</p>
            ) : (
              <p>
                Found {result.total_issues} issue(s) in the latest run across {result.files_checked} TRJ file(s).
              </p>
            )}
            {result.run_created_at ? (
              <p className={`mt-1 text-xs ${theme.textMuted}`}>Latest run: {result.run_created_at}</p>
            ) : null}
          </div>

          <ValidationSummary result={result} theme={theme} d={d} />

          <div className={`rounded-lg border p-3 ${innerCls}`}>
            <p className={`text-xs font-semibold ${theme.textSub}`}>Run-level checks</p>
            <IssueList sections={RUN_ISSUE_SECTIONS} issues={result.run_issues} theme={theme} />
          </div>

          <ul className="space-y-3 max-h-[28rem] overflow-y-auto">
            {result.results?.map((file) => {
              const fileIssueTotal = Object.values(file.issue_counts || {}).reduce((a, b) => a + b, 0);
              return (
                <li key={file.trans_id || file.object_name} className={`rounded-lg border p-3 ${innerCls}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className={`font-mono text-xs break-all font-medium ${theme.text}`}>{file.file_name}</p>
                      <p className={`mt-1 text-[11px] ${theme.textMuted}`}>
                        {file.capture_interval || "No capture interval"} - {file.row_count} row(s)
                      </p>
                    </div>
                    <span
                      className={`flex-shrink-0 text-[10px] font-bold uppercase tracking-wide ${
                        file.ok ? "text-emerald-500" : "text-amber-400"
                      }`}
                    >
                      {file.ok ? "OK" : `${fileIssueTotal} issue(s)`}
                    </span>
                  </div>

                  {!file.ok ? <IssueList sections={FILE_ISSUE_SECTIONS} issues={file.issues} theme={theme} /> : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}
