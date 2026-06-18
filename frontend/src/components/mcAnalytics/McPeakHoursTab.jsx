import React from "react";
import { fmtHour } from "./utils.js";
import { Clock3, Moon, TrendingUp, TrendingDown, BarChart2 } from "lucide-react";

const AM_PEAK = { bar: "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.45)]", label: "text-amber-500 dark:text-amber-400", legend: "bg-amber-500" };
const PM_PEAK = { bar: "bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.45)]", label: "text-violet-600 dark:text-violet-400", legend: "bg-violet-500" };

export default function McPeakHoursTab({ d, theme, peakHoursData, hourlyVolumeData, detailInsights }) {
  const { card, secTitle } = theme;

  const top10 = peakHoursData.slice(0, 10);
  const total = top10.reduce((s, r) => s + (Number(r.count) || 0), 0);

  const chartData = hourlyVolumeData.length
    ? hourlyVolumeData
    : Array.from({ length: 24 }, (_, hourNum) => ({ hour: fmtHour(hourNum), hourNum, count: 0 }));

  const maxCount = Math.max(...chartData.map((item) => Number(item.count) || 0), 0);

  let amPeak = { count: 0, hour: null, chartHourNum: null };
  let pmPeak = { count: 0, hour: null, chartHourNum: null };

  for (const item of peakHoursData) {
    const count = Number(item.count) || 0;
    const startMin = item.windowStartMin ?? (item.hourNum * 60);
    if (startMin < 12 * 60 && count > amPeak.count) {
      amPeak = { count, hour: item.hour, chartHourNum: item.chartHourNum ?? item.hourNum };
    } else if (startMin >= 12 * 60 && count > pmPeak.count) {
      pmPeak = { count, hour: item.hour, chartHourNum: item.chartHourNum ?? item.hourNum };
    }
  }

  const rankColor = (i) => {
    if (i === 0) return { bg: "#EEEDFE", color: "#3C3489" };
    if (i === 1) return { bg: "#E6F1FB", color: "#0C447C" };
    if (i === 2) return { bg: "#E1F5EE", color: "#085041" };
    return {
      bg: d ? "rgba(71,85,105,0.25)" : "rgba(226,232,240,0.7)",
      color: d ? "#94a3b8" : "#64748b",
    };
  };

  const mutedLabel = d ? "text-slate-500" : "text-slate-400";
  const strongText = d ? "text-slate-100" : "text-slate-900";
  const gridLine = d ? "border-slate-700/50" : "border-slate-200";

  const statCards = [
    {
      icon: Clock3,
      iconClass: d ? "text-indigo-400" : "text-indigo-500",
      iconBg: d ? "bg-indigo-500/10" : "bg-indigo-50",
      label: "Busiest 3h Window",
      value: detailInsights.busiest3h
        ? `${fmtHour(detailInsights.busiest3h.start)}–${fmtHour(detailInsights.busiest3h.end)}`
        : "—",
      sub: detailInsights.busiest3h
        ? `${detailInsights.busiest3h.count.toLocaleString()} vehicles`
        : "No data",
    },
    {
      icon: Moon,
      iconClass: d ? "text-sky-400" : "text-sky-500",
      iconBg: d ? "bg-sky-500/10" : "bg-sky-50",
      label: "Quietest 3h Window",
      value: detailInsights.quietest3h
        ? `${fmtHour(detailInsights.quietest3h.start)}–${fmtHour(detailInsights.quietest3h.end)}`
        : "—",
      sub: detailInsights.quietest3h
        ? `${detailInsights.quietest3h.count.toLocaleString()} vehicles`
        : "No data",
    },
    {
      icon: TrendingUp,
      iconClass: d ? "text-emerald-400" : "text-emerald-600",
      iconBg: d ? "bg-emerald-500/10" : "bg-emerald-50",
      label: "Largest Hourly Rise",
      value: detailInsights.largestRise
        ? `${detailInsights.largestRise.from} → ${detailInsights.largestRise.to}`
        : "—",
      sub: detailInsights.largestRise
        ? `+${detailInsights.largestRise.delta.toLocaleString()} vehicles`
        : "No data",
    },
    {
      icon: TrendingDown,
      iconClass: d ? "text-rose-400" : "text-rose-600",
      iconBg: d ? "bg-rose-500/10" : "bg-rose-50",
      label: "Largest Hourly Drop",
      value: detailInsights.largestDrop
        ? `${detailInsights.largestDrop.from} → ${detailInsights.largestDrop.to}`
        : "—",
      sub: detailInsights.largestDrop
        ? `−${detailInsights.largestDrop.delta.toLocaleString()} vehicles`
        : "No data",
    },
  ];

  const thClass = `pb-2 text-[10px] font-bold uppercase tracking-wider ${mutedLabel}`;
  const rowBorder = d ? "border-slate-700/40" : "border-slate-100";

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {statCards.map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className={`${card} rounded-xl border px-4 py-3 flex items-center gap-2.5`}>
              <div className={`shrink-0 rounded-lg p-1.5 ${s.iconBg}`}>
                <Icon size={15} className={s.iconClass} strokeWidth={2.2} />
              </div>
              <div className="min-w-0">
                <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 truncate ${mutedLabel}`}>
                  {s.label}
                </p>
                <p className={`text-sm font-bold leading-tight truncate ${strongText}`}>
                  {s.value}
                </p>
                <p className={`text-[11px] mt-0.5 truncate ${mutedLabel}`}>{s.sub}</p>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-col lg:flex-row items-stretch gap-3">
        <div className={`${card} flex flex-col p-4 border rounded-xl w-full lg:w-[20%] shrink-0`}>
          <p className={`${secTitle} mb-3 flex items-center gap-1.5`}>
            Top 10 Peak Hours
          </p>
          <div className="overflow-x-auto flex-1">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  <th className={`${thClass} w-8 text-center`}>#</th>
                  <th className={`${thClass} text-left`}>Hour</th>
                  <th className={`${thClass} text-right`}>Vehicles</th>
                  <th className={`${thClass} text-right`}>Share</th>
                </tr>
              </thead>
              <tbody>
                {top10.map((item, idx) => {
                  const count = Number(item.count) || 0;
                  const share = total > 0 ? Math.round((count / total) * 100) : 0;
                  const { bg, color } = rankColor(idx);

                  return (
                    <tr key={`${item.hour}-${idx}`} className={`border-t ${rowBorder}`}>
                      <td className={`py-2 text-center tabular-nums ${mutedLabel}`}>{idx + 1}</td>
                      <td className="py-2">
                        <span
                          className="inline-block rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wide"
                          style={{ background: bg, color }}
                        >
                          {item.hour}
                        </span>
                      </td>
                      <td className={`py-2 text-right tabular-nums font-semibold ${strongText}`}>
                        {count.toLocaleString()}
                      </td>
                      <td className={`py-2 text-right tabular-nums ${mutedLabel}`}>
                        {share}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className={`${card} flex flex-col p-4 border rounded-xl w-full lg:w-[80%]`}>
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <p className={`${secTitle} flex items-center gap-1.5 mb-0`}>
              <BarChart2 size={16} className={d ? "text-indigo-400" : "text-indigo-500"} />
              24-Hour Volume Distribution
            </p>
            <div className="flex gap-4 flex-wrap">
              <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-amber-600 dark:text-amber-400">
                <span className={`w-2.5 h-2.5 rounded-sm ${AM_PEAK.legend}`} /> AM Peak
                {amPeak.hour ? `: ${amPeak.hour}` : ""}
              </span>
              <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-violet-600 dark:text-violet-400">
                <span className={`w-2.5 h-2.5 rounded-sm ${PM_PEAK.legend}`} /> PM Peak
                {pmPeak.hour ? `: ${pmPeak.hour}` : ""}
              </span>
            </div>
          </div>

          <div className="flex-1 flex w-full relative min-h-[240px]">
            <div className="absolute inset-y-0 left-0 w-8 flex flex-col justify-between items-end pb-8 pointer-events-none z-0">
              {[1, 0.75, 0.5, 0.25, 0].map((multiplier) => (
                <div key={multiplier} className="w-full relative flex items-center justify-end">
                  <span className={`text-[9px] font-mono pr-2 -translate-y-1/2 ${mutedLabel}`}>
                    {multiplier === 0 ? "0" : Math.round(maxCount * multiplier).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>

            <div className="absolute inset-y-0 left-8 right-0 flex flex-col justify-between pb-8 pointer-events-none z-0">
              {[1, 0.75, 0.5, 0.25, 0].map((multiplier, i) => (
                <div
                  key={multiplier}
                  className={`w-full border-t ${multiplier === 0 ? (d ? "border-slate-500" : "border-slate-400") : gridLine} ${i === 4 ? "" : "border-dashed"}`}
                />
              ))}
            </div>

            <div className="relative z-10 flex-1 flex items-end pl-8 pb-8 gap-0.5 sm:gap-1 h-full">
              {chartData.map((item) => {
                const count = Number(item.count) || 0;
                const heightPct = maxCount > 0 ? Math.max((count / maxCount) * 100, count > 0 ? 2 : 0) : 0;

                const isAmPeak = item.hourNum === amPeak.chartHourNum && amPeak.count > 0;
                const isPmPeak = item.hourNum === pmPeak.chartHourNum && pmPeak.count > 0;

                let barColor = d ? "bg-slate-700/60" : "bg-slate-200";
                let labelColor = d ? "text-slate-400" : "text-slate-500";
                if (isAmPeak) {
                  barColor = AM_PEAK.bar;
                  labelColor = AM_PEAK.label;
                } else if (isPmPeak) {
                  barColor = PM_PEAK.bar;
                  labelColor = PM_PEAK.label;
                }

                return (
                  <div key={item.hourNum} className="flex-1 flex flex-col items-center justify-end h-full min-w-0">
                    <div
                      className="w-full flex flex-col items-center justify-end"
                      style={{ height: `${heightPct}%`, minHeight: count > 0 ? "2px" : 0 }}
                    >
                      {count > 0 && (
                        <span className={`mb-0.5 text-[8px] sm:text-[9px] font-bold leading-none tabular-nums whitespace-nowrap ${labelColor}`}>
                          {count.toLocaleString()}
                        </span>
                      )}
                      <div className={`w-full flex-1 rounded-t-sm transition-all duration-500 ease-out ${barColor}`} />
                    </div>
                    <div className={`mt-2 w-full text-center text-[8px] sm:text-[9px] font-medium truncate ${mutedLabel}`}>
                      {fmtHour(item.hourNum)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
