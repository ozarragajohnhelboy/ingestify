import { useEffect, useRef, useState } from "react";
import { CHART_OPTIONS, FHWA_NAMES } from "./constants.js";
import { chartSlotWidth, mcFhwaClassFromToken, missingStripeBackground } from "./utils.js";
import { chartBarLabelFits } from "../../lib/zoomLayout.js";

export function GapBadge({ count, d }) {
  if (!count) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
      d ? "bg-slate-700/40 border-slate-600/50 text-slate-300" : "bg-slate-100 border-slate-300 text-slate-600"
    }`}>
      <span className="inline-block w-3 h-3 rounded-sm border border-dashed shrink-0"
        style={{
          borderColor: d ? "#94a3b8" : "#64748b",
          background: missingStripeBackground(d),
        }} />
      {count} gap{count > 1 ? "s" : ""}
    </span>
  );
}

export function GapLegendBar({ count, d }) {
  if (!count) return null;
  return (
    <div className={`flex items-center gap-2 mt-2.5 px-3 py-2 rounded-lg ${
      d ? "bg-slate-800/40 border border-slate-600/40" : "bg-slate-100 border border-slate-300"
    }`}>
      <div className="w-5 h-4 rounded-sm border-2 border-dashed shrink-0" style={{
        borderColor: d ? "#94a3b8" : "#64748b",
        background: missingStripeBackground(d),
      }} />
      <span className={`text-[11px] font-semibold ${d ? "text-slate-400" : "text-slate-600"}`}>
        {count} missing interval{count > 1 ? "s" : ""} — gray shaded areas indicate data gaps
      </span>
    </div>
  );
}

/** Recharts tooltip props for instant hover (no fade/slide delay). */
export const instantTooltipProps = {
  isAnimationActive: false,
  animationDuration: 0,
};

export function ChartTypeDropdown({ chartKey, value, onChange, d }) {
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
        style={{ backgroundImage: "none", colorScheme: d ? "dark" : "light" }}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.icon} {opt.label}
          </option>
        ))}
      </select>
      <span className={`pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[8px] ${d ? "text-slate-400" : "text-slate-400"}`}>
        v
      </span>
    </div>
  );
}

export function StatCard({ label, value, sub, d }) {
  return (
    <div className={`rounded-xl border px-4 py-3 ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
      <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 ${d ? "text-slate-500" : "text-slate-400"}`}>{label}</p>
      <p className={`text-sm font-bold leading-tight truncate ${d ? "text-slate-100" : "text-slate-900"}`}>{value}</p>
      {sub && <p className={`text-[11px] mt-0.5 truncate ${d ? "text-slate-400" : "text-slate-500"}`}>{sub}</p>}
    </div>
  );
}

export function ChartTip({ active, payload, label, d }) {
  if (!active || !payload?.length) return null;
  const visible = payload.filter(p => p.name !== "_nullIndicator");
  if (!visible.length) return null;
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 max-w-[200px] truncate ${d ? "text-slate-300" : "text-slate-600"}`}>{label}</p>
      {visible.map((p, i) => {
        const numeric = Number(p.value);
        const isNegative = p.value != null && Number.isFinite(numeric) && numeric < 0;
        return (
          <p key={i} style={{ color: p.value == null ? "#ef4444" : isNegative ? (d ? "#ec4899" : "#db2777") : p.color }}>
            {p.value == null
              ? <><strong>No data</strong> <span style={{ opacity: 0.7 }}>(missing)</span></>
              : <><strong>{numeric.toLocaleString()}</strong> {p.name}</>
            }
          </p>
        );
      })}
    </div>
  );
}

export function ClassTip({ active, payload, label, d, totalCount = 0 }) {
  if (!active || !payload?.length) return null;
  const num = mcFhwaClassFromToken(label);
  const value = Number(payload[0].value);
  const displayValue = Number.isFinite(value) ? value : 0;
  const isNegative = displayValue < 0;
  const pct = totalCount !== 0 ? (displayValue / totalCount) * 100 : 0;
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>
        FHWA {num} - {FHWA_NAMES[num - 1] ?? label}
      </p>
      <p style={{ color: isNegative ? (d ? "#ec4899" : "#db2777") : payload[0].color }}>
        <strong>{displayValue.toLocaleString()}</strong> vehicles
      </p>
      <p className={`text-[10px] mt-0.5 ${d ? "text-slate-400" : "text-slate-500"}`}>
        {pct.toFixed(1)}% of all class counts
      </p>
    </div>
  );
}

