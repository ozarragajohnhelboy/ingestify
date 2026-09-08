import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { buildBtVolumeAnomalyChart, clipGapSpansToLabels } from "../lib/btVolumeAnomalies.js";
import {
  BT_VIS_ANOMALY,
  BT_LINE_CHART_LAYOUT,
  directionLineColor,
  lineChartTheme,
  missingBandFill,
  missingBandStroke,
  missingCellText,
  negativeValueText,
} from "../lib/btVisualColors.js";
import { formatSignedPctChange } from "../lib/formatSignedPct.js";
import {
  BtLineChartBrush,
  BtLineChartXAxis,
  BtLineChartYAxis,
} from "./BtLineChartShared.jsx";

/** Card colors for Issues Review only (line overlays stay on BT_VIS_ANOMALY). */
const SPIKE = { solid: "#fb923c", gradStart: "#fdba74", gradEnd: "#fb923c" };
const DROP = { solid: "#ea580c", gradStart: "#f97316", gradEnd: "#ea580c" };
const FLATLINE_DOT = "#ef4444";

function intervalChartLabel(label) {
  const text = String(label || "").trim();
  if (text.includes(" ")) return text.split(" ").slice(1).join(" ");
  return text || "—";
}

function BtVolumeLineChartLegend({ d, theme, hasMissing, hasRiseDrop, hasFlatline }) {
  const items = [
    { label: "Default line", color: d ? "#0ea5e9" : "#2563eb", show: true },
    { label: "Missing / null", color: d ? "#64748b" : "#94a3b8", show: hasMissing, dashed: true },
    { label: "Rise / drop", color: BT_VIS_ANOMALY, show: hasRiseDrop },
    { label: "Flatline", color: FLATLINE_DOT, show: hasFlatline },
  ].filter((item) => item.show);

  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-1 mb-2 text-[10px] ${theme.textSub}`}>
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span
            className="inline-block w-5 h-0.5 rounded-full"
            style={{
              backgroundColor: item.dashed ? "transparent" : item.color,
              borderTop: item.dashed ? `2px dashed ${item.color}` : undefined,
              height: item.dashed ? 0 : undefined,
            }}
          />
          <span>{item.label}</span>
        </span>
      ))}
    </div>
  );
}

function MultiDirectionLegend({ series, theme }) {
  return (
    <div className={`flex flex-wrap gap-x-3 gap-y-1 mb-2 text-[10px] ${theme.textSub}`}>
      {series.map((item, index) => (
        <span key={item.key} className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-0.5 w-5 rounded-full"
            style={{ backgroundColor: directionLineColor(item.key, index) }}
          />
          <span className="font-semibold">{item.label}</span>
        </span>
      ))}
    </div>
  );
}

/** Cursor-following tooltip; body scrolls via chart wheel (pointer-events none). */
function MultiDirectionTooltipContent({
  active,
  payload,
  series,
  d,
  bodyRef,
  scrollTopRef,
  activeIndexRef,
}) {
  const data = active && payload?.[0]?.payload ? payload[0].payload : null;
  const index = data?.index;

  useLayoutEffect(() => {
    if (index == null) return;
    if (activeIndexRef.current !== index) {
      activeIndexRef.current = index;
      scrollTopRef.current = 0;
    }
    const el = bodyRef.current;
    if (el) el.scrollTop = scrollTopRef.current;
  }, [index, active, bodyRef, scrollTopRef, activeIndexRef]);

  if (!data) return null;

  return (
    <div
      className={`w-[220px] rounded-lg border px-3 py-2 text-xs shadow-lg pointer-events-none ${
        d ? "bg-slate-900/95 border-slate-600/60 text-slate-100" : "bg-white/95 border-slate-200 text-slate-800"
      }`}
    >
      <p className={`mb-1.5 pb-1 font-semibold border-b ${d ? "border-slate-700 text-slate-300" : "border-slate-200 text-slate-600"}`}>
        {data.fullLabel || data.label}
      </p>
      <div
        ref={bodyRef}
        className="max-h-[180px] overflow-y-auto overscroll-contain grid grid-cols-2 gap-x-3 gap-y-1 [scrollbar-width:thin]"
      >
        {series.map((item, i) => {
          const value = data[item.key];
          const color = directionLineColor(item.key, i);
          return (
            <p key={item.key} className="flex min-w-0 items-center justify-between gap-1">
              <span className="inline-flex min-w-0 items-center gap-1">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <span className="truncate">{item.label}</span>
              </span>
              <strong style={{ color }} className="tabular-nums shrink-0">
                {value == null ? "—" : Number(value).toLocaleString()}
              </strong>
            </p>
          );
        })}
      </div>
    </div>
  );
}

/** Color-coded multi-direction line graph for “All directions”. */
export function BtVolumeMultiLineChart({
  intervals,
  seriesByMovement,
  theme,
  d,
  rangeStart,
  rangeEnd,
  onRangeChange,
}) {
  const colors = lineChartTheme(d);
  const series = Array.isArray(seriesByMovement) ? seriesByMovement : [];
  const tipBodyRef = useRef(null);
  const tipScrollTopRef = useRef(0);
  const tipActiveIndexRef = useRef(null);
  const chartWrapRef = useRef(null);

  const chartData = useMemo(
    () =>
      (intervals || []).map((label, index) => {
        const row = {
          index,
          label: intervalChartLabel(label),
          fullLabel: String(label || ""),
        };
        for (const item of series) {
          const raw = item.values?.[index];
          const num = raw == null || raw === "" ? null : Number(raw);
          row[item.key] = Number.isFinite(num) ? num : null;
        }
        return row;
      }),
    [intervals, series],
  );

  const dataLen = chartData.length;
  const brushStart = rangeStart ?? 0;
  const brushEnd = rangeEnd ?? Math.max(dataLen - 1, 0);
  const visibleCount = Math.max(brushEnd - brushStart + 1, 1);

  const handleBrushChange = (brushData) => {
    if (!onRangeChange || !brushData) return;
    const { startIndex, endIndex } = brushData;
    if (typeof startIndex !== "number" || typeof endIndex !== "number") return;
    onRangeChange(startIndex, endIndex);
  };

  /** Scroll tooltip list with the wheel while the cursor stays on the chart/line. */
  useEffect(() => {
    const wrap = chartWrapRef.current;
    if (!wrap) return undefined;

    const onWheel = (e) => {
      const el = tipBodyRef.current;
      if (!el || el.scrollHeight <= el.clientHeight) return;
      e.preventDefault();
      e.stopPropagation();
      const next = Math.max(
        0,
        Math.min(el.scrollHeight - el.clientHeight, tipScrollTopRef.current + e.deltaY),
      );
      tipScrollTopRef.current = next;
      el.scrollTop = next;
    };

    wrap.addEventListener("wheel", onWheel, { passive: false });
    return () => wrap.removeEventListener("wheel", onWheel);
  }, []);

  if (!chartData.length || !series.length) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        No interval data available.
      </p>
    );
  }

  return (
    <div className="w-full">
      <MultiDirectionLegend series={series} theme={theme} />

      <div ref={chartWrapRef} className="relative w-full">
        <ResponsiveContainer width="100%" height={BT_LINE_CHART_LAYOUT.height}>
          <ComposedChart data={chartData} margin={BT_LINE_CHART_LAYOUT.margin}>
            <CartesianGrid strokeDasharray="3 3" stroke={colors.gridColor} />
            <BtLineChartXAxis axisColor={colors.axisColor} pointCount={visibleCount} />
            <BtLineChartYAxis axisColor={colors.axisColor} />
            <Tooltip
              isAnimationActive={false}
              allowEscapeViewBox={{ x: true, y: true }}
              wrapperStyle={{ pointerEvents: "none", outline: "none" }}
              cursor={{ stroke: d ? "#94a3b8" : "#64748b", strokeDasharray: "4 4" }}
              content={(props) => (
                <MultiDirectionTooltipContent
                  active={props.active}
                  payload={props.payload}
                  series={series}
                  d={d}
                  bodyRef={tipBodyRef}
                  scrollTopRef={tipScrollTopRef}
                  activeIndexRef={tipActiveIndexRef}
                />
              )}
            />
            {series.map((item, index) => {
              const color = directionLineColor(item.key, index);
              return (
                <Line
                  key={item.key}
                  type="linear"
                  dataKey={item.key}
                  name={item.label}
                  stroke={color}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 3, fill: color }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              );
            })}
            <BtLineChartBrush
              accentStroke={colors.accentStroke}
              d={d}
              data={chartData}
              startIndex={brushStart}
              endIndex={brushEnd}
              onChange={onRangeChange ? handleBrushChange : undefined}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function BtVolumeLineChart({
  intervals,
  values,
  movement,
  theme,
  d,
  rangeStart,
  rangeEnd,
  onRangeChange,
}) {
  const colors = lineChartTheme(d);
  const volumeChart = useMemo(
    () => buildBtVolumeAnomalyChart(intervals, values),
    [intervals, values],
  );

  const dataLen = volumeChart.data.length;
  const brushStart = rangeStart ?? 0;
  const brushEnd = rangeEnd ?? Math.max(dataLen - 1, 0);
  const visibleCount = Math.max(brushEnd - brushStart + 1, 1);
  const visibleAnomalies = useMemo(
    () =>
      volumeChart.anomalies.filter(
        (anomaly) => anomaly.index >= brushStart && anomaly.index <= brushEnd,
      ),
    [volumeChart.anomalies, brushStart, brushEnd],
  );
  const flatlineCount = useMemo(
    () => visibleAnomalies.filter((anomaly) => anomaly.type === "flatline").length,
    [visibleAnomalies],
  );
  const riseDropCount = visibleAnomalies.length - flatlineCount;
  const nullCount = useMemo(
    () =>
      volumeChart.data
        .slice(brushStart, brushEnd + 1)
        .filter((row) => row.count == null).length,
    [volumeChart.data, brushStart, brushEnd],
  );

  const visibleGapSpans = useMemo(
    () =>
      clipGapSpansToLabels(
        volumeChart.gapSpans,
        volumeChart.data.slice(brushStart, brushEnd + 1).map((row) => row.label),
      ),
    [volumeChart.gapSpans, volumeChart.data, brushStart, brushEnd],
  );

  const handleBrushChange = (brushData) => {
    if (!onRangeChange || !brushData) return;
    const { startIndex, endIndex } = brushData;
    if (typeof startIndex !== "number" || typeof endIndex !== "number") return;
    onRangeChange(startIndex, endIndex);
  };

  if (!volumeChart.data.length) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        No interval data available.
      </p>
    );
  }

  const missingText = missingCellText(d);

  return (
    <div className="w-full">
      <BtVolumeLineChartLegend
        d={d}
        theme={theme}
        hasMissing={nullCount > 0}
        hasRiseDrop={riseDropCount > 0}
        hasFlatline={flatlineCount > 0}
      />

      <div className="flex items-center justify-end gap-2 mb-2 flex-wrap">
        {nullCount > 0 ? (
          <span
            className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
              d
                ? "bg-slate-700/40 border-slate-500/50 text-slate-300"
                : "bg-slate-100 border-slate-300 text-slate-600"
            }`}
          >
            {nullCount} missing interval{nullCount !== 1 ? "s" : ""}
          </span>
        ) : null}
        {visibleAnomalies.length > 0 ? (
          <span
            className="text-[10px] px-2 py-0.5 rounded-full border font-semibold"
            style={{
              color: BT_VIS_ANOMALY,
              borderColor: `${BT_VIS_ANOMALY}66`,
              backgroundColor: `${BT_VIS_ANOMALY}18`,
            }}
          >
            {visibleAnomalies.length} sudden change{visibleAnomalies.length !== 1 ? "s" : ""}
          </span>
        ) : null}
      </div>

      <ResponsiveContainer width="100%" height={BT_LINE_CHART_LAYOUT.height}>
        <ComposedChart data={volumeChart.data} margin={BT_LINE_CHART_LAYOUT.margin}>
          <defs>
            <linearGradient id="btVolumeAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={colors.accentColor} stopOpacity={0.3} />
              <stop offset="95%" stopColor={colors.accentColor} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke={colors.gridColor} />
          {visibleGapSpans.map((span, i) => (
            <ReferenceArea
              key={`gap-${i}`}
              x1={span.x1}
              x2={span.x2}
              ifOverflow="hidden"
              fill={missingBandFill(d)}
              stroke={missingBandStroke(d)}
              strokeDasharray="4 3"
            />
          ))}
          <BtLineChartXAxis axisColor={colors.axisColor} pointCount={visibleCount} />
          <BtLineChartYAxis axisColor={colors.axisColor} />
          <Tooltip
            isAnimationActive={false}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const data = payload[0]?.payload;
              if (!data) return null;
              const anomaly = visibleAnomalies.find((item) => item.index === data.index);
              return (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${
                    d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"
                  }`}
                >
                  <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>
                    {data.label}
                  </p>
                  {data.count == null ? (
                    <p style={{ color: missingText }}>
                      <strong>Missing</strong> <span style={{ opacity: 0.75 }}>(blank in CSV)</span>
                    </p>
                  ) : data.count < 0 ? (
                    <p style={{ color: negativeValueText(d) }}>
                      <strong>{Number(data.count).toLocaleString()}</strong> {movement || "count"}
                    </p>
                  ) : (
                    <p style={{ color: colors.accentColor }}>
                      <strong>{Number(data.count).toLocaleString()}</strong> {movement || "count"}
                    </p>
                  )}
                  {anomaly && anomaly.type !== "flatline" ? (
                    <p className="mt-1 text-[10px] font-semibold" style={{ color: BT_VIS_ANOMALY }}>
                      {anomaly.type === "spike" ? "Spike" : "Drop"}: {anomaly.baseline} → {anomaly.nextLevel} ({formatSignedPctChange(anomaly.change, anomaly.pctChange)})
                    </p>
                  ) : null}
                  {anomaly && anomaly.type === "flatline" ? (
                    <p className="mt-1 text-[10px] font-semibold" style={{ color: FLATLINE_DOT }}>
                      Flatline: flat at 0 for {anomaly.length} interval{anomaly.length === 1 ? "" : "s"}
                    </p>
                  ) : null}
                </div>
              );
            }}
          />
          <Area
            type="linear"
            dataKey="count"
            name={movement || "count"}
            stroke={colors.accentStroke}
            strokeWidth={2}
            fill="url(#btVolumeAreaGrad)"
            dot={false}
            activeDot={{ r: 4, fill: colors.accentStroke }}
            connectNulls={false}
          />
          {(volumeChart.flatSegments || []).map((segment) => (
            <Line
              key={segment.key}
              type="linear"
              dataKey={segment.key}
              stroke={FLATLINE_DOT}
              strokeWidth={4}
              fill="none"
              dot={false}
              activeDot={false}
              connectNulls
              isAnimationActive={false}
              legendType="none"
            />
          ))}
          {volumeChart.changeSegments.map((segment) => (
            <Line
              key={segment.key}
              type="linear"
              dataKey={segment.key}
              stroke={BT_VIS_ANOMALY}
              strokeWidth={4}
              fill="none"
              dot={false}
              activeDot={false}
              connectNulls={false}
              isAnimationActive={false}
              legendType="none"
            />
          ))}
          <BtLineChartBrush
            accentStroke={colors.accentStroke}
            d={d}
            data={volumeChart.data}
            startIndex={brushStart}
            endIndex={brushEnd}
            onChange={onRangeChange ? handleBrushChange : undefined}
          />
        </ComposedChart>
      </ResponsiveContainer>

      <div className={`mt-3 pt-3 border-t ${d ? "border-slate-700/50" : "border-slate-200"}`}>
        <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-slate-500" : "text-slate-400"}`}>
          Issues Review ({visibleAnomalies.length})
          {flatlineCount > 0 ? (
            <span className={d ? "text-red-300 normal-case tracking-normal font-semibold" : "text-red-600 normal-case tracking-normal font-semibold"}>
              {" "}· {flatlineCount} flatline{flatlineCount === 1 ? "" : "s"}
            </span>
          ) : null}
        </p>
        {visibleAnomalies.length > 0 ? (
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
            {visibleAnomalies.map((anomaly, idx) => {
              const isFlatline = anomaly.type === "flatline";
              const isSpike = anomaly.type === "spike";
              const typeColor = isFlatline ? FLATLINE_DOT : isSpike ? SPIKE.solid : DROP.solid;
              return (
                <div
                  key={`${anomaly.type}-${anomaly.index}-${idx}`}
                  className={`flex flex-col gap-1 rounded-lg border px-3 py-2 text-xs w-full transition-colors ${
                    d
                      ? "bg-slate-700/30 border-slate-600/50 hover:bg-slate-700/50"
                      : "bg-slate-50 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: typeColor }}
                    />
                    <span className={`font-semibold truncate ${d ? "text-slate-200" : "text-slate-800"}`}>
                      {anomaly.label}
                    </span>
                    <span
                      className={`ml-auto text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${
                        d ? "text-slate-100" : "text-slate-900"
                      }`}
                      style={{
                        backgroundImage: isFlatline
                          ? undefined
                          : isSpike
                            ? `linear-gradient(135deg, ${SPIKE.gradStart} 0%, ${SPIKE.gradEnd} 100%)`
                            : `linear-gradient(135deg, ${DROP.gradStart} 0%, ${DROP.gradEnd} 100%)`,
                        backgroundColor: isFlatline
                          ? (d ? "rgba(239,68,68,0.2)" : "#fee2e2")
                          : undefined,
                        color: isFlatline ? (d ? "#fca5a5" : "#dc2626") : undefined,
                      }}
                    >
                      {anomaly.type}
                    </span>
                  </div>
                  {isFlatline ? (
                    <div className={`text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>
                      flat at 0 · {anomaly.length} interval{anomaly.length === 1 ? "" : "s"}
                    </div>
                  ) : (
                    <>
                      <div className={`text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>
                        {(anomaly.baseline ?? 0).toLocaleString()} → {(anomaly.nextLevel ?? anomaly.value ?? 0).toLocaleString()}
                      </div>
                      <div
                        className="font-bold tabular-nums"
                        style={{ color: isSpike ? SPIKE.solid : DROP.solid }}
                      >
                        {formatSignedPctChange(anomaly.change, anomaly.pctChange)}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className={`text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
            No spikes, drops, or flatlines detected in the selected range.
          </p>
        )}
      </div>
    </div>
  );
}
