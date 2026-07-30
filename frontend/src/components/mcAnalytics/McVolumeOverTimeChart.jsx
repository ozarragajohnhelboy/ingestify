import { useEffect, useRef, useState } from "react";
import {
  AreaChart, Area,
  LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea, ReferenceLine,
  ResponsiveContainer, LabelList,
} from "recharts";
import {
  buildGapLeadBridgeValues,
  buildGapSpans,
  buildTrailingGapMarkers,
  getLastTrailingGapLabel,
  chartYAxisDomain,
} from "./utils.js";
import { SUDDEN_SHIFT_COLORS } from "./constants.js";
import { formatSignedPctChange } from "../../lib/formatSignedPct.js";
import {
  GapBadge,
  GapLegendBar,
  GapStripePatternDef,
  gapBandProps,
  ChartTypeDropdown,
  McScrollableChart,
  xAxisInterval,
  chartMarginWithLabels,
  instantTooltipProps,
} from "./McChartPrimitives.jsx";

const MAX_INTERVALS_PER_VIEW = 12;
const MAIN_LINE_ANIMATION_MS = 700;
const OVERLAY_ANIMATION_DELAY_MS = 220;
const OVERLAY_FADE_MS = 580;
// Labels fade in after the line finishes drawing
const LABEL_APPEAR_DELAY_MS = MAIN_LINE_ANIMATION_MS + 80;
const LABEL_FADE_MS = 420;
const GAP_TOOLTIP_OFFSET_Y = 10;
const { rise: RISE, drop: DROP } = SUDDEN_SHIFT_COLORS;

function MissingGapTooltip({ label, d }) {
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg pointer-events-none whitespace-nowrap ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{label}</p>
      <p style={{ color: d ? "#94a3b8" : "#64748b" }}>
        <strong>Missing interval</strong>{" "}
        <span style={{ opacity: 0.7 }}>(gap / no data)</span>
      </p>
    </div>
  );
}

function gapEventClientPoint(event) {
  const native = event?.nativeEvent ?? event;
  const clientX = event?.clientX ?? native?.clientX;
  const clientY = event?.clientY ?? native?.clientY;
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  return { clientX, clientY };
}

