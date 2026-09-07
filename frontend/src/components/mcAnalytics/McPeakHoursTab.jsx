import React, { useMemo, useState } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine,
} from "recharts";
import { ALL_FHWA_CLASSES } from "./constants.js";
import { fmtHour, mcFhwaClassFromRow, timeOfDaySlotIndex, timeOfDaySlotLabel, timeOfDaySlots, utcClockPartsFromInterval } from "./utils.js";
import { PeakClassChartLabel } from "../analytics/PeakClassChartLabel.jsx";
import { PEAK_CLASS_CHART_MARGIN } from "../../lib/peakClassChartLabel.js";
import { instantTooltipProps } from "./McChartPrimitives.jsx";
import { Clock3, Moon, TrendingUp, TrendingDown } from "lucide-react";
import McDailyStatisticsPanel from "./McDailyStatisticsPanel.jsx";

export default function McPeakHoursTab({
  d,
  theme,
  kind,
  rows,
  minIntervalMinutes,
  intervalMinutes,
  detailInsights,
  dailyStatistics,
  peakMode,
  setPeakMode,
  dateFilter = "all",
}) {
  const { card, secTitle, axisColor, gridColor, palette = [] } = theme;
  const [hoverClassKey, setHoverClassKey] = useState(null);
  const [pinnedClassKey, setPinnedClassKey] = useState(null);
  const [activeSlotIndex, setActiveSlotIndex] = useState(null);

  const classChartModel = useMemo(() => {
    if (kind !== "class") return { slotMinutes: 60, rowsBySlot: [], series: [] };
    const slotMinutes = Math.max(Number(intervalMinutes) || 15, Number(minIntervalMinutes) || 1);
    const { slotsPerDay } = timeOfDaySlots(slotMinutes);
    const classKeys = ALL_FHWA_CLASSES;
    const rowsBySlot = Array.from({ length: slotsPerDay }, (_, slot) => {
      const label = timeOfDaySlotLabel(slot, slotMinutes);
      const row = { slot, label };
      classKeys.forEach((key) => { row[key] = 0; });
      return row;
    });

    for (const row of rows || []) {
      if (!row?.interval_start) continue;
      const classNum = mcFhwaClassFromRow(row);
      if (classNum == null) continue;
      const clock = utcClockPartsFromInterval(row.interval_start, { kind: "class" });
      if (!clock) continue;
      const slot = timeOfDaySlotIndex(clock.hour, clock.minute, slotMinutes);
      if (!rowsBySlot[slot]) continue;
      rowsBySlot[slot][`FHWA${classNum}`] += Number(row.count_value) || 0;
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
        peakLabel: totalCount > 0 ? peakLabel : "—",
        peakSlot,
      };
    });

    return { slotMinutes, rowsBySlot, series };
  }, [kind, intervalMinutes, minIntervalMinutes, rows, palette, d]);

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
    () => classChartModel.series.find((series) => series.key === focusedClassKey && series.totalCount > 0) || null,
    [classChartModel.series, focusedClassKey],
  );
  const isFocusedClassPeakPoint = (payload) => (
    Boolean(focusedClassPeak?.peakCount)
    && Number(payload?.slot) === Number(focusedClassPeak.peakSlot)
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

  const mutedLabel = d ? "text-slate-500" : "text-slate-400";
  const strongText = d ? "text-slate-100" : "text-slate-900";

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
        <div className={`${card} flex flex-col p-4 border rounded-xl`} data-mc-chart-export="Class Counts per Time Interval">
            <div className="flex flex-col gap-3">
              <p className={secTitle}>Class Type by Time Interval</p>
              <p className={`text-[10px] ${mutedLabel}`}>
                Default view shows all class counts per {classChartModel.slotMinutes >= 1440 ? "day" : classChartModel.slotMinutes >= 60 ? "hour" : `${classChartModel.slotMinutes}-min interval`}.
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
                {classChartModel.series.map((series) => {
                  const empty = series.totalCount <= 0;
                  const slotValue = empty || activeSlotIndex == null ? null : Number(classChartModel.rowsBySlot[activeSlotIndex]?.[series.key]) || 0;
                  const pinned = !empty && pinnedClassKey === series.key;
                  const active = !empty && focusedClassKey === series.key;
                  return (
                    <button
                      key={series.key}
                      type="button"
                      disabled={empty}
                      onMouseEnter={empty ? undefined : () => setHoverClassKey(series.key)}
                      onMouseLeave={empty ? undefined : () => setHoverClassKey(null)}
                      onClick={empty ? undefined : () => {
                        setPinnedClassKey((prev) => (prev === series.key ? null : series.key));
                        setHoverClassKey(null);
                      }}
                      className={`rounded-md border px-2 py-1.5 text-left transition-all ${
                        empty
                          ? d ? "bg-slate-900/40 border-slate-800/70 opacity-45 cursor-not-allowed" : "bg-slate-50 border-slate-200 opacity-45 cursor-not-allowed"
                          : active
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
              <div
                className="flex-1 min-h-0 select-none"
                style={{ height: 280, userSelect: "none", WebkitUserSelect: "none" }}
                onMouseDown={(e) => e.preventDefault()}
              >
                {classChartModel.series.every((series) => series.totalCount <= 0) ? (
                  <div className={`h-full flex items-center justify-center text-xs ${mutedLabel}`}>
                    No FHWA class counts to plot for the current filters.
                  </div>
                ) : (
                <ResponsiveContainer width="100%" height={280}>
                  <LineChart
                    data={classChartModel.rowsBySlot}
                    margin={PEAK_CLASS_CHART_MARGIN}
                    onMouseMove={(state) => {
                      if (Number.isInteger(state?.activeTooltipIndex)) setActiveSlotIndex(state.activeTooltipIndex);
                    }}
                    onMouseLeave={() => setActiveSlotIndex(null)}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={classChartModel.slotMinutes >= 1440 ? 0 : classChartModel.slotMinutes >= 60 ? 1 : 7} />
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
                        ifOverflow="hidden"
                        label={(props) => (
                          <PeakClassChartLabel
                            {...props}
                            name={focusedClassPeak.key}
                            value={focusedClassPeak.peakCount.toLocaleString()}
                            fill={focusedClassPeak.color}
                          />
                        )}
                      />
                    )}
                    {classChartModel.series.filter((series) => series.totalCount > 0).map((series) => {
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
                            const isPeak = isFocusedClassPeakPoint(payload);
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
                          label={focused ? ({ x, y, value, payload }) => {
                            const numeric = Number(value);
                            if (!Number.isFinite(numeric) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
                            if (isFocusedClassPeakPoint(payload)) return null;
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
                )}
              </div>
            </div>
        </div>
      ) : null}

      <McDailyStatisticsPanel
        d={d}
        theme={theme}
        dailyStatistics={dailyStatistics}
        peakMode={peakMode}
        setPeakMode={setPeakMode}
        dateFilter={dateFilter}
      />
    </div>
  );
}
