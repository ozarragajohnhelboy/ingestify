import { useState } from "react";
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea, ResponsiveContainer,
} from "recharts";
import { ChartTip, instantTooltipProps } from "./McChartPrimitives.jsx";
import { buildMissingFileSpans } from "./utils.js";

export default function McDailyStatisticsPanel({ d, theme, dailyStatistics }) {
  const { card, secTitle, axisColor, gridColor } = theme;
  const [statHover, setStatHover] = useState(null);
  const [statPinned, setStatPinned] = useState(null);
  const [statDayKey, setStatDayKey] = useState(null);

  if (!dailyStatistics.length) return null;

  const activeDayKey = dailyStatistics.some((dd) => dd.dayKey === statDayKey)
    ? statDayKey
    : dailyStatistics[0].dayKey;

  return (
    <div className="space-y-4" data-mc-chart-export="Statistics per Day">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className={`${secTitle} mb-0`}>Statistics per Day</p>
        <div className="flex items-center gap-1.5 flex-wrap">
          {dailyStatistics.map((dd) => {
            const active = dd.dayKey === activeDayKey;
            return (
              <button
                key={dd.dayKey}
                type="button"
                onClick={() => setStatDayKey(dd.dayKey)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors duration-150 ${
                  active
                    ? (d ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40" : "bg-sky-100 text-sky-700 ring-1 ring-sky-300")
                    : (d ? "bg-slate-700/40 text-slate-400 hover:bg-slate-700/70 hover:text-slate-200" : "bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-700")
                }`}
              >
                {dd.shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      {dailyStatistics.filter((day) => day.dayKey === activeDayKey).map((day) => {
        const fmtV = (v) => (v == null ? "—" : v.toLocaleString());
        const fmtP = (v) => (v == null ? "—" : v.toFixed(3));
        const barBase = d ? "rgba(125,211,252,0.55)" : "rgba(59,130,246,0.35)";
        const winColor = {
          amPeriod: d ? "#fbbf24" : "#d97706",
          pmPeriod: d ? "#fb923c" : "#ea580c",
          amPeak: d ? "#f472b6" : "#be185d",
          pmPeak: d ? "#c084fc" : "#9333ea",
        };
        const pinnedRange = statPinned?.dayKey === day.dayKey ? statPinned : null;
        const hoverRange = statHover?.dayKey === day.dayKey ? statHover : null;
        const range = pinnedRange || hoverRange || null;
        const dayMissingSpans = buildMissingFileSpans(day.intervals);
        const isIndexInRange = (idx, start, end) =>
          Number.isInteger(idx)
          && Number.isFinite(start)
          && Number.isFinite(end)
          && idx >= start
          && idx < end;
        const chartIntervals = day.intervals.map((it, i) => {
          const slotIndex = Number.isInteger(it.slot) ? it.slot : i;
          const inPrimaryRange = range && isIndexInRange(slotIndex, range.primaryStart, range.primaryEnd);
          const inSelectedPeakRange = range && isIndexInRange(slotIndex, range.peakStart, range.peakEnd);
          return {
            ...it,
            slotIndex,
            inPrimaryRange,
            inSelectedPeakRange,
            highlighted: Boolean(inPrimaryRange),
          };
        });

        return (
          <div key={day.dayKey} className="flex flex-col lg:flex-row gap-4">
            <div className={`${card} p-4 w-full lg:w-1/4`}>
              <div className="flex items-baseline justify-between mb-3">
                <p className={`text-xs font-bold ${d ? "text-slate-200" : "text-slate-700"}`}>{day.label}</p>
                <span className={`text-[10px] font-medium ${d ? "text-slate-400" : "text-slate-500"}`}>
                  {day.dailyTotal.toLocaleString()} veh
                </span>
              </div>
              <div className={`overflow-x-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}>
                <table className="w-full text-[10px] border-collapse">
                  <thead>
                    <tr className={d ? "text-slate-400" : "text-slate-500"}>
                      <th className="text-left font-semibold py-0.5 pr-1" />
                      {day.cols.map((c) => (
                        <th key={c} className="text-right font-semibold py-0.5 px-1 whitespace-nowrap">
                          {c === "TOTAL" ? "Total" : c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  {day.blocks.map((blk) => {
                    const accent = winColor[blk.key];
                    const primaryStart = blk.startSlot;
                    const primaryEnd = blk.endSlot;
                    const totalCol = blk.cols?.TOTAL;
                    const peakStart = Number.isInteger(totalCol?.peakStart) ? totalCol.peakStart : null;
                    const peakEnd = peakStart != null ? peakStart + day.windowSlots : null;
                    const blkActive = range && range.key === blk.key;
                    return (
                      <tbody
                        key={blk.key}
                        onMouseEnter={() =>
                          blk.covered && !pinnedRange &&
                          setStatHover({
                            dayKey: day.dayKey,
                            key: blk.key,
                            primaryStart,
                            primaryEnd,
                            peakStart,
                            peakEnd,
                          })
                        }
                        onMouseLeave={() => {
                          if (!pinnedRange) setStatHover(null);
                        }}
                        onClick={() => {
                          if (!blk.covered) return;
                          setStatPinned((prev) => {
                            if (prev?.dayKey === day.dayKey && prev?.key === blk.key) return null;
                            return {
                              dayKey: day.dayKey,
                              key: blk.key,
                              primaryStart,
                              primaryEnd,
                              peakStart,
                              peakEnd,
                            };
                          });
                          setStatHover(null);
                        }}
                        className={`${
                          blk.covered ? "cursor-pointer" : ""
                        } ${blkActive ? (d ? "bg-slate-700/40" : "bg-slate-100") : ""}`}
                      >
                        <tr>
                          <td colSpan={day.cols.length + 1} className="pt-2.5 pb-1">
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                              <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: accent }} />
                              <span className={`font-bold uppercase tracking-wide ${d ? "text-slate-300" : "text-slate-600"}`}>
                                {blk.label}
                              </span>
                              <span className={d ? "text-slate-500" : "text-slate-400"}>· {blk.note}</span>
                              {pinnedRange?.key === blk.key && (
                                <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${d ? "bg-sky-500/20 text-sky-300" : "bg-sky-100 text-sky-700"}`}>
                                  pinned
                                </span>
                              )}
                            </span>
                          </td>
                        </tr>
                        {[
                          ["Volume", (cd) => fmtV(cd?.volume)],
                          ["Peak Hour", (cd) => cd?.peakHour ?? "—"],
                          ["Peak Vol", (cd) => fmtV(cd?.peakVolume)],
                          ["PHF", (cd) => fmtP(cd?.phf)],
                        ].map(([rowLabel, get]) => (
                          <tr key={rowLabel}>
                            <td className={`text-left py-0.5 pr-2 whitespace-nowrap ${d ? "text-slate-400" : "text-slate-500"}`}>
                              {rowLabel}
                            </td>
                            {day.cols.map((c) => (
                              <td
                                key={c}
                                className={`text-right py-0.5 px-1 tabular-nums font-medium ${d ? "text-slate-200" : "text-slate-700"}`}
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

            <div className={`${card} p-4 w-full lg:w-3/4 flex flex-col`}>
              <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
                <p className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>
                  {day.slotMinutes >= 60 ? "Volume by Hour & Peak Hours" : "Volume by 15-min & Peak Hours"}
                </p>
                <div className="flex items-center justify-end gap-x-3 gap-y-1 text-[10px] flex-wrap">
                  {dayMissingSpans.length > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0 border"
                        style={{
                          background: d ? "rgba(244,63,94,0.20)" : "rgba(225,29,72,0.14)",
                          borderColor: d ? "rgba(244,63,94,0.65)" : "rgba(225,29,72,0.55)",
                        }}
                      />
                      <span className={d ? "text-rose-300" : "text-rose-600"}>
                        {dayMissingSpans.length} missing file gap{dayMissingSpans.length === 1 ? "" : "s"}
                      </span>
                    </span>
                  )}
                  {[
                    ["amPeriod", "AM period"],
                    ["amPeak", "AM peak"],
                    ["pmPeriod", "PM period"],
                    ["pmPeak", "PM peak"],
                  ].map(([k, lbl]) => (
                    <span key={k} className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: winColor[k] }} />
                      <span className={d ? "text-slate-300" : "text-slate-600"}>
                        {lbl} {day.peaks[k] ? `${day.peaks[k].hour} · ${day.peaks[k].vol.toLocaleString()}` : "—"}
                      </span>
                    </span>
                  ))}
                  {day.intervals.some((it) => it.wins.length > 1) && (
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: winColor.amPeak, outline: `2px solid ${winColor.amPeriod}`, outlineOffset: -1 }}
                      />
                      <span className={d ? "text-slate-400" : "text-slate-500"}>= both (peak in period)</span>
                    </span>
                  )}
                </div>
              </div>
              <div className="flex-1 min-h-0" style={{ minHeight: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartIntervals} margin={{ top: 18, right: 4, bottom: 0, left: -10 }} barCategoryGap={1}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    {dayMissingSpans.map((span, i) => (
                      <ReferenceArea
                        key={`stat-missing-${i}`}
                        x1={span.x1}
                        x2={span.x2}
                        ifOverflow="extendDomain"
                        fill={d ? "rgba(244,63,94,0.20)" : "rgba(225,29,72,0.14)"}
                        stroke={d ? "rgba(244,63,94,0.65)" : "rgba(225,29,72,0.55)"}
                        strokeDasharray="4 3"
                      />
                    ))}
                    <XAxis
                      dataKey="label"
                      tick={{ fill: axisColor, fontSize: 9 }}
                      tickLine={false}
                      axisLine={false}
                      interval={day.slotMinutes >= 60 ? 2 : 7}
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
                        const peakWin = it.wins.find((w) => w === "amPeak" || w === "pmPeak");
                        const periodWin = it.wins.find((w) => w === "amPeriod" || w === "pmPeriod");
                        const inRange = Boolean(range && it.inPrimaryRange);
                        const selectedPeakRangeColor = {
                          amPeriod: winColor.amPeak,
                          pmPeriod: winColor.pmPeak,
                          amPeak: winColor.amPeriod,
                          pmPeak: winColor.pmPeriod,
                        };
                        const inSelectedPeakRange = Boolean(range && it.inSelectedPeakRange);
                        const fill = inRange
                          ? (inSelectedPeakRange
                              ? (selectedPeakRangeColor[range.key] || winColor[range.key])
                              : winColor[range.key])
                          : it.wins.length
                            ? winColor[peakWin ?? periodWin]
                            : barBase;
                        const stroke = inSelectedPeakRange
                          ? (d ? "#f8fafc" : "#0f172a")
                          : (peakWin && periodWin && !inRange ? winColor[periodWin] : undefined);
                        const fillOpacity = !range
                          ? 1
                          : it.inPrimaryRange
                            ? (inSelectedPeakRange ? 1 : 0.82)
                            : 0.15;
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
        );
      })}
    </div>
  );
}
