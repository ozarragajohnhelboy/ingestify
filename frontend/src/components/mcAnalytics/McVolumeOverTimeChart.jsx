import {
  AreaChart, Area,
  LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea,
  ResponsiveContainer, LabelList,
} from "recharts";
import { buildGapSpans, chartYAxisDomain } from "./utils.js";
import { GapBadge, GapLegendBar, ChartTypeDropdown, GapGradientDef, McScrollableChart, xAxisInterval, createTopValueLabel, chartMarginWithLabels } from "./McChartPrimitives.jsx";

const MAX_INTERVALS_PER_VIEW = 12;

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

  const anomalyDot = (props) => {
    const { cx, cy, payload } = props;
    if (!payload.isAnomaly) return null;
    const anomaly = volumeAnomalies.anomalies.find((a) => a.label === payload.label);
    return <circle cx={cx} cy={cy} r={5} fill={anomaly?.type === "spike" ? "#ef4444" : "#f97316"} stroke={d ? "#1e293b" : "#fff"} strokeWidth={2} />;
  };

  const anomalyTip = (props) => {
    if (!props.active || !props.payload?.length) return null;
    const pd = props.payload[0].payload;
    const anomaly = volumeAnomalies.anomalies.find((a) => a.label === pd.label);
    return (
      <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
        <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{pd.label}</p>
        {pd.count == null
          ? <p style={{ color: "#ef4444" }}><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing / gap)</span></p>
          : <p style={{ color: Number(pd.count) < 0 ? (d ? "#ec4899" : "#db2777") : accentColor }}><strong>{Number(pd.count).toLocaleString()}</strong> vehicles</p>
        }
        {anomaly && <p className={`mt-1 text-[10px] font-semibold ${anomaly.type === "spike" ? "text-red-500" : "text-orange-500"}`}>⚠ {anomaly.type === "spike" ? "Spike" : "Drop"}: {anomaly.pctChange > 0 ? "+" : ""}{anomaly.pctChange}%</p>}
      </div>
    );
  };

  const nullPts = volumeAnomalies.data.filter((item) => item.count == null);
  const yDomain = chartYAxisDomain(volumeAnomalies.data, "count");
  const gapSpans = buildGapSpans(volumeAnomalies.data, "label", "count");
  const dataLen = volumeAnomalies.data.length;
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
          <AreaChart data={volumeAnomalies.data} margin={chartMargin}>
            <defs>
              <linearGradient id="mcAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={accentColor} stopOpacity={0.3} />
                <stop offset="95%" stopColor={accentColor} stopOpacity={0} />
              </linearGradient>
              <GapGradientDef id="mcGapGrad" d={d} />
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
            <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
            <YAxis domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
            <Tooltip content={anomalyTip} />
            {gapSpans.map((span, i) => (
              <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                fill="url(#mcGapGrad)"
                stroke={d ? "rgba(239,68,68,0.75)" : "rgba(220,38,38,0.65)"}
                strokeWidth={2} strokeDasharray="4 3" />
            ))}
            <Area type="monotone" dataKey="count" name="vehicles" stroke={accentStroke} strokeWidth={2}
              fill="url(#mcAreaGrad)" dot={anomalyDot} activeDot={{ r: 4 }} connectNulls={false}>
              <LabelList dataKey="count" content={TopLabel} />
            </Area>
          </AreaChart>
        ))}
        <GapLegendBar count={nullPts.length} d={d} />
      </>
    );
  } else if (type === "line") {
    chartContent = (
      <>
        {scrollChart(() => (
          <LineChart data={volumeAnomalies.data} margin={chartMargin}>
            <defs>
              <GapGradientDef id="mcLineGapGrad" d={d} />
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
            <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
            <YAxis domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
            <Tooltip content={anomalyTip} />
            {gapSpans.map((span, i) => (
              <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                fill="url(#mcLineGapGrad)"
                stroke={d ? "rgba(239,68,68,0.75)" : "rgba(220,38,38,0.65)"}
                strokeWidth={2} strokeDasharray="4 3" />
            ))}
            <Line type="monotone" dataKey="count" name="vehicles" stroke={accentStroke} strokeWidth={2}
              dot={anomalyDot} activeDot={{ r: 4 }} connectNulls={false}>
              <LabelList dataKey="count" content={TopLabel} />
            </Line>
          </LineChart>
        ))}
        <GapLegendBar count={nullPts.length} d={d} />
      </>
    );
  } else {
    chartContent = renderSingleSeries(type, volumeAnomalies.data, "count", "vehicles", accentColor, 240);
  }

  return (
    <div className={`${card} p-4`} data-mc-chart-export="Volume Over Time">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <p className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Volume Over Time</p>
          <GapBadge count={volumeAnomalies.data.filter((p) => p.count == null).length} d={d} />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {volumeAnomalies.anomalies.length > 0 && (
            <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${d ? "bg-amber-900/30 border-amber-600/50 text-amber-300" : "bg-amber-50 border-amber-200 text-amber-700"}`}>
              {volumeAnomalies.anomalies.length} anomal{volumeAnomalies.anomalies.length === 1 ? "y" : "ies"}
            </span>
          )}
          {showChartTypeOptions && (
            <ChartTypeDropdown chartKey="volumeOverTime" value={chartTypes.volumeOverTime} onChange={(v) => setChartType("volumeOverTime", v)} d={d} />
          )}
        </div>
      </div>
      {chartContent}
      {volumeAnomalies.anomalies.length > 0 && (
        <div className={`mt-3 pt-3 border-t ${d ? "border-slate-700/50" : "border-slate-200"}`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-slate-500" : "text-slate-400"}`}>
            Detected Anomalies ({volumeAnomalies.anomalies.length})
          </p>
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
            {volumeAnomalies.anomalies.map((anomaly, idx) => (
              <div
                key={idx}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs w-full transition-colors ${
                  d ? "bg-slate-700/30 border-slate-600/50 hover:bg-slate-700/50" : "bg-slate-50 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${anomaly.type === "spike" ? "bg-red-500" : "bg-orange-500"}`} />
                  <span className={`font-semibold truncate ${d ? "text-slate-200" : "text-slate-800"}`}>{anomaly.label}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                    anomaly.type === "spike"
                      ? d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-700"
                      : d ? "bg-orange-500/20 text-orange-300" : "bg-orange-100 text-orange-700"
                  }`}>
                    {anomaly.type === "spike" ? "↑" : "↓"}
                    {Math.abs(anomaly.pctChange)}%
                  </span>
                  <span className={`font-bold tabular-nums ${d ? "text-slate-100" : "text-slate-900"}`}>
                    {anomaly.value.toLocaleString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}