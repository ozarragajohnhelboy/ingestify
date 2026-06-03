import { useMemo, useState } from "react";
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
} from "recharts";

const FHWA_NAMES = [
  "Motorcycles", "Passenger Cars", "Pickups & Vans", "Buses",
  "2-Axle Trucks", "3-Axle Trucks", "4-Axle Trucks",
  "5-Axle Single", "5-Axle Multi", "6-Axle Multi",
  "7-Axle", "8-Axle", "9+ Axle",
];
const ALL_FHWA_CLASSES = Array.from({ length: 13 }, (_, i) => `FHWA${i + 1}`);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// ── Chart type definitions per chart key ─────────────────────────────────────
const CHART_OPTIONS = {
  volumeOverTime: [
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "stackedArea",label: "Stacked Area",icon: "◭" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "waterfall",  label: "Waterfall",   icon: "⬇" },
    { value: "hbar",       label: "H. Bar",      icon: "≡" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrix",     label: "Table",       icon: "⊞" },
  ],
  hourlyDistribution: [
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "pie",        label: "Pie",         icon: "◔" },
    { value: "donut",      label: "Donut",       icon: "◎" },
    { value: "hbar",       label: "H. Bar",      icon: "≡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrix",     label: "Table",       icon: "⊞" },
  ],
  classDistribution: [
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "hbar",       label: "H. Bar",      icon: "≡" },
    { value: "pie",        label: "Pie",         icon: "◔" },
    { value: "donut",      label: "Donut",       icon: "◎" },
    { value: "treemap",    label: "Treemap",     icon: "⊟" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrix",     label: "Table",       icon: "⊞" },
  ],
  dayOfWeek: [
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "pie",        label: "Pie",         icon: "◔" },
    { value: "donut",      label: "Donut",       icon: "◎" },
    { value: "hbar",       label: "H. Bar",      icon: "≡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrix",     label: "Table",       icon: "⊞" },
  ],
  classInterval: [
    { value: "stackedBar", label: "Stacked Bar", icon: "▩" },
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "stackedArea",label: "Stacked Area",icon: "◭" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrixMulti",label: "Table",       icon: "⊞" },
  ],
  dirComparison: [
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "stackedBar", label: "Stacked Bar", icon: "▩" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "pie",        label: "Pie",         icon: "◔" },
    { value: "donut",      label: "Donut",       icon: "◎" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrixMulti",label: "Table",       icon: "⊞" },
  ],
};

const CLASS_PALETTE_DARK  = ["#60a5fa","#34d399","#f59e0b","#a78bfa","#fb7185","#94a3b8","#22d3ee","#f472b6","#facc15","#4ade80","#c084fc","#f87171","#2dd4bf"];
const CLASS_PALETTE_LIGHT = ["#2563eb","#059669","#d97706","#7c3aed","#e11d48","#475569","#0891b2","#be185d","#ca8a04","#16a34a","#9333ea","#dc2626","#0f766e"];

function fmtTs(ts) {
  if (!ts) return "—";
  return String(ts)
    .replace("T", " ")
    .replace(/\+\d{2}:\d{2}$/, "")
    .replace(/Z$/, "")
    .trim();
}

function fmtHour(h) {
  if (h === 0) return "12am";
  if (h === 12) return "12pm";
  return h < 12 ? `${h}am` : `${h - 12}pm`;
}

function inferMovementConfigFromFileName(fileName) {
  const safe = String(fileName || "").trim();
  if (!safe) return { hasBound: false, movementOptions: [] };
  const stem = safe.replace(/\.[^/.]+$/, "");
  const parts = stem.split(/[\s_-]+/).filter(Boolean);
  const token = (parts[1] || "").toUpperCase();
  const match = token.match(/^([NSEW])B?\d*$/);
  if (!match) return { hasBound: false, movementOptions: [] };
  const bound = match[1];
  if (bound === "N" || bound === "S") return { hasBound: true, movementOptions: ["NT", "ST"] };
  if (bound === "E" || bound === "W") return { hasBound: true, movementOptions: ["ET", "WT"] };
  return { hasBound: false, movementOptions: [] };
}

function detectSuddenShifts(series) {
  if (!Array.isArray(series) || series.length < 3) {
    return {
      rises: [],
      drops: [],
      anomalies: [],
      data: Array.isArray(series) ? series : [],
      thresholds: {},
    };
  }
  const counts = series.map((d) => Number(d.count) || 0);
  const sorted = [...counts].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
  const deviations = counts.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = deviations.length % 2 === 0
    ? (deviations[mid - 1] + deviations[mid]) / 2
    : deviations[mid];
  const madScaled = mad * 1.4826;
  const spikeThreshold = Math.max(median + 3.5 * madScaled, 10);
  const dropThreshold  = Math.max(0, median - 3.5 * madScaled);
  const nonZeroCount = counts.filter((v) => v > 0).length;
  const sigmaCheckEnabled = nonZeroCount >= 6;
  const anomalies = [];
  const rises = [];
  const drops = [];
  for (let i = 1; i < series.length; i++) {
    const curr = Number(series[i].count) || 0;
    const prev = Number(series[i - 1].count) || 0;
    const rawDiff = curr - prev;
    if (curr === prev) continue;
    if (prev < 10 && curr < 10 && Math.abs(rawDiff) < 8) continue;
    const next = i + 1 < series.length ? (Number(series[i + 1].count) || 0) : null;
    const neighborAvg = next !== null ? (prev + next) / 2 : prev;
    const contextDiff = curr - neighborAvg;
    if (Math.abs(contextDiff) < 5) continue;
    const pctChange = neighborAvg > 5 ? (contextDiff / neighborAvg) * 100 : 0;
    const absoluteDiff = Math.abs(contextDiff);
    const downwardTrend = next !== null && next < curr && curr < prev;
    const upwardTrend = next !== null && next > curr && curr > prev;
    const meaningfulChange = absoluteDiff > Math.max(10, median * 0.5);
    const useSigma = sigmaCheckEnabled && nonZeroCount >= 12;
    const isRise =
      !downwardTrend &&
      meaningfulChange &&
      (pctChange > 100 || (useSigma && curr > spikeThreshold)) &&
      curr > median * 1.5;
    const isDrop =
      !upwardTrend &&
      meaningfulChange &&
      (pctChange < -60 || (useSigma && curr < dropThreshold)) &&
      neighborAvg > median * 1.1;
    if (isRise) {
      const item = { index: i, label: series[i].label, type: "spike", value: curr, change: rawDiff, pctChange: Math.round(pctChange) };
      rises.push(item); anomalies.push(item);
    } else if (isDrop) {
      const item = { index: i, label: series[i].label, type: "drop", value: curr, change: rawDiff, pctChange: Math.round(pctChange) };
      drops.push(item); anomalies.push(item);
    }
  }
  return {
    rises, drops, anomalies,
    data: series.map((d, i) => ({ ...d, isAnomaly: anomalies.some((a) => a.index === i) })),
    thresholds: { median, mad, madScaled, spikeThreshold, dropThreshold, sigmaCheckEnabled, nonZeroCount },
  };
}

// ── FIX 1: Improved buildGapSpans ─────────────────────────────────────────────
// For each null run, x1 = the label of the last non-null point before the gap
// (or the null itself if it starts at index 0), and x2 = the label of the first
// non-null point after the gap (or the null itself if the gap runs to the end).
// This ensures ReferenceArea always has non-zero width regardless of position.
function buildGapSpans(data, labelKey = "label", dataKey = "count") {
  const spans = [];
  let gapStart = null; // index where current gap begins

  for (let i = 0; i < data.length; i++) {
    const isNull = data[i][dataKey] == null;

    if (isNull && gapStart === null) {
      gapStart = i;
    }

    if (!isNull && gapStart !== null) {
      // Gap ended at i-1; anchor left at prev non-null (or gap start if at index 0)
      const x1 = gapStart > 0 ? data[gapStart - 1][labelKey] : data[gapStart][labelKey];
      const x2 = data[i][labelKey]; // first non-null after gap
      spans.push({ x1, x2 });
      gapStart = null;
    }
  }

  // Gap runs to the very end of the data array
  if (gapStart !== null) {
    const x1 = gapStart > 0 ? data[gapStart - 1][labelKey] : data[gapStart][labelKey];
    const x2 = data[data.length - 1][labelKey];
    // Only push if x1 !== x2 (avoid zero-width area at last point)
    if (x1 !== x2) {
      spans.push({ x1, x2 });
    } else if (data.length >= 2) {
      // Fallback: use the second-to-last label so the area has visible width
      spans.push({ x1: data[data.length - 2][labelKey], x2 });
    }
  }

  return spans;
}

