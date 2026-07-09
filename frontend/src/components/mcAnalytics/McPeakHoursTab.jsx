import React, { useMemo, useState } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine,
} from "recharts";
import { fmtHour, fmtIntervalLabel, utcClockPartsFromInterval } from "./utils.js";
import { instantTooltipProps } from "./McChartPrimitives.jsx";
import { Clock3, Moon, TrendingUp, TrendingDown } from "lucide-react";
import McDailyStatisticsPanel from "./McDailyStatisticsPanel.jsx";

export default function McPeakHoursTab({
  d,
  theme,
  kind,
  rows,
  minIntervalMinutes,
  peakHoursData,
  detailInsights,
  dailyStatistics,
}) {
  const { card, secTitle, axisColor, gridColor, palette = [] } = theme;
  const [hoverClassKey, setHoverClassKey] = useState(null);
  const [pinnedClassKey, setPinnedClassKey] = useState(null);
  const [activeSlotIndex, setActiveSlotIndex] = useState(null);

  const top10 = peakHoursData.slice(0, 10);
  const top10Total = top10.reduce((s, r) => s + (Number(r.count) || 0), 0);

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
      const clock = utcClockPartsFromInterval(row.interval_start, { kind: "class" });
      if (!clock) continue;
      const slotRaw = Math.floor(((clock.hour * 60) + clock.minute) / slotMinutes);
      const slot = slotRaw >= slotsPerDay ? slotsPerDay - 1 : slotRaw;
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
  const rowBorder = d ? "border-slate-700/40" : "border-slate-100";
  const thClass = `pb-2 text-[10px] font-bold uppercase tracking-wider ${mutedLabel}`;

  const statCards = [
    { icon: Clock3, iconClass: d ? "text-indigo-400" : "text-indigo-500", iconBg: d ? "bg-indigo-500/10" : "bg-indigo-50", label: "Busiest 3h Window", value: detailInsights.busiest3h ? `${fmtHour(detailInsights.busiest3h.start)}–${fmtHour(detailInsights.busiest3h.end)}` : "—", sub: detailInsights.busiest3h ? `${detailInsights.busiest3h.count.toLocaleString()} vehicles` : "No data" },
    { icon: Moon, iconClass: d ? "text-sky-400" : "text-sky-500", iconBg: d ? "bg-sky-500/10" : "bg-sky-50", label: "Quietest 3h Window", value: detailInsights.quietest3h ? `${fmtHour(detailInsights.quietest3h.start)}–${fmtHour(detailInsights.quietest3h.end)}` : "—", sub: detailInsights.quietest3h ? `${detailInsights.quietest3h.count.toLocaleString()} vehicles` : "No data" },
    { icon: TrendingUp, iconClass: d ? "text-emerald-400" : "text-emerald-600", iconBg: d ? "bg-emerald-500/10" : "bg-emerald-50", label: "Largest Hourly Rise", value: detailInsights.largestRise ? `${detailInsights.largestRise.from} → ${detailInsights.largestRise.to}` : "—", sub: detailInsights.largestRise ? `+${detailInsights.largestRise.delta.toLocaleString()} vehicles` : "No data" },
    { icon: TrendingDown, iconClass: d ? "text-rose-400" : "text-rose-600", iconBg: d ? "bg-rose-500/10" : "bg-rose-50", label: "Largest Hourly Drop", value: detailInsights.largestDrop ? `${detailInsights.largestDrop.from} → ${detailInsights.largestDrop.to}` : "—", sub: detailInsights.largestDrop ? `−${detailInsights.largestDrop.delta.toLocaleString()} vehicles` : "No data" },
  ];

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

      {kind === "class" ? (
        <div className="flex flex-col lg:flex-row items-stretch gap-3">
          <div
            className={`${card} flex flex-col p-4 border rounded-xl w-full lg:w-[20%] shrink-0`}
            data-mc-chart-export="Top 10 Peak Hours"
          >
            <p className={`${secTitle} mb-3 flex items-center gap-1.5`}>Top 10 Peak Hours</p>
            <div className="overflow-x-auto flex-1">
              <table className="w-full border-collapse text-xs">
                <thead><tr><th className={`${thClass} w-8 text-center`}>#</th><th className={`${thClass} text-left`}>Hour</th><th className={`${thClass} text-right`}>Vehicles</th><th className={`${thClass} text-right`}>Share</th></tr></thead>
                <tbody>
                  {top10.map((item, idx) => {
                    const count = Number(item.count) || 0;
                    const share = top10Total > 0 ? Math.round((count / top10Total) * 100) : 0;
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

          <div className={`${card} flex flex-col p-4 border rounded-xl w-full lg:w-[80%]`} data-mc-chart-export="Class Counts per Time Interval">
            <div className="flex flex-col gap-3">
              <p className={secTitle}>Class Type by Time Interval</p>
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
                    <Tooltip {...instantTooltipProps} content={classTooltip} />
                    {focusedClassPeak && focusedClassPeak.peakCount > 0 && (
                      <ReferenceLine
                        x={focusedClassPeak.peakLabel}
                        stroke={focusedClassPeak.color}
                        strokeDasharray="4 4"
                        strokeWidth={1.6}
                        ifOverflow="extendDomain"
                        label={{
                          value: focusedClassPeak.peakCount.toLocaleString(),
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
                      const focusedLabelFill = d ? "#e2e8f0" : "#334155";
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
                                <text
                                  x={cx}
                                  y={cy - 14}
                                  textAnchor="middle"
                                  fontSize={10}
                                  fontWeight={700}
                                  fill={d ? "#cbd5e1" : "#334155"}
                                >
                                  {numeric.toLocaleString()}
                                </text>
                              </g>
                            );
                          } : false}
                          label={focused ? ({ x, y, value, payload }) => {
                            const numeric = Number(value);
                            if (!Number.isFinite(numeric) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
                            if (payload?.slot === focusedClassPeak?.peakSlot) return null;
                            return (
                              <text
                                x={(x || 0) + 4}
                                y={(y || 0) - 6}
                                textAnchor="middle"
                                fontSize={9}
                                fontWeight={700}
                                fill={focusedLabelFill}
                              >
                                {numeric.toLocaleString()}
                              </text>
                            );
                          } : false}
                          activeDot={focused ? { r: 5, strokeWidth: 2 } : false}
                          isAnimationActive
                          animationDuration={260}
                        />
                      );
                    })}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <McDailyStatisticsPanel d={d} theme={theme} dailyStatistics={dailyStatistics} />
    </div>
  );
}
