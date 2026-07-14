import {
  AreaChart, Area,
  BarChart, Bar,
  LineChart, Line,
  ScatterChart, Scatter,
  RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
  Treemap,
  ComposedChart,
  XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea,
  ResponsiveContainer,
  PieChart, Pie, Cell, Legend,
  ZAxis,
  LabelList,
} from "recharts";
import {
  buildGapSpans,
  buildWaterfallData,
  chartBarFill,
  chartBarStroke,
  chartValueExtents,
  chartYAxisDomain,
  finiteChartValue,
  isNegativeChartValue,
  isNullChartValue,
  nullBarDisplayValue,
} from "./utils.js";
import { ChartTip, GapGradientDef, GapLegendBar, McScrollableChart, xAxisInterval, createTopValueLabel, createRightValueLabel, chartMarginWithLabels, formatChartValue, instantTooltipProps } from "./McChartPrimitives.jsx";
import { MatrixChart, BubbleChart, InlineHeatmap, MatrixMultiChart, MultiHeatmap, TreemapContent } from "./McAltCharts.jsx";

export function createChartRenderers(theme) {
  const { d, accentColor, axisColor, gridColor, palette } = theme;
  // €€ Generic single-series renderer €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
  function renderSingleSeries(chartType, data, dataKey, name, color, height = 240, labelKey = "label", tip = null, allBarLabels = false) {
    const TipComp = tip ?? ((props) => <ChartTip {...props} d={d} />);
    const labeledMargin = allBarLabels
      ? chartMarginWithLabels({ top: 22 })
      : chartMarginWithLabels();
    const nullCount = data.filter((r) => isNullChartValue(r[dataKey])).length;
    const negativeCount = data.filter((r) => isNegativeChartValue(r[dataKey])).length;
    const valueExtents = chartValueExtents(data, dataKey);
    const yDomain = chartYAxisDomain(data, dataKey);
    const nullDisplayValue = nullBarDisplayValue(valueExtents.absMax);
    const labelOpts = allBarLabels ? { everyBar: true, showZero: true } : {};
    const TopLabel = createTopValueLabel(d, data.length, labelOpts);
    const RightLabel = createRightValueLabel(d, data.length);
    const TopLabelSkipNull = (props) => (
      isNullChartValue(data[props.index]?.[dataKey]) ? null : TopLabel(props)
    );
    const RightLabelSkipNull = (props) => (
      isNullChartValue(data[props.index]?.[dataKey]) ? null : RightLabel(props)
    );
    const renderBarCells = (displayData) => displayData.map((entry, i) => {
      const rawValue = data[i]?.[dataKey];
      const isNull = isNullChartValue(rawValue);
      const isNegative = isNegativeChartValue(rawValue);
      return (
        <Cell
          key={i}
          fill={chartBarFill({ isNull, isNegative, color, d })}
          {...chartBarStroke(isNull, isNegative, d)}
        />
      );
    });

    if (chartType === "pie" || chartType === "donut") {
      const RADIAN = Math.PI / 180;
      const pieData = [
        ...data
          .filter((r) => !isNullChartValue(r[dataKey]))
          .map((r) => {
            const raw = finiteChartValue(r[dataKey], 0);
            return {
              ...r,
              _rawValue: raw,
              _isNegative: isNegativeChartValue(raw),
              [dataKey]: Math.max(Math.abs(raw), 0.001),
            };
          }),
        ...(nullCount > 0 ? [{ [labelKey]: "Database gaps", [dataKey]: nullCount, _isMissing: true }] : []),
      ];
      const renderLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent, value, payload }) => {
        if (percent < 0.04) return null;
        const r = innerRadius + (outerRadius - innerRadius) * 0.5;
        const x = cx + r * Math.cos(-midAngle * RADIAN);
        const y = cy + r * Math.sin(-midAngle * RADIAN);
        const countText = formatChartValue(payload?._rawValue ?? value);
        return (
          <text x={x} y={y} fill="#fff" textAnchor="middle" dominantBaseline="central" fontSize={9} fontWeight="bold">
            {countText ? `${countText}` : `${(percent * 100).toFixed(0)}%`}
          </text>
        );
      };
      return (
        <>
          <ResponsiveContainer width="100%" height={height}>
            <PieChart>
              <Pie data={pieData} dataKey={dataKey} nameKey={labelKey} cx="50%" cy="50%"
                innerRadius={chartType === "donut" ? "45%" : 0} outerRadius="72%"
                labelLine={false} label={renderLabel}>
                {pieData.map((entry, i) => (
                  <Cell key={i}
                    fill={entry._isMissing
                      ? (d ? "#94a3b8" : "#64748b")
                      : entry._isNegative
                        ? (d ? "#ef4444" : "#dc2626")
                        : palette[i % palette.length]}
                    fillOpacity={entry._isMissing ? 0.75 : 1}
                    stroke={entry._isMissing ? (d ? "#7f1d1d" : "#991b1b") : entry._isNegative ? (d ? "#9d174d" : "#9d174d") : "none"}
                    strokeWidth={entry._isMissing || entry._isNegative ? 2 : 0} />
                ))}
              </Pie>
              <Tooltip {...instantTooltipProps} formatter={(v, n, props) => {
                if (props.payload?._isMissing) return [`${v} gap(s) / missing data points`, "Database Gaps"];
                const raw = props.payload?._rawValue ?? v;
                return [Number(raw).toLocaleString(), name];
              }} contentStyle={{ background: d ? "#0f172a" : "#fff", border: `1px solid ${d ? "#334155" : "#e2e8f0"}`, borderRadius: 8, fontSize: 11 }} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
            </PieChart>
          </ResponsiveContainer>
          {nullCount > 0 && (
            <div className="flex items-center justify-center gap-1.5 mt-2 p-2 rounded-lg"
              style={{ backgroundColor: d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.06)", border: `1px solid ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.2)"}` }}>
              <div className="w-4 h-4 rounded-full border-2" style={{ backgroundColor: d ? "#ef4444" : "#dc2626", borderColor: d ? "#7f1d1d" : "#991b1b" }} />
              <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>
                Red slice = {nullCount} missing/null data point{nullCount > 1 ? "s" : ""}
              </span>
            </div>
          )}
        </>
      );
    }

    if (chartType === "radar") {
      const radarData = data.map((row) => ({ ...row, [dataKey]: row[dataKey] == null ? 0 : row[dataKey], _isNull: row[dataKey] == null }));
      const hasNulls = radarData.some((r) => r._isNull);
      return (
        <>
          <ResponsiveContainer width="100%" height={height}>
            <RadarChart data={radarData} margin={labeledMargin}>
              <PolarGrid stroke={gridColor} />
              <PolarAngleAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} />
              <PolarRadiusAxis tick={{ fill: axisColor, fontSize: 8 }} />
              <Radar name={name} dataKey={dataKey} stroke={color} fill={color} fillOpacity={0.3} />
              <Tooltip {...instantTooltipProps} content={(props) => {
                if (!props.active || !props.payload?.length) return null;
                const row = props.payload[0]?.payload;
                return (
                  <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                    <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{row?.[labelKey]}</p>
                    {row?._isNull
                      ? <p style={{ color: d ? "#94a3b8" : "#64748b" }}><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing / gap)</span></p>
                      : <p style={{ color: color }}><strong>{Number(row?.[dataKey]).toLocaleString()}</strong> {name}</p>
                    }
                  </div>
                );
              }} />
            </RadarChart>
          </ResponsiveContainer>
          {hasNulls && (
            <div className="flex items-center justify-center gap-1.5 mt-2 p-2 rounded-lg"
              style={{ backgroundColor: d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.06)", border: `1px solid ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.2)"}` }}>
              <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>
                {nullCount} missing/null value{nullCount > 1 ? "s" : ""} plotted as 0 on radar (gaps cannot be shown)
              </span>
            </div>
          )}
        </>
      );
    }

    if (chartType === "hbar") {
      const hbarData = data.map((row) => ({
        ...row,
        [dataKey]: isNullChartValue(row[dataKey]) ? nullDisplayValue : finiteChartValue(row[dataKey], 0),
      }));
      const hasNullBars = nullCount > 0;
      const hasNegativeBars = negativeCount > 0;
      return (
        <>
          <ResponsiveContainer width="100%" height={height}>
            <BarChart data={hbarData} layout="vertical" margin={{ top: 4, right: 48, bottom: 4, left: 30 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
              <XAxis type="number" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
              <YAxis type="category" dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={36} />
              <Tooltip {...instantTooltipProps} content={(props) => {
                if (!props.active || !props.payload?.length) return null;
                const origRow = data.find((r) => r[labelKey] === props.label);
                const rawValue = origRow?.[dataKey];
                const isNull = isNullChartValue(rawValue);
                const isNegative = isNegativeChartValue(rawValue);
                return (
                  <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                    <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{props.label}</p>
                    {isNull
                      ? <p style={{ color: "#ef4444" }}><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing / gap)</span></p>
                      : <p style={{ color: isNegative ? (d ? "#ec4899" : "#db2777") : props.payload[0].fill }}><strong>{Number(rawValue).toLocaleString()}</strong> {name}</p>
                    }
                  </div>
                );
              }} />
              <Bar dataKey={dataKey} name={name} radius={[0, 3, 3, 0]}>
                <LabelList dataKey={dataKey} content={RightLabelSkipNull} />
                {renderBarCells(hbarData)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          {(hasNullBars || hasNegativeBars) && (
            <div className="flex flex-wrap items-center justify-center gap-3 mt-2 p-2 rounded-lg"
              style={{ backgroundColor: d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.06)", border: `1px solid ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.2)"}` }}>
              {hasNullBars && (
                <span className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${d ? "text-slate-400" : "text-slate-600"}`}>
                  <span className="inline-block w-4 h-4 rounded-sm border-2 border-dashed" style={{ backgroundColor: d ? "rgba(148,163,184,0.35)" : "rgba(100,116,139,0.25)", borderColor: d ? "#94a3b8" : "#64748b" }} />
                  Dashed bars = missing / null data
                </span>
              )}
              {hasNegativeBars && (
                <span className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${d ? "text-pink-400" : "text-pink-600"}`}>
                  <span className="inline-block w-4 h-4 rounded-sm" style={{ backgroundColor: d ? "#ec4899" : "#db2777" }} />
                  Pink bars = negative counts
                </span>
              )}
            </div>
          )}
        </>
      );
    }

    if (chartType === "treemap") {
      const treemapData = data
        .filter((item) => !isNullChartValue(item[dataKey]))
        .map((item, i) => {
          const raw = finiteChartValue(item[dataKey], 0);
          return {
            ...item,
            name: item[labelKey] ?? item.label ?? item.name,
            size: Math.max(Math.abs(raw), 1),
            rawValue: raw,
            fill: isNegativeChartValue(raw)
              ? (d ? "#ec4899" : "#db2777")
              : palette[i % palette.length],
          };
        });
      return (
        <ResponsiveContainer width="100%" height={height}>
          <Treemap data={treemapData} dataKey="size" nameKey="name" aspectRatio={4 / 3}
            content={<TreemapContent d={d} palette={palette} />}>
            <Tooltip {...instantTooltipProps} formatter={(v, _n, props) => {
              const raw = props?.payload?.rawValue ?? v;
              return [Number(raw).toLocaleString(), name];
            }} contentStyle={{ background: d ? "#0f172a" : "#fff", border: `1px solid ${d ? "#334155" : "#e2e8f0"}`, borderRadius: 8, fontSize: 11 }} />
          </Treemap>
        </ResponsiveContainer>
      );
    }

    if (chartType === "scatter") {
      const scatterData = data
        .map((item, i) => ({
          x: i,
          y: finiteChartValue(item[dataKey], 0),
          label: item[labelKey],
          isNull: isNullChartValue(item[dataKey]),
          isNegative: isNegativeChartValue(item[dataKey]),
        }))
        .filter((pt) => !pt.isNull);
      const nullLabels = data.filter((r) => r[dataKey] == null).map((r) => r[labelKey]);
      return (
        <>
          <ResponsiveContainer width="100%" height={height}>
            <ScatterChart margin={labeledMargin}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis type="number" dataKey="x" tickFormatter={(v) => data[v]?.[labelKey] ?? v}
                tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false}
                interval={Math.floor(data.length / 8)} />
              <YAxis type="number" dataKey="y" domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
              <ZAxis range={[30, 30]} />
              <Tooltip {...instantTooltipProps} cursor={{ strokeDasharray: "3 3" }} content={(props) => {
                if (!props.active || !props.payload?.length) return null;
                const pt = props.payload[0].payload;
                return (
                  <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                    <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{pt.label}</p>
                    <p style={{ color: pt.isNegative ? (d ? "#ec4899" : "#db2777") : color }}><strong>{Number(pt.y).toLocaleString()}</strong> {name}</p>
                  </div>
                );
              }} />
              <Scatter name={name} data={scatterData} fill={color} />
            </ScatterChart>
          </ResponsiveContainer>
          {nullLabels.length > 0 && (
            <div className="flex items-center justify-center gap-1.5 mt-2 p-2 rounded-lg"
              style={{ backgroundColor: d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.06)", border: `1px solid ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.2)"}` }}>
              <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>
                {nullLabels.length} missing point{nullLabels.length > 1 ? "s" : ""} omitted from scatter: {nullLabels.slice(0, 5).join(", ")}{nullLabels.length > 5 ? ` +${nullLabels.length - 5} more` : ""}
              </span>
            </div>
          )}
        </>
      );
    }

    if (chartType === "waterfall") {
      const nonNullData = data.filter((r) => r[dataKey] != null);
      const nullLabels = data.filter((r) => r[dataKey] == null).map((r) => r[labelKey]);
      const wfData = buildWaterfallData(nonNullData);
      return (
        <>
          <ResponsiveContainer width="100%" height={height}>
            <ComposedChart data={wfData} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={0} angle={-45} textAnchor="end" height={60} />
              <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
              <Tooltip {...instantTooltipProps} content={(props) => {
                if (!props.active || !props.payload?.length) return null;
                const row = props.payload[0]?.payload;
                return (
                  <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                    <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{row?.[labelKey]}</p>
                    <p style={{ color }}><strong>{Number(row?.value).toLocaleString()}</strong> {name}</p>
                    <p className={`text-[10px] mt-0.5 ${d ? "text-slate-400" : "text-slate-500"}`}>Cumulative: {Number(row?.total).toLocaleString()}</p>
                  </div>
                );
              }} />
              <Bar dataKey="base" stackId="wf" fill="transparent" legendType="none" />
              <Bar dataKey="value" stackId="wf" name={name} radius={[2, 2, 0, 0]} fill={color} label={false}>
                {wfData.map((entry, i) => <Cell key={i} fill={entry.isNeg ? (d ? "#f87171" : "#dc2626") : color} />)}
              </Bar>
            </ComposedChart>
          </ResponsiveContainer>
          {nullLabels.length > 0 && (
            <div className="flex items-center justify-center gap-1.5 mt-2 p-2 rounded-lg"
              style={{ backgroundColor: d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.06)", border: `1px solid ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.2)"}` }}>
              <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>
                {nullLabels.length} missing period{nullLabels.length > 1 ? "s" : ""} excluded from waterfall: {nullLabels.slice(0, 5).join(", ")}{nullLabels.length > 5 ? ` +${nullLabels.length - 5} more` : ""}
              </span>
            </div>
          )}
        </>
      );
    }

    if (chartType === "matrix")  return <MatrixChart data={data} labelKey={labelKey} valueKey={dataKey} d={d} height={height} />;
    if (chartType === "bubble")  return <BubbleChart data={data} labelKey={labelKey} valueKey={dataKey} color={color} d={d} height={height} />;
    if (chartType === "heatmap") return <InlineHeatmap data={data} labelKey={labelKey} valueKey={dataKey} color={color} d={d} height={height} />;

    const gapSpans = buildGapSpans(data, labelKey, dataKey);
    const xInterval = xAxisInterval(data.length);
    const xAxisHeight = data.length > 12 ? 52 : 28;
    const angleOpts = data.length > 12
      ? { angle: -45, textAnchor: "end", height: xAxisHeight }
      : { height: xAxisHeight };
    const scrollChart = (chartBody) => (
      <McScrollableChart dataLength={data.length} height={height} d={d}>
        {(chartW) => (
          <ResponsiveContainer width={chartW} height={height}>
            {chartBody(chartW)}
          </ResponsiveContainer>
        )}
      </McScrollableChart>
    );
    const gradId = `areaGrad_${dataKey}_${chartType}`;
    const gapGradId = `gapGrad_${dataKey}`;

    if (chartType === "area" || chartType === "stackedArea") {
      return (
        <>
          {scrollChart(() => (
            <AreaChart data={data} margin={labeledMargin}>
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={color} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={color} stopOpacity={0} />
                </linearGradient>
                <GapGradientDef id={gapGradId} d={d} />
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
              <YAxis domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip {...instantTooltipProps} content={TipComp} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={d ? "rgba(148,163,184,0.22)" : "rgba(148,163,184,0.16)"}
                  stroke={d ? "rgba(148,163,184,0.65)" : "rgba(100,116,139,0.55)"}
                  strokeWidth={2}
                  strokeDasharray="4 3" />
              ))}
              <Area type="monotone" dataKey={dataKey} name={name} stroke={color} strokeWidth={2}
                fill={`url(#${gradId})`} dot={{ r: 2 }} activeDot={{ r: 4 }} connectNulls={false}>
                <LabelList dataKey={dataKey} content={TopLabelSkipNull} />
              </Area>
            </AreaChart>
          ))}
          <GapLegendBar count={nullCount} d={d} />
        </>
      );
    }

    // €€ Line €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
    if (chartType === "line") {
      const lineGapGradId = `lineGapGrad_${dataKey}`;
      return (
        <>
          {scrollChart(() => (
            <LineChart data={data} margin={labeledMargin}>
              <defs>
                <GapGradientDef id={lineGapGradId} d={d} />
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
              <YAxis domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip {...instantTooltipProps} content={TipComp} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={d ? "rgba(148,163,184,0.22)" : "rgba(148,163,184,0.16)"}
                  stroke={d ? "rgba(148,163,184,0.65)" : "rgba(100,116,139,0.55)"}
                  strokeWidth={2}
                  strokeDasharray="4 3" />
              ))}
              <Line type="monotone" dataKey={dataKey} name={name} stroke={color} strokeWidth={2}
                dot={{ r: 2 }} activeDot={{ r: 4 }} connectNulls={false}>
                <LabelList dataKey={dataKey} content={TopLabelSkipNull} />
              </Line>
            </LineChart>
          ))}
          <GapLegendBar count={nullCount} d={d} />
        </>
      );
    }

    // €€ Bar (default) €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
    const barData = data.map((row) => ({
      ...row,
      [dataKey]: isNullChartValue(row[dataKey]) ? nullDisplayValue : finiteChartValue(row[dataKey], 0),
    }));
    const hasNullBars = nullCount > 0;
    const hasNegativeBars = negativeCount > 0;
    // Ceil domain max so Recharts does not emit float ticks like 11.200000000000001
    // (narrow axis + overflow clips those to look like "0001").
    const barYDomain = valueExtents.min < 0
      ? yDomain
      : [0, Math.ceil(Math.max(valueExtents.absMax, nullDisplayValue) * 1.12)];
    return (
      <>
        {scrollChart(() => (
          <BarChart data={barData} margin={labeledMargin}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
            <YAxis domain={barYDomain} allowDecimals={false} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
            <Tooltip {...instantTooltipProps} content={(props) => {
              if (!props.active || !props.payload?.length) return null;
              const origRow = data.find((r) => r[labelKey] === props.label);
              const rawValue = origRow?.[dataKey];
              const isNull = isNullChartValue(rawValue);
              const isNegative = isNegativeChartValue(rawValue);
              return (
                <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                  <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{props.label}</p>
                  {isNull
                    ? <p style={{ color: "#ef4444" }}><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing / gap)</span></p>
                    : <p style={{ color: isNegative ? (d ? "#ec4899" : "#db2777") : props.payload[0].fill }}><strong>{Number(rawValue).toLocaleString()}</strong> {name}</p>
                  }
                </div>
              );
            }} />
            <Bar dataKey={dataKey} name={name} radius={[3, 3, 0, 0]}>
              <LabelList dataKey={dataKey} content={TopLabelSkipNull} />
              {renderBarCells(barData)}
            </Bar>
          </BarChart>
        ))}
        {(hasNullBars || hasNegativeBars) && (
          <div className="flex flex-wrap items-center justify-center gap-3 mt-2 p-2 rounded-lg"
            style={{ backgroundColor: d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.06)", border: `1px solid ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,68,0.2)"}` }}>
            {hasNullBars && (
              <span className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${d ? "text-slate-400" : "text-slate-600"}`}>
                <span className="inline-block w-4 h-4 rounded-sm border-2 border-dashed"
                  style={{ backgroundColor: d ? "rgba(148,163,184,0.35)" : "rgba(100,116,139,0.25)", borderColor: d ? "#94a3b8" : "#64748b" }} />
                Dashed bars = missing / null data
              </span>
            )}
            {hasNegativeBars && (
              <span className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${d ? "text-pink-400" : "text-pink-600"}`}>
                <span className="inline-block w-4 h-4 rounded-sm" style={{ backgroundColor: d ? "#ec4899" : "#db2777" }} />
                Pink bars = negative counts
              </span>
            )}
          </div>
        )}
      </>
    );
  }

  // €€ FIX 3: Multi-series renderer with gap overlays on area/line €€€€
  function multiSeriesYDomain(data, seriesKeys) {
    const flat = data.flatMap((row) => seriesKeys.map((key) => ({ value: row[key] })));
    return chartYAxisDomain(flat, "value");
  }

  function renderMultiSeries(chartType, data, seriesKeys, seriesNames, colors, height = 260, labelKey = "label", opts = {}) {
    const labeledMargin = chartMarginWithLabels();
    const commonMargin = { top: 4, right: 4, bottom: 0, left: -10 };
    const TopLabel = createTopValueLabel(d, data.length);
    const showDataLabels = opts.showDataLabels !== false;
    const yDomain = multiSeriesYDomain(data, seriesKeys);
    const xInterval = xAxisInterval(data.length);
    const xAxisHeight = data.length > 12 ? 52 : 28;
    const angleOpts = data.length > 12
      ? { angle: -45, textAnchor: "end", height: xAxisHeight }
      : { height: xAxisHeight };
    const scrollChart = (chartBody) => (
      <McScrollableChart dataLength={data.length} height={height} d={d}>
        {(chartW) => (
          <ResponsiveContainer width={chartW} height={height}>
            {chartBody()}
          </ResponsiveContainer>
        )}
      </McScrollableChart>
    );

    if (chartType === "pie" || chartType === "donut") {
      const pieData = seriesKeys.map((key, i) => ({
        label: seriesNames[i] ?? key,
        count: data.reduce((s, row) => s + (Number(row[key]) || 0), 0),
      }));
      return renderSingleSeries(chartType, pieData, "count", "vehicles", accentColor, height, "label");
    }

    if (chartType === "radar") {
      return (
        <ResponsiveContainer width="100%" height={height}>
          <RadarChart data={data} margin={commonMargin}>
            <PolarGrid stroke={gridColor} />
            <PolarAngleAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} />
            <PolarRadiusAxis tick={{ fill: axisColor, fontSize: 8 }} />
            {seriesKeys.map((key, i) => (
              <Radar key={key} name={seriesNames[i] ?? key} dataKey={key}
                stroke={colors[i % colors.length]} fill={colors[i % colors.length]} fillOpacity={0.2} />
            ))}
            <Legend wrapperStyle={{ fontSize: 10 }} />
            <Tooltip {...instantTooltipProps} content={(props) => <ChartTip {...props} d={d} />} />
          </RadarChart>
        </ResponsiveContainer>
      );
    }

    if (chartType === "scatter") {
      return (
        <ResponsiveContainer width="100%" height={height}>
          <ScatterChart margin={commonMargin}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
            <XAxis type="number" dataKey="x" tickFormatter={(v) => data[v]?.[labelKey] ?? v}
              tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false}
              interval={Math.floor(data.length / 8)} />
            <YAxis type="number" dataKey="y" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
            <ZAxis range={[30, 30]} />
            <Tooltip {...instantTooltipProps} content={(props) => <ChartTip {...props} d={d} />} />
            {seriesKeys.map((key, i) => (
              <Scatter key={key} name={seriesNames[i] ?? key}
                data={data.map((row, idx) => ({ x: idx, y: Number(row[key]) || 0, label: row[labelKey] }))}
                fill={colors[i % colors.length]} />
            ))}
            <Legend wrapperStyle={{ fontSize: 10 }} />
          </ScatterChart>
        </ResponsiveContainer>
      );
    }

    if (chartType === "stackedBar" || chartType === "bar") {
      const stackId = chartType === "stackedBar" ? "s" : undefined;
      return scrollChart(() => (
        <BarChart data={data} margin={labeledMargin}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
          <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
          <YAxis domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
          <Tooltip {...instantTooltipProps} content={(props) => <ChartTip {...props} d={d} />} />
          <Legend wrapperStyle={{ fontSize: 10 }} />
          {seriesKeys.map((key, i) => (
            <Bar key={key} dataKey={key} stackId={stackId} name={seriesNames[i] ?? key} fill={colors[i % colors.length]}>
              {chartType === "bar" && showDataLabels ? (
                <LabelList dataKey={key} content={TopLabel} />
              ) : null}
            </Bar>
          ))}
        </BarChart>
      ));
    }

    // €€ FIX 3a: Multi-series Area with gap overlays €€€€€€€€€€€€€€€€
    if (chartType === "stackedArea" || chartType === "area") {
      const stackId = chartType === "stackedArea" ? "a" : undefined;
      // Detect gaps: a row is "gapped" if ALL series keys are null/0 for that period
      // Use the first series key for gap detection (representative)
      const firstKey = seriesKeys[0];
      const gapSpans = firstKey ? buildGapSpans(data, labelKey, firstKey) : [];
      const multiGapGradId = `multiGapGrad_ms`;
      const anyGaps = gapSpans.length > 0;

      return (
        <>
          {scrollChart(() => (
            <AreaChart data={data} margin={labeledMargin}>
              <defs>
                {seriesKeys.map((key, i) => (
                  <linearGradient key={key} id={`multiAreaGrad_${key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={colors[i % colors.length]} stopOpacity={0.4} />
                    <stop offset="95%" stopColor={colors[i % colors.length]} stopOpacity={0} />
                  </linearGradient>
                ))}
                <GapGradientDef id={multiGapGradId} d={d} />
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
              <YAxis domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip {...instantTooltipProps} content={(props) => <ChartTip {...props} d={d} />} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={d ? "rgba(148,163,184,0.22)" : "rgba(148,163,184,0.16)"}
                  stroke={d ? "rgba(148,163,184,0.65)" : "rgba(100,116,139,0.55)"}
                  strokeWidth={2}
                  strokeDasharray="4 3" />
              ))}
              {seriesKeys.map((key, i) => (
                <Area key={key} type="monotone" dataKey={key} stackId={stackId}
                  name={seriesNames[i] ?? key} stroke={colors[i % colors.length]} strokeWidth={1.5}
                  fill={`url(#multiAreaGrad_${key})`} dot={false} connectNulls={false}>
                  {showDataLabels ? <LabelList dataKey={key} content={TopLabel} /> : null}
                </Area>
              ))}
            </AreaChart>
          ))}
          {anyGaps && <GapLegendBar count={gapSpans.length} d={d} />}
        </>
      );
    }

    if (chartType === "matrixMulti") return <MatrixMultiChart data={data} labelKey={labelKey} seriesKeys={seriesKeys} seriesNames={seriesNames} colors={colors} d={d} height={height} />;
    if (chartType === "heatmap")    return <MultiHeatmap data={data} labelKey={labelKey} seriesKeys={seriesKeys} seriesNames={seriesNames} colors={colors} d={d} height={height} />;

    if (chartType === "bubble") {
      const bubbleData = seriesKeys.map((key, i) => ({
        label: seriesNames[i] ?? key,
        count: data.reduce((s, row) => s + (Number(row[key]) || 0), 0),
      }));
      return <BubbleChart data={bubbleData} labelKey="label" valueKey="count" color={colors[0] ?? accentColor} d={d} height={height} />;
    }

    // €€ FIX 3b: Multi-series Line with gap overlays €€€€€€€€€€€€€€€€
    {
      const firstKey = seriesKeys[0];
      const gapSpans = firstKey ? buildGapSpans(data, labelKey, firstKey) : [];
      const lineMultiGapId = `lineMultiGap_ms`;
      const anyGaps = gapSpans.length > 0;
      return (
        <>
          {scrollChart(() => (
            <LineChart data={data} margin={labeledMargin}>
              <defs>
                <GapGradientDef id={lineMultiGapId} d={d} />
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
              <YAxis domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip {...instantTooltipProps} content={(props) => <ChartTip {...props} d={d} />} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={d ? "rgba(148,163,184,0.22)" : "rgba(148,163,184,0.16)"}
                  stroke={d ? "rgba(148,163,184,0.65)" : "rgba(100,116,139,0.55)"}
                  strokeWidth={2}
                  strokeDasharray="4 3" />
              ))}
              {seriesKeys.map((key, i) => (
                <Line key={key} type="monotone" dataKey={key} name={seriesNames[i] ?? key}
                  stroke={colors[i % colors.length]} strokeWidth={1.5} dot={{ r: 2 }} connectNulls={false}>
                  {showDataLabels ? <LabelList dataKey={key} content={TopLabel} /> : null}
                </Line>
              ))}
            </LineChart>
          ))}
          {anyGaps && <GapLegendBar count={gapSpans.length} d={d} />}
        </>
      );
    }
  }
  return { renderSingleSeries, renderMultiSeries };
}