export default function McVolumeOverTimeChart({
  d,
  theme,
  chartTypes,
  setChartType,
  showChartTypeOptions = true,
  volumeAnomalies,
  renderSingleSeries,
}) {
  const { card, accentColor, accentStroke, axisColor, gridColor } = theme;
  const type = chartTypes.volumeOverTime;
  const [showAnomalyReview, setShowAnomalyReview] = useState(false);
  const [showOverlayLines, setShowOverlayLines] = useState(false);
  const [showLabels, setShowLabels] = useState(false);
  const [gapHover, setGapHover] = useState(null);
  const chartWrapRef = useRef(null);

  useEffect(() => {
    setShowAnomalyReview(false);
    if (!volumeAnomalies.anomalies.length) return undefined;
    const timer = window.setTimeout(() => setShowAnomalyReview(true), 750);
    return () => window.clearTimeout(timer);
  }, [volumeAnomalies.anomalies, volumeAnomalies.data]);

  useEffect(() => {
    setShowOverlayLines(false);
    const timer = window.setTimeout(
      () => setShowOverlayLines(true),
      MAIN_LINE_ANIMATION_MS + OVERLAY_ANIMATION_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [volumeAnomalies.changeSegments, volumeAnomalies.flatSegments, volumeAnomalies.data, type]);

  // Reset and re-trigger label fade-in whenever data or chart type changes
  useEffect(() => {
    setShowLabels(false);
    setGapHover(null);
    const timer = window.setTimeout(() => setShowLabels(true), LABEL_APPEAR_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [volumeAnomalies.data, type]);

  const updateGapHover = (label, event) => {
    const wrap = chartWrapRef.current;
    const point = gapEventClientPoint(event);
    if (!wrap || !point) {
      setGapHover({ label, x: 16, y: 16 });
      return;
    }
    const rect = wrap.getBoundingClientRect();
    const x = Math.min(Math.max(point.clientX - rect.left, 12), Math.max(rect.width - 12, 12));
    const y = Math.min(Math.max(point.clientY - rect.top, 12), Math.max(rect.height - 12, 12));
    setGapHover({ label, x, y });
  };

  const anomalyDot = () => null;

  const anomalyTip = (props) => {
    if (gapHover) return null;
    if (!props.active || !props.payload?.length) return null;
    const pd = props.payload.find((p) => p.dataKey === "count" || p.dataKey === "lineCount")?.payload
      || props.payload[0].payload;
    const anomaly = volumeAnomalies.anomalies.find((a) => a.index === pd.__index || a.label === pd.label);
    return (
      <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
        <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{pd.label}</p>
        {pd.count == null
          ? <p style={{ color: d ? "#94a3b8" : "#64748b" }}><strong>Missing interval</strong> <span style={{ opacity: 0.7 }}>(gap / no data)</span></p>
          : <p style={{ color: Number(pd.count) < 0 ? (d ? "#f87171" : "#dc2626") : accentColor }}><strong>{Number(pd.count).toLocaleString()}</strong> vehicles</p>
        }
        {anomaly && (
          <p
            className="mt-1 text-[10px] font-semibold"
            style={{
              color: anomaly.type === "flatline"
                ? "#ef4444"
                : anomaly.type === "spike"
                  ? RISE.solid
                  : DROP.solid,
            }}
          >
            ⚠ {anomaly.type === "flatline"
              ? `Flatline: flat at 0 for ${anomaly.length} interval${anomaly.length === 1 ? "" : "s"}`
              : `${anomaly.type === "spike" ? "Spike" : "Drop"}: ${anomaly.baseline?.toLocaleString?.() ?? anomaly.baseline} → ${anomaly.nextLevel?.toLocaleString?.() ?? anomaly.value?.toLocaleString?.()} (${formatSignedPctChange(anomaly.change, anomaly.pctChange)})`}
          </p>
        )}
      </div>
    );
  };

  const gapSpans = buildGapSpans(volumeAnomalies.data, "label", "count");
  const trailingGapMarkers = buildTrailingGapMarkers(volumeAnomalies.data, "label", "count");
  const lastTrailingGapLabel = getLastTrailingGapLabel(volumeAnomalies.data, "label", "count");
  const gapLeadBridges = buildGapLeadBridgeValues(volumeAnomalies.data, "count");
  const hasGapLeadBridge = gapLeadBridges.some((value) => value != null);
  const gapPatternId = "mcVolGapStripe";

  // Single trailing end gap only: extend lineCount to that final interval.
  // Consecutive trailing gaps: shaded stripe band — main line stops at last present.
  let lastPresentCount = null;
  const chartData = volumeAnomalies.data.map((row, index) => {
    const isSingleEndGap = row.count == null && row.label === lastTrailingGapLabel;
    if (row.count != null) lastPresentCount = Number(row.count);
    return {
      ...row,
      __index: index,
      gapLeadBridge: gapLeadBridges[index],
      lineCount: isSingleEndGap && lastPresentCount != null ? lastPresentCount : row.count,
    };
  });
  const nullPts = chartData.filter((item) => item.count == null);
  const yDomain = chartYAxisDomain(chartData, "count");
  const dataLen = chartData.length;
  const xInterval = xAxisInterval(dataLen);
  const xAxisHeight = dataLen > 12 ? 90 : 40;
  const angleOpts = dataLen > 12
    ? { angle: -45, textAnchor: "end", height: xAxisHeight }
    : { height: xAxisHeight };
  const chartMargin = chartMarginWithLabels({ left: -4, bottom: 5 });

  // Pill-shaped label rendered as SVG <g> so we can animate opacity via CSS transition.
  // The <g> wrapper is what Recharts' LabelList renders as the custom content node.
  const TopLabel = (props) => {
    const { x, y, value } = props;
    if (value == null) return null;

    const text = Number(value).toLocaleString();
    // Approximate pill width: ~6.5px per character + 12px padding
    const pillW = Math.max(text.length * 6.5 + 12, 24);
    const pillH = 15;
    const pillX = x - pillW / 2;
    // Sit 6px above the data point; bump up a touch more for the pill body
    const pillY = y - pillH - 6;
    const textY = pillY + pillH / 2 + 1; // vertically centered inside pill

    return (
      <g
        style={{
          opacity: showLabels ? 1 : 0,
          transform: showLabels ? "translateY(0px)" : "translateY(4px)",
          transition: `opacity ${LABEL_FADE_MS}ms ease-out, transform ${LABEL_FADE_MS}ms ease-out`,
        }}
      >
        {/* Pill background */}
        <rect
          x={pillX}
          y={pillY}
          width={pillW}
          height={pillH}
          rx={pillH / 2}
          fill={d ? "rgba(15,23,42,0.75)" : "rgba(255,255,255,0.88)"}
          stroke={d ? "rgba(148,163,184,0.18)" : "rgba(203,213,225,0.75)"}
          strokeWidth={1}
          // A touch of blur-backed glass on dark mode via filter (no-op in SVG without feGaussianBlur,
          // but harmless and future-proof)
          style={{ backdropFilter: "blur(4px)" }}
        />
        {/* Value text */}
        <text
          x={x}
          y={textY}
          textAnchor="middle"
          dominantBaseline="middle"
          fill={d ? "#e2e8f0" : "#1e293b"}
          fontSize={9}
          fontWeight={700}
          letterSpacing="0.02em"
          style={{ userSelect: "none" }}
        >
          {text}
        </text>
      </g>
    );
  };

  const chartHeight = 400;
  const gapStroke = d ? "rgba(148,163,184,0.85)" : "rgba(100,116,139,0.75)";
  const gapAreaStyle = gapBandProps(d, gapPatternId);

  const gapReferenceAreas = gapSpans.map((span, i) => {
    const label = `${span.x1} – ${span.x2}`;
    return (
      <ReferenceArea
        key={`gap-${i}`}
        x1={span.x1}
        x2={span.x2}
        {...gapAreaStyle}
        cursor="help"
        onMouseEnter={(event) => updateGapHover(label, event)}
        onMouseMove={(event) => updateGapHover(label, event)}
        onMouseLeave={() => setGapHover(null)}
      />
    );
  });

  const gapLeadBridgeLine = hasGapLeadBridge ? (
    <Line
      type="linear"
      dataKey="gapLeadBridge"
      stroke={accentStroke}
      strokeWidth={2}
      fill="none"
      dot={false}
      activeDot={false}
      connectNulls={false}
      isAnimationActive={false}
      legendType="none"
      style={{ pointerEvents: "none" }}
    />
  ) : null;

  // Single trailing null only — never stack markers on top of a shaded multi-gap band.
  const trailingGapLines = trailingGapMarkers.flatMap((label, i) => [
    <ReferenceLine
      key={`trailing-gap-hit-${i}`}
      x={label}
      stroke="transparent"
      strokeWidth={16}
      ifOverflow="extendDomain"
      cursor="help"
      onMouseEnter={(event) => updateGapHover(label, event)}
      onMouseMove={(event) => updateGapHover(label, event)}
      onMouseLeave={() => setGapHover(null)}
    />,
    <ReferenceLine
      key={`trailing-gap-${i}`}
      x={label}
      stroke={gapStroke}
      strokeWidth={2}
      strokeDasharray="4 3"
      ifOverflow="extendDomain"
      style={{ pointerEvents: "none" }}
    />,
  ]);

  const suddenChangeLines = (volumeAnomalies.changeSegments || []).map((segment) => (
    <Line
      key={segment.key}
      type="linear"
      dataKey={segment.key}
      stroke={`url(#${segment.type === "spike" ? "mcSuddenRiseGrad" : "mcSuddenDropGrad"})`}
      strokeWidth={4}
      fill="none"
      dot={false}
      activeDot={false}
      connectNulls={false}
      isAnimationActive={false}
      style={{
        opacity: showOverlayLines ? 1 : 0,
        transition: `opacity ${OVERLAY_FADE_MS}ms ease-in-out`,
      }}
      legendType="none"
    />
  ));

  const flatlineOverlays = (volumeAnomalies.flatSegments || []).map((segment) => (
    <Line
      key={segment.key}
      type="linear"
      dataKey={segment.key}
      stroke="#ef4444"
      strokeWidth={4}
      fill="none"
      dot={false}
      activeDot={false}
      connectNulls
      isAnimationActive={false}
      style={{
        opacity: showOverlayLines ? 1 : 0,
        transition: `opacity ${OVERLAY_FADE_MS}ms ease-in-out`,
      }}
      legendType="none"
    />
  ));

  const scrollChart = (chartBody) => (
    <McScrollableChart
      dataLength={dataLen}
      maxVisiblePoints={MAX_INTERVALS_PER_VIEW}
      height={chartHeight}
      d={d}
    >
      {(chartW) => (
        <ResponsiveContainer width={chartW} height={chartHeight}>
          {chartBody()}
        </ResponsiveContainer>
      )}
    </McScrollableChart>
  );

  const gapHoverOverlay = gapHover ? (
    <div
      className="pointer-events-none absolute z-20"
      style={{
        left: gapHover.x,
        top: Math.max(gapHover.y - GAP_TOOLTIP_OFFSET_Y, 8),
        transform: "translate(-50%, -100%)",
      }}
    >
      <MissingGapTooltip label={gapHover.label} d={d} />
    </div>
  ) : null;

  let chartContent;
  if (type === "area" || type === "stackedArea") {
    chartContent = (
      <>
        <div ref={chartWrapRef} className="relative">
          {scrollChart(() => (
            <AreaChart data={chartData} margin={chartMargin}>
              <defs>
                <linearGradient id="mcAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={accentColor} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={accentColor} stopOpacity={0} />
                </linearGradient>
                <GapStripePatternDef id={gapPatternId} d={d} />
                <linearGradient id="mcSuddenRiseGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor={RISE.gradStart} />
                  <stop offset="100%" stopColor={RISE.gradEnd} />
                </linearGradient>
                <linearGradient id="mcSuddenDropGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor={DROP.gradStart} />
                  <stop offset="100%" stopColor={DROP.gradEnd} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
              <YAxis domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip {...instantTooltipProps} content={anomalyTip} />
              {gapReferenceAreas}
              {trailingGapLines}
              {gapLeadBridgeLine}
              <Area
                type="linear"
                dataKey="lineCount"
                name="vehicles"
                stroke={accentStroke}
                strokeWidth={2}
                fill="url(#mcAreaGrad)"
                dot={anomalyDot}
                activeDot={false}
                connectNulls={false}
                isAnimationActive
                animationDuration={MAIN_LINE_ANIMATION_MS}
                animationBegin={0}
              >
                <LabelList dataKey="count" content={TopLabel} />
              </Area>
              {suddenChangeLines}
              {flatlineOverlays}
            </AreaChart>
          ))}
          {gapHoverOverlay}
        </div>
        <GapLegendBar count={nullPts.length} d={d} />
      </>
    );
  } else if (type === "line") {
    chartContent = (
      <>
        <div ref={chartWrapRef} className="relative">
          {scrollChart(() => (
            <LineChart data={chartData} margin={chartMargin}>
              <defs>
                <GapStripePatternDef id={gapPatternId} d={d} />
                <linearGradient id="mcSuddenRiseGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor={RISE.gradStart} />
                  <stop offset="100%" stopColor={RISE.gradEnd} />
                </linearGradient>
                <linearGradient id="mcSuddenDropGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor={DROP.gradStart} />
                  <stop offset="100%" stopColor={DROP.gradEnd} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
              <YAxis domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip {...instantTooltipProps} content={anomalyTip} />
              {gapReferenceAreas}
              {trailingGapLines}
              {gapLeadBridgeLine}
              <Line
                type="linear"
                dataKey="lineCount"
                name="vehicles"
                stroke={accentStroke}
                strokeWidth={2}
                dot={anomalyDot}
                activeDot={false}
                connectNulls={false}
                isAnimationActive
                animationDuration={MAIN_LINE_ANIMATION_MS}
                animationBegin={0}
              >
                <LabelList dataKey="count" content={TopLabel} />
              </Line>
              {suddenChangeLines}
              {flatlineOverlays}
            </LineChart>
          ))}
          {gapHoverOverlay}
        </div>
        <GapLegendBar count={nullPts.length} d={d} />
      </>
    );
  } else {
    chartContent = renderSingleSeries(type, chartData, "count", "vehicles", accentColor, 240);
  }

  return (
    <div className={`${card} p-4`} data-mc-chart-export="Volume Over Time">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <p className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Volume Over Time</p>
          <GapBadge count={chartData.filter((p) => p.count == null).length} d={d} />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {showAnomalyReview && volumeAnomalies.anomalies.length > 0 && (
            <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${d ? "bg-amber-900/30 border-amber-600/50 text-amber-300" : "bg-amber-50 border-amber-200 text-amber-700"}`}>
              {volumeAnomalies.anomalies.length} issue{volumeAnomalies.anomalies.length === 1 ? "" : "s"}
              {(volumeAnomalies.flatlines?.length || 0) > 0 && (
                <span className={d ? "text-red-300" : "text-red-600"}>
                  {" "}· {volumeAnomalies.flatlines.length} flatline{volumeAnomalies.flatlines.length === 1 ? "" : "s"}
                </span>
              )}
            </span>
          )}
          {showChartTypeOptions && (
            <ChartTypeDropdown chartKey="volumeOverTime" value={chartTypes.volumeOverTime} onChange={(v) => setChartType("volumeOverTime", v)} d={d} />
          )}
        </div>
      </div>
      {chartContent}
      {showAnomalyReview && volumeAnomalies.anomalies.length > 0 && (
        <div className={`mt-3 pt-3 border-t transition-opacity duration-500 ${d ? "border-slate-700/50" : "border-slate-200"}`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-slate-500" : "text-slate-400"}`}>
            Issues Review ({volumeAnomalies.anomalies.length})
          </p>
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
            {volumeAnomalies.anomalies.map((anomaly, idx) => (
              <div
                key={idx}
                className={`flex flex-col gap-1 rounded-lg border px-3 py-2 text-xs w-full transition-colors ${
                  d ? "bg-slate-700/30 border-slate-600/50 hover:bg-slate-700/50" : "bg-slate-50 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor: anomaly.type === "flatline"
                        ? "#ef4444"
                        : anomaly.type === "spike"
                          ? RISE.solid
                          : DROP.solid,
                    }}
                  />
                  <span className={`font-semibold truncate ${d ? "text-slate-200" : "text-slate-800"}`}>{anomaly.label}</span>
                  <span
                    className={`ml-auto text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${d ? "text-slate-100" : "text-slate-900"}`}
                    style={{
                      backgroundImage: anomaly.type === "flatline"
                        ? undefined
                        : anomaly.type === "spike"
                          ? `linear-gradient(135deg, ${RISE.gradStart} 0%, ${RISE.gradEnd} 100%)`
                          : `linear-gradient(135deg, ${DROP.gradStart} 0%, ${DROP.gradEnd} 100%)`,
                      backgroundColor: anomaly.type === "flatline" ? (d ? "rgba(239,68,68,0.2)" : "#fee2e2") : undefined,
                    }}
                  >
                    {anomaly.type}
                  </span>
                </div>
                {anomaly.type === "flatline" ? (
                  <div className={`text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>
                    flat at 0 · {anomaly.length} interval{anomaly.length === 1 ? "" : "s"}
                  </div>
                ) : (
                  <>
                    <div className={`text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>
                      {anomaly.baseline?.toLocaleString?.() ?? anomaly.baseline} → {anomaly.nextLevel?.toLocaleString?.() ?? anomaly.value?.toLocaleString?.()}
                    </div>
                    <div
                      className="font-bold tabular-nums"
                      style={{ color: anomaly.type === "spike" ? RISE.solid : DROP.solid }}
                    >
                      {formatSignedPctChange(anomaly.change, anomaly.pctChange)}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}