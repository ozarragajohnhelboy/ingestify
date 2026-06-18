import { useEffect, useState } from "react";
import {
  AreaChart, Area,
  LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea,
  ResponsiveContainer, LabelList,
} from "recharts";
import { buildGapSpans, chartYAxisDomain } from "./utils.js";
import { SUDDEN_SHIFT_COLORS } from "./constants.js";
import { GapBadge, GapLegendBar, ChartTypeDropdown, McScrollableChart, xAxisInterval, createTopValueLabel, chartMarginWithLabels } from "./McChartPrimitives.jsx";

const MAX_INTERVALS_PER_VIEW = 12;
const { rise: RISE, drop: DROP } = SUDDEN_SHIFT_COLORS;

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

  useEffect(() => {
    setShowAnomalyReview(false);
    if (!volumeAnomalies.anomalies.length) return undefined;
    const timer = window.setTimeout(() => setShowAnomalyReview(true), 750);
    return () => window.clearTimeout(timer);
  }, [volumeAnomalies.anomalies, volumeAnomalies.data]);

  const anomalyDot = () => null;

  const anomalyTip = (props) => {
    if (!props.active || !props.payload?.length) return null;
    const pd = props.payload.find((p) => p.dataKey === "count")?.payload || props.payload[0].payload;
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
              ? `Flatline: flat at 0 from ${anomaly.baseline?.toLocaleString?.() ?? anomaly.baseline} · ${anomaly.length} interval${anomaly.length === 1 ? "" : "s"}`
              : `${anomaly.type === "spike" ? "Spike" : "Drop"}: ${anomaly.baseline?.toLocaleString?.() ?? anomaly.baseline} → ${anomaly.nextLevel?.toLocaleString?.() ?? anomaly.value?.toLocaleString?.()} (${anomaly.pctChange > 0 ? "+" : ""}${anomaly.pctChange}%)`}
          </p>
        )}
      </div>
    );
  };

  const chartData = volumeAnomalies.data.map((row, index) => ({ ...row, __index: index }));
  const nullPts = chartData.filter((item) => item.count == null);
  const yDomain = chartYAxisDomain(chartData, "count");
  const gapSpans = buildGapSpans(chartData, "label", "count");
  const dataLen = chartData.length;
  const xInterval = xAxisInterval(dataLen);
  const xAxisHeight = dataLen > 12 ? 90 : 40;
  const angleOpts = dataLen > 12
    ? { angle: -45, textAnchor: "end", height: xAxisHeight }
    : { height: xAxisHeight };
  const chartMargin = chartMarginWithLabels({ left: -4, bottom: 5 });
  const TopLabel = (props) => {
    const { x, y, value } = props;
    if (value == null) return null;
    return (
      <text
        x={x}
        y={y - 10}
        textAnchor="middle"
        fill={d ? "#e2e8f0" : "#334155"}
        fontSize={10}
        fontWeight={600}
      >
        {Number(value).toLocaleString()}
      </text>
    );
  };
  const chartHeight = 400;

  const gapReferenceAreas = gapSpans.map((span, i) => (
    <ReferenceArea
      key={`gap-${i}`}
      x1={span.x1}
      x2={span.x2}
      fill={d ? "rgba(148,163,184,0.22)" : "rgba(148,163,184,0.16)"}
      stroke={d ? "rgba(148,163,184,0.65)" : "rgba(100,116,139,0.55)"}
      strokeWidth={2}
      strokeDasharray="4 3"
    />
  ));

  const suddenChangeLines = (volumeAnomalies.changeSegments || []).map((segment) => (
    <Line
      key={segment.key}
      type="monotone"
      dataKey={segment.key}
      stroke={`url(#${segment.type === "spike" ? "mcSuddenRiseGrad" : "mcSuddenDropGrad"})`}
      strokeWidth={4}
      fill="none"
      dot={false}
      activeDot={false}
      connectNulls={false}
      isAnimationActive={false}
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

  let chartContent;
  if (type === "area" || type === "stackedArea") {
    chartContent = (
      <>
        {scrollChart(() => (
          <AreaChart data={chartData} margin={chartMargin}>
            <defs>
              <linearGradient id="mcAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={accentColor} stopOpacity={0.3} />
                <stop offset="95%" stopColor={accentColor} stopOpacity={0} />
              </linearGradient>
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
            <Tooltip content={anomalyTip} />
            {gapReferenceAreas}
            <Area
              type="monotone"
              dataKey="count"
              name="vehicles"
              stroke={accentStroke}
              strokeWidth={2}
              fill="url(#mcAreaGrad)"
              dot={anomalyDot}
              activeDot={false}
              connectNulls={false}
              isAnimationActive
              animationDuration={900}
              animationBegin={0}
            >
              <LabelList dataKey="count" content={TopLabel} />
            </Area>
            {suddenChangeLines}
            {flatlineOverlays}
          </AreaChart>
        ))}
        <GapLegendBar count={nullPts.length} d={d} />
      </>
    );
  } else if (type === "line") {
    chartContent = (
      <>
        {scrollChart(() => (
          <LineChart data={chartData} margin={chartMargin}>
            <defs>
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
            <Tooltip content={anomalyTip} />
            {gapReferenceAreas}
            <Line
              type="monotone"
              dataKey="count"
              name="vehicles"
              stroke={accentStroke}
              strokeWidth={2}
              dot={anomalyDot}
              activeDot={false}
              connectNulls={false}
              isAnimationActive
              animationDuration={900}
              animationBegin={0}
            >
              <LabelList dataKey="count" content={TopLabel} />
            </Line>
            {suddenChangeLines}
            {flatlineOverlays}
          </LineChart>
        ))}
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
              {volumeAnomalies.anomalies.length} anomal{volumeAnomalies.anomalies.length === 1 ? "y" : "ies"}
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
            Sudden Change Review ({volumeAnomalies.anomalies.length})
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
                    flat at 0 from {anomaly.baseline?.toLocaleString?.() ?? anomaly.baseline} · {anomaly.length} interval{anomaly.length === 1 ? "" : "s"}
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
                      {anomaly.change > 0 ? "+" : ""}{anomaly.pctChange}%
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
