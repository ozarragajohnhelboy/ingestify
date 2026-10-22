import { useState } from "react";
import { formatMcQualityRowLabel } from "./utils.js";
import { SUDDEN_SHIFT_COLORS } from "./constants.js";
import { formatSignedPctChange } from "../../lib/formatSignedPct.js";
import McIntervalCoveragePanel from "./McIntervalCoveragePanel.jsx";

const { rise: RISE, drop: DROP } = SUDDEN_SHIFT_COLORS;

const ISSUE_DETAIL_ROW_HEIGHT_REM = 2.25;
const ISSUE_DETAIL_MAX_VISIBLE_ROWS = 10;

const CATEGORY_COLORS = {
  missing_data: { light: "#dc2626", dark: "#ef4444" },
  negative_values: { light: "#db2777", dark: "#ec4899" },
  sudden_rise: { light: RISE.solid, dark: RISE.solid },
  sudden_drop: { light: DROP.solid, dark: DROP.solid },
  flatlines: { light: "#e11d48", dark: "#f43f5e" },
  duplicate_timestamps: { light: "#0891b2", dark: "#22d3ee" },
};

function categoryColor(key, d) {
  const palette = CATEGORY_COLORS[key] || { light: "#64748b", dark: "#94a3b8" };
  return d ? palette.dark : palette.light;
}

