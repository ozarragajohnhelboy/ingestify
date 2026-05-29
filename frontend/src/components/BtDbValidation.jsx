import { useMemo, useState } from "react";

const ISSUE_SECTIONS = [
  { key: "missing_intervals", label: "Missing intervals", detail: (item) => item.interval },
  { key: "empty_cells", label: "Empty count cells", detail: (item) => `${item.time} · ${item.column}` },
  {
    key: "decimal_count_cells",
    label: "Decimal count cells",
    detail: (item) => `${item.time} · ${item.column} = "${item.value}" (must be whole number)`,
  },
  {
    key: "negative_count_cells",
    label: "Negative count cells",
    detail: (item) => `${item.time} · ${item.column} = "${item.value}" (must be zero or greater)`,
  },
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

/** Returns true if a file's ONLY issues are missing_intervals (no cell/null issues). */
function onlyMissingIntervals(file) {
  const c = file.issue_counts || {};
  return (
    (c.missing_intervals || 0) > 0 &&
    (c.empty_cells || 0) === 0 &&
    (c.decimal_count_cells || 0) === 0 &&
    (c.negative_count_cells || 0) === 0 &&
    (c.invalid_numeric_cells || 0) === 0 &&
    (c.null_count_values || 0) === 0 &&
    (c.db_missing_intervals || 0) === 0
  );
}

function parseIntervalText(text) {
  // Expected from backend: "MM/DD/YYYY HH:MM"
  if (!text || typeof text !== "string") return null;
  const m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const [, mm, dd, yyyy, hh, min] = m;
  return new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(min), 0, 0);
}

