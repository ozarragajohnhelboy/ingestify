import { useState, useMemo, useRef, useEffect, useCallback, lazy, Suspense } from "react";
import { BtVolumeLineChart } from "./BtVolumeLineChart.jsx";
import { BtPeakBoundLineChart } from "./BtPeakBoundLineChart.jsx";
import { buildBtVolumeAnomalyChart } from "../lib/btVolumeAnomalies.js";
import {
  heatTrafficColor,
  heatTrafficRgb,
  heatTrafficTextColor,
  isBtNegativeValue,
  missingCellBg,
  missingCellText,
} from "../lib/btVisualColors.js";
import {
  buildPeakStatsTable,
  buildPeakBoundSeries,
  formatIntervalClock12,
  groupMovementsNsew,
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
  options = [],
  groups,
  onChange,
  d,
  theme,
  className = "",
  maxVisible = 10,
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const flatOptions = groups
    ? groups.flatMap((group) => group.options)
    : options;
  const selected = flatOptions.find((opt) => String(opt.value) === String(value));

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
  const headerCls = d
    ? "text-slate-400 border-[#1e3052]"
    : "text-slate-500 border-slate-200";

  const renderOption = (opt) => {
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
  };

  const menuPosCls = groups ? "left-0 w-max min-w-full" : "left-0 right-0";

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
          className={`absolute z-30 mt-1 overflow-y-auto rounded-lg border py-1 ${menuPosCls} ${menuCls}`}
          style={{ maxHeight: `${maxHeightPx}px` }}
        >
          {groups
            ? groups.flatMap((group) => [
                <li key={`${group.id}-hdr`} role="presentation" className="list-none">
                  <div
                    className={`px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide border-b whitespace-nowrap ${headerCls}`}
                  >
                    {group.label}
                  </div>
                </li>,
                ...group.options.map((opt) => renderOption(opt)),
              ])
            : options.map((opt) => renderOption(opt))}
        </ul>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Peak stats helpers                                                   */
/* ------------------------------------------------------------------ */

function peakDataTextClass(value, d, dataText) {
  if (isBtMissingValue(value)) return "";
  if (isBtNegativeValue(value)) return d ? "text-red-400" : "text-red-600";
  return dataText;
}

function formatIntervalTime(label) {
  return (label || "").split(" ")[1] || label || "";
}

function heatCellColor(value, maxVal, d) {
  if (value == null) return missingCellBg(d);
  return heatTrafficColor(value, maxVal);
}

function heatCellTextColor(value, maxVal, d) {
  if (value == null) return missingCellText(d);
  return heatTrafficTextColor(value, maxVal, d) || missingCellText(d);
}

function isBtMissingValue(value) {
  return value == null;
}

function btDataCellStyle(value, d) {
  if (isBtMissingValue(value)) {
    return {
      backgroundColor: missingCellBg(d),
      color: missingCellText(d),
      fontStyle: "italic",
    };
  }
  return {};
}

function formatPeakCell(value) {
  if (isBtMissingValue(value)) return "missing";
  return String(value);
}

function btDataCellTitle(label, value) {
  if (isBtMissingValue(value)) return `${label} → missing (blank in CSV)`;
  if (isBtNegativeValue(value)) return `${label} → ${value} (negative)`;
  return `${label} → ${value}`;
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
                group.movements.map((m) => {
                  const v = row.cells[m.code];
                  return (
                    <td
                      key={m.code}
                      className={`${cellBase} font-mono tabular-nums ${peakDataTextClass(v, d, dataText)}`}
                      style={btDataCellStyle(v, d)}
                      title={btDataCellTitle(`${formatIntervalClock12(row.label)} · ${m.code}`, v)}
                    >
                      {formatPeakCell(v)}
                    </td>
                  );
                })
              ))}
              <td className={`${cellBase} font-mono font-semibold tabular-nums ${peakDataTextClass(row.rowTotal, d, dataText)}`}>
                {row.rowTotal}
              </td>
            </tr>
          ))}
          <tr className={d ? "bg-[#0a1525]" : "bg-slate-50"}>
            <td className={`${headBase} text-left text-[10px] font-bold leading-tight whitespace-normal`}>
              TOTAL VOLUMES
            </td>
            {table.groups.map((group) => (
              group.movements.map((m) => {
                const v = table.columnTotals[m.code];
                return (
                  <td
                    key={`tot-${m.code}`}
                    className={`${cellBase} font-mono font-semibold tabular-nums ${peakDataTextClass(v, d, dataText)}`}
                    style={btDataCellStyle(v, d)}
                    title={btDataCellTitle(`${m.code} total`, v)}
                  >
                    {formatPeakCell(v)}
                  </td>
                );
              })
            ))}
            <td className={`${cellBase} font-mono font-bold tabular-nums ${peakDataTextClass(table.grandTotal, d, dataText)}`}>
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
      <PeakStatsLegend theme={theme} d={d} />
    </div>
  );
}

