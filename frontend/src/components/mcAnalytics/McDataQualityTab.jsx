import { fmtTs } from "./utils.js";

const CATEGORY_COLORS = {
  missing_timestamps: { light: "#dc2626", dark: "#ef4444" },
  missing_data: { light: "#d97706", dark: "#f59e0b" },
  sudden_rise: { light: "#059669", dark: "#34d399" },
  sudden_drop: { light: "#7c3aed", dark: "#a78bfa" },
  duplicate_timestamps: { light: "#0891b2", dark: "#22d3ee" },
};

function categoryColor(key, d) {
  const palette = CATEGORY_COLORS[key] || { light: "#64748b", dark: "#94a3b8" };
  return d ? palette.dark : palette.light;
}

function issueChipCls(count, d, tone = "default") {
  if (count > 0) {
    if (tone === "warning") {
      return d ? "bg-amber-500/15 text-amber-300 border-amber-700/40" : "bg-amber-50 text-amber-700 border-amber-200";
    }
    return d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200";
  }
  return d ? "bg-green-500/15 text-green-300 border-green-700/40" : "bg-green-50 text-green-700 border-green-200";
}

function ValidationBanner({ d, validationPassed, status, totalIssues, categoriesAffected }) {
  const passCls = d
    ? "border-emerald-500/30 bg-gradient-to-br from-emerald-950/40 to-slate-800/60"
    : "border-emerald-200 bg-gradient-to-br from-emerald-50 to-white";
  const failCls = d
    ? "border-red-500/30 bg-gradient-to-br from-red-950/40 to-slate-800/60"
    : "border-red-200 bg-gradient-to-br from-red-50 to-white";

  return (
    <div
      className={`rounded-xl border p-4 sm:p-5 ${validationPassed ? passCls : failCls}`}
      data-mc-chart-export="Validation Status"
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className={`shrink-0 inline-flex items-center justify-center w-14 h-14 rounded-2xl ${
          validationPassed
            ? (d ? "bg-emerald-500/20 ring-1 ring-emerald-500/30" : "bg-emerald-100 ring-1 ring-emerald-200")
            : (d ? "bg-red-500/20 ring-1 ring-red-500/30" : "bg-red-100 ring-1 ring-red-200")
        }`}>
          {validationPassed ? (
            <svg className={`w-7 h-7 ${d ? "text-emerald-400" : "text-emerald-600"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          ) : (
            <svg className={`w-7 h-7 ${d ? "text-red-400" : "text-red-600"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <h3 className={`text-base font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
              Data Validation
            </h3>
            <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border ${
              validationPassed
                ? (d ? "bg-emerald-500/15 text-emerald-300 border-emerald-600/40" : "bg-emerald-100 text-emerald-800 border-emerald-200")
                : (d ? "bg-red-500/15 text-red-300 border-red-600/40" : "bg-red-100 text-red-800 border-red-200")
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${validationPassed ? (d ? "bg-emerald-400" : "bg-emerald-500") : (d ? "bg-red-400" : "bg-red-500")}`} />
              {status}
            </span>
          </div>
          <p className={`text-sm leading-relaxed ${d ? "text-slate-400" : "text-slate-600"}`}>
            {validationPassed
              ? "All validation checks passed. No blocking data quality issues were detected."
              : `${totalIssues.toLocaleString()} issue${totalIssues === 1 ? "" : "s"} across ${categoriesAffected} categor${categoriesAffected === 1 ? "y" : "ies"} require review before reporting.`}
          </p>
        </div>
      </div>
    </div>
  );
}

function MetricTile({ d, label, value, accent, sub }) {
  return (
    <div className={`rounded-xl border px-4 py-3 ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
      <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 ${d ? "text-slate-500" : "text-slate-400"}`}>{label}</p>
      <p className={`text-xl font-bold tabular-nums leading-none ${accent}`}>{value}</p>
      {sub && <p className={`text-[11px] mt-1 ${d ? "text-slate-500" : "text-slate-500"}`}>{sub}</p>}
    </div>
  );
}

function IssueDetailTable({ d, card, title, count, rows, columns, categoryKey }) {
  if (count === 0) return null;
  const chipCls = issueChipCls(count, d);
  const accent = categoryColor(categoryKey, d);

  return (
    <div className={`${card} overflow-hidden`} style={{ borderLeft: `4px solid ${accent}` }}>
      <div className={`flex items-center justify-between px-4 py-3 border-b ${d ? "border-slate-700/50 bg-slate-800/60" : "border-slate-200 bg-slate-50"}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: accent }} />
          <span className={`text-sm font-bold truncate ${d ? "text-slate-200" : "text-slate-800"}`}>{title}</span>
        </div>
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${chipCls}`}>
          {count.toLocaleString()} issue{count === 1 ? "" : "s"}
        </span>
      </div>
      <div
        className={`grid text-[10px] font-bold uppercase tracking-wider px-4 py-2 border-b ${d ? "border-slate-700/40 text-slate-500 bg-slate-800/40" : "border-slate-100 text-slate-400 bg-slate-50/80"}`}
        style={{ gridTemplateColumns: columns.template }}
      >
        {columns.headers.map((header) => (
          <span key={header.key} className={header.className}>{header.label}</span>
        ))}
      </div>
      <div className="overflow-y-auto" style={{ maxHeight: "calc(6 * 2.25rem)" }}>
        {rows.length === 0 ? (
          <div className={`px-4 py-6 text-center text-xs ${d ? "text-slate-500" : "text-slate-400"}`}>
            Count reported by validation — no row-level detail available.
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
      {rows.length > 0 && rows.length < count && (
        <div className={`px-4 py-2 text-[10px] border-t ${d ? "border-slate-700/40 text-slate-500 bg-slate-800/30" : "border-slate-100 text-slate-400 bg-slate-50/50"}`}>
          Showing {rows.length.toLocaleString()} of {count.toLocaleString()} — expand in source data for full list.
        </div>
      )}
    </div>
  );
}

export default function McDataQualityTab({ d, theme, dataQuality, suddenShiftMetrics }) {
  const { card } = theme;
  const breakdown = dataQuality.issueBreakdown || [];
  const totalRows = dataQuality.totalRows || 0;
  const totalIssues = dataQuality.totalIssues || 0;
  const validationPassed = dataQuality.validationStatus === "PASSED";
  const validationStatus = dataQuality.validationStatus || "PASSED";

  const categoriesWithIssues = breakdown.filter((item) => item.count > 0).length;
  const issueRate = totalRows > 0 ? ((totalIssues / totalRows) * 100).toFixed(1) : "0.0";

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
          {row.timestamp ? fmtTs(row.timestamp) : "—"}
        </span>
        <span className={`w-24 text-center ${dark ? "text-slate-400" : "text-slate-500"}`}>{row.movement ?? "—"}</span>
        <span className={`w-20 text-center ${dark ? "text-slate-400" : "text-slate-500"}`}>
          {row.lane != null ? `Lane ${row.lane}` : "—"}
        </span>
        <div className="w-28 flex justify-end">
          {row.badge ? (
            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border truncate max-w-full ${issueChipCls(1, dark)}`}>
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
    template: "1fr auto auto auto",
    headers: [
      { key: "period", label: "Period", className: "" },
      { key: "type", label: "Type", className: "w-20 text-center" },
      { key: "value", label: "Value", className: "w-24 text-right" },
      { key: "change", label: "Change %", className: "w-20 text-right" },
    ],
    cells: (row, dark) => (
      <>
        <span className={`font-mono font-medium pr-3 truncate ${dark ? "text-slate-200" : "text-slate-700"}`}>{row.label}</span>
        <span className="w-20 text-center">
          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${issueChipCls(1, dark)}`}>
            {row.type === "spike" ? "↑ Rise" : "↓ Drop"}
          </span>
        </span>
        <span className={`w-24 text-right font-mono font-semibold tabular-nums ${dark ? "text-slate-100" : "text-slate-800"}`}>
          {row.value.toLocaleString()}
        </span>
        <span className={`w-20 text-right font-bold tabular-nums ${dark ? "text-red-400" : "text-red-600"}`}>
          {row.pctChange > 0 ? "+" : ""}{row.pctChange}%
        </span>
      </>
    ),
  };

  const detailSections = [
    {
      key: "missing_timestamps",
      title: "Missing Timestamps",
      rows: (dataQuality.missingTimestampRows || []).map((row) => ({
        ...row,
        badge: { label: "Missing timestamp" },
      })),
      columns: standardColumns,
    },
    {
      key: "missing_data",
      title: "Missing Data",
      rows: dataQuality.missingDataRows || [],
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
      key: "duplicate_timestamps",
      title: "Duplicate Timestamps",
      rows: (dataQuality.duplicateTimestamps || []).map((item) => ({
        timestamp: item.timestamp,
        movement: item.movement,
        lane: item.lane,
        badge: { label: "Duplicate" },
      })),
      columns: standardColumns,
    },
  ];

  return (
    <div className="space-y-4">
      <ValidationBanner
        d={d}
        validationPassed={validationPassed}
        status={validationStatus}
        totalIssues={totalIssues}
        categoriesAffected={categoriesWithIssues}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-mc-chart-export="Data Quality Summary">
        <MetricTile
          d={d}
          label="Total Rows"
          value={totalRows.toLocaleString()}
          accent={d ? "text-sky-400" : "text-sky-700"}
        />
        <MetricTile
          d={d}
          label="Quality Issues"
          value={totalIssues.toLocaleString()}
          accent={totalIssues > 0 ? (d ? "text-red-400" : "text-red-600") : (d ? "text-emerald-400" : "text-emerald-600")}
        />
        <MetricTile
          d={d}
          label="Categories Affected"
          value={categoriesWithIssues.toLocaleString()}
          accent={categoriesWithIssues > 0 ? (d ? "text-amber-400" : "text-amber-600") : (d ? "text-emerald-400" : "text-emerald-600")}
          sub={categoriesWithIssues === 0 ? "All clear" : `of ${breakdown.length} checked`}
        />
        <MetricTile
          d={d}
          label="Issue Rate"
          value={`${issueRate}%`}
          accent={Number(issueRate) > 5 ? (d ? "text-red-400" : "text-red-600") : (d ? "text-slate-200" : "text-slate-800")}
          sub="issues ÷ total rows"
        />
      </div>

      <div className={`${card} p-4 sm:p-5`} data-mc-chart-export="Issue Breakdown">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 mb-4">
          <div>
            <p className={`text-xs font-bold uppercase tracking-wider ${d ? "text-slate-400" : "text-slate-500"}`}>Issue Breakdown</p>
            <p className={`text-[11px] mt-0.5 ${d ? "text-slate-500" : "text-slate-400"}`}>
              Bar length represents each category's share of all issues.
            </p>
          </div>
          {totalIssues > 0 && (
            <p className={`text-[11px] font-semibold tabular-nums ${d ? "text-slate-400" : "text-slate-500"}`}>
              {totalIssues.toLocaleString()} total issue{totalIssues === 1 ? "" : "s"}
            </p>
          )}
        </div>

        <div className="space-y-3">
          {breakdown.map((issue) => {
            const barPct = totalIssues > 0 ? (issue.count / totalIssues) * 100 : 0;
            const sharePct = totalIssues > 0 ? ((issue.count / totalIssues) * 100).toFixed(0) : "0";
            const color = categoryColor(issue.key, d);
            const chipCls = issueChipCls(issue.count, d);

            return (
              <div key={issue.key} className="group">
                <div className="flex items-center justify-between gap-3 mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                    <span
                      className={`text-[12px] font-semibold truncate ${d ? "text-slate-200" : "text-slate-700"}`}
                      title={issue.label}
                    >
                      {issue.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {totalIssues > 0 && issue.count > 0 && (
                      <span className={`text-[10px] font-medium tabular-nums ${d ? "text-slate-500" : "text-slate-400"}`}>
                        {sharePct}% of issues
                      </span>
                    )}
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums ${chipCls}`}>
                      {issue.count > 0
                        ? `${issue.count.toLocaleString()} issue${issue.count === 1 ? "" : "s"}`
                        : "None"}
                    </span>
                  </div>
                </div>
                <div
                  className="relative h-6 rounded-lg overflow-hidden"
                  style={{ backgroundColor: d ? "rgba(51,65,85,0.45)" : "rgba(226,232,240,0.8)" }}
                >
                  <div
                    className="absolute inset-y-0 left-0 rounded-lg transition-all duration-500 ease-out"
                    style={{
                      width: `${issue.count > 0 ? Math.max(barPct, 4) : 0}%`,
                      backgroundColor: color,
                      opacity: issue.count > 0 ? 0.85 : 0,
                    }}
                  />
                  {issue.count > 0 && barPct >= 18 && (
                    <div className={`absolute inset-y-0 left-0 flex items-center px-2.5 text-[11px] font-semibold text-white drop-shadow-sm`}>
                      {issue.count.toLocaleString()}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {totalIssues > 0 && (
        <div className="space-y-3">
          <p className={`text-xs font-bold uppercase tracking-wider px-1 ${d ? "text-slate-400" : "text-slate-500"}`}>
            Issue Details
          </p>
          {detailSections.map((section) => (
            <IssueDetailTable
              key={section.key}
              d={d}
              card={card}
              title={section.title}
              categoryKey={section.key}
              count={breakdown.find((item) => item.key === section.key)?.count || 0}
              rows={section.rows}
              columns={section.columns}
            />
          ))}
        </div>
      )}

      {totalIssues === 0 && (
        <div className={`${card} px-4 py-12 text-center`}>
          <div className={`inline-flex items-center justify-center w-16 h-16 rounded-2xl mb-4 ${d ? "bg-emerald-500/15 ring-1 ring-emerald-500/25" : "bg-emerald-50 ring-1 ring-emerald-100"}`}>
            <svg className={`w-8 h-8 ${d ? "text-emerald-400" : "text-emerald-600"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <p className={`text-base font-semibold mb-1 ${d ? "text-slate-100" : "text-slate-900"}`}>Excellent Data Quality</p>
          <p className={`text-sm max-w-md mx-auto ${d ? "text-slate-400" : "text-slate-500"}`}>
            Validation passed with no issues detected. This dataset is ready for reporting and export.
          </p>
        </div>
      )}
    </div>
  );
}