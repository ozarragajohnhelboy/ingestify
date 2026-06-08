import { fmtTs } from "./utils.js";

function issueChipCls(key, d) {
  const errorLike = key === "missing_intervals" || key === "duplicate_timestamps" || key === "missing_timestamps";
  const warningLike = key === "time_gaps" || key === "high_values";
  if (errorLike) {
    return d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200";
  }
  if (warningLike) {
    return d ? "bg-amber-500/15 text-amber-300 border-amber-700/40" : "bg-amber-50 text-amber-700 border-amber-200";
  }
  if (key === "volume_anomalies") {
    return d ? "bg-orange-500/15 text-orange-300 border-orange-700/40" : "bg-orange-50 text-orange-700 border-orange-200";
  }
  return d ? "bg-indigo-500/15 text-indigo-300 border-indigo-700/40" : "bg-indigo-50 text-indigo-700 border-indigo-200";
}

export default function McDataQualityTab({ d, theme, dataQuality, suddenShiftMetrics }) {
  const { card } = theme;
  const breakdown = dataQuality.issueBreakdown || [];
  return (
    <div className="space-y-4">

              {/* ── Score + Summary Row ──────────────────────────────── */}
              <div className={`${card} p-4`}>
                <div className="flex flex-wrap gap-4 items-start">

                  {/* Score gauge */}
                  <div className="flex flex-col items-center justify-center shrink-0" style={{ minWidth: 96 }}>
                    <div className="relative flex items-center justify-center" style={{ width: 80, height: 80 }}>
                      <svg viewBox="0 0 80 80" width={80} height={80} style={{ transform: "rotate(-90deg)" }}>
                        <circle cx={40} cy={40} r={32} fill="none" strokeWidth={7}
                          stroke={d ? "rgba(71,85,105,0.3)" : "rgba(226,232,240,0.8)"} />
                        <circle cx={40} cy={40} r={32} fill="none" strokeWidth={7}
                          strokeDasharray={`${2 * Math.PI * 32 * dataQuality.qualityScore / 100} ${2 * Math.PI * 32}`}
                          strokeLinecap="round"
                          stroke={dataQuality.qualityScore >= 95 ? (d ? "#34d399" : "#059669") : dataQuality.qualityScore >= 80 ? (d ? "#fbbf24" : "#d97706") : (d ? "#f87171" : "#dc2626")} />
                      </svg>
                      <span className={`absolute text-xl font-bold tabular-nums ${dataQuality.qualityScore >= 95 ? (d ? "text-green-400" : "text-green-700") : dataQuality.qualityScore >= 80 ? (d ? "text-amber-400" : "text-amber-700") : (d ? "text-red-400" : "text-red-700")}`}>
                        {dataQuality.qualityScore}%
                      </span>
                    </div>
                    <span className={`text-[10px] font-bold uppercase tracking-wider mt-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Score</span>
                  </div>

                  {/* Stats grid */}
                  <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 gap-2 min-w-0">
                    {[
                      { label: "Total Rows",    val: dataQuality.totalRows,                                  accent: d ? "text-sky-400" : "text-sky-700"  },
                      { label: "Quality Issues",val: dataQuality.totalIssues,                                accent: dataQuality.totalIssues > 0 ? (d ? "text-red-400" : "text-red-700") : (d ? "text-green-400" : "text-green-700") },
                      { label: "Warnings",      val: dataQuality.warningCount ?? 0,                          accent: d ? "text-amber-400" : "text-amber-700" },
                      { label: "Validation",    val: dataQuality.validationStatus || "pass",                 accent: d ? "text-slate-300" : "text-slate-700" },
                    ].map((item, i) => (
                      <div key={i} className={`rounded-lg border px-3 py-2.5 ${d ? "bg-slate-700/30 border-slate-600/40" : "bg-slate-50 border-slate-200"}`}>
                        <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>{item.label}</p>
                        <p className={`text-xl font-bold tabular-nums leading-none ${item.accent}`}>{item.val.toLocaleString()}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Issue Breakdown bars */}
                <div className={`mt-4 pt-4 border-t ${d ? "border-slate-700/50" : "border-slate-200"}`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-3 ${d ? "text-slate-500" : "text-slate-400"}`}>Issue Breakdown</p>
                  <div className="space-y-2">
                    {breakdown.length === 0 ? (
                      <p className={`text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>No categorized quality issues detected.</p>
                    ) : breakdown.map((issue, idx) => {
                      const pct = Math.min(100, (issue.count / Math.max(dataQuality.totalIssues, 1)) * 100);
                      const chipCls = issueChipCls(issue.key, d);
                      return (
                        <div key={issue.key || idx} className="flex items-center gap-3">
                          <div className={`text-[11px] font-semibold shrink-0 w-36 truncate ${d ? "text-slate-300" : "text-slate-600"}`} title={issue.label}>{issue.label}</div>
                          <div className="flex-1 relative h-5 rounded overflow-hidden" style={{ backgroundColor: d ? "rgba(51,65,85,0.5)" : "rgba(226,232,240,0.7)" }}>
                            <div className="absolute inset-y-0 left-0 rounded transition-all duration-500"
                              style={{ width: `${Math.max(pct, 0.5)}%`, backgroundColor: issue.barColor, opacity: 0.75 }} />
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

              {/* ── Issue Detail Tables ───────────────────────────────── */}
              {/* Shared table header style */}
              {[
                {
                  key: "missing",
                  show: dataQuality.missingIntervalTimestamps.length > 0,
                  title: "Missing Interval Timestamps",
                  count: dataQuality.missingIntervalTimestamps.length,
                  chipCls: d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200",
                  borderColor: d ? "border-l-red-500" : "border-l-red-500",
                  rows: dataQuality.missingIntervalTimestamps.map((ts) => ({
                    timestamp: ts,
                    col2: null,
                    col3: null,
                    badge: { label: "Missing interval", cls: d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200" },
                  })),
                },
                {
                  key: "null",
                  show: dataQuality.nullValueRows.length > 0,
                  title: "Null Values",
                  count: dataQuality.nullValueRows.length,
                  chipCls: d ? "bg-amber-500/15 text-amber-300 border-amber-700/40" : "bg-amber-50 text-amber-700 border-amber-200",
                  borderColor: d ? "border-l-amber-500" : "border-l-amber-500",
                  rows: dataQuality.nullValueRows.map((row) => ({
                    timestamp: row.timestamp,
                    col2: row.movement ?? "—",
                    col3: row.lane != null ? `Lane ${row.lane}` : "—",
                    badge: { label: "Null", cls: d ? "bg-amber-500/15 text-amber-300 border-amber-700/40" : "bg-amber-50 text-amber-700 border-amber-200" },
                  })),
                },
                {
                  key: "nonnumeric",
                  show: dataQuality.nonNumericalValueRows.length > 0,
                  title: "Non-Numerical Values",
                  count: dataQuality.nonNumericalValueRows.length,
                  chipCls: d ? "bg-orange-500/15 text-orange-300 border-orange-700/40" : "bg-orange-50 text-orange-700 border-orange-200",
                  borderColor: d ? "border-l-orange-500" : "border-l-orange-500",
                  rows: dataQuality.nonNumericalValueRows.map((row) => ({
                    timestamp: row.timestamp,
                    col2: row.movement ?? "—",
                    col3: row.lane != null ? `Lane ${row.lane}` : "—",
                    badge: { label: `"${row.value}"`, cls: d ? "bg-orange-500/15 text-orange-300 border-orange-700/40 font-mono" : "bg-orange-50 text-orange-700 border-orange-200 font-mono" },
                  })),
                },
                {
                  key: "negative",
                  show: dataQuality.negativeValueRows.length > 0,
                  title: "Negative Values",
                  count: dataQuality.negativeValueRows.length,
                  chipCls: d ? "bg-violet-500/15 text-violet-300 border-violet-700/40" : "bg-violet-50 text-violet-700 border-violet-200",
                  borderColor: d ? "border-l-violet-500" : "border-l-violet-500",
                  rows: dataQuality.negativeValueRows.map((row) => ({
                    timestamp: row.timestamp,
                    col2: row.movement ?? "—",
                    col3: row.lane != null ? `Lane ${row.lane}` : "—",
                    badge: { label: row.value.toLocaleString(), cls: d ? "bg-violet-500/15 text-violet-300 border-violet-700/40 font-mono" : "bg-violet-50 text-violet-700 border-violet-200 font-mono" },
                  })),
                },
                {
                  key: "gaps",
                  show: (dataQuality.gapRanges || []).length > 0,
                  title: "Time Gaps",
                  count: (dataQuality.gapRanges || []).length,
                  chipCls: d ? "bg-amber-500/15 text-amber-300 border-amber-700/40" : "bg-amber-50 text-amber-700 border-amber-200",
                  borderColor: d ? "border-l-amber-500" : "border-l-amber-500",
                  rows: (dataQuality.gapRanges || []).map((gap) => ({
                    timestamp: gap.start && gap.end ? `${gap.start}-${gap.end}` : (gap.start || "—"),
                    col2: gap.minutes != null ? `${gap.minutes} min` : "—",
                    col3: null,
                    badge: { label: "Gap", cls: d ? "bg-amber-500/15 text-amber-300 border-amber-700/40" : "bg-amber-50 text-amber-700 border-amber-200" },
                  })),
                },
                {
                  key: "duplicates",
                  show: dataQuality.duplicateTimestamps.length > 0,
                  title: "Duplicate Timestamps",
                  count: dataQuality.duplicateTimestamps.length,
                  chipCls: d ? "bg-indigo-500/15 text-indigo-300 border-indigo-700/40" : "bg-indigo-50 text-indigo-700 border-indigo-200",
                  borderColor: d ? "border-l-indigo-500" : "border-l-indigo-500",
                  rows: dataQuality.duplicateTimestamps.map((item) => ({
                    timestamp: item.timestamp,
                    col2: item.movement ?? "—",
                    col3: item.lane != null ? `Lane ${item.lane}` : "—",
                    badge: item.direction != null ? { label: `Dir ${item.direction}`, cls: d ? "bg-indigo-500/15 text-indigo-300 border-indigo-700/40" : "bg-indigo-50 text-indigo-700 border-indigo-200" } : null,
                  })),
                },
              ].map(({ key, show, title, count, chipCls, borderColor, rows }) => show ? (
                <div key={key} className={`${card} overflow-hidden border-l-4 ${borderColor}`}>
                  {/* Table header */}
                  <div className={`flex items-center justify-between px-4 py-2.5 border-b ${d ? "border-slate-700/50 bg-slate-800/60" : "border-slate-200 bg-slate-50"}`}>
                    <span className={`text-xs font-bold ${d ? "text-slate-200" : "text-slate-700"}`}>{title}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${chipCls}`}>{count.toLocaleString()} row{count !== 1 ? "s" : ""}</span>
                  </div>
                  {/* Column headers */}
                  <div className={`grid text-[10px] font-bold uppercase tracking-wider px-4 py-1.5 border-b ${d ? "border-slate-700/40 text-slate-500 bg-slate-800/40" : "border-slate-100 text-slate-400 bg-slate-50"}`}
                    style={{ gridTemplateColumns: "1fr auto auto auto" }}>
                    <span>Timestamp</span>
                    <span className="w-24 text-center">Movement</span>
                    <span className="w-20 text-center">Lane</span>
                    <span className="w-28 text-right">Detail</span>
                  </div>
                  {/* Rows */}
                  <div className="overflow-y-auto" style={{ maxHeight: "calc(6 * 2.25rem)" }}>
                    {rows.map((row, idx) => (
                      <div key={idx}
                        className={`grid items-center px-4 text-xs border-b last:border-b-0 transition-colors ${d ? "border-slate-700/30 hover:bg-slate-700/20" : "border-slate-100 hover:bg-slate-50"}`}
                        style={{ gridTemplateColumns: "1fr auto auto auto", minHeight: "2.25rem" }}>
                        <span className={`font-mono font-medium leading-none truncate pr-3 ${d ? "text-slate-200" : "text-slate-700"}`}>{fmtTs(row.timestamp)}</span>
                        <span className={`w-24 text-center ${d ? "text-slate-400" : "text-slate-500"}`}>{row.col2 ?? "—"}</span>
                        <span className={`w-20 text-center ${d ? "text-slate-400" : "text-slate-500"}`}>{row.col3 ?? "—"}</span>
                        <div className="w-28 flex justify-end">
                          {row.badge ? (
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border truncate max-w-full ${row.badge.cls}`}>{row.badge.label}</span>
                          ) : (
                            <span className={`text-[10px] ${d ? "text-slate-600" : "text-slate-300"}`}>—</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null)}

              {/* ── Sudden Rise / Drop ────────────────────────────────── */}
              {(suddenShiftMetrics.rises.length > 0 || suddenShiftMetrics.drops.length > 0) && (
                <div className={`${card} overflow-hidden border-l-4 ${d ? "border-l-red-500" : "border-l-red-500"}`}>
                  <div className={`flex items-center justify-between px-4 py-2.5 border-b ${d ? "border-slate-700/50 bg-slate-800/60" : "border-slate-200 bg-slate-50"}`}>
                    <span className={`text-xs font-bold ${d ? "text-slate-200" : "text-slate-700"}`}>Sudden Rise / Drop</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200"}`}>
                      {(suddenShiftMetrics.rises.length + suddenShiftMetrics.drops.length).toLocaleString()} detected
                    </span>
                  </div>
                  <div className={`grid text-[10px] font-bold uppercase tracking-wider px-4 py-1.5 border-b ${d ? "border-slate-700/40 text-slate-500 bg-slate-800/40" : "border-slate-100 text-slate-400 bg-slate-50"}`}
                    style={{ gridTemplateColumns: "1fr auto auto auto" }}>
                    <span>Period</span>
                    <span className="w-20 text-center">Type</span>
                    <span className="w-24 text-right">Value</span>
                    <span className="w-20 text-right">Change %</span>
                  </div>
                  <div className="overflow-y-auto" style={{ maxHeight: "calc(6 * 2.25rem)" }}>
                    {[...suddenShiftMetrics.rises, ...suddenShiftMetrics.drops]
                      .sort((a, b) => Math.abs(b.pctChange) - Math.abs(a.pctChange))
                      .map((item, idx) => (
                        <div key={idx}
                          className={`grid items-center px-4 text-xs border-b last:border-b-0 transition-colors ${d ? "border-slate-700/30 hover:bg-slate-700/20" : "border-slate-100 hover:bg-slate-50"}`}
                          style={{ gridTemplateColumns: "1fr auto auto auto", minHeight: "2.25rem" }}>
                          <span className={`font-mono font-medium pr-3 truncate ${d ? "text-slate-200" : "text-slate-700"}`}>{item.label}</span>
                          <span className={`w-20 text-center`}>
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${item.type === "spike" ? (d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200") : (d ? "bg-orange-500/15 text-orange-300 border-orange-700/40" : "bg-orange-50 text-orange-700 border-orange-200")}`}>
                              {item.type === "spike" ? "↑ Rise" : "↓ Drop"}
                            </span>
                          </span>
                          <span className={`w-24 text-right font-mono font-semibold tabular-nums ${d ? "text-slate-100" : "text-slate-800"}`}>{item.value.toLocaleString()}</span>
                          <span className={`w-20 text-right font-bold tabular-nums ${item.type === "spike" ? (d ? "text-red-400" : "text-red-600") : (d ? "text-orange-400" : "text-orange-600")}`}>
                            {item.pctChange > 0 ? "+" : ""}{item.pctChange}%
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {dataQuality.totalIssues === 0 && (
                <div className={`${card} px-4 py-10 text-center`}>
                  <div className={`inline-flex items-center justify-center w-16 h-16 rounded-full mb-3 ${d ? "bg-green-500/20" : "bg-green-100"}`}>
                    <svg className={`w-8 h-8 ${d ? "text-green-400" : "text-green-600"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  <p className={`text-base font-semibold mb-1 ${d ? "text-slate-100" : "text-slate-900"}`}>Excellent Data Quality!</p>
                  <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>No data quality issues detected in this file.</p>
                </div>
              )}
    </div>
  );
}