function PeakStatsLegend({ theme, d }) {
  return (
    <div className={`flex flex-wrap gap-4 px-2 py-2 text-xs border-t ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
      <span className="flex items-center gap-1.5">
        <span
          className="inline-block w-3 h-3 rounded-sm border border-slate-400/30"
          style={{ backgroundColor: missingCellBg(d) }}
        />
        <span className={theme.textSub}>Missing / null (gray)</span>
      </span>
    </div>
  );
}

/**
 * Heat map grid — time intervals on the left (rows), directions across the top (columns).
 * Turn-movement cells use their own scale (totals excluded). The right Total column
 * compares interval row sums horizontally; the bottom TOTAL row sums each direction.
 */
function HeatMapGrid({ intervals, movements, series, intervalStartIndex = 0, theme, d }) {
  const { matrix, rowTotals, columnTotals, grandTotal } = useMemo(() => {
    const rows = intervals.map((_, rowIdx) => {
      const srcIdx = intervalStartIndex + rowIdx;
      let rowSum = 0;
      let rowHasAny = false;
      const cells = movements.map((mv) => {
        const v = series?.[mv]?.values?.[srcIdx];
        if (v != null) {
          rowSum += v;
          rowHasAny = true;
        }
        return v == null ? null : v;
      });
      return { cells, rowTotal: rowHasAny ? rowSum : null };
    });
    const matrix = rows.map((row) => row.cells);
    const rowTotals = rows.map((row) => row.rowTotal);
    const columnTotals = movements.map((_, colIdx) => {
      let sum = 0;
      let hasAny = false;
      matrix.forEach((row) => {
        const v = row[colIdx];
        if (v != null) {
          sum += v;
          hasAny = true;
        }
      });
      return hasAny ? sum : null;
    });
    let grand = 0;
    let grandHasAny = false;
    rowTotals.forEach((v) => {
      if (v != null) {
        grand += v;
        grandHasAny = true;
      }
    });
    return {
      matrix,
      rowTotals,
      columnTotals,
      grandTotal: grandHasAny ? grand : null,
    };
  }, [intervals, movements, series, intervalStartIndex]);

  const { maxMovementVal, maxRowTotalVal, maxColTotalVal } = useMemo(() => {
    let movementMax = 0;
    matrix.forEach((row) => {
      row.forEach((v) => {
        if (v != null && v > movementMax) movementMax = v;
      });
    });
    let rowTotalMax = 0;
    rowTotals.forEach((v) => {
      if (v != null && v > rowTotalMax) rowTotalMax = v;
    });
    let colTotalMax = 0;
    columnTotals.forEach((v) => {
      if (v != null && v > colTotalMax) colTotalMax = v;
    });
    return { maxMovementVal: movementMax, maxRowTotalVal: rowTotalMax, maxColTotalVal: colTotalMax };
  }, [matrix, rowTotals, columnTotals]);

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
    boxShadow: `0 -4px 0 0 ${headerBg}, 0 4px 0 0 ${headerBg}`,
  };
  const stickyTimeStyle = {
    ...stickyHeaderStyle,
    boxShadow: `0 -4px 0 0 ${headerBg}, 0 4px 0 0 ${headerBg}, 4px 0 0 0 ${headerBg}`,
  };
  const stickyTotalColStyle = {
    backgroundColor: headerBg,
    borderColor: borderClr,
    boxShadow: `-4px 0 0 0 ${headerBg}`,
  };
  const stickyTotalHeaderStyle = {
    ...stickyHeaderStyle,
    boxShadow: `0 -4px 0 0 ${headerBg}, 0 4px 0 0 ${headerBg}, -4px 0 0 0 ${headerBg}`,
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
  const stickyBottomRightStyle = {
    ...stickyTotalRowStyle,
    ...stickyTotalColStyle,
    boxShadow: `0 -4px 0 0 ${headerBg}, -4px 0 0 0 ${headerBg}`,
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
            <th
              className={`sticky top-0 right-0 z-30 px-2 py-2 text-center font-semibold border ${stickyText}`}
              style={{ ...stickyTotalHeaderStyle, minWidth: 52 }}
            >
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {intervals.map((label, rowIdx) => {
            const rowTotal = rowTotals[rowIdx];
            const rowTotalMissing = isBtMissingValue(rowTotal);
            return (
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
                  const isMissing = isBtMissingValue(v);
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
                      title={btDataCellTitle(`${label} · ${mv}`, v)}
                    >
                      {isMissing ? "missing" : v}
                    </td>
                  );
                })}
                <td
                  className="sticky right-0 z-10 px-1.5 py-1 text-center font-mono font-semibold tabular-nums border"
                  style={{
                    backgroundColor: heatCellColor(rowTotal, maxRowTotalVal, d),
                    color: heatCellTextColor(rowTotal, maxRowTotalVal, d),
                    borderColor: borderClr,
                    borderLeftWidth: 2,
                    minWidth: 52,
                    fontStyle: rowTotalMissing ? "italic" : "normal",
                    ...stickyTotalColStyle,
                  }}
                  title={btDataCellTitle(`${label} · Total`, rowTotal)}
                >
                  {rowTotalMissing ? "missing" : rowTotal}
                </td>
              </tr>
            );
          })}
          <tr>
            <td
              className={`sticky bottom-0 left-0 z-20 px-2 py-1.5 font-bold whitespace-nowrap border ${stickyText}`}
              style={stickyTotalCornerStyle}
            >
              TOTAL
            </td>
            {movements.map((mv, colIdx) => {
              const v = columnTotals[colIdx];
              const isMissing = isBtMissingValue(v);
              return (
                <td
                  key={`total-${mv}`}
                  className="sticky bottom-0 z-10 px-1.5 py-1.5 text-center font-mono font-semibold tabular-nums border"
                  style={{
                    backgroundColor: heatCellColor(v, maxColTotalVal, d),
                    color: heatCellTextColor(v, maxColTotalVal, d),
                    borderColor: borderClr,
                    borderTopWidth: 2,
                    minWidth: 44,
                    fontStyle: isMissing ? "italic" : "normal",
                    boxShadow: stickyTotalRowStyle.boxShadow,
                  }}
                  title={btDataCellTitle(`${mv} total`, v)}
                >
                  {isMissing ? "missing" : v}
                </td>
              );
            })}
            <td
              className="sticky bottom-0 right-0 z-30 px-1.5 py-1.5 text-center font-mono font-bold tabular-nums border"
              style={{
                backgroundColor: heatCellColor(grandTotal, maxColTotalVal, d),
                color: heatCellTextColor(grandTotal, maxColTotalVal, d),
                borderColor: borderClr,
                borderTopWidth: 2,
                borderLeftWidth: 2,
                minWidth: 52,
                fontStyle: isBtMissingValue(grandTotal) ? "italic" : "normal",
                ...stickyBottomRightStyle,
              }}
              title={btDataCellTitle("Grand total", grandTotal)}
            >
              {isBtMissingValue(grandTotal) ? "missing" : grandTotal}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function HeatMapLegend({ theme, d }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-6">
      <div className="flex flex-col gap-1 flex-1 min-w-[200px] max-w-md">
        <span className={`text-[10px] font-medium ${theme.textSub}`}>Traffic</span>
        <div className="flex items-center gap-2">
          <span className={`text-[10px] shrink-0 ${theme.textMuted}`}>Light</span>
          <div
            className="h-2 flex-1 rounded-full border border-slate-400/20"
            style={{
              background: `linear-gradient(to right, ${heatTrafficRgb(0)}, ${heatTrafficRgb(0.5)}, ${heatTrafficRgb(1)})`,
            }}
          />
          <span className={`text-[10px] shrink-0 ${theme.textMuted}`}>Heavy</span>
        </div>
      </div>
      <span className="flex items-center gap-1.5 text-xs pb-0.5">
        <span
          className="inline-block w-3 h-3 rounded-sm border border-slate-400/30"
          style={{ backgroundColor: missingCellBg(d) }}
        />
        <span className={theme.textSub}>Missing / null (gray)</span>
      </span>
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
    setPeakPeriod("AM");
    setPeakLineGraphEnabled(false);
    setPeakSelectedBounds(new Set(["TOTAL"]));
  }, [result]);

  useEffect(() => {
    setPeakSelectedBounds(new Set(["TOTAL"]));
  }, [selectedFile, peakPeriod]);

  useEffect(() => {
    setFromIdx(null);
    setToIdx(null);
  }, [selectedFile, selectedMovement]);

  const file = files[selectedFile] ?? null;
  const movements = file?.movements || [];
  const movementGroups = useMemo(() => groupMovementsNsew(movements), [movements]);
  const orderedMovements = movementGroups.ordered;

  // Auto-select first movement if none selected (NSEW order)
  const activeMovement = selectedMovement && orderedMovements.includes(selectedMovement)
    ? selectedMovement
    : orderedMovements[0] ?? null;

  const series = activeMovement ? file?.series?.[activeMovement] : null;
  const allIntervals = file?.intervals || [];
  const allValues = series?.values || [];

  // Apply time-range filter (heatmap + title); line chart uses full series + brush range
  const fStart = fromIdx ?? 0;
  const fEnd   = toIdx   ?? Math.max(allIntervals.length - 1, 0);
  const intervals = allIntervals.slice(fStart, fEnd + 1);
  const values    = allValues.slice(fStart, fEnd + 1);

  const volumeAnomalyChart = useMemo(
    () => buildBtVolumeAnomalyChart(allIntervals, allValues),
    [allIntervals, allValues],
  );
  const visibleAnomalyCount = useMemo(
    () =>
      volumeAnomalyChart.anomalies.filter(
        (anomaly) => anomaly.index >= fStart && anomaly.index <= fEnd,
      ).length,
    [volumeAnomalyChart.anomalies, fStart, fEnd],
  );

  const handleChartRangeChange = useCallback(
    (start, end) => {
      const max = Math.max(allIntervals.length - 1, 0);
      if (start <= 0 && end >= max) {
        setFromIdx(null);
        setToIdx(null);
      } else {
        setFromIdx(start);
        setToIdx(end);
      }
    },
    [allIntervals.length],
  );

  // Time options for the From/To dropdowns
  const timeOptions = useMemo(
    () => allIntervals.map((label, i) => ({ value: i, label: formatIntervalTime(label) })),
    [allIntervals]
  );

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
            {visualType !== "heatmap" && visualType !== "peak" && orderedMovements.length > 0 ? (
              <ScrollableSelect
                label="Direction"
                value={activeMovement || ""}
                maxVisible={14}
                groups={movementGroups.groups}
                onChange={(val) => {
                  setSelectedMovement(val);
                  setFromIdx(null);
                  setToIdx(null);
                }}
                d={d}
                theme={theme}
                className="w-full min-w-[4.5rem] max-w-[5.5rem] sm:w-auto"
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
              {visualType === "line" && visibleAnomalyCount > 0 ? (
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                    d
                      ? "bg-red-900/30 border border-red-600/50 text-red-300"
                      : "bg-red-50 border border-red-200 text-red-700"
                  }`}
                >
                  {visibleAnomalyCount} sudden change{visibleAnomalyCount !== 1 ? "s" : ""}
                </span>
              ) : null}
            </div>
          )}

          {/* Line graph */}
          {visualType === "line" && activeMovement && allIntervals.length > 0 && (
            <div
              className={`w-full rounded-xl border p-3 pt-4 ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-white border-slate-200"
              }`}
            >
              <BtVolumeLineChart
                intervals={allIntervals}
                values={allValues}
                movement={activeMovement}
                theme={theme}
                d={d}
                rangeStart={fStart}
                rangeEnd={fEnd}
                onRangeChange={handleChartRangeChange}
              />
            </div>
          )}

          {/* Heat map — time rows × direction columns */}
          {visualType === "heatmap" && orderedMovements.length > 0 && intervals.length > 0 && (
            <div
              className={`w-full overflow-hidden rounded-xl border ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-white border-slate-200"
              }`}
            >
              <HeatMapGrid
                intervals={intervals}
                movements={orderedMovements}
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
                      <BtPeakBoundLineChart
                        intervals={peakBoundChart?.intervals || []}
                        seriesList={activePeakLineSeries}
                        theme={theme}
                        d={d}
                      />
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

          {visualType === "heatmap" ? (
            <HeatMapLegend theme={theme} d={d} />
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
