import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { usePreserveWindowScrollCallback, scrollContainerItemIntoView } from "../lib/preserveWindowScroll.js";
import { BtVolumeLineChart, BtVolumeMultiLineChart } from "./BtVolumeLineChart.jsx";
import { BtPeakHoursPanel } from "./BtPeakHoursPanel.jsx";
import { buildBtVolumeAnomalyChart } from "../lib/btVolumeAnomalies.js";
import {
  btFromTimeOptions,
  btRangeAfterFromChange,
  btRangeAfterToChange,
  btToTimeOptions,
} from "../lib/btTimeRange.js";
import {
  heatTrafficColor,
  heatTrafficRgb,
  heatTrafficTextColor,
  isBtNegativeValue,
  missingCellBg,
  missingCellText,
  BT_VIS_PEAK_FIFTEEN,
} from "../lib/btVisualColors.js";
import {
  buildPeakStatsTable,
  formatIntervalClock12,
  formatIntervalGranularityLabel,
  groupMovementsNsew,
  PEAK_STATS_PERIOD_OPTIONS,
} from "../lib/peakStatsTable.js";
import { BT_FLOW_COMPARE_ENABLED, BT_CSV_EXPORT_ENABLED, BT_DB_CHECK_ENABLED, BT_DATA_VISUAL_ENABLED } from "../lib/featureFlags.js";
import { fetchCsvExportGroups, exportBtCsvBundle, fetchDataVisual, formatApiError } from "../api/upload.js";
import {
  dataVisualFileHasSeries,
  mergeDataVisualFileRows,
  normalizeDataVisualObjectName,
} from "../lib/btDataVisualLoad.js";
import { parseProjectInput } from "../lib/uploadClassification.js";
import { filterBtPlottableDataVisualFiles } from "../lib/btDataVisualLoad.js";
import { BtFlowCompareLauncher } from "./BtFlowCompareLauncher.jsx";
import { BtDataQualityContent } from "./BtDbValidation.jsx";
import {
  BT_ANALYTICS_VISUAL,
  buildBtAnalyticsVisualTabs,
  defaultBtAnalyticsVisualTab,
} from "../lib/btAnalyticsTabs.js";
import { firstBtFileTreeIndex } from "../lib/btFileTree.js";
import { UploadDayPicker } from "./UploadDayPicker.jsx";
import SegmentedTabs from "./SegmentedTabs.jsx";
import {
  AnalyticsDateAndDayFilters,
  AnalyticsFiltersMenu,
  analyticsFilterActiveCount,
} from "./analytics/AnalyticsFiltersButton.jsx";
import { useBtAppFileSidebar } from "./BtAppFileSidebar.jsx";
import { displayUploadFileName } from "../lib/uploadHistory.js";
import {
  availableDatesFromBtIntervals,
  ALL_WEEKDAYS,
  clampBtDateScopedRange,
  filterBtIntervalsByAnalyticsFilters,
} from "../lib/analyticsDateFilter.js";
import {
  aggregateBtVisualFile,
  intervalMinutesToPreset,
  parseIntervalMinutes,
} from "../lib/analyticsIntervalFilter.js";
import {
  filterFilesByUploadDays,
  inspectUploadDayScope,
  syncSelectedUploadDays,
  writeStoredUploadDays,
} from "../lib/uploadDayScope.js";