// ── FIX 2: Reusable GapLegend component ──────────────────────────────────────
function GapBadge({ count, d }) {
  if (!count) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
      d ? "bg-red-900/30 border-red-700/50 text-red-300" : "bg-red-50 border-red-200 text-red-600"
    }`}>
      <span className="inline-block w-3 h-3 rounded-sm border border-dashed shrink-0"
        style={{
          borderColor: d ? "#ef4444" : "#dc2626",
          background: `repeating-linear-gradient(45deg,${d?"rgba(239,68,68,0.35)":"rgba(220,38,38,0.2)"} 0px,${d?"rgba(239,68,68,0.35)":"rgba(220,38,38,0.2)"} 2px,transparent 2px,transparent 5px)`,
        }} />
      {count} gap{count > 1 ? "s" : ""}
    </span>
  );
}

function GapLegendBar({ count, d }) {
  if (!count) return null;
  return (
    <div className={`flex items-center gap-2 mt-2.5 px-3 py-2 rounded-lg ${
      d ? "bg-red-950/30 border border-red-800/40" : "bg-red-50 border border-red-200"
    }`}>
      <div className="w-5 h-4 rounded-sm border-2 border-dashed shrink-0" style={{
        borderColor: d ? "#ef4444" : "#dc2626",
        background: `repeating-linear-gradient(45deg,${d?"rgba(239,68,68,0.3)":"rgba(220,38,38,0.15)"} 0px,${d?"rgba(239,68,68,0.3)":"rgba(220,38,38,0.15)"} 3px,transparent 3px,transparent 7px)`,
      }} />
      <span className={`text-[11px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>
        ⚠ {count} missing interval{count > 1 ? "s" : ""} — red shaded areas indicate data gaps in the database
      </span>
    </div>
  );
}

// ── ChartTypeDropdown ─────────────────────────────────────────────────────────
function ChartTypeDropdown({ chartKey, value, onChange, d }) {
  const options = CHART_OPTIONS[chartKey] ?? [];
  return (
    <div className="relative shrink-0">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`
          appearance-none text-[11px] font-semibold pl-2 pr-6 py-1 rounded-lg border
          cursor-pointer outline-none transition-all
          ${d
            ? "bg-slate-700/80 border-slate-600 text-slate-200 hover:border-sky-500/60 focus:border-sky-500/80"
            : "bg-white border-slate-300 text-slate-700 hover:border-blue-400 focus:border-blue-500"
          }
        `}
        style={{ backgroundImage: "none" }}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.icon} {opt.label}
          </option>
        ))}
      </select>
      <span className={`pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[8px] ${d ? "text-slate-400" : "text-slate-400"}`}>
        ▾
      </span>
    </div>
  );
}

function StatCard({ label, value, sub, d }) {
  return (
    <div className={`rounded-xl border px-4 py-3 ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
      <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 ${d ? "text-slate-500" : "text-slate-400"}`}>{label}</p>
      <p className={`text-sm font-bold leading-tight truncate ${d ? "text-slate-100" : "text-slate-900"}`}>{value}</p>
      {sub && <p className={`text-[11px] mt-0.5 truncate ${d ? "text-slate-400" : "text-slate-500"}`}>{sub}</p>}
    </div>
  );
}

