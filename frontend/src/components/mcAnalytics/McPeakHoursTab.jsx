import React, { useMemo, useState } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine,
} from "recharts";
import { chartIntervalBucketKey, fmtHour, fmtIntervalLabel } from "./utils.js";
import { Clock3, Moon, TrendingUp, TrendingDown, BarChart2 } from "lucide-react";
import McDailyStatisticsPanel from "./McDailyStatisticsPanel.jsx";

const AM_PEAK = { bar: "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.45)]", label: "text-amber-500 dark:text-amber-400", legend: "bg-amber-500" };
const PM_PEAK = { bar: "bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.45)]", label: "text-violet-600 dark:text-violet-400", legend: "bg-violet-500" };

const PEAK_MODES = {
  halfday: {
    label: "Half-day",
    hint: "AM 12am–11am · PM 12pm–11pm",
    am: { start: 0, end: 11 },
    pm: { start: 12, end: 23 },
  },
  rush: {
    label: "Rush hour",
    hint: "AM 7am–9am · PM 4pm–6pm",
    am: { start: 7, end: 9 },
    pm: { start: 16, end: 18 },
  },
};

function findPeakInRange(chartData, startHour, endHour) {
  let peak = { count: 0, hourNum: null, hour: null };
  for (const item of chartData) {
    const hourNum = item.hourNum;
    if (hourNum == null || hourNum < startHour || hourNum > endHour) continue;
    const count = Number(item.count) || 0;
    if (count > peak.count) peak = { count, hourNum, hour: item.hour || fmtHour(hourNum) };
  }
  return peak;
}

