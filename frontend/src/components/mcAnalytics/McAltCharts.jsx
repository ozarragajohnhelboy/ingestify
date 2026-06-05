import {
  ResponsiveContainer,
  ScatterChart, Scatter,
  Treemap,
  CartesianGrid, Tooltip,
  XAxis, YAxis, ZAxis,
} from "recharts";
// â”€â”€ Matrix/Table chart â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function MatrixChart({ data, labelKey, valueKey, d, height = 220 }) {
  const maxVal = Math.max(...data.map((r) => Number(r[valueKey]) || 0), 1);
  const accent = d ? [56, 189, 248] : [37, 99, 235];
  const totalSum = data.reduce((s, r) => s + (Number(r[valueKey]) || 0), 0);
  return (
    <div className="overflow-auto" style={{ maxHeight: height }}>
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
            const isNull = row[valueKey] == null;
            const val = isNull ? 0 : Number(row[valueKey]) || 0;
            const pct = (val / maxVal) * 100;
            const share = totalSum > 0 ? ((val / totalSum) * 100).toFixed(1) : "0.0";
            return (
              <tr key={i} className={`border-t ${
                isNull
                  ? d ? "border-red-900/40 bg-red-950/20" : "border-red-100 bg-red-50/60"
                  : d ? "border-slate-700/40 hover:bg-slate-700/30" : "border-slate-100 hover:bg-slate-50"
              } transition-colors`}>
                <td className={`px-3 py-1.5 font-medium ${isNull ? (d ? "text-red-400" : "text-red-600") : (d ? "text-slate-300" : "text-slate-700")}`}>
                  {row[labelKey]}
                  {isNull && <span className={`ml-1.5 text-[9px] px-1 py-0.5 rounded font-bold ${d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-600"}`}>MISSING</span>}
                </td>
                <td className={`px-3 py-1.5 text-right font-mono font-semibold ${isNull ? (d ? "text-red-400" : "text-red-500") : (d ? "text-slate-100" : "text-slate-900")}`}>
                  {isNull ? "â€”" : val.toLocaleString()}
                </td>
                <td className="px-3 py-1.5 w-32">
                  {isNull ? (
                    <div className={`h-4 rounded-sm overflow-hidden relative ${d ? "bg-slate-700" : "bg-slate-200"}`}
                      style={{ background: `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.15)"} 0px, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.15)"} 3px, transparent 3px, transparent 8px)` }} />
                  ) : (
                    <div className={`h-4 rounded-sm overflow-hidden ${d ? "bg-slate-700" : "bg-slate-200"}`}>
                      <div className="h-full rounded-sm transition-all" style={{ width: `${pct}%`, backgroundColor: `rgba(${accent[0]},${accent[1]},${accent[2]},0.8)` }} />
                    </div>
                  )}
                </td>
                <td className={`px-3 py-1.5 text-right font-mono text-[11px] ${isNull ? (d ? "text-red-400" : "text-red-500") : (d ? "text-slate-400" : "text-slate-500")}`}>
                  {isNull ? "â€”" : `${share}%`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// â”€â”€ Bubble chart (single series) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function BubbleChart({ data, labelKey, valueKey, color, d, height = 240 }) {
  const maxVal = Math.max(...data.map((r) => Number(r[valueKey]) || 0), 1);
  const scatterData = data
    .map((row, i) => ({
      x: i,
      y: Number(row[valueKey]) || 0,
      z: Math.max(8, Math.sqrt((Number(row[valueKey]) || 0) / maxVal) * 40),
      label: row[labelKey],
      isNull: row[valueKey] == null,
    }))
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
        <YAxis type="number" dataKey="y" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
        <ZAxis type="number" dataKey="z" range={[20, 900]} />
        <Tooltip cursor={{ strokeDasharray: "3 3" }} content={(props) => {
          if (!props.active || !props.payload?.length) return null;
          const pt = props.payload[0].payload;
          return (
            <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
              <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{pt.label}</p>
              <p style={{ color }}><strong>{Number(pt.y).toLocaleString()}</strong> vehicles</p>
            </div>
          );
        }} />
        <Scatter data={scatterData} fill={color} fillOpacity={0.7} />
      </ScatterChart>
    </ResponsiveContainer>
  );
}

// â”€â”€ Inline heatmap (single series) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function InlineHeatmap({ data, labelKey, valueKey, color, d, height = 220 }) {
  const vals = data.map((r) => (r[valueKey] == null ? 0 : Number(r[valueKey]) || 0));
  const maxVal = Math.max(...vals, 1);
  const accent = color
    ? color.startsWith("#")
      ? [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)]
      : [56, 189, 248]
    : [56, 189, 248];
  const cellBg = (val) => {
    const alpha = Math.min(1, 0.08 + (val / maxVal) * 0.92);
    return `rgba(${accent[0]},${accent[1]},${accent[2]},${alpha.toFixed(2)})`;
  };
  const textColor = (val) => {
    const alpha = val / maxVal;
    return alpha > 0.55 ? "#fff" : (d ? "#cbd5e1" : "#334155");
  };
  const perRow = Math.ceil(Math.sqrt(data.length * 1.5));
  const nullCount = data.filter(row => row[valueKey] == null).length;
  return (
    <div style={{ maxHeight: height, overflowY: "auto" }}>
      <div className="flex flex-wrap gap-1 p-1">
        {data.map((row, i) => {
          const isNull = row[valueKey] == null;
          const val = isNull ? 0 : Number(row[valueKey]) || 0;
          return (
            <div
              key={i}
              title={isNull ? `${row[labelKey]}: Missing / No data (gap in database)` : `${row[labelKey]}: ${val.toLocaleString()} vehicles`}
              className="flex flex-col items-center justify-center rounded text-center transition-all cursor-default hover:ring-2"
              style={{
                width: `calc(${100 / perRow}% - 4px)`,
                minWidth: 40,
                padding: "6px 4px",
                background: isNull
                  ? `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.18)"} 0px, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.18)"} 4px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 4px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 9px)`
                  : cellBg(val),
                color: isNull ? (d ? "#f87171" : "#dc2626") : textColor(val),
                border: isNull ? `2px dashed ${d ? "rgba(239,68,68,0.5)" : "rgba(220,38,38,0.4)"}` : "none",
                outlineColor: isNull ? (d ? "#ef4444" : "#dc2626") : (d ? "#3b82f6" : "#2563eb"),
              }}
            >
              <span className="text-[10px] font-bold leading-tight truncate w-full text-center">{row[labelKey]}</span>
              <span className="text-[9px] mt-0.5 opacity-80">{isNull ? "â€”" : val.toLocaleString()}</span>
              {isNull && <span className="text-[8px] mt-0.5 font-bold">GAP</span>}
            </div>
          );
        })}
      </div>
      <div className="flex items-center gap-2 mt-2 px-2 pb-1">
        <span className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>Low</span>
        <div className="flex-1 h-2 rounded-full" style={{ background: `linear-gradient(to right, rgba(${accent.join(",")},0.08), rgba(${accent.join(",")},1))` }} />
        <span className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>High ({maxVal.toLocaleString()})</span>
        <span className="ml-3 flex items-center gap-1.5">
          <span className="inline-block w-4 h-4 rounded-sm border-2 border-dashed" style={{ background: `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.18)"} 0px, ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,38,0.18)"} 3px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 3px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 7px)`, borderColor: `${d ? "rgba(239,68,68,0.5)" : "rgba(220,38,38,0.4)"}` }} />
          <span className={`text-[9px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Missing ({nullCount})</span>
        </span>
      </div>
    </div>
  );
}

// â”€â”€ Multi-series data table â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function MatrixMultiChart({ data, labelKey, seriesKeys, seriesNames, colors, d, height = 300 }) {
  const totals = seriesKeys.map((key) => data.reduce((s, row) => s + (Number(row[key]) || 0), 0));
  const grandTotal = totals.reduce((s, v) => s + v, 0);
  return (
    <div className="overflow-auto" style={{ maxHeight: height }}>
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

// â”€â”€ Multi-series heatmap â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function MultiHeatmap({ data, labelKey, seriesKeys, seriesNames, colors, d, height = 300 }) {
  const allVals = data.flatMap((row) => seriesKeys.map((k) => Number(row[k]) || 0));
  const maxVal = Math.max(...allVals, 1);
  const cellBg = (val) => {
    if (val === 0) return d ? "rgba(30,41,59,0.3)" : "rgba(241,245,249,0.6)";
    const ratio = Math.min(1, val / maxVal);
    if (ratio < 0.5) {
      const t = ratio * 2;
      const r = Math.round(34 + (255 - 34) * t);
      const g = Math.round(197 + (193 - 197) * t);
      const b = Math.round(94 + (61 - 94) * t);
      return `rgba(${r},${g},${b},0.8)`;
    } else {
      const t = (ratio - 0.5) * 2;
      const r = 255;
      const g = Math.round(193 - (193 - 59) * t);
      const b = Math.round(61 - (61 - 13) * t);
      return `rgba(${r},${g},${b},0.9)`;
    }
  };
  const textColor = (val) => {
    const alpha = val / maxVal;
    return alpha > 0.5 ? "#fff" : (d ? "#cbd5e1" : "#475569");
  };
  return (
    <div className="overflow-auto" style={{ maxHeight: height }}>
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
                const val = Number(row[key]) || 0;
                const isNull = row[key] == null;
                return (
                  <td key={key} className="px-1 py-0.5">
                    <div
                      title={isNull ? `${row[labelKey]} / ${key}: Missing / Gap` : `${row[labelKey]} / ${key}: ${val.toLocaleString()}`}
                      className="rounded text-center text-[10px] font-semibold py-1 border"
                      style={{
                        background: isNull ? `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 0px, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 4px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 4px, ${d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.05)"} 8px)` : cellBg(val),
                        color: isNull ? (d ? "#f87171" : "#dc2626") : textColor(val),
                        borderColor: isNull ? (d ? "#ef4444" : "#dc2626") : "transparent",
                        borderWidth: isNull ? "2px" : "1px",
                      }}
                    >
                      {isNull ? "GAP" : (val > 0 ? val.toLocaleString() : "â€”")}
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
        <div className="flex-1 h-2.5 rounded-full" style={{ background: "linear-gradient(to right, rgba(34,197,94,0.8), rgba(255,193,61,0.8), rgba(239,68,68,0.9))" }} />
        <span className={`text-[9px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>High (Red) - {maxVal.toLocaleString()}</span>
        <span className="ml-2 inline-block w-4 h-4 rounded-sm border-2 border-dashed" style={{ background: `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 0px, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 3px, transparent 3px, transparent 6px)`, borderColor: d ? "#ef4444" : "#dc2626" }} />
        <span className={`text-[9px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Missing</span>
      </div>
    </div>
  );
}

// â”€â”€ Treemap custom content â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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