function ChartTip({ active, payload, label, d }) {
  if (!active || !payload?.length) return null;
  const visible = payload.filter(p => p.name !== "_nullIndicator");
  if (!visible.length) return null;
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 max-w-[200px] truncate ${d ? "text-slate-300" : "text-slate-600"}`}>{label}</p>
      {visible.map((p, i) => (
        <p key={i} style={{ color: p.value == null ? "#ef4444" : p.color }}>
          {p.value == null
            ? <><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing)</span></>
            : <><strong>{Number(p.value).toLocaleString()}</strong> {p.name}</>
          }
        </p>
      ))}
    </div>
  );
}

function ClassTip({ active, payload, label, d, totalCount = 0 }) {
  if (!active || !payload?.length) return null;
  const num = parseInt((label ?? "").replace("C", ""), 10);
  const value = Number(payload[0].value) || 0;
  const pct = totalCount > 0 ? (value / totalCount) * 100 : 0;
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>
        FHWA {num} — {FHWA_NAMES[num - 1] ?? label}
      </p>
      <p style={{ color: payload[0].color }}>
        <strong>{value.toLocaleString()}</strong> vehicles
      </p>
      <p className={`text-[10px] mt-0.5 ${d ? "text-slate-400" : "text-slate-500"}`}>
        {pct.toFixed(1)}% of all class counts
      </p>
    </div>
  );
}

// ── Matrix/Table chart ────────────────────────────────────────────────────────
function MatrixChart({ data, labelKey, valueKey, d, height = 220 }) {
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
                  {isNull ? "—" : val.toLocaleString()}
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

// ── Bubble chart (single series) ─────────────────────────────────────────────
function BubbleChart({ data, labelKey, valueKey, color, d, height = 240 }) {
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

// ── Inline heatmap (single series) ───────────────────────────────────────────
function InlineHeatmap({ data, labelKey, valueKey, color, d, height = 220 }) {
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
              <span className="text-[9px] mt-0.5 opacity-80">{isNull ? "—" : val.toLocaleString()}</span>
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

// ── Multi-series data table ───────────────────────────────────────────────────
function MatrixMultiChart({ data, labelKey, seriesKeys, seriesNames, colors, d, height = 300 }) {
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

// ── Multi-series heatmap ──────────────────────────────────────────────────────
function MultiHeatmap({ data, labelKey, seriesKeys, seriesNames, colors, d, height = 300 }) {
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
                      {isNull ? "GAP" : (val > 0 ? val.toLocaleString() : "—")}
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

// ── Treemap custom content ────────────────────────────────────────────────────
function TreemapContent({ x, y, width, height, name, value, depth, index, d, palette }) {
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

// ── Waterfall helpers ─────────────────────────────────────────────────────────
function buildWaterfallData(data) {
  let running = 0;
  return data.map((d) => {
    const val = Number(d.count) || 0;
    const base = running;
    running += val;
    return { ...d, base, value: val, total: running, isNeg: val < 0 };
  });
}

// ── Gap gradient defs shared across chart types ───────────────────────────────
// Returns a unique gradientId so multiple charts on screen don't collide.
function GapGradientDef({ id, d: dark }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={dark ? "#ef4444" : "#dc2626"} stopOpacity={0.38} />
      <stop offset="100%" stopColor={dark ? "#ef4444" : "#dc2626"} stopOpacity={0.08} />
    </linearGradient>
  );
}

// ── McAnalytics main component ────────────────────────────────────────────────
export default function McAnalytics({ analyticsRows, d }) {
  const [fileId, setFileId] = useState(() => analyticsRows[0]?.id ?? null);
  const [movement, setMovement] = useState("all");
  const [lane, setLane] = useState("all");
  const [classType, setClassType] = useState("all");
  const [direction, setDirection] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");
  const [chartTab, setChartTab] = useState("overview");
  const [hourRange, setHourRange] = useState({ start: 0, end: 23 });
  const [showFilters, setShowFilters] = useState(false);

  const [chartTypes, setChartTypes] = useState({
    volumeOverTime:     "area",
    hourlyDistribution: "bar",
    classDistribution:  "bar",
    dayOfWeek:          "bar",
    classInterval:      "stackedBar",
    dirComparison:      "area",
  });
  function setChartType(key, val) {
    setChartTypes((prev) => ({ ...prev, [key]: val }));
  }

  const activeFile = useMemo(
    () => analyticsRows.find((f) => f.id === fileId) ?? analyticsRows[0],
    [analyticsRows, fileId],
  );
  const kind = (activeFile?.kind ?? "VOLUME").toLowerCase();
  const rawRows = useMemo(() => activeFile?.rows ?? [], [activeFile]);
  const fileMovementConfig = useMemo(
    () => inferMovementConfigFromFileName(activeFile?.fileName),
    [activeFile?.fileName],
  );
  const movements = useMemo(() => {
    const fromData = [...new Set(rawRows.map((r) => r.movement).filter(Boolean))].sort();
    if (fileMovementConfig.hasBound && fileMovementConfig.movementOptions.length > 0) {
      return fileMovementConfig.movementOptions;
    }
    return fromData;
  }, [rawRows, fileMovementConfig]);
  const lanes = useMemo(
    () => [...new Set(rawRows.map((r) => r.lane).filter((v) => v != null))].sort((a, b) => a - b),
    [rawRows],
  );
  const directions = useMemo(
    () => kind === "class" ? [...new Set(rawRows.map((r) => r.payload?.direction).filter((v) => v != null))].sort((a, b) => a - b) : [],
    [rawRows, kind],
  );
  const availableDates = useMemo(() => {
    if (kind !== "volume") return [];
    const dates = new Set();
    for (const r of rawRows) {
      if (!r.interval_start) continue;
      dates.add(r.interval_start.slice(0, 10));
    }
    return [...dates].sort();
  }, [rawRows, kind]);

  const rows = useMemo(
    () =>
      rawRows.filter((r) => {
        if (movement !== "all" && r.movement !== movement) return false;
        if (lane !== "all" && String(r.lane) !== lane) return false;
        if (classType !== "all" && (!r.types || !r.types.includes(classType))) return false;
        if (direction !== "all" && String(r.payload?.direction) !== direction) return false;
        if (dateFilter !== "all" && r.interval_start?.slice(0, 10) !== dateFilter) return false;
        if (r.interval_start) {
          const hour = new Date(r.interval_start).getUTCHours();
          if (hour < hourRange.start || hour > hourRange.end) return false;
        }
        return true;
      }),
    [rawRows, movement, lane, classType, direction, dateFilter, hourRange],
  );

  // ── Stats ──────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    const total = rows.reduce((s, r) => s + (r.count_value ?? 0), 0);
    const perTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      perTs.set(r.interval_start, (perTs.get(r.interval_start) ?? 0) + (r.count_value ?? 0));
    }
    const entries = [...perTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    const avg = entries.length ? Math.round(total / entries.length) : 0;
    const first = entries[0]?.[0];
    const last = entries.at(-1)?.[0];
    const fmt = (ts, opts) => (ts ? new Date(ts).toLocaleDateString("en-US", opts) : "—");
    const dateRange =
      first && last
        ? first.slice(0, 10) === last.slice(0, 10)
          ? fmt(first, { month: "short", day: "numeric", year: "numeric" })
          : `${fmt(first, { month: "short", day: "numeric" })} – ${fmt(last, { month: "short", day: "numeric", year: "numeric" })}`
        : "—";
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      byHour[hour] += r.count_value ?? 0;
    }
    const peakHourIdx = byHour.indexOf(Math.max(...byHour));
    const peakCount = byHour[peakHourIdx];
    const peakLabel = peakCount > 0 ? fmtHour(peakHourIdx) : "—";
    return { total, avg, peakLabel, peakCount, dateRange };
  }, [rows, kind]);

  // ── Time Series ────────────────────────────────────────────────────
  const timeData = useMemo(() => {
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const ex = byTs.get(r.interval_start) ?? { sum: 0, hasData: false, hasNull: false };
      if (r.count_value == null) { ex.hasNull = true; }
      else { ex.sum += r.count_value; ex.hasData = true; }
      byTs.set(r.interval_start, ex);
    }
    const sorted = [...byTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (!sorted.length) return [];
    const spanMs = +new Date(sorted.at(-1)[0]) - +new Date(sorted[0][0]);
    if (spanMs > 7 * 86_400_000) {
      const byDay = new Map();
      for (const [ts, v] of sorted) {
        const k = ts.slice(0, 10);
        if (!byDay.has(k)) byDay.set(k, { sum: 0, hasData: false, hasNull: false });
        const entry = byDay.get(k);
        if (v.hasData) { entry.sum += v.sum; entry.hasData = true; }
        if (v.hasNull) entry.hasNull = true;
      }
      const sortedDayKeys = [...byDay.keys()].sort();
      if (sortedDayKeys.length >= 2) {
        const cursor = new Date(sortedDayKeys[0] + "T00:00:00Z");
        const endDay = new Date(sortedDayKeys.at(-1) + "T00:00:00Z");
        while (cursor <= endDay) {
          const k = cursor.toISOString().slice(0, 10);
          if (!byDay.has(k)) byDay.set(k, { sum: 0, hasData: false, hasNull: true });
          cursor.setUTCDate(cursor.getUTCDate() + 1);
        }
      }
      return [...byDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, v]) => ({
          label: new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
          count: v.hasData ? v.sum : (v.hasNull ? null : 0),
        }));
    }
    const byHour = Array.from({ length: 24 }, () => ({ sum: 0, hasData: false, hasNull: false }));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      if (r.count_value == null) { byHour[hour].hasNull = true; }
      else { byHour[hour].sum += r.count_value; byHour[hour].hasData = true; }
    }
    const anyHourHasRows = byHour.some((v) => v.hasData || v.hasNull);
    if (anyHourHasRows) {
      byHour.forEach((v) => {
        if (!v.hasData && !v.hasNull) v.hasNull = true;
      });
    }
    return byHour.map((v, h) => ({
      label: fmtHour(h),
      hourNum: h,
      count: v.hasData ? v.sum : (v.hasNull ? null : 0),
    }));
  }, [rows, kind]);

  // ── Class Distribution ─────────────────────────────────────────────
  const classData = useMemo(() => {
    if (kind !== "class") return [];
    const totals = new Array(13).fill(0);
    for (const r of rows) {
      const n = parseInt((r.types?.[0] ?? "").replace("FHWA", ""), 10);
      if (n >= 1 && n <= 13) totals[n - 1] += r.count_value ?? 0;
    }
    return totals.map((count, i) => ({ label: `C${i + 1}`, name: FHWA_NAMES[i], count }));
  }, [rows, kind]);

  const classTotalCount = useMemo(
    () => classData.reduce((sum, item) => sum + (item.count || 0), 0),
    [classData]
  );

  // ── Class Distribution by Time Interval ───────────────────────────
  const classIntervalSeries = useMemo(() => {
    if (kind !== "class") return { data: [], keys: [] };
    const byHour = Array.from({ length: 24 }, () => new Array(13).fill(0));
    for (const r of rows) {
      const n = parseInt((r.types?.[0] ?? "").replace("FHWA", ""), 10);
      if (!(n >= 1 && n <= 13)) continue;
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      byHour[hour][n - 1] += r.count_value ?? 0;
    }
    const keys = Array.from({ length: 13 }, (_, idx) => `FHWA${idx + 1}`);
    const data = byHour.map((arr, hour) => {
      const row = { label: fmtHour(hour), hourNum: hour };
      for (let i = 0; i < 13; i++) row[`FHWA${i + 1}`] = arr[i];
      return row;
    });
    return { data, keys };
  }, [rows, kind]);

  // ── Heatmap ────────────────────────────────────────────────────────
  const heatmap = useMemo(() => {
    const grid = Array.from({ length: 24 }, () => new Array(7).fill(0));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      const day = dt.getUTCDay();
      grid[hour][day] += r.count_value ?? 0;
    }
    const max = Math.max(...grid.flat(), 1);
    const activeDays = Array.from({ length: 7 }, (_, dow) =>
      grid.some((hourRow) => hourRow[dow] > 0)
    );
    return { grid, max, activeDays };
  }, [rows]);

  // ── Direction Comparison ───────────────────────────────────────────
  const directionComparisonData = useMemo(() => {
    if (kind !== "class" || direction !== "all") return [];
    const filteredRows = rawRows.filter(row => {
      if (movement !== "all" && row.movement !== movement) return false;
      if (lane !== "all" && String(row.lane) !== lane) return false;
      if (classType !== "all" && (!row.types || !row.types.includes(classType))) return false;
      return true;
    });
    const byTs = new Map();
    for (const r of filteredRows) {
      if (!r.interval_start) continue;
      const dir = r.payload?.direction;
      if (!dir) continue;
      const key = r.interval_start;
      if (!byTs.has(key)) byTs.set(key, { ts: key, dir1: 0, dir2: 0 });
      const entry = byTs.get(key);
      if (dir === 1) entry.dir1 += r.count_value ?? 0;
      else if (dir === 2) entry.dir2 += r.count_value ?? 0;
    }
    const sorted = [...byTs.values()].sort((a, b) => a.ts.localeCompare(b.ts));
    if (!sorted.length) return [];
    const spanMs = +new Date(sorted.at(-1).ts) - +new Date(sorted[0].ts);
    if (spanMs > 7 * 86_400_000) {
      const byDay = new Map();
      for (const item of sorted) {
        const k = item.ts.slice(0, 10);
        if (!byDay.has(k)) byDay.set(k, { day: k, dir1: 0, dir2: 0 });
        const entry = byDay.get(k);
        entry.dir1 += item.dir1;
        entry.dir2 += item.dir2;
      }
      return [...byDay.values()].map(({ day, dir1, dir2 }) => ({
        label: new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
        dir1, dir2,
      }));
    }
    const byHour = Array.from({ length: 24 }, () => ({ dir1: 0, dir2: 0 }));
    for (const r of filteredRows) {
      if (!r.interval_start) continue;
      const dir = r.payload?.direction;
      if (!dir) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      if (dir === 1) byHour[hour].dir1 += r.count_value ?? 0;
      else if (dir === 2) byHour[hour].dir2 += r.count_value ?? 0;
    }
    return byHour.map(({ dir1, dir2 }, h) => ({ label: fmtHour(h), hourNum: h, dir1, dir2 }));
  }, [rawRows, kind, movement, lane, classType, direction]);

  // ── Day of Week ────────────────────────────────────────────────────
  const dayOfWeekData = useMemo(() => {
    const byDay = new Array(7).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const dow = dt.getUTCDay();
      byDay[dow] += r.count_value ?? 0;
    }
    return byDay.map((count, i) => ({ day: DAYS_FULL[i], short: DAYS[i], label: DAYS[i], count }));
  }, [rows]);

  // ── Peak Hours ─────────────────────────────────────────────────────
  const peakHoursData = useMemo(() => {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ hour: fmtHour(h), hourNum: h, count })).sort((a, b) => b.count - a.count);
  }, [rows]);

  // ── Hourly Volume ──────────────────────────────────────────────────
  const hourlyVolumeData = useMemo(() => {
    const byHour = Array.from({ length: 24 }, () => ({ sum: 0, hasData: false, hasNull: false }));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      if (r.count_value == null) { byHour[hour].hasNull = true; }
      else { byHour[hour].sum += r.count_value; byHour[hour].hasData = true; }
    }
    const anyHourHasRows = byHour.some((v) => v.hasData || v.hasNull);
    if (anyHourHasRows) {
      byHour.forEach((v) => {
        if (!v.hasData && !v.hasNull) v.hasNull = true;
      });
    }
    return byHour.map((v, h) => ({
      hour: fmtHour(h),
      label: fmtHour(h),
      hourNum: h,
      count: v.hasData ? v.sum : (v.hasNull ? null : 0),
    }));
  }, [rows]);

  // ── Detail Insights ────────────────────────────────────────────────
  const detailInsights = useMemo(() => {
    if (!hourlyVolumeData.length) return { busiest3h: null, quietest3h: null, largestRise: null, largestDrop: null, activeHours: 0 };
    let busiest3h = { start: 0, end: 2, count: -1 };
    let quietest3h = { start: 0, end: 2, count: Number.POSITIVE_INFINITY };
    for (let i = 0; i <= 21; i++) {
      const sum3 = (hourlyVolumeData[i].count || 0) + (hourlyVolumeData[i + 1].count || 0) + (hourlyVolumeData[i + 2].count || 0);
      if (sum3 > busiest3h.count) busiest3h = { start: i, end: i + 2, count: sum3 };
      if (sum3 < quietest3h.count) quietest3h = { start: i, end: i + 2, count: sum3 };
    }
    let largestRise = null, largestDrop = null;
    for (let i = 1; i < hourlyVolumeData.length; i++) {
      const prev = hourlyVolumeData[i - 1].count || 0;
      const curr = hourlyVolumeData[i].count || 0;
      const delta = curr - prev;
      if (!largestRise || delta > largestRise.delta) largestRise = { from: hourlyVolumeData[i - 1].hour, to: hourlyVolumeData[i].hour, delta };
      if (!largestDrop || delta < largestDrop.delta) largestDrop = { from: hourlyVolumeData[i - 1].hour, to: hourlyVolumeData[i].hour, delta };
    }
    const activeHours = hourlyVolumeData.filter((h) => (h.count || 0) > 0).length;
    return { busiest3h, quietest3h, largestRise, largestDrop, activeHours };
  }, [hourlyVolumeData]);

  // ── Anomaly / Sudden Shifts ────────────────────────────────────────
  const suddenShiftMetrics = useMemo(() => detectSuddenShifts(timeData), [timeData]);

  // ── Data Quality ───────────────────────────────────────────────────
  const dataQuality = useMemo(() => {
    const issues = {
      missingTimestamps: 0,
      missingIntervalTimestamps: [],
      nullValues: 0,
      nullValueRows: [],
      negativeValues: 0,
      negativeValueRows: [],
      nonNumericalValues: 0,
      nonNumericalValueRows: [],
      duplicateTimestamps: [],
      zeroValues: 0,
      suddenRiseCount: suddenShiftMetrics.rises.length,
      suddenDropCount: suddenShiftMetrics.drops.length,
    };
    const seenTimestamps = new Map();
    const hourlyKeys = new Set();
    const observedDates = new Set();
    for (const r of rawRows) {
      if (!r.interval_start) { issues.missingTimestamps++; continue; }
      const dtForKey = new Date(r.interval_start);
      if (!Number.isNaN(dtForKey.getTime())) {
        const y = dtForKey.getUTCFullYear();
        const m = String(dtForKey.getUTCMonth() + 1).padStart(2, "0");
        const dv = String(dtForKey.getUTCDate()).padStart(2, "0");
        const h = String(dtForKey.getUTCHours()).padStart(2, "0");
        const dateKey = `${y}-${m}-${dv}`;
        const hourKey = `${dateKey}T${h}:00:00+00:00`;
        observedDates.add(dateKey);
        hourlyKeys.add(hourKey);
      }
      const dirVal = r.payload?.direction || null;
      const classKey = kind === "class" ? (r.types || []).sort().join(",") : "";
      const tsKey = [r.interval_start, r.movement, r.lane, dirVal, classKey].join("|");
      if (seenTimestamps.has(tsKey)) {
        issues.duplicateTimestamps.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane, direction: dirVal });
      }
      seenTimestamps.set(tsKey, true);
      const val = r.count_value;
      if (val == null) { issues.nullValues++; issues.nullValueRows.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane }); continue; }
      if (typeof val !== "number" || isNaN(val)) { issues.nonNumericalValues++; issues.nonNumericalValueRows.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane, value: String(val) }); continue; }
      if (val < 0) { issues.negativeValues++; issues.negativeValueRows.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane, value: val }); }
      if (val === 0) issues.zeroValues++;
    }
    for (const dateKey of observedDates) {
      for (let h = 0; h < 24; h++) {
        const hh = String(h).padStart(2, "0");
        const expectedKey = `${dateKey}T${hh}:00:00+00:00`;
        if (!hourlyKeys.has(expectedKey)) issues.missingIntervalTimestamps.push(expectedKey);
      }
    }
    issues.missingTimestamps += issues.missingIntervalTimestamps.length;
    const totalIssues = issues.missingTimestamps + issues.nullValues + issues.negativeValues + issues.nonNumericalValues + issues.duplicateTimestamps.length + issues.suddenRiseCount + issues.suddenDropCount;
    return { ...issues, totalIssues, totalRows: rawRows.length, qualityScore: rawRows.length > 0 ? Math.max(0, Math.round(((rawRows.length - totalIssues) / rawRows.length) * 100)) : 100 };
  }, [rawRows, suddenShiftMetrics]);

  const volumeAnomalies = suddenShiftMetrics;

  // ── Style helpers ──────────────────────────────────────────────────
  const card = d ? "rounded-xl border bg-slate-800/50 border-slate-700/50" : "rounded-xl border bg-white border-slate-200";
  const accentColor = d ? "#38bdf8" : "#3b82f6";
  const accentStroke = d ? "#0ea5e9" : "#2563eb";
  const barColor = d ? "#818cf8" : "#6366f1";
  const axisColor = d ? "#64748b" : "#94a3b8";
  const gridColor = d ? "rgba(71,85,105,0.2)" : "rgba(148,163,184,0.15)";
  const secTitle = `text-[10px] font-bold uppercase tracking-wider mb-3 ${d ? "text-slate-500" : "text-slate-400"}`;
  const chipBase = "text-[11px] px-2.5 py-0.5 rounded-full border font-medium cursor-pointer select-none transition-all duration-150";
  const chipOn = d ? "bg-sky-500/20 border-sky-400/60 text-sky-300" : "bg-blue-100 border-blue-300 text-blue-700";
  const chipOff = d ? "border-slate-600/50 text-slate-400 hover:border-slate-500 hover:text-slate-300" : "border-slate-200 text-slate-500 hover:border-slate-300";
  const heatLow = d ? "rgba(30,41,59,0.4)" : "rgba(241,245,249,0.8)";
  const heatHigh = d ? [56, 189, 248] : [37, 99, 235];
  const palette = d ? CLASS_PALETTE_DARK : CLASS_PALETTE_LIGHT;

  function heatBg(val) {
    if (!val) return heatLow;
    const alpha = Math.min(1, 0.1 + (val / heatmap.max) * 0.9);
    return `rgba(${heatHigh[0]},${heatHigh[1]},${heatHigh[2]},${alpha.toFixed(2)})`;
  }

  const noData = rows.length === 0;

  // ── Generic single-series renderer ────────────────────────────────
  function renderSingleSeries(chartType, data, dataKey, name, color, height = 240, labelKey = "label", tip = null) {
    const TipComp = tip ?? ((props) => <ChartTip {...props} d={d} />);
    const commonMargin = { top: 4, right: 4, bottom: 0, left: -10 };
    const nullCount = data.filter((r) => r[dataKey] == null).length;

    if (chartType === "pie" || chartType === "donut") {
      const RADIAN = Math.PI / 180;
      const pieData = [
        ...data.filter((r) => r[dataKey] != null),
        ...(nullCount > 0 ? [{ [labelKey]: `🔴 DATABASE GAPS`, [dataKey]: nullCount, _isMissing: true }] : []),
      ];
      const renderLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent }) => {
        const r = innerRadius + (outerRadius - innerRadius) * 0.5;
        const x = cx + r * Math.cos(-midAngle * RADIAN);
        const y = cy + r * Math.sin(-midAngle * RADIAN);
        if (percent < 0.04) return null;
        return <text x={x} y={y} fill="#fff" textAnchor="middle" dominantBaseline="central" fontSize={9} fontWeight="bold">{`${(percent * 100).toFixed(0)}%`}</text>;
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
            <RadarChart data={radarData} margin={commonMargin}>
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
                      ? <p style={{ color: "#ef4444" }}><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing / gap — shown as 0)</span></p>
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
                ⚠ {nullCount} missing/null value{nullCount > 1 ? "s" : ""} plotted as 0 on radar (gaps cannot be shown)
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
            <BarChart data={hbarData} layout="vertical" margin={{ top: 4, right: 30, bottom: 4, left: 30 }}>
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
              <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>⚠ Red bars indicate missing / null data (gap in database)</span>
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
            <ScatterChart margin={commonMargin}>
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
                ⚠ {nullLabels.length} missing point{nullLabels.length > 1 ? "s" : ""} omitted from scatter: {nullLabels.slice(0, 5).join(", ")}{nullLabels.length > 5 ? ` +${nullLabels.length - 5} more` : ""}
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
                ⚠ {nullLabels.length} missing period{nullLabels.length > 1 ? "s" : ""} excluded from waterfall: {nullLabels.slice(0, 5).join(", ")}{nullLabels.length > 5 ? ` +${nullLabels.length - 5} more` : ""}
              </span>
            </div>
          )}
        </>
      );
    }

    if (chartType === "matrix")  return <MatrixChart data={data} labelKey={labelKey} valueKey={dataKey} d={d} height={height} />;
    if (chartType === "bubble")  return <BubbleChart data={data} labelKey={labelKey} valueKey={dataKey} color={color} d={d} height={height} />;
    if (chartType === "heatmap") return <InlineHeatmap data={data} labelKey={labelKey} valueKey={dataKey} color={color} d={d} height={height} />;

    // ── Area / Stacked Area ──────────────────────────────────────────
    const angleOpts = data.length > 8 ? { angle: -45, textAnchor: "end", height: 60 } : {};
    const gapSpans = buildGapSpans(data, labelKey, dataKey);
    const gradId = `areaGrad_${dataKey}_${chartType}`;
    const gapGradId = `gapGrad_${dataKey}`;

    if (chartType === "area" || chartType === "stackedArea") {
      return (
        <>
          <ResponsiveContainer width="100%" height={height}>
            <AreaChart data={data} margin={commonMargin}>
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={color} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={color} stopOpacity={0} />
                </linearGradient>
                <GapGradientDef id={gapGradId} d={d} />
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={0} {...angleOpts} />
              <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
              <Tooltip content={TipComp} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={`url(#${gapGradId})`}
                  stroke={d ? "rgba(239,68,68,0.7)" : "rgba(220,38,38,0.6)"}
                  strokeWidth={1.5} strokeDasharray="4 3" />
              ))}
              <Area type="monotone" dataKey={dataKey} name={name} stroke={color} strokeWidth={2}
                fill={`url(#${gradId})`} dot={false} activeDot={{ r: 4 }} connectNulls={false} />
            </AreaChart>
          </ResponsiveContainer>
          <GapLegendBar count={nullCount} d={d} />
        </>
      );
    }

    // ── Line ─────────────────────────────────────────────────────────
    if (chartType === "line") {
      const lineGapGradId = `lineGapGrad_${dataKey}`;
      return (
        <>
          <ResponsiveContainer width="100%" height={height}>
            <LineChart data={data} margin={commonMargin}>
              <defs>
                <GapGradientDef id={lineGapGradId} d={d} />
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={0} {...angleOpts} />
              <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
              <Tooltip content={TipComp} />
              {gapSpans.map((span, i) => (
                <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                  fill={`url(#${lineGapGradId})`}
                  stroke={d ? "rgba(239,68,68,0.7)" : "rgba(220,38,38,0.6)"}
                  strokeWidth={1.5} strokeDasharray="4 3" />
              ))}
              <Line type="monotone" dataKey={dataKey} name={name} stroke={color} strokeWidth={2}
                dot={false} activeDot={{ r: 4 }} connectNulls={false} />
            </LineChart>
          </ResponsiveContainer>
          <GapLegendBar count={nullCount} d={d} />
        </>
      );
    }

    // ── Bar (default) ─────────────────────────────────────────────────
    const barData = data.map((row) => ({ ...row, [dataKey]: row[dataKey] == null ? 0 : row[dataKey] }));
    const hasNullBars = nullCount > 0;
    return (
      <>
        <ResponsiveContainer width="100%" height={height}>
          <BarChart data={barData} margin={commonMargin}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={0} {...angleOpts} />
            <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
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
        </ResponsiveContainer>
        {hasNullBars && (
          <div className="flex items-center justify-center gap-1.5 mt-2 p-2 rounded-lg"
            style={{ backgroundColor: d ? "rgba(239,68,68,0.08)" : "rgba(220,38,38,0.06)", border: `1px solid ${d ? "rgba(239,68,68,0.25)" : "rgba(220,38,68,0.2)"}` }}>
            <span className="inline-block w-4 h-4 rounded-sm border-2 border-dashed"
              style={{ backgroundColor: d ? "rgba(239,68,68,0.65)" : "rgba(220,38,38,0.55)", borderColor: d ? "#ef4444" : "#dc2626" }} />
            <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>⚠ Red bars indicate missing / null data (gap in database)</span>
          </div>
        )}
      </>
    );
  }

  // ── FIX 3: Multi-series renderer with gap overlays on area/line ────
  function renderMultiSeries(chartType, data, seriesKeys, seriesNames, colors, height = 260, labelKey = "label") {
    const commonMargin = { top: 4, right: 4, bottom: 0, left: -10 };
    const angleOpts = data.length > 8 ? { angle: -45, textAnchor: "end", height: 60 } : {};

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
      return (
        <ResponsiveContainer width="100%" height={height}>
          <BarChart data={data} margin={commonMargin}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={0} {...angleOpts} />
            <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
            <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
            <Legend wrapperStyle={{ fontSize: 10 }} />
            {seriesKeys.map((key, i) => (
              <Bar key={key} dataKey={key} stackId={stackId} name={seriesNames[i] ?? key} fill={colors[i % colors.length]} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      );
    }

    // ── FIX 3a: Multi-series Area with gap overlays ────────────────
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
          <ResponsiveContainer width="100%" height={height}>
            <AreaChart data={data} margin={commonMargin}>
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
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={0} {...angleOpts} />
              <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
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
          </ResponsiveContainer>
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

    // ── FIX 3b: Multi-series Line with gap overlays ────────────────
    {
      const firstKey = seriesKeys[0];
      const gapSpans = firstKey ? buildGapSpans(data, labelKey, firstKey) : [];
      const lineMultiGapId = `lineMultiGap_ms`;
      const anyGaps = gapSpans.length > 0;
      return (
        <>
          <ResponsiveContainer width="100%" height={height}>
            <LineChart data={data} margin={commonMargin}>
              <defs>
                <GapGradientDef id={lineMultiGapId} d={d} />
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey={labelKey} tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={0} {...angleOpts} />
              <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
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
                  stroke={colors[i % colors.length]} strokeWidth={1.5} dot={false} connectNulls={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
          {anyGaps && <GapLegendBar count={gapSpans.length} d={d} />}
        </>
      );
    }
  }

  if (!analyticsRows.length) {
    return (
      <div className={`${card} px-4 py-10 text-center`}>
        <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
          No analytics data available — only successfully processed files with count data appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Filter Bar ──────────────────────────────────────────────── */}
      <div className={`${card} px-4 py-3 flex flex-wrap gap-x-4 gap-y-2 items-center`}>
        {analyticsRows.length === 1 ? (
          <div className="flex items-center gap-2 min-w-0">
            <span className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>File</span>
            <span className={`text-xs font-medium truncate max-w-[200px] ${d ? "text-slate-300" : "text-slate-700"}`}>{activeFile?.fileName ?? "—"}</span>
          </div>
        ) : analyticsRows.length > 1 ? (
          <div className="flex items-center gap-2 min-w-0">
            <span className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>File</span>
            <select value={activeFile?.id ?? ""} onChange={(e) => { setFileId(e.target.value); setMovement("all"); setLane("all"); setClassType("all"); setDirection("all"); setDateFilter("all"); }}
              className={`text-xs rounded-lg border px-2 py-1 min-w-0 max-w-[180px] truncate outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}>
              {analyticsRows.map((f) => <option key={f.id} value={f.id}>{f.fileName}</option>)}
            </select>
          </div>
        ) : null}

        {movements.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Dir</span>
            {["all", ...movements].map((m) => (
              <button key={m} onClick={() => setMovement(m)} className={`${chipBase} ${movement === m ? chipOn : chipOff}`}>{m === "all" ? "All" : m}</button>
            ))}
          </div>
        )}
        {lanes.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Lane</span>
            {["all", ...lanes.map(String)].map((l) => (
              <button key={l} onClick={() => setLane(l)} className={`${chipBase} ${lane === l ? chipOn : chipOff}`}>{l === "all" ? "All" : `L${l}`}</button>
            ))}
          </div>
        )}
        {kind === "volume" && availableDates.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Date</span>
            <select value={dateFilter} onChange={(e) => setDateFilter(e.target.value)}
              className={`text-xs rounded-lg border px-2 py-1 outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}>
              <option value="all">All Dates</option>
              {availableDates.map((dt) => (
                <option key={dt} value={dt}>{new Date(dt + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</option>
              ))}
            </select>
          </div>
        )}
        {kind === "class" && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Class</span>
            <select value={classType} onChange={(e) => setClassType(e.target.value)}
              className={`text-xs rounded-lg border px-2 py-1 outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}>
              <option value="all">All Classes</option>
              {ALL_FHWA_CLASSES.map((ct) => <option key={ct} value={ct}>{ct}</option>)}
            </select>
          </div>
        )}
        <span className={`ml-auto text-[10px] px-2.5 py-0.5 rounded-full border font-semibold shrink-0 ${
          kind === "class"
            ? d ? "bg-violet-900/30 border-violet-600/50 text-violet-300" : "bg-violet-50 border-violet-200 text-violet-700"
            : d ? "bg-sky-900/30 border-sky-600/50 text-sky-300" : "bg-sky-50 border-sky-200 text-sky-700"
        }`}>{kind.toUpperCase()}</span>

        <div className="flex items-center gap-1.5 ml-auto">
          <button onClick={() => setShowFilters(!showFilters)}
            className={`text-[10px] px-2 py-1 rounded-lg border font-semibold transition-all ${
              showFilters
                ? d ? "bg-blue-600 border-blue-500 text-white" : "bg-blue-500 border-blue-400 text-white"
                : d ? "bg-slate-700 border-slate-600 text-slate-200 hover:bg-slate-600" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
            }`} title="Advanced Filters">
            🎛️ Filters
          </button>
          <button onClick={() => {
            const csvData = rows.map(r => `${r.interval_start || ''},${r.count_value || 0},${r.movement || ''},${r.lane || ''}`).join('\n');
            const blob = new Blob([`Timestamp,Count,Movement,Lane\n${csvData}`], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `metrocount-export-${Date.now()}.csv`;
            a.click();
            URL.revokeObjectURL(url);
          }}
            className={`text-[10px] px-2 py-1 rounded-lg border font-semibold transition-all ${
              d ? "bg-slate-700 border-slate-600 text-slate-200 hover:bg-slate-600" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
            }`} title="Export to CSV">
            📊 Export
          </button>
        </div>
      </div>

      {/* ── Advanced Filters Panel ──────────────────────────────────── */}
      {showFilters && (
        <div className={`${card} p-4 space-y-3`}>
          <div className="flex items-center justify-between mb-2">
            <span className={`text-xs font-semibold ${d ? 'text-slate-200' : 'text-slate-800'}`}>Advanced Filters</span>
            <button onClick={() => { setHourRange({ start: 0, end: 23 }); setMovement('all'); setLane('all'); setClassType('all'); setDirection('all'); setDateFilter('all'); }}
              className={`text-[10px] px-2 py-0.5 rounded border ${d ? "border-slate-600 text-slate-400 hover:text-slate-200" : "border-slate-300 text-slate-600 hover:text-slate-900"}`}>
              Reset All
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={`text-[10px] font-semibold uppercase tracking-wider block mb-1.5 ${d ? 'text-slate-400' : 'text-slate-500'}`}>
                Hour Range: {fmtHour(hourRange.start)} – {fmtHour(hourRange.end)}
              </label>
              <div className="flex items-center gap-2">
                <input type="range" min="0" max="23" value={hourRange.start}
                  onChange={(e) => { const val = parseInt(e.target.value); if (val <= hourRange.end) setHourRange({ ...hourRange, start: val }); }}
                  className="flex-1" />
                <input type="range" min="0" max="23" value={hourRange.end}
                  onChange={(e) => { const val = parseInt(e.target.value); if (val >= hourRange.start) setHourRange({ ...hourRange, end: val }); }}
                  className="flex-1" />
              </div>
            </div>
            <div className={`flex items-center gap-2 p-3 rounded-lg border ${d ? 'bg-slate-800/30 border-slate-700/50' : 'bg-slate-50 border-slate-200'}`}>
              <span className={`text-xs ${d ? 'text-slate-300' : 'text-slate-700'}`}>
                📊 {rows.length.toLocaleString()} rows | {stats.total.toLocaleString()} total vehicles
              </span>
            </div>
          </div>
        </div>
      )}

      {noData ? (
        <div className={`${card} px-4 py-10 text-center`}>
          <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>No data matches the current filters.</p>
        </div>
      ) : (
        <>
          {/* ── Stats Row ─────────────────────────────────────────────── */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard label="Total Count" value={stats.total.toLocaleString()} d={d} />
            <StatCard label="Avg Count/Hour" value={stats.avg.toLocaleString()} d={d} />
            <StatCard label="Peak Hour" value={stats.peakLabel} sub={stats.peakCount ? `${stats.peakCount.toLocaleString()} vehicles` : undefined} d={d} />
            <StatCard label="Date Range" value={stats.dateRange} d={d} />
          </div>

          {/* ── Chart View Tabs ────────────────────────────────────────── */}
          <div className={`flex gap-1 rounded-xl border overflow-hidden ${d ? "bg-slate-800/30 border-slate-700/50" : "bg-slate-50 border-slate-200"}`}>
            {[
              { id: "overview", label: "Overview" },
              { id: "distribution", label: "Distribution" },
              ...(kind === "class" && direction === "all" ? [{ id: "comparison", label: "Dir Comparison" }] : []),
              { id: "details", label: "Details" },
              { id: "quality", label: "Data Quality", badge: dataQuality.totalIssues > 0 ? dataQuality.totalIssues : null },
            ].map((tab) => (
              <button key={tab.id} onClick={() => setChartTab(tab.id)}
                className={`flex-1 px-4 py-2 text-xs font-semibold transition-all duration-150 relative ${
                  chartTab === tab.id
                    ? d ? "bg-slate-700 text-slate-100" : "bg-white text-slate-900 shadow-sm"
                    : d ? "text-slate-400 hover:text-slate-200" : "text-slate-600 hover:text-slate-900"
                }`}>
                {tab.label}
                {tab.badge != null && (
                  <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold ${d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-700"}`}>{tab.badge}</span>
                )}
              </button>
            ))}
          </div>

          {/* ── Overview Tab ──────────────────────────────────────────── */}
          {chartTab === "overview" && (
            <div className="space-y-4">
              {/* Volume Over Time */}
              <div className={`${card} p-4`}>
                {/* FIX 4: Cleaner chart header with gap badge inline */}
                <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <p className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Volume Over Time</p>
                    <GapBadge count={volumeAnomalies.data.filter(p => p.count == null).length} d={d} />
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {volumeAnomalies.anomalies.length > 0 && (
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${d ? "bg-amber-900/30 border-amber-600/50 text-amber-300" : "bg-amber-50 border-amber-200 text-amber-700"}`}>
                        {volumeAnomalies.anomalies.length} anomal{volumeAnomalies.anomalies.length === 1 ? "y" : "ies"}
                      </span>
                    )}
                    <ChartTypeDropdown chartKey="volumeOverTime" value={chartTypes.volumeOverTime} onChange={(v) => setChartType("volumeOverTime", v)} d={d} />
                  </div>
                </div>
                {(() => {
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
                          : <p style={{ color: accentColor }}><strong>{Number(pd.count).toLocaleString()}</strong> vehicles</p>
                        }
                        {anomaly && <p className={`mt-1 text-[10px] font-semibold ${anomaly.type === "spike" ? "text-red-500" : "text-orange-500"}`}>⚠ {anomaly.type === "spike" ? "Spike" : "Drop"}: {anomaly.pctChange > 0 ? "+" : ""}{anomaly.pctChange}%</p>}
                      </div>
                    );
                  };

                  const nullPts = volumeAnomalies.data.filter(item => item.count == null);
                  const gapSpans = buildGapSpans(volumeAnomalies.data, "label", "count");
                  const angleOpts = volumeAnomalies.data.length > 8 ? { angle: -45, textAnchor: "end", height: 60 } : {};

                  if (type === "area" || type === "stackedArea") {
                    return (
                      <>
                        <ResponsiveContainer width="100%" height={240}>
                          <AreaChart data={volumeAnomalies.data} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                            <defs>
                              <linearGradient id="mcAreaGrad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor={accentColor} stopOpacity={0.3} />
                                <stop offset="95%" stopColor={accentColor} stopOpacity={0} />
                              </linearGradient>
                              <GapGradientDef id="mcGapGrad" d={d} />
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                            <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={0} {...angleOpts} />
                            <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                            <Tooltip content={anomalyTip} />
                            {gapSpans.map((span, i) => (
                              <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                                fill="url(#mcGapGrad)"
                                stroke={d ? "rgba(239,68,68,0.75)" : "rgba(220,38,38,0.65)"}
                                strokeWidth={2} strokeDasharray="4 3" />
                            ))}
                            <Area type="monotone" dataKey="count" name="vehicles" stroke={accentStroke} strokeWidth={2}
                              fill="url(#mcAreaGrad)" dot={anomalyDot} activeDot={{ r: 4 }} connectNulls={false} />
                          </AreaChart>
                        </ResponsiveContainer>
                        <GapLegendBar count={nullPts.length} d={d} />
                      </>
                    );
                  }
                  if (type === "line") {
                    return (
                      <>
                        <ResponsiveContainer width="100%" height={240}>
                          <LineChart data={volumeAnomalies.data} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                            <defs>
                              <GapGradientDef id="mcLineGapGrad" d={d} />
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                            <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={0} {...angleOpts} />
                            <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                            <Tooltip content={anomalyTip} />
                            {gapSpans.map((span, i) => (
                              <ReferenceArea key={i} x1={span.x1} x2={span.x2}
                                fill="url(#mcLineGapGrad)"
                                stroke={d ? "rgba(239,68,68,0.75)" : "rgba(220,38,38,0.65)"}
                                strokeWidth={2} strokeDasharray="4 3" />
                            ))}
                            <Line type="monotone" dataKey="count" name="vehicles" stroke={accentStroke} strokeWidth={2}
                              dot={anomalyDot} activeDot={{ r: 4 }} connectNulls={false} />
                          </LineChart>
                        </ResponsiveContainer>
                        <GapLegendBar count={nullPts.length} d={d} />
                      </>
                    );
                  }
                  return renderSingleSeries(type, volumeAnomalies.data, "count", "vehicles", accentColor, 240);
                })()}

                

                {/* Improved anomaly cards layout */}
                {volumeAnomalies.anomalies.length > 0 && (
                  <div
                    className={`mt-3 pt-3 border-t ${
                      d ? "border-slate-700/50" : "border-slate-200"
                    }`}
                  >
                    <p
                      className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${
                        d ? "text-slate-500" : "text-slate-400"
                      }`}
                    >
                      Detected Anomalies ({volumeAnomalies.anomalies.length})
                    </p>

                    <div
                      className="grid gap-2 max-h-36 overflow-y-auto"
                      style={{
                        gridTemplateColumns:
                          "repeat(auto-fit, minmax(170px, 1fr))",
                      }}
                    >
                      {volumeAnomalies.anomalies.map((anomaly, idx) => (
                        <div
                          key={idx}
                          className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs w-full transition-colors ${
                            d
                              ? "bg-slate-700/30 border-slate-600/50 hover:bg-slate-700/50"
                              : "bg-slate-50 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          {/* Left side */}
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                anomaly.type === "spike"
                                  ? "bg-red-500"
                                  : "bg-orange-500"
                              }`}
                            />

                            <span
                              className={`font-semibold truncate ${
                                d ? "text-slate-200" : "text-slate-800"
                              }`}
                            >
                              {anomaly.label}
                            </span>
                          </div>

                          {/* Right side */}
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                anomaly.type === "spike"
                                  ? d
                                    ? "bg-red-500/20 text-red-300"
                                    : "bg-red-100 text-red-700"
                                  : d
                                    ? "bg-orange-500/20 text-orange-300"
                                    : "bg-orange-100 text-orange-700"
                              }`}
                            >
                              {anomaly.type === "spike" ? "↑" : "↓"}
                              {Math.abs(anomaly.pctChange)}%
                            </span>

                            <span
                              className={`font-bold tabular-nums ${
                                d ? "text-slate-100" : "text-slate-900"
                              }`}
                            >
                              {anomaly.value.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Heatmap */}
              <div className={`${card} p-4`}>
                <p className={secTitle}>Traffic Pattern — Hour × Day of Week</p>
                <div className="w-full overflow-x-auto">
                  <div className="inline-flex flex-col gap-1 min-w-max">
                    <div className="flex gap-1">
                      <div className="w-12" />
                      {Array.from({ length: 24 }, (_, h) => (
                        <div key={h} className={`w-10 text-center text-[10px] leading-none ${d ? "text-slate-500" : "text-slate-400"}`}>
                          {h % 3 === 0 ? fmtHour(h) : ""}
                        </div>
                      ))}
                    </div>
                    {DAYS.map((day, dow) => {
                      if (!heatmap.activeDays[dow]) return null;
                      return (
                        <div key={day} className="flex gap-1 items-center">
                          <div className={`w-12 text-[11px] font-medium text-right pr-2 ${d ? "text-slate-400" : "text-slate-500"}`}>{day}</div>
                          {Array.from({ length: 24 }, (_, h) => {
                            const val = heatmap.grid[h][dow];
                            const isZero = val === 0;
                            let cellColor = (d ? "rgba(30,41,59,0.3)" : "rgba(241,245,249,0.6)");
                            if (val > 0) {
                              const ratio = Math.pow(
                                Math.min(1, val / heatmap.max),
                                0.75
                              );

                              const hue = 120 - ratio * 120;

                              cellColor = `hsl(${hue}, 85%, ${65 - ratio * 20}%)`;
                            }
                            return (
                              <div key={h}
                                title={isZero ? `${day} ${fmtHour(h)} → No data (gap)` : `${day} ${fmtHour(h)} → ${val.toLocaleString()} vehicles`}
                                className={`w-10 h-8 rounded hover:ring-2 ${isZero ? "hover:ring-red-500" : "hover:ring-blue-400"} cursor-pointer border-2`}
                                style={{
                                  background: isZero ? `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 0px, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 3px, ${d ? "rgba(239,68,68,0.05)" : "rgba(220,38,38,0.03)"} 3px, ${d ? "rgba(239,68,68,0.05)" : "rgba(220,38,38,0.03)"} 6px)` : cellColor,
                                  borderColor: isZero ? (d ? "#ef4444" : "#dc2626") : "transparent",
                                  borderStyle: isZero ? "dashed" : "solid",
                                }} />
                            );
                          })}
                        </div>
                      );
                    })}
                    <div className="flex items-center gap-2 mt-3 pl-12 flex-wrap">
                      <span className={`text-[10px] font-semibold ${d ? "text-green-400" : "text-green-600"}`}>Low (Green)</span>
                      <div className="w-24 h-2.5 rounded-full" style={{ background: "linear-gradient(to right, rgba(34,197,94,0.8), rgba(255,193,61,0.8), rgba(239,68,68,0.9))" }} />
                      <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>High (Red) - {heatmap.max.toLocaleString()}</span>
                      <span className="ml-2 inline-block w-3 h-3 rounded-sm border-2 border-dashed" style={{ background: `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 0px, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 2px, transparent 2px, transparent 5px)`, borderColor: d ? "#ef4444" : "#dc2626" }} />
                      <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Missing</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Class Type by Time Interval */}
              {kind === "class" && classIntervalSeries.keys.length > 0 && (
                <div className={`${card} p-4`}>
                  <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                    <p className={secTitle + " mb-0"}>Class Type by Time Interval</p>
                    <ChartTypeDropdown chartKey="classInterval" value={chartTypes.classInterval} onChange={(v) => setChartType("classInterval", v)} d={d} />
                  </div>
                  {renderMultiSeries(chartTypes.classInterval, classIntervalSeries.data, classIntervalSeries.keys, classIntervalSeries.keys, palette, 260)}
                </div>
              )}
            </div>
          )}

          {/* ── Distribution Tab ─────────────────────────────────────── */}
          {chartTab === "distribution" && (
            <div className={`grid gap-4 grid-cols-1 ${kind === "class" ? "lg:grid-cols-2" : ""}`}>
              {kind === "class" && (
                <div className={`${card} p-4`}>
                  <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                    <p className={secTitle + " mb-0"}>Class Distribution</p>
                    <ChartTypeDropdown chartKey="classDistribution" value={chartTypes.classDistribution} onChange={(v) => setChartType("classDistribution", v)} d={d} />
                  </div>
                  {renderSingleSeries(chartTypes.classDistribution, classData, "count", "vehicles", barColor, 240, "label", (props) => <ClassTip {...props} d={d} totalCount={classTotalCount} />)}
                </div>
              )}
              {kind === "volume" && (
                <div className={`${card} p-4 lg:col-span-2`}>
                  <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <p className={secTitle + " mb-0"}>Hourly Distribution (24-Hour)</p>
                      <GapBadge count={hourlyVolumeData.filter(r => r.count == null).length} d={d} />
                    </div>
                    <ChartTypeDropdown chartKey="hourlyDistribution" value={chartTypes.hourlyDistribution} onChange={(v) => setChartType("hourlyDistribution", v)} d={d} />
                  </div>
                  {renderSingleSeries(chartTypes.hourlyDistribution, hourlyVolumeData, "count", "vehicles", d ? "#ec4899" : "#db2777", 220, "hour")}
                </div>
              )}
              <div className={`${card} p-4`}>
                <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                  <p className={secTitle + " mb-0"}>Day of Week Distribution</p>
                  <ChartTypeDropdown chartKey="dayOfWeek" value={chartTypes.dayOfWeek} onChange={(v) => setChartType("dayOfWeek", v)} d={d} />
                </div>
                {renderSingleSeries(chartTypes.dayOfWeek, dayOfWeekData, "count", "vehicles", d ? "#10b981" : "#059669", 240, "short")}
              </div>
            </div>
          )}

          {/* ── Comparison Tab ────────────────────────────────────────── */}
          {chartTab === "comparison" && kind === "class" && direction === "all" && (
            <div className="space-y-4">
              <div className={`${card} p-4`}>
                <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                  <p className={secTitle + " mb-0"}>Direction 1 vs Direction 2</p>
                  <ChartTypeDropdown chartKey="dirComparison" value={chartTypes.dirComparison} onChange={(v) => setChartType("dirComparison", v)} d={d} />
                </div>
                {renderMultiSeries(chartTypes.dirComparison, directionComparisonData, ["dir1", "dir2"], ["Direction 1", "Direction 2"], [d ? "#f59e0b" : "#d97706", d ? "#8b5cf6" : "#7c3aed"], 260)}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-amber-500" : "text-amber-600"}`}>Direction 1</p>
                  <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{directionComparisonData.reduce((sum, item) => sum + item.dir1, 0).toLocaleString()}</p>
                  <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
                </div>
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-purple-500" : "text-purple-600"}`}>Direction 2</p>
                  <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{directionComparisonData.reduce((sum, item) => sum + item.dir2, 0).toLocaleString()}</p>
                  <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
                </div>
              </div>
            </div>
          )}

          {/* ── Details Tab ──────────────────────────────────────────── */}
          {chartTab === "details" && (
            <div className="space-y-4">
              <div className={`${card} p-4`}>
                <p className={secTitle}>Top 10 Peak Hours</p>
                <div className="space-y-2">
                  {peakHoursData.slice(0, 10).map((item, idx) => {
                    const maxCount = peakHoursData[0]?.count || 1;
                    const pct = (item.count / maxCount) * 100;
                    return (
                      <div key={idx} className="flex items-center gap-3">
                        <div className={`text-[11px] font-semibold w-7 text-right ${d ? "text-slate-400" : "text-slate-500"}`}>#{idx + 1}</div>
                        <div className={`text-xs font-medium w-12 ${d ? "text-slate-300" : "text-slate-700"}`}>{item.hour}</div>
                        <div className="flex-1 relative h-6 rounded-md overflow-hidden" style={{ backgroundColor: d ? "rgba(71,85,105,0.3)" : "rgba(226,232,240,0.8)" }}>
                          <div className="absolute inset-y-0 left-0 transition-all duration-300" style={{ width: `${pct}%`, backgroundColor: d ? "#3b82f6" : "#2563eb" }} />
                          <div className={`absolute inset-0 flex items-center px-2 text-xs font-semibold ${d ? "text-slate-200" : "text-slate-800"}`}>{item.count.toLocaleString()} vehicles</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Busiest 3-Hour Window</p>
                  <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{detailInsights.busiest3h ? `${fmtHour(detailInsights.busiest3h.start)} - ${fmtHour(detailInsights.busiest3h.end)}` : "—"}</p>
                  <p className={`text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>{detailInsights.busiest3h ? `${detailInsights.busiest3h.count.toLocaleString()} vehicles` : "No data"}</p>
                </div>
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Quietest 3-Hour Window</p>
                  <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{detailInsights.quietest3h ? `${fmtHour(detailInsights.quietest3h.start)} - ${fmtHour(detailInsights.quietest3h.end)}` : "—"}</p>
                  <p className={`text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>{detailInsights.quietest3h ? `${detailInsights.quietest3h.count.toLocaleString()} vehicles` : "No data"}</p>
                </div>
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Largest Hourly Rise</p>
                  <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{detailInsights.largestRise ? `${detailInsights.largestRise.from} → ${detailInsights.largestRise.to}` : "—"}</p>
                  <p className={`text-xs ${d ? "text-emerald-400" : "text-emerald-600"}`}>{detailInsights.largestRise ? `+${detailInsights.largestRise.delta.toLocaleString()} vehicles` : "No data"}</p>
                </div>
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Largest Hourly Drop</p>
                  <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{detailInsights.largestDrop ? `${detailInsights.largestDrop.from} → ${detailInsights.largestDrop.to}` : "—"}</p>
                  <p className={`text-xs ${d ? "text-rose-400" : "text-rose-600"}`}>{detailInsights.largestDrop ? `${detailInsights.largestDrop.delta.toLocaleString()} vehicles` : "No data"}</p>
                </div>
              </div>
            </div>
          )}

          {/* ── Data Quality Tab ──────────────────────────────────────── */}
          {chartTab === "quality" && (
            <div className="space-y-4">
              <div className={`${card} p-4`}>
                <div className="flex items-center justify-between mb-4">
                  <p className={secTitle}>Data Quality Score</p>
                  <span className={`text-3xl font-bold ${dataQuality.qualityScore >= 95 ? (d ? "text-green-400" : "text-green-600") : dataQuality.qualityScore >= 85 ? (d ? "text-yellow-400" : "text-yellow-600") : (d ? "text-red-400" : "text-red-600")}`}>
                    {dataQuality.qualityScore}%
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: "Total Rows", val: dataQuality.totalRows, color: null },
                    { label: "Total Issues", val: dataQuality.totalIssues, color: dataQuality.totalIssues > 0 ? (d ? "text-red-400" : "text-red-600") : (d ? "text-green-400" : "text-green-600") },
                    { label: "Clean Rows", val: dataQuality.totalRows - dataQuality.totalIssues, color: null },
                    { label: "Zero Values", val: dataQuality.zeroValues, color: null },
                  ].map((item, i) => (
                    <div key={i} className={`rounded-lg border px-3 py-2 ${d ? "bg-slate-700/30 border-slate-600/50" : "bg-slate-50 border-slate-200"}`}>
                      <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-400" : "text-slate-500"}`}>{item.label}</p>
                      <p className={`text-lg font-bold ${item.color ?? (d ? "text-slate-100" : "text-slate-900")}`}>{item.val.toLocaleString()}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div className={`${card} p-4`}>
                <p className={secTitle}>Issue Breakdown</p>
                <div className="space-y-2">
                  {[
                    { label: "Missing Timestamps", count: dataQuality.missingTimestamps, color: d ? "#ef4444" : "#dc2626" },
                    { label: "Null Values", count: dataQuality.nullValues, color: d ? "#f59e0b" : "#d97706" },
                    { label: "Non-Numerical Values", count: dataQuality.nonNumericalValues, color: d ? "#f97316" : "#ea580c" },
                    { label: "Negative Values", count: dataQuality.negativeValues, color: d ? "#ec4899" : "#db2777" },
                    { label: "Duplicate Timestamps", count: dataQuality.duplicateTimestamps.length, color: d ? "#8b5cf6" : "#7c3aed" },
                    { label: "Sudden Rise", count: dataQuality.suddenRiseCount, color: d ? "#ef4444" : "#dc2626" },
                    { label: "Sudden Drop", count: dataQuality.suddenDropCount, color: d ? "#f97316" : "#ea580c" },
                  ].map((issue, idx) => {
                    const pct = (issue.count / Math.max(dataQuality.totalRows, 1)) * 100;
                    return (
                      <div key={idx} className="flex items-center gap-3">
                        <div className={`text-[11px] font-medium w-40 ${d ? "text-slate-300" : "text-slate-700"}`}>{issue.label}</div>
                        <div className="flex-1 relative h-6 rounded-md overflow-hidden" style={{ backgroundColor: d ? "rgba(71,85,105,0.3)" : "rgba(226,232,240,0.8)" }}>
                          <div className="absolute inset-y-0 left-0 transition-all duration-300" style={{ width: `${pct}%`, backgroundColor: issue.color }} />
                          <div className={`absolute inset-0 flex items-center px-2 text-xs font-semibold ${d ? "text-slate-200" : "text-slate-800"}`}>
                            {issue.count > 0 ? `${issue.count.toLocaleString()} issue${issue.count === 1 ? "" : "s"}` : "None"}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {dataQuality.missingIntervalTimestamps.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Missing Timestamps ({dataQuality.missingIntervalTimestamps.length})</p>
                  <div className={`space-y-2 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.5rem)" }}>
                    {dataQuality.missingIntervalTimestamps.map((ts, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between gap-2 py-1.5 px-3 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(ts)}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-600"}`}>Missing interval</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {dataQuality.nullValueRows.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Null Values ({dataQuality.nullValueRows.length})</p>
                  <div className={`space-y-2 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.5rem)" }}>
                    {dataQuality.nullValueRows.map((row, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between gap-2 py-1.5 px-3 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(row.timestamp)}</span>
                        <span className={`${d ? "text-slate-400" : "text-slate-500"}`}>{row.movement ?? "—"} / Lane {row.lane ?? "—"}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {dataQuality.nonNumericalValueRows.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Non-Numerical Values ({dataQuality.nonNumericalValueRows.length})</p>
                  <div className={`space-y-2 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.5rem)" }}>
                    {dataQuality.nonNumericalValueRows.map((row, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between gap-2 py-1.5 px-3 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(row.timestamp)}</span>
                        <div className="flex items-center gap-1.5">
                          <span className={`${d ? "text-slate-400" : "text-slate-500"}`}>{row.movement ?? "—"} / Lane {row.lane ?? "—"}</span>
                          <span className={`font-semibold ${d ? "text-orange-400" : "text-orange-600"}`}>"{row.value}"</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {dataQuality.negativeValueRows.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Negative Values ({dataQuality.negativeValueRows.length})</p>
                  <div className={`space-y-2 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.5rem)" }}>
                    {dataQuality.negativeValueRows.map((row, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between gap-2 py-1.5 px-3 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(row.timestamp)}</span>
                        <div className="flex items-center gap-1.5">
                          <span className={`${d ? "text-slate-400" : "text-slate-500"}`}>{row.movement ?? "—"} / Lane {row.lane ?? "—"}</span>
                          <span className={`font-semibold ${d ? "text-pink-400" : "text-pink-600"}`}>{row.value.toLocaleString()}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(suddenShiftMetrics.rises.length > 0 || suddenShiftMetrics.drops.length > 0) && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Sudden Rise / Drop Detected ({suddenShiftMetrics.rises.length + suddenShiftMetrics.drops.length})</p>
                  <div className={`space-y-2 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.5rem)" }}>
                    {[...suddenShiftMetrics.rises, ...suddenShiftMetrics.drops]
                      .sort((a, b) => Math.abs(b.pctChange) - Math.abs(a.pctChange))
                      .map((item, idx) => (
                        <div key={idx} className={`text-xs flex items-center justify-between gap-2 py-1.5 px-3 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                          <span className="font-medium">{item.label}</span>
                          <div className="flex items-center gap-2">
                            <span className={`font-semibold ${item.type === "spike" ? (d ? "text-rose-400" : "text-rose-600") : (d ? "text-orange-400" : "text-orange-600")}`}>
                              {item.type === "spike" ? "↑ Rise" : "↓ Drop"}
                            </span>
                            <span className={`font-semibold ${d ? "text-cyan-400" : "text-cyan-600"}`}>{item.value.toLocaleString()}</span>
                            <span className={`text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>({item.pctChange > 0 ? "+" : ""}{item.pctChange}%)</span>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
              {dataQuality.duplicateTimestamps.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Duplicate Timestamps ({dataQuality.duplicateTimestamps.length})</p>
                  <div className={`space-y-2 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.5rem)" }}>
                    {dataQuality.duplicateTimestamps.map((item, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between gap-2 py-1.5 px-3 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(item.timestamp)}</span>
                        <span className={d ? "text-slate-400" : "text-slate-600"}>
                          {item.movement} / Lane {item.lane}{item.direction ? ` / Dir ${item.direction}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {dataQuality.totalIssues === 0 && (
                <div className={`${card} px-4 py-10 text-center`}>
                  <div className={`inline-flex items-center justify-center w-16 h-16 rounded-full mb-3 ${d ? "bg-green-500/20" : "bg-green-100"}`}>
                    <svg className={`w-8 h-8 ${d ? "text-green-400" : "text-green-600"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  <p className={`text-base font-semibold mb-1 ${d ? "text-slate-100" : "text-slate-900"}`}>Excellent Data Quality!</p>
                  <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>No data quality issues detected in this file.</p>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
