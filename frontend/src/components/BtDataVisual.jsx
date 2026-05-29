import { useState, useMemo, useRef, useEffect } from "react";

export const DATA_VIS_DB_CHECK_BLOCK_MESSAGE =
  "Please check DB Check first. There is a problem with your data.";

export const DATA_VIS_DB_CHECK_WAIT_MESSAGE =
  "Please wait while DB Check finishes.";

export const DATA_VIS_DB_CHECK_PENDING_MESSAGE =
  "Please complete DB Check first.";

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

const PAD = { top: 20, right: 16, bottom: 48, left: 40 };
const CHART_H = 260;
const INNER_H = CHART_H - PAD.top - PAD.bottom;

function LineChart({ intervals, values, suddenDrops, theme, d }) {
  const containerRef = useRef(null);

  if (!intervals || intervals.length === 0) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        No interval data available.
      </p>
    );
  }

  const n = intervals.length;
  const chartW = Math.max(680, PAD.left + PAD.right + Math.max(n - 1, 1) * 36);
  const innerW = chartW - PAD.left - PAD.right;
  const slotW = innerW / Math.max(n, 1);
  const maxVal = Math.max(...values, 1);
  const minVal = 0;
  const range = maxVal - minVal || 1;

  // X helpers
  const xOf = (i) => PAD.left + (i / Math.max(n - 1, 1)) * innerW;
  // Y helpers (0 at bottom)
  const yOf = (v) => PAD.top + INNER_H - ((v - minVal) / range) * INNER_H;

  // Build polyline points
  const pts = values.map((v, i) => `${xOf(i)},${yOf(v)}`).join(" ");

  // Y axis ticks
  const yTickCount = 5;
  const yTicks = Array.from({ length: yTickCount + 1 }, (_, i) => {
    const val = Math.round((maxVal / yTickCount) * i);
    return { val, y: yOf(val) };
  });

  // X axis ticks — show each interval (15-minute granularity)
  const xTicks = intervals.map((label, i) => ({ label, i }));

  // Drop segments (coloured red between i-1 and i)
  const dropSegments = (suddenDrops || [])
    .map((drop, i) => (drop && i > 0 ? { i1: i - 1, i2: i } : null))
    .filter(Boolean);

  const lineColor = d ? "#818cf8" : "#6366f1"; // indigo
  const dropColor = "#ef4444"; // red-500
  const gridColor = d ? "#1e3052" : "#e2e8f0";
  const axisColor = d ? "#475569" : "#94a3b8";
  const textColor = d ? "#94a3b8" : "#64748b";
  const dotFill = d ? "#0e1829" : "#fff";
  const dropDotFill = d ? "#450a0a" : "#fee2e2";

  return (
    <div ref={containerRef} className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${chartW} ${CHART_H}`}
        className="block h-auto"
        style={{ width: `${chartW}px`, minWidth: "680px" }}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Vehicle count line chart"
      >
        {/* Grid lines */}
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

        {/* Y axis labels */}
        {yTicks.map(({ val, y }) => (
          <text
            key={val}
            x={PAD.left - 6}
            y={y + 4}
            textAnchor="end"
            fontSize="10"
            fill={textColor}
            fontFamily="monospace"
          >
            {val}
          </text>
        ))}

        {/* X axis labels */}
        {xTicks.map(({ label, i }) => {
          const timePart = label.split(" ")[1] || label;
          return (
            <text
              key={i}
              x={xOf(i)}
              y={PAD.top + INNER_H + 16}
              textAnchor="middle"
              fontSize="9"
              fill={textColor}
              fontFamily="monospace"
            >
              {timePart}
            </text>
          );
        })}

        {/* Axis lines */}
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

        {/* Area fill (subtle) */}
        <polygon
          points={[
            `${xOf(0)},${PAD.top + INNER_H}`,
            ...values.map((v, i) => `${xOf(i)},${yOf(v)}`),
            `${xOf(n - 1)},${PAD.top + INNER_H}`,
          ].join(" ")}
          fill={d ? "rgba(99,102,241,0.08)" : "rgba(99,102,241,0.07)"}
        />

        {/* Normal line */}
        <polyline
          points={pts}
          fill="none"
          stroke={lineColor}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Drop segments in red */}
        {dropSegments.map(({ i1, i2 }) => (
          <line
            key={`drop-${i1}`}
            x1={xOf(i1)}
            y1={yOf(values[i1])}
            x2={xOf(i2)}
            y2={yOf(values[i2])}
            stroke={dropColor}
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        ))}

        {/* Dots on drop points */}
        {(suddenDrops || []).map((drop, i) =>
          drop ? (
            <circle
              key={`dd-${i}`}
              cx={xOf(i)}
              cy={yOf(values[i])}
              r="4.5"
              fill={dropDotFill}
              stroke={dropColor}
              strokeWidth="1.75"
            />
          ) : null
        )}

        {/* Normal dots (only when n is small enough) */}
        {n <= 50 &&
          values.map((v, i) =>
            !(suddenDrops || [])[i] ? (
              <circle
                key={`nd-${i}`}
                cx={xOf(i)}
                cy={yOf(v)}
                r="2.5"
                fill={dotFill}
                stroke={lineColor}
                strokeWidth="1.25"
              />
            ) : null
          )}

        {/* Tooltip area — invisible rects per interval for hover title */}
        {values.map((v, i) => (
          <rect
            key={`tip-${i}`}
            x={xOf(i) - slotW / 2}
            y={PAD.top}
            width={slotW}
            height={INNER_H}
            fill="transparent"
            className="cursor-crosshair"
          >
            <title>{`${intervals[i]}  →  count: ${v}${(suddenDrops || [])[i] ? "  ⚠ sudden drop" : ""}`}</title>
          </rect>
        ))}

      </svg>
    </div>
  );
}

function formatIntervalTime(label) {
  return (label || "").split(" ")[1] || label || "";
}

/** Bar chart: count on left (Y), time on bottom (X). Highest bar(s) = peak time (orange). */
function PeakHoursBarChart({ intervals, values, theme, d }) {
  const peakIndices = useMemo(() => {
    const maxVal = Math.max(...values, 0);
    if (maxVal <= 0) return new Set();
    const peaks = new Set();
    values.forEach((v, i) => {
      if (v === maxVal) peaks.add(i);
    });
    return peaks;
  }, [values]);

  if (!intervals || intervals.length === 0) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        No interval data available.
      </p>
    );
  }

  const n = intervals.length;
  const chartW = Math.max(680, PAD.left + PAD.right + n * 36);
  const innerW = chartW - PAD.left - PAD.right;
  const slotW = innerW / Math.max(n, 1);
  const barW = Math.min(28, Math.max(6, slotW * 0.65));
  const maxVal = Math.max(...values, 1);
  const range = maxVal || 1;

  const yOf = (v) => PAD.top + INNER_H - (v / range) * INNER_H;
  const barX = (i) => PAD.left + i * slotW + (slotW - barW) / 2;

  const yTickCount = 5;
  const yTicks = Array.from({ length: yTickCount + 1 }, (_, i) => {
    const val = Math.round((maxVal / yTickCount) * i);
    return { val, y: yOf(val) };
  });

  const barBlue = d ? "#3b82f6" : "#2563eb";
  const barOrange = d ? "#f97316" : "#ea580c";
  const gridColor = d ? "#1e3052" : "#e2e8f0";
  const axisColor = d ? "#475569" : "#94a3b8";
  const textColor = d ? "#94a3b8" : "#64748b";

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${chartW} ${CHART_H}`}
        className="block h-auto"
        style={{ width: `${chartW}px`, minWidth: "680px" }}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Peak times bar chart"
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
            key={`yl-${val}`}
            x={PAD.left - 6}
            y={y + 4}
            textAnchor="end"
            fontSize="10"
            fill={textColor}
            fontFamily="monospace"
          >
            {val}
          </text>
        ))}

        {intervals.map((label, i) => (
          <text
            key={`xl-${i}`}
            x={barX(i) + barW / 2}
            y={PAD.top + INNER_H + 16}
            textAnchor="middle"
            fontSize="9"
            fill={textColor}
            fontFamily="monospace"
          >
            {formatIntervalTime(label)}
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

        {values.map((v, i) => {
          const h = (v / range) * INNER_H;
          const y = PAD.top + INNER_H - h;
          const isPeak = peakIndices.has(i);
          return (
            <rect
              key={`bar-${i}`}
              x={barX(i)}
              y={y}
              width={barW}
              height={Math.max(h, v > 0 ? 1 : 0)}
              rx="2"
              fill={isPeak ? barOrange : barBlue}
              opacity={isPeak ? 1 : 0.92}
            >
              <title>
                {`${intervals[i]} → count: ${v}${isPeak ? " (peak time)" : ""}`}
              </title>
            </rect>
          );
        })}
      </svg>
    </div>
  );
}

const HEAT_BLUE = { r: 37, g: 99, b: 235 };
const HEAT_WHITE = { r: 255, g: 255, b: 255 };
const HEAT_RED = { r: 220, g: 38, b: 38 };

function heatCellColor(value, maxVal) {
  if (value === 0) return `rgb(${HEAT_BLUE.r}, ${HEAT_BLUE.g}, ${HEAT_BLUE.b})`;
  const t = Math.min(1, value / (maxVal || 1));
  const r = Math.round(HEAT_WHITE.r + (HEAT_RED.r - HEAT_WHITE.r) * t);
  const g = Math.round(HEAT_WHITE.g + (HEAT_RED.g - HEAT_WHITE.g) * t);
  const b = Math.round(HEAT_WHITE.b + (HEAT_RED.b - HEAT_WHITE.b) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

function heatCellTextColor(value, maxVal) {
  if (value === 0) return "#ffffff";
  const t = value / (maxVal || 1);
  return t >= 0.55 ? "#ffffff" : "#0f172a";
}

/**
 * Heat map grid — time intervals on the left (rows), directions across the top (columns).
 * Blue = 0, white = lower counts, red = higher counts.
 */
function HeatMapGrid({ intervals, movements, series, theme, d }) {
  const matrix = useMemo(
    () =>
      intervals.map((_, rowIdx) =>
        movements.map((mv) => series?.[mv]?.values?.[rowIdx] ?? 0)
      ),
    [intervals, movements, series]
  );

  const maxVal = useMemo(() => {
    let m = 0;
    matrix.forEach((row) => {
      row.forEach((v) => {
        if (v > m) m = v;
      });
    });
    return m;
  }, [matrix]);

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

  return (
    <div className="w-full overflow-auto max-h-[min(520px,70vh)]">
      <table className="border-collapse text-xs w-max min-w-full">
        <thead>
          <tr>
            <th
              className={`sticky left-0 top-0 z-20 px-2 py-2 text-left font-semibold border ${stickyText}`}
              style={{ backgroundColor: headerBg, borderColor: borderClr }}
            >
              Time
            </th>
            {movements.map((mv) => (
              <th
                key={mv}
                className={`sticky top-0 z-10 px-2 py-2 text-center font-semibold font-mono border ${stickyText}`}
                style={{ backgroundColor: headerBg, borderColor: borderClr, minWidth: 44 }}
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
                style={{ backgroundColor: headerBg, borderColor: borderClr }}
              >
                {formatIntervalTime(label)}
              </td>
              {movements.map((mv, colIdx) => {
                const v = matrix[rowIdx][colIdx];
                return (
                  <td
                    key={`${label}-${mv}`}
                    className="px-1.5 py-1 text-center font-mono tabular-nums border"
                    style={{
                      backgroundColor: heatCellColor(v, maxVal),
                      color: heatCellTextColor(v, maxVal),
                      borderColor: borderClr,
                      minWidth: 44,
                    }}
                    title={`${label} · ${mv} → ${v}`}
                  >
                    {v}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HeatMapLegend({ maxVal, theme, d }) {
  const stops = [0, 0.25, 0.5, 0.75, 1];
  const sampleMax = maxVal > 0 ? maxVal : 1;

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex flex-wrap gap-4 text-xs">
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-3 rounded-sm border border-slate-400/30"
            style={{ backgroundColor: heatCellColor(0, sampleMax) }}
          />
          <span className={theme.textSub}>0</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-3 rounded-sm border border-slate-400/30"
            style={{ backgroundColor: heatCellColor(Math.max(1, Math.round(sampleMax * 0.15)), sampleMax) }}
          />
          <span className={theme.textSub}>Lower</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-3 rounded-sm border border-slate-400/30"
            style={{ backgroundColor: heatCellColor(sampleMax, sampleMax) }}
          />
          <span className={d ? "text-red-400" : "text-red-600"}>Higher</span>
        </span>
      </div>
      <div className="flex items-center gap-2 flex-1 max-w-xs">
        <span className={`text-[10px] ${theme.textMuted}`}>0</span>
        <div
          className="h-2 flex-1 rounded-full border border-slate-400/20"
          style={{
            background: `linear-gradient(to right, ${heatCellColor(0, sampleMax)}, ${heatCellColor(
              Math.round(sampleMax * 0.35),
              sampleMax
            )}, ${heatCellColor(sampleMax, sampleMax)})`,
          }}
        />
        <span className={`text-[10px] tabular-nums ${theme.textMuted}`}>{maxVal}</span>
      </div>
    </div>
  );
}

function PeakHoursSummary({ intervals, values, theme, d }) {
  const peaks = useMemo(() => {
    const maxVal = Math.max(...values, 0);
    if (maxVal <= 0) return [];
    return intervals
      .map((label, i) => ({ label, time: formatIntervalTime(label), value: values[i] }))
      .filter((row) => row.value === maxVal);
  }, [intervals, values]);

  if (peaks.length === 0) {
    return (
      <p className={`text-xs mt-1 ${theme.textSub}`}>
        No peak time — all interval counts are zero.
      </p>
    );
  }

  const peakVal = peaks[0].value;

  return (
    <div className="mt-3">
      <p className={`text-xs font-semibold mb-1.5 ${d ? "text-orange-400" : "text-orange-600"}`}>
        Peak time{peaks.length !== 1 ? "s" : ""} ({peakVal} vehicles / 15 min)
      </p>
      <ul className="flex flex-wrap gap-2">
        {peaks.map((p) => (
          <li
            key={p.label}
            className={`text-xs font-mono px-2.5 py-1 rounded-lg border ${
              d
                ? "bg-orange-950/40 border-orange-700/50 text-orange-200"
                : "bg-orange-50 border-orange-200 text-orange-800"
            }`}
          >
            {p.time}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Drop summary list                                                    */
/* ------------------------------------------------------------------ */

function DropList({ intervals, values, suddenDrops, theme, d }) {
  const drops = useMemo(
    () =>
      (suddenDrops || [])
        .map((flag, i) =>
          flag && i > 0
            ? {
                time: intervals[i],
                before: values[i - 1],
                after: values[i],
                pct: values[i - 1] > 0
                  ? Math.round((1 - values[i] / values[i - 1]) * 100)
                  : 100,
              }
            : null
        )
        .filter(Boolean),
    [intervals, values, suddenDrops]
  );

  if (drops.length === 0) {
    return (
      <p className={`text-xs mt-3 ${theme.textSub}`}>
        No sudden drops detected in this direction.
      </p>
    );
  }

  return (
    <div className="mt-3">
      <p className={`text-xs font-semibold mb-1.5 ${d ? "text-red-400" : "text-red-600"}`}>
        Sudden drops detected ({drops.length})
      </p>
      <ul className="space-y-1">
        {drops.map((dr, idx) => (
          <li
            key={idx}
            className={`flex items-center gap-2 text-xs px-2.5 py-1.5 rounded-lg border ${
              d
                ? "bg-red-950/30 border-red-800/40 text-red-300"
                : "bg-red-50 border-red-200 text-red-700"
            }`}
          >
            <svg className="w-3 h-3 flex-shrink-0" viewBox="0 0 12 12" fill="currentColor">
              <path d="M6 1L1 10h10L6 1zm0 2.5 3.1 5.5H2.9L6 3.5zm-.5 2.5h1v2h-1zm0 2.5h1v1h-1z" />
            </svg>
            <span className="font-mono font-medium">{dr.time}</span>
            <span className={d ? "text-red-400" : "text-red-500"}>
              {dr.before} → {dr.after} ({dr.pct}% drop)
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main panel                                                           */
/* ------------------------------------------------------------------ */

export function BtDataVisualPanel({
  projectId,
  locationId,
  result,
  loading,
  error,
  dbCheckLoading,
  dbCheckHasIssues,
  onClose,
  onRecheck,
  theme,
  d,
}) {
  const blockedByDbCheck = dbCheckLoading || dbCheckHasIssues !== false;

  const blockMessage = dbCheckLoading
    ? DATA_VIS_DB_CHECK_WAIT_MESSAGE
    : dbCheckHasIssues === true
      ? DATA_VIS_DB_CHECK_BLOCK_MESSAGE
      : DATA_VIS_DB_CHECK_PENDING_MESSAGE;

  const files = result?.files || [];
  const [selectedFile, setSelectedFile] = useState(0);
  const [selectedMovement, setSelectedMovement] = useState(null);
  const [visualType, setVisualType] = useState("line");

  // Reset selections when result changes
  useEffect(() => {
    setSelectedFile(0);
    setSelectedMovement(null);
    setVisualType("line");
  }, [result]);

  const file = files[selectedFile] ?? null;
  const movements = file?.movements || [];

  // Auto-select first movement if none selected
  const activeMovement = selectedMovement && movements.includes(selectedMovement)
    ? selectedMovement
    : movements[0] ?? null;

  const series = activeMovement ? file?.series?.[activeMovement] : null;
  const intervals = file?.intervals || [];
  const values = series?.values || [];
  const suddenDrops = series?.sudden_drops || [];

  const totalDrops = useMemo(
    () => (suddenDrops || []).filter(Boolean).length,
    [suddenDrops]
  );

  const peakHourCount = useMemo(() => {
    const maxVal = Math.max(...values, 0);
    if (maxVal <= 0) return 0;
    return values.filter((v) => v === maxVal).length;
  }, [values]);

  const heatMapMaxVal = useMemo(() => {
    if (!file?.series || !movements.length) return 0;
    let m = 0;
    const ivCount = file.intervals?.length || 0;
    for (let i = 0; i < ivCount; i += 1) {
      movements.forEach((mv) => {
        const v = file.series?.[mv]?.values?.[i] ?? 0;
        if (v > m) m = v;
      });
    }
    return m;
  }, [file, movements]);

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
          {!blockedByDbCheck ? (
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
          ) : null}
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
        className={`flex flex-wrap gap-4 text-xs px-3 py-2.5 rounded-lg border ${
          d ? "bg-[#081020] border-[#1e3052]" : "bg-slate-50 border-slate-200"
        }`}
      >
        <span className={theme.textSub}>
          Project ID: <span className={`font-semibold ${theme.text}`}>{projectId || "—"}</span>
        </span>
        <span className={theme.textSub}>
          Location ID: <span className={`font-semibold ${theme.text}`}>{locationId || "—"}</span>
        </span>
      </div>

      {blockedByDbCheck ? (
        <div
          className={`rounded-xl border px-4 py-4 text-sm leading-relaxed ${
            d
              ? "bg-amber-950/30 border-amber-700/50 text-amber-200"
              : "bg-amber-50 border-amber-300 text-amber-900"
          }`}
        >
          {blockMessage}
        </div>
      ) : null}

      {/* Loading */}
      {!blockedByDbCheck && loading && (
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
      {!blockedByDbCheck && !loading && error && (
        <div
          className={`text-sm px-3 py-2.5 rounded-lg border ${
            d
              ? "bg-red-950/30 border-red-800/40 text-red-300"
              : "bg-red-50 border-red-300 text-red-700"
          }`}
        >
          {error}
        </div>
      )}

      {/* No data */}
      {!blockedByDbCheck && !loading && !error && files.length === 0 && (
        <p className={`text-sm ${theme.textSub}`}>
          No chart data found in the database for the uploaded files yet.
        </p>
      )}

      {/* Chart area */}
      {!blockedByDbCheck && !loading && !error && files.length > 0 && (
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
                }}
                d={d}
                theme={theme}
                className="w-full max-w-xs min-w-[220px] sm:w-auto sm:flex-1 sm:max-w-md"
              />
            ) : null}

            {/* Visual type — right of File */}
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

            {/* Direction — hidden for heat map (all directions shown at once) */}
            {visualType !== "heatmap" && movements.length > 0 ? (
              <ScrollableSelect
                label="Direction"
                value={activeMovement || ""}
                maxVisible={10}
                options={movements.map((mv) => ({ value: mv, label: mv }))}
                onChange={(val) => setSelectedMovement(val)}
                d={d}
                theme={theme}
                className="w-full max-w-[120px] sm:w-auto"
              />
            ) : null}
          </div>

          {/* Chart title */}
          {file && (visualType === "heatmap" ? movements.length > 0 : activeMovement) && (
            <div className="flex w-full items-center justify-between gap-2">
              <p className={`text-xs font-semibold ${theme.text}`}>
                {visualType === "heatmap" ? (
                  <>
                    {file.file_name}
                    <span className={`ml-2 font-normal ${theme.textSub}`}>
                      ({intervals.length} intervals × {movements.length} directions)
                    </span>
                  </>
                ) : (
                  <>
                    {file.file_name} — {activeMovement}
                    <span className={`ml-2 font-normal ${theme.textSub}`}>
                      ({intervals.length} intervals)
                    </span>
                  </>
                )}
              </p>
              {visualType === "line" && totalDrops > 0 ? (
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                    d
                      ? "bg-red-900/40 text-red-300 border border-red-700/40"
                      : "bg-red-100 text-red-700 border border-red-300"
                  }`}
                >
                  {totalDrops} drop{totalDrops !== 1 ? "s" : ""} detected
                </span>
              ) : null}
              {visualType === "peak" && peakHourCount > 0 ? (
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                    d
                      ? "bg-orange-900/40 text-orange-300 border border-orange-700/40"
                      : "bg-orange-100 text-orange-700 border border-orange-300"
                  }`}
                >
                  {peakHourCount} peak time{peakHourCount !== 1 ? "s" : ""}
                </span>
              ) : null}
            </div>
          )}

          {/* Line graph */}
          {visualType === "line" && activeMovement && intervals.length > 0 && (
            <div
              className={`w-full rounded-xl border p-2 pt-3 ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-white border-slate-200"
              }`}
            >
              <LineChart
                intervals={intervals}
                values={values}
                suddenDrops={suddenDrops}
                theme={theme}
                d={d}
              />
            </div>
          )}

          {/* Heat map — time rows × direction columns */}
          {visualType === "heatmap" && movements.length > 0 && intervals.length > 0 && (
            <div
              className={`w-full rounded-xl border p-2 pt-3 ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-white border-slate-200"
              }`}
            >
              <HeatMapGrid
                intervals={intervals}
                movements={movements}
                series={file?.series}
                theme={theme}
                d={d}
              />
            </div>
          )}

          {/* Peak times bar chart */}
          {visualType === "peak" && activeMovement && intervals.length > 0 && (
            <div
              className={`w-full rounded-xl border p-2 pt-3 ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-white border-slate-200"
              }`}
            >
              <PeakHoursBarChart
                intervals={intervals}
                values={values}
                theme={theme}
                d={d}
              />
            </div>
          )}

          {visualType === "line" ? (
            <>
              {/* Legend */}
              <div className="flex flex-wrap gap-4 text-xs">
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-6 h-0.5 rounded"
                    style={{ backgroundColor: d ? "#818cf8" : "#6366f1" }}
                  />
                  <span className={theme.textSub}>Count / interval</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-6 h-0.5 rounded"
                    style={{ backgroundColor: "#ef4444" }}
                  />
                  <span className={d ? "text-red-400" : "text-red-600"}>Sudden drop</span>
                </span>
              </div>

              {/* Drops list */}
              {activeMovement && (
                <DropList
                  intervals={intervals}
                  values={values}
                  suddenDrops={suddenDrops}
                  theme={theme}
                  d={d}
                />
              )}
            </>
          ) : visualType === "peak" ? (
            <>
              <div className="flex flex-wrap gap-4 text-xs">
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-3 h-3 rounded-sm"
                    style={{ backgroundColor: d ? "#3b82f6" : "#2563eb" }}
                  />
                  <span className={theme.textSub}>Count / interval</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-3 h-3 rounded-sm"
                    style={{ backgroundColor: d ? "#f97316" : "#ea580c" }}
                  />
                  <span className={d ? "text-orange-400" : "text-orange-600"}>Peak time</span>
                </span>
              </div>
              {activeMovement ? (
                <PeakHoursSummary
                  intervals={intervals}
                  values={values}
                  theme={theme}
                  d={d}
                />
              ) : null}
            </>
          ) : visualType === "heatmap" ? (
            <HeatMapLegend maxVal={heatMapMaxVal} theme={theme} d={d} />
          ) : null}
        </div>
      )}
    </div>
  );
}