export default function McPeakHoursTab({
  d,
  theme,
  kind,
  rows,
  minIntervalMinutes,
  peakHoursData,
  hourlyVolumeData,
  detailInsights,
  dailyStatistics,
}) {
  const { card, secTitle, axisColor, gridColor, palette = [] } = theme;
  const [peakMode, setPeakMode] = useState("halfday");
  const [hoverClassKey, setHoverClassKey] = useState(null);
  const [pinnedClassKey, setPinnedClassKey] = useState(null);
  const [activeSlotIndex, setActiveSlotIndex] = useState(null);
  const mode = PEAK_MODES[peakMode];

  const top10 = peakHoursData.slice(0, 10);
  const total = top10.reduce((s, r) => s + (Number(r.count) || 0), 0);

  const chartData = hourlyVolumeData.length
    ? hourlyVolumeData
    : Array.from({ length: 24 }, (_, hourNum) => ({ hour: fmtHour(hourNum), hourNum, count: 0 }));
  const maxCount = Math.max(...chartData.map((item) => Number(item.count) || 0), 0);

  const { amPeak, pmPeak } = useMemo(() => ({
    amPeak: findPeakInRange(chartData, mode.am.start, mode.am.end),
    pmPeak: findPeakInRange(chartData, mode.pm.start, mode.pm.end),
  }), [chartData, mode]);

  const classChartModel = useMemo(() => {
    if (kind !== "class") return { slotMinutes: 60, rowsBySlot: [], series: [] };
    const slotMinutes = minIntervalMinutes >= 60 ? 60 : 15;
    const slotsPerDay = 1440 / slotMinutes;
    const classKeys = Array.from({ length: 13 }, (_, idx) => `C${idx + 1}`);
    const rowsBySlot = Array.from({ length: slotsPerDay }, (_, slot) => {
      const hour = Math.floor((slot * slotMinutes) / 60) % 24;
      const minute = (slot * slotMinutes) % 60;
      const iso = new Date(Date.UTC(2000, 0, 1, hour, minute)).toISOString();
      const label = slotMinutes >= 60 ? fmtHour(hour) : fmtIntervalLabel(iso, { intervalMinutes: slotMinutes });
      const row = { slot, label };
      classKeys.forEach((key) => { row[key] = 0; });
      return row;
    });

    for (const row of rows || []) {
      if (!row?.interval_start) continue;
      const raw = String(row.types?.[0] ?? row.class_type ?? "").toUpperCase();
      const classNum = Number.parseInt(raw.replace(/^FHWA/, "").replace(/^C/, ""), 10);
      if (!Number.isFinite(classNum) || classNum < 1 || classNum > 13) continue;
      const bucketedIso = chartIntervalBucketKey(row.interval_start, slotMinutes);
      const bucketed = new Date(bucketedIso);
      const slot = Math.floor((bucketed.getUTCHours() * 60 + bucketed.getUTCMinutes()) / slotMinutes);
      if (slot < 0 || slot >= slotsPerDay) continue;
      rowsBySlot[slot][`C${classNum}`] += Number(row.count_value) || 0;
    }

    const series = classKeys.map((key, idx) => {
      const color = palette[idx % palette.length] || (d ? "#60a5fa" : "#3b82f6");
      let totalCount = 0;
      let peakCount = 0;
      let peakLabel = "—";
      let peakSlot = -1;
      rowsBySlot.forEach((slotRow) => {
        const value = Number(slotRow[key]) || 0;
        totalCount += value;
        if (value > peakCount) {
          peakCount = value;
          peakLabel = slotRow.label;
          peakSlot = slotRow.slot;
        }
      });
      return {
        key,
        color,
        totalCount,
        peakCount,
        peakLabel,
        peakSlot,
      };
    }).filter((item) => item.totalCount > 0);

    return { slotMinutes, rowsBySlot, series };
  }, [kind, minIntervalMinutes, rows, palette, d]);

  const classTooltip = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null;
    const items = payload
      .map((entry) => ({ key: entry.dataKey, value: Number(entry.value) || 0, color: entry.color }))
      .filter((entry) => entry.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
    if (!items.length) return null;
    return (
      <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
        <p className={`font-semibold mb-1 ${d ? "text-slate-300" : "text-slate-600"}`}>{label}</p>
        {items.map((item) => (
          <p key={item.key} style={{ color: item.color }}>
            <strong>{item.key}</strong>: {item.value.toLocaleString()}
          </p>
        ))}
      </div>
    );
  };

  const focusedClassKey = pinnedClassKey || hoverClassKey;
  const focusedClassPeak = useMemo(
    () => classChartModel.series.find((series) => series.key === focusedClassKey) || null,
    [classChartModel.series, focusedClassKey],
  );
  const chartMaxY = useMemo(() => {
    if (!classChartModel.rowsBySlot.length) return 10;
    if (focusedClassKey) {
      const maxFocused = classChartModel.rowsBySlot.reduce(
        (mx, row) => Math.max(mx, Number(row[focusedClassKey]) || 0),
        0,
      );
      return Math.max(5, Math.ceil(maxFocused * 1.2));
    }
    const maxAll = classChartModel.rowsBySlot.reduce((mx, row) => {
      const local = classChartModel.series.reduce(
        (sMax, series) => Math.max(sMax, Number(row[series.key]) || 0),
        0,
      );
      return Math.max(mx, local);
    }, 0);
    return Math.max(5, Math.ceil(maxAll * 1.15));
  }, [classChartModel.rowsBySlot, classChartModel.series, focusedClassKey]);

  const rankColor = (i) => {
    if (i === 0) return { bg: "#EEEDFE", color: "#3C3489" };
    if (i === 1) return { bg: "#E6F1FB", color: "#0C447C" };
    if (i === 2) return { bg: "#E1F5EE", color: "#085041" };
    return { bg: d ? "rgba(71,85,105,0.25)" : "rgba(226,232,240,0.7)", color: d ? "#94a3b8" : "#64748b" };
  };
  const mutedLabel = d ? "text-slate-500" : "text-slate-400";
  const strongText = d ? "text-slate-100" : "text-slate-900";
  const gridLine = d ? "border-slate-700/50" : "border-slate-200";
  const thClass = `pb-2 text-[10px] font-bold uppercase tracking-wider ${mutedLabel}`;
  const rowBorder = d ? "border-slate-700/40" : "border-slate-100";

  const statCards = [
    { icon: Clock3, iconClass: d ? "text-indigo-400" : "text-indigo-500", iconBg: d ? "bg-indigo-500/10" : "bg-indigo-50", label: "Busiest 3h Window", value: detailInsights.busiest3h ? `${fmtHour(detailInsights.busiest3h.start)}–${fmtHour(detailInsights.busiest3h.end)}` : "—", sub: detailInsights.busiest3h ? `${detailInsights.busiest3h.count.toLocaleString()} vehicles` : "No data" },
    { icon: Moon, iconClass: d ? "text-sky-400" : "text-sky-500", iconBg: d ? "bg-sky-500/10" : "bg-sky-50", label: "Quietest 3h Window", value: detailInsights.quietest3h ? `${fmtHour(detailInsights.quietest3h.start)}–${fmtHour(detailInsights.quietest3h.end)}` : "—", sub: detailInsights.quietest3h ? `${detailInsights.quietest3h.count.toLocaleString()} vehicles` : "No data" },
    { icon: TrendingUp, iconClass: d ? "text-emerald-400" : "text-emerald-600", iconBg: d ? "bg-emerald-500/10" : "bg-emerald-50", label: "Largest Hourly Rise", value: detailInsights.largestRise ? `${detailInsights.largestRise.from} → ${detailInsights.largestRise.to}` : "—", sub: detailInsights.largestRise ? `+${detailInsights.largestRise.delta.toLocaleString()} vehicles` : "No data" },
    { icon: TrendingDown, iconClass: d ? "text-rose-400" : "text-rose-600", iconBg: d ? "bg-rose-500/10" : "bg-rose-50", label: "Largest Hourly Drop", value: detailInsights.largestDrop ? `${detailInsights.largestDrop.from} → ${detailInsights.largestDrop.to}` : "—", sub: detailInsights.largestDrop ? `−${detailInsights.largestDrop.delta.toLocaleString()} vehicles` : "No data" },
  ];

  const isInPeakWindow = (hourNum) => ({ am: hourNum >= mode.am.start && hourNum <= mode.am.end, pm: hourNum >= mode.pm.start && hourNum <= mode.pm.end });

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-mc-chart-export="Peak Hour Insights">
        {statCards.map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className={`${card} rounded-xl border px-4 py-3 flex items-center gap-2.5`}>
              <div className={`shrink-0 rounded-lg p-1.5 ${s.iconBg}`}><Icon size={15} className={s.iconClass} strokeWidth={2.2} /></div>
              <div className="min-w-0">
                <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 truncate ${mutedLabel}`}>{s.label}</p>
                <p className={`text-sm font-bold leading-tight truncate ${strongText}`}>{s.value}</p>
                <p className={`text-[11px] mt-0.5 truncate ${mutedLabel}`}>{s.sub}</p>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-col lg:flex-row items-stretch gap-3">
        <div className={`${card} flex flex-col p-4 border rounded-xl w-full lg:w-[20%] shrink-0`} data-mc-chart-export="Top 10 Peak Hours">
          <p className={`${secTitle} mb-3 flex items-center gap-1.5`}>Top 10 Peak Hours</p>
          <div className="overflow-x-auto flex-1">
            <table className="w-full border-collapse text-xs">
              <thead><tr><th className={`${thClass} w-8 text-center`}>#</th><th className={`${thClass} text-left`}>Hour</th><th className={`${thClass} text-right`}>Vehicles</th><th className={`${thClass} text-right`}>Share</th></tr></thead>
              <tbody>
                {top10.map((item, idx) => {
                  const count = Number(item.count) || 0;
                  const share = total > 0 ? Math.round((count / total) * 100) : 0;
                  const { bg, color } = rankColor(idx);
                  return (
                    <tr key={`${item.hour}-${idx}`} className={`border-t ${rowBorder}`}>
                      <td className={`py-2 text-center tabular-nums ${mutedLabel}`}>{idx + 1}</td>
                      <td className="py-2"><span className="inline-block rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wide" style={{ background: bg, color }}>{item.hour}</span></td>
                      <td className={`py-2 text-right tabular-nums font-semibold ${strongText}`}>{count.toLocaleString()}</td>
                      <td className={`py-2 text-right tabular-nums ${mutedLabel}`}>{share}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className={`${card} flex flex-col p-4 border rounded-xl w-full lg:w-[80%]`} data-mc-chart-export="24-Hour Volume Distribution">
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <p className={`${secTitle} flex items-center gap-1.5 mb-0`}>
              <BarChart2 size={16} className={d ? "text-indigo-400" : "text-indigo-500"} />
              {kind === "class" ? "Class Counts per Time Interval" : "24-Hour Volume Distribution"}
            </p>
            {kind !== "class" ? (
              <div className="flex items-center gap-3 flex-wrap">
                <div className={`flex p-0.5 rounded-lg border ${d ? "bg-slate-800/80 border-slate-700" : "bg-slate-100 border-slate-200"}`}>
                  {Object.entries(PEAK_MODES).map(([key, cfg]) => (
                    <button key={key} type="button" onClick={() => setPeakMode(key)} title={cfg.hint} className={`px-2.5 py-1.5 text-[10px] font-bold rounded-md transition-all ${peakMode === key ? (d ? "bg-slate-700 text-white shadow-sm" : "bg-white text-slate-800 shadow-sm") : (d ? "text-slate-400 hover:text-slate-200" : "text-slate-500 hover:text-slate-700")}`}>{cfg.label}</button>
                  ))}
                </div>
                <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-amber-600 dark:text-amber-400"><span className={`w-2.5 h-2.5 rounded-sm ${AM_PEAK.legend}`} /> AM Peak{amPeak.hour ? `: ${amPeak.hour}` : ""}</span>
                <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-violet-600 dark:text-violet-400"><span className={`w-2.5 h-2.5 rounded-sm ${PM_PEAK.legend}`} /> PM Peak{pmPeak.hour ? `: ${pmPeak.hour}` : ""}</span>
              </div>
            ) : null}
          </div>

          {kind !== "class" ? (
            <>
              <p className={`text-[10px] mb-3 ${mutedLabel}`}>{mode.hint}</p>
              <div className="flex-1 flex w-full relative min-h-[240px]">
                <div className="absolute inset-y-0 left-0 w-8 flex flex-col justify-between items-end pb-8 pointer-events-none z-0">{[1, 0.75, 0.5, 0.25, 0].map((m) => <div key={m} className="w-full relative flex items-center justify-end"><span className={`text-[9px] font-mono pr-2 -translate-y-1/2 ${mutedLabel}`}>{m === 0 ? "0" : Math.round(maxCount * m).toLocaleString()}</span></div>)}</div>
                <div className="absolute inset-y-0 left-8 right-0 flex flex-col justify-between pb-8 pointer-events-none z-0">{[1, 0.75, 0.5, 0.25, 0].map((m, i) => <div key={m} className={`w-full border-t ${m === 0 ? (d ? "border-slate-500" : "border-slate-400") : gridLine} ${i === 4 ? "" : "border-dashed"}`} />)}</div>
                <div className="relative z-10 flex-1 flex items-end pl-8 pb-8 gap-0.5 sm:gap-1 h-full">
                  {chartData.map((item) => {
                    const count = Number(item.count) || 0;
                    const heightPct = maxCount > 0 ? Math.max((count / maxCount) * 100, count > 0 ? 2 : 0) : 0;
                    const windows = isInPeakWindow(item.hourNum);
                    const isAm = item.hourNum === amPeak.hourNum && amPeak.count > 0;
                    const isPm = item.hourNum === pmPeak.hourNum && pmPeak.count > 0;
                    let barColor = d ? "bg-slate-700/60" : "bg-slate-200";
                    let labelColor = d ? "text-slate-400" : "text-slate-500";
                    if (isAm) { barColor = AM_PEAK.bar; labelColor = AM_PEAK.label; }
                    else if (isPm) { barColor = PM_PEAK.bar; labelColor = PM_PEAK.label; }
                    else if (windows.am) barColor = d ? "bg-amber-500/25" : "bg-amber-200/80";
                    else if (windows.pm) barColor = d ? "bg-violet-500/25" : "bg-violet-200/80";
                    return (
                      <div key={item.hourNum} className="flex-1 flex flex-col items-center justify-end h-full min-w-0">
                        <div className="w-full flex flex-col items-center justify-end" style={{ height: `${heightPct}%`, minHeight: count > 0 ? "2px" : 0 }}>
                          {count > 0 && <span className={`mb-0.5 text-[8px] sm:text-[9px] font-bold leading-none tabular-nums whitespace-nowrap ${labelColor}`}>{count.toLocaleString()}</span>}
                          <div className={`w-full flex-1 rounded-t-sm transition-all duration-500 ease-out ${barColor}`} />
                        </div>
                        <div className={`mt-2 w-full text-center text-[8px] sm:text-[9px] font-medium truncate ${mutedLabel}`}>{fmtHour(item.hourNum)}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3">
              <p className={`text-[10px] ${mutedLabel}`}>
                Default view shows all class counts per {classChartModel.slotMinutes >= 60 ? "hour" : "15-min interval"}.
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
                {classChartModel.series.map((series) => {
                  const slotValue = activeSlotIndex == null ? null : Number(classChartModel.rowsBySlot[activeSlotIndex]?.[series.key]) || 0;
                  const pinned = pinnedClassKey === series.key;
                  const active = focusedClassKey === series.key;
                  return (
                    <button
                      key={series.key}
                      type="button"
                      onMouseEnter={() => setHoverClassKey(series.key)}
                      onMouseLeave={() => setHoverClassKey(null)}
                      onClick={() => {
                        setPinnedClassKey((prev) => (prev === series.key ? null : series.key));
                        setHoverClassKey(null);
                      }}
                      className={`rounded-md border px-2 py-1.5 text-left transition-all ${
                        active
                          ? d ? "bg-slate-700/60 border-slate-500" : "bg-slate-100 border-slate-300"
                          : d ? "bg-slate-800/45 border-slate-700/60 hover:bg-slate-700/40" : "bg-white border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <p className="text-[10px] font-bold leading-tight" style={{ color: series.color }}>{series.key}</p>
                      <p className={`text-[9px] leading-tight ${d ? "text-slate-300" : "text-slate-600"}`}>Total: {series.totalCount.toLocaleString()}</p>
                      <p className={`text-[9px] leading-tight ${d ? "text-slate-400" : "text-slate-500"}`}>Peak: {series.peakLabel}</p>
                      {pinned && <p className={`text-[9px] font-semibold leading-tight ${d ? "text-sky-300" : "text-sky-700"}`}>Pinned</p>}
                      {slotValue != null && <p className={`text-[9px] font-semibold leading-tight ${d ? "text-slate-200" : "text-slate-700"}`}>Hover: {slotValue.toLocaleString()}</p>}
                    </button>
                  );
                })}
              </div>
              <div className="flex-1 min-h-0" style={{ minHeight: 280 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={classChartModel.rowsBySlot}
                    margin={{ top: 8, right: 8, bottom: 0, left: -8 }}
                    onMouseMove={(state) => {
                      if (Number.isInteger(state?.activeTooltipIndex)) setActiveSlotIndex(state.activeTooltipIndex);
                    }}
                    onMouseLeave={() => setActiveSlotIndex(null)}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={classChartModel.slotMinutes >= 60 ? 1 : 7} />
                    <YAxis
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      domain={[0, chartMaxY]}
                      allowDecimals={false}
                    />
                    <Tooltip content={classTooltip} />
                    {focusedClassPeak && focusedClassPeak.peakCount > 0 && (
                      <ReferenceLine
                        x={focusedClassPeak.peakLabel}
                        stroke={focusedClassPeak.color}
                        strokeDasharray="4 4"
                        strokeWidth={1.6}
                        ifOverflow="extendDomain"
                        label={{
                          value: `${focusedClassPeak.key} peak`,
                          position: "insideTopRight",
                          fill: focusedClassPeak.color,
                          fontSize: 10,
                          fontWeight: 700,
                        }}
                      />
                    )}
                    {classChartModel.series.map((series) => {
                      const hasFocus = Boolean(focusedClassKey);
                      const focused = focusedClassKey === series.key;
                      return (
                        <Line
                          key={series.key}
                          type="monotone"
                          dataKey={series.key}
                          name={series.key}
                          stroke={series.color}
                          strokeWidth={focused ? 2.8 : 1.4}
                          strokeOpacity={hasFocus ? (focused ? 1 : 0.18) : 0.62}
                          dot={focused ? ({ cx, cy, payload, value }) => {
                            const numeric = Number(value) || 0;
                            if (numeric <= 0 || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
                            const isPeak = payload?.slot === focusedClassPeak?.peakSlot;
                            if (!isPeak) {
                              return <circle cx={cx} cy={cy} r={1.8} fill={series.color} fillOpacity={0.9} />;
                            }
                            return (
                              <g>
                                <circle cx={cx} cy={cy} r={9} fill={series.color} fillOpacity={0.16} />
                                <circle cx={cx} cy={cy} r={5} fill={series.color} stroke={d ? "#f8fafc" : "#0f172a"} strokeWidth={1.8} />
                              </g>
                            );
                          } : false}
                          activeDot={focused ? { r: 5, strokeWidth: 2 } : false}
                          label={focused ? ({ x, y, value }) => {
                            const numeric = Number(value) || 0;
                            if (numeric <= 0) return null;
                            return (
                              <text
                                x={x}
                                y={y - 8}
                                textAnchor="middle"
                                fontSize={10}
                                fontWeight={700}
                                fill={d ? "#cbd5e1" : "#334155"}
                              >
                                {numeric.toLocaleString()}
                              </text>
                            );
                          } : false}
                          isAnimationActive
                          animationDuration={260}
                        />
                      );
                    })}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      </div>

      <McDailyStatisticsPanel d={d} theme={theme} dailyStatistics={dailyStatistics} />
    </div>
  );
}