function formatPanelError(error) {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object" && error.summary) {
    return error.technical ? `${error.summary} (${error.technical})` : error.summary;
  }
  return "Something went wrong loading chart data.";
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
  const listRef = useRef(null);
  const flatOptions = groups
    ? groups.flatMap((group) => group.options)
    : options;
  const selected = flatOptions.find((opt) => String(opt.value) === String(value));
  const notifyChange = usePreserveWindowScrollCallback(onChange);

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

  // Keep the open list scrolled to the current value (don't jump back to top).
  useEffect(() => {
    if (!open) return undefined;
    const id = window.requestAnimationFrame(() => {
      const selectedEl = listRef.current?.querySelector('[aria-selected="true"]');
      scrollContainerItemIntoView(listRef.current, selectedEl);
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, value]);

  const triggerCls = d
    ? "bg-[#0a1525] border-[#1e3052] text-slate-200"
    : "bg-[#f4f7fb] border-[#c5d0de] text-slate-800";
  const menuCls = d
    ? "bg-[#0a1525] border-[#1e3052] shadow-lg shadow-black/40"
    : "bg-[#f4f7fb] border-[#c5d0de] shadow-lg shadow-slate-300/40";

  const maxHeightPx = maxVisible * 32;
  const headerCls = d
    ? "text-slate-400 border-[#1e3052]"
    : "text-slate-500 border-slate-200";

  const renderOption = (opt) => {
    const active = String(opt.value) === String(value);
    const warn = Boolean(opt.nonstandard);
    let optionCls;
    if (active && warn) {
      optionCls = d ? "bg-red-900/45 text-red-300" : "bg-red-100 text-red-700";
    } else if (warn) {
      optionCls = d
        ? "text-red-400 hover:bg-red-950/35"
        : "text-red-600 hover:bg-red-50";
    } else if (active) {
      optionCls = d
        ? "bg-violet-900/50 text-violet-200"
        : "bg-violet-100 text-violet-800";
    } else {
      optionCls = d
        ? "text-slate-200 hover:bg-[#1e3052]/80"
        : "text-slate-900 hover:bg-slate-100";
    }
    return (
      <li key={String(opt.value)}>
        <button
          type="button"
          role="option"
          aria-selected={active}
          title={warn ? "Non-standard TIME format" : undefined}
          onClick={() => {
            notifyChange(opt.value);
            setOpen(false);
          }}
          className={`w-full px-3 py-2 text-left text-sm truncate ${optionCls}`}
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
        <span
          className={`truncate ${
            selected?.nonstandard ? (d ? "text-red-400" : "text-red-600") : ""
          }`}
          title={selected?.nonstandard ? "Non-standard TIME format" : undefined}
        >
          {selected?.label ?? "Select…"}
        </span>
        <span className={`text-[10px] flex-shrink-0 ${theme.textMuted}`}>{open ? "▲" : "▼"}</span>
      </button>
      {open ? (
        <ul
          ref={listRef}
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

/** Zero-count cell fill — match TRJ Overview heatmaps (soft green, not full heat). */
function heatZeroCellBg(d) {
  return d ? "rgba(34,197,94,0.28)" : "#dcfce7";
}

function heatCellColor(value, maxVal, d) {
  if (value == null) return missingCellBg(d);
  return heatTrafficColor(value, maxVal) ?? heatZeroCellBg(d);
}

function heatCellTextColor(value, maxVal, d) {
  if (value == null) return missingCellText(d);
  return heatTrafficTextColor(value, maxVal, d) || missingCellText(d);
}

function stickyTotalCellTextColor(value, d) {
  if (isBtMissingValue(value)) return missingCellText(d);
  if (isBtNegativeValue(value)) return negativeValueText(d);
  return d ? "#e2e8f0" : "#0f172a";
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

/** Data-Totals grid for Peak Times by Stat (AM / Noon / PM). */
export function PeakStatsTable({
  table,
  periodLabel,
  theme,
  d,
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

  const border = d ? "border-[#1e3052]" : "border-[#c5d0de]";
  const headBg = d ? "bg-[#0d2847] text-slate-100" : "bg-[#d4e4f2] text-slate-800";
  const subHeadBg = d ? "bg-[#122d52] text-slate-200" : "bg-[#e4edf5] text-slate-700";
  const dataText = d ? "text-blue-300" : "text-blue-700";
  const nbCols = table.groups.reduce((n, g) => n + g.movements.length, 0);
  const cellPad = "px-1 py-1";
  const headPad = "px-1 py-1.5";
  const clip = "overflow-hidden text-ellipsis whitespace-nowrap";
  const cellBase = `border ${border} ${cellPad} align-middle ${clip}`;
  const headBase = `border ${border} ${headPad} align-middle ${clip}`;
  const timeCell = "min-w-[4.75rem]";
  const mvCell = "min-w-[3.25rem]";
  const totalCell = "min-w-[3.5rem]";

  return (
    <div className="w-full overflow-x-auto">
      <table className={`w-max min-w-full border-collapse text-center text-xs ${theme.text}`}>
        <thead>
          <tr className={headBg}>
            <th className={`${headBase} ${timeCell}`} rowSpan={2}>
              Time
            </th>
            {table.groups.map((group) => (
                <th
                  key={group.id}
                  className={`${headBase} text-[10px] leading-tight font-semibold`}
                  colSpan={group.movements.length}
                >
                  {group.label}
                </th>
              ))}
            <th className={`${headBase} ${totalCell}`} rowSpan={2}>
              TOTAL
            </th>
          </tr>
          <tr className={subHeadBg}>
            {table.groups.map((group) => (
              group.movements.map((m) => (
                <th key={m.code} className={`${headBase} ${mvCell} font-semibold`}>
                  {m.code}
                </th>
              ))
            ))}
          </tr>
        </thead>
        <tbody>
          {table.intervalRows.map((row) => (
            <tr key={row.index} className={d ? "bg-[#081020]" : "bg-[#f4f7fb]"}>
              <td className={`${cellBase} ${timeCell} text-center font-mono ${theme.textSub}`}>
                {formatIntervalClock12(row.label)}
              </td>
              {table.groups.map((group) => (
                group.movements.map((m) => {
                  const v = row.cells[m.code];
                  return (
                    <td
                      key={m.code}
                      className={`${cellBase} ${mvCell} font-mono tabular-nums ${peakDataTextClass(v, d, dataText)}`}
                      style={btDataCellStyle(v, d)}
                      title={btDataCellTitle(`${formatIntervalClock12(row.label)} · ${m.code}`, v)}
                    >
                      {formatPeakCell(v)}
                    </td>
                  );
                })
              ))}
              <td className={`${cellBase} ${totalCell} font-mono font-semibold tabular-nums ${peakDataTextClass(row.rowTotal, d, dataText)}`}>
                {row.rowTotal}
              </td>
            </tr>
          ))}
          <tr className={d ? "bg-[#0a1525]" : "bg-[#eef2f8]"}>
            <td className={`${headBase} ${timeCell} text-left text-[10px] font-bold leading-tight`}>
              TOTAL
            </td>
            {table.groups.map((group) => (
              group.movements.map((m) => {
                const v = table.columnTotals[m.code];
                return (
                  <td
                    key={`tot-${m.code}`}
                    className={`${cellBase} ${mvCell} font-mono font-semibold tabular-nums ${peakDataTextClass(v, d, dataText)}`}
                    style={btDataCellStyle(v, d)}
                    title={btDataCellTitle(`${m.code} total`, v)}
                  >
                    {formatPeakCell(v)}
                  </td>
                );
              })
            ))}
            <td className={`${cellBase} ${totalCell} font-mono font-bold tabular-nums ${peakDataTextClass(table.grandTotal, d, dataText)}`}>
              {table.grandTotal}
            </td>
          </tr>
          <tr className={d ? "bg-[#0a1525]" : "bg-[#eef2f8]"}>
            <td className={`${headBase} ${timeCell} text-left text-[10px] font-bold leading-tight`}>
              APPROACH %&apos;s
            </td>
            {table.groups.map((group) => (
              group.movements.map((m) => (
                <td
                  key={`pct-${m.code}`}
                  className={`${cellBase} ${mvCell} font-mono tabular-nums text-[10px]`}
                  title={formatApproachPct(table.approachPcts[m.code])}
                >
                  {formatApproachPct(table.approachPcts[m.code])}
                </td>
              ))
            ))}
            <td className={`${cellBase} ${totalCell}`} />
          </tr>
          <tr className={d ? "bg-[#0a1525]" : "bg-[#eef2f8]"}>
            <td className={`${headBase} ${timeCell} text-left text-[10px] font-bold`}>PEAK HR</td>
            <td
              className={`${headBase} font-semibold text-[11px]`}
              style={{ color: BT_VIS_PEAK_FIFTEEN }}
              colSpan={nbCols}
            >
              {table.peakHour.label}
            </td>
            <td className={`${cellBase} ${totalCell} font-mono font-bold tabular-nums`}>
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

  const { maxMovementVal, maxColTotalVal } = useMemo(() => {
    let movementMax = 0;
    matrix.forEach((row) => {
      row.forEach((v) => {
        if (v != null && v > movementMax) movementMax = v;
      });
    });
    let colTotalMax = 0;
    columnTotals.forEach((v) => {
      if (v != null && v > colTotalMax) colTotalMax = v;
    });
    return { maxMovementVal: movementMax, maxColTotalVal: colTotalMax };
  }, [matrix, columnTotals]);

  if (!intervals.length || !movements.length) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        No interval or direction data available.
      </p>
    );
  }

  const headerBg = d ? "#0a1525" : "#eef2f8";
  const borderClr = d ? "#1e3052" : "#c5d0de";
  const stickyText = d ? "text-slate-200" : "text-slate-700";
  const stickyHeaderStyle = {
    backgroundColor: headerBg,
    borderColor: borderClr,
    boxShadow: `0 -4px 0 0 ${headerBg}, 0 4px 0 0 ${headerBg}`,
  };
  const stickyTimeStyle = {
    ...stickyHeaderStyle,
    boxShadow: `0 -4px 0 0 ${headerBg}, 0 4px 0 0 ${headerBg}, 4px 0 0 0 ${headerBg}`,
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
  const stickyTotalColStyle = {
    backgroundColor: headerBg,
    borderColor: borderClr,
    boxShadow: `-4px 0 0 0 ${headerBg}`,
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

  const cellClip = {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    boxSizing: "border-box",
  };

  return (
    <div className={`relative isolate w-full overflow-auto max-h-[min(680px,72vh)] themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}>
      <table className="border-separate border-spacing-0 text-[13px] w-max min-w-full">
        <thead>
          <tr>
            <th
              className={`sticky left-0 top-0 z-30 px-2 py-2 text-left font-semibold border ${stickyText}`}
              style={{ ...stickyTimeStyle, ...cellClip, minWidth: 76 }}
            >
              Time
            </th>
            {movements.map((mv) => (
              <th
                key={mv}
                className={`sticky top-0 z-20 px-2.5 py-2.5 text-center font-semibold font-mono border ${stickyText}`}
                style={{ ...stickyHeaderStyle, ...cellClip, minWidth: 72 }}
              >
                {mv}
              </th>
            ))}
            <th
              className={`sticky top-0 right-0 z-30 px-2.5 py-2.5 text-center font-semibold border ${stickyText}`}
              style={{ ...stickyTotalHeaderStyle, ...cellClip, minWidth: 80 }}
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
                  className={`sticky left-0 z-10 px-2.5 py-1.5 font-mono border ${stickyText}`}
                  style={{
                    backgroundColor: headerBg,
                    borderColor: borderClr,
                    boxShadow: `4px 0 0 0 ${headerBg}`,
                    minWidth: 76,
                    ...cellClip,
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
                      className="px-2 py-1.5 text-center font-mono font-semibold tabular-nums border"
                      style={{
                        backgroundColor: heatCellColor(v, maxMovementVal, d),
                        color: heatCellTextColor(v, maxMovementVal, d),
                        borderColor: borderClr,
                        minWidth: 72,
                        fontStyle: isMissing ? "italic" : "normal",
                        ...cellClip,
                      }}
                      title={btDataCellTitle(`${label} · ${mv}`, v)}
                    >
                      {isMissing ? "missing" : v}
                    </td>
                  );
                })}
                <td
                  className="sticky right-0 z-10 px-2 py-1.5 text-center font-mono font-semibold tabular-nums border"
                  style={{
                    color: stickyTotalCellTextColor(rowTotal, d),
                    borderColor: borderClr,
                    borderLeftWidth: 2,
                    minWidth: 80,
                    fontStyle: rowTotalMissing ? "italic" : "normal",
                    ...stickyTotalColStyle,
                    ...cellClip,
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
              className={`sticky bottom-0 left-0 z-20 px-2 py-1.5 font-bold border ${stickyText}`}
              style={{ ...stickyTotalCornerStyle, ...cellClip, minWidth: 76 }}
            >
              TOTAL
            </td>
            {movements.map((mv, colIdx) => {
              const v = columnTotals[colIdx];
              const isMissing = isBtMissingValue(v);
              return (
                <td
                  key={`total-${mv}`}
                  className="sticky bottom-0 z-10 px-2 py-1.5 text-center font-mono font-semibold tabular-nums border"
                  style={{
                    backgroundColor: heatCellColor(v, maxColTotalVal, d),
                    color: heatCellTextColor(v, maxColTotalVal, d),
                    borderColor: borderClr,
                    borderTopWidth: 2,
                    minWidth: 72,
                    fontStyle: isMissing ? "italic" : "normal",
                    boxShadow: stickyTotalRowStyle.boxShadow,
                    ...cellClip,
                  }}
                  title={btDataCellTitle(`${mv} total`, v)}
                >
                  {isMissing ? "missing" : v}
                </td>
              );
            })}
            <td
              className="sticky bottom-0 right-0 z-30 px-2 py-1.5 text-center font-mono font-bold tabular-nums border"
              style={{
                color: stickyTotalCellTextColor(grandTotal, d),
                borderColor: borderClr,
                borderTopWidth: 2,
                borderLeftWidth: 2,
                minWidth: 80,
                fontStyle: isBtMissingValue(grandTotal) ? "italic" : "normal",
                ...stickyBottomRightStyle,
                ...cellClip,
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

function clampExportPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

/**
 * Export button + dropdown: groups the currently uploaded valid CSVs by their
 * derived BT-* vehicle type and downloads a ZIP:
 *   Structured (Flowed / Manual-counts) → {project}/{loc}/{Type}/file.csv
 *   Unstructured (Day / freeform trees) → mirrors the uploaded folder paths
 * GCS append suffixes like (16) are stripped on ZIP filenames only.
 * Includes an "All" choice to export every type at once.
 */
function BtCsvExportControl({ files, destinationPrefix, projectCode, theme, d }) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsError, setGroupsError] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const [progress, setProgress] = useState(null);
  const rootRef = useRef(null);
  const loadedForRef = useRef("");

  const ALL_TYPE = "ALL";

  const objectNames = useMemo(
    () => (files || []).map((f) => f.object_name).filter(Boolean),
    [files]
  );
  const objectNamesKey = objectNames.join("|");
  const totalExportable = useMemo(
    () => groups.reduce((sum, g) => sum + (g.file_count || 0), 0),
    [groups],
  );
  const allSelected = groups.length > 0 && selected.has(ALL_TYPE);

  useEffect(() => {
    setOpen(false);
    setGroups([]);
    setGroupsError("");
    setSelected(new Set());
    setExportError("");
    setProgress(null);
    loadedForRef.current = "";
  }, [objectNamesKey]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  useEffect(() => {
    if (!open || !objectNames.length) return undefined;

    // Already loaded for this file set — ensure loading flag is clear.
    if (loadedForRef.current === objectNamesKey) {
      setGroupsLoading(false);
      return undefined;
    }

    let cancelled = false;
    setGroupsLoading(true);
    setGroupsError("");
    fetchCsvExportGroups({ object_names: objectNames })
      .then((data) => {
        if (cancelled) return;
        loadedForRef.current = objectNamesKey;
        setGroups(data?.groups || []);
      })
      .catch((err) => {
        if (cancelled) return;
        setGroupsError(formatApiError(err));
      })
      .finally(() => {
        // Always clear loading — otherwise a cancelled open/close leaves Export Selected stuck disabled.
        setGroupsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, objectNames, objectNamesKey]);

  const toggleType = (typeCode) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (typeCode === ALL_TYPE) {
        if (next.has(ALL_TYPE)) next.clear();
        else {
          next.clear();
          next.add(ALL_TYPE);
        }
        return next;
      }
      next.delete(ALL_TYPE);
      if (next.has(typeCode)) next.delete(typeCode);
      else next.add(typeCode);
      return next;
    });
  };

  const handleExport = useCallback(async () => {
    if (busy || !selected.size || !destinationPrefix || groupsLoading) return;
    setBusy(true);
    setExportError("");
    setProgress({ percent: 0, label: "Preparing export…" });
    try {
      const result = await exportBtCsvBundle(
        {
          destination_prefix: destinationPrefix,
          object_names: objectNames,
          type_codes: [...selected],
          project_code: projectCode || "",
        },
        undefined,
        {
          onProgress: (p) => {
            const percent = clampExportPercent(p?.percent ?? (p?.phase === "saving" ? 100 : 0));
            setProgress({
              percent,
              label: p?.phase === "saving" ? "Saving…" : "Downloading…",
            });
          },
        }
      );
      if (result?.skippedCount) {
        setExportError(
          `${result.skippedCount} file${result.skippedCount === 1 ? "" : "s"} could not be retrieved and were skipped.`
        );
      } else {
        setOpen(false);
      }
    } catch (err) {
      setExportError(formatApiError(err));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, [busy, selected, destinationPrefix, objectNames, projectCode, groupsLoading]);

  if (!BT_CSV_EXPORT_ENABLED || !files?.length) return null;

  const canExport = selected.size > 0 && Boolean(destinationPrefix) && !busy && !groupsLoading;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
          d
            ? "border-[#1e3052] text-emerald-300 hover:bg-[#1e3052]/60"
            : "border-slate-300 text-emerald-700 hover:bg-slate-100"
        }`}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 5 17 10" />
          <line x1="12" y1="5" x2="12" y2="15" />
        </svg>
        Export
      </button>

      {open ? (
        <div
          className={`absolute right-0 top-full mt-1.5 z-20 w-56 rounded-xl border shadow-lg p-2 ${
            d ? "bg-[#0a1525] border-[#1e3052]" : "bg-[#f4f7fb] border-[#c5d0de]"
          }`}
        >
          <p className={`text-[10px] font-bold uppercase tracking-wider px-1.5 pb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>
            Export by vehicle type
          </p>

          {groupsLoading ? (
            <p className={`text-xs px-1.5 py-2 ${theme.textSub}`}>Checking uploaded files…</p>
          ) : groupsError ? (
            <p className={`text-[11px] px-1.5 py-1 ${d ? "text-red-300" : "text-red-600"}`}>{groupsError}</p>
          ) : groups.length === 0 ? (
            <p className={`text-xs px-1.5 py-2 ${theme.textSub}`}>No exportable CSV types found.</p>
          ) : (
            <>
              <label
                className={`flex items-center gap-2 px-1.5 py-1.5 rounded-lg text-xs font-semibold ${
                  busy ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                } ${d ? "text-slate-100 hover:bg-[#1e3052]/60" : "text-slate-800 hover:bg-slate-50"}`}
              >
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={busy}
                  onChange={() => toggleType(ALL_TYPE)}
                  className="accent-emerald-500"
                />
                <span className="flex-1 truncate">All</span>
                <span className={`text-[10px] tabular-nums font-normal ${theme.textMuted}`}>{totalExportable}</span>
              </label>
              <div className={`my-1 border-t ${d ? "border-[#1e3052]" : "border-slate-200"}`} />
              {groups.map((g) => (
                <label
                  key={g.type_code}
                  className={`flex items-center gap-2 px-1.5 py-1.5 rounded-lg text-xs ${
                    busy || allSelected ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                  } ${d ? "text-slate-200 hover:bg-[#1e3052]/60" : "text-slate-700 hover:bg-slate-50"}`}
                >
                  <input
                    type="checkbox"
                    checked={allSelected || selected.has(g.type_code)}
                    disabled={busy || allSelected}
                    onChange={() => toggleType(g.type_code)}
                    className="accent-emerald-500"
                  />
                  <span className="flex-1 truncate">{g.label}</span>
                  <span className={`text-[10px] tabular-nums ${theme.textMuted}`}>{g.file_count}</span>
                </label>
              ))}
            </>
          )}

          {exportError ? (
            <p className={`px-1.5 py-1 text-[11px] ${d ? "text-red-300" : "text-red-600"}`}>{exportError}</p>
          ) : null}

          {!destinationPrefix ? (
            <p className={`px-1.5 py-1 text-[11px] ${d ? "text-amber-300" : "text-amber-700"}`}>
              Project destination is not ready — enter a Project ID first.
            </p>
          ) : null}

          {busy && progress ? (
            <div className="mt-2 mx-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[10px] font-semibold ${theme.textSub}`}>{progress.label}</span>
                <span className={`text-[10px] font-semibold tabular-nums ${theme.textSub}`}>
                  {Math.round(progress.percent)}%
                </span>
              </div>
              <div
                className={`mt-1 h-1.5 w-full rounded-full overflow-hidden ${d ? "bg-[#1e3052]" : "bg-slate-200"}`}
              >
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          ) : null}

          <button
            type="button"
            disabled={!canExport}
            onClick={handleExport}
            className={`mt-1.5 w-full inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold px-3 py-1.5 rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              d
                ? "bg-emerald-600 border-emerald-500 text-white hover:bg-emerald-500"
                : "bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700"
            }`}
          >
            {busy ? "Exporting…" : "Export Selected"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main panel                                                           */
/* ------------------------------------------------------------------ */

export function BtDataVisualPanel({
  projectId,
  destinationPrefix,
  result,
  loading,
  loadingPercent = 0,
  error,
  dbValidationLoading = false,
  dbValidationResult = null,
  dbValidationError = null,
  dbValidationIssueCount = 0,
  onRecheckDbValidation,
  onEnsureDbValidation,
  theme,
  d,
  active = true,
}) {
  const dataVisualEnabled = BT_DATA_VISUAL_ENABLED;
  const dbCheckEnabled = BT_DB_CHECK_ENABLED;
  const allFiles = useMemo(
    () => filterBtPlottableDataVisualFiles(result?.files || []),
    [result],
  );
  const treeProjectId = projectId || result?.project_code || "";
  const dayScope = useMemo(() => inspectUploadDayScope(allFiles), [allFiles]);
  const [selectedUploadDays, setSelectedUploadDays] = useState(null);

  useEffect(() => {
    if (!dayScope.showPicker) {
      setSelectedUploadDays(null);
      return;
    }
    setSelectedUploadDays((prev) => syncSelectedUploadDays(dayScope.days, prev, projectId));
  }, [dayScope.showPicker, dayScope.days.join("|"), projectId, result]);

  useEffect(() => {
    if (!dayScope.showPicker || !projectId || selectedUploadDays == null) return;
    writeStoredUploadDays(projectId, selectedUploadDays);
  }, [dayScope.showPicker, projectId, selectedUploadDays]);

  const files = useMemo(() => {
    if (!dayScope.showPicker) return allFiles;
    const days = selectedUploadDays == null ? dayScope.days : selectedUploadDays;
    return filterFilesByUploadDays(allFiles, days, { showPicker: true });
  }, [allFiles, dayScope, selectedUploadDays]);

  const projectCode = useMemo(() => {
    const segments = parseProjectInput(String(projectId || result?.project_code || "").trim());
    if (segments?.length) return segments.join("-");
    return String(result?.project_code || projectId || "").trim();
  }, [projectId, result?.project_code]);

  const [seriesPatches, setSeriesPatches] = useState({});
  const [selectedFileHydrating, setSelectedFileHydrating] = useState(false);
  const [selectedFileHydrateError, setSelectedFileHydrateError] = useState("");
  const selectedFileHydrateGenRef = useRef(0);

  useEffect(() => {
    setSeriesPatches({});
    setSelectedFileHydrateError("");
    setSelectedFileHydrating(false);
  }, [result]);

  const filesWithSeries = useMemo(() => {
    return files.map((row) => {
      const key = normalizeDataVisualObjectName(row?.object_name);
      const patch = key ? seriesPatches[key] : null;
      if (!patch) return row;
      return mergeDataVisualFileRows([row], [patch])[0];
    });
  }, [files, seriesPatches]);
  const defaultFileIndex = firstBtFileTreeIndex(allFiles, { projectId: treeProjectId });
  const [selectedFile, setSelectedFile] = useState(defaultFileIndex);
  const [selectedMovement, setSelectedMovement] = useState(null);
  const [visualType, setVisualType] = useState(() => defaultBtAnalyticsVisualTab({ dataVisualEnabled }));
  const [fromIdx, setFromIdx] = useState(null);
  const [toIdx, setToIdx] = useState(null);
  const [dateFilter, setDateFilter] = useState("all");
  const [selectedDays, setSelectedDays] = useState(ALL_WEEKDAYS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [timeInterval, setTimeInterval] = useState("15m");
  const [peakPeriod, setPeakPeriod] = useState("ALL");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { publish: publishFileSidebar, clear: clearFileSidebar } = useBtAppFileSidebar();

  const visualTabs = useMemo(
    () => buildBtAnalyticsVisualTabs({
      dataVisualEnabled,
      dbCheckEnabled,
      issueCount: dbValidationIssueCount,
    }),
    [dataVisualEnabled, dbCheckEnabled, dbValidationIssueCount],
  );

  // Reset file/filter selections when the result payload changes (stubs → series).
  // Do not reset visualType: after upload, chart files publish in batches and
  // resetting would yank Peak / Line / Data Quality back to Heat Map.
  useEffect(() => {
    setSelectedFile(firstBtFileTreeIndex(allFiles, { projectId: treeProjectId }));
    setSelectedMovement(null);
    setFromIdx(null);
    setToIdx(null);
    setDateFilter("all");
    setSelectedDays(ALL_WEEKDAYS);
    setSelectedUploadDays(null);
    setTimeInterval("15m");
    setFiltersOpen(false);
    setPeakPeriod("ALL");
    setSidebarOpen(true);
  }, [result, allFiles, treeProjectId]);

  useEffect(() => {
    if (visualType === BT_ANALYTICS_VISUAL.QUALITY) {
      onEnsureDbValidation?.();
    }
  }, [visualType, onEnsureDbValidation]);

  useEffect(() => {
    if (!visualTabs.some((tab) => tab.id === visualType) && visualTabs.length > 0) {
      setVisualType(visualTabs[0].id);
    }
  }, [visualTabs, visualType]);

  const selectFile = useCallback((idx) => {
    setSelectedFile(idx);
    setSelectedMovement(null);
    setFromIdx(null);
    setToIdx(null);
    setDateFilter("all");
    setSelectedDays(ALL_WEEKDAYS);
    setTimeInterval("15m");
  }, []);

  useEffect(() => {
    if (!files.length) return;
    if (selectedFile < 0 || selectedFile >= files.length) {
      setSelectedFile(firstBtFileTreeIndex(files, { projectId: treeProjectId }));
    }
  }, [files, selectedFile, treeProjectId]);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((v) => !v);
  }, []);

  // Clear the app gutter only when the upload analytics session ends (panel unmount).
  useEffect(
    () => () => {
      clearFileSidebar();
    },
    [clearFileSidebar],
  );

  const isQualityView = visualType === BT_ANALYTICS_VISUAL.QUALITY;

  // Publish folder tree to the app-level left gutter (outside the centered card).
  useEffect(() => {
    const sidebarEligible = active && !error && !isQualityView && dataVisualEnabled;
    if (!sidebarEligible) {
      clearFileSidebar();
      return;
    }
    if (!filesWithSeries.length && !loading) {
      clearFileSidebar();
      return;
    }
    publishFileSidebar({
      loading: Boolean(loading),
      loadingPercent: Math.max(0, Math.min(100, Number(loadingPercent) || 0)),
      files: filesWithSeries,
      selectedIndex: selectedFile,
      onSelect: selectFile,
      open: sidebarOpen,
      onToggle: toggleSidebar,
      projectId: treeProjectId,
    });
  }, [
    loading,
    loadingPercent,
    error,
    filesWithSeries,
    selectedFile,
    selectFile,
    sidebarOpen,
    toggleSidebar,
    treeProjectId,
    publishFileSidebar,
    clearFileSidebar,
    isQualityView,
    dataVisualEnabled,
    active,
  ]);

  useEffect(() => {
    setFromIdx(null);
    setToIdx(null);
  }, [selectedFile, selectedMovement, dateFilter, selectedDays, timeInterval]);

  const file = filesWithSeries[selectedFile] ?? null;

  useEffect(() => {
    if (!active || !dataVisualEnabled || !destinationPrefix || !projectCode) return undefined;
    const row = filesWithSeries[selectedFile];
    if (!row?.object_name) return undefined;
    if (dataVisualFileHasSeries(row)) return undefined;

    const key = normalizeDataVisualObjectName(row.object_name);

    const gen = ++selectedFileHydrateGenRef.current;
    setSelectedFileHydrating(true);
    setSelectedFileHydrateError("");

    const transIdsByObjectName = row.trans_id
      ? { [row.object_name]: String(row.trans_id) }
      : undefined;

    void fetchDataVisual(
      {
        project_code: projectCode,
        destination_prefix: destinationPrefix,
        object_names: [row.object_name],
        trans_ids_by_object_name: transIdsByObjectName,
      },
      `bt-panel-${gen}`,
    )
      .then((data) => {
        if (gen !== selectedFileHydrateGenRef.current) return;
        const match =
          (data?.files || []).find(
            (f) => normalizeDataVisualObjectName(f?.object_name) === key,
          ) || data?.files?.[0];
        if (match && dataVisualFileHasSeries(match)) {
          setSeriesPatches((prev) => ({ ...prev, [key]: match }));
          setSelectedFileHydrateError("");
          return;
        }
        setSelectedFileHydrateError(
          data?.error || "No chart data returned for this file yet.",
        );
      })
      .catch((err) => {
        if (gen !== selectedFileHydrateGenRef.current) return;
        setSelectedFileHydrateError(formatApiError(err));
      })
      .finally(() => {
        if (gen === selectedFileHydrateGenRef.current) {
          setSelectedFileHydrating(false);
        }
      });

    return () => {
      selectedFileHydrateGenRef.current += 1;
    };
  }, [
    active,
    dataVisualEnabled,
    destinationPrefix,
    projectCode,
    selectedFile,
    filesWithSeries,
    result,
  ]);
  const nativeIntervalMinutes = Math.max(1, Number(file?.interval_minutes) || 15);
  const intervalMinutes = Math.max(
    parseIntervalMinutes(timeInterval, nativeIntervalMinutes),
    nativeIntervalMinutes,
  );
  const displayFile = useMemo(
    () => aggregateBtVisualFile(file, intervalMinutes),
    [file, intervalMinutes],
  );
  const movements = file?.movements || [];
  const movementGroups = useMemo(() => groupMovementsNsew(movements), [movements]);
  const orderedMovements = movementGroups.ordered;
  const ALL_DIRECTIONS = "all";

  const directionSelectGroups = useMemo(() => {
    if (!orderedMovements.length) return [];
    return [
      {
        id: "_all",
        label: "Scope",
        options: [{ value: ALL_DIRECTIONS, label: "All directions" }],
      },
      ...movementGroups.groups,
    ];
  }, [movementGroups.groups, orderedMovements.length]);

  // Auto-select first movement if none selected (NSEW order); "all" is explicit.
  const activeMovement = selectedMovement === ALL_DIRECTIONS
    ? ALL_DIRECTIONS
    : selectedMovement && orderedMovements.includes(selectedMovement)
      ? selectedMovement
      : orderedMovements[0] ?? null;
  const showAllDirections = activeMovement === ALL_DIRECTIONS;

  const series = !showAllDirections && activeMovement ? displayFile?.series?.[activeMovement] : null;
  const allIntervals = displayFile?.intervals || [];
  const availableDates = useMemo(
    () => availableDatesFromBtIntervals(allIntervals),
    [allIntervals],
  );
  const dateEntries = useMemo(
    () => filterBtIntervalsByAnalyticsFilters(allIntervals, dateFilter, selectedDays),
    [allIntervals, dateFilter, selectedDays],
  );

  useEffect(() => {
    if (dateFilter !== "all" && !availableDates.includes(dateFilter)) {
      setDateFilter("all");
    }
  }, [availableDates, dateFilter]);

  const allValues = series?.values || [];
  const multiSeries = useMemo(() => {
    if (!showAllDirections || !displayFile?.series) return [];
    return orderedMovements.map((code) => ({
      key: code,
      label: code,
      values: displayFile.series?.[code]?.values || [],
    }));
  }, [showAllDirections, displayFile, orderedMovements]);

  // Apply date + time-range filter (heatmap + title); line chart uses full series + brush range.
  const { start: fStart, end: fEnd } = clampBtDateScopedRange(fromIdx, toIdx, dateEntries);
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
      const scopedFirst = dateEntries[0]?.index ?? 0;
      const scopedLast = dateEntries[dateEntries.length - 1]?.index ?? scopedFirst;
      if (start <= scopedFirst && end >= scopedLast) {
        setFromIdx(null);
        setToIdx(null);
        return;
      }
      const nextStart = Math.max(scopedFirst, Math.min(start, scopedLast - 1));
      const nextEnd = Math.max(nextStart + 1, Math.min(end, scopedLast));
      setFromIdx(nextStart);
      setToIdx(nextEnd);
    },
    [dateEntries],
  );

  // Time options for the From/To dropdowns (nonstandard CSV TIME → red).
  const timeOptions = useMemo(
    () =>
      dateEntries.map(({ label, index: i }) => ({
        value: i,
        label: formatIntervalTime(label),
        nonstandard: intervalMinutes <= nativeIntervalMinutes
          ? Boolean(file?.nonstandard_time?.[i])
          : false,
      })),
    [dateEntries, file?.nonstandard_time, intervalMinutes, nativeIntervalMinutes]
  );

  // From can never be the last interval; To only lists times after From, so the
  // two dropdowns always refresh against each other and can't form an empty range.
  const fromTimeOptions = useMemo(() => btFromTimeOptions(timeOptions), [timeOptions]);
  const toTimeOptions = useMemo(
    () => btToTimeOptions(timeOptions, fStart),
    [timeOptions, fStart],
  );


  const handleFromChange = useCallback(
    (val) => {
      const scopedLast = dateEntries[dateEntries.length - 1]?.index ?? 0;
      setToIdx((prevTo) => btRangeAfterFromChange(val, prevTo, scopedLast + 1).end);
      setFromIdx(btRangeAfterFromChange(val, null, scopedLast + 1).start);
    },
    [dateEntries],
  );

  const handleToChange = useCallback(
    (val) => {
      const scopedLast = dateEntries[dateEntries.length - 1]?.index ?? 0;
      setFromIdx((prevFrom) => btRangeAfterToChange(val, prevFrom, scopedLast + 1).start);
      setToIdx(btRangeAfterToChange(val, null, scopedLast + 1).end);
    },
    [dateEntries],
  );

  const peakStatsTable = useMemo(() => {
    if (!file || visualType !== "peak") return null;
    return buildPeakStatsTable(displayFile, peakPeriod, dateFilter, selectedDays);
  }, [displayFile, visualType, peakPeriod, dateFilter, selectedDays]);

  const peakPeriodLabel = PEAK_STATS_PERIOD_OPTIONS.find((o) => o.id === peakPeriod)?.label || peakPeriod;

  const intervalLabel = formatIntervalGranularityLabel(intervalMinutes);
  const activeFilterCount = analyticsFilterActiveCount(
    dateFilter,
    selectedDays,
    availableDates,
    timeInterval,
    nativeIntervalMinutes,
  );

  const hasFiles = !error && filesWithSeries.length > 0;
  const initialLoad = loading && !hasFiles;
  const fileNeedsSeries = Boolean(file && !dataVisualFileHasSeries(file));
  const fileSeriesPending = Boolean(
    fileNeedsSeries && (loading || selectedFileHydrating) && !selectedFileHydrateError,
  );
  const showChartWorkspace = !isQualityView && dataVisualEnabled;
  const showQualityWorkspace = isQualityView && dbCheckEnabled;

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className={`text-base font-bold ${theme.text}`}>Analytics</h3>
          <p className={`text-xs mt-0.5 ${theme.textSub}`}>
            Vehicle counts · {intervalLabel} intervals · per direction
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {!isQualityView ? (
            <>
            <AnalyticsFiltersMenu
            d={d}
            open={filtersOpen}
            onToggle={setFiltersOpen}
            activeCount={activeFilterCount + (dayScope.showPicker && selectedUploadDays && selectedUploadDays.length !== dayScope.days.length ? 1 : 0)}
            onReset={() => {
              setDateFilter("all");
              setSelectedDays(ALL_WEEKDAYS);
              setTimeInterval(intervalMinutesToPreset(nativeIntervalMinutes));
              if (dayScope.showPicker) setSelectedUploadDays([...dayScope.days]);
            }}
          >
            {dayScope.showPicker ? (
              <UploadDayPicker
                days={dayScope.days}
                selectedDays={selectedUploadDays == null ? dayScope.days : selectedUploadDays}
                onChange={setSelectedUploadDays}
                theme={theme}
                d={d}
                labelCls={`text-[9px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}
              />
            ) : null}
            <AnalyticsDateAndDayFilters
              d={d}
              availableDates={availableDates}
              dateFilter={dateFilter}
              onDateChange={setDateFilter}
              selectedDays={selectedDays}
              onDaysChange={setSelectedDays}
              timeInterval={timeInterval}
              onTimeIntervalChange={setTimeInterval}
              minIntervalMinutes={nativeIntervalMinutes}
            />
          </AnalyticsFiltersMenu>
          <BtCsvExportControl
            files={files}
            destinationPrefix={destinationPrefix}
            projectCode={result?.project_code || projectId}
            theme={theme}
            d={d}
          />
          {BT_FLOW_COMPARE_ENABLED && projectId ? (
            <BtFlowCompareLauncher projectId={projectId} files={allFiles} theme={theme} d={d} />
          ) : null}
            </>
          ) : (
            <button
              onClick={onRecheckDbValidation}
              disabled={dbValidationLoading}
              className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
                dbValidationLoading
                  ? theme.btnDisabled
                  : d
                  ? "border-[#1e3052] text-blue-400 hover:bg-[#1e3052]/60"
                  : "border-slate-300 text-blue-700 hover:bg-slate-100"
              }`}
            >
              {dbValidationLoading ? "Checking…" : "Recheck"}
            </button>
          )}
        </div>
      </div>

      {/* Meta */}
      <div
        className={`text-xs px-3 py-2.5 rounded-lg border ${
          d ? "bg-[#081020] border-[#1e3052]" : "bg-[#eef2f8] border-[#c5d0de]"
        }`}
      >
        <span className={theme.textSub}>
          Project ID: <span className={`font-semibold ${theme.text}`}>{projectId || "—"}</span>
        </span>
      </div>

      {/* Loading */}
      {initialLoad && (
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
      {!initialLoad && error && (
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

      {/* No chart data */}
      {showChartWorkspace && !initialLoad && !error && files.length === 0 && (
        <p className={`text-sm ${theme.textSub}`}>
          No chart data found in the database for the uploaded files yet.
        </p>
      )}

      {dbValidationError && isQualityView ? (
        <div
          className={`text-sm px-3 py-2.5 rounded-lg border ${
            d
              ? "bg-red-950/30 border-red-800/40 text-red-300"
              : "bg-red-50 border-red-300 text-red-700"
          }`}
        >
          {formatPanelError(dbValidationError)}
        </div>
      ) : null}

      {/* Analytics workspace */}
      {(visualTabs.length > 0) && (
        <div className="flex w-full flex-col items-start gap-4">
          <SegmentedTabs
            tabs={visualTabs}
            activeId={visualType}
            onChange={(val) => setVisualType(val)}
            d={d}
          />

          {showQualityWorkspace ? (
            <div className="w-full">
              <BtDataQualityContent
                d={d}
                theme={theme}
                result={dbValidationResult}
                loading={dbValidationLoading}
              />
            </div>
          ) : null}

          {showChartWorkspace && hasFiles && fileSeriesPending ? (
            <div className={`flex items-center gap-3 text-sm ${theme.textSub}`}>
              <svg className="w-4 h-4 animate-spin flex-shrink-0" fill="none" viewBox="0 0 24 24" aria-hidden>
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              Loading chart data for {displayUploadFileName(file?.file_name || "selected file")}…
            </div>
          ) : null}

          {showChartWorkspace && hasFiles && fileNeedsSeries && selectedFileHydrateError && !fileSeriesPending ? (
            <div
              className={`text-sm px-3 py-2.5 rounded-lg border ${
                d
                  ? "bg-red-950/30 border-red-800/40 text-red-300"
                  : "bg-red-50 border-red-300 text-red-700"
              }`}
            >
              {formatPanelError(selectedFileHydrateError)}
            </div>
          ) : null}

          {showChartWorkspace && hasFiles && !fileNeedsSeries ? (
        <>
          <div className="flex w-full flex-wrap items-end gap-3">
            {/* Direction — hidden for heat map and peak table */}
            {visualType !== "heatmap" && visualType !== "peak" && orderedMovements.length > 0 ? (
              <ScrollableSelect
                label="Direction"
                value={activeMovement || ""}
                maxVisible={14}
                groups={directionSelectGroups}
                onChange={(val) => {
                  setSelectedMovement(val);
                  setFromIdx(null);
                  setToIdx(null);
                }}
                d={d}
                theme={theme}
                className="w-full min-w-[8rem] max-w-[10rem] sm:w-auto"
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
                className="w-full min-w-[5.5rem] max-w-[7.5rem] sm:w-auto"
              />
            ) : null}

            {/* Time filter — From */}
            {visualType !== "peak" && timeOptions.length > 1 ? (
              <ScrollableSelect
                label="From"
                value={fStart}
                maxVisible={10}
                options={fromTimeOptions}
                onChange={handleFromChange}
                d={d}
                theme={theme}
                className="w-full max-w-[90px] sm:w-auto"
              />
            ) : null}

            {/* Time filter — To */}
            {visualType !== "peak" && timeOptions.length > 1 ? (
              <ScrollableSelect
                label="To"
                value={fEnd}
                maxVisible={10}
                options={toTimeOptions}
                onChange={handleToChange}
                d={d}
                theme={theme}
                className="w-full max-w-[90px] sm:w-auto"
              />
            ) : null}
          </div>

          {/* Chart title */}
          {file && (visualType === "heatmap" ? movements.length > 0 : visualType === "peak" || activeMovement) && (
            <div className="flex w-full items-center justify-between gap-2">
              <p className={`text-xs font-semibold ${theme.text}`}>
                {visualType === "heatmap" ? (
                  <>
                    {displayUploadFileName(file.file_name)}
                    <span className={`ml-2 font-normal ${theme.textSub}`}>
                      ({allIntervals.length} intervals × {movements.length} directions)
                    </span>
                  </>
                ) : visualType === "peak" ? (
                  <>
                    {displayUploadFileName(file.file_name)}
                    <span className={`ml-2 font-normal ${theme.textSub}`}>
                      ({peakPeriodLabel}
                      {peakStatsTable?.intervalRows?.length
                        ? ` · ${peakStatsTable.intervalRows.length} interval${peakStatsTable.intervalRows.length !== 1 ? "s" : ""}`
                        : ""})
                    </span>
                  </>
                ) : (
                  <>
                    {displayUploadFileName(file.file_name)}
                    {" — "}
                    {showAllDirections ? "All directions" : activeMovement}
                    <span className={`ml-2 font-normal ${theme.textSub}`}>
                      ({intervals.length} interval{intervals.length !== 1 ? "s" : ""}
                      {intervals.length < allIntervals.length
                        ? ` of ${allIntervals.length}`
                        : ""}
                      {showAllDirections
                        ? ` · ${orderedMovements.length} direction${orderedMovements.length !== 1 ? "s" : ""}`
                        : ""})
                    </span>
                  </>
                )}
              </p>
              {visualType === "line" && !showAllDirections && visibleAnomalyCount > 0 ? (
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
                d ? "bg-[#081020] border-[#1e3052]" : "bg-[#f4f7fb] border-[#c5d0de]"
              }`}
            >
              {showAllDirections ? (
                <BtVolumeMultiLineChart
                  intervals={allIntervals}
                  seriesByMovement={multiSeries}
                  theme={theme}
                  d={d}
                  rangeStart={fStart}
                  rangeEnd={fEnd}
                  onRangeChange={handleChartRangeChange}
                />
              ) : (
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
              )}
            </div>
          )}

          {/* Heat map — time rows × direction columns */}
          {visualType === "heatmap" && orderedMovements.length > 0 && intervals.length > 0 && (
            <div
              className={`w-full overflow-hidden rounded-xl border ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-[#f4f7fb] border-[#c5d0de]"
              }`}
            >
              <HeatMapGrid
                intervals={intervals}
                movements={orderedMovements}
                series={displayFile?.series}
                intervalStartIndex={fStart}
                theme={theme}
                d={d}
              />
            </div>
          )}

          {/* Peak times — Data-Totals table + peak hours chart */}
          {visualType === "peak" && file && (
            <div
              className={`w-full overflow-hidden rounded-xl border ${
                d ? "bg-[#081020] border-[#1e3052]" : "bg-[#f4f7fb] border-[#c5d0de]"
              }`}
            >
              <PeakStatsTable
                table={peakStatsTable}
                periodLabel={peakPeriodLabel}
                theme={theme}
                d={d}
              />
              <BtPeakHoursPanel
                file={displayFile}
                periodId={peakPeriod}
                theme={theme}
                d={d}
                dateFilter={dateFilter}
                selectedDays={selectedDays}
              />
            </div>
          )}

          {visualType === "heatmap" ? (
            <HeatMapLegend theme={theme} d={d} />
          ) : null}
        </>
          ) : null}
        </div>
      )}
    </div>
  );
}
