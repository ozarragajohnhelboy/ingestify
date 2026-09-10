import { useEffect, useMemo, useState } from "react";
import {
  BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea, ResponsiveContainer,
} from "recharts";
import { ChartTip, instantTooltipProps } from "./McChartPrimitives.jsx";
import { buildMissingFileSpans } from "./utils.js";
import { dailyPeakLegendItems, DAILY_PEAK_NO_DATA_NOTE } from "../../lib/dailyPeakBlocks.js";
import { paginateDailyStatistics } from "../../lib/analyticsDailyStatsPagination.js";
import DailyStatsPaginationControls from "../analytics/DailyStatsPaginationControls.jsx";
import PeakModeToggle from "../analytics/PeakModeToggle.jsx";

export default function McDailyStatisticsPanel({
  d,
  theme,
  dailyStatistics,
  peakMode,
  setPeakMode,
  dateFilter = "all",
}) {
  const { card, secTitle, axisColor, gridColor } = theme;
  const [statHover, setStatHover] = useState(null);
  const [statPinned, setStatPinned] = useState(null);
  const [statsPage, setStatsPage] = useState(0);

  const pagination = useMemo(
    () => paginateDailyStatistics(dailyStatistics, { dateFilter, page: statsPage }),
    [dailyStatistics, dateFilter, statsPage],
  );

  useEffect(() => {
    setStatHover(null);
    setStatPinned(null);
  }, [peakMode]);

  useEffect(() => {
    setStatsPage(0);
    setStatHover(null);
    setStatPinned(null);
  }, [dateFilter, dailyStatistics]);

  useEffect(() => {
    if (statsPage !== pagination.page) setStatsPage(pagination.page);
  }, [pagination.page, statsPage]);

  if (!dailyStatistics.length) return null;

  const { visibleDays, showPagination, page, totalPages, rangeLabel } = pagination;

  return (
    <div className="space-y-4" data-mc-chart-export="Statistics per Day">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className={`${secTitle} mb-0`}>Statistics per Day</p>
        <div className="flex items-center gap-3 flex-wrap">
          <DailyStatsPaginationControls
            d={d}
            showPagination={showPagination}
            page={page}
            totalPages={totalPages}
            rangeLabel={rangeLabel}
            onPageChange={setStatsPage}
          />
          {setPeakMode ? (
            <PeakModeToggle peakMode={peakMode || "tmc"} onChange={setPeakMode} d={d} />
          ) : null}
        </div>
      </div>

      {visibleDays.map((day) => {
        const fmtV = (v) => (v == null ? "—" : v.toLocaleString());
        const fmtP = (v) => (v == null ? "—" : v.toFixed(3));
        const barBase = d ? "rgba(125,211,252,0.55)" : "rgba(59,130,246,0.35)";
        const winColor = {
          amPeriod: d ? "#fbbf24" : "#d97706",
          amPeak: d ? "#f59e0b" : "#b45309",
          noonPeriod: d ? "#34d399" : "#059669",
          noonPeak: d ? "#10b981" : "#047857",
          pmPeriod: d ? "#fb923c" : "#ea580c",
          pmPeak: d ? "#f97316" : "#c2410c",
        };
        const peakAccentColor = {
          amPeriod: winColor.amPeak,
          noonPeriod: winColor.noonPeak,
          pmPeriod: winColor.pmPeak,
          amPeak: d ? "#fde68a" : "#92400e",
          noonPeak: d ? "#a7f3d0" : "#065f46",
          pmPeak: d ? "#fed7aa" : "#7c2d12",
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
          <div key={day.dayKey} className="flex flex-col xl:flex-row gap-4">
            <div className={`${card} p-4 w-full min-w-0 xl:w-[22rem] xl:max-w-[40%] xl:shrink-0`}>
              <div className="flex items-baseline justify-between mb-3">
                <p className={`text-xs font-bold ${d ? "text-slate-200" : "text-slate-700"}`}>{day.label}</p>
                <span className={`text-[10px] font-medium ${d ? "text-slate-400" : "text-slate-500"}`}>
                  {day.dailyTotal.toLocaleString()} veh
                </span>
              </div>
              <div className="min-w-0">
                <table className="w-full table-fixed border-collapse text-[10px]">
                  <colgroup>
                    <col className="w-[8.25rem]" />
                    {day.cols.map((c) => (
                      <col key={c} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr className={d ? "text-slate-400" : "text-slate-500"}>
                      <th className="text-left font-semibold py-1 pr-2" />
                      {day.cols.map((c) => (
                        <th key={c} className="text-right font-semibold py-1 px-0.5">
                          {c === "TOTAL" ? "Total" : c === "OTHER" ? "Other" : c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  {day.blocks.map((blk, index) => {
                    const sectionPad = index === 0 ? "pt-1.5" : "pt-3";
                    const blkActive = range?.key === blk.key;
                    const rows = [
                      ["Volume", (cd) => fmtV(cd?.volume)],
                      ...(String(blk.key).endsWith("Peak") ? [["PHF", (cd) => fmtP(cd?.phf)]] : []),
                    ];
                    const rangeForBlock = () => {
                      const primaryStart = blk.startSlot;
                      const primaryEnd = blk.endSlot;
                      const totalCol = blk.cols?.TOTAL;
                      const peakStart = blk.key.endsWith("Peak") && blk.covered
                        ? (blk.fixedWindow
                          ? primaryStart
                          : (Number.isInteger(totalCol?.peakStart) ? totalCol.peakStart : null))
                        : null;
                      const peakEnd = peakStart != null
                        ? (blk.fixedWindow ? primaryEnd : peakStart + day.windowSlots)
                        : null;
                      return {
                        dayKey: day.dayKey,
                        key: blk.key,
                        primaryStart,
                        primaryEnd,
                        peakStart,
                        peakEnd,
                      };
                    };
                    return (
                      <tbody
                        key={blk.key}
                        onMouseEnter={() => {
                          if (!blk.covered || pinnedRange) return;
                          setStatHover(rangeForBlock());
                        }}
                        onMouseLeave={() => {
                          if (!pinnedRange) setStatHover(null);
                        }}
                        onClick={() => {
                          if (!blk.covered) return;
                          setStatPinned((prev) => {
                            if (prev?.dayKey === day.dayKey && prev?.key === blk.key) return null;
                            return rangeForBlock();
                          });
                          setStatHover(null);
                        }}
                        className={`${blk.covered ? "cursor-pointer" : ""} ${
                          blkActive ? (d ? "bg-slate-700/40" : "bg-slate-100") : ""
                        }`}
                      >
                        <tr>
                          <td className={`${sectionPad} pb-1 pr-2 align-top`}>
                            <div className="flex flex-col gap-0.5 min-w-0">
                              <span className="inline-flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: winColor[blk.key] }}
                                />
                                <span className={`font-bold uppercase tracking-wide leading-tight ${d ? "text-slate-300" : "text-slate-600"}`}>
                                  {blk.label}
                                </span>
                                {pinnedRange?.key === blk.key ? (
                                  <span className={`text-[9px] font-semibold px-1 py-0.5 rounded-full shrink-0 ${
                                    d ? "bg-sky-500/20 text-sky-300" : "bg-sky-100 text-sky-700"
                                  }`}
                                  >
                                    pinned
                                  </span>
                                ) : null}
                              </span>
                              <span className={`pl-[0.875rem] leading-tight ${d ? "text-slate-500" : "text-slate-400"}`}>
                                {blk.covered ? blk.note : DAILY_PEAK_NO_DATA_NOTE}
                              </span>
                            </div>
                          </td>
                          <td
                            colSpan={Math.max(day.cols.length, 1)}
                            className={`${sectionPad} pb-1`}
                          />
                        </tr>
                        {rows.map(([rowLabel, get]) => (
                          <tr key={rowLabel}>
                            <td className={`text-left py-1 pr-2 ${d ? "text-slate-400" : "text-slate-500"}`}>
                              {rowLabel}
                            </td>
                            {day.cols.map((c) => (
                              <td
                                key={c}
                                className={`text-right py-1 px-0.5 font-medium tabular-nums ${d ? "text-slate-200" : "text-slate-700"}`}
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

            <div className={`${card} p-4 w-full flex-1 min-w-0 flex flex-col`}>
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
                  {dailyPeakLegendItems(peakMode || "tmc").map(([k, lbl]) => (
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
              <div
                className="flex-1 min-h-0 select-none"
                style={{ height: 240, userSelect: "none", WebkitUserSelect: "none" }}
                onMouseDown={(e) => e.preventDefault()}
              >
                <ResponsiveContainer width="100%" height={240}>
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
                          ? (d ? "#f8fafc" : "#0f172a")
                          : (peakWin && periodWin && !inRange
                            ? winColor[periodWin]
                            : undefined);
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
