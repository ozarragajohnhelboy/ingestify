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
import { buildGapSpans, buildWaterfallData } from "./utils.js";
import { ChartTip, GapGradientDef, GapLegendBar, McScrollableChart, xAxisInterval, createTopValueLabel, createRightValueLabel, chartMarginWithLabels, formatChartValue } from "./McChartPrimitives.jsx";
import { MatrixChart, BubbleChart, InlineHeatmap, MatrixMultiChart, MultiHeatmap, TreemapContent } from "./McAltCharts.jsx";

export function createChartRenderers(theme) {
  const { d, accentColor, accentStroke, barColor, axisColor, gridColor, palette } = theme;
  // €€ Generic single-series renderer €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
  function renderSingleSeries(chartType, data, dataKey, name, color, height = 240, labelKey = "label", tip = null) {
    const TipComp = tip ?? ((props) => <ChartTip {...props} d={d} />);
    const labeledMargin = chartMarginWithLabels();
    const nullCount = data.filter((r) => r[dataKey] == null).length;
    const TopLabel = createTopValueLabel(d, data.length);
    const RightLabel = createRightValueLabel(d, data.length);

    if (chartType === "pie" || chartType === "donut") {
      const RADIAN = Math.PI / 180;
      const pieData = [
        ...data.filter((r) => r[dataKey] != null),
        ...(nullCount > 0 ? [{ [labelKey]: `ðŸ”´ DATABASE GAPS`, [dataKey]: nullCount, _isMissing: true }] : []),
      ];
      const renderLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent, value }) => {
        if (percent < 0.04) return null;
        const r = innerRadius + (outerRadius - innerRadius) * 0.5;
        const x = cx + r * Math.cos(-midAngle * RADIAN);
        const y = cy + r * Math.sin(-midAngle * RADIAN);
        const countText = formatChartValue(value);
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
                  <Cell key={i} fill={entry._isMissing ? (d ? "#ef4444" : "#dc2626") : palette[i % palette.length]}
                    fillOpacity={entry._isMissing ? 0.75 : 1}
                    stroke={entry._isMissing ? (d ? "#7f1d1d" : "#991b1b") : "none"}
                    strokeWidth={entry._isMissing ? 2 : 0} />
                ))}
              </Pie>
              <Tooltip formatter={(v, n, props) => {
                if (props.payload?._isMissing) return [`${v} gap(s) / missing data points`, "Database Gaps"];
                return [Number(v).toLocaleString(), name];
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
              <Tooltip content={(props) => {
                if (!props.active || !props.payload?.length) return null;
                const row = props.payload[0]?.payload;
                return (
                  <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                    <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{row?.[labelKey]}</p>
                    {row?._isNull
                      ? <p style={{ color: "#ef4444" }}><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing / gap - shown as 0)</span></p>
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
      const hbarData = data.map((row) => ({ ...row, [dataKey]: row[dataKey] ?? 0 }));
      const hasNullBars = nullCount > 0;
      return (
        <>
          <ResponsiveContainer width="100%" height={height}>
            <BarChart data={hbarData} layout="vertical" margin={{ top: 4, right: 48, bottom: 4, left: 30 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
              <XAxis type="number" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
              <YAxis type="category" dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={36} />
              <Tooltip content={(props) => {
                if (!props.active || !props.payload?.length) return null;
                const origRow = data.find((r) => r[labelKey] === props.label);
                const isNull = origRow?.[dataKey] == null;
                return (
                  <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                    <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{props.label}</p>
                    {isNull
                      ? <p style={{ color: "#ef4444" }}><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing / gap)</span></p>
                      : <p style={{ color: props.payload[0].fill }}><strong>{Number(props.payload[0].value).toLocaleString()}</strong> {name}</p>
                    }
                  </div>
                );
              }} />
              <Bar dataKey={dataKey} name={name} radius={[0, 3, 3, 0]}>
                <LabelList dataKey={dataKey} content={RightLabel} />
                {hbarData.map((entry, i) => {
                  const isNull = data[i]?.[dataKey] == null;
                  return (
                    <Cell key={i}
                      fill={isNull ? (d ? "rgba(239,68,68,0.65)" : "rgba(220,38,38,0.55)") : color}
                      stroke={isNull ? (d ? "#ef4444" : "#dc2626") : "none"}
                      strokeWidth={isNull ? 2 : 0}
                      strokeDasharray={isNull ? "4 3" : undefined} />
                  );
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          {hasNullBars && (
            <div className="flex items-center justify-center gap-1.5 mt-2 p-2 rounded-lg"
              style={{ backgroundColor: d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.06)", border: `1px solid ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.2)"}` }}>
              <span className="inline-block w-4 h-4 rounded-sm border-2 border-dashed" style={{ backgroundColor: d ? "rgba(239,68,68,0.65)" : "rgba(220,38,38,0.55)", borderColor: d ? "#ef4444" : "#dc2626" }} />
              <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Red bars indicate missing / null data (gap in database)</span>
            </div>
          )}
        </>
      );
    }

    if (chartType === "treemap") {
      const treemapData = data.map((item, i) => ({ ...item, name: item[labelKey] ?? item.label ?? item.name, size: Number(item[dataKey]) || 0, fill: palette[i % palette.length] }));
      return (
        <ResponsiveContainer width="100%" height={height}>
          <Treemap data={treemapData} dataKey="size" nameKey="name" aspectRatio={4 / 3}
            content={<TreemapContent d={d} palette={palette} />}>
            <Tooltip formatter={(v) => [Number(v).toLocaleString(), name]} contentStyle={{ background: d ? "#0f172a" : "#fff", border: `1px solid ${d ? "#334155" : "#e2e8f0"}`, borderRadius: 8, fontSize: 11 }} />
          </Treemap>
        </ResponsiveContainer>
      );
    }

    if (chartType === "scatter") {
      const scatterData = data
        .map((item, i) => ({ x: i, y: Number(item[dataKey]) || 0, label: item[labelKey], isNull: item[dataKey] == null }))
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
              <YAxis type="number" dataKey="y" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
              <ZAxis range={[30, 30]} />
              <Tooltip cursor={{ strokeDasharray: "3 3" }} content={(props) => {
                if (!props.active || !props.payload?.length) return null;
                const pt = props.payload[0].payload;
                return (
                  <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                    <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{pt.label}</p>
                    <p style={{ color }}><strong>{Number(pt.y).toLocaleString()}</strong> {name}</p>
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
              <Tooltip content={(props) => {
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
      <McScrollableChart dataLength={data.length} height={height}>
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
              <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip content={TipComp} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={`url(#${gapGradId})`}
                  stroke={d ? "rgba(239,68,68,0.7)" : "rgba(220,38,38,0.6)"}
                  strokeWidth={1.5} strokeDasharray="4 3" />
              ))}
              <Area type="monotone" dataKey={dataKey} name={name} stroke={color} strokeWidth={2}
                fill={`url(#${gradId})`} dot={{ r: 2 }} activeDot={{ r: 4 }} connectNulls={false}>
                <LabelList dataKey={dataKey} content={TopLabel} />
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
              <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip content={TipComp} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={`url(#${lineGapGradId})`}
                  stroke={d ? "rgba(239,68,68,0.7)" : "rgba(220,38,38,0.6)"}
                  strokeWidth={1.5} strokeDasharray="4 3" />
              ))}
              <Line type="monotone" dataKey={dataKey} name={name} stroke={color} strokeWidth={2}
                dot={{ r: 2 }} activeDot={{ r: 4 }} connectNulls={false}>
                <LabelList dataKey={dataKey} content={TopLabel} />
              </Line>
            </LineChart>
          ))}
          <GapLegendBar count={nullCount} d={d} />
        </>
      );
    }

    // €€ Bar (default) €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
    const barData = data.map((row) => ({ ...row, [dataKey]: row[dataKey] == null ? 0 : row[dataKey] }));
    const hasNullBars = nullCount > 0;
    return (
      <>
        {scrollChart(() => (
          <BarChart data={barData} margin={labeledMargin}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
            <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
            <Tooltip content={(props) => {
              if (!props.active || !props.payload?.length) return null;
              const origRow = data.find((r) => r[labelKey] === props.label);
              const isNull = origRow?.[dataKey] == null;
              return (
                <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                  <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{props.label}</p>
                  {isNull
                    ? <p style={{ color: "#ef4444" }}><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing / gap)</span></p>
                    : <p style={{ color: props.payload[0].fill }}><strong>{Number(props.payload[0].value).toLocaleString()}</strong> {name}</p>
                  }
                </div>
              );
            }} />
            <Bar dataKey={dataKey} name={name} radius={[3, 3, 0, 0]}>
              <LabelList dataKey={dataKey} content={TopLabel} />
              {barData.map((entry, i) => {
                const isNull = data[i]?.[dataKey] == null;
                return (
                  <Cell key={i}
                    fill={isNull ? (d ? "rgba(239,68,68,0.65)" : "rgba(220,38,38,0.55)") : color}
                    stroke={isNull ? (d ? "#ef4444" : "#dc2626") : "none"}
                    strokeWidth={isNull ? 2 : 0}
                    strokeDasharray={isNull ? "4 3" : undefined} />
                );
              })}
            </Bar>
          </BarChart>
        ))}
        {hasNullBars && (
          <div className="flex items-center justify-center gap-1.5 mt-2 p-2 rounded-lg"
            style={{ backgroundColor: d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.06)", border: `1px solid ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,68,0.2)"}` }}>
            <span className="inline-block w-4 h-4 rounded-sm border-2 border-dashed"
              style={{ backgroundColor: d ? "rgba(239,68,68,0.65)" : "rgba(220,38,38,0.55)", borderColor: d ? "#ef4444" : "#dc2626" }} />
            <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Red bars indicate missing / null data (gap in database)</span>
          </div>
        )}
      </>
    );
  }

  // €€ FIX 3: Multi-series renderer with gap overlays on area/line €€€€
  function renderMultiSeries(chartType, data, seriesKeys, seriesNames, colors, height = 260, labelKey = "label") {
    const labeledMargin = chartMarginWithLabels();
    const commonMargin = { top: 4, right: 4, bottom: 0, left: -10 };
    const TopLabel = createTopValueLabel(d, data.length);
    const xInterval = xAxisInterval(data.length);
    const xAxisHeight = data.length > 12 ? 52 : 28;
    const angleOpts = data.length > 12
      ? { angle: -45, textAnchor: "end", height: xAxisHeight }
      : { height: xAxisHeight };
    const scrollChart = (chartBody) => (
      <McScrollableChart dataLength={data.length} height={height}>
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
            <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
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
            <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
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
        <BarChart data={data} margin={chartType === "bar" ? labeledMargin : { ...commonMargin, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
          <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
          <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
          <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
          <Legend wrapperStyle={{ fontSize: 10 }} />
          {seriesKeys.map((key, i) => (
            <Bar key={key} dataKey={key} stackId={stackId} name={seriesNames[i] ?? key} fill={colors[i % colors.length]}>
              {chartType === "bar" && seriesKeys.length === 1 ? (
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
            <AreaChart data={data} margin={{ ...commonMargin, bottom: 0 }}>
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
              <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={`url(#${multiGapGradId})`}
                  stroke={d ? "rgba(239,68,68,0.65)" : "rgba(220,38,38,0.55)"}
                  strokeWidth={1.5} strokeDasharray="4 3" />
              ))}
              {seriesKeys.map((key, i) => (
                <Area key={key} type="monotone" dataKey={key} stackId={stackId}
                  name={seriesNames[i] ?? key} stroke={colors[i % colors.length]} strokeWidth={1.5}
                  fill={`url(#multiAreaGrad_${key})`} dot={false} connectNulls={false} />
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
            <LineChart data={data} margin={{ ...commonMargin, bottom: 0 }}>
              <defs>
                <GapGradientDef id={lineMultiGapId} d={d} />
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={xInterval} minTickGap={8} {...angleOpts} />
              <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} width={42} />
              <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={`url(#${lineMultiGapId})`}
                  stroke={d ? "rgba(239,68,68,0.65)" : "rgba(220,38,38,0.55)"}
                  strokeWidth={1.5} strokeDasharray="4 3" />
              ))}
              {seriesKeys.map((key, i) => (
                <Line key={key} type="monotone" dataKey={key} name={seriesNames[i] ?? key}
                  stroke={colors[i % colors.length]} strokeWidth={1.5} dot={{ r: 2 }} connectNulls={false}>
                  {i === 0 ? <LabelList dataKey={key} content={TopLabel} /> : null}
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