export function GapGradientDef({ id, d: dark }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={dark ? "#94a3b8" : "#64748b"} stopOpacity={0.38} />
      <stop offset="100%" stopColor={dark ? "#94a3b8" : "#64748b"} stopOpacity={0.08} />
    </linearGradient>
  );
}

/** Diagonal stripe pattern for missing-interval bands (matches GapBadge / legend). */
export function GapStripePatternDef({ id, d: dark }) {
  const stripe = dark ? "rgba(148,163,184,0.45)" : "rgba(100,116,139,0.4)";
  const bg = dark ? "rgba(148,163,184,0.14)" : "rgba(148,163,184,0.12)";
  return (
    <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="8" height="8" fill={bg} />
      <rect width="3" height="8" fill={stripe} />
    </pattern>
  );
}

/** Soft fill + no dashed outline — avoids the “disconnected vertical lines” box look. */
export function gapBandProps(d, patternId) {
  return {
    fill: patternId ? `url(#${patternId})` : (d ? "rgba(148,163,184,0.22)" : "rgba(148,163,184,0.16)"),
    stroke: "none",
    ifOverflow: "extendDomain",
  };
}

export function formatChartValue(value) {
  if (value == null || !Number.isFinite(Number(value))) return "";
  const n = Number(value);
  if (n === 0) return "";
  const abs = Math.abs(n);
  if (abs >= 10000) {
    const compact = `${(abs / 1000).toFixed(abs >= 100000 ? 0 : 1)}k`;
    return n < 0 ? `-${compact}` : compact;
  }
  return n.toLocaleString();
}

export function chartLabelStep(dataLength) {
  if (dataLength <= 0) return 1;
  if (dataLength <= 16) return 1;
  return Math.max(1, Math.ceil(dataLength / 12));
}

export function createTopValueLabel(d, dataLength, { everyBar = false, showZero = false } = {}) {
  const step = everyBar ? 1 : chartLabelStep(dataLength);
  const fill = d ? "#94a3b8" : "#64748b";
  return function TopValueLabel(props) {
    const { x, y, width, value, index } = props;
    if (index == null || index % step !== 0) return null;
    if (!chartBarLabelFits(width)) return null;
    const n = Number(value);
    const text = Number.isFinite(n) && n === 0 && showZero
      ? "0"
      : formatChartValue(value);
    if (!text) return null;
    return (
      <text x={x + (width || 0) / 2} y={(y ?? 0) - 4} fill={fill} textAnchor="middle" fontSize={9} fontWeight={600}>
        {text}
      </text>
    );
  };
}

export function createRightValueLabel(d, dataLength) {
  const fill = d ? "#94a3b8" : "#64748b";
  return function RightValueLabel(props) {
    const { x, y, width, height, value } = props;
    const text = formatChartValue(value);
    if (!text) return null;
    return (
      <text x={(x ?? 0) + (width || 0) + 6} y={(y ?? 0) + (height || 0) / 2} fill={fill} textAnchor="start" dominantBaseline="middle" fontSize={9} fontWeight={600}>
        {text}
      </text>
    );
  };
}

export function chartMarginWithLabels(base = {}) {
  return { top: 18, right: 8, bottom: 0, left: -10, ...base };
}

const CHART_MIN_W = 320;

export function xAxisInterval(dataLength) {
  return 0;
}

export function chartScrollClass(d) {
  return `mc-chart-scroll ${d ? "mc-chart-scroll--dark" : "mc-chart-scroll--light"}`;
}

export function McScrollableChart({
  dataLength,
  height = 240,
  intervalMinutes = 60,
  maxVisiblePoints = 48,
  d = false,
  children,
}) {
  const containerRef = useRef(null);
  const [containerW, setContainerW] = useState(CHART_MIN_W);
  const idealSlotW = chartSlotWidth(dataLength, intervalMinutes);
  const idealContentW = Math.max(CHART_MIN_W, 72 + dataLength * idealSlotW);
  const needsScroll = dataLength > maxVisiblePoints && idealContentW > containerW;
  const chartW = needsScroll ? idealContentW : containerW;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setContainerW(el.clientWidth || CHART_MIN_W);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [dataLength, intervalMinutes]);

  return (
    <div
      ref={containerRef}
      className={`w-full ${needsScroll ? `overflow-x-auto ${chartScrollClass(d)}` : "overflow-hidden"}`}
      style={{ height }}
    >
      <div style={{ width: needsScroll ? chartW : "100%", height }}>
        {children(chartW, needsScroll)}
      </div>
    </div>
  );
}
