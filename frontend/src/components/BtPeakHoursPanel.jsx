import { useEffect, useMemo, useState } from "react";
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
import { TrendingDown, TrendingUp } from "lucide-react";
import { buildBtPeakHoursModel } from "../lib/peakStatsTable.js";
import { ChartTip, instantTooltipProps } from "./mcAnalytics/McChartPrimitives.jsx";

export function BtPeakHoursPanel({ file, periodId, theme, d }) {
  const model = useMemo(
    () => buildBtPeakHoursModel(file, periodId),
    [file, periodId],
  );
  const [hoverRange, setHoverRange] = useState(null);
  const [pinnedRange, setPinnedRange] = useState(null);

  useEffect(() => {
    setHoverRange(null);
    if (!model?.focusBlockKey) {
      setPinnedRange(null);
      return;
    }
    const blk = model.blocks.find((b) => b.key === model.focusBlockKey && b.covered);
    if (!blk) {
      setPinnedRange(null);
      return;
    }
    setPinnedRange({
      key: blk.key,
      primaryStart: blk.start,
      primaryEnd: blk.end,
      peakStart: blk.key.endsWith("Peak") ? blk.peakStartMinutes : null,
      peakEnd: blk.key.endsWith("Peak") && blk.peakStartMinutes != null
        ? blk.peakStartMinutes + (model.windowSlots * model.intervalMinutes)
        : null,
    });
  }, [model]);

  if (!model?.hasIntervals) {
    return (
      <p className={`text-sm text-center py-6 ${theme.textSub}`}>
        No interval data available for peak hours chart.
      </p>
    );
  }

  const card = d ? "bg-[#081020]" : "bg-white";
  const axisColor = d ? "#94a3b8" : "#64748b";
  const gridColor = d ? "#1e3052" : "#e2e8f0";
  const barBase = d ? "rgba(125,211,252,0.55)" : "rgba(59,130,246,0.35)";
  const mutedLabel = d ? "text-slate-500" : "text-slate-400";
  const strongText = d ? "text-slate-100" : "text-slate-900";
  const winColor = {
    amPeriod: "#eab308",
    amPeak: "#facc15",
    noonPeriod: "#22c55e",
    noonPeak: "#10b981",
    pmPeriod: "#3b82f6",
    pmPeak: "#2563eb",
  };
  const peakAccentColor = {
    amPeriod: winColor.amPeak,
    noonPeriod: winColor.noonPeak,
    pmPeriod: winColor.pmPeak,
    amPeak: "#fde047",
    noonPeak: "#6ee7b7",
    pmPeak: "#60a5fa",
  };
  /** Outline on the peak-hour bars — orange for AM, light blue for PM (both themes). */
  const peakHighlightStroke = {
    amPeriod: "#f97316",
    amPeak: "#f97316",
    noonPeriod: "#059669",
    noonPeak: "#059669",
    pmPeriod: "#93c5fd",
    pmPeak: "#93c5fd",
  };

  const fmtV = (v) => (v == null ? "—" : v.toLocaleString());
  const fmtP = (v) => (v == null ? "—" : v.toFixed(3));
  const xTickInterval = model.chartIntervals.length > 24
    ? 7
    : model.chartIntervals.length > 16
      ? 3
      : model.chartIntervals.length > 8
        ? 1
        : 0;

  const range = pinnedRange || hoverRange || null;
  const isMinutesInRange = (minutes, start, end) => (
    minutes != null
    && Number.isFinite(start)
    && Number.isFinite(end)
    && minutes >= start
    && minutes < end
  );

  const chartIntervals = model.chartIntervals.map((it) => {
    const inPrimaryRange = range && isMinutesInRange(it.minutes, range.primaryStart, range.primaryEnd);
    const inSelectedPeakRange = range && isMinutesInRange(it.minutes, range.peakStart, range.peakEnd);
    return {
      ...it,
      inPrimaryRange: Boolean(inPrimaryRange),
      inSelectedPeakRange: Boolean(inSelectedPeakRange),
    };
  });

  const insights = model.insights || {};
  const peakLegendItems = [
    ["amPeriod", "AM period"],
    ["amPeak", "AM peak"],
    ["noonPeriod", "Noon period"],
    ["noonPeak", "Noon peak"],
    ["pmPeriod", "PM period"],
    ["pmPeak", "PM peak"],
  ];
  const showBothLegend = model.chartIntervals.some((it) => it.wins.length > 1);
  const riseDropCards = [
    {
      icon: TrendingUp,
      iconClass: d ? "text-emerald-400" : "text-emerald-600",
      iconBg: d ? "bg-emerald-500/10" : "bg-emerald-50",
      label: "Largest Hourly Rise",
      value: insights.largestRise
        ? `${insights.largestRise.from} → ${insights.largestRise.to}`
        : "—",
      sub: insights.largestRise
        ? `+${insights.largestRise.delta.toLocaleString()} vehicles`
        : "No data",
    },
    {
      icon: TrendingDown,
      iconClass: d ? "text-rose-400" : "text-rose-600",
      iconBg: d ? "bg-rose-500/10" : "bg-rose-50",
      label: "Largest Hourly Drop",
      value: insights.largestDrop
        ? `${insights.largestDrop.from} → ${insights.largestDrop.to}`
        : "—",
      sub: insights.largestDrop
        ? `−${insights.largestDrop.delta.toLocaleString()} vehicles`
        : "No data",
    },
  ];

  return (
    <div className={`border-t p-3 sm:p-4 space-y-3 ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        <div
          className={`${card} rounded-xl border px-3 py-2.5 sm:col-span-2 ${
            d ? "border-[#1e3052]" : "border-slate-200"
          }`}
        >
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 ${mutedLabel}`}>
            Volume by {model.intervalGranularityLabel || "15-min"} & Peak Hours
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[10px]">
            {peakLegendItems.map(([k, lbl]) => (
              <span key={k} className="inline-flex items-center gap-1.5 min-w-0">
                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: winColor[k] }} />
                <span className={`truncate ${d ? "text-slate-300" : "text-slate-600"}`}>
                  {lbl}{" "}
                  {model.peaks[k]
                    ? `${model.peaks[k].hour} · ${model.peaks[k].vol.toLocaleString()}`
                    : "—"}
                </span>
              </span>
            ))}
            {showBothLegend ? (
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{
                    backgroundColor: winColor.amPeak,
                    outline: `2px solid ${winColor.amPeriod}`,
                    outlineOffset: -1,
                  }}
                />
                <span className={mutedLabel}>= both (peak in period)</span>
              </span>
            ) : null}
          </div>
        </div>
        {riseDropCards.map((s) => {
          const Icon = s.icon;
          return (
            <div
              key={s.label}
              className={`${card} rounded-xl border px-3 py-2.5 flex items-center gap-2.5 ${
                d ? "border-[#1e3052]" : "border-slate-200"
              }`}
            >
              <div className={`shrink-0 rounded-lg p-1.5 ${s.iconBg}`}>
                <Icon size={15} className={s.iconClass} strokeWidth={2.2} />
              </div>
              <div className="min-w-0">
                <p className={`text-[10px] font-bold uppercase tracking-wider mb-0.5 truncate ${mutedLabel}`}>
                  {s.label}
                </p>
                <p className={`text-sm font-bold leading-tight truncate ${strongText}`}>{s.value}</p>
                <p className={`text-[11px] mt-0.5 truncate ${mutedLabel}`}>{s.sub}</p>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-col lg:flex-row lg:items-stretch gap-3">
        <div
          className={`${card} rounded-lg border p-2.5 sm:p-3 flex flex-col w-full lg:w-auto lg:min-w-[340px] lg:max-w-[min(100%,420px)] shrink-0 min-w-0 overflow-hidden ${
            d ? "border-[#1e3052]" : "border-slate-200"
          }`}
        >
          <div className="flex items-baseline justify-between gap-2 mb-2 shrink-0">
            <p className={`text-[11px] font-bold leading-tight truncate ${d ? "text-slate-200" : "text-slate-700"}`}>
              {model.fileName}
            </p>
            <span className={`text-[10px] font-medium shrink-0 tabular-nums ${d ? "text-slate-400" : "text-slate-500"}`}>
              {model.dailyTotal.toLocaleString()} veh
            </span>
          </div>
          <div className={`overflow-x-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}>
            <table className="w-full min-w-0 table-fixed border-collapse text-[10px]">
              <colgroup>
                <col style={{ width: "22%" }} />
                {model.cols.map((c) => (
                  <col key={c} style={{ width: `${78 / model.cols.length}%` }} />
                ))}
              </colgroup>
              <thead>
                <tr className={d ? "text-slate-400" : "text-slate-500"}>
                  <th className="text-left font-semibold py-1 pr-1" />
                  {model.cols.map((c) => (
                    <th key={c} className="text-right font-semibold py-1 px-0.5 truncate">
                      {model.colLabels[c] || c}
                    </th>
                  ))}
                </tr>
              </thead>
              {model.blocks.map((blk) => {
                const accent = winColor[blk.key];
                const blkActive = range && range.key === blk.key;
                return (
                  <tbody
                    key={blk.key}
                    onMouseEnter={() => {
                      if (!blk.covered || pinnedRange) return;
                      setHoverRange({
                        key: blk.key,
                        primaryStart: blk.start,
                        primaryEnd: blk.end,
                        peakStart: blk.key.endsWith("Peak") ? blk.peakStartMinutes : null,
                        peakEnd: blk.key.endsWith("Peak") && blk.peakStartMinutes != null
                          ? blk.peakStartMinutes + (model.windowSlots * model.intervalMinutes)
                          : null,
                      });
                    }}
                    onMouseLeave={() => {
                      if (!pinnedRange) setHoverRange(null);
                    }}
                    onClick={() => {
                      if (!blk.covered) return;
                      setPinnedRange((prev) => {
                        if (prev?.key === blk.key) return null;
                        return {
                          key: blk.key,
                          primaryStart: blk.start,
                          primaryEnd: blk.end,
                          peakStart: blk.key.endsWith("Peak") ? blk.peakStartMinutes : null,
                          peakEnd: blk.key.endsWith("Peak") && blk.peakStartMinutes != null
                            ? blk.peakStartMinutes + (model.windowSlots * model.intervalMinutes)
                            : null,
                        };
                      });
                      setHoverRange(null);
                    }}
                    className={`${blk.covered ? "cursor-pointer" : ""} ${
                      blkActive ? (d ? "bg-slate-700/40" : "bg-slate-100") : ""
                    }`}
                  >
                    <tr>
                      <td colSpan={model.cols.length + 1} className="pt-2 pb-1">
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: accent }}
                          />
                          <span className={`font-bold uppercase tracking-wide truncate ${d ? "text-slate-300" : "text-slate-600"}`}>
                            {blk.label}
                          </span>
                          <span className={`shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>
                            · {blk.note}
                          </span>
                          {pinnedRange?.key === blk.key ? (
                            <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${
                              d ? "bg-sky-500/20 text-sky-300" : "bg-sky-100 text-sky-700"
                            }`}
                            >
                              pinned
                            </span>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                    {[
                      ["Volume", (cd) => fmtV(cd?.volume)],
                      ...(blk.key.endsWith("Peak")
                        ? [["PHF", (cd) => fmtP(cd?.phf)]]
                        : []),
                    ].map(([rowLabel, get]) => (
                      <tr key={rowLabel}>
                        <td className={`text-left py-1 pr-2 truncate ${d ? "text-slate-400" : "text-slate-500"}`}>
                          {rowLabel}
                        </td>
                        {model.cols.map((c) => (
                          <td
                            key={c}
                            className={`text-right py-1 px-0.5 truncate font-medium tabular-nums ${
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
            </table>
          </div>
        </div>

        <div className={`${card} rounded-lg border p-2.5 sm:p-3 flex flex-col flex-1 min-w-0 min-h-[300px] ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
          <div
            className="flex-1 w-full min-h-[280px] select-none"
            style={{ userSelect: "none", WebkitUserSelect: "none" }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartIntervals}
                margin={{ top: 12, right: 4, bottom: 0, left: -10 }}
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
                  {chartIntervals.map((it, i) => {
                    const peakWin = it.wins.find((w) => w.endsWith("Peak"));
                    const periodWin = it.wins.find((w) => w.endsWith("Period"));
                    const inRange = Boolean(range && it.inPrimaryRange);
                    const inSelectedPeakRange = Boolean(range && it.inSelectedPeakRange);
                    const fill = inRange
                      ? (inSelectedPeakRange
                        ? (peakAccentColor[range.key] || winColor[range.key])
                        : winColor[range.key])
                      : it.wins.length
                        ? winColor[peakWin ?? periodWin]
                        : barBase;
                    const stroke = inSelectedPeakRange
                      ? (peakHighlightStroke[range.key] || "#93c5fd")
                      : (peakWin && periodWin && !inRange
                        ? winColor[periodWin]
                        : undefined);
                    const fillOpacity = !range
                      ? 1
                      : it.inPrimaryRange
                        ? (inSelectedPeakRange ? 1 : 0.85)
                        : 0.42;
                    return (
                      <Cell
                        key={i}
                        fill={fill}
                        stroke={stroke}
                        strokeWidth={inSelectedPeakRange ? 2.5 : (stroke ? 2 : undefined)}
                        fillOpacity={fillOpacity}
                        strokeOpacity={fillOpacity}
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