function issueGradientFill(key, d, fallbackColor) {
  if (key === "sudden_rise") {
    return d
      ? `linear-gradient(135deg, ${RISE.gradStartAlpha} 0%, ${RISE.gradEndAlpha} 100%)`
      : `linear-gradient(135deg, ${RISE.gradStart} 0%, ${RISE.gradEnd} 100%)`;
  }
  if (key === "sudden_drop") {
    return d
      ? `linear-gradient(135deg, ${DROP.gradStartAlpha} 0%, ${DROP.gradEndAlpha} 100%)`
      : `linear-gradient(135deg, ${DROP.gradStart} 0%, ${DROP.gradEnd} 100%)`;
  }
  return fallbackColor;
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
      <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 truncate ${d ? "text-slate-500" : "text-slate-400"}`}>{label}</p>
      <p className={`text-xl font-bold tabular-nums leading-tight break-words ${accent}`} title={String(value)}>{value}</p>
      {sub ? <p className={`text-[11px] mt-1 truncate ${d ? "text-slate-500" : "text-slate-500"}`}>{sub}</p> : null}
    </div>
  );
}

function IssueDetailTable({ d, card, count, rows, columns, categoryKey }) {
  if (count === 0) return null;
  const accent = categoryColor(categoryKey, d);
  const needsScroll = rows.length > ISSUE_DETAIL_MAX_VISIBLE_ROWS;

  return (
    <div className={`${card} overflow-hidden rounded-lg border ${d ? "border-slate-700/50" : "border-slate-200"}`} style={{ borderLeft: `4px solid ${accent}` }}>
      <div
        className={`grid text-[10px] font-bold uppercase tracking-wider px-4 py-2 border-b ${d ? "border-slate-700/40 text-slate-500 bg-slate-800/40" : "border-slate-100 text-slate-400 bg-slate-50/80"}`}
        style={{ gridTemplateColumns: columns.template }}
      >
        {columns.headers.map((header) => (
          <span key={header.key} className={header.className}>{header.label}</span>
        ))}
      </div>
      <div
        className={
          needsScroll
            ? `overflow-y-auto mc-results-scroll ${d ? "mc-results-scroll--dark" : "mc-results-scroll--light"}`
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
              className={`grid items-center px-4 text-xs border-b last:border-b-0 transition-colors ${d ? "border-slate-700/30 hover:bg-slate-700/20" : "border-slate-100 hover:bg-slate-50"}`}
              style={{ gridTemplateColumns: columns.template, minHeight: "2.25rem" }}
            >
              {columns.cells(row, d)}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default function McDataQualityTab({ d, theme, dataQuality, suddenShiftMetrics, coverageTimeline }) {
  const { card } = theme;
  const breakdown = dataQuality.issueBreakdown || [];
  const totalRows = dataQuality.totalRows || 0;
  const totalIssues = dataQuality.totalIssues || 0;
  const [expandedKeys, setExpandedKeys] = useState(() => new Set());
  const [clearBreakdownOpen, setClearBreakdownOpen] = useState(false);

  const toggleExpanded = (key) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const categoriesWithIssues = breakdown.filter((item) => item.count > 0).length;
  const orderedBreakdown = [...breakdown].sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));
  const issueRows = orderedBreakdown.filter((item) => item.count > 0);
  const clearRows = orderedBreakdown.filter((item) => !(item.count > 0));
  const primaryRows = totalIssues > 0 ? issueRows : orderedBreakdown;
  const breakdownOpen = totalIssues > 0 || clearBreakdownOpen;
  const presentIntervals = coverageTimeline ? Number(coverageTimeline.present) || 0 : null;
  const missingIntervals = coverageTimeline
    ? (Number(coverageTimeline.missingData) || 0) + (Number(coverageTimeline.missingTimestamp) || 0)
    : null;
  const expectedIntervals = presentIntervals == null || missingIntervals == null
    ? null
    : presentIntervals + missingIntervals;
  const coveragePct = expectedIntervals > 0 ? Math.round((presentIntervals / expectedIntervals) * 100) : null;
  const coverageAccent = coveragePct == null
    ? (d ? "text-slate-400" : "text-slate-500")
    : coveragePct >= 95
      ? (d ? "text-emerald-400" : "text-emerald-600")
      : coveragePct >= 80
        ? (d ? "text-amber-400" : "text-amber-600")
        : (d ? "text-red-400" : "text-red-600");
  const coverageValue = expectedIntervals > 0
    ? `${presentIntervals.toLocaleString()} of ${expectedIntervals.toLocaleString()} ${expectedIntervals === 1 ? "interval" : "intervals"}`
    : "—";
  const coverageSub = missingIntervals == null
    ? null
    : missingIntervals === 0
      ? "All intervals present"
      : `${missingIntervals.toLocaleString()} interval${missingIntervals === 1 ? "" : "s"} missing`;

  const missingDataColumns = {
    template: "1fr auto",
    headers: [
      { key: "timestamp", label: "Timestamp", className: "" },
      { key: "lane", label: "Lane", className: "w-24 text-center" },
    ],
    cells: (row, dark) => (
      <>
        <span className={`font-mono font-medium leading-none truncate pr-3 ${dark ? "text-slate-200" : "text-slate-700"}`}>
          {formatMcQualityRowLabel(row)}
        </span>
        <span className={`w-24 text-center ${dark ? "text-slate-400" : "text-slate-500"}`}>
          {row.lane != null ? `Lane ${row.lane}` : row.missingTimestamp ? "All" : "—"}
        </span>
      </>
    ),
  };

  const standardColumns = {
    template: "1fr auto auto auto",
    headers: [
      { key: "timestamp", label: "Timestamp", className: "" },
      { key: "movement", label: "Movement", className: "w-24 text-center" },
      { key: "lane", label: "Lane", className: "w-20 text-center" },
      { key: "detail", label: "Detail", className: "w-28 text-right" },
    ],
    cells: (row, dark) => (
      <>
        <span className={`font-mono font-medium leading-none truncate pr-3 ${dark ? "text-slate-200" : "text-slate-700"}`}>
          {formatMcQualityRowLabel(row)}
        </span>
        <span className={`w-24 text-center ${dark ? "text-slate-400" : "text-slate-500"}`}>{row.movement ?? "—"}</span>
        <span className={`w-20 text-center ${dark ? "text-slate-400" : "text-slate-500"}`}>
          {row.lane != null ? `Lane ${row.lane}` : "—"}
        </span>
        <div className="w-28 flex justify-end">
          {row.badge ? (
            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border truncate max-w-full ${issueChipCls(1, dark, row.badge.label?.toLowerCase().includes("missing") ? "missing" : "default")}`}>
              {row.badge.label}
            </span>
          ) : (
            <span className={`text-[10px] ${dark ? "text-slate-600" : "text-slate-300"}`}>—</span>
          )}
        </div>
      </>
    ),
  };

  const suddenColumns = {
    template: "1fr auto auto",
    headers: [
      { key: "period", label: "Period", className: "" },
      { key: "value", label: "Value", className: "w-24 text-right" },
      { key: "change", label: "Change %", className: "w-20 text-right" },
    ],
    cells: (row, dark) => (
      <>
        <span className={`font-mono font-medium pr-3 truncate ${dark ? "text-slate-200" : "text-slate-700"}`}>{row.label}</span>
        <span className={`w-24 text-right font-mono font-semibold tabular-nums ${dark ? "text-slate-100" : "text-slate-800"}`}>
          {row.value.toLocaleString()}
        </span>
        <span
          className="w-20 text-right font-bold tabular-nums"
          style={{ color: row.type === "spike" ? RISE.solid : DROP.solid }}
        >
          {formatSignedPctChange(row.change, row.pctChange)}
        </span>
      </>
    ),
  };

  const flatlineColumns = {
    template: "1fr auto auto",
    headers: [
      { key: "period", label: "Period", className: "" },
      { key: "baseline", label: "From", className: "w-24 text-right" },
      { key: "length", label: "Duration", className: "w-24 text-right" },
    ],
    cells: (row, dark) => (
      <>
        <span className={`font-mono font-medium pr-3 truncate ${dark ? "text-slate-200" : "text-slate-700"}`}>{row.label}</span>
        <span className={`w-24 text-right font-mono font-semibold tabular-nums ${dark ? "text-slate-100" : "text-slate-800"}`}>
          {row.baseline?.toLocaleString?.() ?? row.baseline}
        </span>
        <span className={`w-24 text-right font-semibold tabular-nums ${dark ? "text-red-400" : "text-red-600"}`}>
          {row.length} interval{row.length === 1 ? "" : "s"}
        </span>
      </>
    ),
  };

  const detailSections = [
    {
      key: "missing_data",
      title: "Missing Data",
      rows: dataQuality.missingDataRows || [],
      columns: missingDataColumns,
    },
    {
      key: "negative_values",
      title: "Negative Values",
      rows: (dataQuality.negativeValueRows || []).map((row) => ({
        ...row,
        badge: { label: row.value.toLocaleString() },
      })),
      columns: standardColumns,
    },
    {
      key: "sudden_rise",
      title: "Sudden Rise",
      rows: dataQuality.suddenRiseRows || suddenShiftMetrics.rises,
      columns: suddenColumns,
    },
    {
      key: "sudden_drop",
      title: "Sudden Drop",
      rows: dataQuality.suddenDropRows || suddenShiftMetrics.drops,
      columns: suddenColumns,
    },
    {
      key: "flatlines",
      title: "Flatlines",
      rows: dataQuality.flatlineRows || suddenShiftMetrics.flatlines || [],
      columns: flatlineColumns,
    },
    {
      key: "duplicate_timestamps",
      title: "Duplicate Timestamps",
      rows: (dataQuality.duplicateTimestamps || []).map((item) => ({
        timestamp: item.timestamp,
        label: item.label,
        movement: item.movement,
        lane: item.lane,
        badge: { label: "Duplicate" },
      })),
      columns: standardColumns,
    },
  ];

  const detailByKey = Object.fromEntries(detailSections.map((section) => [section.key, section]));

  const renderBreakdownCategory = (issue) => {
    const barPct = totalIssues > 0 ? (issue.count / totalIssues) * 100 : 0;
    const color = categoryColor(issue.key, d);
    const chipCls = issueChipCls(issue.count, d, "default");
    const section = detailByKey[issue.key];
    const isExpanded = expandedKeys.has(issue.key);
    const hasDetails = issue.count > 0;

    return (
      <div key={issue.key}>
        <div
          className={`group ${hasDetails ? "cursor-pointer" : ""}`}
          onClick={hasDetails ? () => toggleExpanded(issue.key) : undefined}
          onKeyDown={hasDetails ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleExpanded(issue.key); } } : undefined}
          role={hasDetails ? "button" : undefined}
          tabIndex={hasDetails ? 0 : undefined}
        >
          <div className="flex items-center justify-between gap-3 mb-1">
            <div className="flex items-center gap-2 min-w-0">
              {hasDetails && (
                <span className={`text-[10px] transition-transform shrink-0 ${isExpanded ? "rotate-90" : ""} ${d ? "text-slate-500" : "text-slate-400"}`}>▶</span>
              )}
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
                width: `${issue.count > 0 ? Math.max(barPct, 4) : 0}%`,
                background: issueGradientFill(issue.key, d, color),
                opacity: issue.count > 0 ? 0.85 : 0,
              }}
            />
          </div>
        </div>

        {hasDetails && isExpanded && section && (
          <div className="mt-2 ml-4">
            <IssueDetailTable
              d={d}
              card={card}
              categoryKey={section.key}
              count={issue.count}
              rows={section.rows}
              columns={section.columns}
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-mc-chart-export="Data Quality Summary">
        <MetricTile
          d={d}
          label="Total Rows"
          value={totalRows.toLocaleString()}
          accent={d ? "text-sky-400" : "text-sky-700"}
        />
        <MetricTile
          d={d}
          label="Total Issues"
          value={totalIssues.toLocaleString()}
          accent={totalIssues > 0 ? (d ? "text-red-400" : "text-red-600") : (d ? "text-emerald-400" : "text-emerald-600")}
        />
        <MetricTile
          d={d}
          label="Categories Affected"
          value={categoriesWithIssues.toLocaleString()}
          accent={categoriesWithIssues > 0 ? (d ? "text-amber-400" : "text-amber-600") : (d ? "text-emerald-400" : "text-emerald-600")}
          sub={categoriesWithIssues === 0 ? "All clear" : `of ${breakdown.length} ${breakdown.length === 1 ? "category" : "categories"}`}
        />
        <MetricTile
          d={d}
          label="Coverage"
          value={coverageValue}
          accent={coverageAccent}
          sub={coverageSub}
        />
      </div>

      <McIntervalCoveragePanel d={d} theme={theme} coverageTimeline={coverageTimeline} />

      <div className={`${card} p-4 sm:p-5`} data-mc-chart-export="Issue Breakdown">
        <div
          className={`flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 ${breakdownOpen ? "mb-4" : ""} ${totalIssues === 0 ? "cursor-pointer" : ""}`}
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
            <p className={`text-xs font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-400" : "text-slate-500"}`}>Issue Breakdown</p>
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
          {totalIssues > 0 ? (
            <p className={`text-[11px] font-semibold tabular-nums ${d ? "text-slate-400" : "text-slate-500"}`}>
              {totalIssues.toLocaleString()} total issue{totalIssues === 1 ? "" : "s"}
            </p>
          ) : (
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums shrink-0 ${issueChipCls(0, d)}`}>
              None
            </span>
          )}
        </div>

        <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${breakdownOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
        <div className={`overflow-hidden ${breakdownOpen ? "" : "pointer-events-none"}`} aria-hidden={!breakdownOpen}>
        <div className="space-y-3">
          {primaryRows.map(renderBreakdownCategory)}
        </div>
        {totalIssues > 0 && clearRows.length > 0 && (
          <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${clearBreakdownOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
            <div className={`overflow-hidden ${clearBreakdownOpen ? "" : "pointer-events-none"}`} aria-hidden={!clearBreakdownOpen}>
              <div className="space-y-3 pt-3">
                {clearRows.map(renderBreakdownCategory)}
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