function formatHm(date) {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function summarizeMissingIntervalLoss(file) {
  const items = file?.issues?.missing_intervals || [];
  if (!items.length) return "";
  const parsed = items
    .map((x) => parseIntervalText(x?.interval))
    .filter(Boolean)
    .sort((a, b) => a.getTime() - b.getTime());
  if (!parsed.length) return "";
  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  return `from ${formatHm(first)} to ${formatHm(last)} lost`;
}

/**
 * BT Upload validation part 2 — full-screen view when DB Check tab is open.
 */
export function BtDbValidationPanel({
  projectId,
  result,
  loading,
  acknowledgedMap = {},
  onClose,
  onRecheck,
  onToggleAcknowledge,
  onAcknowledgeAll,
  theme,
  d,
}) {
  const boxCls = d ? "border-[#1e3052] bg-[#0a1525]/70" : "border-slate-200 bg-slate-50/90";
  const innerCls = d ? "border-[#1e3052] bg-[#070d1a]/60" : "border-slate-200 bg-white/70";

  const [showApplyAllPrompt, setShowApplyAllPrompt] = useState(false);

  const files = result?.results || [];
  const totalFiles = result?.total_files || files.length;
  const readyCount = result?.files_checked || files.length;
  const hasReadyFiles = files.length > 0;

  // Effective ok: file.ok OR (only missing_intervals AND user acknowledged)
  const isAcknowledged = (objectName) => Boolean(acknowledgedMap?.[objectName]);
  const isEffectivelyOk = (file) =>
    file.ok || (onlyMissingIntervals(file) && isAcknowledged(file.object_name));

  const missingOnlyFiles = useMemo(
    () => files.filter((f) => !f.ok && onlyMissingIntervals(f)),
    [files]
  );
  const acknowledgedMissingOnlyCount = useMemo(
    () => missingOnlyFiles.filter((f) => isAcknowledged(f.object_name)).length,
    [missingOnlyFiles, acknowledgedMap]
  );
  const unacknowledgedMissingOnlyFiles = useMemo(
    () => missingOnlyFiles.filter((f) => !isAcknowledged(f.object_name)),
    [missingOnlyFiles, acknowledgedMap]
  );

  const effectiveFilesWithIssues = files.filter((f) => !isEffectivelyOk(f)).length;
  const hasProblems = !loading && effectiveFilesWithIssues > 0;
  const allClear = !loading && readyCount > 0 && effectiveFilesWithIssues === 0;
  const nothingChecked = !loading && readyCount === 0 && totalFiles > 0;

  return (
    <div className={`rounded-xl border p-4 space-y-4 ${boxCls}`}>
      {/* Header */}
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
                  Validation found issues in {effectiveFilesWithIssues} of {readyCount} checked file(s) (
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

          {/* Per-file list */}
          <ul className="space-y-3 max-h-[28rem] overflow-y-auto">
            {files.map((file) => {
              const acked = isAcknowledged(file.object_name);
              const effectivelyOk = isEffectivelyOk(file);
              const fileIssueTotal = Object.values(file.issue_counts || {}).reduce((a, b) => a + b, 0);
              const canAck = !file.ok && onlyMissingIntervals(file);

              return (
                <li key={file.object_name} className={`rounded-lg border p-3 ${innerCls}`}>
                  {/* File name + status badge */}
                  <div className="flex items-start justify-between gap-2">
                    <p className={`font-mono text-xs break-all font-medium ${theme.text}`}>{file.file_name}</p>
                    <span
                      className={`flex-shrink-0 text-[10px] font-bold uppercase tracking-wide ${
                        effectivelyOk
                          ? acked
                            ? d ? "text-blue-400" : "text-blue-600"
                            : "text-emerald-500"
                          : "text-amber-400"
                      }`}
                    >
                      {effectivelyOk
                        ? acked
                          ? "Acknowledged"
                          : "Validated"
                        : `${fileIssueTotal} issue(s)`}
                    </span>
                  </div>

                  {/* File content */}
                  {effectivelyOk && !acked ? (
                    <p className={`mt-2 text-xs ${theme.textSub}`}>
                      Database records look good — no missing intervals, empty counts, or invalid values found.
                    </p>
                  ) : effectivelyOk && acked ? (
                    <p className={`mt-2 text-xs ${d ? "text-blue-400/80" : "text-blue-600/80"}`}>
                      Missing time gaps were marked as intentional. Data is accepted as-is.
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

                  {/* Acknowledge checkbox — shown only when the ONLY issue is missing intervals */}
                  {canAck ? (
                    <label
                      className={`mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors ${
                        acked
                          ? d
                            ? "border-blue-500/50 bg-blue-950/40 text-blue-300"
                            : "border-blue-300 bg-blue-50 text-blue-700"
                          : d
                          ? "border-amber-700/40 bg-amber-950/20 text-amber-200 hover:border-amber-600/60"
                          : "border-amber-200 bg-amber-50/60 text-amber-900 hover:border-amber-300"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={acked}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          onToggleAcknowledge?.(file.object_name, checked);
                          if (
                            checked &&
                            acknowledgedMissingOnlyCount + 1 >= 2 &&
                            unacknowledgedMissingOnlyFiles.length > 0
                          ) {
                            setShowApplyAllPrompt(true);
                          }
                        }}
                        className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 accent-blue-500 cursor-pointer"
                      />
                      <span className="text-xs leading-relaxed">
                        <span className="font-semibold block mb-0.5">
                          {acked
                            ? "Marked as usual — time gaps are intentional."
                            : "Are these time gaps usual for this location?"}
                        </span>
                        {!acked ? (
                          <span className={`font-normal ${d ? "text-amber-300/70" : "text-amber-700/70"}`}>
                            Check this if the user only counts during specific hours (e.g., 7:00–19:00). Tick to
                            acknowledge and accept the gaps as valid.
                          </span>
                        ) : null}
                        {summarizeMissingIntervalLoss(file) ? (
                          <span className={`mt-1 block font-mono ${d ? "text-blue-300/80" : "text-blue-700/80"}`}>
                            {summarizeMissingIntervalLoss(file)}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {showApplyAllPrompt ? (
            <div
              className={`rounded-lg border px-3 py-3 text-sm ${
                d
                  ? "border-blue-600/50 bg-blue-950/30 text-blue-200"
                  : "border-blue-300 bg-blue-50 text-blue-800"
              }`}
            >
              <p className="font-semibold text-xs mb-2">
                Apply acknowledgement to all missing-interval files?
              </p>
              <ul className={`mb-3 max-h-28 overflow-y-auto text-xs space-y-1.5 ${theme.textSub}`}>
                {unacknowledgedMissingOnlyFiles.map((f) => {
                  const lossSummary = summarizeMissingIntervalLoss(f);
                  return (
                    <li
                      key={f.object_name}
                      className="flex items-center justify-between gap-3"
                    >
                      <p className="font-mono min-w-0 flex-1 truncate" title={f.file_name}>
                        {f.file_name}
                      </p>
                      {lossSummary ? (
                        <p
                          className={`font-mono flex-shrink-0 whitespace-nowrap ${
                            d ? "text-blue-300/80" : "text-blue-700/80"
                          }`}
                        >
                          {lossSummary}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onAcknowledgeAll?.();
                    setShowApplyAllPrompt(false);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                    d
                      ? "border-blue-500/60 text-blue-300 hover:border-blue-400"
                      : "border-blue-300 text-blue-700 hover:border-blue-400"
                  }`}
                >
                  Apply to all
                </button>
                <button
                  type="button"
                  onClick={() => setShowApplyAllPrompt(false)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${theme.textSub}`}
                >
                  Not now
                </button>
              </div>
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
