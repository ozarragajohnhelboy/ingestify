import {
  ResponsiveContainer,
  ScatterChart, Scatter,
  Treemap,
  CartesianGrid, Tooltip,
  XAxis, YAxis, ZAxis,
} from "recharts";
import { chartScrollClass } from "./McChartPrimitives.jsx";
import {
  chartValueExtents,
  chartYAxisDomain,
  finiteChartValue,
  heatCellColor,
  HEAT_GRADIENT_LEGEND,
  isNegativeChartValue,
  isNullChartValue,
} from "./utils.js";
// €€ Matrix/Table chart €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
export function MatrixChart({ data, labelKey, valueKey, d, height = 220 }) {
  const { min, max, absMax } = chartValueExtents(data, valueKey);
  const maxVal = Math.max(max, 1);
  const accent = d ? [56, 189, 248] : [37, 99, 235];
  const negativeAccent = d ? [236, 72, 153] : [219, 39, 119];
  const totalSum = data.reduce((s, r) => s + finiteChartValue(r[valueKey], 0), 0);
  return (
    <div className={`overflow-auto ${chartScrollClass(d)}`} style={{ maxHeight: height }}>
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr className={d ? "bg-slate-700/60" : "bg-slate-100"}>
            <th className={`px-3 py-1.5 text-left font-bold uppercase tracking-wider text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>{labelKey === "label" ? "Period" : labelKey}</th>
            <th className={`px-3 py-1.5 text-right font-bold uppercase tracking-wider text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>Count</th>
            <th className={`px-3 py-1.5 text-left font-bold uppercase tracking-wider text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>Distribution</th>
            <th className={`px-3 py-1.5 text-right font-bold uppercase tracking-wider text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>% Share</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row, i) => {
            const isNull = isNullChartValue(row[valueKey]);
            const isNegative = isNegativeChartValue(row[valueKey]);
            const val = isNull ? 0 : finiteChartValue(row[valueKey], 0);
            const pct = (Math.abs(val) / Math.max(absMax, 1)) * 100;
            const share = totalSum !== 0 ? ((val / totalSum) * 100).toFixed(1) : "0.0";
            const barAccent = isNegative ? negativeAccent : accent;
            return (
              <tr key={i} className={`border-t ${
                isNull
                  ? d ? "border-red-900/40 bg-red-950/20" : "border-red-100 bg-red-50/60"
                  : isNegative
                    ? d ? "border-pink-900/30 bg-pink-950/10" : "border-pink-100 bg-pink-50/40"
                  : d ? "border-slate-700/40 hover:bg-slate-700/30" : "border-slate-100 hover:bg-slate-50"
              } transition-colors`}>
                <td className={`px-3 py-1.5 font-medium ${isNull ? (d ? "text-red-400" : "text-red-600") : isNegative ? (d ? "text-pink-300" : "text-pink-700") : (d ? "text-slate-300" : "text-slate-700")}`}>
                  {row[labelKey]}
                  {isNull && <span className={`ml-1.5 text-[9px] px-1 py-0.5 rounded font-bold ${d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-600"}`}>MISSING</span>}
                  {isNegative && <span className={`ml-1.5 text-[9px] px-1 py-0.5 rounded font-bold ${d ? "bg-pink-500/20 text-pink-300" : "bg-pink-100 text-pink-700"}`}>NEG</span>}
                </td>
                <td className={`px-3 py-1.5 text-right font-mono font-semibold ${isNull ? (d ? "text-red-400" : "text-red-500") : isNegative ? (d ? "text-pink-300" : "text-pink-700") : (d ? "text-slate-100" : "text-slate-900")}`}>
                  {isNull ? "—" : val.toLocaleString()}
                </td>
                <td className="px-3 py-1.5 w-32">
                  {isNull ? (
                    <div className={`h-4 rounded-sm overflow-hidden relative ${d ? "bg-slate-700" : "bg-slate-200"}`}
                      style={{ background: `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.15)"} 0px, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.15)"} 3px, transparent 3px, transparent 8px)` }} />
                  ) : (
                    <div className={`h-4 rounded-sm overflow-hidden ${d ? "bg-slate-700" : "bg-slate-200"}`}>
                      <div className="h-full rounded-sm transition-all" style={{ width: `${pct}%`, backgroundColor: `rgba(${barAccent[0]},${barAccent[1]},${barAccent[2]},0.8)` }} />
                    </div>
                  )}
                </td>
                <td className={`px-3 py-1.5 text-right font-mono text-[11px] ${isNull ? (d ? "text-red-400" : "text-red-500") : isNegative ? (d ? "text-pink-300" : "text-pink-600") : (d ? "text-slate-400" : "text-slate-500")}`}>
                  {isNull ? "—" : `${share}%`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// €€ Bubble chart (single series) €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
export function BubbleChart({ data, labelKey, valueKey, color, d, height = 240 }) {
  const { absMax } = chartValueExtents(data, valueKey);
  const maxVal = Math.max(absMax, 1);
  const yDomain = chartYAxisDomain(data, valueKey);
  const scatterData = data
    .map((row, i) => {
      const raw = finiteChartValue(row[valueKey], 0);
      return {
        x: i,
        y: raw,
        z: Math.max(8, Math.sqrt(Math.abs(raw) / maxVal) * 40),
        label: row[labelKey],
        isNull: isNullChartValue(row[valueKey]),
        isNegative: isNegativeChartValue(row[valueKey]),
      };
    })
    .filter((pt) => !pt.isNull);
  const axisColor = d ? "#64748b" : "#94a3b8";
  const gridColor = d ? "rgba(71,85,105,0.2)" : "rgba(148,163,184,0.15)";
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ScatterChart margin={{ top: 8, right: 16, bottom: 0, left: -10 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
        <XAxis type="number" dataKey="x" tickFormatter={(v) => data[v]?.[labelKey] ?? v}
          tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false}
          interval={Math.max(0, Math.floor(data.length / 10))} />
        <YAxis type="number" dataKey="y" domain={yDomain} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
        <ZAxis type="number" dataKey="z" range={[20, 900]} />
        <Tooltip cursor={{ strokeDasharray: "3 3" }} content={(props) => {
          if (!props.active || !props.payload?.length) return null;
          const pt = props.payload[0].payload;
          return (
            <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
              <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{pt.label}</p>
              <p style={{ color: pt.isNegative ? (d ? "#ec4899" : "#db2777") : color }}><strong>{Number(pt.y).toLocaleString()}</strong> vehicles</p>
            </div>
          );
        }} />
        <Scatter data={scatterData} fill={color} fillOpacity={0.7} />
      </ScatterChart>
    </ResponsiveContainer>
  );
}

// €€ Inline heatmap (single series) €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
export function InlineHeatmap({ data, labelKey, valueKey, color, d, height = 220 }) {
  const { min, max } = chartValueExtents(data, valueKey);
  const maxVal = Math.max(max, 1);
  const minVal = Math.min(min, 0);
  const cellBg = (val) => heatCellColor(val, maxVal, minVal) ?? (d ? "rgba(30,41,59,0.3)" : "rgba(241,245,249,0.6)");
  const heatTextColor = (val, isNull, isNegative) => {
    if (isNull) return d ? "#f87171" : "#dc2626";
    if (isNegative) return "#1e293b";
    if (val === 0) return d ? "#ffffff" : "#1e293b";
    return "#1e293b";
  };
  const perRow = Math.ceil(Math.sqrt(data.length * 1.5));
  const nullCount = data.filter(row => row[valueKey] == null).length;
  return (
    <div className={chartScrollClass(d)} style={{ maxHeight: height, overflowY: "auto" }}>
      <div className="flex flex-wrap gap-1 p-1">
        {data.map((row, i) => {
          const isNull = isNullChartValue(row[valueKey]);
          const isNegative = isNegativeChartValue(row[valueKey]);
          const val = isNull ? 0 : finiteChartValue(row[valueKey], 0);
          return (
            <div
              key={i}
              title={isNull
                ? `${row[labelKey]}: Missing / No data (gap in database)`
                : `${row[labelKey]}: ${val.toLocaleString()} vehicles${isNegative ? " (negative)" : ""}`}
              className="flex flex-col items-center justify-center rounded text-center transition-all cursor-default hover:ring-2"
              style={{
                width: `calc(${100 / perRow}% - 4px)`,
                minWidth: 40,
                padding: "6px 4px",
                background: isNull
                  ? `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.18)"} 0px, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.18)"} 4px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 4px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 9px)`
                  : cellBg(val),
                color: heatTextColor(val, isNull, isNegative),
                border: isNull
                  ? `2px dashed ${d ? "rgba(239,68,68,0.5)" : "rgba(220,38,38,0.4)"}`
                  : isNegative
                    ? `2px solid ${d ? "#ec4899" : "#db2777"}`
                    : "none",
                outlineColor: isNull ? (d ? "#ef4444" : "#dc2626") : isNegative ? (d ? "#ec4899" : "#db2777") : (d ? "#3b82f6" : "#2563eb"),
              }}
            >
              <span className="text-[10px] font-bold leading-tight truncate w-full text-center">{row[labelKey]}</span>
              <span className="text-[9px] mt-0.5">{isNull ? "—" : val.toLocaleString()}</span>
              {isNull && <span className="text-[8px] mt-0.5 font-bold">GAP</span>}
              {isNegative && <span className="text-[8px] mt-0.5 font-bold">NEG</span>}
            </div>
          );
        })}
      </div>
      <div className="flex items-center gap-2 mt-2 px-2 pb-1">
        <span className={`text-[9px] font-semibold ${d ? "text-green-400" : "text-green-600"}`}>Low (Green)</span>
        <div className="flex-1 h-2 rounded-full" style={{ background: HEAT_GRADIENT_LEGEND }} />
        <span className={`text-[9px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>High (Red) - {maxVal.toLocaleString()}</span>
        <span className="ml-3 flex items-center gap-1.5">
          <span className="inline-block w-4 h-4 rounded-sm border-2 border-dashed" style={{ background: `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.18)"} 0px, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.18)"} 3px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 3px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 7px)`, borderColor: `${d ? "rgba(239,68,68,0.5)" : "rgba(220,38,38,0.4)"}` }} />
          <span className={`text-[9px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Missing ({nullCount})</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-4 h-4 rounded-sm" style={{ backgroundColor: d ? "#ec4899" : "#db2777" }} />
          <span className={`text-[9px] font-semibold ${d ? "text-pink-400" : "text-pink-600"}`}>Negative</span>
        </span>
      </div>
    </div>
  );
}

// €€ Multi-series data table €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
export function MatrixMultiChart({ data, labelKey, seriesKeys, seriesNames, colors, d, height = 300 }) {
  const totals = seriesKeys.map((key) => data.reduce((s, row) => s + (Number(row[key]) || 0), 0));
  const grandTotal = totals.reduce((s, v) => s + v, 0);
  return (
    <div className={`overflow-auto ${chartScrollClass(d)}`} style={{ maxHeight: height }}>
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr className={d ? "bg-slate-700/60" : "bg-slate-100"}>
            <th className={`px-3 py-1.5 text-left font-bold uppercase tracking-wider text-[10px] sticky left-0 z-10 ${d ? "text-slate-400 bg-slate-700/60" : "text-slate-500 bg-slate-100"}`}>Period</th>
            {seriesKeys.map((key, i) => (
              <th key={key} className={`px-3 py-1.5 text-right font-bold uppercase tracking-wider text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`} style={{ color: colors[i % colors.length] }}>
                {seriesNames[i] ?? key}
              </th>
            ))}
            <th className={`px-3 py-1.5 text-right font-bold uppercase tracking-wider text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>Total</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row, i) => {
            const rowTotal = seriesKeys.reduce((s, k) => s + (Number(row[k]) || 0), 0);
            return (
              <tr key={i} className={`border-t ${d ? "border-slate-700/40 hover:bg-slate-700/30" : "border-slate-100 hover:bg-slate-50"} transition-colors`}>
                <td className={`px-3 py-1.5 font-medium sticky left-0 ${d ? "text-slate-300 bg-slate-800/50" : "text-slate-700 bg-white"}`}>{row[labelKey]}</td>
                {seriesKeys.map((key, ki) => (
                  <td key={key} className={`px-3 py-1.5 text-right font-mono text-[11px] ${d ? "text-slate-200" : "text-slate-800"}`}>
                    {(Number(row[key]) || 0).toLocaleString()}
                  </td>
                ))}
                <td className={`px-3 py-1.5 text-right font-mono font-semibold ${d ? "text-slate-100" : "text-slate-900"}`}>{rowTotal.toLocaleString()}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className={`border-t-2 ${d ? "border-slate-600 bg-slate-700/40" : "border-slate-300 bg-slate-100"}`}>
            <td className={`px-3 py-1.5 font-bold text-[11px] ${d ? "text-slate-300" : "text-slate-700"}`}>Total</td>
            {totals.map((t, i) => (
              <td key={i} className={`px-3 py-1.5 text-right font-mono font-bold text-[11px] ${d ? "text-slate-100" : "text-slate-900"}`}>{t.toLocaleString()}</td>
            ))}
            <td className={`px-3 py-1.5 text-right font-mono font-bold text-[11px] ${d ? "text-sky-300" : "text-blue-700"}`}>{grandTotal.toLocaleString()}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// €€ Multi-series heatmap €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
export function MultiHeatmap({ data, labelKey, seriesKeys, seriesNames, colors, d, height = 300 }) {
  const allVals = data.flatMap((row) => seriesKeys.map((k) => finiteChartValue(row[k], 0)));
  const maxVal = Math.max(...allVals.map((v) => (v > 0 ? v : 0)), 1);
  const minVal = Math.min(...allVals.map((v) => (v < 0 ? v : 0)), 0);
  const cellBg = (val) => {
    if (val === 0) return d ? "rgba(30,41,59,0.3)" : "rgba(241,245,249,0.6)";
    return heatCellColor(val, maxVal, minVal) ?? (d ? "rgba(30,41,59,0.3)" : "rgba(241,245,249,0.6)");
  };
  const textColor = (val, isNull, isNegative) => {
    if (isNull) return d ? "#f87171" : "#dc2626";
    if (isNegative) return "#1e293b";
    if (val === 0) return d ? "#ffffff" : "#1e293b";
    return "#1e293b";
  };
  return (
    <div className={`overflow-auto ${chartScrollClass(d)}`} style={{ maxHeight: height }}>
      <table className="text-xs border-collapse w-full">
        <thead>
          <tr className={d ? "bg-slate-700/60" : "bg-slate-100"}>
            <th className={`px-3 py-1.5 text-left font-bold uppercase tracking-wider text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>Period</th>
            {seriesKeys.map((key, i) => (
              <th key={key} className="px-2 py-1.5 text-center font-bold text-[10px] min-w-[44px]" style={{ color: colors[i % colors.length] }}>
                {seriesNames[i] ?? key}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row, i) => (
            <tr key={i} className={`border-t ${d ? "border-slate-700/30" : "border-slate-100"}`}>
              <td className={`px-3 py-1 font-medium ${d ? "text-slate-300" : "text-slate-700"}`}>{row[labelKey]}</td>
              {seriesKeys.map((key) => {
                const isNull = isNullChartValue(row[key]);
                const isNegative = isNegativeChartValue(row[key]);
                const val = isNull ? 0 : finiteChartValue(row[key], 0);
                return (
                  <td key={key} className="px-1 py-0.5">
                    <div
                      title={isNull
                        ? `${row[labelKey]} / ${key}: Missing / Gap`
                        : `${row[labelKey]} / ${key}: ${val.toLocaleString()}${isNegative ? " (negative)" : ""}`}
                      className="rounded text-center text-[10px] font-semibold py-1 border"
                      style={{
                        background: isNull ? `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 0px, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 4px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 4px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 8px)` : cellBg(val),
                        color: textColor(val, isNull, isNegative),
                        borderColor: isNull ? (d ? "#ef4444" : "#dc2626") : isNegative ? (d ? "#ec4899" : "#db2777") : "transparent",
                        borderWidth: isNull || isNegative ? "2px" : "1px",
                      }}
                    >
                      {isNull ? "GAP" : val.toLocaleString()}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-2 mt-2 px-2 pb-1">
        <span className={`text-[9px] font-semibold ${d ? "text-green-400" : "text-green-600"}`}>Low (Green)</span>
        <div className="flex-1 h-2.5 rounded-full" style={{ background: HEAT_GRADIENT_LEGEND }} />
        <span className={`text-[9px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>High (Red) - {maxVal.toLocaleString()}</span>
        <span className="ml-2 inline-block w-4 h-4 rounded-sm border-2 border-dashed" style={{ background: `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 0px, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 3px, transparent 3px, transparent 6px)`, borderColor: d ? "#ef4444" : "#dc2626" }} />
        <span className={`text-[9px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Missing</span>
        <span className="inline-block w-4 h-4 rounded-sm" style={{ backgroundColor: d ? "#ec4899" : "#db2777" }} />
        <span className={`text-[9px] font-semibold ${d ? "text-pink-400" : "text-pink-600"}`}>Negative</span>
      </div>
    </div>
  );
}

// €€ Treemap custom content €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€
export function TreemapContent({ x, y, width, height, name, value, depth, index, d, palette }) {
  if (width < 20 || height < 20) return null;
  const color = palette[index % palette.length];
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} fill={color} fillOpacity={0.82} stroke={d ? "#1e293b" : "#fff"} strokeWidth={2} rx={3} />
      {width > 40 && height > 28 && (
        <>
          <text x={x + 6} y={y + 15} fill="#fff" fontSize={10} fontWeight="bold" style={{ pointerEvents: "none" }}>{name}</text>
          {height > 42 && (
            <text x={x + 6} y={y + 27} fill="rgba(255,255,255,0.8)" fontSize={9} style={{ pointerEvents: "none" }}>{Number(value).toLocaleString()}</text>
          )}
        </>
      )}
    </g>
  );
}
