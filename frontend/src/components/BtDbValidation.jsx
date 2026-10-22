import { useMemo, useState } from "react";
import { BT_CATEGORY_COLORS, buildBtDataQualityModel } from "../lib/btDbValidationModel.js";

/** Visible rows before the issue-detail list scrolls. */
const ISSUE_DETAIL_MAX_VISIBLE_ROWS = 5;
const ISSUE_DETAIL_ROW_HEIGHT_REM = 2.25;

const HIDDEN_BT_QUALITY_KEYS = new Set(["validation_incomplete", "not_plotted_to_db"]);

const DB_CHECK_NO_RECORDS_MESSAGE =
  "No database records found for the uploaded CSV files yet.";

function categoryColor(key, d) {
  const palette = BT_CATEGORY_COLORS[key] || { light: "#64748b", dark: "#94a3b8" };
  return d ? palette.dark : palette.light;
}

function issueChipCls(count, d, tone = "default") {
  if (count > 0) {
    if (tone === "warning") {
      return d ? "bg-amber-500/15 text-amber-300 border-amber-700/40" : "bg-amber-50 text-amber-700 border-amber-200";
    }
    if (tone === "missing") {
      return d ? "bg-slate-500/15 text-slate-300 border-slate-600/40" : "bg-slate-100 text-slate-600 border-slate-200";
    }
    return d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200";
  }
  return d ? "bg-green-500/15 text-green-300 border-green-700/40" : "bg-green-50 text-green-700 border-green-200";
}

function MetricTile({ d, label, value, accent, sub }) {
  return (
    <div className={`rounded-xl border px-4 py-3 min-w-0 overflow-hidden ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
      <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 truncate ${d ? "text-slate-500" : "text-slate-400"}`}>
        {label}
      </p>
      <p className={`text-xl font-bold tabular-nums leading-tight break-words ${accent}`} title={String(value)}>{value}</p>
      {sub ? <p className={`text-[11px] mt-1 truncate ${d ? "text-slate-500" : "text-slate-500"}`}>{sub}</p> : null}
    </div>
  );
}

