import { useState, useMemo, useRef, useEffect, lazy, Suspense } from "react";
import {
  buildPeakStatsTable,
  buildPeakBoundSeries,
  formatIntervalClock12,
  PEAK_BOUND_COLORS,
  PEAK_BOUND_LABELS,
  PEAK_STATS_PERIOD_OPTIONS,
} from "../lib/peakStatsTable.js";

const BtFlowCompareModal = lazy(() =>
  import("./BtFlowCompare.jsx").then((m) => ({ default: m.BtFlowCompareModal }))
);

function formatPanelError(error) {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object" && error.summary) {
    return error.technical ? `${error.summary} (${error.technical})` : error.summary;
  }
  return "Something went wrong loading chart data.";
}

/** Floating left-side tab button for Data Visual (BT upload only). */
export function BtDataVisualTab({ open, onClick, loading, d }) {
  const base =
    "flex flex-col items-center justify-center gap-1 rounded-l-xl rounded-r-md border px-2 py-3 text-[10px] font-bold uppercase tracking-wider shadow-lg transition-all duration-150 w-[42px]";
  const tone = open
    ? d
      ? "border-violet-500 bg-violet-600 text-white"
      : "border-violet-400 bg-violet-600 text-white"
    : d
      ? "border-[#1e3052] bg-[#0a1525] text-slate-200 hover:border-violet-500/60"
      : "border-slate-300 bg-white text-slate-700 hover:border-violet-400";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label="Open data visual"
      title="Data Visual"
      className={`${base} ${tone}`}
    >
      <svg
        className={`w-3.5 h-3.5 flex-shrink-0 ${loading ? "animate-pulse" : ""}`}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <polyline points="1,12 5,7 8,9 11,4 15,6" />
        <line x1="1" y1="14" x2="15" y2="14" />
      </svg>
      <span className="[writing-mode:vertical-rl] rotate-180">Data Vis</span>
      {loading ? <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" /> : null}
    </button>
  );
}

