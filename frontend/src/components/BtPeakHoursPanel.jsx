import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { buildBtPeakHoursModel } from "../lib/peakStatsTable.js";
import { BT_VIS_PEAK_FIFTEEN } from "../lib/btVisualColors.js";
import { ChartTip, instantTooltipProps } from "./mcAnalytics/McChartPrimitives.jsx";

const BLOCK_ACCENT = {
  amPeak: { dark: "#f472b6", light: "#be185d" },
  pmPeak: { dark: "#c084fc", light: "#9333ea" },
  noon: { dark: "#fbbf24", light: "#d97706" },
};

export function BtPeakHoursPanel({ file, periodId, theme, d }) {
  const model = useMemo(
    () => buildBtPeakHoursModel(file, periodId),
    [file, periodId],
  );

  if (!model?.hasIntervals) {
    return (
      <p className={`text-sm text-center py-6 ${theme.textSub}`}>
        No {model?.periodLabel || periodId} interval data available for peak hours chart.
      </p>
    );
  }

  const card = d ? "bg-[#081020]" : "bg-white";
  const axisColor = d ? "#94a3b8" : "#64748b";
  const gridColor = d ? "#1e3052" : "#e2e8f0";
  const barBase = d ? "rgba(125,211,252,0.55)" : "rgba(59,130,246,0.35)";
  const fmtV = (v) => (v == null ? "—" : v.toLocaleString());
  const xTickInterval = model.chartIntervals.length > 16 ? 3 : model.chartIntervals.length > 8 ? 1 : 0;
  const peakHighlightStroke = d ? "#ffffff" : "#0f172a";
  const peakFifteenStroke = BT_VIS_PEAK_FIFTEEN;
  const rowPad = "py-1.5";
  const footerPad = "py-2";

  return (
    <div className={`border-t p-3 sm:p-4 ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
      <div className="flex flex-col lg:flex-row lg:items-stretch gap-3">
        <div
          className={`${card} rounded-lg border p-2.5 sm:p-3 flex flex-col w-full lg:w-auto lg:min-w-[340px] lg:max-w-[min(100%,420px)] shrink-0 min-w-0 overflow-hidden ${d ? "border-[#1e3052]" : "border-slate-200"}`}
        >
          <div className="flex items-baseline justify-between gap-2 mb-2 shrink-0">
            <p className={`text-[11px] font-bold leading-tight truncate ${d ? "text-slate-200" : "text-slate-700"}`}>
              {model.fileName}
            </p>
            <span className={`text-[10px] font-medium shrink-0 tabular-nums ${d ? "text-slate-400" : "text-slate-500"}`}>
              {model.periodTotal.toLocaleString()} veh
            </span>
          </div>
          <div className="flex-1 flex flex-col justify-evenly min-h-0 min-w-0">
            <table className="w-full min-w-0 table-fixed border-collapse text-[10px]">
              <colgroup>
                <col style={{ width: "22%" }} />
                {model.cols.map((c) => (
                  <col key={c} style={{ width: `${78 / model.cols.length}%` }} />
                ))}
              </colgroup>
              <thead>
                <tr className={d ? "text-slate-400" : "text-slate-500"}>
                  <th className={`text-left font-semibold ${rowPad} pr-1`} />
                  {model.cols.map((c) => (
                    <th key={c} className={`text-right font-semibold ${rowPad} px-0.5 truncate`}>
                      {model.colLabels[c] || c}
                    </th>
                  ))}
                </tr>
              </thead>
              {model.blocks.map((blk) => {
                const accentTone = BLOCK_ACCENT[blk.key] || BLOCK_ACCENT.noon;
                const accent = d ? accentTone.dark : accentTone.light;
                return (
                  <tbody key={blk.key}>
                    <tr>
                      <td colSpan={model.cols.length + 1} className={`${rowPad} pt-2`}>
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: accent }}
                          />
                          <span className={`font-bold uppercase tracking-wide truncate ${d ? "text-slate-300" : "text-slate-600"}`}>
                            {blk.label}
                          </span>
                          <span className={`shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>· {blk.note}</span>
                        </span>
                      </td>
                    </tr>
                    {[
                      ["Volume", (cd) => fmtV(cd?.volume)],
                      ["Peak Hour", (cd) => cd?.peakHour ?? "—"],
                      ["Peak Vol", (cd) => fmtV(cd?.peakVolume)],
                    ].map(([rowLabel, get]) => (
                      <tr key={rowLabel}>
                        <td className={`text-left ${rowPad} pr-2 truncate ${d ? "text-slate-400" : "text-slate-500"}`}>
                          {rowLabel}
                        </td>
                        {model.cols.map((c) => (
                          <td
                            key={c}
                            className={`text-right ${rowPad} px-0.5 truncate font-medium tabular-nums ${
                              d ? "text-slate-200" : "text-slate-700"
                            }`}
                          >
                            {blk.covered ? (
                              get(blk.cols[c])
                            ) : (
                              <span className={`font-normal ${d ? "text-slate-500" : "text-slate-400"}`}>N/A</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                );
              })}
              <tbody className={d ? "text-slate-300" : "text-slate-700"}>
                <tr aria-hidden="true">
                  <td colSpan={model.cols.length + 1} className="p-0">
                    <div className={`my-2 border-t ${d ? "border-[#1e3052]" : "border-slate-200"}`} />
                  </td>
                </tr>
                {model.peakFifteenSummary ? (
                  <tr>
                    <td className={`${footerPad} pr-2 truncate ${d ? "text-slate-400" : "text-slate-500"}`}>
                      Peak {model.intervalGranularityLabel || "15-min"}
                    </td>
                    <td colSpan={model.cols.length} className={`${footerPad} text-right font-medium tabular-nums truncate`}>
                      {model.peakFifteenSummary.hour} · {fmtV(model.peakFifteenSummary.vol)}
                    </td>
                  </tr>
                ) : null}
                {model.avgPerInterval != null ? (
                  <tr>
                    <td className={`${footerPad} pr-2 truncate ${d ? "text-slate-400" : "text-slate-500"}`}>
                      Avg / interval
                    </td>
                    <td colSpan={model.cols.length} className={`${footerPad} text-right font-medium tabular-nums truncate`}>
                      {fmtV(model.avgPerInterval)} veh
                    </td>
                  </tr>
                ) : null}
                {model.directionShares?.length ? (
                  <tr>
                    <td className={`${footerPad} pr-2 align-top truncate ${d ? "text-slate-400" : "text-slate-500"}`}>
                      Direction mix
                    </td>
                    <td colSpan={model.cols.length} className={`${footerPad} text-right font-medium leading-snug`}>
                      {model.directionShares
                        .map((s) => `${s.id} ${s.pct != null ? `${s.pct.toFixed(0)}%` : "—"}`)
                        .join(" · ")}
                    </td>
                  </tr>
                ) : null}
                <tr>
                  <td className={`${footerPad} pr-2 truncate ${d ? "text-slate-400" : "text-slate-500"}`}>
                    Missing intervals
                  </td>
                  <td
                    colSpan={model.cols.length}
                    className={`${footerPad} text-right font-medium tabular-nums ${
                      model.missingIntervalCount ? (d ? "text-amber-300" : "text-amber-700") : ""
                    }`}
                  >
                    {model.missingIntervalCount}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className={`${card} rounded-lg border p-2.5 sm:p-3 flex flex-col flex-1 min-w-0 min-h-[280px] ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
          <div className="flex items-center justify-between mb-2 gap-2 flex-wrap shrink-0">
            <p className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>
              Volume by {model.intervalGranularityLabel || "15-min"} · {model.periodLabel}
            </p>
            {model.peakSummary ? (
              <span className="inline-flex items-center gap-2 text-[10px] flex-wrap justify-end">
                <span className="inline-flex items-center gap-1">
                  <span
                    className="w-2.5 h-3 rounded-sm shrink-0 border-2"
                    style={{
                      backgroundColor: barBase,
                      borderColor: peakHighlightStroke,
                    }}
                  />
                  <span className={d ? "text-slate-300" : "text-slate-600"}>
                    Peak {model.peakSummary.hour} · {model.peakSummary.vol.toLocaleString()}
                  </span>
                </span>
                {model.peakFifteenSummary ? (
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-2.5 h-3 rounded-sm shrink-0 border-2"
                      style={{
                        backgroundColor: barBase,
                        borderColor: peakFifteenStroke,
                      }}
                    />
                    <span className={d ? "text-slate-300" : "text-slate-600"}>
                      Peak {model.intervalGranularityLabel || "15-min"} {model.peakFifteenSummary.hour}
                    </span>
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
          <div className="flex-1 w-full min-h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={model.chartIntervals}
                margin={{ top: 18, right: 4, bottom: 0, left: -10 }}
                barCategoryGap={1}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: axisColor, fontSize: 9 }}
                  tickLine={false}
                  axisLine={false}
                  interval={xTickInterval}
                  tickFormatter={(v) => String(v).replace(":00 ", " ")}
                />
                <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                <Tooltip
                  {...instantTooltipProps}
                  cursor={{ fill: d ? "rgba(148,163,184,0.1)" : "rgba(148,163,184,0.15)" }}
                  content={(props) => <ChartTip {...props} d={d} />}
                />
                <Bar
                  dataKey="total"
                  name="vehicles"
                  radius={[1, 1, 0, 0]}
                  activeBar={{ stroke: d ? "#e2e8f0" : "#334155", strokeWidth: 1.5 }}
                >
                  {model.chartIntervals.map((it, i) => {
                    const stroke = it.isPeakFifteenBar
                      ? peakFifteenStroke
                      : it.isPeakBar
                        ? peakHighlightStroke
                        : undefined;
                    return (
                      <Cell
                        key={i}
                        fill={barBase}
                        stroke={stroke}
                        strokeWidth={stroke ? 2.5 : undefined}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
