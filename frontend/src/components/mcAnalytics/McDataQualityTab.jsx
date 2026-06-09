import { fmtTs } from "./utils.js";

function issueChipCls(count, d) {
  if (count > 0) {
    return d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200";
  }
  return d ? "bg-green-500/15 text-green-300 border-green-700/40" : "bg-green-50 text-green-700 border-green-200";
}

function IssueDetailTable({ d, card, title, count, rows, columns }) {
  if (count === 0) return null;
  const chipCls = issueChipCls(count, d);
  return (
    <div className={`${card} overflow-hidden border-l-4 border-l-red-500`}>
      <div className={`flex items-center justify-between px-4 py-2.5 border-b ${d ? "border-slate-700/50 bg-slate-800/60" : "border-slate-200 bg-slate-50"}`}>
        <span className={`text-xs font-bold ${d ? "text-slate-200" : "text-slate-700"}`}>{title}</span>
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${chipCls}`}>
          {count.toLocaleString()} issue{count === 1 ? "" : "s"}
        </span>
      </div>
      <div className={`grid text-[10px] font-bold uppercase tracking-wider px-4 py-1.5 border-b ${d ? "border-slate-700/40 text-slate-500 bg-slate-800/40" : "border-slate-100 text-slate-400 bg-slate-50"}`}
        style={{ gridTemplateColumns: columns.template }}>
        {columns.headers.map((header) => (
          <span key={header.key} className={header.className}>{header.label}</span>
        ))}
      </div>
      <div className="overflow-y-auto" style={{ maxHeight: "calc(6 * 2.25rem)" }}>
        {rows.map((row, idx) => (
          <div key={idx}
            className={`grid items-center px-4 text-xs border-b last:border-b-0 transition-colors ${d ? "border-slate-700/30 hover:bg-slate-700/20" : "border-slate-100 hover:bg-slate-50"}`}
            style={{ gridTemplateColumns: columns.template, minHeight: "2.25rem" }}>
            {columns.cells(row, d)}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function McDataQualityTab({ d, theme, dataQuality, suddenShiftMetrics }) {
  const { card } = theme;
  const breakdown = dataQuality.issueBreakdown || [];
  const totalRows = Math.max(dataQuality.totalRows || 0, 1);
  const barColor = d ? "#ef4444" : "#dc2626";
  const validationPassed = dataQuality.validationStatus === "PASSED";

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

  return (
    <div className="space-y-4">
      <div className={`${card} p-4`}>
        <div className="grid grid-cols-2 gap-2 max-w-md">
          {[
            {
              label: "Total Rows",
              val: dataQuality.totalRows,
              accent: d ? "text-sky-400" : "text-sky-700",
            },
            {
              label: "Quality Issues",
              val: dataQuality.totalIssues,
              accent: dataQuality.totalIssues > 0
                ? (d ? "text-red-400" : "text-red-700")
                : (d ? "text-green-400" : "text-green-700"),
            },
          ].map((item) => (
            <div key={item.label} className={`rounded-lg border px-3 py-2.5 ${d ? "bg-slate-700/30 border-slate-600/40" : "bg-slate-50 border-slate-200"}`}>
              <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>{item.label}</p>
              <p className={`text-xl font-bold tabular-nums leading-none ${item.accent}`}>
                {typeof item.val === "number" ? item.val.toLocaleString() : item.val}
              </p>
            </div>
          ))}
        </div>
        <p className={`mt-3 text-[11px] font-bold uppercase tracking-wider ${validationPassed ? (d ? "text-green-400" : "text-green-700") : (d ? "text-red-400" : "text-red-700")}`}>
          Validation: {dataQuality.validationStatus || "PASSED"}
        </p>

        <div className={`mt-4 pt-4 border-t ${d ? "border-slate-700/50" : "border-slate-200"}`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-3 ${d ? "text-slate-500" : "text-slate-400"}`}>Issue Breakdown</p>
          <div className="space-y-2">
            {breakdown.map((issue) => {
              const pct = Math.min(100, (issue.count / totalRows) * 100);
              const chipCls = issueChipCls(issue.count, d);
              return (
                <div key={issue.key} className="flex items-center gap-3">
                  <div className={`text-[11px] font-semibold shrink-0 w-36 truncate ${d ? "text-slate-300" : "text-slate-600"}`} title={issue.label}>
                    {issue.label}
                  </div>
                  <div className="flex-1 relative h-5 rounded overflow-hidden" style={{ backgroundColor: d ? "rgba(51,65,85,0.5)" : "rgba(226,232,240,0.7)" }}>
                    <div
                      className="absolute inset-y-0 left-0 rounded transition-all duration-500"
                      style={{ width: `${issue.count > 0 ? Math.max(pct, 0.5) : 0}%`, backgroundColor: barColor, opacity: 0.75 }}
                    />
                  </div>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded border shrink-0 tabular-nums w-24 text-center ${chipCls}`}>
                    {`${issue.count.toLocaleString()} issue${issue.count === 1 ? "" : "s"}`}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <IssueDetailTable
        d={d}
        card={card}
        title="Missing Timestamps"
        count={breakdown.find((item) => item.key === "missing_timestamps")?.count || 0}
        rows={(dataQuality.missingTimestampRows || []).map((row) => ({
          ...row,
          badge: { label: "Missing timestamp" },
        }))}
        columns={standardColumns}
      />

      <IssueDetailTable
        d={d}
        card={card}
        title="Missing Data"
        count={breakdown.find((item) => item.key === "missing_data")?.count || 0}
        rows={dataQuality.missingDataRows || []}
        columns={standardColumns}
      />

      <IssueDetailTable
        d={d}
        card={card}
        title="Sudden Rise"
        count={breakdown.find((item) => item.key === "sudden_rise")?.count || 0}
        rows={dataQuality.suddenRiseRows || suddenShiftMetrics.rises}
        columns={suddenColumns}
      />

      <IssueDetailTable
        d={d}
        card={card}
        title="Sudden Drop"
        count={breakdown.find((item) => item.key === "sudden_drop")?.count || 0}
        rows={dataQuality.suddenDropRows || suddenShiftMetrics.drops}
        columns={suddenColumns}
      />

      <IssueDetailTable
        d={d}
        card={card}
        title="Duplicate Timestamps"
        count={breakdown.find((item) => item.key === "duplicate_timestamps")?.count || 0}
        rows={(dataQuality.duplicateTimestamps || []).map((item) => ({
          timestamp: item.timestamp,
          movement: item.movement,
          lane: item.lane,
          badge: { label: "Duplicate" },
        }))}
        columns={standardColumns}
      />

      {dataQuality.totalIssues === 0 && (
        <div className={`${card} px-4 py-10 text-center`}>
          <div className={`inline-flex items-center justify-center w-16 h-16 rounded-full mb-3 ${d ? "bg-green-500/20" : "bg-green-100"}`}>
            <svg className={`w-8 h-8 ${d ? "text-green-400" : "text-green-600"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <p className={`text-base font-semibold mb-1 ${d ? "text-slate-100" : "text-slate-900"}`}>Excellent Data Quality!</p>
          <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>Validation PASSED — no quality issues detected in this file.</p>
        </div>
      )}
    </div>
  );
}