/** Custom select with scrollable list (~10 visible rows). */
function ScrollableSelect({
  label,
  value,
  options,
  onChange,
  d,
  theme,
  className = "",
  maxVisible = 10,
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const selected = options.find((opt) => String(opt.value) === String(value));

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const triggerCls = d
    ? "bg-[#0a1525] border-[#1e3052] text-slate-200"
    : "bg-white border-slate-300 text-slate-900";
  const menuCls = d
    ? "bg-[#0a1525] border-[#1e3052] shadow-lg shadow-black/40"
    : "bg-white border-slate-300 shadow-lg";

  const maxHeightPx = maxVisible * 32;

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      {label ? (
        <label className={`block text-[11px] font-semibold mb-1 ${theme.textSub}`}>{label}</label>
      ) : null}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm ${triggerCls}`}
      >
        <span className="truncate">{selected?.label ?? "Select…"}</span>
        <span className={`text-[10px] flex-shrink-0 ${theme.textMuted}`}>{open ? "▲" : "▼"}</span>
      </button>
      {open ? (
        <ul
          role="listbox"
          className={`absolute left-0 right-0 z-30 mt-1 overflow-y-auto rounded-lg border py-1 ${menuCls}`}
          style={{ maxHeight: `${maxHeightPx}px` }}
        >
          {options.map((opt) => {
            const active = String(opt.value) === String(value);
            return (
              <li key={String(opt.value)}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-sm truncate ${
                    active
                      ? d
                        ? "bg-violet-900/50 text-violet-200"
                        : "bg-violet-100 text-violet-800"
                      : d
                      ? "text-slate-200 hover:bg-[#1e3052]/80"
                      : "text-slate-900 hover:bg-slate-100"
                  }`}
                >
                  {opt.label}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tiny pure-SVG line chart                                             */
/* ------------------------------------------------------------------ */

const PAD = { top: 28, right: 20, bottom: 58, left: 52 };
const CHART_H = 442;
const INNER_H = CHART_H - PAD.top - PAD.bottom;
const CHART_MIN_W = 720;
const SLOT_W = 40;
const FONT_AXIS_Y = 12;
const FONT_AXIS_X = 11;

/** Centered moving average: 2 intervals before + current + 2 intervals after. */
function computeCenteredMA(values, before = 2, after = 2) {
  return values.map((_, i) => {
    const start = Math.max(0, i - before);
    const end = Math.min(values.length - 1, i + after);
    const slice = values.slice(start, end + 1).filter((v) => v != null);
    if (!slice.length) return null;
    return Math.round(slice.reduce((a, b) => a + Number(b), 0) / slice.length);
  });
}

function chartCountLabel(v) {
  return v == null ? "null" : String(v);
}

function numericChartValues(values) {
  return (values || []).filter((v) => v != null).map(Number);
}

const SUDDEN_DROP_PCT = 40;
const SUDDEN_DROP_MIN_RUNNING_AVG = 10;

/** Flag intervals where actual count is ≥40% below running avg (high-count only). */
function detectSuddenDropCandidates(intervals, values, maValues) {
  if (!intervals?.length || !maValues?.length) return [];

  return intervals
    .map((label, i) => {
      const actual = values[i];
      const runningAvg = maValues[i];
      if (actual == null || runningAvg == null) return null;
      if (runningAvg < SUDDEN_DROP_MIN_RUNNING_AVG) return null;

      const pctBelow = Math.round(((runningAvg - actual) / runningAvg) * 100);
      if (pctBelow < SUDDEN_DROP_PCT) return null;

      return {
        index: i,
        time: formatIntervalTime(label),
        fullLabel: label,
        actual,
        runningAvg,
        pctBelow,
      };
    })
    .filter(Boolean);
}

function SuddenDropCheckList({ candidates, selectedIndex, onSelectIndex, theme, d }) {
  if (candidates.length === 0) {
    return (
      <p className={`text-xs mt-1 ${theme.textSub}`}>
        No intervals flagged — count is within {SUDDEN_DROP_PCT}% of running avg (high-count intervals only).
      </p>
    );
  }

  return (
    <div className="mt-1 w-full">
      <p className={`text-xs font-semibold mb-2 ${d ? "text-amber-300" : "text-amber-700"}`}>
        Intervals to check for sudden drop ({candidates.length})
      </p>
      <p className={`text-xs mb-2 ${theme.textSub}`}>Click an interval to highlight it on the chart.</p>
      <ul className="space-y-2">
        {candidates.map((item) => {
          const isSelected = selectedIndex === item.index;
          return (
            <li key={item.fullLabel}>
              <button
                type="button"
                onClick={() => onSelectIndex(isSelected ? null : item.index)}
                className={`w-full text-left text-xs px-3 py-2.5 rounded-lg border leading-relaxed transition-colors ${
                  isSelected
                    ? d
                      ? "bg-amber-500/20 border-amber-400 ring-1 ring-amber-400/60 text-amber-50"
                      : "bg-amber-100 border-amber-500 ring-1 ring-amber-400 text-amber-950"
                    : d
                      ? "bg-amber-950/25 border-amber-800/40 text-amber-100 hover:bg-amber-900/40 hover:border-amber-600/60"
                      : "bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100 hover:border-amber-300"
                }`}
              >
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className={`font-mono font-semibold ${d ? "text-amber-200" : "text-amber-800"}`}>
                    {item.time}
                  </span>
                  <span className={d ? "text-amber-400/80" : "text-amber-700/80"}>·</span>
                  <span>
                    Count <span className="font-semibold font-mono">{item.actual}</span>
                    {" vs "}
                    running avg <span className="font-semibold font-mono">{item.runningAvg}</span>
                  </span>
                </div>
                <p className={`mt-1 ${d ? "text-amber-300/90" : "text-amber-800/90"}`}>
                  {item.pctBelow}% below running avg — please verify this interval for sudden drop.
                </p>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Stretch chart to container width; scroll only when many intervals need more space. */
function useChartWidth(intervalCount) {
  const containerRef = useRef(null);
  const [containerW, setContainerW] = useState(CHART_MIN_W);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setContainerW(el.clientWidth || CHART_MIN_W);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [intervalCount]);

  const minContentW =
    PAD.left +
    PAD.right +
    Math.max(intervalCount - 1, 1) * SLOT_W;
  const chartW = Math.max(containerW, minContentW);
  const needsScroll = minContentW > containerW;

  return { containerRef, chartW, needsScroll };
}

function splitChartSegments(values) {
  const segments = [];
  let current = [];
  (values || []).forEach((v, i) => {
    if (v == null) {
      if (current.length) segments.push(current);
      current = [];
    } else {
      current.push({ i, v: Number(v) });
    }
  });
  if (current.length) segments.push(current);
  return segments;
}

function LineChart({ intervals, values, maValues, showRunningAvg, highlightIndex, onHighlightIndex, theme, d }) {
  const n = intervals?.length || 0;
  const { containerRef, chartW, needsScroll } = useChartWidth(n);

  useEffect(() => {
    if (highlightIndex == null || !containerRef.current || !needsScroll) return;
    const el = containerRef.current;
    const innerW = chartW - PAD.left - PAD.right;
    const x = PAD.left + (highlightIndex / Math.max(n - 1, 1)) * innerW;
    el.scrollTo({ left: Math.max(0, x - el.clientWidth / 2), behavior: "smooth" });
  }, [highlightIndex, chartW, n, needsScroll, containerRef]);

  if (!intervals || intervals.length === 0) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        No interval data available.
      </p>
    );
  }

  const innerW = chartW - PAD.left - PAD.right;
  const slotW = innerW / Math.max(n, 1);
  const maxVal = Math.max(
    ...numericChartValues(values),
    ...(showRunningAvg && maValues ? numericChartValues(maValues) : []),
    1,
  );
  const range = maxVal || 1;

  const xOf = (i) => PAD.left + (i / Math.max(n - 1, 1)) * innerW;
  const yOf = (v) => PAD.top + INNER_H - (v / range) * INNER_H;
  const actualSegments = splitChartSegments(values);
  const maSegments = showRunningAvg && maValues?.length ? splitChartSegments(maValues) : [];

  const yTickCount = 5;
  const yTicks = Array.from({ length: yTickCount + 1 }, (_, i) => {
    const val = Math.round((maxVal / yTickCount) * i);
    return { val, y: yOf(val) };
  });

  const lineColor = d ? "#818cf8" : "#6366f1";
  const maColor  = d ? "#fbbf24" : "#d97706";
  const gridColor = d ? "#1e3052" : "#e2e8f0";
  const axisColor = d ? "#475569" : "#94a3b8";
  const textColor = d ? "#94a3b8" : "#64748b";
  const dotFill = d ? "#0e1829" : "#fff";

  const showMa = showRunningAvg && maValues?.length > 0;
  const hi = highlightIndex;
  const hiValid = hi != null && hi >= 0 && hi < n;
  const highlightColor = d ? "#fbbf24" : "#d97706";

  return (
    <div
      ref={containerRef}
      className={`w-full ${needsScroll ? "overflow-x-auto" : ""}`}
      style={{ minHeight: CHART_H }}
    >
      <svg
        viewBox={`0 0 ${chartW} ${CHART_H}`}
        className="block h-auto"
        style={{ width: `${chartW}px`, height: `${CHART_H}px` }}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Vehicle count line chart"
      >
        {yTicks.map(({ val, y }) => (
          <line key={val} x1={PAD.left} y1={y} x2={chartW - PAD.right} y2={y}
            stroke={gridColor} strokeWidth="0.75" strokeDasharray={val === 0 ? "none" : "3 3"} />
        ))}
        {yTicks.map(({ val, y }) => (
          <text key={val} x={PAD.left - 8} y={y + 4} textAnchor="end"
            fontSize={FONT_AXIS_Y} fill={textColor} fontFamily="monospace">{val}</text>
        ))}
        {intervals.map((label, i) => {
          const timePart = label.split(" ")[1] || label;
          const isHi = hiValid && hi === i;
          return (
            <text key={i} x={xOf(i)} y={PAD.top + INNER_H + 20} textAnchor="middle"
              fontSize={FONT_AXIS_X}
              fill={isHi ? highlightColor : textColor}
              fontWeight={isHi ? "700" : "400"}
              fontFamily="monospace">{timePart}</text>
          );
        })}
        <line x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={PAD.top + INNER_H}
          stroke={axisColor} strokeWidth="1" />
        <line x1={PAD.left} y1={PAD.top + INNER_H} x2={chartW - PAD.right} y2={PAD.top + INNER_H}
          stroke={axisColor} strokeWidth="1" />
        {hiValid ? (
          <>
            <rect
              x={xOf(hi) - slotW / 2}
              y={PAD.top}
              width={slotW}
              height={INNER_H}
              fill={d ? "rgba(251,191,36,0.14)" : "rgba(251,191,36,0.2)"}
              rx="4"
            />
            <line
              x1={xOf(hi)}
              y1={PAD.top}
              x2={xOf(hi)}
              y2={PAD.top + INNER_H}
              stroke={highlightColor}
              strokeWidth="2"
              strokeDasharray="5 4"
              opacity="0.85"
            />
          </>
        ) : null}
        {actualSegments.map((segment, segIdx) => (
          <polygon
            key={`fill-${segIdx}`}
            points={[
              `${xOf(segment[0].i)},${PAD.top + INNER_H}`,
              ...segment.map(({ i, v }) => `${xOf(i)},${yOf(v)}`),
              `${xOf(segment[segment.length - 1].i)},${PAD.top + INNER_H}`,
            ].join(" ")}
            fill={d ? "rgba(99,102,241,0.07)" : "rgba(99,102,241,0.06)"}
          />
        ))}
        {showMa
          ? maSegments.map((segment, segIdx) => (
            <polyline
              key={`ma-${segIdx}`}
              points={segment.map(({ i, v }) => `${xOf(i)},${yOf(v)}`).join(" ")}
              fill="none"
              stroke={maColor}
              strokeWidth="3"
              strokeDasharray="6 3"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))
          : null}
        {actualSegments.map((segment, segIdx) => (
          <polyline
            key={`line-${segIdx}`}
            points={segment.map(({ i, v }) => `${xOf(i)},${yOf(v)}`).join(" ")}
            fill="none"
            stroke={lineColor}
            strokeWidth="3.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {n <= 50 && values.map((v, i) => {
          if (v == null) {
            return (
              <text
                key={`null-${i}`}
                x={xOf(i)}
                y={PAD.top + INNER_H - 8}
                textAnchor="middle"
                fontSize={FONT_AXIS_X}
                fill={d ? "#94a3b8" : "#64748b"}
                fontFamily="monospace"
                fontStyle="italic"
              >
                null
              </text>
            );
          }
          const isHi = hiValid && hi === i;
          return (
            <circle key={`nd-${i}`} cx={xOf(i)} cy={yOf(Number(v))}
              r={isHi ? 8 : 4}
              fill={isHi ? highlightColor : dotFill}
              stroke={isHi ? (d ? "#fff" : "#92400e") : lineColor}
              strokeWidth={isHi ? 2.5 : 2}
            />
          );
        })}
        {values.map((v, i) => (
          <rect key={`tip-${i}`} x={xOf(i) - slotW / 2} y={PAD.top}
            width={slotW} height={INNER_H} fill="transparent"
            className="cursor-pointer"
            onClick={() => onHighlightIndex?.(hi === i ? null : i)}>
            <title>{`${intervals[i]}  →  count: ${chartCountLabel(v)}${showMa && maValues ? `  |  avg: ${chartCountLabel(maValues[i])}` : ""}`}</title>
          </rect>
        ))}
      </svg>
    </div>
  );
}

function formatIntervalTime(label) {
  return (label || "").split(" ")[1] || label || "";
}

function formatPeakCell(value) {
  if (value == null) return "";
  return String(value);
}

function formatApproachPct(value) {
  if (value == null || !Number.isFinite(value)) return "";
  return `${value.toFixed(2)}%`;
}

function peakBoundColor(boundId, d) {
  const tone = PEAK_BOUND_COLORS[boundId];
  if (!tone) return d ? "#94a3b8" : "#64748b";
  return d ? tone.dark : tone.light;
}

function peakBoundHeaderClass(selected, lineGraphEnabled, d) {
  if (!lineGraphEnabled) return "";
  const base = "w-full rounded px-1 py-0.5 transition-colors ";
  if (selected) {
    return `${base} cursor-pointer ${
      d
        ? "bg-violet-600/35 ring-1 ring-violet-400/80 text-white"
        : "bg-violet-200 ring-1 ring-violet-500 text-violet-900"
    }`;
  }
  return `${base} cursor-pointer ${
    d ? "hover:bg-white/10 text-slate-100" : "hover:bg-white/70 text-slate-800"
  }`;
}

function PeakLineGraphHelp({ d, theme }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const panelCls = d
    ? "bg-[#0a1525] border-[#1e3052] text-slate-200 shadow-lg shadow-black/40"
    : "bg-white border-slate-300 text-slate-800 shadow-lg";

  return (
    <div ref={rootRef} className="relative flex-shrink-0 pb-0.5">
      <button
        type="button"
        aria-label="Line graph instructions"
        aria-expanded={open}
        title="How to use line graph"
        onClick={() => setOpen((v) => !v)}
        className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] font-bold leading-none transition-colors ${
          open
            ? d
              ? "border-violet-400 bg-violet-600/40 text-violet-100"
              : "border-violet-400 bg-violet-100 text-violet-700"
            : d
              ? "border-[#334155] text-slate-400 hover:border-violet-500/60 hover:text-violet-300"
              : "border-slate-300 text-slate-500 hover:border-violet-400 hover:text-violet-600"
        }`}
      >
        ?
      </button>
      {open ? (
        <div
          className={`absolute right-0 top-full z-40 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-lg border p-3 text-left text-xs leading-relaxed ${panelCls}`}
          role="dialog"
          aria-label="Line graph instructions"
        >
          <p className={`mb-2 font-semibold ${theme.text}`}>How to use</p>
          <ol className={`list-decimal space-y-1.5 pl-4 ${theme.textSub}`}>
            <li>Turn on <span className="font-medium">Line graph</span> to show the chart below the table.</li>
            <li>
              Click a table header — <span className="font-medium">Northbound</span>,{" "}
              <span className="font-medium">Southbound</span>, <span className="font-medium">Eastbound</span>,{" "}
              <span className="font-medium">Westbound</span>, or <span className="font-medium">Total</span> — to plot a line.
            </li>
            <li>Select one or more bounds (e.g. NB + SB, or all at once).</li>
            <li>Click a highlighted header again to hide that line.</li>
            <li>Line colors match the legend below the chart.</li>
          </ol>
        </div>
      ) : null}
    </div>
  );
}

/** Multi-series line chart for peak-stats bound totals (NB / SB / EB / WB / TOTAL). */
function PeakBoundLineChart({ intervals, seriesList, theme, d }) {
  const n = intervals?.length || 0;
  const { containerRef, chartW, needsScroll } = useChartWidth(n);

  if (!intervals?.length || !seriesList?.length) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        Select at least one bound header to plot.
      </p>
    );
  }

  const innerW = chartW - PAD.left - PAD.right;
  const maxVal = Math.max(
    1,
    ...seriesList.flatMap((s) => numericChartValues(s.values)),
  );
  const range = maxVal || 1;

  const xOf = (i) => PAD.left + (i / Math.max(n - 1, 1)) * innerW;
  const yOf = (v) => PAD.top + INNER_H - (v / range) * INNER_H;

  const yTickCount = 5;
  const yTicks = Array.from({ length: yTickCount + 1 }, (_, i) => {
    const val = Math.round((maxVal / yTickCount) * i);
    return { val, y: yOf(val) };
  });

  const gridColor = d ? "#1e3052" : "#e2e8f0";
  const axisColor = d ? "#475569" : "#94a3b8";
  const textColor = d ? "#94a3b8" : "#64748b";
  const dotFill = d ? "#0e1829" : "#fff";

  return (
    <div
      ref={containerRef}
      className={`w-full ${needsScroll ? "overflow-x-auto" : ""}`}
      style={{ minHeight: CHART_H }}
    >
      <svg
        viewBox={`0 0 ${chartW} ${CHART_H}`}
        className="block h-auto"
        style={{ width: `${chartW}px`, height: `${CHART_H}px` }}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Peak stats bound line chart"
      >
        {yTicks.map(({ val, y }) => (
          <line
            key={val}
            x1={PAD.left}
            y1={y}
            x2={chartW - PAD.right}
            y2={y}
            stroke={gridColor}
            strokeWidth="0.75"
            strokeDasharray={val === 0 ? "none" : "3 3"}
          />
        ))}
        {yTicks.map(({ val, y }) => (
          <text
            key={`y-${val}`}
            x={PAD.left - 8}
            y={y + 4}
            textAnchor="end"
            fontSize={FONT_AXIS_Y}
            fill={textColor}
            fontFamily="monospace"
          >
            {val}
          </text>
        ))}
        {intervals.map((label, i) => (
          <text
            key={i}
            x={xOf(i)}
            y={PAD.top + INNER_H + 20}
            textAnchor="middle"
            fontSize={FONT_AXIS_X}
            fill={textColor}
            fontFamily="monospace"
          >
            {formatIntervalClock12(label)}
          </text>
        ))}
        <line
          x1={PAD.left}
          y1={PAD.top}
          x2={PAD.left}
          y2={PAD.top + INNER_H}
          stroke={axisColor}
          strokeWidth="1"
        />
        <line
          x1={PAD.left}
          y1={PAD.top + INNER_H}
          x2={chartW - PAD.right}
          y2={PAD.top + INNER_H}
          stroke={axisColor}
          strokeWidth="1"
        />
        {seriesList.map((series) => {
          const color = peakBoundColor(series.id, d);
          const segments = splitChartSegments(series.values);
          return (
            <g key={series.id}>
              {segments.map((segment, segIdx) => (
                <polyline
                  key={`${series.id}-line-${segIdx}`}
                  points={segment.map(({ i, v }) => `${xOf(i)},${yOf(v)}`).join(" ")}
                  fill="none"
                  stroke={color}
                  strokeWidth="3"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))}
              {n <= 24
                ? series.values.map((v, i) => {
                    if (v == null) return null;
                    return (
                      <circle
                        key={`${series.id}-dot-${i}`}
                        cx={xOf(i)}
                        cy={yOf(Number(v))}
                        r={4}
                        fill={dotFill}
                        stroke={color}
                        strokeWidth="2"
                      />
                    );
                  })
                : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Data-Totals grid for Peak Times by Stat (AM / Noon / PM). */
function PeakStatsTable({
  table,
  periodLabel,
  theme,
  d,
  lineGraphEnabled,
  selectedBounds,
  onToggleBound,
}) {
  if (!table?.groups?.length) {
    return (
      <p className={`text-sm py-6 text-center ${theme.textSub}`}>
        No turning-movement columns found in this file.
      </p>
    );
  }
  if (!table.intervalRows.length) {
    return (
      <p className={`text-sm py-6 text-center ${theme.textSub}`}>
        No {periodLabel} intervals in this file.
      </p>
    );
  }

  const border = d ? "border-[#1e3052]" : "border-slate-300";
  const headBg = d ? "bg-[#0d2847] text-slate-100" : "bg-sky-100 text-slate-900";
  const subHeadBg = d ? "bg-[#122d52] text-slate-200" : "bg-sky-50 text-slate-800";
  const dataText = d ? "text-blue-300" : "text-blue-700";
  const nbCols = table.groups.reduce((n, g) => n + g.movements.length, 0);
  const cellPad = "px-1 py-1";
  const headPad = "px-1 py-1.5";
  const timePct = 7;
  const totalPct = 6;
  const movementPct = nbCols > 0 ? (100 - timePct - totalPct) / nbCols : 0;
  const cellBase = `border ${border} ${cellPad} align-middle`;
  const headBase = `border ${border} ${headPad} align-middle`;

  return (
    <div className="w-full overflow-x-auto">
      <table className={`table-fixed w-full border-collapse text-center text-xs ${theme.text}`}>
        <colgroup>
          <col style={{ width: `${timePct}%` }} />
          {table.groups.flatMap((group) =>
            group.movements.map((m) => (
              <col key={m.code} style={{ width: `${movementPct}%` }} />
            ))
          )}
          <col style={{ width: `${totalPct}%` }} />
        </colgroup>
        <thead>
          <tr className={headBg}>
            <th className={`${headBase} whitespace-nowrap`} rowSpan={2}>
              Time
            </th>
            {table.groups.map((group) => {
              const selected = selectedBounds?.has?.(group.id);
              const headerLabel = group.label;
              return (
                <th
                  key={group.id}
                  className={`${headBase} text-[10px] leading-tight font-semibold`}
                  colSpan={group.movements.length}
                >
                  {lineGraphEnabled ? (
                    <button
                      type="button"
                      title={`${selected ? "Hide" : "Show"} ${PEAK_BOUND_LABELS[group.id] || group.id} on line graph`}
                      onClick={() => onToggleBound?.(group.id)}
                      className={peakBoundHeaderClass(selected, lineGraphEnabled, d)}
                    >
                      {headerLabel}
                    </button>
                  ) : (
                    headerLabel
                  )}
                </th>
              );
            })}
            <th className={`${headBase} whitespace-nowrap`} rowSpan={2}>
              {lineGraphEnabled ? (
                <button
                  type="button"
                  title={`${selectedBounds?.has?.("TOTAL") ? "Hide" : "Show"} Total on line graph`}
                  onClick={() => onToggleBound?.("TOTAL")}
                  className={peakBoundHeaderClass(selectedBounds?.has?.("TOTAL"), lineGraphEnabled, d)}
                >
                  TOTAL
                </button>
              ) : (
                "TOTAL"
              )}
            </th>
          </tr>
          <tr className={subHeadBg}>
            {table.groups.map((group) => (
              group.movements.map((m) => (
                <th key={m.code} className={`${headBase} font-semibold whitespace-nowrap`}>
                  {m.code}
                </th>
              ))
            ))}
          </tr>
        </thead>
        <tbody>
          {table.intervalRows.map((row) => (
            <tr key={row.index} className={d ? "bg-[#081020]" : "bg-white"}>
              <td className={`${cellBase} text-center font-mono whitespace-nowrap ${theme.textSub}`}>
                {formatIntervalClock12(row.label)}
              </td>
              {table.groups.map((group) => (
                group.movements.map((m) => (
                  <td key={m.code} className={`${cellBase} font-mono tabular-nums ${dataText}`}>
                    {formatPeakCell(row.cells[m.code])}
                  </td>
                ))
              ))}
              <td className={`${cellBase} font-mono font-semibold tabular-nums ${dataText}`}>
                {row.rowTotal}
              </td>
            </tr>
          ))}
          <tr className={d ? "bg-[#0a1525]" : "bg-slate-50"}>
            <td className={`${headBase} text-left text-[10px] font-bold leading-tight whitespace-normal`}>
              TOTAL VOLUMES
            </td>
            {table.groups.map((group) => (
              group.movements.map((m) => (
                <td key={`tot-${m.code}`} className={`${cellBase} font-mono font-semibold tabular-nums`}>
                  {formatPeakCell(table.columnTotals[m.code])}
                </td>
              ))
            ))}
            <td className={`${cellBase} font-mono font-bold tabular-nums`}>
              {table.grandTotal}
            </td>
          </tr>
          <tr className={d ? "bg-[#0a1525]" : "bg-slate-50"}>
            <td className={`${headBase} text-left text-[10px] font-bold leading-tight whitespace-normal`}>
              APPROACH %&apos;s
            </td>
            {table.groups.map((group) => (
              group.movements.map((m) => (
                <td key={`pct-${m.code}`} className={`${cellBase} font-mono tabular-nums text-[10px]`}>
                  {formatApproachPct(table.approachPcts[m.code])}
                </td>
              ))
            ))}
            <td className={`${cellBase}`} />
          </tr>
          <tr className={d ? "bg-[#0a1525]" : "bg-slate-50"}>
            <td className={`${headBase} text-left text-[10px] font-bold whitespace-nowrap`}>PEAK HR</td>
            <td
              className={`${headBase} font-semibold text-[11px] ${d ? "text-red-400" : "text-red-600"}`}
              colSpan={nbCols}
            >
              {table.peakHour.label}
            </td>
            <td className={`${cellBase} font-mono font-bold tabular-nums`}>
              {table.peakHour.volume}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const HEAT_GREEN = { r: 34, g: 197, b: 94 };
const HEAT_RED = { r: 220, g: 38, b: 38 };

const HEAT_MISSING_BG = { dark: "#334155", light: "#e2e8f0" };

function heatCellColor(value, maxVal, d) {
  if (value == null) return d ? HEAT_MISSING_BG.dark : HEAT_MISSING_BG.light;
  const t = maxVal > 0 ? Math.min(1, value / maxVal) : 0;
  const r = Math.round(HEAT_GREEN.r + (HEAT_RED.r - HEAT_GREEN.r) * t);
  const g = Math.round(HEAT_GREEN.g + (HEAT_RED.g - HEAT_GREEN.g) * t);
  const b = Math.round(HEAT_GREEN.b + (HEAT_RED.b - HEAT_GREEN.b) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

function heatCellTextColor(value, maxVal, d) {
  if (value == null) return d ? "#cbd5e1" : "#64748b";
  const t = maxVal > 0 ? value / maxVal : 0;
  return t >= 0.45 ? "#ffffff" : "#0f172a";
}

/**
 * Heat map grid — time intervals on the left (rows), directions across the top (columns).
 * Green = low counts, red = higher counts.
 */
function HeatMapGrid({ intervals, movements, series, intervalStartIndex = 0, theme, d }) {
  const { matrix, columnTotals } = useMemo(() => {
    const rows = intervals.map((_, rowIdx) => {
      const srcIdx = intervalStartIndex + rowIdx;
      return movements.map((mv) => {
        const v = series?.[mv]?.values?.[srcIdx];
        return v == null ? null : v;
      });
    });
    const totals = movements.map((_, colIdx) => {
      let sum = 0;
      let hasAny = false;
      rows.forEach((row) => {
        const v = row[colIdx];
        if (v != null) {
          sum += v;
          hasAny = true;
        }
      });
      return hasAny ? sum : null;
    });
    return { matrix: rows, columnTotals: totals };
  }, [intervals, movements, series, intervalStartIndex]);

  const { maxMovementVal, maxTotalVal } = useMemo(() => {
    let movementMax = 0;
    matrix.forEach((row) => {
      row.forEach((v) => {
        if (v != null && v > movementMax) movementMax = v;
      });
    });
    let totalMax = 0;
    columnTotals.forEach((v) => {
      if (v != null && v > totalMax) totalMax = v;
    });
    return { maxMovementVal: movementMax, maxTotalVal: totalMax };
  }, [matrix, columnTotals]);

  if (!intervals.length || !movements.length) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        No interval or direction data available.
      </p>
    );
  }

  const headerBg = d ? "#0a1525" : "#f8fafc";
  const borderClr = d ? "#1e3052" : "#e2e8f0";
  const stickyText = d ? "text-slate-300" : "text-slate-600";
  const stickyHeaderStyle = {
    backgroundColor: headerBg,
    borderColor: borderClr,
    // Cover sub-pixel gaps above sticky headers while scrolling (border-collapse artifact).
    boxShadow: `0 -4px 0 0 ${headerBg}, 0 4px 0 0 ${headerBg}`,
  };
  const stickyTimeStyle = {
    ...stickyHeaderStyle,
    boxShadow: `0 -4px 0 0 ${headerBg}, 0 4px 0 0 ${headerBg}, 4px 0 0 0 ${headerBg}`,
  };
  const stickyTotalRowStyle = {
    backgroundColor: headerBg,
    borderColor: borderClr,
    boxShadow: `0 -4px 0 0 ${headerBg}`,
  };
  const stickyTotalCornerStyle = {
    ...stickyTotalRowStyle,
    boxShadow: `0 -4px 0 0 ${headerBg}, 4px 0 0 0 ${headerBg}`,
  };

  return (
    <div className="relative isolate w-full overflow-auto max-h-[min(520px,70vh)] [transform:translateZ(0)]">
      <table className="border-separate border-spacing-0 text-xs w-max min-w-full">
        <thead>
          <tr>
            <th
              className={`sticky left-0 top-0 z-30 px-2 py-2 text-left font-semibold border ${stickyText}`}
              style={stickyTimeStyle}
            >
              Time
            </th>
            {movements.map((mv) => (
              <th
                key={mv}
                className={`sticky top-0 z-20 px-2 py-2 text-center font-semibold font-mono border ${stickyText}`}
                style={{ ...stickyHeaderStyle, minWidth: 44 }}
              >
                {mv}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {intervals.map((label, rowIdx) => (
            <tr key={label}>
              <td
                className={`sticky left-0 z-10 px-2 py-1 font-mono whitespace-nowrap border ${stickyText}`}
                style={{
                  backgroundColor: headerBg,
                  borderColor: borderClr,
                  boxShadow: `4px 0 0 0 ${headerBg}`,
                }}
              >
                {formatIntervalTime(label)}
              </td>
              {movements.map((mv, colIdx) => {
                const v = matrix[rowIdx][colIdx];
                const isMissing = v == null;
                return (
                  <td
                    key={`${label}-${mv}`}
                    className="px-1.5 py-1 text-center font-mono tabular-nums border"
                    style={{
                      backgroundColor: heatCellColor(v, maxMovementVal, d),
                      color: heatCellTextColor(v, maxMovementVal, d),
                      borderColor: borderClr,
                      minWidth: 44,
                      fontStyle: isMissing ? "italic" : "normal",
                    }}
                    title={`${label} · ${mv} → ${isMissing ? "missing" : v}`}
                  >
                    {isMissing ? "missing" : v}
                  </td>
                );
              })}
            </tr>
          ))}
          <tr>
            <td
              className={`sticky bottom-0 left-0 z-20 px-2 py-1.5 font-bold whitespace-nowrap border ${stickyText}`}
              style={stickyTotalCornerStyle}
            >
              TOTAL VOLUMES
            </td>
            {movements.map((mv, colIdx) => {
              const v = columnTotals[colIdx];
              const isMissing = v == null;
              return (
                <td
                  key={`total-${mv}`}
                  className="sticky bottom-0 z-10 px-1.5 py-1.5 text-center font-mono font-semibold tabular-nums border"
                  style={{
                    backgroundColor: heatCellColor(v, maxTotalVal, d),
                    color: heatCellTextColor(v, maxTotalVal, d),
                    borderColor: borderClr,
                    borderTopWidth: 2,
                    minWidth: 44,
                    fontStyle: isMissing ? "italic" : "normal",
                    boxShadow: stickyTotalRowStyle.boxShadow,
                  }}
                  title={`${mv} total → ${isMissing ? "missing" : v}`}
                >
                  {isMissing ? "missing" : v}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function HeatMapScaleBar({ label, maxVal, theme, d }) {
  const sampleMax = maxVal > 0 ? maxVal : 1;
  return (
    <div className="flex flex-col gap-1 min-w-[140px] flex-1 max-w-xs">
      <span className={`text-[10px] font-medium ${theme.textSub}`}>{label}</span>
      <div className="flex items-center gap-2">
        <span className={`text-[10px] ${theme.textMuted}`}>0</span>
        <div
          className="h-2 flex-1 rounded-full border border-slate-400/20"
          style={{
            background: `linear-gradient(to right, ${heatCellColor(0, sampleMax, d)}, ${heatCellColor(
              Math.round(sampleMax * 0.35),
              sampleMax,
              d,
            )}, ${heatCellColor(sampleMax, sampleMax, d)})`,
          }}
        />
        <span className={`text-[10px] tabular-nums ${theme.textMuted}`}>{maxVal}</span>
      </div>
    </div>
  );
}

function HeatMapLegend({ movementMaxVal, totalMaxVal, theme, d }) {
  const movementSample = movementMaxVal > 0 ? movementMaxVal : 1;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-4 text-xs">
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-3 rounded-sm border border-slate-400/30"
            style={{ backgroundColor: heatCellColor(0, movementSample, d) }}
          />
          <span className={d ? "text-emerald-400" : "text-emerald-600"}>Low (Green)</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-3 rounded-sm border border-slate-400/30"
            style={{ backgroundColor: heatCellColor(Math.max(1, Math.round(movementSample * 0.15)), movementSample, d) }}
          />
          <span className={theme.textSub}>Mid</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-3 rounded-sm border border-slate-400/30"
            style={{ backgroundColor: heatCellColor(movementSample, movementSample, d) }}
          />
          <span className={d ? "text-red-400" : "text-red-600"}>High (Red)</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-3 rounded-sm border border-slate-400/30"
            style={{ backgroundColor: heatCellColor(null, movementSample, d) }}
          />
          <span className={theme.textSub}>Missing (blank)</span>
        </span>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:gap-6">
        <HeatMapScaleBar label="Intervals" maxVal={movementMaxVal} theme={theme} d={d} />
        <HeatMapScaleBar label="Direction totals" maxVal={totalMaxVal} theme={theme} d={d} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main panel                                                           */
/* ------------------------------------------------------------------ */

export function BtDataVisualPanel({
  projectId,
  result,
  loading,
  error,
  onClose,
  onRecheck,
  theme,
  d,
}) {
  const files = result?.files || [];
  const [selectedFile, setSelectedFile] = useState(0);
  const [selectedMovement, setSelectedMovement] = useState(null);
  const [visualType, setVisualType] = useState("line");
  const [fromIdx, setFromIdx] = useState(null);
  const [toIdx, setToIdx] = useState(null);
  const [showRunningAvg, setShowRunningAvg] = useState(true);
  const [highlightedIntervalIdx, setHighlightedIntervalIdx] = useState(null);
  const [flowCompareOpen, setFlowCompareOpen] = useState(false);
  const [peakPeriod, setPeakPeriod] = useState("AM");
  const [peakLineGraphEnabled, setPeakLineGraphEnabled] = useState(false);
  const [peakSelectedBounds, setPeakSelectedBounds] = useState(() => new Set(["TOTAL"]));

  // Reset all selections when result changes
  useEffect(() => {
    setSelectedFile(0);
    setSelectedMovement(null);
    setVisualType("line");
    setFromIdx(null);
    setToIdx(null);
    setShowRunningAvg(true);
    setHighlightedIntervalIdx(null);
    setPeakPeriod("AM");
    setPeakLineGraphEnabled(false);
    setPeakSelectedBounds(new Set(["TOTAL"]));
  }, [result]);

  useEffect(() => {
    setPeakSelectedBounds(new Set(["TOTAL"]));
  }, [selectedFile, peakPeriod]);

  useEffect(() => {
    setHighlightedIntervalIdx(null);
  }, [selectedFile, selectedMovement, fromIdx, toIdx, visualType]);

  const file = files[selectedFile] ?? null;
  const movements = file?.movements || [];

  // Auto-select first movement if none selected
  const activeMovement = selectedMovement && movements.includes(selectedMovement)
    ? selectedMovement
    : movements[0] ?? null;

  const series = activeMovement ? file?.series?.[activeMovement] : null;
  const allIntervals = file?.intervals || [];
  const allValues = series?.values || [];

  // Apply time-range filter
  const fStart = fromIdx ?? 0;
  const fEnd   = toIdx   ?? Math.max(allIntervals.length - 1, 0);
  const intervals = allIntervals.slice(fStart, fEnd + 1);
  const values    = allValues.slice(fStart, fEnd + 1);

  // Running average computed on full series first (better context at edges),
  // then sliced to match the filtered window.
  const maValues = useMemo(() => {
    if (allValues.length === 0) return [];
    return computeCenteredMA(allValues).slice(fStart, fEnd + 1);
  }, [allValues, fStart, fEnd]);

  const suddenDropCandidates = useMemo(
    () => detectSuddenDropCandidates(intervals, values, maValues),
    [intervals, values, maValues]
  );

  // Time options for the From/To dropdowns
  const timeOptions = useMemo(
    () => allIntervals.map((label, i) => ({ value: i, label: formatIntervalTime(label) })),
    [allIntervals]
  );

  const heatMapScale = useMemo(() => {
    if (!file?.series || !movements.length) {
      return { movementMaxVal: 0, totalMaxVal: 0 };
    }
    let movementMax = 0;
    const columnSums = movements.map(() => ({ sum: 0, hasAny: false }));
    for (let i = fStart; i <= fEnd; i += 1) {
      movements.forEach((mv, colIdx) => {
        const v = file.series?.[mv]?.values?.[i];
        if (v != null) {
          if (v > movementMax) movementMax = v;
          columnSums[colIdx].sum += v;
          columnSums[colIdx].hasAny = true;
        }
      });
    }
    let totalMax = 0;
    columnSums.forEach(({ sum, hasAny }) => {
      if (hasAny && sum > totalMax) totalMax = sum;
    });
    return { movementMaxVal: movementMax, totalMaxVal: totalMax };
  }, [file, movements, fStart, fEnd]);

  const peakStatsTable = useMemo(() => {
    if (!file || visualType !== "peak") return null;
    return buildPeakStatsTable(file, peakPeriod);
  }, [file, visualType, peakPeriod]);

  const peakPeriodLabel = PEAK_STATS_PERIOD_OPTIONS.find((o) => o.id === peakPeriod)?.label || peakPeriod;

  const peakBoundChart = useMemo(() => {
    if (!peakStatsTable) return null;
    return buildPeakBoundSeries(peakStatsTable);
  }, [peakStatsTable]);

  const activePeakLineSeries = useMemo(() => {
    if (!peakBoundChart?.bounds?.length) return [];
    return peakBoundChart.bounds.filter((b) => peakSelectedBounds.has(b.id));
  }, [peakBoundChart, peakSelectedBounds]);

  const togglePeakBound = (boundId) => {
    setPeakSelectedBounds((prev) => {
      const next = new Set(prev);
      if (next.has(boundId)) next.delete(boundId);
      else next.add(boundId);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className={`text-base font-bold ${theme.text}`}>Data Visual</h3>
          <p className={`text-xs mt-0.5 ${theme.textSub}`}>
            Vehicle counts · 15-min intervals · per direction
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {files.length > 0 ? (
            <button
              onClick={() => setFlowCompareOpen(true)}
              className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
                d
                  ? "border-violet-700/60 text-violet-300 hover:bg-violet-950/40"
                  : "border-violet-300 text-violet-700 hover:bg-violet-50"
              }`}
            >
              Flow Compare
            </button>
          ) : null}
          <button
            onClick={onRecheck}
            disabled={loading}
            className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
              loading
                ? theme.btnDisabled
                : d
                ? "border-[#1e3052] text-blue-400 hover:bg-[#1e3052]/60"
                : "border-slate-300 text-blue-700 hover:bg-slate-100"
            }`}
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
          <button
            onClick={onClose}
            className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
              d
                ? "border-[#1e3052] text-slate-400 hover:bg-[#1e3052]/60"
                : "border-slate-300 text-slate-600 hover:bg-slate-100"
            }`}
          >
            Close
          </button>
        </div>
      </div>

      {/* Meta */}
      <div
        className={`text-xs px-3 py-2.5 rounded-lg border ${
          d ? "bg-[#081020] border-[#1e3052]" : "bg-slate-50 border-slate-200"
        }`}
      >
        <span className={theme.textSub}>
          Project ID: <span className={`font-semibold ${theme.text}`}>{projectId || "—"}</span>
        </span>
      </div>

      {/* Loading */}
      {loading && (
        <div className={`flex items-center gap-3 text-sm ${theme.textSub}`}>
          <svg
            className="w-4 h-4 animate-spin flex-shrink-0"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
          Fetching data from database…
        </div>
      )}

      {/* Error */}
      {!loading && error && (
        <div
          className={`text-sm px-3 py-2.5 rounded-lg border ${
            d
              ? "bg-red-950/30 border-red-800/40 text-red-300"
              : "bg-red-50 border-red-300 text-red-700"
          }`}
        >
          {formatPanelError(error)}
        </div>
      )}

      {/* No data */}
      {!loading && !error && files.length === 0 && (
        <p className={`text-sm ${theme.textSub}`}>
          No chart data found in the database for the uploaded files yet.
        </p>
      )}

      {/* Chart area */}
      {!loading && !error && files.length > 0 && (
        <div className="flex w-full flex-col gap-4 items-start">
          <div className="flex w-full flex-wrap items-end gap-3">
            {/* File dropdown */}
            {files.length > 1 ? (
              <ScrollableSelect
                label="File"
                value={selectedFile}
                maxVisible={10}
                options={files.map((f, idx) => ({
                  value: idx,
                  label: f.file_name,
                }))}
                onChange={(val) => {
                  setSelectedFile(Number(val));
                  setSelectedMovement(null);
                  setFromIdx(null);
                  setToIdx(null);
                }}
                d={d}
                theme={theme}
                className="w-full max-w-xs min-w-[220px] sm:w-auto sm:flex-1 sm:max-w-md"
              />
            ) : null}

            {/* Visual type */}
            <ScrollableSelect
              label="Visual Type"
              value={visualType}
              maxVisible={10}
              options={[
                { value: "line", label: "Line Graph" },
                { value: "heatmap", label: "Heat Map" },
                { value: "peak", label: "Peak Times by Stat" },
              ]}
              onChange={(val) => setVisualType(val)}
              d={d}
              theme={theme}
              className="w-full max-w-xs min-w-[180px] sm:w-auto"
            />

            {/* Direction — hidden for heat map and peak table */}
            {visualType !== "heatmap" && visualType !== "peak" && movements.length > 0 ? (
              <ScrollableSelect
                label="Direction"
                value={activeMovement || ""}
                maxVisible={10}
                options={movements.map((mv) => ({ value: mv, label: mv }))}
                onChange={(val) => {
                  setSelectedMovement(val);
                  setFromIdx(null);
                  setToIdx(null);
                }}
                d={d}
                theme={theme}
                className="w-full max-w-[120px] sm:w-auto"
              />
            ) : null}

            {/* Time period — peak table only */}
            {visualType === "peak" ? (
              <ScrollableSelect
                label="Time"
                value={peakPeriod}
                maxVisible={10}
                options={PEAK_STATS_PERIOD_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
                onChange={(val) => setPeakPeriod(val)}
                d={d}
                theme={theme}
                className="w-full max-w-[100px] sm:w-auto"
              />
            ) : null}

            {/* Time filter — From */}
            {visualType !== "peak" && timeOptions.length > 1 ? (
              <ScrollableSelect
                label="From"
                value={fromIdx ?? 0}
                maxVisible={10}
                options={timeOptions}
                onChange={(val) => {
                  const idx = Number(val);
                  setFromIdx(idx);
                  if (toIdx !== null && idx > toIdx) setToIdx(idx);
                }}
                d={d}
                theme={theme}
                className="w-full max-w-[90px] sm:w-auto"
              />
            ) : null}

            {/* Time filter — To */}
            {visualType !== "peak" && timeOptions.length > 1 ? (
              <ScrollableSelect
                label="To"
                value={toIdx ?? timeOptions.length - 1}
                maxVisible={10}
                options={timeOptions}
                onChange={(val) => {
                  const idx = Number(val);
                  setToIdx(idx);
                  if (fromIdx !== null && idx < fromIdx) setFromIdx(idx);
                }}
                d={d}
                theme={theme}
                className="w-full max-w-[90px] sm:w-auto"
              />
            ) : null}

            {/* Running avg toggle — line graph only */}
            {visualType === "line" ? (
              <label
                className={`flex items-center gap-2 cursor-pointer select-none pb-0.5 ${
                  d ? "text-slate-300" : "text-slate-700"
                }`}
              >
                <span className={`text-xs font-medium ${theme.textSub}`}>Running avg</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showRunningAvg}
                  onClick={() => setShowRunningAvg((v) => !v)}
                  className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border transition-colors ${
                    showRunningAvg
                      ? d
                        ? "bg-amber-500/80 border-amber-400"
                        : "bg-amber-500 border-amber-500"
                      : d
                        ? "bg-[#1e3052] border-[#334155]"
                        : "bg-slate-200 border-slate-300"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      showRunningAvg ? "translate-x-4" : "translate-x-0.5"
                    } mt-0.5`}
                  />
                </button>
              </label>
            ) : null}

            {/* Line graph toggle + help — peak table, pinned right */}
            {visualType === "peak" ? (
              <div
                className={`ml-auto flex flex-shrink-0 items-end gap-3 pb-0.5 ${
                  d ? "text-slate-300" : "text-slate-700"
                }`}
              >
                <label className="flex cursor-pointer select-none items-center gap-2">
                  <span className={`text-xs font-medium ${theme.textSub}`}>Line graph</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={peakLineGraphEnabled}
                    onClick={() => setPeakLineGraphEnabled((v) => !v)}
                    className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border transition-colors ${
                      peakLineGraphEnabled
                        ? d
                          ? "bg-violet-500/80 border-violet-400"
                          : "bg-violet-500 border-violet-500"
                        : d
                          ? "bg-[#1e3052] border-[#334155]"
                          : "bg-slate-200 border-slate-300"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        peakLineGraphEnabled ? "translate-x-4" : "translate-x-0.5"
                      } mt-0.5`}
                    />
                  </button>
                </label>
                <PeakLineGraphHelp d={d} theme={theme} />
              </div>
            ) : null}
          </div>

          {/* Chart title */}
          {file && (visualType === "heatmap" ? movements.length > 0 : visualType === "peak" || activeMovement) && (
            <div className="flex w-full items-center justify-between gap-2">
              <p className={`text-xs font-semibold ${theme.text}`}>
                {visualType === "heatmap" ? (
                  <>
                    {file.file_name}
                    <span className={`ml-2 font-normal ${theme.textSub}`}>
                      ({allIntervals.length} intervals × {movements.length} directions)
                    </span>
                  </>
                ) : visualType === "peak" ? (
                  <>
                    {file.file_name}
                    <span className={`ml-2 font-normal ${theme.textSub}`}>
                      ({peakPeriodLabel}
                      {peakStatsTable?.intervalRows?.length
                        ? ` · ${peakStatsTable.intervalRows.length} interval${peakStatsTable.intervalRows.length !== 1 ? "s" : ""}`
                        : ""})
                    </span>
                  </>
                ) : (
                  <>
                    {file.file_name} — {activeMovement}
                    <span className={`ml-2 font-normal ${theme.textSub}`}>
                      ({intervals.length} interval{intervals.length !== 1 ? "s" : ""}
                      {intervals.length < allIntervals.length
                        ? ` of ${allIntervals.length}`
                        : ""})
                    </span>
                  </>
                )}
              </p>
              {visualType === "line" && suddenDropCandidates.length > 0 ? (
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                    d
                      ? "bg-amber-900/40 text-amber-300 border border-amber-700/40"
                      : "bg-amber-100 text-amber-800 border border-amber-300"
                  }`}
                >
                  {suddenDropCandidates.length} to check
                </span>
              ) : null}
            </div>
          )}

          {/* Line graph */}
          {visualType === "line" && activeMovement && intervals.length > 0 && (
            <div
              className={`w-full rounded-xl border p-3 pt-4 ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-white border-slate-200"
              }`}
            >
              <LineChart
                intervals={intervals}
                values={values}
                maValues={maValues}
                showRunningAvg={showRunningAvg}
                highlightIndex={highlightedIntervalIdx}
                onHighlightIndex={setHighlightedIntervalIdx}
                theme={theme}
                d={d}
              />
            </div>
          )}

          {/* Heat map — time rows × direction columns */}
          {visualType === "heatmap" && movements.length > 0 && intervals.length > 0 && (
            <div
              className={`w-full overflow-hidden rounded-xl border ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-white border-slate-200"
              }`}
            >
              <HeatMapGrid
                intervals={intervals}
                movements={movements}
                series={file?.series}
                intervalStartIndex={fStart}
                theme={theme}
                d={d}
              />
            </div>
          )}

          {/* Peak times — Data-Totals table + optional bound line graph */}
          {visualType === "peak" && file && (
            <div
              className={`w-full overflow-hidden rounded-xl border ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-white border-slate-200"
              }`}
            >
              <PeakStatsTable
                table={peakStatsTable}
                periodLabel={peakPeriodLabel}
                theme={theme}
                d={d}
                lineGraphEnabled={peakLineGraphEnabled}
                selectedBounds={peakSelectedBounds}
                onToggleBound={togglePeakBound}
              />
              {peakLineGraphEnabled ? (
                <div className={`border-t p-3 ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
                  {activePeakLineSeries.length > 0 ? (
                    <>
                      <PeakBoundLineChart
                        intervals={peakBoundChart?.intervals || []}
                        seriesList={activePeakLineSeries}
                        theme={theme}
                        d={d}
                      />
                      <div className="mt-3 flex flex-wrap gap-3 text-xs">
                        {activePeakLineSeries.map((series) => (
                          <span key={series.id} className="flex items-center gap-1.5">
                            <span
                              className="inline-block h-0.5 w-6 rounded"
                              style={{ backgroundColor: peakBoundColor(series.id, d) }}
                            />
                            <span className={theme.textSub}>
                              {PEAK_BOUND_LABELS[series.id] || series.label}
                            </span>
                          </span>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className={`text-sm text-center py-6 ${theme.textSub}`}>
                      Click Northbound, Southbound, Eastbound, Westbound, or Total in the table header to plot lines.
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {visualType === "line" ? (
            <>
              {/* Legend */}
              <div className="flex flex-wrap gap-4 text-sm">
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-7 h-0.5 rounded"
                    style={{ backgroundColor: d ? "#818cf8" : "#6366f1" }}
                  />
                  <span className={theme.textSub}>Actual count</span>
                </span>
                {showRunningAvg ? (
                  <span className="flex items-center gap-1.5">
                    <svg width="28" height="2" className="inline-block">
                      <line x1="0" y1="1" x2="28" y2="1"
                        stroke={d ? "#fbbf24" : "#d97706"}
                        strokeWidth="2" strokeDasharray="6 3" />
                    </svg>
                    <span className={d ? "text-amber-400" : "text-amber-600"}>Running avg</span>
                  </span>
                ) : null}
              </div>

              {activeMovement ? (
                <SuddenDropCheckList
                  candidates={suddenDropCandidates}
                  selectedIndex={highlightedIntervalIdx}
                  onSelectIndex={setHighlightedIntervalIdx}
                  theme={theme}
                  d={d}
                />
              ) : null}
            </>
          ) : visualType === "heatmap" ? (
            <HeatMapLegend
              movementMaxVal={heatMapScale.movementMaxVal}
              totalMaxVal={heatMapScale.totalMaxVal}
              theme={theme}
              d={d}
            />
          ) : null}
        </div>
      )}

      {flowCompareOpen ? (
        <Suspense fallback={null}>
          <BtFlowCompareModal
            open
            onClose={() => setFlowCompareOpen(false)}
            result={result}
            projectId={projectId}
            theme={theme}
            d={d}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