const BT_DETAIL_COLUMNS = {
  template: "minmax(8rem, 1.1fr) auto minmax(4.5rem, 0.7fr) minmax(4.5rem, 0.7fr) minmax(10rem, 1.4fr)",
  headers: [
    { key: "file", label: "File", className: "" },
    { key: "line", label: "Line", className: "w-16 text-center" },
    { key: "time", label: "Time / Interval", className: "min-w-[5rem]" },
    { key: "column", label: "Column", className: "min-w-[5rem]" },
    { key: "detail", label: "Detail", className: "text-right" },
  ],
  cells: (row, dark) => (
    <>
      <span
        className={`font-mono text-[11px] font-medium leading-snug break-all pr-2 ${dark ? "text-slate-200" : "text-slate-700"}`}
        title={row.fileName}
      >
        {row.fileName}
      </span>
      <span className={`w-16 text-center tabular-nums ${dark ? "text-slate-400" : "text-slate-500"}`}>{row.line}</span>
      <span className={`font-mono text-[11px] truncate ${dark ? "text-slate-300" : "text-slate-600"}`}>{row.time}</span>
      <span className={`font-mono text-[11px] truncate ${dark ? "text-slate-300" : "text-slate-600"}`}>{row.column}</span>
      <div className="flex flex-col items-end gap-0.5 min-w-0 pl-2">
        {row.badge ? (
          <span
            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border truncate max-w-full ${issueChipCls(1, dark, row.badgeTone || "default")}`}
          >
            {row.badge.label}
          </span>
        ) : null}
        {row.detail && row.detail !== "—" && row.detail !== row.badge?.label ? (
          <span
            className={`text-[11px] leading-snug text-right break-words max-w-full ${dark ? "text-slate-300" : "text-slate-600"}`}
            title={row.detail}
          >
            {row.detail}
          </span>
        ) : !row.badge ? (
          <span className={`text-[11px] font-mono truncate max-w-full ${dark ? "text-slate-400" : "text-slate-500"}`}>
            {row.detail}
          </span>
        ) : null}
      </div>
    </>
  ),
};

const BT_EMPTY_CELLS_DETAIL_COLUMNS = {
  template: "minmax(8rem, 1.1fr) auto minmax(4.5rem, 0.7fr) minmax(4.5rem, 0.7fr)",
  headers: BT_DETAIL_COLUMNS.headers.filter((header) => header.key !== "detail"),
  cells: (row, dark) => (
    <>
      <span
        className={`font-mono text-[11px] font-medium leading-snug break-all pr-2 ${dark ? "text-slate-200" : "text-slate-700"}`}
        title={row.fileName}
      >
        {row.fileName}
      </span>
      <span className={`w-16 text-center tabular-nums ${dark ? "text-slate-400" : "text-slate-500"}`}>{row.line}</span>
      <span className={`font-mono text-[11px] truncate ${dark ? "text-slate-300" : "text-slate-600"}`}>{row.time}</span>
      <span className={`font-mono text-[11px] truncate ${dark ? "text-slate-300" : "text-slate-600"}`}>{row.column}</span>
    </>
  ),
};

const BT_CLASSIFICATION_ISSUE_KEYS = new Set(["missing_class_files", "misspelled_classifications"]);

const BT_CLASSIFICATION_DETAIL_COLUMNS = {
  template: "minmax(10rem, 1.5fr) minmax(5rem, 0.9fr) minmax(4rem, 0.55fr)",
  headers: [
    { key: "file", label: "File", className: "" },
    { key: "class", label: "Class", className: "min-w-[5rem]" },
    { key: "location", label: "Location", className: "min-w-[4rem] tabular-nums" },
  ],
  cells: (row, dark) => (
    <>
      <span
        className={`font-mono text-[11px] font-medium leading-snug break-all pr-2 ${dark ? "text-slate-200" : "text-slate-700"}`}
        title={row.fileName}
      >
        {row.fileName}
      </span>
      <span className={`font-mono text-[11px] truncate ${dark ? "text-slate-300" : "text-slate-600"}`}>
        {row.classLabel ?? "—"}
      </span>
      <span className={`font-mono text-[11px] tabular-nums ${dark ? "text-slate-300" : "text-slate-600"}`}>
        {row.location ?? "—"}
      </span>
    </>
  ),
};

function detailColumnsForCategory(categoryKey) {
  if (categoryKey === "empty_cells") return BT_EMPTY_CELLS_DETAIL_COLUMNS;
  if (BT_CLASSIFICATION_ISSUE_KEYS.has(categoryKey)) return BT_CLASSIFICATION_DETAIL_COLUMNS;
  return BT_DETAIL_COLUMNS;
}

function IssueDetailTable({ d, card, count, rows, categoryKey }) {
  if (count === 0) return null;
  const accent = categoryColor(categoryKey, d);
  const needsScroll = rows.length > ISSUE_DETAIL_MAX_VISIBLE_ROWS;
  const columns = detailColumnsForCategory(categoryKey);

  return (
    <div
      className={`${card} overflow-hidden rounded-lg border ${d ? "border-slate-700/50" : "border-slate-200"}`}
      style={{ borderLeft: `4px solid ${accent}` }}
    >
      <div
        className={`grid text-[10px] font-bold uppercase tracking-wider px-4 py-2 border-b ${d ? "border-slate-700/40 text-slate-500 bg-slate-800/40" : "border-slate-100 text-slate-400 bg-slate-50/80"}`}
        style={{ gridTemplateColumns: columns.template }}
      >
        {columns.headers.map((header) => (
          <span key={header.key} className={header.className}>
            {header.label}
          </span>
        ))}
      </div>
      <div
        className={
          needsScroll
            ? `overflow-y-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`
            : ""
        }
        style={
          needsScroll
            ? { maxHeight: `calc(${ISSUE_DETAIL_MAX_VISIBLE_ROWS} * ${ISSUE_DETAIL_ROW_HEIGHT_REM}rem)` }
            : undefined
        }
      >
        {rows.length === 0 ? (
          <div className={`px-4 py-6 text-center text-xs ${d ? "text-slate-500" : "text-slate-400"}`}>
            No details.
          </div>
        ) : (
          rows.map((row, idx) => (
            <div
              key={idx}
              className={`grid items-center px-4 text-xs border-b last:border-b-0 ${d ? "border-slate-700/30" : "border-slate-100"}`}
              style={{ gridTemplateColumns: columns.template, minHeight: `${ISSUE_DETAIL_ROW_HEIGHT_REM}rem` }}
            >
              {columns.cells(row, d)}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function BtDataQualityContent({ d, theme, result, loading }) {
  const { card } = theme;
  const dataQuality = useMemo(() => buildBtDataQualityModel(result), [result]);
  const [expandedKey, setExpandedKey] = useState(null);
  const [clearBreakdownOpen, setClearBreakdownOpen] = useState(false);

  const filesChecked = result?.files_checked ?? result?.results?.length ?? 0;
  const totalFiles = result?.total_files || filesChecked;
  const breakdown = dataQuality.issueBreakdown.filter((item) => !HIDDEN_BT_QUALITY_KEYS.has(item.key));
  const totalIssues = breakdown.reduce((sum, item) => sum + item.count, 0);
  const orderedBreakdown = [...breakdown].sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));
  const clearRows = orderedBreakdown.filter((item) => !(item.count > 0));
  const primaryRows = totalIssues > 0 ? orderedBreakdown.filter((item) => item.count > 0) : orderedBreakdown;
  const breakdownOpen = totalIssues > 0 || clearBreakdownOpen;
  const categoriesWithIssues = breakdown.filter((item) => item.count > 0).length;
  const filesWithIssues = dataQuality.filesWithIssues;

  const showBlockingSpinner = loading && filesChecked === 0 && !(result?.results?.length);

  if (showBlockingSpinner) {
    return (
      <div className={`flex items-center gap-2 text-sm ${theme.textMuted}`}>
        <span className="inline-block h-3 w-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
        <span>Validating database records…</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {loading && filesChecked > 0 ? (
        <p className={`text-xs ${theme.textMuted}`}>
          Refreshing from database… {filesChecked} of {totalFiles} files checked
        </p>
      ) : null}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricTile
          d={d}
          label="Files Checked"
          value={filesChecked.toLocaleString()}
          accent={d ? "text-sky-400" : "text-sky-700"}
          sub={totalFiles > filesChecked ? `of ${totalFiles} uploaded` : undefined}
        />
        <MetricTile
          d={d}
          label="Quality Issues"
          value={totalIssues.toLocaleString()}
          accent={
            totalIssues > 0 ? (d ? "text-red-400" : "text-red-600") : d ? "text-emerald-400" : "text-emerald-600"
          }
        />
        <MetricTile
          d={d}
          label="Categories Affected"
          value={categoriesWithIssues.toLocaleString()}
          accent={
            categoriesWithIssues > 0 ? (d ? "text-amber-400" : "text-amber-600") : d ? "text-emerald-400" : "text-emerald-600"
          }
          sub={`out of ${breakdown.length} ${breakdown.length === 1 ? "category" : "categories"}`}
        />
        <MetricTile
          d={d}
          label="Files with Issues"
          value={filesWithIssues.toLocaleString()}
          accent={
            filesWithIssues > 0 ? (d ? "text-red-400" : "text-red-600") : d ? "text-emerald-400" : "text-emerald-600"
          }
          sub={filesChecked > 0 ? `of ${filesChecked} checked` : undefined}
        />
      </div>

      <div className={`${card} p-4 sm:p-5`}>
        <div
          className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${breakdownOpen ? "mb-4" : ""} ${totalIssues === 0 ? "cursor-pointer" : ""}`}
          onClick={totalIssues === 0 ? () => setClearBreakdownOpen((open) => !open) : undefined}
          onKeyDown={totalIssues === 0 ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setClearBreakdownOpen((open) => !open); } } : undefined}
          role={totalIssues === 0 ? "button" : undefined}
          tabIndex={totalIssues === 0 ? 0 : undefined}
          aria-expanded={totalIssues === 0 ? clearBreakdownOpen : undefined}
        >
          <div className="flex items-center gap-3 min-w-0">
            {totalIssues === 0 && (
              <span className={`text-[10px] transition-transform duration-200 shrink-0 ${clearBreakdownOpen ? "rotate-90" : ""} ${d ? "text-slate-500" : "text-slate-400"}`}>▶</span>
            )}
            <p className={`text-xs font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-400" : "text-slate-500"}`}>
              Issue Breakdown
            </p>
            {totalIssues > 0 && clearRows.length > 0 && (
              <button
                type="button"
                onClick={() => setClearBreakdownOpen((open) => !open)}
                aria-expanded={clearBreakdownOpen}
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${d ? "text-slate-400 hover:text-slate-200" : "text-slate-500 hover:text-slate-800"}`}
              >
                <span>
                  {clearRows.length} other {clearRows.length === 1 ? "category" : "categories"}
                </span>
                <span className={`text-[10px] transition-transform duration-200 ${clearBreakdownOpen ? "rotate-90" : ""}`}>▶</span>
              </button>
            )}
          </div>
          {totalIssues === 0 ? (
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums shrink-0 ${issueChipCls(0, d)}`}>
              None
            </span>
          ) : null}
        </div>

        <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${breakdownOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
        <div className={`overflow-hidden ${breakdownOpen ? "" : "pointer-events-none"}`} aria-hidden={!breakdownOpen}>
        <div className="space-y-3">
          {primaryRows.map((issue) => {
            const barPct = totalIssues > 0 ? (issue.count / totalIssues) * 100 : 0;
            const color = categoryColor(issue.key, d);
            const chipTone =
              issue.key === "empty_cells" ||
              issue.key === "validation_incomplete" ||
              issue.key === "missing_class_files"
                ? "missing"
                : issue.key === "negative_count_cells" ||
                    issue.key === "misspelled_classifications"
                  ? "warning"
                  : "default";
            const chipCls = issueChipCls(issue.count, d, chipTone);
            const isExpanded = expandedKey === issue.key;
            const rows = dataQuality.detailRowsByKey[issue.key] || [];
            const hasDetails = issue.count > 0;

            return (
              <div key={issue.key}>
                <div
                  className={`group ${hasDetails ? "cursor-pointer" : ""}`}
                  onClick={hasDetails ? () => setExpandedKey(isExpanded ? null : issue.key) : undefined}
                  onKeyDown={hasDetails ? (e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setExpandedKey(isExpanded ? null : issue.key);
                    }
                  } : undefined}
                  role={hasDetails ? "button" : undefined}
                  tabIndex={hasDetails ? 0 : undefined}
                >
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <div className="flex items-center gap-2 min-w-0">
                      {hasDetails ? (
                        <span
                          className={`text-[10px] transition-transform shrink-0 ${isExpanded ? "rotate-90" : ""} ${d ? "text-slate-500" : "text-slate-400"}`}
                        >
                          ▶
                        </span>
                      ) : null}
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                      <span
                        className={`text-[12px] font-semibold truncate ${d ? "text-slate-200" : "text-slate-700"}`}
                        title={issue.label}
                      >
                        {issue.label}
                      </span>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums shrink-0 ${chipCls}`}>
                      {hasDetails
                        ? `${issue.count.toLocaleString()} issue${issue.count === 1 ? "" : "s"}`
                        : "None"}
                    </span>
                  </div>
                  <div
                    className="relative h-6 rounded-lg overflow-hidden"
                    style={{ backgroundColor: d ? "rgba(51,65,85,0.45)" : "rgba(226,232,240,0.8)" }}
                  >
                    <div
                      className="absolute inset-y-0 left-0 rounded-lg transition-all duration-500 ease-out"
                      style={{
                        width: `${hasDetails ? Math.max(barPct, 4) : 0}%`,
                        backgroundColor: color,
                        opacity: hasDetails ? 0.85 : 0,
                      }}
                    />
                  </div>
                </div>

                {hasDetails && isExpanded ? (
                  <div className="mt-2 ml-4">
                    <IssueDetailTable
                      d={d}
                      card={card}
                      categoryKey={issue.key}
                      count={issue.count}
                      rows={rows}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        {totalIssues > 0 && clearRows.length > 0 && (
          <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${clearBreakdownOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
            <div className={`overflow-hidden ${clearBreakdownOpen ? "" : "pointer-events-none"}`} aria-hidden={!clearBreakdownOpen}>
              <div className="space-y-3 pt-3">
                {clearRows.map((issue) => {
                  const color = categoryColor(issue.key, d);
                  return (
                    <div key={issue.key}>
                      <div className="flex items-center justify-between gap-3 mb-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                          <span className={`text-[12px] font-semibold truncate ${d ? "text-slate-200" : "text-slate-700"}`} title={issue.label}>
                            {issue.label}
                          </span>
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums shrink-0 ${issueChipCls(0, d)}`}>
                          None
                        </span>
                      </div>
                      <div
                        className="relative h-6 rounded-lg overflow-hidden"
                        style={{ backgroundColor: d ? "rgba(51,65,85,0.45)" : "rgba(226,232,240,0.8)" }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
        </div>
        </div>
      </div>
    </div>
  );
}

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

  const files = result?.results || [];
  const totalFiles = result?.total_files || files.length;
  const readyCount = result?.files_checked || files.length;
  const hasReadyFiles = files.length > 0;
  const nothingChecked = !loading && readyCount === 0 && totalFiles > 0;

  return (
    <div className={`rounded-xl border p-4 space-y-4 ${boxCls}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${theme.text}`}>DB Check</p>
          <p className={`mt-1 text-xs leading-relaxed ${theme.textSub}`}>Validates records in the database.</p>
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

      <div className={`rounded-lg border px-3 py-3 ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
        <p className={`text-[10px] font-bold uppercase tracking-wider ${theme.textMuted}`}>Project ID</p>
        <p className={`mt-1 font-mono text-sm ${theme.text}`}>{projectId.trim() || "—"}</p>
      </div>

      {nothingChecked ? (
        <p className={`text-sm leading-relaxed ${theme.textMuted}`}>{DB_CHECK_NO_RECORDS_MESSAGE}</p>
      ) : null}

      {hasReadyFiles || loading ? <BtDataQualityContent d={d} theme={theme} result={result} loading={loading} /> : null}
    </div>
  );
}
