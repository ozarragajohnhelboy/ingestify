import { Fragment, useMemo, useState, useRef, useCallback, useEffect, memo } from "react";
import * as XLSX from "xlsx";
import { exportTrjReport, fetchSavedAlgReport } from "../api/upload.js";
import {
  AreaChart,
  Area,
  LineChart,
  Line,
  ComposedChart,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Brush,
  PieChart,
  Pie,
  Cell,
  Legend,
  LabelList,
} from "recharts";
import SegmentedTabs from "./SegmentedTabs.jsx";
import {
  AnalyticsDateAndDayFilters,
  AnalyticsFiltersMenu,
  analyticsFilterActiveCount,
} from "./analytics/AnalyticsFiltersButton.jsx";
import {
  availableDatesFromRows,
  ALL_WEEKDAYS,
  computeSpeedPercentilesFromRows,
  hasTrjSpeedValue,
  DEFAULT_SPEED_PERCENTILE_RANK,
  formatPercentileCardLabel,
  formatSpeedStat,
  isAllWeekdays,
  SPEED_PERCENTILE_PRESETS,
  speedPercentileSelectValue,
  weekdayFromIso,
} from "../lib/analyticsDateFilter.js";
import { parseIntervalMinutes } from "../lib/analyticsIntervalFilter.js";
import { computeTrjPeakInterval, trjPeakCardLabel } from "../lib/trjPeakStats.js";
import { usePreserveScrollAction } from "../lib/preserveWindowScroll.js";
import {
  buildDailyPeakLegendPeaks,
  computeDailyPeakBlockCols,
  DAILY_PEAK_NO_DATA_NOTE,
  dailyPeakBlocksForMode,
  dailyPeakLegendItems,
  dailyPeakWinsForSlot,
  formatPeakHourRangeFromSlots,
  peakWindowSlots,
} from "../lib/dailyPeakBlocks.js";
import { buildMissingFileSpans, buildMissingFileGapLineValues } from "../lib/analyticsGapSpans.js";
import { countTrjMissingFileWindows, trjMissingFileIsoKeys } from "../lib/trjMissingFiles.js";
import {
  filterAnalyticsRows,
  isTrjLargeUpload,
  volumeChartScrollLayout,
} from "../lib/analyticsPerformance.js";
import { paginateDailyStatistics, paginateCoverageRows } from "../lib/analyticsDailyStatsPagination.js";
import {
  buildTrjDateRangeOptions,
  trjDateFromOptions,
  trjDateRangeAfterFromChange,
  trjDateRangeAfterToChange,
  trjDateToOptions,
} from "../lib/trjVolumeTimeRange.js";
import {
  splitFhwaClassHeatmapLabel,
  splitStackedHeatmapColumnLabel,
} from "../lib/analyticsHeatmapLabels.js";
import DailyStatsPaginationControls from "./analytics/DailyStatsPaginationControls.jsx";
import { PeakClassChartLabel } from "./analytics/PeakClassChartLabel.jsx";
import PeakModeToggle from "./analytics/PeakModeToggle.jsx";
import { isPeakClassSlot, PEAK_CLASS_CHART_MARGIN } from "../lib/peakClassChartLabel.js";
import {
  DATE_DISTRIBUTION_SCROLL_THRESHOLD,
  DATE_DISTRIBUTION_SLOT_WIDTH,
  getDateDistributionScrollConfig,
} from "../lib/dateDistributionScroll.js";
import { chartBarLabelMode, HEAT_STRETCH_COL_MIN_PX } from "../lib/zoomLayout.js";
import {
  buildTrjAnalyticsRowsForLocation,
  locationIndexesMatch,
  trjAnalyticsLocationChoices,
} from "../lib/trjAnalyticsRows.js";
import { trjRowsForSavedAlgReports } from "../lib/trjAlgModifiedRows.js";
import { trjClassMovementSheetRows } from "../lib/trjClassMovementWorkbook.js";

const FHWA_NAMES = [
  "Motorcycles", "Passenger Cars", "Pickups & Vans", "Buses",
  "2-Axle Trucks", "3-Axle Trucks", "4-Axle Trucks",
  "5-Axle Single", "5-Axle Multi", "6-Axle Multi",
  "7-Axle", "8-Axle", "9+ Axle",
];
const EMPTY_ANALYTICS_LIST = Object.freeze([]);
const ALL_FHWA_CLASS_KEYS = FHWA_NAMES.map((_, i) => `FHWA${i + 1}`);
const CLASS_SHARE_INTERVAL_OPTIONS = [
  { id: "5m", label: "5 min", minutes: 5 },
  { id: "15m", label: "15 min", minutes: 15 },
  { id: "1h", label: "Hourly", minutes: 60 },
  { id: "1d", label: "Daily", minutes: 1440 },
];
// FHWA line colors for the Speed Distribution chart. Deliberately avoids blue
// (the "All" aggregate line) so no class line is mistaken for the total, and
// gives all 13 FHWA classes a visually distinct hue.
const SPEED_CLASS_COLORS = [
  "#a78bfa", "#34d399", "#f59e0b", "#f472b6", "#fb7185",
  "#84cc16", "#c084fc", "#14b8a6", "#f97316", "#e879f9",
  "#facc15", "#4ade80", "#fda4af",
];
// Bikes are non-FHWA (not a motor-vehicle class) and are surfaced as a single
// "BIKE" class row when the user opts in via the "Include bikes" toggle.
const BIKE_CLASS_KEY = "BIKE";
const BIKE_CLASS_LABEL = "Bikes";

// A trajectory row classified as a bicycle: BT/TRJ marks bikes with a BIKE type
// token. A row counts as a bike only when it carries a BIKE token and no FHWA
// class, so a hypothetical mixed row is still counted as its FHWA class and
// never dropped when bikes are excluded.
function trjRowIsBike(row) {
  let bike = false;
  for (const t of row?.types || []) {
    const key = String(t || "").trim().toUpperCase();
    if (/^FHWA\d+$/.test(key)) return false;
    if (key.includes("BIKE")) bike = true;
  }
  return bike;
}

// Map a raw type token to the class-aggregation key used by the Class/Speed
// charts: FHWA classes keep their FHWAn key; bikes collapse to the single BIKE
// class row, but only when the user has opted to include them. Everything else
// (peds, unknown) returns null and is skipped.
function trjClassKey(type, includeBikes) {
  const key = String(type || "").trim().toUpperCase();
  if (/^FHWA\d+$/.test(key)) return key;
  if (includeBikes && key.includes("BIKE")) return BIKE_CLASS_KEY;
  return null;
}

// Display label for a class key: the BIKE class reads "Bikes"; FHWA keys stay
// as-is (the charts/tooltips format those themselves).
function trjClassLabel(key) {
  return key === BIKE_CLASS_KEY ? BIKE_CLASS_LABEL : key;
}

export function ModifiedReportTable({ group, classKeys, changeOnly, d }) {
  const visibleColumns = group.columns.map((column, columnIndex) => ({ column, columnIndex })).filter(({ columnIndex }) => (
    !changeOnly || classKeys.some((classKey) => {
      const raw = Number(group.countsByClass[classKey]?.[columnIndex] || 0);
      const modified = Number(group.modifiedCountsByClass[classKey]?.[columnIndex] ?? raw);
      return raw !== modified;
    })
  ));
  const border = d ? "border-slate-700" : "border-slate-200";
  const headBg = d ? "bg-[#101827]" : "bg-slate-50";
  return (
    <div className={`min-h-0 min-w-0 flex-1 overflow-auto rounded-xl border ${d ? "border-slate-700 bg-[#0b1423]" : "border-slate-200 bg-white"}`}>
      <table className="w-max min-w-full border-collapse text-xs">
        <thead className={`sticky top-0 z-10 ${headBg}`}>
          <tr>
            <th rowSpan={2} className={`sticky left-0 z-20 min-w-36 border-b px-3 py-3 text-left font-semibold uppercase tracking-wide ${border} ${headBg}`}>Time</th>
            <th colSpan={classKeys.length} className={`border-b px-2 py-2 text-center font-semibold uppercase tracking-wide ${border}`}>Algorithm Counts</th>
            <th colSpan={classKeys.length} className={`border-b px-2 py-2 text-center font-semibold uppercase tracking-wide ${border}`}>Difference</th>
          </tr>
          <tr>
            {classKeys.map((classKey) => <th key={`count-head-${classKey}`} className={`min-w-28 border-b px-2 py-2 text-center font-semibold ${border}`}>{trjClassLabel(classKey)}</th>)}
            {classKeys.map((classKey) => <th key={`diff-head-${classKey}`} className={`min-w-20 border-b px-2 py-2 text-center font-semibold ${border}`}>{trjClassLabel(classKey)}</th>)}
          </tr>
        </thead>
        <tbody>
          {visibleColumns.map(({ column, columnIndex }) => {
            return (
              <tr key={`${group.locationId}-${column.ts}`} className={d ? "hover:bg-slate-800/50" : "hover:bg-slate-50"}>
                <th className={`whitespace-nowrap border-b px-3 py-3 text-left font-medium ${border}`}>{column.label}</th>
                {classKeys.map((classKey) => {
                  const original = Number(group.countsByClass[classKey]?.[columnIndex] || 0);
                  const modified = Number(group.modifiedCountsByClass[classKey]?.[columnIndex] ?? original);
                  const difference = modified - original;
                  const changed = difference !== 0;
                  return (
                    <td key={classKey} className={`min-w-[8rem] border-b px-2 py-2 text-center tabular-nums ${border} ${d ? "bg-[#0b1423] text-slate-100" : "bg-white text-slate-900"} ${changed ? (d ? "!bg-indigo-500/15" : "!bg-indigo-50") : ""}`}>
                      {changed ? (
                        <div className="flex min-w-max items-center justify-center gap-1.5 whitespace-nowrap leading-4">
                          <span className={`${d ? "text-slate-400" : "text-slate-500"} line-through decoration-1`} title="Original count">{original.toLocaleString()}</span>
                          <span className="font-semibold" title="Modified count">{modified.toLocaleString()}</span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${d ? "bg-rose-500/15 text-rose-300" : "bg-rose-100 text-rose-700"}`} title="Difference">
                            {difference > 0 ? `+${difference.toLocaleString()}` : difference.toLocaleString()}
                          </span>
                        </div>
                      ) : <span className="font-semibold">{original.toLocaleString()}</span>}
                    </td>
                  );
                })}
                {classKeys.map((classKey) => {
                  const original = Number(group.countsByClass[classKey]?.[columnIndex] || 0);
                  const modified = Number(group.modifiedCountsByClass[classKey]?.[columnIndex] ?? original);
                  const difference = modified - original;
                  return <td key={`diff-${classKey}`} aria-label={`${trjClassLabel(classKey)} difference: ${difference}`} className={`min-w-20 border-b px-2 py-3 text-center font-semibold tabular-nums ${border} ${difference ? (d ? "bg-rose-500/10 text-rose-300" : "bg-rose-50 text-rose-700") : (d ? "text-slate-500" : "text-slate-400")}`}>{difference ? (difference > 0 ? `+${difference.toLocaleString()}` : difference.toLocaleString()) : ""}</td>;
                })}
              </tr>
            );
          })}
          {!visibleColumns.length ? <tr><td colSpan={classKeys.length * 2 + 1} className={`px-4 py-8 text-center ${d ? "text-slate-400" : "text-slate-500"}`}>{changeOnly ? "No changed rows in this location." : "No class data available."}</td></tr> : null}
        </tbody>
      </table>
    </div>
  );
}

function classIntervalHasEdits(interval) {
  const hasAppliedEdits = Array.isArray(interval?.applied_class_edits) && interval.applied_class_edits.length > 0;
  const hasAcceptedManualCounts = interval?.review_decision === "accepted"
    && Object.values(interval?.manual_class_counts || {}).some((value) => value !== "" && value != null);
  return hasAppliedEdits || hasAcceptedManualCounts;
}

function exportModifiedReportWorkbook({ group, classKeys, projectId, movement }) {
  const rows = [
    ["Project", projectId || "", "Location", group.locationId || "", "Movement", movement === "all" ? "All" : movement],
    [],
    ["TIME", "RAW", ...Array.from({ length: classKeys.length - 1 }, () => ""), "MODIFIED", ...Array.from({ length: classKeys.length - 1 }, () => ""), "DIFF", ...Array.from({ length: classKeys.length - 1 }, () => "")],
    ["", ...classKeys, ...classKeys, ...classKeys],
  ];
  for (const [columnIndex, column] of group.columns.entries()) {
    const rawValues = classKeys.map((classKey) => Number(group.countsByClass[classKey]?.[columnIndex] || 0));
    const modifiedValues = classKeys.map((classKey, classIndex) => {
      const modified = Number(group.modifiedCountsByClass[classKey]?.[columnIndex] ?? rawValues[classIndex]);
      return modified === rawValues[classIndex] ? "" : modified;
    });
    const diffValues = classKeys.map((classKey) => {
      const original = Number(group.countsByClass[classKey]?.[columnIndex] || 0);
      const modified = Number(group.modifiedCountsByClass[classKey]?.[columnIndex] ?? original);
      return modified - original || "";
    });
    rows.push([column.label, ...rawValues, ...modifiedValues, ...diffValues]);
  }

  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  const rawStart = 1;
  const rawEnd = rawStart + classKeys.length - 1;
  const modifiedStart = rawEnd + 1;
  const modifiedEnd = modifiedStart + classKeys.length - 1;
  const diffStart = modifiedEnd + 1;
  const diffEnd = diffStart + classKeys.length - 1;
  worksheet["!merges"] = [
    { s: { r: 2, c: 0 }, e: { r: 3, c: 0 } },
    { s: { r: 2, c: rawStart }, e: { r: 2, c: rawEnd } },
    { s: { r: 2, c: modifiedStart }, e: { r: 2, c: modifiedEnd } },
    { s: { r: 2, c: diffStart }, e: { r: 2, c: diffEnd } },
  ];
  worksheet["!cols"] = [
    { wch: 20 },
    ...classKeys.map(() => ({ wch: 12 })),
    ...classKeys.map(() => ({ wch: 12 })),
    ...classKeys.map(() => ({ wch: 11 })),
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, `Location ${group.locationId || "Report"}`.slice(0, 31));
  const safePart = (value) => String(value || "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").trim();
  const filename = [safePart(projectId) || "TRJ", safePart(group.locationId) || "Location", "Modified Report"]
    .filter(Boolean)
    .join("-");
  XLSX.writeFile(workbook, `${filename}.xlsx`);
}

function ModifiedReportWorkspace({ groups, classKeys, savedAlgLocations, projectId, d }) {
  const movementOptions = useMemo(() => [...new Set(groups.flatMap((group) => group.movementNames || []))].sort(), [groups]);
  const [movementFilter, setMovementFilter] = useState("all");
  const filteredGroups = useMemo(() => groups.map((group) => {
    if (movementFilter === "all") return group;
    const countsByClass = group.movementCountsByClass?.[movementFilter] || {};
    const modifiedCountsByClass = group.modifiedCountsByMovement?.[movementFilter] || {};
    return {
      ...group,
      countsByClass: Object.fromEntries(classKeys.map((key) => [key, countsByClass[key] || group.columns.map(() => 0)])),
      modifiedCountsByClass: Object.fromEntries(classKeys.map((key) => [key, modifiedCountsByClass[key] || countsByClass[key] || group.columns.map(() => 0)])),
    };
  }), [classKeys, groups, movementFilter]);
  const locations = useMemo(() => filteredGroups.map((group) => {
    const report = savedAlgLocations.find((item) => locationIndexesMatch(item?.location_id, group.locationId));
    const totals = group.columns.reduce((sum, _column, index) => {
      for (const classKey of classKeys) {
        const original = Number(group.countsByClass[classKey]?.[index] || 0);
        const modified = Number(group.modifiedCountsByClass[classKey]?.[index] ?? original);
        sum.original += original;
        sum.modified += modified;
        if (original !== modified) sum.cellsChanged += 1;
      }
      return sum;
    }, { original: 0, modified: 0, cellsChanged: 0 });
    return { ...group, report, totals, editsMade: (report?.class_intervals || []).filter(classIntervalHasEdits).length };
  }), [classKeys, filteredGroups, savedAlgLocations]);
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("all");
  const [changeOnly, setChangeOnly] = useState(false);
  const visibleLocations = locations.filter((item) => {
    const matchesSearch = !search || `${item.label} ${item.locationId}`.toLowerCase().includes(search.toLowerCase());
    const modified = item.totals.cellsChanged > 0;
    return matchesSearch && (locationFilter === "all" || modified);
  });
  const activeLocation = visibleLocations.find((item) => locationIndexesMatch(item.locationId, selectedId)) || visibleLocations[0] || locations[0];
  const summary = locations.reduce((sum, item) => ({
    original: sum.original + item.totals.original,
    modified: sum.modified + item.totals.modified,
    cellsChanged: sum.cellsChanged + item.totals.cellsChanged,
    edited: sum.edited + Number(item.totals.cellsChanged > 0),
    editsMade: sum.editsMade + item.editsMade,
  }), { original: 0, modified: 0, cellsChanged: 0, edited: 0, editsMade: 0 });
  const net = summary.modified - summary.original;
  const pct = summary.original ? (net / summary.original) * 100 : 0;
  const themedText = d ? "text-slate-100" : "text-slate-900";
  const mutedText = d ? "text-slate-400" : "text-slate-500";
  const panel = d ? "border-slate-700 bg-[#0a1220]" : "border-slate-200 bg-white";
  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${themedText}`}>
      <div className={`grid shrink-0 grid-cols-2 gap-3 border-b px-5 py-3 sm:grid-cols-5 ${d ? "border-slate-700 bg-[#0a1220]" : "border-slate-200 bg-white"}`}>
        <div><div className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>Modification report</div><div className="text-sm font-semibold">Project {projectId || "—"}</div></div>
        <div><div className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>Locations</div><div className="text-lg font-bold">{locations.length}</div></div>
        <div><div className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>Edited</div><div className="text-lg font-bold">{summary.edited}</div></div>
        <div><div className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>Edits made · Cells changed</div><div className="text-lg font-bold">{summary.editsMade} · {summary.cellsChanged}</div></div>
        <div><div className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>Net difference</div><div className="text-lg font-bold">{net.toLocaleString()} <span className="text-xs font-medium">{pct.toFixed(1)}%</span></div></div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className={`flex min-h-0 flex-col border-b lg:border-b-0 lg:border-r ${d ? "border-slate-700 bg-[#0a1220]" : "border-slate-200 bg-white"}`}>
          <div className="space-y-2 p-3">
            <div className="text-xs font-semibold">Locations ({locations.length})</div>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search locations" aria-label="Search locations" className={`w-full rounded-lg border px-2.5 py-2 text-xs outline-none ${d ? "border-slate-700 bg-[#070d1a] placeholder:text-slate-500" : "border-slate-200 bg-white placeholder:text-slate-400"}`} />
            <div className="flex gap-1.5"><button type="button" onClick={() => setLocationFilter("all")} className={`rounded-full px-3 py-1 text-xs font-semibold ${locationFilter === "all" ? "bg-indigo-600 text-white" : panel}`}>All</button><button type="button" onClick={() => setLocationFilter("modified")} className={`rounded-full px-3 py-1 text-xs font-semibold ${locationFilter === "modified" ? "bg-indigo-600 text-white" : panel}`}>Modified {locations.filter((item) => item.totals.cellsChanged > 0).length}</button></div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {visibleLocations.map((item) => {
              const delta = item.totals.modified - item.totals.original;
              const selected = locationIndexesMatch(item.locationId, activeLocation?.locationId);
              return <button key={item.locationId} type="button" onClick={() => setSelectedId(item.locationId)} className={`flex w-full items-center justify-between gap-2 border-t px-3 py-3 text-left ${d ? "border-slate-800" : "border-slate-100"} ${selected ? (d ? "bg-indigo-500/15" : "bg-indigo-50") : ""}`}><span className="min-w-0"><span className="block truncate text-xs font-semibold">Location {item.locationId}</span><span className={`block truncate text-[10px] ${mutedText}`}>{item.columns.length} time rows</span></span><span className="shrink-0 text-right"><span className={`block text-xs font-bold tabular-nums ${delta ? (d ? "text-rose-300" : "text-rose-700") : mutedText}`}>{delta > 0 ? `+${delta}` : delta}</span><span className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${item.totals.cellsChanged ? (d ? "bg-indigo-500/15 text-indigo-200" : "bg-indigo-100 text-indigo-700") : (d ? "bg-slate-800 text-slate-400" : "bg-slate-100 text-slate-500")}`}>{item.totals.cellsChanged ? "Modified" : "Not edited"}</span></span></button>;
            })}
            {!visibleLocations.length ? <p className={`p-4 text-xs ${mutedText}`}>No matching locations.</p> : null}
          </div>
        </aside>
        <main className={`flex min-h-0 flex-col gap-3 p-3 sm:p-4 ${d ? "bg-[#080f1c]" : "bg-slate-50"}`}>
          {activeLocation ? <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="text-lg font-bold">Location {activeLocation.locationId}</h3></div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs font-semibold">Movement<select value={movementFilter} onChange={(event) => setMovementFilter(event.target.value)} className={`rounded-lg border px-2 py-2 text-xs outline-none ${d ? "border-slate-700 bg-[#0a1220] text-slate-100" : "border-slate-200 bg-white text-slate-900"}`}><option value="all">All</option>{movementOptions.map((movement) => <option key={movement} value={movement}>{movement}</option>)}</select></label>
                <button type="button" onClick={() => activeLocation && exportModifiedReportWorkbook({ group: activeLocation, classKeys, projectId, movement: movementFilter })} disabled={!activeLocation} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${panel} disabled:cursor-not-allowed disabled:opacity-50`} title="Export this location's Modified Report as an Excel workbook">Export</button>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={changeOnly} onChange={(event) => setChangeOnly(event.target.checked)} className="h-4 w-4 accent-indigo-600" />Change only</label>
              </div>
            </div>
            <ModifiedReportTable group={activeLocation} classKeys={classKeys} changeOnly={changeOnly} d={d} />
            <div className={`flex flex-wrap gap-x-5 gap-y-1 text-[10px] ${mutedText}`}><span><b>Original</b> · source count</span><span><b>Modified</b> · saved count</span><span><b>Diff</b> · modified − original</span></div>
          </> : <div className={`grid flex-1 place-items-center text-sm ${mutedText}`}>No locations available.</div>}
        </main>
      </div>
    </div>
  );
}

function PlainClassPatternTables({ groups, classKeys, savedAlgLocations, intervalMinutes, projectId, d }) {
  const modifiedGroups = groups.map((group) => {
    const report = savedAlgLocations.find((item) => locationIndexesMatch(item?.location_id, group.locationId));
    const deltasByTime = new Map();
    const deltasByMovementAndTime = new Map();
    for (const interval of Array.isArray(report?.class_intervals) ? report.class_intervals : []) {
      if (!classIntervalHasEdits(interval)) continue;
      const bucket = bucketTsToInterval(interval?.interval_start, intervalMinutes);
      if (!bucket) continue;
      const movement = String(interval?.movement || "").trim().toUpperCase();
      if (!deltasByTime.has(bucket)) deltasByTime.set(bucket, {});
      const timeDeltas = deltasByTime.get(bucket);
      let movementDeltas = null;
      if (movement) {
        if (!deltasByMovementAndTime.has(movement)) deltasByMovementAndTime.set(movement, new Map());
        const byBucket = deltasByMovementAndTime.get(movement);
        if (!byBucket.has(bucket)) byBucket.set(bucket, {});
        movementDeltas = byBucket.get(bucket);
      }
      const baseline = interval?.original_class_counts || interval?.algorithm_class_counts || {};
      const finalCounts = interval?.class_counts || {};
      for (const classKey of classKeys) {
        const difference = (Number(finalCounts[classKey]) || 0) - (Number(baseline[classKey]) || 0);
        if (!difference) continue;
        timeDeltas[classKey] = (timeDeltas[classKey] || 0) + difference;
        if (movementDeltas) movementDeltas[classKey] = (movementDeltas[classKey] || 0) + difference;
      }
    }
    const movementNames = [...new Set([...(group.movementNames || []), ...deltasByMovementAndTime.keys()])].sort();
    const modifiedCountsByMovement = Object.fromEntries(movementNames.map((movement) => {
      const byBucket = deltasByMovementAndTime.get(movement);
      const rawCounts = group.movementCountsByClass?.[movement] || {};
      return [movement, Object.fromEntries(classKeys.map((classKey) => [
        classKey,
        group.columns.map((column, index) => byBucket?.has(column.ts)
          ? Math.max(0, Number(rawCounts[classKey]?.[index] || 0) + (Number(byBucket.get(column.ts)[classKey]) || 0))
          : (rawCounts[classKey]?.[index] || 0)),
      ]))];
    }));
    const modifiedCountsByClass = Object.fromEntries(classKeys.map((classKey) => [
      classKey,
      group.columns.map((column, index) => Math.max(
        0,
        Number(group.countsByClass[classKey]?.[index] || 0) + (Number(deltasByTime.get(column.ts)?.[classKey]) || 0),
      )),
    ]));
    return {
      ...group,
      countsByClass: modifiedCountsByClass,
      movementNames,
      modifiedCountsByMovement,
    };
  });

  return (
    <ModifiedReportWorkspace
      groups={groups.map((group, index) => ({
        ...modifiedGroups[index],
        countsByClass: group.countsByClass,
        modifiedCountsByClass: modifiedGroups[index].countsByClass,
      }))}
      classKeys={classKeys}
      savedAlgLocations={savedAlgLocations}
      projectId={projectId}
      d={d}
    />
  );
}

function plainClassCountsForFiles(files, classKeys, intervalMinutes) {
  const byBucket = new Map();
  const byMovement = new Map();
  for (const file of Array.isArray(files) ? files : []) {
    for (const row of Array.isArray(file?.rows) ? file.rows : []) {
      if (!row.interval_start) continue;
      const bucket = bucketTsToInterval(row.interval_start, intervalMinutes);
      if (!bucket) continue;
      if (!byBucket.has(bucket)) byBucket.set(bucket, {});
      const values = byBucket.get(bucket);
      const movement = String(row?.movement || "").trim().toUpperCase();
      if (movement) {
        if (!byMovement.has(movement)) byMovement.set(movement, new Map());
        const movementBuckets = byMovement.get(movement);
        if (!movementBuckets.has(bucket)) movementBuckets.set(bucket, {});
        const movementValues = movementBuckets.get(bucket);
        for (const [key, count] of trjRowClassCounts(row, false)) {
          movementValues[key] = (movementValues[key] ?? 0) + count;
        }
      }
      for (const [key, count] of trjRowClassCounts(row, false)) {
        values[key] = (values[key] ?? 0) + count;
      }
    }
  }
  const timestamps = [...byBucket.keys()].sort();
  const firstDay = String(timestamps[0] || "").slice(0, 10);
  const lastDay = String(timestamps.at(-1) || "").slice(0, 10);
  const includeDate = firstDay !== lastDay || intervalMinutes >= 1440;
  return {
    columns: timestamps.map((ts) => ({
      ts,
      label: fmtBucketLabel(ts, intervalMinutes, includeDate),
    })),
    countsByClass: Object.fromEntries(classKeys.map((classKey) => [
      classKey,
      timestamps.map((ts) => byBucket.get(ts)?.[classKey] ?? 0),
    ])),
    movementNames: [...byMovement.keys()].sort(),
    movementCountsByClass: Object.fromEntries([...byMovement.entries()].map(([movement, buckets]) => [
      movement,
      Object.fromEntries(classKeys.map((classKey) => [
        classKey,
        timestamps.map((ts) => buckets.get(ts)?.[classKey] ?? 0),
      ])),
    ])),
  };
}

function trjRowClassCounts(row, includeBikes) {
  if (Object.prototype.hasOwnProperty.call(row || {}, "__algClassCounts")) {
    const counts = Object.entries(row.__algClassCounts || {}).map(([type, value]) => [
      trjClassKey(type, includeBikes),
      Number(value) || 0,
    ]).filter(([key]) => key);
    if (includeBikes && trjRowIsBike(row)) counts.push([BIKE_CLASS_KEY, Number(row.count_value) || 0]);
    return counts;
  }

  const counts = new Map();
  for (const type of new Set(row?.types || [])) {
    const key = trjClassKey(type, includeBikes);
    if (key) counts.set(key, (counts.get(key) || 0) + (Number(row?.count_value) || 0));
  }
  return [...counts.entries()];
}

function trjRowHasClass(row, classType) {
  const expected = trjClassKey(classType, true) || String(classType || "").trim().toUpperCase();
  if (Object.prototype.hasOwnProperty.call(row || {}, "__algClassCounts")) {
    if (expected === BIKE_CLASS_KEY) return trjRowIsBike(row);
    return (Number(row.__algClassCounts?.[expected]) || 0) > 0;
  }
  return (row?.types || []).some((type) => (
    (trjClassKey(type, true) || String(type || "").trim().toUpperCase()) === expected
  ));
}

// Overview Volume Over Time colors for per-direction filter pills/lines.
// Keep these away from mustard/yellow/orange so direction lines never blend into
// the sudden-change overlays.
const OVERVIEW_VOLUME_DIRECTION_COLORS = ["#8b5cf6", "#14b8a6", "#22c55e", "#06b6d4", "#6366f1", "#10b981"];
const overviewVolumeDirectionColor = (dir) => {
  const num = Number(dir);
  return OVERVIEW_VOLUME_DIRECTION_COLORS[(Number.isFinite(num) ? num - 1 : 0) % OVERVIEW_VOLUME_DIRECTION_COLORS.length] || "#64748b";
};
const VOLUME_ANOMALY_COLOR = "#FFA600";
// Total left-to-right reveal time (ms) for the Volume Over Time line. Sudden
// rise/drop overlays are 2-point paths, so Recharts would finish them instantly
// and they would flash on before the main series. Hold them until the line
// finishes, then fade them in — including after interval-filter changes.
const VOLUME_ANIM_MS = 1500;
const VOLUME_OVERLAY_DELAY_MS = 250;
const VOLUME_OVERLAY_FADE_MS = 400;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TRJ_EXPORT_LABELS = { volume: "Volume", class: "Class", speed: "Speed" };
const TRJ_EXPORT_KINDS = ["volume", "class", "speed"];
const TRJ_EXPORT_PREP_CAP = 85;
const TRJ_EXPORT_PREP_RAMP_MS = 6500;

function clampExportPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

function trjExportOverallPercent(index, total, localPercent) {
  const safeTotal = Math.max(1, Number(total) || 1);
  return clampExportPercent(((index + clampExportPercent(localPercent) / 100) / safeTotal) * 100);
}

function formatExportBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let amount = bytes / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && amount >= 1024; i += 1) {
    amount /= 1024;
    unit = units[i];
  }
  return `${amount >= 10 ? amount.toFixed(1) : amount.toFixed(2)} ${unit}`;
}

function saveTrjClassMovementWorkbook({
  projectCode,
  locationId,
  movement,
  dataView,
  rows,
  intervals,
  includeBikes,
}) {
  const workbook = XLSX.utils.book_new();
  const viewLabel = dataView === "modified-raw" ? "MODIFIED" : "RAW";
  const projectLocation = projectCode && locationId && locationId !== "all"
    ? `${projectCode}-${/^\d+$/.test(locationId) ? locationId.padStart(3, "0") : locationId}`
    : projectCode || "TRJ";
  const intervalsByMovement = new Map();
  const totalsByMovement = new Map();
  const movementNames = new Set();
  const classKeys = [...ALL_FHWA_CLASS_KEYS, ...(includeBikes ? [BIKE_CLASS_KEY] : [])];

  for (const row of rows || []) {
    const interval = bucketTsToInterval(row?.interval_start, intervals?.minutes || 15);
    const rowMovement = String(row?.movement || "").trim().toUpperCase();
    if (!interval || !rowMovement) continue;
    movementNames.add(rowMovement);

    if (!intervalsByMovement.has(rowMovement)) intervalsByMovement.set(rowMovement, new Map());
    const classCountsByInterval = intervalsByMovement.get(rowMovement);
    if (!classCountsByInterval.has(interval)) {
      classCountsByInterval.set(interval, Object.fromEntries(classKeys.map((key) => [key, 0])));
    }
    const classCounts = classCountsByInterval.get(interval);
    for (const [classKey, count] of trjRowClassCounts(row, includeBikes)) {
      if (Object.prototype.hasOwnProperty.call(classCounts, classKey)) {
        classCounts[classKey] += Number(count) || 0;
      }
    }

    if (!totalsByMovement.has(rowMovement)) totalsByMovement.set(rowMovement, new Map());
    const movementTotals = totalsByMovement.get(rowMovement);
    movementTotals.set(interval, (movementTotals.get(interval) || 0) + (Number(row.count_value) || 0));
  }

  const orderedMovements = [...movementNames].sort();
  const intervalLabels = new Map((intervals?.columns || []).map((column) => [column.ts, column.label]));
  const intervalKeys = [...new Set([
    ...intervalLabels.keys(),
    ...[...intervalsByMovement.values()].flatMap((byInterval) => [...byInterval.keys()]),
  ])].sort();
  const timeLabel = (interval) => intervalLabels.get(interval) || interval;
  for (const movementName of orderedMovements) {
    const aoa = [
      ["Project ID & Loc", projectLocation],
      ["TIME", ...classKeys.map(trjClassLabel), "Total"],
      ...trjClassMovementSheetRows({
        movementName,
        intervalsByMovement,
        classKeys,
        timeLabel,
      }),
    ];
    const worksheet = XLSX.utils.aoa_to_sheet(aoa);
    worksheet["!cols"] = [{ wch: 24 }, ...Array.from({ length: classKeys.length + 1 }, () => ({ wch: 11 }))];
    const safeSheetName = movementName.slice(0, 31);
    XLSX.utils.book_append_sheet(workbook, worksheet, safeSheetName);
  }

  const totalColumns = [...orderedMovements, "Total"];
  const totalsAoa = [
    ["Project ID & Loc", projectLocation],
    ["TIME", ...totalColumns],
    ...intervalKeys.map((interval) => {
      const values = orderedMovements.map((movementName) => (
        Number(totalsByMovement.get(movementName)?.get(interval)) || 0
      ));
      return [timeLabel(interval), ...values, values.reduce((sum, value) => sum + value, 0)];
    }),
  ];
  const columnTotals = orderedMovements.map((movementName) => intervalKeys.reduce(
    (sum, interval) => sum + (Number(totalsByMovement.get(movementName)?.get(interval)) || 0),
    0,
  ));
  totalsAoa.push(["Total", ...columnTotals, columnTotals.reduce((sum, value) => sum + value, 0)]);
  const totalsSheet = XLSX.utils.aoa_to_sheet(totalsAoa);
  totalsSheet["!cols"] = [{ wch: 24 }, ...Array.from({ length: totalColumns.length }, () => ({ wch: 11 }))];
  XLSX.utils.book_append_sheet(workbook, totalsSheet, "Totals");
  const filenameParts = [projectCode, locationId && locationId !== "all" ? locationId : "All"]
    .filter(Boolean)
    .map((part) => String(part).replace(/[<>:\"/\\|?*\u0000-\u001f]/g, "-").trim());
  XLSX.writeFile(workbook, `${filenameParts.join("-") || "TRJ"} ${viewLabel} Class.xlsx`);
}

function trjExportProgressDetail(progress, exportNumber, exportTotal) {
  const prefix = exportTotal > 1 ? `Export ${exportNumber} of ${exportTotal}` : "";
  let detail = "Building workbook";
  if (progress?.phase === "download") {
    if (progress.lengthComputable && progress.total) {
      detail = `${formatExportBytes(progress.loaded)} / ${formatExportBytes(progress.total)}`;
    } else if (progress.loaded) {
      detail = `${formatExportBytes(progress.loaded)} downloaded`;
    } else {
      detail = "Downloading file";
    }
  } else if (progress?.phase === "saving") {
    detail = "Saving file";
  }
  return prefix ? `${prefix} - ${detail}` : detail;
}
function trjCountPhrase(count, singular, plural) {
  const n = Number(count) || 0;
  return `${n.toLocaleString()} ${n === 1 ? singular : plural}`;
}

// `detail` mirrors the per-issue formatters in TrjDbValidation.jsx so the Issue
// Breakdown drop-downs read the same as the File Results validation list.
const TRJ_DATA_QUALITY_SECTIONS = [
  { scope: "run", key: "missing_intervals", label: "Missing Files", detail: (item) => item.detail },
  {
    scope: "run",
    key: "db_missing_intervals",
    label: "Missing Data",
    detail: (item) => `${item.detail}${item.file_name ? ` Source file: ${item.file_name}.` : ""}`,
  },
  { scope: "file", key: "empty_intervals", label: "No Trajectory Data", detail: (item) => item.detail },
  { scope: "file", key: "null_intervals", label: "Missing Time", detail: (item) => `${item.interval} - ${trjCountPhrase(item.count, "record", "records")}` },
  { scope: "file", key: "null_movements", label: "Missing Movement", detail: (item) => `${item.interval} - ${trjCountPhrase(item.count, "record", "records")}` },
  { scope: "file", key: "null_count_values", label: "Missing Count", detail: (item) => `${item.interval} - ${trjCountPhrase(item.count, "record", "records")}` },
  { scope: "file", key: "unexpected_count_values", label: "Invalid Count", detail: (item) => `${item.interval} - ${trjCountPhrase(item.count, "record", "records")}` },
  { scope: "file", key: "invalid_type_codes", label: "Invalid Type Code", detail: (item) => item.detail || `${item.interval} - ${trjCountPhrase(item.count, "record", "records")}` },
  { scope: "file", key: "missing_entry_exit", label: "Missing Entry or Exit", detail: (item) => `${item.interval} - ${trjCountPhrase(item.count, "value", "values")}` },
  {
    scope: "file",
    key: "row_count_mismatches",
    label: "Count Mismatch",
    detail: (item) => `${item.interval} - expected ${item.expected}, saved ${item.actual}`,
  },
];

// Bucket a coverage slot's issues into a single category so each problem cell
// is colored by the most meaningful issue it carries. Precedence (highest
// first) — anomalies (volume drops/spikes & flatlines) and missing-data both
// override the generic "other error" red; missing-file is handled separately as
// a coverage status (gray) before this is ever called.
function coverageIssueCategory(slot) {
  if (!slot || !slot.issues || !slot.issues.length) return null;
  const labels = slot.issues.map((i) => i.label);
  if (labels.some((l) => l === "Volume Drops/Spikes" || l === "Flatlines")) return "anomaly";
  if (labels.includes("Missing Data")) return "missingData";
  return "error";
}

function fmtHour(h) {
  if (h === 0) return "12am";
  if (h === 12) return "12pm";
  return h < 12 ? `${h}am` : `${h - 12}pm`;
}

function fmtHeatVal(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return "";
  if (n >= 10000) return `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k`;
  return n.toLocaleString();
}

// Speed-distribution bins for the "Speed Distribution by Time" heatmap (ALG
// report style): a wide 5–15 low bin, 5-wide bins up to 95, then a 95+ catch-all.
// Each column header stacks the lower bound over the upper bound (e.g. 60 / 65).
const SPEED_DIST_BINS = (() => {
  const edges = [{ lo: 5, hi: 15 }];
  for (let s = 15; s < 95; s += 5) edges.push({ lo: s, hi: s + 5 });
  edges.push({ lo: 95, hi: Infinity });
  return edges.map(({ lo, hi }) => ({
    key: hi === Infinity ? `${lo}+` : `${lo}-${hi}`,
    label: hi === Infinity ? `${lo}+` : `${lo}-${hi}`,
    top: String(lo),
    bottom: hi === Infinity ? "+" : String(hi),
  }));
})();

function speedDistBinIndex(speed) {
  if (!Number.isFinite(speed)) return -1;
  if (speed >= 95) return SPEED_DIST_BINS.length - 1;
  if (speed < 15) return 0;
  return Math.floor((speed - 15) / 5) + 1;
}

// Pure green→yellow→orange→red interpolation for a 0..1 heat value. Module-level
// (no component state) so it's a stable reference that memoized heatmap cell
// builders can depend on without re-running every render.
const HEAT_STOPS = [
  [34, 197, 94],
  [234, 179, 8],
  [249, 115, 22],
  [239, 68, 68],
];
function heatColorAt(t) {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (HEAT_STOPS.length - 1);
  const idx = Math.min(HEAT_STOPS.length - 2, Math.floor(scaled));
  const local = scaled - idx;
  const from = HEAT_STOPS[idx];
  const to = HEAT_STOPS[idx + 1];
  const rgb = from.map((channel, i) => Math.round(channel + (to[i] - channel) * local));
  return `rgb(${rgb.join(",")})`;
}

// Speed Overview heat scale (ALG report style): 0 stays green, but ANY non-zero
// value jumps straight to yellow and then ramps yellow → orange → red with
// magnitude. The plain heatColorAt() interpolation starts at green, so a single
// vehicle against a large peak (e.g. 1 / 230) would render as green; here the
// first third of the gradient (green → yellow) is reserved for zero so the
// smallest real count is already yellow.
function speedHeatColor(value, max) {
  if (!(value > 0)) return heatColorAt(0);
  const yellow = 1 / (HEAT_STOPS.length - 1); // first non-green stop
  if (!(max > 0)) return heatColorAt(yellow);
  return heatColorAt(yellow + (value / max) * (1 - yellow));
}

// Compact percentage label for the class-composition cells. Keeps the value
// readable inside a 24px box: rounds to whole %, but never collapses a real
// (non-zero) share to "0" — tiny shares render as "<1".
function fmtPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 99.95) return "100";
  return n.toFixed(1);
}

// Like fmtPct but for heatmap cell labels: whole numbers read "100" (no ".0"),
// while fractional values keep one decimal ("95.3"). Zero/empty reads "0".
function fmtPctTrim(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "0";
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

// Factory for a Recharts <LabelList content> renderer that prints each bar's
// count and share of the chart total centered just above the bar. Returns null
// for zero/empty bars so the chart stays clean.
function makePctLabel(total, fill, minPct = 0.05) {
  return function PctLabel({ x, y, width, value }) {
    const n = Number(value);
    if (!total || !Number.isFinite(n) || n <= 0) return null;
    const pct = (n / total) * 100;
    if (pct < minPct) return null;
    const mode = chartBarLabelMode(width);
    if (mode === "hidden") return null;
    const pctLabel = pct < 0.1 ? "<0.1%" : `${pct.toFixed(1)}%`;
    const cx = Number(x) + Number(width) / 2;
    if (mode === "pct") {
      return (
        <text
          x={cx}
          y={Number(y) - 6}
          fill={fill}
          fontSize={9}
          fontWeight={700}
          textAnchor="middle"
        >
          {pctLabel}
        </text>
      );
    }
    return (
      <text
        x={cx}
        y={Number(y) - 16}
        fill={fill}
        fontSize={9}
        fontWeight={700}
        textAnchor="middle"
      >
        <tspan x={cx}>{n.toLocaleString()}</tspan>
        <tspan x={cx} dy={10}>{pctLabel}</tspan>
      </text>
    );
  };
}

// Reusable interactive heatmap. Shared by the volume Hour×Day grid, the class
// count grid, the speed grid and the class-percentage grid. Each call site maps
// its native data into a normalized model (rows → cells with a precomputed
// color / display / readout) and the component handles the interactive layer:
// hover readout, row+column cross-highlight, focus dimming and cell zoom. Hover
// state is local so moving the cursor never re-renders the whole analytics view.
//
// Props:
//   columns: [{ key, label }]
//   rows:    [{ key, label, cells: [{ value, display, missing, color, primary, secondary }] }]
//   renderHeaderLabel(col, idx): node for the rotated/horizontal column header
//   rowLabelWidthClass / cellWidthClass / headerWrapClass / legendPadClass: layout
//   legendLow / legendHigh: gradient endpoint captions
/**
 * Shared state for a pair of heatmaps that have identical rows/columns (e.g.
 * "Speed Traffic Pattern" + its percentage twin). Returns a `sync` object that
 * each `InteractiveHeatmap` consumes so that:
 *   - hovering/highlighting a cell on one mirrors the same {r,c} on the other, and
 *   - scrolling one (horizontally or vertically) scrolls the other to match.
 */
function useSyncedHeatmapGroup() {
  const [hover, setHover] = useState(null); // { r, c }
  const nodesRef = useRef(new Set());
  const syncingRef = useRef(false);

  const register = useCallback((node) => {
    if (!node) return undefined;
    nodesRef.current.add(node);
    return () => nodesRef.current.delete(node);
  }, []);

  const handleScroll = useCallback((node) => {
    if (syncingRef.current || !node) return;
    syncingRef.current = true;
    const { scrollLeft, scrollTop } = node;
    nodesRef.current.forEach((other) => {
      if (other === node) return;
      if (other.scrollLeft !== scrollLeft) other.scrollLeft = scrollLeft;
      if (other.scrollTop !== scrollTop) other.scrollTop = scrollTop;
    });
    window.requestAnimationFrame(() => {
      syncingRef.current = false;
    });
  }, []);

  return useMemo(
    () => ({ hover, setHover, register, handleScroll }),
    [hover, register, handleScroll],
  );
}

// Cell geometry shared by every heatmap (cellWidthClass sets the width, h-6 the
// height, and the flex `gap-[3px]` the spacing). Used to size the virtualization
// spacers without re-measuring on every scroll.
const HEAT_CELL_GAP = 3;
// Window only large grids — small ones (Volume Hour×Day, short TRJ spans) render
// in full so their layout/animation is byte-for-byte unchanged.
const HEAT_VIRTUALIZE_THRESHOLD = 80;
// Extra rows/cols rendered just outside the viewport so a fast scroll never
// flashes blank cells before the next window is computed.
const HEAT_OVERSCAN = 8;
const heatClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const InteractiveHeatmap = memo(function InteractiveHeatmap({
  d, card, secTitle, heatGradient, missingCellBg, accentColor,
  title, titleAside, columns, rows, getCell, renderHeaderLabel,
  rowLabelWidthClass, cellWidthClass, headerWrapClass, legendPadClass,
  cellHeightClass = "h-6", cellTextClass = "text-[8px]", rowIntrinsicHeight = 24,
  legendLow, legendHigh, hasMissing, sync, scrollClass, stickyHeader,
  layout = "horizontal",
  // Stretch columns to fill the card width (Class FHWA grids); fixed widths otherwise.
  fillWidth = false,
  // Stretch the card to the parent height and let the grid scroller fill the rest.
  fillHeight = false,
  verticalMaxHeightClass = "max-h-[min(640px,70vh)]",
}) {
  // `rows`/`columns` carry only light metadata ({ key, label, missing? }); the
  // actual cell ({ value, display, color, primary, secondary, missing }) is built
  // on demand via getCell(rowIdx, colIdx). Combined with the windowing below this
  // means a 30-day run never allocates (or formats) tens of thousands of cells —
  // only the ~few hundred currently on screen.
  // When `sync` is provided the hover state lives in the shared group so a
  // twin heatmap highlights the same cell; otherwise it stays local.
  const [internalHover, setInternalHover] = useState(null); // { r, c }
  const hover = sync ? sync.hover : internalHover;
  const setHover = sync ? sync.setHover : setInternalHover;

  const isVertical = layout === "vertical";
  const gridColumns = isVertical ? rows : columns;
  const gridRows = isVertical ? columns : rows;
  const gridGetCell = isVertical ? (r, c) => getCell(c, r) : getCell;

  const scrollerRef = useRef(null);
  const innerRef = useRef(null);
  const register = sync?.register;
  useEffect(() => {
    if (!register) return undefined;
    return register(scrollerRef.current);
  }, [register]);

  const nCols = gridColumns.length;
  const nRows = gridRows.length;
  // Vertical layout uses flex-fit columns (FHWA C1–C13). Windowing columns there
  // mis-measures strides and can clip classes — only virtualize rows in vertical mode.
  const virtualize = isVertical
    ? nRows > HEAT_VIRTUALIZE_THRESHOLD
    : (nCols > HEAT_VIRTUALIZE_THRESHOLD || nRows > HEAT_VIRTUALIZE_THRESHOLD);
  const virtualizeCols = virtualize && !isVertical;

  // Cell stride / first-cell offset (px), measured from the rendered grid so the
  // windowing math matches the real layout regardless of rem size or zoom. The
  // defaults are only used for the first paint, then corrected by `measure`.
  const geomRef = useRef({ colStride: 27, rowStride: 27, dataLeft: 60, dataTop: 40 });
  const [viewport, setViewport] = useState({ left: 0, top: 0, w: 0, h: 0 });
  const [, bumpGeom] = useState(0);
  const rafRef = useRef(0);

  const readViewport = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setViewport((v) => {
      const next = { left: el.scrollLeft, top: el.scrollTop, w: el.clientWidth, h: el.clientHeight };
      return v.left === next.left && v.top === next.top && v.w === next.w && v.h === next.h ? v : next;
    });
  }, []);

  // Derive stride/offset from two rendered cells (different column → colStride,
  // different row → rowStride). data-r/data-c carry the original indices, so the
  // offsets are computed relative to the inner grid's own box (scroll-invariant).
  const measure = useCallback(() => {
    const grid = innerRef.current;
    if (!grid) return;
    const cells = grid.querySelectorAll("[data-r]");
    if (cells.length < 2) return;
    const base = grid.getBoundingClientRect();
    const first = cells[0];
    const fRect = first.getBoundingClientRect();
    const fc = Number(first.dataset.c);
    const fr = Number(first.dataset.r);
    const g = geomRef.current;
    let gotCol = false;
    let gotRow = false;
    for (let i = 1; i < cells.length && !(gotCol && gotRow); i++) {
      const el = cells[i];
      const c = Number(el.dataset.c);
      const r = Number(el.dataset.r);
      const rect = el.getBoundingClientRect();
      if (!gotCol && c !== fc) {
        g.colStride = (rect.left - fRect.left) / (c - fc);
        g.dataLeft = fRect.left - base.left - fc * g.colStride;
        gotCol = true;
      }
      if (!gotRow && r !== fr) {
        g.rowStride = (rect.top - fRect.top) / (r - fr);
        g.dataTop = fRect.top - base.top - fr * g.rowStride;
        gotRow = true;
      }
    }
    bumpGeom((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!virtualize) return undefined;
    readViewport();
    measure();
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => {
      readViewport();
      measure();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [virtualize, measure, readViewport, nCols, nRows]);

  const handleScroll = useCallback(() => {
    if (sync) sync.handleScroll(scrollerRef.current);
    if (!virtualize) return;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      readViewport();
    });
  }, [sync, virtualize, readViewport]);

  // ── Visible window ─────────────────────────────────────────────────
  const g = geomRef.current;
  let firstCol = 0;
  let lastCol = nCols;
  let firstRow = 0;
  let lastRow = nRows;
  if (virtualize) {
    const ready = viewport.w > 0 && viewport.h > 0;
    if (!ready) {
      // Pre-measurement first paint: render enough to fill any viewport and to
      // give `measure` two distinct rows/cols to read.
      if (virtualizeCols) lastCol = Math.min(nCols, 80);
      lastRow = Math.min(nRows, 80);
    } else {
      if (virtualizeCols) {
        firstCol = heatClamp(Math.floor((viewport.left - g.dataLeft) / g.colStride) - HEAT_OVERSCAN, 0, nCols);
        lastCol = heatClamp(Math.ceil((viewport.left + viewport.w - g.dataLeft) / g.colStride) + HEAT_OVERSCAN, 0, nCols);
        if (lastCol <= firstCol) lastCol = Math.min(nCols, firstCol + 1);
      }
      firstRow = heatClamp(Math.floor((viewport.top - g.dataTop) / g.rowStride) - HEAT_OVERSCAN, 0, nRows);
      lastRow = heatClamp(Math.ceil((viewport.top + viewport.h - g.dataTop) / g.rowStride) + HEAT_OVERSCAN, 0, nRows);
      if (lastRow <= firstRow) lastRow = Math.min(nRows, firstRow + 1);
    }
  }
  const leadColPx = virtualizeCols && firstCol > 0 ? firstCol * g.colStride - HEAT_CELL_GAP : 0;
  const tailColPx = virtualizeCols && lastCol < nCols ? (nCols - lastCol) * g.colStride - HEAT_CELL_GAP : 0;
  const leadRowPx = virtualize && firstRow > 0 ? firstRow * g.rowStride - HEAT_CELL_GAP : 0;
  const tailRowPx = virtualize && lastRow < nRows ? (nRows - lastRow) * g.rowStride - HEAT_CELL_GAP : 0;
  const visCols = virtualizeCols ? gridColumns.slice(firstCol, lastCol) : gridColumns;
  const visRows = virtualize ? gridRows.slice(firstRow, lastRow) : gridRows;

  // One delegated listener for the whole grid instead of two handlers per cell
  // (thousands of closures). Cells carry data-r/data-c; we read them on bubble.
  const handleGridOver = useCallback((e) => {
    const el = e.target.closest("[data-r]");
    if (!el) return;
    const r = Number(el.dataset.r);
    const c = Number(el.dataset.c);
    setHover((h) => (h && h.r === r && h.c === c ? h : { r, c }));
  }, [setHover]);
  const handleGridLeave = useCallback(() => setHover(null), [setHover]);

  const muted = d ? "text-slate-400" : "text-slate-900";

  const hRow = hover ? gridRows[hover.r] : null;
  const hCol = hover ? gridColumns[hover.c] : null;
  const hCell = hover && hRow && hCol ? gridGetCell(hover.r, hover.c) : null;

  const scrollerOverflow = fillHeight
    ? "w-full min-w-0 min-h-0 flex-1 overflow-x-auto overflow-y-auto"
    : isVertical
      ? `w-full min-w-0 overflow-x-auto overflow-y-auto ${verticalMaxHeightClass}`
      : `w-full min-w-0 overflow-x-auto ${scrollClass || ""}`;

  const stretchCols = Boolean(fillWidth);
  const stretchMin = { minWidth: HEAT_STRETCH_COL_MIN_PX };
  const cellBoxClass = stretchCols
    ? `min-w-0 flex-1 overflow-hidden ${cellHeightClass} rounded-[3px] flex items-center justify-center cursor-pointer`
    : `${cellWidthClass} ${cellHeightClass} rounded-[3px] flex items-center justify-center cursor-pointer shrink-0 overflow-hidden`;
  const headerBoxClass = stretchCols
    ? `min-w-0 flex-1 overflow-hidden ${headerWrapClass.replace(/\bw-\d+\b/g, "").replace(/\bmin-w-\S+/g, "").trim()}`
    : headerWrapClass;
  // Vertical mode puts time/date on the row axis. Size to the label so the
  // grid sits flush like Speed (no leftover left gutter).
  const verticalRowLabelWidth = "w-[5.5rem]";
  const rowLabelClass = isVertical
    ? `${verticalRowLabelWidth} shrink-0 text-[10px] font-semibold text-right pr-1 leading-none whitespace-nowrap`
    : `${rowLabelWidthClass} text-[11px] font-semibold text-right pr-1 whitespace-nowrap`;

  return (
    <div className={`${card} p-3 sm:p-4 min-w-0 ${fillHeight ? "h-full min-h-0 flex flex-col" : ""}`}>
      <div className="flex items-center justify-between gap-3 mb-2 flex-wrap shrink-0">
        <p className={`${secTitle} mb-0`}>{title}</p>
        <div className="flex items-center gap-3 min-w-0">
          {titleAside || null}
          <div className="h-5 flex items-center min-w-0">
          {hCell && !hCell.missing && !hCell.noData ? (
            <div className="flex items-center gap-2 text-[11px] leading-none min-w-0">
              <span className="font-bold truncate" style={{ color: accentColor }}>{hRow.rowLabel || hRow.label}</span>
              <span className={muted}>·</span>
              <span className={`truncate ${d ? "text-slate-300" : "text-slate-700"}`}>{hCol.label}</span>
              <span
                className="font-extrabold px-1.5 py-0.5 rounded text-[#0f172a] shrink-0"
                style={{ backgroundColor: hCell.color }}
              >
                {hCell.primary}
              </span>
              {hCell.secondary && <span className={`truncate ${muted}`}>{hCell.secondary}</span>}
            </div>
          ) : hCell && hCell.missing ? (
            <span className="text-[11px] text-slate-400 font-medium truncate">{hCol.label} — missing file</span>
          ) : hCell && hCell.noData ? (
            <span className="text-[11px] text-slate-400 font-medium truncate">
              {hRow.rowLabel || hRow.label} · {hCol.label} · no data
            </span>
          ) : (
            <span className={`text-[10px] ${d ? "text-slate-400" : "text-slate-600"}`}>Hover a cell for details</span>
          )}
          </div>
        </div>
      </div>

      <div
        className={`themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"} ${scrollerOverflow}`}
        ref={scrollerRef}
        onScroll={handleScroll}
      >
        <div
          ref={innerRef}
          className={stretchCols ? "flex w-max min-w-full flex-col gap-[3px]" : "inline-flex flex-col gap-[3px] min-w-max"}
          onMouseOver={handleGridOver}
          onMouseLeave={handleGridLeave}
        >
          <div className={`flex gap-[3px] ${stretchCols ? "w-max min-w-full" : ""} ${isVertical ? "mb-1" : "mb-2"} ${stickyHeader && !isVertical ? `sticky top-0 z-20 pt-1 ${d ? "bg-slate-800" : "bg-white"}` : ""}`}>
            <div className={isVertical ? `${verticalRowLabelWidth} shrink-0` : rowLabelWidthClass} />
            {leadColPx > 0 && virtualizeCols && <div style={{ width: leadColPx }} aria-hidden />}
            {visCols.map((col, j) => {
              const cIdx = virtualizeCols ? firstCol + j : j;
              const on = hover?.c === cIdx;
              return (
                <div
                  key={col.key}
                  className={`${headerBoxClass} leading-none ${on ? "font-bold" : muted}`}
                  style={{
                    ...(on ? { color: accentColor } : null),
                    ...(stretchCols ? stretchMin : null),
                  }}
                  title={col.title || col.label}
                >
                  {renderHeaderLabel ? renderHeaderLabel(col, cIdx) : col.label}
                </div>
              );
            })}
            {tailColPx > 0 && virtualizeCols && <div style={{ width: tailColPx }} aria-hidden />}
          </div>

          {leadRowPx > 0 && <div style={{ height: leadRowPx }} aria-hidden />}

          {visRows.map((row, i) => {
            const rIdx = virtualize ? firstRow + i : i;
            const rowOn = hover?.r === rIdx;
            const cells = [];
            for (let cIdx = firstCol; cIdx < lastCol; cIdx++) {
              const cell = gridGetCell(rIdx, cIdx);
              const isCell = hover?.r === rIdx && hover?.c === cIdx;
              cells.push(
                <div
                  key={gridColumns[cIdx].key}
                  data-r={rIdx}
                  data-c={cIdx}
                  className={`${cellBoxClass}${virtualize || isVertical ? "" : " heat-cell-animate"}`}
                  style={{
                    background: cell.missing ? missingCellBg : cell.color,
                    animationDelay: virtualize || isVertical ? undefined : `${Math.min(cIdx * 14 + rIdx * 6, 560)}ms`,
                    transition: isCell ? "transform 150ms" : undefined,
                    transform: isCell ? (isVertical ? "scale(1.06)" : "scale(1.18)") : undefined,
                    outline: isCell ? `2px solid ${accentColor}` : undefined,
                    outlineOffset: isCell ? "1px" : undefined,
                    position: isCell ? "relative" : undefined,
                    zIndex: isCell ? 10 : undefined,
                    boxShadow: isCell ? "0 4px 12px rgba(0,0,0,0.35)" : undefined,
                    ...(stretchCols ? stretchMin : null),
                  }}
                >
                  <span
                    className={`${cellTextClass} font-bold leading-none pointer-events-none truncate max-w-full px-px`}
                    style={{ color: cell.value ? "#020617" : (d ? "#94a3b8" : "#111827") }}
                  >
                    {cell.missing ? "" : cell.display}
                  </span>
                </div>,
              );
            }
            return (
              <div
                key={row.key}
                className={`flex gap-[3px] items-center ${stretchCols ? "w-max min-w-full" : "w-full"}`}
                style={{ contentVisibility: "auto", containIntrinsicSize: `auto ${rowIntrinsicHeight}px` }}
              >
                <div
                  className={`${rowLabelClass} ${rowOn ? "font-bold" : muted}`}
                  style={rowOn ? { color: accentColor } : undefined}
                  title={row.title || row.rowLabel || row.label}
                >
                  {row.rowLabel || row.label}
                </div>
                {leadColPx > 0 && virtualizeCols && <div style={{ width: leadColPx }} aria-hidden />}
                {cells}
                {tailColPx > 0 && virtualizeCols && <div style={{ width: tailColPx }} aria-hidden />}
              </div>
            );
          })}

          {tailRowPx > 0 && <div style={{ height: tailRowPx }} aria-hidden />}
        </div>
      </div>

      <div className={`flex items-center gap-2 mt-2 shrink-0 ${isVertical ? "" : legendPadClass}`}>
        <span className={`text-[9px] ${muted}`}>{legendLow}</span>
        <div className="w-24 h-2 rounded-full" style={{ background: heatGradient }} />
        <span className={`text-[9px] ${muted}`}>{legendHigh}</span>
        {hasMissing && (
          <span className="inline-flex items-center gap-1 ml-3">
            <span className="w-3 h-3 rounded-[2px]" style={{ background: missingCellBg }} />
            <span className={`text-[9px] ${muted}`}>Missing file</span>
          </span>
        )}
      </div>
    </div>
  );
});

// Stable header renderer for the speed-distribution grids: stacks the bin's
// lower bound over its upper bound (e.g. 60 / 65), or "Total" for the last col.
function renderSpeedBinHeader(col) {
  return col.isTotal ? (
    <span className="font-semibold">Total</span>
  ) : (
    <>
      <span>{col.top}</span>
      <span className="font-medium opacity-85">{col.bottom}</span>
    </>
  );
}

// Isolated subtree for the speed-distribution pair. Owning the shared hover +
// scroll sync here (instead of in TrjAnalytics) means hovering a cell only
// re-renders these two grids, not the whole analytics page. The per-cell arrays
// are memoized so they aren't rebuilt on each hover.
const SpeedDistHeatmaps = memo(function SpeedDistHeatmaps({
  d, card, secTitle, heatGradient, missingCellBg, accentColor, speedDist, layout = "horizontal",
  interval, onIntervalChange, intervalOptions = CLASS_SHARE_INTERVAL_OPTIONS,
}) {
  const sync = useSyncedHeatmapGroup();
  const totalColor = d ? "#93c5fd" : "#dbeafe";
  // Zero cells match the Volume/Class Overview grids' light-green "real zero"
  // box (see `heatZero` in TrjAnalytics) rather than the speed scale's solid
  // green, so a 0 reads the same across every Overview heatmap.
  const heatZero = d ? "rgba(34,197,94,0.28)" : "#dcfce7";

  const columns = useMemo(
    () => [
      ...SPEED_DIST_BINS.map((b) => ({ key: b.key, label: b.label, top: b.top, bottom: b.bottom })),
      { key: "__total", label: "Total", isTotal: true },
    ],
    [],
  );

  // Light per-interval row metadata (one entry per 15-min slot — can be thousands
  // for a many-day run). The actual cells are built on demand by getCountCell /
  // getPctCell so the speed grids never allocate ~115k cell objects on mount.
  const TOTAL_COL = SPEED_DIST_BINS.length;
  const rowMeta = useMemo(
    () => speedDist.rows.map((row) => ({ key: row.key, label: row.label })),
    [speedDist],
  );

  const getCountCell = useCallback((r, c) => {
    const row = speedDist.rows[r];
    if (c === TOTAL_COL) {
      return {
        value: row.total,
        display: row.total === 0 ? "0" : fmtHeatVal(row.total),
        missing: row.missing,
        color: totalColor,
        primary: `${row.total.toLocaleString()} veh`,
        secondary: "interval total",
      };
    }
    const val = row.counts[c];
    return {
      value: val,
      display: val === 0 ? "0" : fmtHeatVal(val),
      missing: row.missing,
      color: val > 0 ? speedHeatColor(val, speedDist.max) : heatZero,
      primary: `${val.toLocaleString()} veh`,
      secondary: `${SPEED_DIST_BINS[c].label} mph`,
    };
  }, [speedDist, totalColor, heatZero, TOTAL_COL]);

  const getPctCell = useCallback((r, c) => {
    const row = speedDist.rows[r];
    if (c === TOTAL_COL) {
      return {
        value: row.total > 0 ? 100 : 0,
        display: row.total > 0 ? "100" : "0",
        missing: row.missing,
        color: totalColor,
        primary: `${row.total.toLocaleString()} veh`,
        secondary: "interval total",
      };
    }
    const pct = row.pcts[c];
    return {
      value: pct,
      display: fmtPctTrim(pct),
      missing: row.missing,
      color: pct > 0 ? speedHeatColor(pct, speedDist.maxPct) : heatZero,
      primary: pct >= 0.05 ? `${pct.toFixed(1)}%` : "0%",
      secondary: `${row.counts[c].toLocaleString()} of ${row.total.toLocaleString()} veh · ${SPEED_DIST_BINS[c].label} mph`,
    };
  }, [speedDist, totalColor, heatZero, TOTAL_COL]);

  const intervalAside = interval != null && onIntervalChange ? (
    <label className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${d ? "text-slate-400" : "text-slate-500"}`}>
      Interval
      <select
        value={interval}
        onChange={(e) => onIntervalChange(e.target.value)}
        className={`text-[11px] rounded-md border px-2 py-1 font-semibold outline-none ${
          d ? "bg-slate-800 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"
        }`}
      >
        {intervalOptions.map((opt) => (
          <option key={opt.id} value={opt.id}>{opt.label}</option>
        ))}
      </select>
    </label>
  ) : null;

  const shared = {
    d, card, secTitle, heatGradient, missingCellBg, accentColor,
    sync,
    layout,
    fillWidth: layout !== "vertical",
    scrollClass: layout === "vertical" ? "" : "max-h-[min(760px,72vh)] overflow-y-auto",
    stickyHeader: layout !== "vertical",
    rowLabelWidthClass: "w-20",
    cellWidthClass: "w-8",
    cellHeightClass: "h-7",
    cellTextClass: "text-[10px]",
    rowIntrinsicHeight: 28,
    legendPadClass: "pl-20",
    headerWrapClass: "w-8 h-11 flex flex-col items-center justify-end leading-tight text-[10px] font-semibold",
    renderHeaderLabel: renderSpeedBinHeader,
    columns,
    rows: rowMeta,
    hasMissing: speedDist.hasMissing,
  };

  return (
    <div className={layout === "vertical" ? "grid grid-cols-1 gap-3" : "grid grid-cols-1 gap-4 lg:grid-cols-2"}>
      <InteractiveHeatmap
        {...shared}
        title="Speed Distribution by Time"
        titleAside={intervalAside}
        getCell={getCountCell}
        legendLow="Low"
        legendHigh={`High (${speedDist.max.toLocaleString()})`}
      />
      <InteractiveHeatmap
        {...shared}
        title="Speed Distribution by Time Percentage"
        getCell={getPctCell}
        legendLow="0%"
        legendHigh="Peak share"
      />
    </div>
  );
});

function fmtClock(minutes) {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  const minute = normalized % 60;
  const suffix = hour < 12 ? "AM" : "PM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function fmtQuarterRange(slot) {
  const start = slot * 15;
  return `${fmtClock(start)} - ${fmtClock(start + 15)}`;
}

function fmtSlotRange(slot, slotMinutes) {
  if (slotMinutes >= 1440) return "All day";
  const start = slot * slotMinutes;
  const end = Math.min(start + slotMinutes, 1440);
  if (slotMinutes >= 60 && start % 60 === 0 && end - start === 60) {
    return fmtHour(Math.floor(start / 60) % 24);
  }
  return `${fmtClock(start)} - ${fmtClock(end)}`;
}

function fmtTimeSlotLabel(slot, slotMinutes) {
  const start = slot * slotMinutes;
  if (slotMinutes >= 60) return fmtHour(Math.floor(start / 60) % 24);
  return fmtClock(start);
}

function fmtIntervalLabel(ts, includeDate = false) {
  const match = String(ts || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return String(ts || "");
  const [, , month, day, hourRaw, minute] = match;
  const hour = Number(hourRaw);
  const suffix = hour < 12 ? "AM" : "PM";
  const hour12 = hour % 12 || 12;
  const time = `${hour12}:${minute} ${suffix}`;
  return includeDate ? `${Number(month)}/${Number(day)} ${time}` : time;
}

function fmtIntervalDate(ts, withYear = false) {
  const match = String(ts || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(ts || "");
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

function parseIntervalMs(ts) {
  const match = String(ts || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return NaN;
  const [, year, month, day, hour, minute, second = "0"] = match;
  return Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
}

function intervalIsoFromMs(ms) {
  return new Date(ms).toISOString().slice(0, 19);
}

/**
 * Parse a backend validation interval label ("MM/DD/YYYY HH:MM") into an ISO
 * key matching the chart's 15-minute bucket timestamps. Returns null on failure.
 */
function validationIntervalIso(label) {
  const match = String(label || "").match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  if (!match) return null;
  const [, month, day, year, hour, minute] = match;
  const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  return Number.isFinite(ms) ? intervalIsoFromMs(ms) : null;
}

/**
 * Fill missing interval slots between the first and last bucket.
 *
 * A slot whose timestamp is in `missingFileKeys` (no source TRJ file uploaded
 * for that window) is filled with `null` so the chart renders a true gap. Every
 * other empty slot — a file exists but that interval had no rows — is filled
 * with `0`, a genuine zero count.
 */
function bucketMissingFileKeys(missingFileKeys, minutes) {
  if (!missingFileKeys || missingFileKeys.size === 0) return missingFileKeys || new Set();
  const out = new Set();
  for (const key of missingFileKeys) {
    const bucket = bucketTsToInterval(key, minutes);
    if (bucket) out.add(bucket);
  }
  return out;
}

function fillMissingIntervals(sortedEntries, missingFileKeys, minutes = 15) {
  if (sortedEntries.length < 2) return sortedEntries;
  const step = Math.max(1, Number(minutes) || 15) * 60 * 1000;
  const missingBuckets = bucketMissingFileKeys(missingFileKeys, minutes);
  const normalizedEntries = sortedEntries
    .map(([ts, count]) => {
      const ms = parseIntervalMs(ts);
      return Number.isFinite(ms) ? [intervalIsoFromMs(ms), count] : [ts, count];
    })
    .sort(([a], [b]) => String(a).localeCompare(String(b)));
  const startMs = parseIntervalMs(normalizedEntries[0][0]);
  const endMs = parseIntervalMs(normalizedEntries.at(-1)[0]);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return sortedEntries;

  const byTs = new Map(normalizedEntries);
  const filled = [];
  for (let ms = startMs; ms <= endMs; ms += step) {
    const ts = intervalIsoFromMs(ms);
    const count = byTs.has(ts)
      ? byTs.get(ts)
      : (missingBuckets?.has(ts) ? null : 0);
    filled.push([ts, count]);
  }
  return filled;
}

/**
 * Insert `missingFile` marker rows (no value keys → null series) at missing-file
 * windows that fall between the first and last present point. Used by the
 * multi-series class/speed charts so their lines break across deleted-file
 * windows instead of connecting straight across them.
 */
function insertMissingFileMarkers(items, missingFileKeys, includeDate) {
  if (!missingFileKeys || missingFileKeys.size === 0 || items.length < 2) return items;
  const startMs = parseIntervalMs(items[0].ts);
  const endMs = parseIntervalMs(items.at(-1).ts);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return items;
  const present = new Set();
  for (const item of items) {
    const ms = parseIntervalMs(item.ts);
    if (Number.isFinite(ms)) present.add(intervalIsoFromMs(ms));
  }
  const markers = [];
  for (const key of missingFileKeys) {
    const ms = parseIntervalMs(key);
    if (!Number.isFinite(ms) || ms <= startMs || ms >= endMs || present.has(key)) continue;
    markers.push({ ts: key, label: fmtIntervalLabel(key, includeDate), missingFile: true });
  }
  if (!markers.length) return items;
  return [...items, ...markers].sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
}

/**
 * Build the sorted column list for a per-timestamp heatmap (class/speed),
 * inserting `missing: true` columns for missing-file windows that fall between
 * the first and last present timestamp. Those columns have no source file, so
 * they render as a gray gap — mirroring the line charts' missing-file bands.
 */
function buildHeatmapTimeColumns(sortedTs, missingFileKeys, includeDate) {
  const columns = sortedTs.map((ts) => ({ ts, label: fmtIntervalLabel(ts, includeDate), missing: false }));
  if (!missingFileKeys || missingFileKeys.size === 0 || sortedTs.length < 2) return columns;
  const startMs = parseIntervalMs(sortedTs[0]);
  const endMs = parseIntervalMs(sortedTs.at(-1));
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return columns;
  const present = new Set();
  for (const ts of sortedTs) {
    const ms = parseIntervalMs(ts);
    if (Number.isFinite(ms)) present.add(intervalIsoFromMs(ms));
  }
  for (const key of missingFileKeys) {
    const ms = parseIntervalMs(key);
    if (!Number.isFinite(ms) || ms <= startMs || ms >= endMs || present.has(key)) continue;
    columns.push({ ts: key, label: fmtIntervalLabel(key, includeDate), missing: true });
  }
  return columns.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
}

/** Floor an ISO interval timestamp to a bucket start (5m / 15m / 1h / daily). */
function bucketTsToInterval(ts, minutes) {
  const ms = parseIntervalMs(ts);
  if (!Number.isFinite(ms)) return null;
  if (minutes >= 1440) {
    const day = String(ts || "").slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T00:00:00` : null;
  }
  const step = minutes * 60 * 1000;
  return intervalIsoFromMs(Math.floor(ms / step) * step);
}

function fmtBucketLabel(ts, minutes, includeDate = false) {
  if (minutes >= 1440) return fmtIntervalDate(ts, includeDate);
  return fmtIntervalLabel(ts, includeDate);
}

function median(values) {
  const nums = values.filter((value) => Number.isFinite(value));
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function suddenThresholdFor(baseline, type) {
  if (baseline <= 50) return { abs: 35, pct: 0.7 };
  if (baseline <= 100) return { abs: 50, pct: 0.5 };
  if (baseline <= 200) return type === "spike" ? { abs: 75, pct: 0.45 } : { abs: 55, pct: 0.35 };
  if (baseline <= 350) return type === "spike" ? { abs: 105, pct: 0.36 } : { abs: 80, pct: 0.28 };
  return type === "spike" ? { abs: 135, pct: 0.3 } : { abs: 105, pct: 0.22 };
}

function detectSuddenEdges(points) {
  const anomalies = [];
  for (let index = 1; index < points.length; index++) {
    const previous = points[index - 1]?.value;
    const current = points[index]?.value;
    if (!Number.isFinite(previous) || !Number.isFinite(current)) continue;

    const diff = current - previous;
    const absChange = Math.abs(diff);
    const baseline = Math.max(previous, 0);
    const pctChange = absChange / Math.max(baseline, 10);
    const type = diff > 0 ? "spike" : "drop";
    const surroundingDeltas = [];
    for (let i = Math.max(1, index - 6); i <= Math.min(points.length - 1, index + 6); i++) {
      if (i === index) continue;
      const delta = Math.abs(points[i].value - points[i - 1].value);
      if (Number.isFinite(delta)) surroundingDeltas.push(delta);
    }
    const localNoise = median(surroundingDeltas);
    const threshold = suddenThresholdFor(baseline, type);
    const jumpThreshold = Math.max(threshold.abs, localNoise * 2.75);
    if (absChange < jumpThreshold || pctChange < threshold.pct) continue;

    const candidate = {
      index: points[index].index,
      localIndex: index,
      label: points[index].label,
      type,
      value: current,
      baseline,
      nextLevel: current,
      change: diff,
      absChange,
      pctChange,
      localNoise,
    };
    const last = anomalies.at(-1);
    if (last && candidate.localIndex - last.localIndex <= 2 && candidate.type === last.type) {
      if (candidate.absChange > last.absChange) anomalies[anomalies.length - 1] = candidate;
      continue;
    }
    anomalies.push(candidate);
  }
  return anomalies;
}

// Consecutive zero intervals required before a flat run counts as a flatline.
// directionTimeData is raw 15-min granularity, so 4 ≈ 1 hour — long enough to
// rule out a brief legitimate zero, short enough to catch a real outage.
const FLATLINE_MIN_RUN = 4;
// The series must have been carrying at least this many counts/interval just
// before it pinned to zero. This is what separates a real outage (e.g. a
// direction abruptly dropping from ~35 to a sustained 0) from a genuinely
// low-traffic stretch where single-digit counts and the odd 0 are normal — a
// gradual overnight decline reaches 0 only after its pre-zero level is already
// tiny, so it stays below this bar and is left alone.
const FLATLINE_MIN_BASELINE = 20;
// How many finite intervals before the run feed the pre-zero level estimate.
const FLATLINE_PRE_WINDOW = 4;

// Detect sustained flat-zero stretches the series *fell into* from a substantial
// level. Missing-file gaps are NaN (drawn as gray bands elsewhere), so they break
// a run and are never treated as flatline. A series that was always zero / never
// present, or one that just bottomed out from low single-digit traffic, is left
// alone — we only flag a line that was carrying real volume and then dropped to a
// hard zero and stayed there.
function detectFlatlines(points) {
  const segments = [];
  let i = 0;
  while (i < points.length) {
    if (points[i].value !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < points.length && points[j + 1].value === 0) j++;
    const runLen = j - i + 1;

    // Average the finite counts immediately before the run, so one noisy reading
    // can't fake (or hide) an outage. A gradual decline to 0 yields a small
    // pre-level; an abrupt outage yields a large one.
    const pre = [];
    for (let k = i - 1; k >= 0 && pre.length < FLATLINE_PRE_WINDOW; k--) {
      if (Number.isFinite(points[k].value)) pre.push(points[k].value);
    }
    const preLevel = pre.length ? pre.reduce((s, v) => s + v, 0) / pre.length : NaN;

    if (runLen >= FLATLINE_MIN_RUN && Number.isFinite(preLevel) && preLevel >= FLATLINE_MIN_BASELINE) {
      segments.push({
        startIndex: points[i].index,
        endIndex: points[j].index,
        startLocal: i,
        endLocal: j,
        label: points[i].label,
        length: runLen,
        baseline: Math.max(preLevel, 0),
      });
    }
    i = j + 1;
  }
  return segments;
}

function StatCard({ label, value, sub, d, labelAside }) {
  return (
    <div className={`rounded-xl border px-4 py-3 min-w-0 overflow-hidden ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
      <div className="flex items-center justify-between gap-2 mb-1.5 min-w-0">
        <p className={`text-[10px] font-bold uppercase tracking-wider mb-0 min-w-0 truncate ${d ? "text-slate-500" : "text-slate-400"}`}>{label}</p>
        {labelAside || null}
      </div>
      <p className={`text-sm font-bold leading-tight break-words ${d ? "text-slate-100" : "text-slate-900"}`}>{value}</p>
      {sub && <p className={`text-[11px] mt-0.5 truncate ${d ? "text-slate-400" : "text-slate-500"}`}>{sub}</p>}
    </div>
  );
}

function ChartTip({ active, payload, label, d }) {
  if (!active || !payload?.length) return null;
  const visiblePayload = payload.filter((p) => !String(p.dataKey || "").includes("SuddenChange"));
  if (!visiblePayload.length) return null;
  // Missing-file slot (no source TRJ uploaded) — mirror the volume chart tooltip.
  if (payload[0]?.payload?.missingFile) {
    return (
      <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
        <p className={`font-semibold mb-0.5 max-w-[200px] truncate ${d ? "text-slate-300" : "text-slate-600"}`}>{label}</p>
        <p style={{ color: d ? "#fb7185" : "#e11d48" }}>
          <strong>Missing file</strong> <span style={{ opacity: 0.75 }}>(no TRJ uploaded)</span>
        </p>
      </div>
    );
  }
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 max-w-[200px] truncate ${d ? "text-slate-300" : "text-slate-600"}`}>{label}</p>
      {visiblePayload.map((p, i) => (
        <p key={i} style={{ color: p.color }}>
          <strong>{Number(p.value).toLocaleString()}</strong> {p.name}
        </p>
      ))}
    </div>
  );
}

function ClassTip({ active, payload, label, d }) {
  if (!active || !payload?.length) return null;
  const num = parseInt(String(label ?? "").replace(/^FHWA/i, "").replace(/^C/i, ""), 10);
  const title = Number.isFinite(num) && num >= 1 && num <= FHWA_NAMES.length
    ? `FHWA ${num} - ${FHWA_NAMES[num - 1]}`
    : String(label ?? "");
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>
        {title}
      </p>
      <p style={{ color: payload[0].color }}>
        <strong>{Number(payload[0].value).toLocaleString()}</strong> vehicles
      </p>
    </div>
  );
}

/** Pie/donut tooltip showing the slice value plus its share of the whole. */
function ShareTip({ active, payload, d }) {
  if (!active || !payload?.length) return null;
  const item = payload[0];
  const pct = Number.isFinite(item.percent) ? (item.percent * 100).toFixed(1) : null;
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{item.payload?.fullLabel || item.name}</p>
      <p style={{ color: item.payload?.fill || item.color }}>
        <strong>{Number(item.value).toLocaleString()}</strong>{pct != null ? ` · ${pct}%` : ""}
      </p>
    </div>
  );
}

/**
 * TrjAnalytics — data visualization panel for TRJ upload results.
 *
 * @param {Array} analyticsRows  Array of { id, fileName, kind, rows, run_trans_id, source_trans_id } from successful uploads.
 * @param {boolean} d            Dark mode flag.
 * @param {"hourly"|"raw"} timeMode  Time aggregation mode.
 * @param {object|null} validationResult  Optional TRJ DB validation result used to match File Results quality checks.
 */
async function fetchSavedAlgReportsByLocation(projectId, locationIds, runTransId, isActive) {
  const reports = [];
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < locationIds.length && isActive()) {
      const locationId = locationIds[nextIndex];
      nextIndex += 1;
      try {
        const report = await fetchSavedAlgReport({
          project_id: projectId,
          location_id: locationId,
          run_trans_id: runTransId,
        });
        if (report?.found) reports.push({ ...report, location_id: locationId });
      } catch {
        // A location without a readable saved ALG report stays on its raw TRJ rows.
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(4, locationIds.length) }, () => worker()),
  );
  return reports;
}

/** TRJ Analytics visualization panel; keeps filter state shared between both data views. */
function TrjAnalyticsContent({
  analyticsRows: allAnalyticsRows,
  d,
  projectId = "",
  timeMode = "raw",
  validationResult = null,
  analyticsLoading = false,
  variant = "trj",
  locationIds = [],
  analyticsSource = null,
  showLocationFilter = false,
  selectedLocationId,
  onSelectedLocationChange,
  selectedFileId,
  onSelectedFileChange,
  dataView = "raw",
  modifiedExportKinds = null,
  exportLocationIds = [],
  isModifiedLoading = false,
  classTablesOnly = false,
  savedAlgLocations = [],
}) {
  const isDeliverableAnalytics = variant === "deliverable";
  const locationChoices = useMemo(
    () => (showLocationFilter ? trjAnalyticsLocationChoices(locationIds, analyticsSource) : []),
    [analyticsSource, locationIds, showLocationFilter],
  );
  const [internalLocationFilter, setInternalLocationFilter] = useState("all");
  const locationFilter = selectedLocationId ?? internalLocationFilter;
  const setLocationFilter = onSelectedLocationChange || setInternalLocationFilter;
  const rawAnalyticsRows = useMemo(() => {
    if (dataView === "modified-raw") return allAnalyticsRows;
    if (locationFilter === "all" || locationChoices.length < 2) return allAnalyticsRows;
    return buildTrjAnalyticsRowsForLocation(analyticsSource, locationFilter, locationChoices);
  }, [allAnalyticsRows, analyticsSource, dataView, locationChoices, locationFilter]);
  const analyticsRows = rawAnalyticsRows;
  const [internalFileId, setInternalFileId] = useState(() => analyticsRows[0]?.id ?? null);
  const fileId = selectedFileId ?? internalFileId;
  const setFileId = onSelectedFileChange || setInternalFileId;
  const [movement, setMovement] = useState("all");
  const [lane, setLane] = useState("all");
  const [zoneFilter, setZoneFilter] = useState("all");
  const [classType, setClassType] = useState("all");
  const [direction, setDirection] = useState("all");
  // Bikes are non-FHWA and excluded from every chart by default; toggling this
  // on includes them in volume, class, speed, distribution and peak hours.
  const [includeBikes, setIncludeBikes] = useState(false);
  const preserveScroll = usePreserveScrollAction();
  const [chartTab, setChartTab] = useState("overview");
  const [overviewTab, setOverviewTab] = useState(classTablesOnly ? "class" : "volume");
  const [dateFilter, setDateFilter] = useState("all");
  const [selectedDays, setSelectedDays] = useState(ALL_WEEKDAYS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [overviewLayout, setOverviewLayout] = useState("vertical");
  const volumeChartViewportRef = useRef(null);
  const [volumeChartViewportSize, setVolumeChartViewportSize] = useState(null);
  const [timeInterval, setTimeInterval] = useState("15m");
  // Adjustable speed percentile card: presets (15/50/85/95) or custom 0–100.
  const [speedPercentileRank, setSpeedPercentileRank] = useState(String(DEFAULT_SPEED_PERCENTILE_RANK));
  const [speedPercentileCustom, setSpeedPercentileCustom] = useState(false);
  const bumpSpeedPercentile = (delta) => {
    const current = speedPercentileRank === "" ? 0 : Number(speedPercentileRank);
    const base = Number.isFinite(current) ? current : 0;
    setSpeedPercentileCustom(true);
    setSpeedPercentileRank(String(Math.max(0, Math.min(100, base + delta))));
  };
  const percentileSelectValue = speedPercentileSelectValue(speedPercentileRank, speedPercentileCustom);
  // Issue Breakdown rows with details expand into a File-Results-style drop-down.
  const [expandedIssues, setExpandedIssues] = useState(() => new Set());
  const [clearBreakdownOpen, setClearBreakdownOpen] = useState(false);
  // Statistics-per-Day cross-highlight: hovering a period/peak block in the
  // table lights up its slot range on that day's bar chart (and vice-versa).
  // { dayKey, start, end, source: "table" | "chart" }
  const [statHover, setStatHover] = useState(null);
  const [dailyStatsPage, setDailyStatsPage] = useState(0);
  const [peakMode, setPeakMode] = useState("tmc");
  useEffect(() => {
    setStatHover(null);
  }, [peakMode]);
  const [hoverPeakClassKey, setHoverPeakClassKey] = useState(null);
  const [pinnedPeakClassKey, setPinnedPeakClassKey] = useState(null);
  const [activePeakClassSlot, setActivePeakClassSlot] = useState(null);
  // Interval Coverage interactive tooltip: hovering a 15-min cell surfaces its
  // status, volume, and the validation issues (with source files) for that slot.
  // { day, slotIdx, slot, x, y }
  const [coverageHover, setCoverageHover] = useState(null);
  const [coveragePage, setCoveragePage] = useState(0);
  // Export dropdown. Raw reports come from TRJ rows. Modified Volume retains
  // all raw movements and applies saved ALG count adjustments to those rows.
  const [exportOpen, setExportOpen] = useState(false);
  const [exportSel, setExportSel] = useState({ volume: false, class: false, speed: false });
  // Export modifier (independent of the on-screen "Include bikes" toggle): folds
  // bikes into the Volume/Class/Speed workbooks when checked.
  const [exportIncludeBikes, setExportIncludeBikes] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exportProgress, setExportProgress] = useState(null);
  const exportPrepTimerRef = useRef(null);
  const exportRunTokenRef = useRef(0);
  const classHeatmapExportRef = useRef(null);
  // Volume Over Time visibility: "All" (the whole-volume aggregate line) is on
  // by default; individual direction lines are off until toggled on.
  const [showAllVolume, setShowAllVolume] = useState(true);
  const [visibleDirections, setVisibleDirections] = useState(() => new Set());
  useEffect(() => {
    setShowAllVolume(true);
    setVisibleDirections(new Set());
  }, [locationFilter]);
  // Shared Start/End date filter for all TRJ analytics charts (when Date = All).
  const [analyticsRangeStartDate, setAnalyticsRangeStartDate] = useState("");
  const [analyticsRangeEndDate, setAnalyticsRangeEndDate] = useState("");
  // Volume Over Time animation gate. The left-to-right reveal should play once
  // when the data loads or the interval filter changes, but NOT replay on every
  // brush tick or orientation switch. Sudden rise/drop overlays wait until that
  // reveal finishes.
  const [volumeAnimate, setVolumeAnimate] = useState(true);
  const [showVolumeAnomalyOverlays, setShowVolumeAnomalyOverlays] = useState(false);
  // Speed Distribution (volume-by-speed) visibility: the "All" aggregate line is
  // on by default; each FHWA class line is off until toggled on.
  const [showAllSpeedVolume, setShowAllSpeedVolume] = useState(true);
  const [visibleSpeedClasses, setVisibleSpeedClasses] = useState(() => new Set());
  // Linked hover + horizontal scroll for each pair of identical heatmaps
  // (count grid + its percentage twin).
  const classHeatmapSync = useSyncedHeatmapGroup();

  const trjSourceFileCount = useMemo(() => {
    if (Number(validationResult?.files_checked) > 0) {
      return Number(validationResult.files_checked);
    }
    const largeEntry = analyticsRows.find((file) => file.largeUpload && file.fileCount);
    if (largeEntry?.fileCount) return largeEntry.fileCount;
    const results = validationResult?.results;
    if (Array.isArray(results) && results.length) {
      return results.filter((row) => Array.isArray(row.rows) && row.rows.length > 0).length;
    }
    return analyticsRows.filter(
      (file) => !String(file.id).startsWith("trj-all-") && !String(file.id).startsWith("trj-day-"),
    ).length;
  }, [validationResult, analyticsRows]);
  const trjLargeUpload = isTrjLargeUpload(trjSourceFileCount);

  const volumeAnalyticsActive = !trjLargeUpload || (chartTab === "overview" && overviewTab === "volume");
  const classHeatmapActive = classTablesOnly || !trjLargeUpload || (chartTab === "overview" && overviewTab === "class");
  const speedHeatmapActive = !trjLargeUpload || (chartTab === "overview" && overviewTab === "speed");
  const detailsAnalyticsActive = !trjLargeUpload || chartTab === "details";
  const qualityAnalyticsActive = !trjLargeUpload || chartTab === "quality";

  const activeFile = useMemo(
    () => analyticsRows.find((f) => f.id === fileId) ?? analyticsRows[0],
    [analyticsRows, fileId],
  );
  const kind = (activeFile?.kind ?? "VOLUME").toLowerCase();
  const rawRows = useMemo(() => activeFile?.rows ?? [], [activeFile]);
  // Statistics per Day always aggregates the combined upload (all TRJ files),
  // not the per-day file selector — filters still apply on top.
  const combinedTrjRows = useMemo(() => {
    const combined = analyticsRows.find((f) => String(f.id).startsWith("trj-all-"));
    return combined?.rows?.length ? combined.rows : rawRows;
  }, [analyticsRows, rawRows]);
  const selectedExportKinds = useMemo(
    () => TRJ_EXPORT_KINDS.filter((exportKind) => exportSel[exportKind]),
    [exportSel],
  );

  const zoneIndices = useMemo(
    () => [...new Set(rawRows.map((row) => row.zone_index).filter((value) => Number.isInteger(value)))].sort((a, b) => a - b),
    [rawRows],
  );
  const zoneFilteredRows = useMemo(
    () => zoneFilter === "all"
      ? rawRows
      : rawRows.filter((row) => String(row.zone_index) === zoneFilter),
    [rawRows, zoneFilter],
  );
  const combinedZoneFilteredRows = useMemo(
    () => zoneFilter === "all"
      ? combinedTrjRows
      : combinedTrjRows.filter((row) => String(row.zone_index) === zoneFilter),
    [combinedTrjRows, zoneFilter],
  );

  // A multi-zone upload returns both the aggregate validation and one
  // location-scoped validation per configured zone. Explorer uses the scoped
  // form, so use it whenever a zone is selected here as well.
  const locationValidationResult = useMemo(() => {
    if (locationFilter === "all") return validationResult;
    const index = locationChoices.findIndex((id) => locationIndexesMatch(id, locationFilter));
    if (index < 0) return validationResult;
    return validationResult?.zone_validations?.[String(index)] || validationResult;
  }, [locationChoices, locationFilter, validationResult]);
  const activeValidationResult = useMemo(
    () => zoneFilter === "all"
      ? locationValidationResult
      : locationValidationResult?.zone_validations?.[zoneFilter] || locationValidationResult,
    [locationValidationResult, zoneFilter],
  );

  useEffect(() => {
    if (zoneFilter !== "all" && !zoneIndices.some((value) => String(value) === zoneFilter)) {
      setZoneFilter("all");
    }
  }, [zoneFilter, zoneIndices]);

  const stopExportPrepTimer = useCallback(() => {
    if (exportPrepTimerRef.current) {
      window.clearInterval(exportPrepTimerRef.current);
      exportPrepTimerRef.current = null;
    }
  }, []);

  useEffect(() => stopExportPrepTimer, [stopExportPrepTimer]);

  const startExportPrepTimer = useCallback((token, kindLabel, exportNumber, exportTotal, index) => {
    stopExportPrepTimer();
    const startedAt = Date.now();
    const tick = () => {
      if (exportRunTokenRef.current !== token) return;
      const elapsed = Date.now() - startedAt;
      const localPercent = Math.min(
        TRJ_EXPORT_PREP_CAP,
        6 + TRJ_EXPORT_PREP_CAP * (1 - Math.exp(-elapsed / TRJ_EXPORT_PREP_RAMP_MS)),
      );
      const percent = trjExportOverallPercent(index, exportTotal, localPercent);
      setExportProgress((prev) => ({
        kind: kindLabel,
        phase: "preparing",
        exportNumber,
        exportTotal,
        percent: Math.max(Number(prev?.percent) || 0, percent),
        label: `Preparing ${kindLabel}`,
        detail: trjExportProgressDetail({ phase: "preparing" }, exportNumber, exportTotal),
      }));
    };
    tick();
    exportPrepTimerRef.current = window.setInterval(tick, 160);
  }, [stopExportPrepTimer]);

  const handleTrjExport = useCallback(async () => {
    if (exportBusy || !selectedExportKinds.length) return;
    const token = exportRunTokenRef.current + 1;
    exportRunTokenRef.current = token;
    setExportError("");
    setExportBusy(true);
    setExportProgress({
      kind: "",
      phase: "preparing",
      exportNumber: 1,
      exportTotal: selectedExportKinds.length,
      percent: 0,
      label: "Preparing export",
      detail: selectedExportKinds.length > 1 ? `Export 1 of ${selectedExportKinds.length}` : "Building workbook",
    });

    try {
      for (let index = 0; index < selectedExportKinds.length; index += 1) {
        const exportKind = selectedExportKinds[index];
        const kindLabel = TRJ_EXPORT_LABELS[exportKind] || exportKind;
        const exportNumber = index + 1;
        const exportTotal = selectedExportKinds.length;
        const usesVolumeLocationScope = exportKind === "volume";
        const scopedLocationIds = usesVolumeLocationScope ? exportLocationIds : [];
        const scopedLocationId = usesVolumeLocationScope
          ? scopedLocationIds.length === 1
            ? scopedLocationIds[0]
            : scopedLocationIds.length > 1
              ? ""
              : activeValidationResult?.location_id || ""
          : activeValidationResult?.location_id || "";
        startExportPrepTimer(token, kindLabel, exportNumber, exportTotal, index);

        if (exportKind === "class") {
          stopExportPrepTimer();
          saveTrjClassMovementWorkbook({
            projectCode: activeValidationResult?.project_code || "",
            locationId: locationFilter,
            movement,
            dataView,
            ...(classHeatmapExportRef.current || { rows: [], intervals: { columns: [] }, includeBikes: false }),
          });
          setExportProgress((prev) => ({
            kind: kindLabel,
            phase: "saving",
            exportNumber,
            exportTotal,
            percent: Math.max(
              Number(prev?.percent) || 0,
              trjExportOverallPercent(index, exportTotal, 100),
            ),
            label: `Saved ${kindLabel}`,
            detail: exportTotal > 1 ? `Export ${exportNumber} of ${exportTotal} complete` : "Download ready",
          }));
          continue;
        }

        await exportTrjReport(
          {
            kind: exportKind,
            // The modified Volume export overlays ALG counts onto the complete
            // raw movement grid. Class uses the saved ALG class report; speed
            // is per-object and is not changed by ALG.
            source: dataView === "modified-raw" && modifiedExportKinds?.[exportKind]
              ? exportKind === "volume" ? "modified" : "alg_report"
              : undefined,
            location_ids: scopedLocationIds,
            project_id: activeValidationResult?.project_code || "",
            location_id: scopedLocationId,
            run_trans_id: activeValidationResult?.run_trans_id || activeFile?.run_trans_id || null,
            include_bikes: exportIncludeBikes,
          },
          undefined,
          {
            onProgress: (progress) => {
              if (exportRunTokenRef.current !== token) return;
              if (progress?.phase === "download" || progress?.phase === "saving") {
                stopExportPrepTimer();
              }
              const reportedPercent = Number(progress?.percent);
              const localPercent = progress?.phase === "saving"
                ? 100
                : Number.isFinite(reportedPercent)
                  ? TRJ_EXPORT_PREP_CAP + ((100 - TRJ_EXPORT_PREP_CAP) * clampExportPercent(reportedPercent)) / 100
                  : TRJ_EXPORT_PREP_CAP + 8;
              const phase = progress?.phase === "saving" ? "saving" : "download";
              setExportProgress((prev) => ({
                kind: kindLabel,
                phase,
                exportNumber,
                exportTotal,
                percent: Math.max(
                  Number(prev?.percent) || 0,
                  trjExportOverallPercent(index, exportTotal, localPercent),
                ),
                label: phase === "saving" ? `Saving ${kindLabel}` : `Downloading ${kindLabel}`,
                detail: trjExportProgressDetail({ ...(progress || {}), phase }, exportNumber, exportTotal),
              }));
            },
          },
        );

        stopExportPrepTimer();
        setExportProgress((prev) => ({
          kind: kindLabel,
          phase: "saving",
          exportNumber,
          exportTotal,
          percent: Math.max(
            Number(prev?.percent) || 0,
            trjExportOverallPercent(index, exportTotal, 100),
          ),
          label: `Saved ${kindLabel}`,
          detail: exportTotal > 1 ? `Export ${exportNumber} of ${exportTotal} complete` : "Download ready",
        }));
      }
      setExportOpen(false);
    } catch {
      if (exportRunTokenRef.current === token) {
        setExportError("Export failed. Please try again.");
      }
    } finally {
      if (exportRunTokenRef.current === token) {
        stopExportPrepTimer();
        setExportBusy(false);
        setExportProgress(null);
      }
    }
  }, [
    activeFile?.run_trans_id,
    dataView,
    locationFilter,
    movement,
    exportLocationIds,
    exportBusy,
    exportIncludeBikes,
    modifiedExportKinds,
    selectedExportKinds,
    startExportPrepTimer,
    stopExportPrepTimer,
    activeValidationResult?.location_id,
    activeValidationResult?.project_code,
    activeValidationResult?.run_trans_id,
  ]);

  const lanes = useMemo(
    () => [...new Set(zoneFilteredRows.map((r) => r.lane).filter((v) => v != null))].sort((a, b) => a - b),
    [zoneFilteredRows],
  );
  const classTypes = useMemo(
    () => kind === "class" ? [...new Set(zoneFilteredRows.flatMap((r) => r.types || []))].sort() : [],
    [zoneFilteredRows, kind],
  );
  const directions = useMemo(
    () => kind === "class" ? [...new Set(zoneFilteredRows.map((r) => r.payload?.direction).filter((v) => v != null))].sort((a, b) => a - b) : [],
    [zoneFilteredRows, kind],
  );

  // Whether the active file carries any bike rows — drives the "Include bikes"
  // toggle's visibility so it only appears when there's something to include.
  const hasBikes = useMemo(() => zoneFilteredRows.some(trjRowIsBike), [zoneFilteredRows]);

  // Same check across the whole run (every file): the Export covers the entire
  // run regardless of the selected file, so its bike option keys off this.
  const runHasBikes = useMemo(() => {
    if (trjLargeUpload) return combinedTrjRows.some(trjRowIsBike);
    return analyticsRows.some((f) => (f.rows || []).some(trjRowIsBike));
  }, [trjLargeUpload, combinedTrjRows, analyticsRows]);

  const rowFilterOptions = useMemo(
    () => ({
      includeBikes,
      movement,
      lane,
      classType,
      direction,
      dateFilter,
      startDate: analyticsRangeStartDate,
      endDate: analyticsRangeEndDate,
      selectedDays,
      isAllWeekdays,
      weekdayFromIso,
      rowIsBike: trjRowIsBike,
    }),
    [includeBikes, movement, lane, classType, direction, dateFilter, analyticsRangeStartDate, analyticsRangeEndDate, selectedDays],
  );

  const movementChoiceRows = useMemo(() => {
    if (dataView !== "modified-raw") return zoneFilteredRows;
    return filterAnalyticsRows(zoneFilteredRows, {
      ...rowFilterOptions,
      movement: "all",
      lane: "all",
      classType: "all",
      direction: "all",
    }).filter((row) => Number(row.count_value) > 0);
  }, [dataView, rowFilterOptions, zoneFilteredRows]);
  const movements = useMemo(
    () => [...new Set(movementChoiceRows.map((row) => row.movement).filter(Boolean))].sort(),
    [movementChoiceRows],
  );

  const rows = useMemo(
    () => filterAnalyticsRows(zoneFilteredRows, rowFilterOptions),
    [zoneFilteredRows, rowFilterOptions],
  );

  const dailyStatsRows = useMemo(
    () => filterAnalyticsRows(combinedZoneFilteredRows, rowFilterOptions),
    [combinedZoneFilteredRows, rowFilterOptions],
  );

  const availableDates = useMemo(
    () => availableDatesFromRows(combinedZoneFilteredRows),
    [combinedZoneFilteredRows],
  );
  useEffect(() => {
    if (dateFilter !== "all" && !availableDates.includes(dateFilter)) {
      setDateFilter("all");
    }
  }, [availableDates, dateFilter]);

  useEffect(() => {
    setDateFilter("all");
    setSelectedDays(ALL_WEEKDAYS);
    setTimeInterval("15m");
    setAnalyticsRangeStartDate("");
    setAnalyticsRangeEndDate("");
  }, [fileId, zoneFilter, locationFilter]);

  useEffect(() => {
    if (locationFilter !== "all" && !locationChoices.some((id) => locationIndexesMatch(id, locationFilter))) {
      setLocationFilter("all");
    }
  }, [locationChoices, locationFilter]);

  useEffect(() => {
    if (dateFilter !== "all") {
      setAnalyticsRangeStartDate("");
      setAnalyticsRangeEndDate("");
    }
  }, [dateFilter]);

  const hasSpeedData = useMemo(
    () => rows.some((r) => hasTrjSpeedValue(r.speed_value)),
    [rows],
  );

  useEffect(() => {
    if (!isDeliverableAnalytics || !hasSpeedData) return;
    const hasVolumeCounts = rows.some((r) => Number(r.count_value) > 0 && !hasTrjSpeedValue(r.speed_value));
    if (!hasVolumeCounts) {
      setOverviewTab("speed");
    }
  }, [fileId, hasSpeedData, isDeliverableAnalytics, rows]);

  const speedPercentiles = useMemo(
    () => computeSpeedPercentilesFromRows(rows.filter((r) => hasTrjSpeedValue(r.speed_value))),
    [rows],
  );

  const activeFilterCount = analyticsFilterActiveCount(
    dateFilter,
    selectedDays,
    availableDates,
    timeInterval,
    15,
    Boolean(analyticsRangeStartDate || analyticsRangeEndDate),
  );
  const intervalMinutes = useMemo(
    () => Math.max(1, parseIntervalMinutes(timeInterval, 15)),
    [timeInterval],
  );

  const analyticsDateRangeOptions = useMemo(
    () => buildTrjDateRangeOptions(availableDates),
    [availableDates],
  );

  const analyticsRangeIndices = useMemo(() => {
    const lastIdx = Math.max(availableDates.length - 1, 0);
    const findIdx = (dateKey) => availableDates.findIndex((day) => day === dateKey);
    let startIndex = analyticsRangeStartDate ? findIdx(analyticsRangeStartDate) : 0;
    let endIndex = analyticsRangeEndDate ? findIdx(analyticsRangeEndDate) : lastIdx;
    if (startIndex < 0) startIndex = 0;
    if (endIndex < 0) endIndex = lastIdx;
    if (endIndex < startIndex) endIndex = startIndex;
    return { startIndex, endIndex };
  }, [availableDates, analyticsRangeStartDate, analyticsRangeEndDate]);

  const analyticsFromDateOptions = useMemo(
    () => trjDateFromOptions(analyticsDateRangeOptions),
    [analyticsDateRangeOptions],
  );
  const analyticsToDateOptions = useMemo(
    () => trjDateToOptions(analyticsDateRangeOptions, analyticsRangeIndices.startIndex),
    [analyticsDateRangeOptions, analyticsRangeIndices.startIndex],
  );

  const handleAnalyticsRangeFromChange = useCallback((value) => {
    setVolumeAnimate(false);
    const next = trjDateRangeAfterFromChange(
      value,
      analyticsRangeIndices.endIndex,
      availableDates,
    );
    setAnalyticsRangeStartDate(next.startDate);
    setAnalyticsRangeEndDate(next.endDate);
  }, [availableDates, analyticsRangeIndices.endIndex]);

  const handleAnalyticsRangeToChange = useCallback((value) => {
    setVolumeAnimate(false);
    const next = trjDateRangeAfterToChange(
      value,
      analyticsRangeIndices.startIndex,
      availableDates,
    );
    setAnalyticsRangeStartDate(next.startDate);
    setAnalyticsRangeEndDate(next.endDate);
  }, [availableDates, analyticsRangeIndices.startIndex]);

  const handleAnalyticsRangeReset = useCallback(() => {
    setVolumeAnimate(false);
    setAnalyticsRangeStartDate("");
    setAnalyticsRangeEndDate("");
  }, []);

  // ── Missing-file windows (no source TRJ uploaded for that 15-min slot) ──
  // Sourced from the DB validation, NOT from absent rows — a present file with
  // an empty interval is a real zero, not a gap.
  const missingFileKeys = useMemo(
    () => trjMissingFileIsoKeys(activeValidationResult?.run_issues?.missing_intervals),
    [activeValidationResult],
  );

  // ── Issues mapped to their 15-minute interval ──────────────────────
  // Each validation issue that carries an `interval` is bucketed by its ISO
  // timestamp so the Interval Coverage cells can be colored/annotated with the
  // data-quality problems (and their source files) for that exact slot.
  const intervalIssuesByTs = useMemo(() => {
    const byTs = new Map();
    if (!activeValidationResult) return byTs;
    const add = (iso, entry) => {
      if (!iso) return;
      if (!byTs.has(iso)) byTs.set(iso, []);
      byTs.get(iso).push(entry);
    };
    for (const section of TRJ_DATA_QUALITY_SECTIONS) {
      // "missing_intervals" is the missing-file gap, already rendered as the
      // gray "missing file" status — skip it so it isn't double-counted here.
      if (section.key === "missing_intervals") continue;
      if (section.scope === "run") {
        for (const item of activeValidationResult.run_issues?.[section.key] || []) {
          const iso = validationIntervalIso(item?.interval);
          add(iso, {
            label: section.label,
            file: item.file_name || "",
            text: section.detail(item),
          });
        }
      } else {
        for (const file of activeValidationResult.results || []) {
          for (const item of file.issues?.[section.key] || []) {
            const iso = validationIntervalIso(item?.interval);
            add(iso, {
              label: section.label,
              file: file.file_name || "",
              text: section.detail(item),
            });
          }
        }
      }
    }
    return byTs;
  }, [activeValidationResult]);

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
    const peak = computeTrjPeakInterval(rows, intervalMinutes);
    const first = entries[0]?.[0];
    const last = entries.at(-1)?.[0];
    if (timeMode === "raw") {
      const dateRange =
        first && last
          ? first.slice(0, 10) === last.slice(0, 10)
            ? fmtIntervalDate(first, true)
            : `${fmtIntervalDate(first, true)} to ${fmtIntervalDate(last, true)}`
          : "-";
      const peakLabel = peak
        ? intervalMinutes >= 1440
          ? fmtIntervalDate(peak[0], true)
          : fmtIntervalLabel(peak[0], true)
        : "-";
      return { total, avg, peakLabel, peakCount: peak?.[1] ?? 0, dateRange };
    }
    const fmt = (ts, opts) => (ts ? new Date(ts).toLocaleDateString("en-US", opts) : "—");
    const dateRange =
      first && last
        ? first.slice(0, 10) === last.slice(0, 10)
          ? fmt(first, { month: "short", day: "numeric", year: "numeric" })
          : `${fmt(first, { month: "short", day: "numeric" })} – ${fmt(last, { month: "short", day: "numeric", year: "numeric" })}`
        : "—";
    const peakLabel = peak
      ? intervalMinutes >= 1440
        ? fmtIntervalDate(peak[0], true)
        : new Date(peak[0]).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", hour12: true })
      : "—";
    return { total, avg, peakLabel, peakCount: peak?.[1] ?? 0, dateRange };
  }, [rows, timeMode, intervalMinutes]);

  // ── Time Series ────────────────────────────────────────────────────
  const timeData = useMemo(() => {
    if (!qualityAnalyticsActive) return [];
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const ts = bucketTsToInterval(r.interval_start, intervalMinutes) || r.interval_start;
      byTs.set(ts, (byTs.get(ts) ?? 0) + (r.count_value ?? 0));
    }
    const sorted = [...byTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (!sorted.length) return [];
    if (timeMode === "raw") {
      const filled = fillMissingIntervals(sorted, missingFileKeys, intervalMinutes);
      const firstDay = String(filled[0][0] || "").slice(0, 10);
      const lastDay = String(filled.at(-1)[0] || "").slice(0, 10);
      const includeDate = firstDay !== lastDay;
      return filled.map(([ts, count]) => ({
        label: intervalMinutes >= 1440 ? fmtIntervalDate(ts, includeDate) : fmtIntervalLabel(ts, includeDate),
        ts,
        count,
        missingFile: count === null,
      }));
    }
     
    const spanMs = +new Date(sorted.at(-1)[0]) - +new Date(sorted[0][0]);
    
    // For spans > 7 days, group by day
    if (spanMs > 7 * 86_400_000) {
      const byDay = new Map();
      for (const [ts, v] of sorted) {
        const k = ts.slice(0, 10);
        byDay.set(k, (byDay.get(k) ?? 0) + v);
      }
      return [...byDay.entries()].map(([day, count]) => ({
        label: new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
        count,
      }));
    }
    
    // For hourly data, show all 24 hours (12am-11pm) with 0 for missing hours
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      // Backend stores UTC timestamps that represent local traffic counter time
      let hour = dt.getUTCHours();
      // Backend subtracts 1 hour for class files, add it back
      if (kind === "class") hour = (hour + 1) % 24;
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({
      label: fmtHour(h),
      hourNum: h,
      count,
    }));
  }, [qualityAnalyticsActive, rows, kind, timeMode, missingFileKeys, intervalMinutes]);

  // ── Class Distribution ─────────────────────────────────────────────
  const classData = useMemo(() => {
    const totals = new Map();
    for (const r of rows) {
      for (const [key, count] of trjRowClassCounts(r, includeBikes)) {
        totals.set(key, (totals.get(key) ?? 0) + count);
      }
    }
    const keys = [...ALL_FHWA_CLASS_KEYS, ...(includeBikes ? [BIKE_CLASS_KEY] : [])];
    return keys.map((key) => ({
      label: trjClassLabel(key),
      count: totals.get(key) ?? 0,
    }));
  }, [rows, includeBikes]);

  // ── Distribution: direction, lane, movement ─────────
  const directionSplitData = useMemo(() => {
    if (kind !== "class") return [];
    const totals = new Map();
    for (const r of rows) {
      const dir = r.payload?.direction;
      if (dir == null) continue;
      totals.set(dir, (totals.get(dir) ?? 0) + (r.count_value ?? 0));
    }
    const palette = { 1: "#f59e0b", 2: "#8b5cf6" };
    return [...totals.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([dir, count]) => ({ label: `Dir ${dir}`, fullLabel: `Direction ${dir}`, count, fill: palette[dir] || "#64748b" }));
  }, [rows, kind]);

  const laneDistribution = useMemo(() => {
    const totals = new Map();
    for (const r of rows) {
      if (r.lane == null) continue;
      totals.set(r.lane, (totals.get(r.lane) ?? 0) + (r.count_value ?? 0));
    }
    return [...totals.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([lane, count]) => ({ label: `L${lane}`, count }));
  }, [rows]);

  // Movement Distribution always shows every direction so the chart doesn't
  // vanish (or collapse to a single bar) when a DIR filter is active. It applies
  // the other filters (lane/class/traffic-dir) but ignores `movement`; the
  // selected direction stays bold while the others fade.
  const rowsNoMovement = useMemo(
    () => filterAnalyticsRows(zoneFilteredRows, { ...rowFilterOptions, movement: "all" }),
    [zoneFilteredRows, rowFilterOptions],
  );

  const movementDistribution = useMemo(() => {
    const totals = new Map();
    for (const r of rowsNoMovement) {
      if (!r.movement) continue;
      totals.set(r.movement, (totals.get(r.movement) ?? 0) + (r.count_value ?? 0));
    }
    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([m, count]) => ({ label: m, count, faded: movement !== "all" && m !== movement }));
  }, [rowsNoMovement, movement]);

  // Total volume by hour-of-day (0–23), aggregated across all dates. Class
  // files carry a -1h offset, so add it back to match the other charts.
  const hourOfDayDistribution = useMemo(() => {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      let hour = new Date(r.interval_start).getUTCHours();
      if (kind === "class") hour = (hour + 1) % 24;
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ label: fmtHour(h), count }));
  }, [rows, kind]);

  // ── Heatmap: grid[hour][dayOfWeek] ────────────────────────────────
  const heatmap = useMemo(() => {
    if (timeMode === "raw") {
      const slotMinutes = intervalMinutes;
      const slotsPerDay = Math.max(1, Math.ceil(1440 / slotMinutes));
      const columns = Array.from({ length: slotsPerDay }, (_, slot) => ({
        slot,
        label: fmtSlotRange(slot, slotMinutes),
      }));
      const byDate = new Map();
      const ensureDate = (key) => {
        if (!byDate.has(key)) {
          const m = String(key).match(/^(\d{4})-(\d{2})-(\d{2})$/);
          const date = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)) : null;
          byDate.set(key, {
            key,
            label: date ? DAYS[date.getUTCDay()] : key,
            dateLabel: m ? `${Number(m[2])}/${Number(m[3])}` : key,
            values: new Array(slotsPerDay).fill(0),
            observed: new Array(slotsPerDay).fill(false),
            missing: new Array(slotsPerDay).fill(false),
          });
        }
        return byDate.get(key);
      };
      const slotFor = (hourRaw, minuteRaw) => {
        let hour = Number(hourRaw);
        if (kind === "class") hour = (hour + 1) % 24;
        const mins = (hour * 60) + Number(minuteRaw);
        return Math.max(0, Math.min(slotsPerDay - 1, Math.floor(mins / slotMinutes)));
      };
      // Track the first/last slot that actually carries data (or a missing-file
      // marker) as a sortable "YYYY-MM-DD:SS" key. Slots outside this span are
      // before the count started / after it ended — they render blank, not "0".
      let minKey = null;
      let maxKey = null;
      const noteRange = (dateKey, slot) => {
        const key = `${dateKey}:${String(slot).padStart(2, "0")}`;
        if (minKey === null || key < minKey) minKey = key;
        if (maxKey === null || key > maxKey) maxKey = key;
      };
      for (const r of rows) {
        const match = String(r.interval_start || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
        if (!match) continue;
        const [, year, month, day, hourRaw, minuteRaw] = match;
        const dateKey = `${year}-${month}-${day}`;
        const slot = slotFor(hourRaw, minuteRaw);
        const dayRow = ensureDate(dateKey);
        dayRow.values[slot] += r.count_value ?? 0;
        dayRow.observed[slot] = true;
        noteRange(dateKey, slot);
      }
      // Flag missing-file windows (no source TRJ uploaded) so they render as a
      // gray gap, matching the line chart's missing-file bands.
      for (const isoKey of missingFileKeys) {
        const match = String(isoKey).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
        if (!match) continue;
        const [, year, month, day, hourRaw, minuteRaw] = match;
        const dateKey = `${year}-${month}-${day}`;
        const slot = slotFor(hourRaw, minuteRaw);
        ensureDate(dateKey).missing[slot] = true;
        noteRange(dateKey, slot);
      }
      const heatRows = [...byDate.values()].sort((a, b) => a.key.localeCompare(b.key));
      const max = Math.max(...heatRows.flatMap((row) => row.values), 1);
      const hasMissing = heatRows.some((row) => row.missing.some(Boolean));
      return { columns, rows: heatRows, max, hasMissing, minKey, maxKey };
    }

    const columns = Array.from({ length: 24 }, (_, h) => ({ slot: h, label: fmtHour(h) }));
    const grid = Array.from({ length: 24 }, () => new Array(7).fill(0));
    const observed = Array.from({ length: 24 }, () => new Array(7).fill(false));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      let hour = dt.getUTCHours();
      let day = dt.getUTCDay();
      // Backend subtracts 1 hour for class files, add it back
      if (kind === "class") hour = (hour + 1) % 24;
      grid[hour][day] += r.count_value ?? 0;
      observed[hour][day] = true;
    }
    const max = Math.max(...grid.flat(), 1);
    return {
      rows: DAYS.map((day, dow) => ({
        key: day,
        label: day,
        dateLabel: "",
        values: Array.from({ length: 24 }, (_, h) => grid[h][dow]),
        observed: Array.from({ length: 24 }, (_, h) => observed[h][dow]),
      })),
      columns,
      max,
      hasMissing: false,
      minKey: null,
      maxKey: null,
    };
  }, [rows, kind, timeMode, missingFileKeys, intervalMinutes]);

  // ── Direction Comparison (for class files) ─────────────────────────
  // Always surface FHWA 1–13 for class completeness (zeros included). BIKE is
  // appended only when the user opts in via Include bikes.
  const classTypeKeys = useMemo(() => {
    let hasClassData = kind === "class";
    if (!hasClassData) {
      for (const r of rows) {
        if (Object.prototype.hasOwnProperty.call(r || {}, "__algClassCounts")) {
          hasClassData = true;
          break;
        }
        for (const type of r.types || []) {
          if (trjClassKey(type, true)) {
            hasClassData = true;
            break;
          }
        }
        if (hasClassData) break;
      }
    }
    if (!hasClassData) return [];
    const keys = [...ALL_FHWA_CLASS_KEYS];
    if (includeBikes) keys.push(BIKE_CLASS_KEY);
    return keys;
  }, [rows, includeBikes, kind]);

  const peakClassIntervalModel = useMemo(() => {
    const slotMinutes = intervalMinutes;
    if (classTypeKeys.length === 0) {
      return { slotMinutes, rowsBySlot: [], series: [] };
    }

    const slotsPerDay = Math.max(1, Math.ceil(1440 / slotMinutes));
    const rowsBySlot = Array.from({ length: slotsPerDay }, (_, slot) => {
      const row = { slot, label: fmtTimeSlotLabel(slot, slotMinutes) };
      classTypeKeys.forEach((key) => {
        row[key] = 0;
      });
      return row;
    });
    const visibleClassKeys = new Set(classTypeKeys);

    for (const r of rows) {
      const match = String(r.interval_start || "").match(/T(\d{2}):(\d{2})/);
      if (!match) continue;
      let hour = Number(match[1]);
      const minute = Number(match[2]);
      if (!Number.isFinite(hour) || !Number.isFinite(minute)) continue;
      const slot = Math.floor(((hour * 60) + minute) / slotMinutes);
      if (slot < 0 || slot >= slotsPerDay) continue;

      for (const [key, count] of trjRowClassCounts(r, includeBikes)) {
        if (!visibleClassKeys.has(key)) continue;
        rowsBySlot[slot][key] += count;
      }
    }

    const series = classTypeKeys
      .map((key, idx) => {
        const color = key === BIKE_CLASS_KEY
          ? (d ? "#22d3ee" : "#0891b2")
          : (SPEED_CLASS_COLORS[idx % SPEED_CLASS_COLORS.length] || (d ? "#60a5fa" : "#3b82f6"));
        let totalCount = 0;
        let peakCount = 0;
        let peakLabel = "-";
        let peakSlot = -1;
        rowsBySlot.forEach((slotRow) => {
          const value = Number(slotRow[key]) || 0;
          totalCount += value;
          if (value > peakCount) {
            peakCount = value;
            peakLabel = slotRow.label;
            peakSlot = slotRow.slot;
          }
        });
        return {
          key,
          label: trjClassLabel(key),
          color,
          totalCount,
          peakCount,
          peakLabel: totalCount > 0 ? peakLabel : "—",
          peakSlot,
          disabled: totalCount <= 0,
        };
      });

    return { slotMinutes, rowsBySlot, series };
  }, [intervalMinutes, classTypeKeys, rows, includeBikes, d]);

  const focusedPeakClassKey = pinnedPeakClassKey || hoverPeakClassKey;
  const focusedPeakClass = peakClassIntervalModel.series.find((series) => series.key === focusedPeakClassKey && series.totalCount > 0) || null;
  const activePeakClassKey = focusedPeakClass?.key || null;

  const peakClassChartMaxY = useMemo(() => {
    if (!peakClassIntervalModel.rowsBySlot.length) return 10;
    if (activePeakClassKey) {
      const maxFocused = peakClassIntervalModel.rowsBySlot.reduce(
        (mx, row) => Math.max(mx, Number(row[activePeakClassKey]) || 0),
        0,
      );
      return Math.max(5, Math.ceil(maxFocused * 1.2));
    }
    const maxAll = peakClassIntervalModel.rowsBySlot.reduce((mx, row) => {
      const local = peakClassIntervalModel.series.reduce(
        (sMax, series) => Math.max(sMax, Number(row[series.key]) || 0),
        0,
      );
      return Math.max(mx, local);
    }, 0);
    return Math.max(5, Math.ceil(maxAll * 1.15));
  }, [peakClassIntervalModel.rowsBySlot, peakClassIntervalModel.series, activePeakClassKey]);

  const peakClassTooltip = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null;
    const source = activePeakClassKey
      ? payload.filter((entry) => entry.dataKey === activePeakClassKey)
      : payload;
    const items = source
      .map((entry) => ({
        key: entry.dataKey,
        label: peakClassIntervalModel.series.find((series) => series.key === entry.dataKey)?.label || entry.dataKey,
        value: Number(entry.value) || 0,
        color: entry.color,
      }))
      .filter((entry) => (activePeakClassKey ? true : entry.value > 0))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
    if (!items.length) return null;
    return (
      <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
        <p className={`font-semibold mb-1 ${d ? "text-slate-300" : "text-slate-600"}`}>{label}</p>
        {items.map((item) => (
          <p key={item.key} style={{ color: item.color }}>
            <strong>{item.label}</strong>: {item.value.toLocaleString()}
          </p>
        ))}
      </div>
    );
  };

  // Volume series for the Volume Over Time chart: a `count` total (the whole
  // volume, like before) plus one key per movement (NT/NU/ST/SU…) so each
  // direction can be drawn as its own line.
  const directionTimeData = useMemo(() => {
    if (!volumeAnalyticsActive) return [];
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const ts = bucketTsToInterval(r.interval_start, intervalMinutes) || r.interval_start;
      if (!byTs.has(ts)) byTs.set(ts, { ts });
      const item = byTs.get(ts);
      item.count = (item.count ?? 0) + (r.count_value ?? 0);
      if (r.movement) item[r.movement] = (item[r.movement] ?? 0) + (r.count_value ?? 0);
    }
    const sorted = [...byTs.values()].sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    const firstDay = String(sorted[0]?.ts || "").slice(0, 10);
    const lastDay = String(sorted.at(-1)?.ts || "").slice(0, 10);
    const includeDate = firstDay !== lastDay || intervalMinutes >= 1440;
    const labeled = sorted.map((item) => ({
      ...item,
      label: intervalMinutes >= 1440 ? fmtIntervalDate(item.ts, includeDate) : fmtIntervalLabel(item.ts, includeDate),
    }));
    return insertMissingFileMarkers(labeled, bucketMissingFileKeys(missingFileKeys, intervalMinutes), includeDate);
  }, [volumeAnalyticsActive, rows, missingFileKeys, intervalMinutes]);

  const classHeatmap = useMemo(() => {
    if (!classHeatmapActive) return { rows: [], columns: [], max: 0 };
    const minutes = intervalMinutes;
    const byBucket = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const bucket = bucketTsToInterval(r.interval_start, minutes);
      if (!bucket) continue;
      if (!byBucket.has(bucket)) byBucket.set(bucket, {});
      const item = byBucket.get(bucket);
      for (const [key, count] of trjRowClassCounts(r, includeBikes)) {
        item[key] = (item[key] ?? 0) + count;
      }
    }
    const sortedTs = [...byBucket.keys()].sort();
    const firstDay = String(sortedTs[0] || "").slice(0, 10);
    const lastDay = String(sortedTs.at(-1) || "").slice(0, 10);
    const includeDate = firstDay !== lastDay || minutes >= 1440;
    const present = new Set(sortedTs);
    const columns = sortedTs.map((ts) => ({
      ts,
      label: fmtBucketLabel(ts, minutes, includeDate),
      missing: false,
    }));
    if (missingFileKeys?.size && sortedTs.length >= 2) {
      const startMs = parseIntervalMs(sortedTs[0]);
      const endMs = parseIntervalMs(sortedTs.at(-1));
      const missingBuckets = new Set();
      for (const key of missingFileKeys) {
        const bucket = bucketTsToInterval(key, minutes);
        if (!bucket || present.has(bucket)) continue;
        const ms = parseIntervalMs(bucket);
        if (!Number.isFinite(ms) || ms <= startMs || ms >= endMs) continue;
        missingBuckets.add(bucket);
      }
      for (const ts of missingBuckets) {
        columns.push({ ts, label: fmtBucketLabel(ts, minutes, includeDate), missing: true });
      }
      columns.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    }
    const keys = classTypeKeys.length > 0
      ? classTypeKeys
      : [...ALL_FHWA_CLASS_KEYS];
    const heatRows = keys.map((type) => ({
      type,
      values: columns.map((col) => byBucket.get(col.ts)?.[type] ?? 0),
    }));
    const max = Math.max(...heatRows.flatMap((row) => row.values), 1);
    return { columns, rows: heatRows, max, hasMissing: columns.some((col) => col.missing) };
  }, [classHeatmapActive, rows, classTypeKeys, missingFileKeys, includeBikes, intervalMinutes]);
  const plainClassGroups = useMemo(() => {
    if (!classTablesOnly) return [];
    const ids = [...new Set([
      ...(Array.isArray(locationIds) ? locationIds : []),
      ...(Array.isArray(analyticsSource?.location_ids) ? analyticsSource.location_ids : []),
    ].map((id) => String(id || "").trim()).filter(Boolean))];
    const classKeys = classHeatmap.rows.map((row) => row.type);
    const sourceForLocation = Array.isArray(analyticsSource?.results) && analyticsSource.results.length
      ? analyticsSource
      : { ...(analyticsSource || {}), results: allAnalyticsRows };
    const groupIds = ids.length ? ids : [""];
    return groupIds.map((locationId) => {
      const files = !locationId || ids.length === 1
        ? analyticsRows
        : buildTrjAnalyticsRowsForLocation(sourceForLocation, locationId, ids);
      const counts = plainClassCountsForFiles(files, classKeys, intervalMinutes);
      return {
        locationId,
        label: locationId ? `Location ${locationId}` : "All Locations",
        ...counts,
      };
    });
  }, [allAnalyticsRows, analyticsRows, analyticsSource, classHeatmap.rows, classTablesOnly, intervalMinutes, locationIds]);
  classHeatmapExportRef.current = {
    rows,
    intervals: { columns: classHeatmap.columns, minutes: intervalMinutes },
    includeBikes,
  };

  // Column-normalized class share (%): each cell is the class's share of that
  // interval bucket.
  const classShareHeatmap = useMemo(() => {
    if (!classHeatmapActive) return { columns: [], rows: [], colTotals: [], hasMissing: false };
    const minutes = intervalMinutes;
    const byBucket = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const bucket = bucketTsToInterval(r.interval_start, minutes);
      if (!bucket) continue;
      if (!byBucket.has(bucket)) byBucket.set(bucket, {});
      const item = byBucket.get(bucket);
      for (const [key, count] of trjRowClassCounts(r, includeBikes)) {
        item[key] = (item[key] ?? 0) + count;
      }
    }
    const sortedTs = [...byBucket.keys()].sort();
    const firstDay = String(sortedTs[0] || "").slice(0, 10);
    const lastDay = String(sortedTs.at(-1) || "").slice(0, 10);
    const includeDate = firstDay !== lastDay || minutes >= 1440;
    const present = new Set(sortedTs);
    const columns = sortedTs.map((ts) => ({
      ts,
      label: fmtBucketLabel(ts, minutes, includeDate),
      missing: false,
    }));
    if (missingFileKeys?.size && sortedTs.length >= 2) {
      const startMs = parseIntervalMs(sortedTs[0]);
      const endMs = parseIntervalMs(sortedTs.at(-1));
      const missingBuckets = new Set();
      for (const key of missingFileKeys) {
        const bucket = bucketTsToInterval(key, minutes);
        if (!bucket || present.has(bucket)) continue;
        const ms = parseIntervalMs(bucket);
        if (!Number.isFinite(ms) || ms <= startMs || ms >= endMs) continue;
        missingBuckets.add(bucket);
      }
      for (const ts of missingBuckets) {
        columns.push({ ts, label: fmtBucketLabel(ts, minutes, includeDate), missing: true });
      }
      columns.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    }
    const colTotals = columns.map((col) => {
      const data = byBucket.get(col.ts);
      if (!data) return 0;
      return classTypeKeys.reduce((sum, t) => sum + (data[t] ?? 0), 0);
    });
    const heatRows = classTypeKeys.map((type) => ({
      type,
      counts: columns.map((col) => byBucket.get(col.ts)?.[type] ?? 0),
      values: columns.map((col, idx) => {
        const count = byBucket.get(col.ts)?.[type] ?? 0;
        const total = colTotals[idx];
        return total > 0 ? (count / total) * 100 : 0;
      }),
    }));
    return { columns, rows: heatRows, colTotals, hasMissing: columns.some((col) => col.missing) };
  }, [classHeatmapActive, rows, classTypeKeys, missingFileKeys, includeBikes, intervalMinutes]);

  // Speed-distribution grid (ALG report style): rows are time intervals, columns
  // are speed bins (5-15 … 95+) plus a Total, and each cell is the vehicle count
  // whose recorded speed falls in that bin during that interval.
  const speedDistHeatmap = useMemo(() => {
    if (!speedHeatmapActive) return { columns: [], rows: [], max: 0, hasMissing: false };
    const minutes = intervalMinutes;
    const byBucket = new Map(); // bucket ts -> counts[] per bin
    for (const r of rows) {
      if (!hasTrjSpeedValue(r.speed_value) || !r.interval_start) continue;
      const speed = Number(r.speed_value);
      if (!Number.isFinite(speed)) continue;
      const bin = speedDistBinIndex(speed);
      if (bin < 0) continue;
      const bucket = bucketTsToInterval(r.interval_start, minutes);
      if (!bucket) continue;
      if (!byBucket.has(bucket)) {
        byBucket.set(bucket, new Array(SPEED_DIST_BINS.length).fill(0));
      }
      byBucket.get(bucket)[bin] += Number(r.count_value) || 0;
    }
    const sortedTs = [...byBucket.keys()].sort();
    const firstDay = String(sortedTs[0] || "").slice(0, 10);
    const lastDay = String(sortedTs.at(-1) || "").slice(0, 10);
    const includeDate = firstDay !== lastDay || minutes >= 1440;
    const present = new Set(sortedTs);
    const timeRows = sortedTs.map((ts) => ({
      ts,
      label: fmtBucketLabel(ts, minutes, includeDate),
      missing: false,
    }));
    if (missingFileKeys?.size && sortedTs.length >= 2) {
      const startMs = parseIntervalMs(sortedTs[0]);
      const endMs = parseIntervalMs(sortedTs.at(-1));
      const missingBuckets = new Set();
      for (const key of missingFileKeys) {
        const bucket = bucketTsToInterval(key, minutes);
        if (!bucket || present.has(bucket)) continue;
        const ms = parseIntervalMs(bucket);
        if (!Number.isFinite(ms) || ms <= startMs || ms >= endMs) continue;
        missingBuckets.add(bucket);
      }
      for (const ts of missingBuckets) {
        timeRows.push({ ts, label: fmtBucketLabel(ts, minutes, includeDate), missing: true });
      }
      timeRows.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    }
    const heatRows = timeRows.map((row) => {
      const counts = byBucket.get(row.ts) || new Array(SPEED_DIST_BINS.length).fill(0);
      const total = counts.reduce((sum, c) => sum + c, 0);
      const pcts = counts.map((c) => (total > 0 ? (c / total) * 100 : 0));
      return { key: row.ts, label: row.label, missing: row.missing, counts, total, pcts };
    });
    const max = Math.max(...heatRows.flatMap((r) => (r.missing ? [] : r.counts)), 1);
    const maxPct = Math.max(...heatRows.flatMap((r) => (r.missing ? [] : r.pcts)), 1);
    return { rows: heatRows, max, maxPct, hasMissing: timeRows.some((c) => c.missing) };
  }, [speedHeatmapActive, rows, missingFileKeys, intervalMinutes]);

  // Speed Distribution line chart (x = speed bin, y = volume): one "All" series
  // summing every vehicle into its speed bin, plus one series per FHWA class so
  // each class can be toggled on as its own line. Mirrors the heatmap binning.
  const speedVolumeData = useMemo(() => {
    // Seed every FHWA class (and All) to 0 in every bin so each series is a
    // continuous line across the whole speed range, not an isolated point.
    const points = SPEED_DIST_BINS.map((b) => {
      const point = { bin: b.key, label: b.label, speed: Number(b.top), All: 0 };
      for (const type of classTypeKeys) point[type] = 0;
      return point;
    });
    for (const r of rows) {
      if (!hasTrjSpeedValue(r.speed_value)) continue;
      const speed = Number(r.speed_value);
      if (!Number.isFinite(speed)) continue;
      const idx = speedDistBinIndex(speed);
      if (idx < 0) continue;
      const count = Number(r.count_value) || 0;
      points[idx].All += count;
      for (const [key, classCount] of trjRowClassCounts(r, includeBikes)) {
        points[idx][key] = (points[idx][key] ?? 0) + classCount;
      }
    }
    return points;
  }, [rows, classTypeKeys, includeBikes]);

  const speedDistData = useMemo(() => {
    const points = SPEED_DIST_BINS.map((b) => ({ label: b.label, All: 0 }));
    for (const r of rows) {
      if (!hasTrjSpeedValue(r.speed_value)) continue;
      const speed = Number(r.speed_value);
      if (!Number.isFinite(speed)) continue;
      const idx = speedDistBinIndex(speed);
      if (idx < 0) continue;
      points[idx].All += Number(r.count_value) || 0;
    }
    return points;
  }, [rows]);

  // 85th-percentile speed: the bin at or below which 85% of all vehicles travel
  // (standard traffic-engineering metric). Walks the All distribution and marks
  // the first bin where the cumulative share crosses 85%.
  const speedP85 = useMemo(() => {
    const total = speedVolumeData.reduce((sum, p) => sum + p.All, 0);
    if (total <= 0) return null;
    const target = total * 0.85;
    let cumulative = 0;
    for (const p of speedVolumeData) {
      cumulative += p.All;
      if (cumulative >= target) return { label: p.label };
    }
    return { label: speedVolumeData.at(-1)?.label };
  }, [speedVolumeData]);

  const directionComparisonData = useMemo(() => {
    if (kind !== "class" || direction !== "all") return [];
    const byTs = new Map();
    for (const r of rawRows.filter(row => {
      if (movement !== "all" && row.movement !== movement) return false;
      if (lane !== "all" && String(row.lane) !== lane) return false;
      if (classType !== "all" && !trjRowHasClass(row, classType)) return false;
      return true;
    })) {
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
    
    // For spans > 7 days, group by day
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
        dir1,
        dir2,
      }));
    }
    
    // For hourly data, show all 24 hours (12am-11pm) with 0 for missing hours
    const byHour = Array.from({ length: 24 }, () => ({ dir1: 0, dir2: 0 }));
    const filteredRows = rawRows.filter(row => {
      if (movement !== "all" && row.movement !== movement) return false;
      if (lane !== "all" && String(row.lane) !== lane) return false;
      if (classType !== "all" && !trjRowHasClass(row, classType)) return false;
      return true;
    });
    for (const r of filteredRows) {
      if (!r.interval_start) continue;
      const dir = r.payload?.direction;
      if (!dir) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      let hour = dt.getUTCHours();
      // Backend subtracts 1 hour for class files, add it back
      if (kind === "class") hour = (hour + 1) % 24;
      if (dir === 1) byHour[hour].dir1 += r.count_value ?? 0;
      else if (dir === 2) byHour[hour].dir2 += r.count_value ?? 0;
    }
    return byHour.map(({ dir1, dir2 }, h) => ({
      label: fmtHour(h),
      hourNum: h,
      dir1,
      dir2,
    }));
  }, [rawRows, kind, movement, lane, classType, direction]);

  // ── Day of Week Comparison ─────────────────────────────────────────
  const dayOfWeekData = useMemo(() => {
    if (timeMode === "raw") {
      const byDate = new Map();
      for (const r of rows) {
        const match = String(r.interval_start || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (!match) continue;
        const [, year, month, day] = match;
        const key = `${year}-${month}-${day}`;
        const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
        if (!byDate.has(key)) {
          byDate.set(key, {
            key,
            day: DAYS_FULL[date.getUTCDay()],
            short: DAYS[date.getUTCDay()],
            dateLabel: `${Number(month)}/${Number(day)}`,
            tickLabel: `${Number(month)}/${Number(day)} ${DAYS[date.getUTCDay()]}`,
            count: 0,
          });
        }
        byDate.get(key).count += r.count_value ?? 0;
      }
      return [...byDate.values()].sort((a, b) => a.key.localeCompare(b.key));
    }

    const byDay = new Array(7).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      const dow = dt.getUTCDay();
      byDay[dow] += r.count_value ?? 0;
    }
    return byDay.map((count, i) => ({ day: DAYS_FULL[i], short: DAYS[i], tickLabel: DAYS[i], count }));
  }, [rows, timeMode]);

  // ── Peak Hours Analysis ────────────────────────────────────────────
  const peakHoursData = useMemo(() => {
    if (timeMode === "raw") {
      const byTs = new Map();
      for (const r of rows) {
        if (!r.interval_start) continue;
        const ts = bucketTsToInterval(r.interval_start, intervalMinutes) || r.interval_start;
        byTs.set(ts, (byTs.get(ts) ?? 0) + (r.count_value ?? 0));
      }
      return [...byTs.entries()]
        .map(([ts, count]) => ({
          hour: intervalMinutes >= 1440 ? fmtIntervalDate(ts, true) : fmtIntervalLabel(ts, true),
          hourNum: ts,
          count,
        }))
        .sort((a, b) => b.count - a.count);
    }

    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      let hour = dt.getUTCHours();
      // Backend subtracts 1 hour for class files, add it back
      if (kind === "class") hour = (hour + 1) % 24;
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ hour: fmtHour(h), hourNum: h, count })).sort((a, b) => b.count - a.count);
  }, [rows, kind, timeMode, intervalMinutes]);

  // ── Hourly Volume Data (all 24 hours, 12am-11pm) ───────────────────
  const hourlyVolumeData = useMemo(() => {
    if (timeMode === "raw") {
      const byTs = new Map();
      for (const r of rows) {
        if (!r.interval_start) continue;
        const ts = bucketTsToInterval(r.interval_start, intervalMinutes) || r.interval_start;
        byTs.set(ts, (byTs.get(ts) ?? 0) + (r.count_value ?? 0));
      }
      const sorted = [...byTs.entries()].sort(([a], [b]) => a.localeCompare(b));
      if (!sorted.length) return [];
      // Fill the gaps so missing-file windows (null) stay distinct from real
      // zeros, mirroring the Volume Over Time chart.
      const filled = fillMissingIntervals(sorted, missingFileKeys, intervalMinutes);
      const firstDay = String(filled[0]?.[0] || "").slice(0, 10);
      const lastDay = String(filled.at(-1)?.[0] || "").slice(0, 10);
      const includeDate = firstDay !== lastDay;
      return filled.map(([ts, count]) => ({
        hour: intervalMinutes >= 1440 ? fmtIntervalDate(ts, includeDate) : fmtIntervalLabel(ts, includeDate),
        hourNum: ts,
        count,
        missingFile: count === null,
      }));
    }

    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      let hour = dt.getUTCHours();
      // Backend subtracts 1 hour for class files, add it back
      if (kind === "class") hour = (hour + 1) % 24;
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ hour: fmtHour(h), hourNum: h, count }));
  }, [rows, kind, timeMode, missingFileKeys, intervalMinutes]);

  // ── Per-Day Peak-Hour Statistics (ALG "STATISTICS" block) ──────────
  // Three periods (AM / Noon / PM) plus one clock-aligned peak hour in each.
  // PHF is computed for peak blocks only.
  const dailyStatistics = useMemo(() => {
    if (!detailsAnalyticsActive) return [];
    const blockDefs = dailyPeakBlocksForMode(peakMode);
    const BOUND_OF = { N: "NB", S: "SB", E: "EB", W: "WB" };
    const ALL_BOUNDS = ["NB", "SB", "EB", "WB"];
    const slotMinutes = 15;
    const slotsPerDay = 96;
    const windowSlots = peakWindowSlots(slotMinutes);

    const days = new Map();
    for (const r of dailyStatsRows) {
      const m = String(r.interval_start || "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
      if (!m) continue;
      let hour = Number(m[2]);
      if (kind === "class") hour = (hour + 1) % 24;
      const slot = hour * 4 + Math.floor(Number(m[3]) / 15);
      if (slot < 0 || slot > 95) continue;
      let day = days.get(m[1]);
      if (!day) {
        day = {
          slots: { TOTAL: new Array(slotsPerDay).fill(0) },
          present: new Array(slotsPerDay).fill(false),
          missing: new Array(slotsPerDay).fill(false),
          bounds: new Set(),
          labels: new Array(slotsPerDay).fill(null),
        };
        days.set(m[1], day);
      }
      const value = r.count_value ?? 0;
      day.present[slot] = true;
      day.slots.TOTAL[slot] += value;
      day.labels[slot] = fmtClock(slot * slotMinutes);
      const bound = BOUND_OF[String(r.movement || "").trim().toUpperCase()[0]];
      if (bound) {
        if (!day.slots[bound]) day.slots[bound] = new Array(slotsPerDay).fill(0);
        day.slots[bound][slot] += value;
        day.bounds.add(bound);
      }
    }

    for (const key of missingFileKeys) {
      const ms = parseIntervalMs(key);
      if (!Number.isFinite(ms)) continue;
      const dt = new Date(ms + (kind === "class" ? 60 * 60 * 1000 : 0));
      const dayKey = dt.toISOString().slice(0, 10);
      const day = days.get(dayKey);
      if (!day) continue;
      const slot = dt.getUTCHours() * 4 + Math.floor(dt.getUTCMinutes() / 15);
      if (slot >= 0 && slot <= 95 && !day.present[slot]) day.missing[slot] = true;
    }

    return [...days.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dayKey, day]) => {
        const dirs = ALL_BOUNDS.filter((b) => day.bounds.has(b));
        const cols = [...dirs, "TOTAL"];
        const blocks = blockDefs.map((blockDef) => {
          const startSlot = blockDef.start / slotMinutes;
          const endSlot = blockDef.end / slotMinutes;
          let covered = false;
          for (let s = startSlot; s < endSlot && !covered; s += 1) covered = day.present[s];
          const slotsByCol = Object.fromEntries(cols.map((c) => [c, day.slots[c]]));
          const { cols: colData, note, peakStart, peakStartMinutes } = covered
            ? computeDailyPeakBlockCols(slotsByCol, cols, blockDef, {
              slotMinutes,
              labels: day.labels,
              formatPeakLabel: (bestStart, labels, windowSlots) => (
                formatPeakHourRangeFromSlots(bestStart, windowSlots, {
                  labels,
                  slotMinutes,
                  formatMinute: fmtClock,
                })
              ),
            })
            : { cols: Object.fromEntries(cols.map((c) => [c, null])), note: DAILY_PEAK_NO_DATA_NOTE, peakStart: null, peakStartMinutes: null };
          return {
            key: blockDef.key,
            label: blockDef.label,
            note,
            covered,
            cols: colData,
            startSlot,
            endSlot,
            peakStart,
            peakStartMinutes,
            fixedWindow: Boolean(blockDef.fixedWindow),
          };
        });

        const byKey = Object.fromEntries(blocks.map((b) => [b.key, b]));
        const intervals = [];
        for (let s = 0; s < slotsPerDay; s += 1) {
          intervals.push({
            label: day.labels[s] || fmtClock(s * slotMinutes),
            total: day.slots.TOTAL[s],
            wins: dailyPeakWinsForSlot(s, blocks, windowSlots),
            missingFile: day.missing[s] && !day.present[s],
          });
        }
        const peaks = buildDailyPeakLegendPeaks(blocks, blockDefs);

        const dailyTotal = day.slots.TOTAL.reduce((a, v) => a + v, 0);
        const [y, mo, dd] = dayKey.split("-").map(Number);
        const dateObj = new Date(Date.UTC(y, mo - 1, dd, 12));
        const label = dateObj.toLocaleDateString("en-US", {
          weekday: "short", month: "short", day: "numeric", year: "numeric",
        });
        const shortLabel = `${mo}/${dd} ${dateObj.toLocaleDateString("en-US", { weekday: "short" })}`;
        const missingCount = day.missing.reduce((a, v, s) => a + (v && !day.present[s] ? 1 : 0), 0);
        return {
          dayKey,
          label,
          shortLabel,
          cols,
          blocks,
          intervals,
          peaks,
          dailyTotal,
          missingCount,
          windowSlots,
        };
      });
  }, [detailsAnalyticsActive, dailyStatsRows, kind, missingFileKeys, peakMode]);

  const dailyStatsPagination = useMemo(
    () => paginateDailyStatistics(dailyStatistics, { dateFilter, page: dailyStatsPage }),
    [dailyStatistics, dateFilter, dailyStatsPage],
  );

  useEffect(() => {
    setDailyStatsPage(0);
    setStatHover(null);
  }, [dateFilter, dailyStatistics]);

  useEffect(() => {
    if (dailyStatsPage !== dailyStatsPagination.page) setDailyStatsPage(dailyStatsPagination.page);
  }, [dailyStatsPagination.page, dailyStatsPage]);

  // ── Traffic Summary Metrics (Details) ──────────────────────────────
  const summaryMetrics = useMemo(() => {
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      byTs.set(r.interval_start, (byTs.get(r.interval_start) ?? 0) + (r.count_value ?? 0));
    }
    const entries = [...byTs.entries()];
    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    const dayCount = new Set(entries.map(([ts]) => String(ts).slice(0, 10))).size;
    const dailyAvg = dayCount ? Math.round(total / dayCount) : 0;

    // AM/PM peak by hour-of-day (class files carry a -1h offset, add it back).
    const byHourOfDay = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      let hour = new Date(r.interval_start).getUTCHours();
      if (kind === "class") hour = (hour + 1) % 24;
      byHourOfDay[hour] += r.count_value ?? 0;
    }
    let amPeak = { hour: null, count: 0 };
    let pmPeak = { hour: null, count: 0 };
    byHourOfDay.forEach((count, hour) => {
      const target = hour < 12 ? amPeak : pmPeak;
      if (count > target.count) {
        if (hour < 12) amPeak = { hour, count };
        else pmPeak = { hour, count };
      }
    });

    // Peak Hour Factor = peak-hour volume / (4 × peak 15-min within that hour).
    // Rows may be 1-minute event times, so fold them back to 15-minute slots first.
    const byClockHour = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const quarter = bucketTsToInterval(r.interval_start, 15);
      if (!quarter) continue;
      const match = String(quarter).match(/^(\d{4}-\d{2}-\d{2}T\d{2})/);
      if (!match) continue;
      if (!byClockHour.has(match[1])) {
        byClockHour.set(match[1], { sum: 0, peak15: 0, quarters: new Map() });
      }
      const bucket = byClockHour.get(match[1]);
      const count = r.count_value ?? 0;
      bucket.sum += count;
      const quarterCount = (bucket.quarters.get(quarter) ?? 0) + count;
      bucket.quarters.set(quarter, quarterCount);
      bucket.peak15 = Math.max(bucket.peak15, quarterCount);
    }
    let peakHourBucket = null;
    for (const bucket of byClockHour.values()) {
      if (!peakHourBucket || bucket.sum > peakHourBucket.sum) peakHourBucket = bucket;
    }
    const phf = peakHourBucket && peakHourBucket.peak15 > 0
      ? Number((peakHourBucket.sum / (4 * peakHourBucket.peak15)).toFixed(2))
      : null;

    return { total, dayCount, dailyAvg, amPeak, pmPeak, phf, peakHourVolume: peakHourBucket?.sum ?? 0 };
  }, [rows, kind]);

  // ── Interval Coverage Timeline (Data Quality) ──────────────────────
  const coverageTimeline = useMemo(() => {
    if (!qualityAnalyticsActive) return null;
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const ts = bucketTsToInterval(r.interval_start, 15);
      if (!ts) continue;
      byTs.set(ts, (byTs.get(ts) ?? 0) + (r.count_value ?? 0));
    }
    const sorted = [...byTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (sorted.length < 2) return null;
    const filled = fillMissingIntervals(sorted, missingFileKeys, 15);
    const byDay = new Map();
    let present = 0;
    let empty = 0;
    let missing = 0;
    for (const [ts, count] of filled) {
      const match = String(ts).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
      if (!match) continue;
      const [, year, month, day, hourRaw, minuteRaw] = match;
      const dayKey = `${year}-${month}-${day}`;
      if (!byDay.has(dayKey)) {
        const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
        byDay.set(dayKey, {
          key: dayKey,
          label: `${DAYS[date.getUTCDay()]} ${Number(month)}/${Number(day)}`,
          slots: new Array(96).fill(null),
          present: 0,
          empty: 0,
          missing: 0,
          volume: 0,
        });
      }
      const bucket = byDay.get(dayKey);
      const slot = Math.min(95, Number(hourRaw) * 4 + Math.floor(Number(minuteRaw) / 15));
      let status;
      if (count === null) { status = "missing"; missing++; bucket.missing++; }
      else if (count === 0) { status = "empty"; empty++; bucket.empty++; }
      else { status = "present"; present++; bucket.present++; bucket.volume += count; }
      bucket.slots[slot] = { status, count, ts };
    }
    const rowsOut = [...byDay.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((day) => {
        const tracked = day.present + day.empty + day.missing;
        return { ...day, coverage: tracked ? Math.round((day.present / tracked) * 100) : 0 };
      });
    const tracked = present + empty + missing;
    const missingSlotTs = new Set(
      rowsOut.flatMap((day) => day.slots.filter((slot) => slot?.status === "missing").map((slot) => slot.ts)),
    );
    return {
      rows: rowsOut,
      present,
      empty,
      missing,
      missingFiles: countTrjMissingFileWindows(
        activeValidationResult?.run_issues?.missing_intervals,
        missingSlotTs,
      ),
      coverage: tracked ? Math.round((present / tracked) * 100) : 0,
    };
  }, [qualityAnalyticsActive, rows, missingFileKeys, activeValidationResult]);

  // ── Data Quality Analysis ──────────────────────────────────────────
  const dataQuality = useMemo(() => {
    const qualityRows = rows;
    const totalRows = qualityRows.reduce((sum, r) => sum + (Number(r.count_value) || 0), 0);

    if (activeValidationResult) {
      const issueBreakdown = TRJ_DATA_QUALITY_SECTIONS.map((section, idx) => {
        // Flatten each section into per-row detail entries ({ file, text }) so the
        // Issue Breakdown bars can expand into a File-Results-style drop-down.
        const details = [];
        if (section.scope === "run") {
          for (const item of activeValidationResult.run_issues?.[section.key] || []) {
            details.push({ file: item.file_name || "", text: section.detail(item) });
          }
        } else {
          for (const file of activeValidationResult.results || []) {
            for (const item of file.issues?.[section.key] || []) {
              details.push({ file: file.file_name || "", text: section.detail(item) });
            }
          }
        }
        return {
          label: section.label,
          count: details.length,
          details,
          color: [
            d ? "#ef4444" : "#dc2626",
            d ? "#f59e0b" : "#d97706",
            d ? "#f97316" : "#ea580c",
            d ? "#ec4899" : "#db2777",
            d ? "#8b5cf6" : "#7c3aed",
            d ? "#06b6d4" : "#0891b2",
          ][idx % 6],
        };
      });
      const totalIssues = Number(activeValidationResult.total_issues || 0);
      return {
        missingTimestamps: issueBreakdown.find((item) => item.label === "Missing Time")?.count || 0,
        nullValues: issueBreakdown.find((item) => item.label === "Missing Count")?.count || 0,
        negativeValues: 0,
        nonNumericalValues: issueBreakdown.find((item) => item.label === "Invalid Count")?.count || 0,
        duplicateTimestamps: [],
        zeroValues: 0,
        extremeValues: [],
        issueBreakdown,
        totalIssues,
        totalRows,
        qualityScore: totalRows > 0
          ? Math.max(0, Math.round(((totalRows - totalIssues) / totalRows) * 100))
          : 100,
      };
    }

    const issues = {
      missingTimestamps: 0,
      nullValues: 0,
      negativeValues: 0,
      nonNumericalValues: 0,
      duplicateTimestamps: [],
      zeroValues: 0,
      extremeValues: [],
    };
    const seenTimestamps = new Map();
    
    // Smart threshold using IQR method (adapts to data distribution)
    const allCounts = qualityRows.map(r => r.count_value ?? 0).filter(v => typeof v === 'number' && !isNaN(v) && v > 0);
    let extremeThreshold = 0;
    if (allCounts.length >= 4) {
      const sorted = [...allCounts].sort((a, b) => a - b);
      const q1Index = Math.floor(sorted.length * 0.25);
      const q3Index = Math.floor(sorted.length * 0.75);
      const q1 = sorted[q1Index];
      const q3 = sorted[q3Index];
      const iqr = q3 - q1;
      // Use 5×IQR for super extreme outliers (more conservative detection)
      extremeThreshold = q3 + (5 * iqr);
    }

    for (const r of qualityRows) {
      // Missing or null timestamps
      if (!r.interval_start) {
        issues.missingTimestamps++;
        continue;
      }
      
      // Duplicate grouped records must match the full grouped identity.
      // Shared timestamps are normal because one interval can contain many movements/classes.
      const direction = r.payload?.direction;
      const tsKey = [
        r.interval_start,
        r.movement ?? "",
        r.entry_name ?? "",
        r.exit_name ?? "",
        r.lane ?? "",
        direction ?? "",
        JSON.stringify([...(r.types || [])].map((type) => String(type).trim().toUpperCase()).sort()),
      ].join("|");
      if (seenTimestamps.has(tsKey)) {
        issues.duplicateTimestamps.push({
          timestamp: r.interval_start,
          movement: r.movement,
          lane: r.lane,
          direction: direction || null,
        });
      }
      seenTimestamps.set(tsKey, true);
      
      const val = r.count_value;
      
      // Null/undefined values
      if (val == null) {
        issues.nullValues++;
        continue;
      }
      
      // Non-numerical values
      if (typeof val !== 'number' || isNaN(val)) {
        issues.nonNumericalValues++;
        continue;
      }
      
      // Negative values
      if (val < 0) {
        issues.negativeValues++;
      }
      
      // Zero values
      if (val === 0) {
        issues.zeroValues++;
      }
      
      // Extreme values (using adaptive IQR-based threshold)
      if (val > extremeThreshold && extremeThreshold > 0) {
        issues.extremeValues.push({
          timestamp: r.interval_start,
          value: val,
          threshold: Math.round(extremeThreshold),
        });
      }
    }

    const totalIssues = 
      issues.missingTimestamps + 
      issues.nullValues + 
      issues.negativeValues + 
      issues.nonNumericalValues + 
      issues.duplicateTimestamps.length + 
      issues.extremeValues.length;

    return { 
      ...issues, 
      totalIssues,
      totalRows,
      qualityScore: totalRows > 0 
        ? Math.max(0, Math.round(((totalRows - totalIssues) / totalRows) * 100))
        : 100,
    };
  }, [rows, activeValidationResult, d]);

  // ── Anomaly Detection (Volume Over Time) ───────────────────────────
  const volumeAnomalies = useMemo(() => {
    if (timeData.length < 3) {
      return { anomalies: [], suddenDrops: [], suddenSpikes: [], changeSegments: [], data: timeData };
    }

    const points = timeData.map((point, index) => ({
      index,
      label: point.label,
      // Missing-file gaps are null → coerce to NaN so detectSuddenEdges skips
      // them; otherwise Number(null) === 0 would read as a real drop/spike.
      value: point.count == null ? NaN : Number(point.count),
    }));
    const anomalies = detectSuddenEdges(points).map((anomaly) => ({
      ...anomaly,
      baseline: Math.round(anomaly.baseline),
      nextLevel: Math.round(anomaly.nextLevel),
      change: Math.round(anomaly.change),
      absChange: Math.round(anomaly.absChange),
      pctChange: Math.round(anomaly.pctChange * 100),
      localNoise: Number(anomaly.localNoise.toFixed(2)),
    }));
    
    const changeSegments = anomalies
      .filter((anomaly) => anomaly.index > 0)
      .map((anomaly, idx) => ({ ...anomaly, key: `suddenChange${idx}` }));

    return {
      anomalies,
      suddenDrops: anomalies.filter((anomaly) => anomaly.type === "drop"),
      suddenSpikes: anomalies.filter((anomaly) => anomaly.type === "spike"),
      changeSegments,
      data: timeData.map((point, i) => {
        const anomaly = anomalies.find((item) => item.index === i);
        const output = {
          ...point,
          isAnomaly: Boolean(anomaly),
          anomalyType: anomaly?.type || null,
        };
        for (const segment of changeSegments) {
          if (i === segment.index || i === segment.index - 1) {
            output[segment.key] = point.count;
          }
        }
        return output;
      }),
    };
  }, [timeData]);

  // ── Missing-file gray bands (contiguous gaps) for the volume chart ──
  const missingFileSpans = useMemo(
    () => buildMissingFileSpans(volumeAnomalies.data),
    [volumeAnomalies.data],
  );
  const directionMissingFileSpans = useMemo(
    () => buildMissingFileSpans(directionTimeData),
    [directionTimeData],
  );
  // Interval Distribution bar chart keys its x-axis on `hour`, not `label`.
  const intervalDistMissingSpans = useMemo(
    () => (timeMode === "raw" ? buildMissingFileSpans(hourlyVolumeData, "hour") : []),
    [hourlyVolumeData, timeMode],
  );

  // ── Styles ─────────────────────────────────────────────────────────
  // Per-direction sudden-change detection keyed on movement, so the multi-line
  // Volume Over Time chart gets amber overlay segments and a review list.
  const directionAnomalies = useMemo(() => {
    // Series drawn on the chart: the aggregate "count" total plus each movement.
    const seriesKeys = ["count", ...movements];
    if (directionTimeData.length < 3) {
      return { anomalies: [], changeSegments: [], flatSegments: [], data: directionTimeData };
    }
    const chartData = directionTimeData.map((point) => {
      if (point.missingFile) return { ...point };
      const output = { ...point };
      for (const key of seriesKeys) output[key] = Number(point[key] ?? 0);
      return output;
    });
    const anomalies = [];
    const flatlines = [];
    for (const key of seriesKeys) {
      const points = chartData.map((point, index) => ({
        index,
        label: point.label,
        value: point.missingFile ? NaN : Number(point[key] ?? 0),
      }));
      anomalies.push(
        ...detectSuddenEdges(points).map((anomaly) => ({
          ...anomaly,
          series: key,
          // Only movement series get a direction label; "count" is the whole volume.
          direction: key === "count" ? null : key,
          baseline: Math.round(anomaly.baseline),
          nextLevel: Math.round(anomaly.nextLevel),
          change: Math.round(anomaly.change),
          absChange: Math.round(anomaly.absChange),
          pctChange: Math.round(anomaly.pctChange * 100),
          localNoise: Number(anomaly.localNoise.toFixed(2)),
        })),
      );
      flatlines.push(
        ...detectFlatlines(points).map((flat) => ({
          ...flat,
          series: key,
          direction: key === "count" ? null : key,
          baseline: Math.round(flat.baseline),
        })),
      );
    }
    // Flatlines surface in the same review list / red overlay as sudden edges,
    // tagged type "flatline" so the UI can label them distinctly. `index` mirrors
    // an edge anomaly's so existing visibility filtering / sorting just works.
    for (const flat of flatlines) {
      anomalies.push({
        type: "flatline",
        series: flat.series,
        direction: flat.direction,
        index: flat.startIndex,
        label: flat.label,
        baseline: flat.baseline,
        nextLevel: 0,
        change: -flat.baseline,
        absChange: flat.baseline,
        pctChange: 100,
        length: flat.length,
      });
    }
    anomalies.sort((a, b) => a.index - b.index || String(a.series).localeCompare(String(b.series)));
    const changeSegments = anomalies
      .filter((anomaly) => anomaly.type !== "flatline" && anomaly.index > 0)
      .map((anomaly, idx) => ({ ...anomaly, key: `${anomaly.series}SuddenChange${idx}` }));
    for (const segment of changeSegments) {
      chartData[segment.index - 1][segment.key] = chartData[segment.index - 1][segment.series];
      chartData[segment.index][segment.key] = chartData[segment.index][segment.series];
    }
    // A flat run gets an amber line at 0 spanning its whole length (not
    // just the entry edge), so the sustained outage reads across the chart.
    const flatSegments = flatlines.map((flat, idx) => ({
      ...flat,
      type: "flatline",
      key: `${flat.series}Flatline${idx}`,
    }));
    for (const segment of flatSegments) {
      for (let i = segment.startIndex; i <= segment.endIndex; i++) {
        if (chartData[i] && !chartData[i].missingFile) chartData[i][segment.key] = 0;
      }
    }
    return { anomalies, changeSegments, flatSegments, data: chartData };
  }, [directionTimeData, movements]);

  // The Volume Over Time chart always uses the combined series (aggregate
  // "count" + per-direction lines); pills control which are visible. The shared
  // Filters → Time range selection trims rows for every analytics view.
  const volumeChart = directionAnomalies;
  const volumeChartSpans = directionMissingFileSpans;

  const volumeChartRenderData = useMemo(() => volumeChart.data, [volumeChart.data]);
  const volumeChartDisplayData = useMemo(() => {
    const data = volumeChartRenderData;
    if (!data.length) return data;
    const seriesKeys = ["count", ...movements];
    const lineByKey = Object.fromEntries(
      seriesKeys.map((key) => [key, buildMissingFileGapLineValues(data, key)]),
    );
    return data.map((row, index) => {
      const output = { ...row, lineCount: lineByKey.count[index] };
      for (const dir of movements) {
        output[`${dir}Line`] = lineByKey[dir][index];
      }
      return output;
    });
  }, [volumeChartRenderData, movements]);
  const volumeChartRenderSpans = useMemo(
    () => buildMissingFileSpans(volumeChartRenderData),
    [volumeChartRenderData],
  );

  // Re-arm the one-shot reveal animation only when the underlying dataset
  // changes (new upload / interval filter). Start/End filtering and
  // orientation switches leave volumeChart.data untouched, so those stay snappy.
  useEffect(() => {
    setVolumeAnimate(true);
  }, [volumeChart.data]);

  const handleOverviewLayoutChange = useCallback((nextLayout) => {
    if (nextLayout === overviewLayout) return;
    // Skip the left-to-right reveal and overlay fade so axes/lines snap to the
    // new orientation instead of interpolating for VOLUME_ANIM_MS.
    setVolumeAnimate(false);
    setShowVolumeAnomalyOverlays(true);
    setOverviewLayout(nextLayout);
  }, [overviewLayout]);

  useEffect(() => {
    const el = volumeChartViewportRef.current;
    if (!el || chartTab !== "overview" || overviewTab !== "volume") return undefined;
    const vertical = overviewLayout === "vertical";
    const update = () => {
      const size = vertical ? el.clientHeight : el.clientWidth;
      if (size > 0) setVolumeChartViewportSize(size);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [chartTab, overviewTab, overviewLayout, timeInterval, volumeChartRenderData.length]);

  useEffect(() => {
    setShowVolumeAnomalyOverlays(false);
    if (chartTab !== "overview" || overviewTab !== "volume") return undefined;
    const timer = window.setTimeout(
      () => setShowVolumeAnomalyOverlays(true),
      VOLUME_ANIM_MS + VOLUME_OVERLAY_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [volumeChart.data, timeInterval, chartTab, overviewTab]);

  const volumeMissingCount = volumeChartRenderSpans.length;
  // Series currently visible on the chart: "All" (aggregate count) plus each
  // toggled-on direction. The amber overlays are scoped to these (so a
  // direction's flat-zero line only draws once that direction is toggled on).
  const visibleVolumeSeries = new Set([...(showAllVolume ? ["count"] : []), ...visibleDirections]);
  // The Sudden Change Review list is broader than the chart: a direction can
  // flatline (a sustained outage) while the aggregate "All" line stays healthy
  // because the other direction keeps counting, so that outage never shows on the
  // All line. List every direction's flatline whenever "All" is shown — even for
  // directions not individually toggled on — so it isn't silently missed. Sudden
  // drops/spikes stay scoped to the visible series.
  const visibleVolumeAnomalies = volumeChart.anomalies.filter(
    (a) =>
      (visibleVolumeSeries.has(a.series) || (a.type === "flatline" && showAllVolume)),
  );

  // ── Every Issue-Breakdown issue, mapped to its 15-min interval ─────
  // Merges the validation issues (intervalIssuesByTs) with the anomaly-derived
  // issues (Volume Drops/Spikes, Flatlines) so the Interval Coverage cells can
  // surface the full set of problems the Issue Breakdown lists. Anomalies are
  // located via the `index` they carry into their source time series, which
  // exposes the interval's `ts`.
  const coverageIssuesByTs = useMemo(() => {
    const byTs = new Map();
    const toKey = (ts) => {
      const ms = parseIntervalMs(ts);
      return Number.isFinite(ms) ? intervalIsoFromMs(ms) : null;
    };
    const add = (ts, entry) => {
      const key = toKey(ts);
      if (!key) return;
      if (!byTs.has(key)) byTs.set(key, []);
      byTs.get(key).push(entry);
    };
    // 1) Validation issues already keyed by ISO interval.
    for (const [key, entries] of intervalIssuesByTs) {
      if (!byTs.has(key)) byTs.set(key, []);
      byTs.get(key).push(...entries);
    }
    // 2) Volume drops/spikes — keyed off the aggregate time series.
    for (const a of volumeAnomalies.anomalies) {
      add(volumeAnomalies.data[a.index]?.ts, {
        label: "Volume Drops/Spikes",
        file: "",
        text: `${a.type} ${a.baseline.toLocaleString()} -> ${a.nextLevel.toLocaleString()} (${a.change > 0 ? "+" : "-"}${a.pctChange}%)`,
      });
    }
    // 3) Flatlines — a sustained zero outage spanning `length` intervals; mark
    // every interval in the span so the whole outage lights up.
    for (const a of directionAnomalies.anomalies) {
      if (a.type !== "flatline") continue;
      const span = Math.max(1, a.length || 1);
      for (let i = 0; i < span; i++) {
        add(directionAnomalies.data[a.index + i]?.ts, {
          label: "Flatlines",
          file: "",
          text: `${a.direction || "All"} flat at 0 for ${a.length} interval${a.length === 1 ? "" : "s"} (was ${a.baseline.toLocaleString()})`,
        });
      }
    }
    return byTs;
  }, [intervalIssuesByTs, volumeAnomalies, directionAnomalies]);

  // Layer the merged issues onto the coverage timeline: tag each slot with its
  // issues and recompute the per-day / total issue counts.
  const coverageWithIssues = useMemo(() => {
    if (!coverageTimeline) return null;
    let issues = 0;
    const issueCounts = { anomaly: 0, missingData: 0, error: 0 };
    const rowsOut = coverageTimeline.rows.map((day) => {
      let dayIssues = 0;
      const slots = day.slots.map((slot) => {
        if (!slot) return slot;
        const slotIssues = coverageIssuesByTs.get(slot.ts) || [];
        const withIssues = { ...slot, issues: slotIssues };
        // Missing-file cells render gray (not an issue color), so don't tally
        // them here even if a missing-data entry happens to share the slot.
        const cat = slot.status === "missing" ? null : coverageIssueCategory(withIssues);
        if (cat) { dayIssues++; issues++; issueCounts[cat]++; }
        return withIssues;
      });
      return { ...day, slots, issues: dayIssues };
    });
    return { ...coverageTimeline, rows: rowsOut, issues, issueCounts };
  }, [coverageTimeline, coverageIssuesByTs]);

  const coveragePagination = useMemo(
    () => paginateCoverageRows(coverageWithIssues?.rows, { page: coveragePage }),
    [coverageWithIssues, coveragePage],
  );
  const coverageMissingFileCount = coverageWithIssues
    ? (coverageWithIssues.missingFiles > 0 ? coverageWithIssues.missingFiles : coverageWithIssues.missing)
    : 0;

  useEffect(() => {
    setCoveragePage(0);
    setCoverageHover(null);
  }, [coverageWithIssues, dateFilter]);

  useEffect(() => {
    if (coveragePage !== coveragePagination.page) setCoveragePage(coveragePagination.page);
  }, [coveragePagination.page, coveragePage]);

  const card = d ? "rounded-xl border bg-slate-800/50 border-slate-700/50" : "rounded-xl border bg-white border-slate-200";
  const accentColor = d ? "#38bdf8" : "#3b82f6";
  const accentStroke = d ? "#0ea5e9" : "#2563eb";
  const barColor = d ? "#818cf8" : "#6366f1";
  const axisColor = d ? "#94a3b8" : "#0f172a";
  const labelColor = d ? "#cbd5e1" : "#475569";
  const gridColor = d ? "rgba(71,85,105,0.2)" : "rgba(148,163,184,0.15)";
  const secTitle = `text-[11px] font-extrabold uppercase tracking-wider mb-3 ${d ? "text-slate-400" : "text-slate-900"}`;
  const peakTop10 = peakHoursData.slice(0, 10);
  const peakTop10Total = peakTop10.reduce((sum, item) => sum + (Number(item.count) || 0), 0);
  const { needsScroll: dateDistributionNeedsScroll, chartWidth: dateDistributionChartWidth } = getDateDistributionScrollConfig(timeMode, dayOfWeekData.length);
  const peakRankColor = (idx) => {
    if (idx === 0) return { bg: "#EEEDFE", color: "#3C3489" };
    if (idx === 1) return { bg: "#E6F1FB", color: "#0C447C" };
    if (idx === 2) return { bg: "#E1F5EE", color: "#085041" };
    return { bg: d ? "rgba(71,85,105,0.25)" : "rgba(226,232,240,0.7)", color: d ? "#94a3b8" : "#64748b" };
  };
  const mutedLabel = d ? "text-slate-400" : "text-slate-600";
  const strongText = d ? "text-slate-100" : "text-slate-900";
  const peakRowBorder = d ? "border-slate-700/40" : "border-slate-100";
  const peakThClass = `pb-2 text-[10px] font-bold uppercase tracking-wider ${mutedLabel}`;

  const chipBase = "text-[11px] px-2.5 py-0.5 rounded-full border font-medium cursor-pointer select-none transition-all duration-150";
  const chipOn = d ? "bg-sky-500/20 border-sky-400/60 text-sky-300" : "bg-blue-100 border-blue-300 text-blue-700";
  const chipOff = d ? "border-slate-600/50 text-slate-400 hover:border-slate-500 hover:text-slate-300" : "border-slate-200 text-slate-500 hover:border-slate-300";
  const heatLow = d ? "rgba(30,41,59,0.35)" : "rgba(241,245,249,0.8)";
  // A real in-range zero reads as a light green box (still on the green end of
  // the heat scale, but lighter than the smallest non-zero count) so it's clearly
  // "counted, but nothing here" — distinct from the blank `heatLow` used for
  // out-of-range slots (before data starts / after it ends).
  const heatZero = d ? "rgba(34,197,94,0.28)" : "#dcfce7";
  const heatGradient = d
    ? "linear-gradient(to right, #0f3b2e, #16a34a, #eab308, #f97316, #ef4444)"
    : "linear-gradient(to right, #dcfce7, #22c55e, #eab308, #f97316, #dc2626)";
  // Diagonal gray hatch for missing-file windows — neutral so it reads as
  // "no file" rather than an error, and distinct from the heat scale (whose
  // high end is red) and the red anomaly overlays. Consistent with the line
  // chart's bands. Slate-400 (dark) / slate-500 (light) stay visible in both modes.
  const missingCellBg = d
    ? "repeating-linear-gradient(45deg, rgba(148,163,184,0.6) 0, rgba(148,163,184,0.6) 2px, rgba(148,163,184,0.15) 2px, rgba(148,163,184,0.15) 4px)"
    : "repeating-linear-gradient(45deg, rgba(100,116,139,0.55) 0, rgba(100,116,139,0.55) 2px, rgba(100,116,139,0.12) 2px, rgba(100,116,139,0.12) 4px)";

  function heatBg(val, max = heatmap.max) {
    if (!val) return heatZero;
    return heatColorAt(max > 0 ? val / max : 0);
  }

  // Light row/column metadata for the Class Overview grids. For a many-day run
  // `columns` is every 15-min interval, but these are tiny { key, label } objects
  // (no per-cell allocation/formatting), so building them is cheap. The heavy
  // cell objects are built on demand by the getCell* callbacks below — only for
  // the cells the virtualized grid actually renders.
  const classColMeta = useMemo(
    () => classHeatmap.columns.map((col) => ({ key: col.ts, label: col.label })),
    [classHeatmap],
  );
  const classRowMeta = useMemo(
    () => classHeatmap.rows.map((row) => ({
      key: row.type,
      label: trjClassLabel(row.type),
      title: trjClassLabel(row.type),
    })),
    [classHeatmap],
  );
  const getClassCountCell = useCallback((r, c) => {
    const val = classHeatmap.rows[r].values[c];
    return {
      value: val,
      // A real zero shows "0" (like the speed heatmap); missing-file cells are
      // flagged separately below and render as the gray gap instead.
      display: val === 0 ? "0" : fmtHeatVal(val),
      missing: classHeatmap.columns[c].missing,
      color: heatBg(val, classHeatmap.max),
      primary: val.toLocaleString(),
      secondary: "vehicles",
    };
  // heatBg closes over `d` (via heatLow); rebuild when the heatmap or theme changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classHeatmap, d]);

  const classShareColMeta = useMemo(
    () => classShareHeatmap.columns.map((col) => ({ key: col.ts, label: col.label })),
    [classShareHeatmap],
  );
  const classShareRowMeta = useMemo(
    () => classShareHeatmap.rows.map((row) => ({
      key: row.type,
      label: trjClassLabel(row.type),
      title: trjClassLabel(row.type),
    })),
    [classShareHeatmap],
  );
  const getClassShareCell = useCallback((r, c) => {
    const row = classShareHeatmap.rows[r];
    const val = row.values[c];
    return {
      value: val,
      // A real zero share shows "0" on a light-green box, matching the count
      // heatmap and the speed percentage twin.
      display: fmtPctTrim(val),
      missing: classShareHeatmap.columns[c].missing,
      color: val > 0 ? heatColorAt(Math.min(1, val / 100)) : heatZero,
      primary: val >= 0.05 ? `${val.toFixed(1)}%` : "0%",
      secondary: `${row.counts[c].toLocaleString()} of ${(classShareHeatmap.colTotals[c] ?? 0).toLocaleString()} veh`,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classShareHeatmap, d]);

  // Volume Hour×Day grid metadata + lazy cell builder (same pattern as Class).
  const volumeColMeta = useMemo(
    () => heatmap.columns.map((col) => ({
      key: col.slot,
      slot: col.slot,
      label: col.label,
      title: col.label,
      // Start time only — same as vertical row labels, so 15-min headers don't overflow.
      rowLabel: timeMode === "raw" ? fmtTimeSlotLabel(col.slot, intervalMinutes) : col.label,
    })),
    [heatmap, timeMode, intervalMinutes],
  );
  const volumeRowMeta = useMemo(
    () => heatmap.rows.map((row) => ({
      key: row.key,
      label: row.dateLabel ? `${row.dateLabel} ${row.label}` : row.label,
    })),
    [heatmap],
  );
  const getVolumeCell = useCallback((r, c) => {
    const row = heatmap.rows[r];
    const val = row.values[c];
    const missing = row.missing?.[c];
    const noData = !missing && !row.observed?.[c];
    // Out-of-range and unobserved slots render blank; a recorded zero remains
    // green, and a missing source file keeps its striped marker.
    const key = `${row.key}:${String(c).padStart(2, "0")}`;
    const outOfRange =
      !missing && heatmap.minKey !== null && (key < heatmap.minKey || key > heatmap.maxKey);
    if (outOfRange || noData) {
      return {
        value: 0,
        display: "",
        missing: false,
        noData: true,
        color: heatLow,
        primary: "",
        secondary: "no data",
      };
    }
    return {
      value: val,
      // A real zero shows "0" (like the speed heatmap); missing-file cells are
      // flagged separately below and render as the gray gap instead.
      display: val === 0 ? "0" : fmtHeatVal(val),
      missing,
      color: heatBg(val),
      primary: val.toLocaleString(),
      secondary: "vehicles",
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heatmap, d]);

  // Per-category issue colors. Anomalies (volume/flatline) read orange, missing
  // data reads a warm gold (wrong-but-not-fatal), and everything else is red.
  const ISSUE_COLORS = {
    anomaly: d ? "#fb923c" : "#ea580c",      // orange — volume drops/spikes & flatlines
    missingData: d ? "#fbbf24" : "#b45309",  // warm gold — missing data / intervals
    error: d ? "#f87171" : "#dc2626",        // red — all other issues
  };

  function coverageColor(slot) {
    if (!slot) return heatLow;
    // Missing file (no source uploaded) stays gray and wins over any issue
    // overlay — the whole interval is absent, so that's the headline status.
    if (slot.status === "missing") return d ? "#94a3b8" : "#64748b";
    // Otherwise color by the slot's most meaningful issue category.
    const cat = coverageIssueCategory(slot);
    if (cat) return ISSUE_COLORS[cat];
    // Empty intervals (file present, zero count) are valid coverage, so they
    // read as green "with data" rather than a warm tone that clashes with the
    // gold missing-data cells.
    return d ? "#22c55e" : "#16a34a";
  }

  const qualityIssueBreakdown = [
    ...(dataQuality.issueBreakdown || [
      { label: "Missing Timestamps", count: dataQuality.missingTimestamps, color: d ? "#ef4444" : "#dc2626" },
      { label: "Null Values", count: dataQuality.nullValues, color: d ? "#f59e0b" : "#d97706" },
      { label: "Non-Numerical Values", count: dataQuality.nonNumericalValues, color: d ? "#f97316" : "#ea580c" },
      { label: "Negative Values", count: dataQuality.negativeValues, color: d ? "#ec4899" : "#db2777" },
      { label: "Duplicate Timestamps", count: dataQuality.duplicateTimestamps.length, color: d ? "#8b5cf6" : "#7c3aed" },
      { label: "Extreme Values", count: dataQuality.extremeValues.length, color: d ? "#06b6d4" : "#0891b2" },
    ]),
    {
      label: "Volume Drops/Spikes",
      count: volumeAnomalies.anomalies.length,
      color: d ? "#ef4444" : "#dc2626",
      // Anomalies come from the aggregate time series, not a single file, so there
      // is no file name to show — the time + magnitude carries the detail instead.
      details: volumeAnomalies.anomalies.map((a) => ({
        file: "",
        text: `${a.label} — ${a.type} ${a.baseline.toLocaleString()} -> ${a.nextLevel.toLocaleString()} (${a.change > 0 ? "+" : "-"}${a.pctChange}%)`,
      })),
    },
    {
      label: "Flatlines",
      count: directionAnomalies.anomalies.filter((a) => a.type === "flatline").length,
      color: d ? "#f43f5e" : "#e11d48",
      details: directionAnomalies.anomalies
        .filter((a) => a.type === "flatline")
        .map((a) => ({
          file: "",
          text: `${a.direction || "All"} @ ${a.label} — flat at 0 for ${a.length} interval${a.length === 1 ? "" : "s"} (was ${a.baseline.toLocaleString()})`,
        })),
    },
  ];
  const displayedTotalIssues = qualityIssueBreakdown.reduce((sum, issue) => sum + (Number(issue.count) || 0), 0);
  const rankedQualityIssues = [...qualityIssueBreakdown].sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));
  const clearQualityCategories = rankedQualityIssues.filter((issue) => !(Number(issue.count) > 0));
  const primaryQualityCategories = displayedTotalIssues > 0
    ? rankedQualityIssues.filter((issue) => Number(issue.count) > 0)
    : rankedQualityIssues;
  const qualityCategoriesAffected = qualityIssueBreakdown.filter((issue) => (Number(issue.count) || 0) > 0).length;
  const qualityCategoryTotal = qualityIssueBreakdown.length;
  const trjIntervalsWithData = coverageWithIssues
    ? (Number(coverageWithIssues.present) || 0) + (Number(coverageWithIssues.empty) || 0)
    : null;
  const trjIntervalsMissing = coverageWithIssues ? (Number(coverageWithIssues.missing) || 0) : null;
  const trjIntervalsExpected = trjIntervalsWithData == null ? null : trjIntervalsWithData + trjIntervalsMissing;
  const trjCoveragePct = trjIntervalsExpected > 0
    ? Math.round((trjIntervalsWithData / trjIntervalsExpected) * 100)
    : null;
  const noData = rows.length === 0;

  // Visibility pills for the Volume Over Time chart. "All" (the whole-volume
  // aggregate line) is on by default; each direction line is off until toggled
  // on. Multi-select — turning on 3 directions draws 3 lines.
  function renderDirectionVisibilityControls() {
    if (movements.length < 2) return null;
    return (
      <div className="flex flex-wrap items-center gap-1.5 mb-3 shrink-0">
        <button
          type="button"
          onClick={() => setShowAllVolume((v) => !v)}
          title={showAllVolume ? "Hide total volume" : "Show total volume"}
          className="text-[10px] px-2 py-0.5 rounded-full border font-medium inline-flex items-center gap-1 transition-all duration-150"
          style={
            showAllVolume
              ? { borderColor: accentStroke, color: accentStroke }
              : { borderColor: d ? "#334155" : "#e2e8f0", color: d ? "#475569" : "#cbd5e1" }
          }
        >
          <span
            className="w-2 h-2 rounded-full"
            style={{
              backgroundColor: showAllVolume ? accentStroke : "transparent",
              border: `1px solid ${showAllVolume ? accentStroke : (d ? "#475569" : "#cbd5e1")}`,
            }}
          />
          All
        </button>
        {movements.map((dir) => {
          const color = overviewVolumeDirectionColor(movements.indexOf(dir) + 1);
          const visible = visibleDirections.has(dir);
          return (
            <button
              key={dir}
              type="button"
              onClick={() =>
                setVisibleDirections((prev) => {
                  const next = new Set(prev);
                  if (next.has(dir)) next.delete(dir);
                  else next.add(dir);
                  return next;
                })
              }
              title={visible ? `Hide ${dir}` : `Show ${dir}`}
              className="text-[10px] px-2 py-0.5 rounded-full border font-medium inline-flex items-center gap-1 transition-all duration-150"
              style={
                visible
                  ? { borderColor: color, color }
                  : { borderColor: d ? "#334155" : "#e2e8f0", color: d ? "#475569" : "#cbd5e1" }
              }
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{
                  backgroundColor: visible ? color : "transparent",
                  border: `1px solid ${visible ? color : (d ? "#475569" : "#cbd5e1")}`,
                }}
              />
              {dir}
            </button>
          );
        })}
      </div>
    );
  }

  function renderVolumeSuddenChangeReview({ bordered = true } = {}) {
    return (
      <div className={`${bordered ? `mt-3 pt-3 border-t ${d ? "border-slate-700/50" : "border-slate-200"}` : ""} space-y-2`}>
        <p className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>
          Sudden Change Review
        </p>
        {visibleVolumeAnomalies.length > 0 ? (
          <div className={`space-y-1.5 max-h-28 overflow-y-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}>
            {visibleVolumeAnomalies.map((anomaly, idx) => {
              const eventColor = VOLUME_ANOMALY_COLOR;
              return (
                <div key={idx} className={`text-[11px] flex items-center gap-2 rounded-md px-2 py-1.5 ${d ? "bg-red-950/20 text-slate-300" : "bg-red-50 text-slate-700"}`}>
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: eventColor }} />
                  {anomaly.direction && <span className="font-semibold">{anomaly.direction}</span>}
                  <span className="font-medium">{anomaly.label}</span>
                  <span className="uppercase text-[9px] font-bold" style={{ color: eventColor }}>
                    {anomaly.type}
                  </span>
                  {anomaly.type === "flatline" ? (
                    <span className={d ? "text-slate-400" : "text-slate-500"}>
                      flat at 0 from {anomaly.baseline.toLocaleString()} · {anomaly.length} interval{anomaly.length === 1 ? "" : "s"}
                    </span>
                  ) : (
                    <>
                      <span className={d ? "text-slate-400" : "text-slate-500"}>
                        {anomaly.baseline.toLocaleString()} {"->"} {anomaly.nextLevel.toLocaleString()}
                      </span>
                      <span className="ml-auto font-semibold" style={{ color: eventColor }}>
                        {anomaly.change > 0 ? "+" : "-"}{anomaly.pctChange}%
                      </span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className={`text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
            No sudden changes detected using baseline, absolute change, percentage change, and robust score checks.
          </p>
        )}
      </div>
    );
  }

  // Visibility pills for the Speed Distribution line chart. "All" (total volume
  // by speed) is on by default; each FHWA class line is off until toggled on.
  function renderSpeedClassVisibilityControls() {
    return (
      <div className="flex flex-wrap items-center gap-1.5 mb-3">
        <button
          type="button"
          onClick={() => setShowAllSpeedVolume((v) => !v)}
          title={showAllSpeedVolume ? "Hide total volume" : "Show total volume"}
          className="text-[10px] px-2 py-0.5 rounded-full border font-medium inline-flex items-center gap-1 transition-all duration-150"
          style={
            showAllSpeedVolume
              ? { borderColor: accentStroke, color: accentStroke }
              : { borderColor: d ? "#334155" : "#e2e8f0", color: d ? "#475569" : "#cbd5e1" }
          }
        >
          <span
            className="w-2 h-2 rounded-full"
            style={{
              backgroundColor: showAllSpeedVolume ? accentStroke : "transparent",
              border: `1px solid ${showAllSpeedVolume ? accentStroke : (d ? "#475569" : "#cbd5e1")}`,
            }}
          />
          All
        </button>
        {classTypeKeys.map((type, idx) => {
          const color = SPEED_CLASS_COLORS[idx % SPEED_CLASS_COLORS.length];
          const visible = visibleSpeedClasses.has(type);
          return (
            <button
              key={type}
              type="button"
              onClick={() =>
                setVisibleSpeedClasses((prev) => {
                  const next = new Set(prev);
                  if (next.has(type)) next.delete(type);
                  else next.add(type);
                  return next;
                })
              }
              title={visible ? `Hide ${trjClassLabel(type)}` : `Show ${trjClassLabel(type)}`}
              className="text-[10px] px-2 py-0.5 rounded-full border font-medium inline-flex items-center gap-1 transition-all duration-150"
              style={
                visible
                  ? { borderColor: color, color }
                  : { borderColor: d ? "#334155" : "#e2e8f0", color: d ? "#475569" : "#cbd5e1" }
              }
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{
                  backgroundColor: visible ? color : "transparent",
                  border: `1px solid ${visible ? color : (d ? "#475569" : "#cbd5e1")}`,
                }}
              />
              {trjClassLabel(type)}
            </button>
          );
        })}
        {classTypeKeys.length > 0 && (
          <div className="flex items-center gap-1 ml-auto">
            <button
              type="button"
              onClick={() => setVisibleSpeedClasses(new Set(classTypeKeys))}
              className={`text-[10px] px-2 py-0.5 rounded-full border ${d ? "border-slate-600/50 text-slate-400 hover:text-slate-200" : "border-slate-300 text-slate-500 hover:text-slate-700"}`}
            >
              Show all
            </button>
            <button
              type="button"
              onClick={() => setVisibleSpeedClasses(new Set())}
              className={`text-[10px] px-2 py-0.5 rounded-full border ${d ? "border-slate-600/50 text-slate-400 hover:text-slate-200" : "border-slate-300 text-slate-500 hover:text-slate-700"}`}
            >
              Hide all
            </button>
          </div>
        )}
      </div>
    );
  }

  if (isModifiedLoading) {
    return (
      <div className={`${card} px-4 py-10 text-center`}>
        <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
          Preparing Modified Raw Data…
        </p>
      </div>
    );
  }

  if (!analyticsRows.length && (locationChoices.length < 2 || analyticsLoading)) {
    if (analyticsLoading) {
      return (
        <div className={`${card} px-4 py-10 text-center`}>
          <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
            Loading analytics data...
          </p>
        </div>
      );
    }
    return (
      <div className={`${card} px-4 py-10 text-center`}>
        <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
          No analytics data available — only successfully processed files with count data appear here.
        </p>
      </div>
    );
  }

  if (classTablesOnly) {
    return (
      <PlainClassPatternTables
        groups={plainClassGroups}
        classKeys={ALL_FHWA_CLASS_KEYS}
        savedAlgLocations={savedAlgLocations}
        intervalMinutes={intervalMinutes}
        projectId={projectId || analyticsSource?.project_code || validationResult?.project_code || ""}
        d={d}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Filter Bar ──────────────────────────────────────────────── */}
      <div className={`${card} px-4 py-3 space-y-3`}>
        <div className="flex flex-wrap gap-x-4 gap-y-2 items-center">
        {/* File selector */}
        {analyticsRows.length > 1 && (
          <div className="flex items-center gap-2 min-w-0">
            <span className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>
              File
            </span>
            <select
              value={activeFile?.id ?? ""}
              onChange={(e) => {
                preserveScroll(() => {
                  setFileId(e.target.value);
                  setZoneFilter("all");
                  setMovement("all");
                  setLane("all");
                  setClassType("all");
                  setDirection("all");
                });
              }}
              className={`text-xs rounded-lg border px-2 py-1 min-w-0 max-w-[180px] truncate outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}
            >
              {analyticsRows.map((f) => (
                <option key={f.id} value={f.id}>{f.fileName}</option>
              ))}
            </select>
          </div>
        )}

        {/* Zone filter: structured TRJ files preserve the source zone_index. */}
        {zoneIndices.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Zone</span>
            {["all", ...zoneIndices.map(String)].map((zone) => (
              <button
                key={zone}
                type="button"
                onClick={() => preserveScroll(() => setZoneFilter(zone))}
                className={`${chipBase} ${zoneFilter === zone ? chipOn : chipOff}`}
              >
                {zone === "all" ? "All" : `Zone ${zone}`}
              </button>
            ))}
          </div>
        )}

        {/* Direction filter */}
        {movements.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Dir</span>
            {["all", ...movements].map((m) => (
              <button key={m} onClick={() => preserveScroll(() => setMovement(m))} className={`${chipBase} ${movement === m ? chipOn : chipOff}`}>
                {m === "all" ? "All" : m}
              </button>
            ))}
          </div>
        )}

        {/* Lane filter */}
        {lanes.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Lane</span>
            {["all", ...lanes.map(String)].map((l) => (
              <button key={l} onClick={() => preserveScroll(() => setLane(l))} className={`${chipBase} ${lane === l ? chipOn : chipOff}`}>
                {l === "all" ? "All" : `L${l}`}
              </button>
            ))}
          </div>
        )}

        {/* Class Type filter (for class files only) */}
        {kind === "class" && classTypes.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Class</span>
            <select
              value={classType}
              onChange={(e) => preserveScroll(() => setClassType(e.target.value))}
              className={`text-xs rounded-lg border px-2 py-1 outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}
            >
              <option value="all">All Classes</option>
              {classTypes.map((ct) => {
                const num = parseInt(ct.replace("FHWA", ""), 10);
                return <option key={ct} value={ct}>C{num} - {FHWA_NAMES[num - 1]}</option>;
              })}
            </select>
          </div>
        )}

        {/* Direction Type filter (1 or 2 for class files) */}
        {kind === "class" && directions.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Traffic Dir</span>
            {["all", ...directions.map(String)].map((dir) => (
              <button key={dir} onClick={() => preserveScroll(() => setDirection(dir))} className={`${chipBase} ${direction === dir ? chipOn : chipOff}`}>
                {dir === "all" ? "Both" : `Dir ${dir}`}
              </button>
            ))}
          </div>
        )}

        {hasBikes && (
          <label
            className={`flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer select-none ${
              d ? "text-slate-300" : "text-slate-600"
            }`}
            title="Include bikes (non-FHWA) in volume, class, speed, distribution and peak hours"
          >
            <input
              type="checkbox"
              checked={includeBikes}
              onChange={() => preserveScroll(() => setIncludeBikes((v) => !v))}
              className="accent-blue-500"
            />
            Include bikes
          </label>
        )}

        {/* Right side: Orientation + Filters + Export */}
        <div className="ml-auto flex items-center gap-2 shrink-0">
          {chartTab === "overview" && (overviewTab === "volume" || overviewTab === "class") && (
            <div className="flex items-center gap-2 shrink-0">
              <span className={`text-[10px] font-bold uppercase tracking-wider whitespace-nowrap ${d ? "text-slate-500" : "text-slate-400"}`}>
                Orientation
              </span>
              <div
                className={`inline-flex min-w-[240px] flex-nowrap items-stretch gap-0.5 rounded-xl border p-0.5 ${
                  d ? "bg-slate-900/40 border-slate-700/60" : "bg-slate-100 border-slate-300"
                }`}
                role="tablist"
                aria-label="Chart orientation"
              >
                {[
                  { id: "horizontal", label: "Horizontal" },
                  { id: "vertical", label: "Vertical" },
                ].map((opt) => {
                  const active = overviewLayout === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => handleOverviewLayoutChange(opt.id)}
                      className={`flex-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap transition-all duration-150 ${
                        active
                          ? d
                            ? "bg-slate-700 text-slate-100"
                            : "bg-blue-600 text-white shadow-sm"
                          : d
                            ? "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                            : "text-slate-600 hover:text-slate-900 hover:bg-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <AnalyticsFiltersMenu
            d={d}
            open={filtersOpen}
            onToggle={setFiltersOpen}
            activeCount={activeFilterCount}
            onReset={() => {
              setDateFilter("all");
              setSelectedDays(ALL_WEEKDAYS);
              setTimeInterval("15m");
              setAnalyticsRangeStartDate("");
              setAnalyticsRangeEndDate("");
            }}
          >
            <AnalyticsDateAndDayFilters
              d={d}
              availableDates={availableDates}
              dateFilter={dateFilter}
              onDateChange={setDateFilter}
              selectedDays={selectedDays}
              onDaysChange={setSelectedDays}
              timeInterval={timeInterval}
              onTimeIntervalChange={setTimeInterval}
              minIntervalMinutes={1}
              dateRangeFromOptions={analyticsFromDateOptions}
              dateRangeToOptions={analyticsToDateOptions}
              dateRangeStartIndex={analyticsRangeIndices.startIndex}
              dateRangeEndIndex={analyticsRangeIndices.endIndex}
              onDateRangeFromChange={handleAnalyticsRangeFromChange}
              onDateRangeToChange={handleAnalyticsRangeToChange}
              onDateRangeReset={handleAnalyticsRangeReset}
              dateRangeActive={Boolean(analyticsRangeStartDate || analyticsRangeEndDate)}
            />
          </AnalyticsFiltersMenu>

          {/* Export button + checkbox dropdown (TRJ run exports only) */}
          {!isDeliverableAnalytics ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-3 py-1 rounded-lg border transition-colors ${
                d
                  ? "bg-slate-700 border-slate-600 text-slate-100 hover:bg-slate-600"
                  : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
              }`}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 5 17 10" />
                <line x1="12" y1="5" x2="12" y2="15" />
              </svg>
              Export
            </button>

            {exportOpen && (
              <div className={`absolute right-0 top-full mt-1.5 z-20 w-48 rounded-xl border shadow-lg p-2 ${
                d ? "bg-slate-800 border-slate-700" : "bg-white border-slate-200"
              }`}>
                <p className={`text-[10px] font-bold uppercase tracking-wider px-1.5 pb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>
                  Select data to export
                </p>
                {TRJ_EXPORT_KINDS.map((exportKind) => (
                  <label
                    key={exportKind}
                    className={`flex items-center gap-2 px-1.5 py-1.5 rounded-lg text-xs ${
                      exportBusy ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                    } ${d ? "text-slate-200 hover:bg-slate-700/60" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={exportSel[exportKind]}
                      disabled={exportBusy}
                      onChange={() => setExportSel((s) => ({ ...s, [exportKind]: !s[exportKind] }))}
                      className="accent-blue-500"
                    />
                    {TRJ_EXPORT_LABELS[exportKind]}
                  </label>
                ))}
                {/* Options — modifiers applied to every selected report, kept
                    separate from the report-type checkboxes above so it doesn't
                    read as a 4th dataset. */}
                {runHasBikes && (
                  <>
                    <div className={`my-1.5 border-t ${d ? "border-slate-700" : "border-slate-200"}`} />
                    <p className={`text-[10px] font-bold uppercase tracking-wider px-1.5 pb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>
                      Options
                    </p>
                    <label
                      className={`flex items-center gap-2 px-1.5 py-1.5 rounded-lg text-xs ${
                        exportBusy ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                      } ${d ? "text-slate-200 hover:bg-slate-700/60" : "text-slate-700 hover:bg-slate-50"}`}
                      title="Include bikes (non-FHWA) in the exported reports"
                    >
                      <input
                        type="checkbox"
                        checked={exportIncludeBikes}
                        disabled={exportBusy}
                        onChange={() => setExportIncludeBikes((v) => !v)}
                        className="accent-blue-500"
                      />
                      Include bikes
                    </label>
                  </>
                )}
                {exportError && (
                  <p className={`px-1.5 py-1 text-[11px] ${d ? "text-red-300" : "text-red-600"}`}>{exportError}</p>
                )}
                {exportBusy && exportProgress && (
                  <div className={`trj-export-progress mt-2 mx-0.5 ${d ? "trj-export-progress--dark" : "trj-export-progress--light"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-[10px] font-semibold">{exportProgress.label}</span>
                      <span className="shrink-0 tabular-nums text-[10px] font-semibold">
                        {Math.round(clampExportPercent(exportProgress.percent))}%
                      </span>
                    </div>
                    <div
                      className="trj-export-progress__track"
                      role="progressbar"
                      aria-label={exportProgress.label}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(clampExportPercent(exportProgress.percent))}
                    >
                      <div
                        className="trj-export-progress__fill"
                        style={{ width: `${clampExportPercent(exportProgress.percent)}%` }}
                      />
                    </div>
                    <div className="truncate text-[10px] opacity-75">{exportProgress.detail}</div>
                  </div>
                )}
                <button
                  type="button"
                  disabled={exportBusy || !selectedExportKinds.length}
                  onClick={handleTrjExport}
                  className={`mt-1 w-full inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold px-3 py-1.5 rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                    d
                      ? "bg-blue-600 border-blue-500 text-white hover:bg-blue-500"
                      : "bg-blue-600 border-blue-600 text-white hover:bg-blue-700"
                  }`}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 5 17 10" />
                    <line x1="12" y1="5" x2="12" y2="15" />
                  </svg>
                  {exportBusy ? "Exporting…" : "Export"}
                </button>
              </div>
            )}
          </div>
          ) : null}
        </div>
        {locationChoices.length > 1 ? (
          <div className="basis-full w-full flex items-center gap-1.5">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Loc</span>
            <select
              value={locationFilter}
              onChange={(e) => preserveScroll(() => {
                setLocationFilter(e.target.value);
                setMovement("all");
                setZoneFilter("all");
              })}
              className={`text-xs rounded-lg border px-2 py-1 min-w-0 max-w-[180px] truncate outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}
            >
              <option value="all">All</option>
              {locationChoices.map((id) => (
                <option key={id} value={id}>{id}</option>
              ))}
            </select>
          </div>
        ) : null}
        </div>
      </div>

      {noData ? (
        <div className={`${card} px-4 py-10 text-center`}>
          <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
            No data matches the current filters.
          </p>
        </div>
      ) : (
        <>
          {/* ── Stats Row ─────────────────────────────────────────────── */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            <StatCard label="Total Count" value={stats.total.toLocaleString()} d={d} />
            <StatCard label="Avg / Hour" value={stats.avg.toLocaleString()} d={d} />
            <StatCard
              label={trjPeakCardLabel(intervalMinutes)}
              value={stats.peakLabel}
              sub={stats.peakCount ? `${stats.peakCount.toLocaleString()} vehicles` : undefined}
              d={d}
            />
            <StatCard
              label="Avg Speed"
              value={`${formatSpeedStat(speedPercentiles.avg)} mph`}
              d={d}
            />
            <StatCard
              label={formatPercentileCardLabel(speedPercentileRank)}
              value={
                speedPercentileRank === ""
                  ? ""
                  : `${formatSpeedStat(speedPercentiles.valueAt(Number(speedPercentileRank)))} mph`
              }
              d={d}
              labelAside={(
                <div className={`inline-flex items-center gap-0.5 shrink-0 ${d ? "text-slate-400" : "text-slate-500"}`} title="Choose a common percentile or enter a custom 0–100 value">
                  <label className="sr-only" htmlFor="trj-speed-percentile-preset">Speed percentile</label>
                  <select
                    id="trj-speed-percentile-preset"
                    aria-label="Speed percentile preset"
                    value={percentileSelectValue}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (next === "custom") {
                        setSpeedPercentileCustom(true);
                        return;
                      }
                      setSpeedPercentileCustom(false);
                      setSpeedPercentileRank(next);
                    }}
                    className={`h-6 max-w-[5.5rem] rounded-md border px-1 text-[11px] font-bold outline-none ${
                      d
                        ? "bg-slate-900/60 border-slate-600 text-slate-100"
                        : "bg-white border-slate-300 text-slate-800"
                    }`}
                  >
                    {SPEED_PERCENTILE_PRESETS.map((n) => (
                      <option key={n} value={String(n)}>{n}th</option>
                    ))}
                    <option value="custom">Custom</option>
                  </select>
                  {percentileSelectValue === "custom" ? (
                    <>
                      <span className="sr-only">Custom percentile rank</span>
                      <button
                        type="button"
                        aria-label="Decrease percentile"
                        disabled={speedPercentileRank === "" || Number(speedPercentileRank) <= 0}
                        onClick={() => bumpSpeedPercentile(-1)}
                        className={`flex h-5 w-5 items-center justify-center rounded border text-[12px] font-bold leading-none disabled:opacity-40 ${
                          d
                            ? "border-slate-600 bg-slate-900/60 text-slate-200 hover:bg-slate-800"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        −
                      </button>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={3}
                        value={speedPercentileRank}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/\D/g, "");
                          setSpeedPercentileCustom(true);
                          if (raw === "") {
                            setSpeedPercentileRank("");
                            return;
                          }
                          const n = Number(raw);
                          if (!Number.isFinite(n) || n > 100) return;
                          setSpeedPercentileRank(String(n));
                        }}
                        className={`w-10 rounded-md border px-1 py-0.5 text-center text-[11px] font-bold tabular-nums outline-none ${
                          d
                            ? "bg-slate-900/60 border-slate-600 text-slate-100"
                            : "bg-white border-slate-300 text-slate-800"
                        }`}
                      />
                      <button
                        type="button"
                        aria-label="Increase percentile"
                        disabled={Number(speedPercentileRank) >= 100}
                        onClick={() => bumpSpeedPercentile(1)}
                        className={`flex h-5 w-5 items-center justify-center rounded border text-[12px] font-bold leading-none disabled:opacity-40 ${
                          d
                            ? "border-slate-600 bg-slate-900/60 text-slate-200 hover:bg-slate-800"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        +
                      </button>
                    </>
                  ) : null}
                </div>
              )}
            />
            <StatCard label="Date Range" value={stats.dateRange} d={d} />
          </div>

          {/* ── Chart View Tabs ────────────────────────────────────────── */}
          <SegmentedTabs
            tabs={[
              { id: "overview", label: "Overview" },
              { id: "distribution", label: "Distribution" },
              ...(kind === "class" && direction === "all" ? [{ id: "comparison", label: "Dir Comparison" }] : []),
              { id: "details", label: "Peak Hours" },
              { id: "quality", label: "Data Quality", badge: displayedTotalIssues > 0 ? displayedTotalIssues : null },
            ]}
            activeId={chartTab}
            onChange={(tabId) => {
              if (tabId === "overview") setVolumeAnimate(true);
              setChartTab(tabId);
            }}
            d={d}
          />

          {/* ── Overview Tab ──────────────────────────────────────────── */}
          {chartTab === "overview" && (
            <div className="space-y-4">
              <div className={`flex flex-wrap items-end gap-1 border-b ${d ? "border-slate-700/70" : "border-slate-200"}`}>
                {[
                  { id: "volume", label: "Volume" },
                  { id: "class", label: "Class", disabled: classTypeKeys.length === 0 },
                  { id: "speed", label: "Speed", disabled: !hasSpeedData },
                ].map((tab) => {
                  const active = overviewTab === tab.id;
                  const disabled = Boolean(tab.disabled);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => !disabled && setOverviewTab(tab.id)}
                      className={`px-3 pb-2.5 pt-1 text-left border-b-2 -mb-px transition-colors ${
                        disabled
                          ? d ? "border-transparent text-slate-600 cursor-not-allowed" : "border-transparent text-slate-300 cursor-not-allowed"
                          : active
                            ? d ? "border-sky-400 text-sky-300" : "border-blue-600 text-blue-700"
                            : d ? "border-transparent text-slate-400 hover:text-slate-200" : "border-transparent text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      <span className="block text-sm font-semibold leading-tight">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-4">

              {overviewTab === "volume" && (
                <>
                <div className={overviewLayout === "vertical"
                  ? "grid grid-cols-1 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-4 items-stretch"
                  : "flex flex-col gap-4"
                }>
              {/* Time Series with Anomaly Detection */}
              <div className={`${card} p-4 min-w-0 h-[min(720px,75vh)] flex flex-col`}>
                <div className="flex items-center justify-between mb-3 flex-wrap gap-2 shrink-0">
                  <p className={secTitle}>Volume Over Time</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    {volumeMissingCount > 0 && (
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
                        d ? "bg-slate-700/40 border-slate-500/50 text-slate-300" : "bg-slate-100 border-slate-300 text-slate-600"
                      }`}>
                        {volumeMissingCount} missing file window{volumeMissingCount === 1 ? "" : "s"}
                      </span>
                    )}
                    {visibleVolumeAnomalies.length > 0 && (
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
                        d ? "bg-red-900/30 border-red-600/50 text-red-300" : "bg-red-50 border-red-200 text-red-700"
                      }`}>
                        {visibleVolumeAnomalies.length} sudden change{visibleVolumeAnomalies.length === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                </div>
                {renderDirectionVisibilityControls()}
                {(() => {
                  const volumeVertical = overviewLayout === "vertical";
                  const volumePoints = volumeChartRenderData.length || 0;
                  const volumeScroll = volumeChartScrollLayout(
                    volumePoints,
                    intervalMinutes,
                    volumeVertical ? "vertical" : "horizontal",
                    volumeChartViewportSize
                      ? { viewportSpanPx: volumeChartViewportSize }
                      : {},
                  );
                  const volumeScrollClass = `themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`;
                  const responsiveHeight = volumeScroll.needsScroll && volumeVertical
                    ? volumeScroll.scrollContentHeight
                    : "100%";
                  const responsiveWidth = !volumeVertical && volumeScroll.needsScroll
                    ? volumeScroll.scrollContentWidth
                    : "100%";
                  const volumeTooltip = (props) => {
                    if (!props.active || !props.payload?.length) return null;
                    const data = props.payload[0].payload;
                    const series = props.payload.filter((p) => !String(p.dataKey || "").includes("SuddenChange"));
                    return (
                      <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                        <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{data.label}</p>
                        {data.missingFile ? (
                          <p style={{ color: d ? "#94a3b8" : "#64748b" }}>
                            <strong>Missing file</strong> <span style={{ opacity: 0.75 }}>(no TRJ uploaded)</span>
                          </p>
                        ) : (
                          series.map((p, i) => (
                            <p key={i} style={{ color: p.color }}>
                              <strong>{Number(p.value).toLocaleString()}</strong> {p.dataKey === "count" ? "vehicles" : p.name}
                            </p>
                          ))
                        )}
                      </div>
                    );
                  };
                  return (
                <div
                  ref={volumeChartViewportRef}
                  className={`relative w-full min-h-0 flex-1 ${
                    volumeVertical
                      ? `overflow-y-auto overflow-x-hidden ${volumeScroll.needsScroll ? volumeScrollClass : ""}`
                      : `overflow-x-auto overflow-y-hidden ${volumeScroll.needsScroll ? volumeScrollClass : ""}`
                  }`}
                >
                <div
                  className={volumeScroll.needsScroll ? undefined : "absolute inset-0"}
                  style={{
                    width: volumeScroll.needsScroll
                      ? (volumeVertical ? "100%" : volumeScroll.scrollContentWidth)
                      : "100%",
                    minWidth: "100%",
                    height: volumeScroll.needsScroll && volumeVertical
                      ? volumeScroll.scrollContentHeight
                      : "100%",
                    minHeight: "100%",
                  }}
                >
                <ResponsiveContainer
                  key={volumeVertical ? "vol-vertical" : "vol-horizontal"}
                  width={responsiveWidth}
                  height={responsiveHeight}
                >
                  <ComposedChart
                    layout={volumeVertical ? "vertical" : "horizontal"}
                    data={volumeChartDisplayData}
                    margin={volumeVertical
                      ? { top: 8, right: 12, bottom: 8, left: 0 }
                      : { top: 4, right: 12, bottom: 64, left: -10 }}
                  >
                    <defs>
                      <linearGradient id="mcAreaGrad" x1="0" y1="0" x2={volumeVertical ? "1" : "0"} y2={volumeVertical ? "0" : "1"}>
                        <stop offset="5%" stopColor={accentColor} stopOpacity={0.3} />
                        <stop offset="95%" stopColor={accentColor} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    {volumeChartRenderSpans.map((span, i) => (
                      <ReferenceArea
                        key={`missing-file-${i}`}
                        {...(volumeVertical
                          ? { y1: span.x1, y2: span.x2 }
                          : { x1: span.x1, x2: span.x2 })}
                        ifOverflow="extendDomain"
                        fill={d ? "rgba(148,163,184,0.22)" : "rgba(100,116,139,0.16)"}
                        stroke={d ? "rgba(148,163,184,0.7)" : "rgba(100,116,139,0.6)"}
                        strokeDasharray="4 3"
                      />
                    ))}
                    {volumeVertical ? (
                      <>
                        <XAxis
                          type="number"
                          domain={[0, "auto"]}
                          padding={{ left: 0, right: 0 }}
                          tick={{ fill: axisColor, fontSize: 10, fontWeight: 600 }}
                          tickLine={false}
                          axisLine={false}
                        />
                        <YAxis
                          type="category"
                          dataKey="label"
                          width={124}
                          tickMargin={2}
                          padding={{ top: 0, bottom: 0 }}
                          tickLine={false}
                          axisLine={false}
                          interval={0}
                          minTickGap={12}
                          tick={(props) => {
                            const { x, y, payload } = props;
                            return (
                              <text
                                x={x}
                                y={y}
                                dy={3}
                                textAnchor="end"
                                fill={axisColor}
                                fontSize={10}
                                fontWeight={600}
                                style={{ whiteSpace: "nowrap" }}
                              >
                                {payload?.value}
                              </text>
                            );
                          }}
                        />
                      </>
                    ) : (
                      <>
                        <XAxis
                          dataKey="label"
                          padding={{ left: 0, right: 0 }}
                          tick={{ fill: axisColor, fontSize: 11, fontWeight: 600 }}
                          tickLine={false}
                          axisLine={false}
                          angle={-90}
                          textAnchor="end"
                          height={64}
                          interval={0}
                          minTickGap={0}
                        />
                        <YAxis
                          tick={{ fill: axisColor, fontSize: 11, fontWeight: 600 }}
                          tickLine={false}
                          axisLine={false}
                        />
                      </>
                    )}
                    <Tooltip isAnimationActive={false} content={volumeTooltip} />
                    {showAllVolume && (
                    <Area
                        type="linear"
                      dataKey="lineCount"
                      name="vehicles"
                      stroke={accentStroke}
                      strokeWidth={2}
                      fill="url(#mcAreaGrad)"
                      dot={false}
                      activeDot={{ r: 4, fill: accentStroke }}
                      connectNulls={false}
                      isAnimationActive={volumeAnimate}
                      animationDuration={VOLUME_ANIM_MS}
                      animationEasing="linear"
                    />
                    )}
                    {movements.map((dir) =>
                      visibleDirections.has(dir) ? (
                        <Line
                          key={dir}
                          type="linear"
                          dataKey={`${dir}Line`}
                          name={dir}
                          stroke={overviewVolumeDirectionColor(movements.indexOf(dir) + 1)}
                          strokeWidth={2}
                          dot={false}
                          connectNulls={false}
                          isAnimationActive={volumeAnimate}
                          animationDuration={VOLUME_ANIM_MS}
                          animationEasing="linear"
                        />
                      ) : null
                    )}
                    {volumeChart.changeSegments
                      .filter((segment) => visibleVolumeSeries.has(segment.series))
                      .map((segment) => (
                      <Line
                        key={segment.key}
                        type="linear"
                        dataKey={segment.key}
                        stroke={VOLUME_ANOMALY_COLOR}
                        strokeWidth={4}
                        fill="none"
                        dot={false}
                        activeDot={false}
                        connectNulls={false}
                        isAnimationActive={false}
                        style={{
                          opacity: showVolumeAnomalyOverlays ? 1 : 0,
                          transition: showVolumeAnomalyOverlays
                            ? `opacity ${VOLUME_OVERLAY_FADE_MS}ms ease-in-out`
                            : "none",
                        }}
                        legendType="none"
                      />
                    ))}
                    {(volumeChart.flatSegments || [])
                      .filter((segment) => visibleVolumeSeries.has(segment.series))
                      .map((segment) => (
                        <Line
                          key={segment.key}
                          type="linear"
                          dataKey={segment.key}
                          stroke={VOLUME_ANOMALY_COLOR}
                          strokeWidth={4}
                          fill="none"
                          dot={false}
                          activeDot={false}
                          connectNulls
                          isAnimationActive={false}
                          style={{
                            opacity: showVolumeAnomalyOverlays ? 1 : 0,
                            transition: showVolumeAnomalyOverlays
                              ? `opacity ${VOLUME_OVERLAY_FADE_MS}ms ease-in-out`
                              : "none",
                          }}
                          legendType="none"
                        />
                      ))}
                  </ComposedChart>
                </ResponsiveContainer>
                </div>
                </div>
                  );
                })()}
                {overviewLayout !== "vertical" && renderVolumeSuddenChangeReview()}
              </div>

              {/* Heatmap */}
              <div className={overviewLayout === "vertical" ? "min-w-0 h-[min(720px,75vh)]" : "min-w-0"}>
              <InteractiveHeatmap
                d={d} card={card} secTitle={secTitle} heatGradient={heatGradient} missingCellBg={missingCellBg} accentColor={accentColor}
                layout="horizontal"
                fillWidth={false}
                fillHeight={overviewLayout === "vertical"}
                stickyHeader={overviewLayout === "vertical"}
                scrollClass={overviewLayout === "vertical" ? "max-h-[min(720px,75vh)] overflow-y-auto" : undefined}
                title="Traffic Pattern — Hour × Day of Week"
                rowLabelWidthClass={overviewLayout === "vertical" ? "w-20" : (timeMode === "raw" ? "w-16" : "w-9")}
                cellWidthClass="w-8"
                cellHeightClass="h-7"
                cellTextClass="text-[10px]"
                rowIntrinsicHeight={28}
                legendPadClass={overviewLayout === "vertical" ? "pl-20" : (timeMode === "raw" ? "pl-16" : "pl-9")}
                headerWrapClass={overviewLayout === "vertical"
                  ? "w-8 shrink-0 h-11 flex flex-col items-center justify-end leading-tight text-[10px] font-semibold whitespace-nowrap"
                  : (timeMode === "raw" ? "w-8 shrink-0 h-14 relative text-[10px] font-semibold" : "w-8 shrink-0 text-center text-[11px] font-semibold")}
                renderHeaderLabel={(col) => {
                  if (overviewLayout === "vertical") {
                    const stacked = splitStackedHeatmapColumnLabel(col.label);
                    if (stacked) {
                      return (
                        <>
                          <span>{stacked.primary}</span>
                          <span className="font-medium opacity-85">{stacked.secondary}</span>
                        </>
                      );
                    }
                    return col.label;
                  }
                  const header = col.rowLabel || col.label;
                  return timeMode === "raw"
                    ? <span className="absolute bottom-0 left-1/2 -rotate-90 origin-left whitespace-nowrap">{header}</span>
                    : (col.slot % 3 === 0 ? header : "");
                }}
                columns={overviewLayout === "vertical" ? volumeRowMeta : volumeColMeta}
                rows={overviewLayout === "vertical" ? volumeColMeta : volumeRowMeta}
                getCell={overviewLayout === "vertical"
                  ? (r, c) => getVolumeCell(c, r)
                  : getVolumeCell}
                legendLow="Low"
                legendHigh={`High (${heatmap.max.toLocaleString()})`}
                hasMissing={heatmap.hasMissing}
              />
              </div>
                </div>
                {overviewLayout === "vertical" && (
                  <div className={`${card} p-4`}>
                    {renderVolumeSuddenChangeReview({ bordered: false })}
                  </div>
                )}
                </>
              )}

              {overviewTab === "class" && classTypeKeys.length > 0 && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <InteractiveHeatmap
                    d={d} card={card} secTitle={secTitle} heatGradient={heatGradient} missingCellBg={missingCellBg} accentColor={accentColor}
                    sync={classHeatmapSync}
                    layout="horizontal"
                    fillWidth={overviewLayout === "vertical"}
                    scrollClass={overviewLayout === "vertical" ? "max-h-[min(760px,72vh)] overflow-y-auto" : undefined}
                    stickyHeader={overviewLayout === "vertical"}
                    title="Class Traffic Pattern"
                    rowLabelWidthClass={overviewLayout === "vertical" ? "w-20" : "w-10"}
                    cellWidthClass="w-5"
                    cellHeightClass="h-7"
                    cellTextClass="text-[8px]"
                    rowIntrinsicHeight={28}
                    legendPadClass={overviewLayout === "vertical" ? "pl-20" : "pl-10"}
                    headerWrapClass={overviewLayout === "vertical"
                      ? "h-11 flex flex-col items-center justify-end leading-tight text-[9px] font-semibold"
                      : "w-8 h-14 relative text-[9px] font-semibold"}
                    renderHeaderLabel={(col) => {
                      if (overviewLayout === "vertical") {
                        const fhwa = splitFhwaClassHeatmapLabel(col.label);
                        return fhwa ? (
                          <>
                            <span>{fhwa.prefix}</span>
                            <span className="font-medium opacity-85">{fhwa.number}</span>
                          </>
                        ) : col.label;
                      }
                      return (
                        <span className="absolute bottom-0 left-1/2 -rotate-90 origin-left whitespace-nowrap">{col.label}</span>
                      );
                    }}
                    columns={overviewLayout === "vertical" ? classRowMeta : classColMeta}
                    rows={overviewLayout === "vertical" ? classColMeta : classRowMeta}
                    getCell={overviewLayout === "vertical"
                      ? (r, c) => getClassCountCell(c, r)
                      : getClassCountCell}
                    legendLow="Low"
                    legendHigh={`High (${classHeatmap.max.toLocaleString()})`}
                    hasMissing={classHeatmap.hasMissing}
                  />

                  <InteractiveHeatmap
                    d={d} card={card} secTitle={secTitle} heatGradient={heatGradient} missingCellBg={missingCellBg} accentColor={accentColor}
                    sync={classHeatmapSync}
                    layout="horizontal"
                    fillWidth={overviewLayout === "vertical"}
                    scrollClass={overviewLayout === "vertical" ? "max-h-[min(760px,72vh)] overflow-y-auto" : undefined}
                    stickyHeader={overviewLayout === "vertical"}
                    title="Class Traffic Pattern Percentage"
                    rowLabelWidthClass={overviewLayout === "vertical" ? "w-20" : "w-10"}
                    cellWidthClass="w-5"
                    cellHeightClass="h-7"
                    cellTextClass="text-[8px]"
                    rowIntrinsicHeight={28}
                    legendPadClass={overviewLayout === "vertical" ? "pl-20" : "pl-10"}
                    headerWrapClass={overviewLayout === "vertical"
                      ? "h-11 flex flex-col items-center justify-end leading-tight text-[9px] font-semibold"
                      : "w-8 h-14 relative text-[9px] font-semibold"}
                    renderHeaderLabel={(col) => {
                      if (overviewLayout === "vertical") {
                        const fhwa = splitFhwaClassHeatmapLabel(col.label);
                        return fhwa ? (
                          <>
                            <span>{fhwa.prefix}</span>
                            <span className="font-medium opacity-85">{fhwa.number}</span>
                          </>
                        ) : col.label;
                      }
                      return (
                        <span className="absolute bottom-0 left-1/2 -rotate-90 origin-left whitespace-nowrap">{col.label}</span>
                      );
                    }}
                    columns={overviewLayout === "vertical" ? classShareRowMeta : classShareColMeta}
                    rows={overviewLayout === "vertical" ? classShareColMeta : classShareRowMeta}
                    getCell={overviewLayout === "vertical"
                      ? (r, c) => getClassShareCell(c, r)
                      : getClassShareCell}
                    legendLow="0%"
                    legendHigh="100% of interval"
                    hasMissing={classShareHeatmap.hasMissing}
                  />
                </div>
              )}

              {overviewTab === "speed" && hasSpeedData && (
                <>
                {speedDistHeatmap.rows.length > 0 ? (
                  <SpeedDistHeatmaps
                    d={d}
                    card={card}
                    secTitle={secTitle}
                    heatGradient={heatGradient}
                    missingCellBg={missingCellBg}
                    accentColor={accentColor}
                    speedDist={speedDistHeatmap}
                    layout="horizontal"
                  />
                ) : null}

                {/* Speed Distribution — volume by speed, one line per FHWA class */}
                <div className={`${card} p-3 sm:p-4`}>
                  <p className={secTitle}>Speed Distribution</p>
                  {renderSpeedClassVisibilityControls()}
                  <div className="w-full overflow-hidden">
                  <ResponsiveContainer width="100%" height={320}>
                    <LineChart
                      layout="horizontal"
                      data={speedVolumeData}
                      margin={{ top: 4, right: 12, bottom: 60, left: 20 }}
                    >
                        <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                      {speedP85 && (
                          <ReferenceArea
                            x1={speedP85.label}
                            x2={speedP85.label}
                            ifOverflow="extendDomain"
                          fill={d ? "rgba(251,191,36,0.18)" : "rgba(245,158,11,0.14)"}
                          stroke="none"
                        />
                      )}
                      {speedP85 && (
                        <ReferenceLine
                          x={speedP85.label}
                          ifOverflow="extendDomain"
                          stroke={d ? "#fbbf24" : "#f59e0b"}
                          strokeWidth={2}
                          strokeDasharray="5 3"
                          label={{
                            value: "85th %ile",
                            position: "top",
                            fill: d ? "#fbbf24" : "#d97706",
                            fontSize: 10,
                            fontWeight: 700,
                          }}
                        />
                      )}
                        <XAxis
                          dataKey="label"
                        type="category"
                        interval={0}
                        tick={{ fill: axisColor, fontSize: 9 }}
                          tickLine={false}
                          axisLine={false}
                          angle={-90}
                          textAnchor="end"
                        height={52}
                        label={{ value: "Speed (mph)", position: "insideBottom", offset: 2, fill: axisColor, fontSize: 10 }}
                      />
                      <YAxis
                        width={52}
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        label={{
                          value: "Volume",
                          angle: -90,
                          position: "left",
                          offset: 4,
                          fill: axisColor,
                          fontSize: 10,
                          style: { textAnchor: "middle" },
                        }}
                      />
                      <Tooltip isAnimationActive={false} content={(props) => {
                        if (!props.active || !props.payload?.length) return null;
                        const bin = props.payload[0].payload?.label;
                        const isP85 = speedP85 && bin === speedP85.label;
                        return (
                          <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                            <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{bin} mph</p>
                            {isP85 && (
                              <p className="font-bold mb-0.5" style={{ color: d ? "#fbbf24" : "#d97706" }}>
                                85th percentile speed
                              </p>
                            )}
                            {props.payload.map((p, i) => (
                              <p key={i} style={{ color: p.color }}>
                                <strong>{Number(p.value).toLocaleString()}</strong> {p.name === "All" ? "vehicles" : p.name}
                              </p>
                            ))}
                          </div>
                        );
                      }} />
                      {showAllSpeedVolume && (
                        <Line
                          type="monotone"
                          dataKey="All"
                          name="All"
                          stroke={accentStroke}
                          strokeWidth={2}
                          dot={false}
                          activeDot={{ r: 4, fill: accentStroke }}
                          connectNulls
                        />
                      )}
                      {classTypeKeys.map((type, idx) =>
                        visibleSpeedClasses.has(type) ? (
                          <Line
                            key={type}
                            type="monotone"
                            dataKey={type}
                            name={trjClassLabel(type)}
                            stroke={SPEED_CLASS_COLORS[idx % SPEED_CLASS_COLORS.length]}
                            strokeWidth={2}
                            dot={false}
                            activeDot={{ r: 4 }}
                            connectNulls
                          />
                        ) : null
                      )}
                        <Brush
                          dataKey="label"
                        height={20}
                          stroke={accentStroke}
                          travellerWidth={8}
                          fill={d ? "#0f172a" : "#f8fafc"}
                        />
                    </LineChart>
                    </ResponsiveContainer>
                  </div>
                            </div>
                </>
                      )}
              </div>
            </div>
          )}

          {/* ── Distribution Tab ─────────────────────────────────────── */}
          {chartTab === "distribution" && (
            <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
              {/* Class Distribution (counts) */}
              {classData.length > 0 && (
                  <div className={`${card} p-4`}>
                  <p className={secTitle}>Class Distribution</p>
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={classData} margin={{ top: 30, right: 4, bottom: 0, left: -10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        angle={-90}
                        textAnchor="end"
                        height={58}
                        interval={0}
                      />
                      <YAxis
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip isAnimationActive={false} content={(props) => <ChartTip {...props} d={d} />} />
                      <Bar dataKey="count" name="vehicles" fill={barColor} radius={[3, 3, 0, 0]}>
                        <LabelList
                          dataKey="count"
                          content={makePctLabel(classData.reduce((s, x) => s + x.count, 0), labelColor)}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                        </div>
              )}

              {/* Speed Distribution (volume by speed bin) */}
              {hasSpeedData && (
                      <div className={`${card} p-4`}>
                  <p className={secTitle}>Speed Distribution</p>
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={speedDistData} margin={{ top: 30, right: 4, bottom: 0, left: -10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                            <XAxis
                              dataKey="label"
                              tick={{ fill: axisColor, fontSize: 10 }}
                              tickLine={false}
                              axisLine={false}
                              angle={-90}
                              textAnchor="end"
                        height={58}
                        interval={0}
                            />
                            <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                      <Tooltip isAnimationActive={false} content={(props) => <ChartTip {...props} d={d} />} />
                      <Bar dataKey="All" name="vehicles" fill={d ? "#22d3ee" : "#0891b2"} radius={[3, 3, 0, 0]}>
                        <LabelList
                          dataKey="All"
                          content={makePctLabel(speedDistData.reduce((s, x) => s + x.All, 0), labelColor, 0)}
                        />
                      </Bar>
                    </BarChart>
                        </ResponsiveContainer>
                      </div>
              )}

              {/* Direction Split (class files) */}
              {directionSplitData.length > 1 && (
                      <div className={`${card} p-4`}>
                  <p className={secTitle}>Direction Split</p>
                  <ResponsiveContainer width="100%" height={240}>
                    <PieChart>
                      <Pie
                        data={directionSplitData}
                        dataKey="count"
                        nameKey="label"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={88}
                        paddingAngle={1}
                        stroke="none"
                      >
                        {directionSplitData.map((entry) => (
                          <Cell key={entry.fullLabel} fill={entry.fill} />
                        ))}
                      </Pie>
                      <Tooltip isAnimationActive={false} content={(props) => <ShareTip {...props} d={d} />} />
                      <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" />
                    </PieChart>
                  </ResponsiveContainer>
                            </div>
              )}

              {/* Lane Distribution */}
              {laneDistribution.length > 1 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Lane Distribution</p>
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={laneDistribution} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={0} />
                      <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                      <Tooltip isAnimationActive={false} content={(props) => <ChartTip {...props} d={d} />} />
                      <Bar dataKey="count" name="vehicles" fill={d ? "#22d3ee" : "#0891b2"} radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                                </div>
              )}

              {/* Movement Distribution */}
              {movementDistribution.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Movement Distribution</p>
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={movementDistribution} margin={{ top: 30, right: 4, bottom: 0, left: -10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} angle={-45} textAnchor="end" height={54} interval={0} />
                      <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                      <Tooltip isAnimationActive={false} content={(props) => <ChartTip {...props} d={d} />} />
                      <Bar dataKey="count" name="vehicles" fill={d ? "#a78bfa" : "#7c3aed"} radius={[3, 3, 0, 0]}>
                        {movementDistribution.map((entry) => (
                          <Cell key={entry.label} fillOpacity={entry.faded ? 0.25 : 1} />
                        ))}
                        <LabelList
                          dataKey="count"
                          content={makePctLabel(movementDistribution.reduce((s, x) => s + x.count, 0), labelColor)}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
            </div>
          )}

              {/* Day of Week / Date Distribution */}
                <div className={`${card} p-4`}>
                <p className={secTitle}>{timeMode === "raw" ? "Date Distribution" : "Day of Week Distribution"}</p>
                  <div
                    className={
                      dateDistributionNeedsScroll
                        ? `overflow-x-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`
                        : undefined
                    }
                  >
                    <div style={dateDistributionNeedsScroll ? { width: dateDistributionChartWidth, height: 240 } : undefined}>
                      <ResponsiveContainer
                        width={dateDistributionNeedsScroll ? dateDistributionChartWidth : "100%"}
                        height={240}
                      >
                  <BarChart data={dayOfWeekData} margin={{ top: 30, right: 4, bottom: timeMode === "raw" ? 28 : 0, left: -10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis
                      dataKey="tickLabel"
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        interval={0}
                      angle={timeMode === "raw" ? -45 : 0}
                      textAnchor={timeMode === "raw" ? "end" : "middle"}
                      height={timeMode === "raw" ? 56 : 30}
                      />
                      <YAxis
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                      />
                    <Tooltip isAnimationActive={false} content={(props) => <ChartTip {...props} d={d} />} />
                    <Bar dataKey="count" name="vehicles" fill={d ? "#10b981" : "#059669"} radius={[3, 3, 0, 0]}>
                      <LabelList
                        dataKey="count"
                        content={makePctLabel(dayOfWeekData.reduce((s, x) => s + x.count, 0), labelColor)}
                      />
                    </Bar>
                    </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

              {/* Time of Day Distribution (24-hour volume profile) */}
              <div className={`${card} p-4 lg:col-span-2 flex flex-col`}>
                <p className={secTitle}>Time of Day Distribution</p>
                <div className="w-full h-[240px] shrink-0">
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={hourOfDayDistribution} margin={{ top: 30, right: 4, bottom: 16, left: -10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: axisColor, fontSize: 9 }}
                        tickLine={false}
                        axisLine={false}
                        interval={0}
                        angle={-45}
                        textAnchor="end"
                        height={44}
                      />
                      <YAxis
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip isAnimationActive={false} content={(props) => <ChartTip {...props} d={d} />} />
                      <Bar dataKey="count" name="vehicles" fill={d ? "#f59e0b" : "#d97706"} radius={[3, 3, 0, 0]}>
                        <LabelList
                          dataKey="count"
                          content={makePctLabel(hourOfDayDistribution.reduce((s, x) => s + x.count, 0), labelColor)}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {/* ── Comparison Tab (class files with both directions) ─────── */}
          {chartTab === "comparison" && kind === "class" && direction === "all" && (
            <div className="space-y-4">
              {/* Direction Comparison */}
              <div className={`${card} p-4`}>
                <p className={secTitle}>Direction 1 vs Direction 2</p>
                <ResponsiveContainer width="100%" height={260}>
                  <AreaChart data={directionComparisonData} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                    <defs>
                      <linearGradient id="dir1Grad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="dir2Grad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip isAnimationActive={false} content={(props) => <ChartTip {...props} d={d} />} />
                    <Area
                      type="monotone"
                      dataKey="dir1"
                      name="Direction 1"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      fill="url(#dir1Grad)"
                      dot={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="dir2"
                      name="Direction 2"
                      stroke="#8b5cf6"
                      strokeWidth={2}
                      fill="url(#dir2Grad)"
                      dot={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Direction Stats Comparison */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-amber-500" : "text-amber-600"}`}>
                    Direction 1
                  </p>
                  <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                    {directionComparisonData.reduce((sum, item) => sum + item.dir1, 0).toLocaleString()}
                  </p>
                  <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
                </div>
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-purple-500" : "text-purple-600"}`}>
                    Direction 2
                  </p>
                  <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                    {directionComparisonData.reduce((sum, item) => sum + item.dir2, 0).toLocaleString()}
                  </p>
                  <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
                </div>
              </div>
            </div>
          )}

          {/* ── Details Tab ──────────────────────────────────────────── */}
          {chartTab === "details" && (
            <div className="space-y-4">
              {/* Peak Hours + Class Type by Time Interval */}
              <div className="flex flex-col lg:flex-row items-stretch gap-3">
                <div
                  className={`${card} flex flex-col min-w-0 p-4 w-full ${peakClassIntervalModel.series.length > 0 ? "lg:w-[16rem] lg:max-w-[38%] lg:shrink-0" : "lg:w-full"}`}
                  data-trj-chart-export="Top 10 Peak Hours"
                >
                  <p className={`${secTitle} mb-3 flex items-center gap-1.5`}>
                    {timeMode === "raw" ? "Top 10 Peak Intervals" : "Top 10 Peak Hours"}
                  </p>
                  <div className="overflow-x-auto flex-1">
                    <table className="w-max min-w-full border-collapse text-xs">
                      <thead>
                        <tr>
                          <th className={`${peakThClass} w-8 text-center whitespace-nowrap`}>#</th>
                          <th className={`${peakThClass} text-left whitespace-nowrap`}>{timeMode === "raw" ? "Interval" : "Hour"}</th>
                          <th className={`${peakThClass} text-right whitespace-nowrap`}>Vehicles</th>
                          <th className={`${peakThClass} text-right whitespace-nowrap`}>Share</th>
                        </tr>
                      </thead>
                      <tbody>
                        {peakTop10.map((item, idx) => {
                          const count = Number(item.count) || 0;
                          const share = peakTop10Total > 0 ? Math.round((count / peakTop10Total) * 100) : 0;
                          const { bg, color } = peakRankColor(idx);
                          return (
                            <tr key={`${item.hour}-${idx}`} className={`border-t ${peakRowBorder}`}>
                              <td className={`py-2 text-center tabular-nums ${mutedLabel}`}>{idx + 1}</td>
                              <td className="py-2 whitespace-nowrap">
                                <span
                                  className="inline-block rounded-md px-1.5 py-0.5 text-[10px] font-bold leading-4 tracking-wide whitespace-nowrap"
                                  style={{ background: bg, color }}
                                >
                                  {item.hour}
                                </span>
                              </td>
                              <td className={`py-2 text-right tabular-nums font-semibold ${strongText}`}>{count.toLocaleString()}</td>
                              <td className={`py-2 text-right tabular-nums ${mutedLabel}`}>{share}%</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {peakClassIntervalModel.series.length > 0 && (
                  <div className={`${card} flex flex-col min-w-0 p-4 w-full lg:flex-1`} data-trj-chart-export="Class Type by Time Interval">
                    <div className="flex flex-1 min-h-0 flex-col gap-3">
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <p className={`${secTitle} !mb-0`}>Class Type by Time Interval</p>
                      </div>
                      <p className={`text-[10px] ${mutedLabel}`}>
                        Default view shows all class counts per {peakClassIntervalModel.slotMinutes >= 1440 ? "day" : peakClassIntervalModel.slotMinutes >= 60 ? "hour" : `${peakClassIntervalModel.slotMinutes}-min interval`}.
                      </p>
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(6.75rem,1fr))] gap-1.5">
                        {peakClassIntervalModel.series.map((series) => {
                          const empty = series.totalCount <= 0;
                          const slotValue = empty || activePeakClassSlot == null
                            ? null
                            : Number(peakClassIntervalModel.rowsBySlot[activePeakClassSlot]?.[series.key]) || 0;
                          const pinned = !empty && pinnedPeakClassKey === series.key;
                          const active = !empty && activePeakClassKey === series.key;
                          return (
                            <button
                              key={series.key}
                              type="button"
                              disabled={empty}
                              onMouseEnter={empty ? undefined : () => setHoverPeakClassKey(series.key)}
                              onMouseLeave={empty ? undefined : () => setHoverPeakClassKey(null)}
                              onClick={empty ? undefined : () => {
                                setPinnedPeakClassKey((prev) => (prev === series.key ? null : series.key));
                                setHoverPeakClassKey(null);
                              }}
                              className={`rounded-md border px-2 py-1.5 text-left transition-all min-w-0 overflow-hidden ${
                                empty
                                  ? d ? "bg-slate-900/40 border-slate-800/70 opacity-45 cursor-not-allowed" : "bg-slate-50 border-slate-200 opacity-45 cursor-not-allowed"
                                  : active
                                    ? d ? "bg-slate-700/60 border-slate-500" : "bg-slate-100 border-slate-300"
                                    : d ? "bg-slate-800/45 border-slate-700/60 hover:bg-slate-700/40" : "bg-white border-slate-200 hover:bg-slate-50"
                              }`}
                            >
                              <p className="text-[10px] font-bold leading-tight" style={{ color: series.color }}>{series.label}</p>
                              <p className={`text-[9px] leading-tight ${d ? "text-slate-300" : "text-slate-600"}`}>Total: {series.totalCount.toLocaleString()}</p>
                              <p className={`text-[9px] leading-tight ${d ? "text-slate-400" : "text-slate-500"}`}>Peak: {series.peakLabel}</p>
                              {pinned && <p className={`text-[9px] font-semibold leading-tight ${d ? "text-sky-300" : "text-sky-700"}`}>Pinned</p>}
                              {slotValue != null && <p className={`text-[9px] font-semibold leading-tight ${d ? "text-slate-200" : "text-slate-700"}`}>Hover: {slotValue.toLocaleString()}</p>}
                            </button>
                          );
                        })}
                      </div>
                      <div className="relative w-full h-[280px] shrink-0">
                        <ResponsiveContainer width="100%" height={280}>
                          <LineChart
                            data={peakClassIntervalModel.rowsBySlot}
                            margin={PEAK_CLASS_CHART_MARGIN}
                            onMouseMove={(state) => {
                              if (Number.isInteger(state?.activeTooltipIndex)) setActivePeakClassSlot(state.activeTooltipIndex);
                            }}
                            onMouseLeave={() => setActivePeakClassSlot(null)}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                            <XAxis
                              dataKey="label"
                              tick={{ fill: axisColor, fontSize: 9 }}
                              tickLine={false}
                              axisLine={false}
                              interval="preserveStartEnd"
                              minTickGap={28}
                            />
                            <YAxis
                              tick={{ fill: axisColor, fontSize: 10 }}
                              tickLine={false}
                              axisLine={false}
                              domain={[0, peakClassChartMaxY]}
                              allowDecimals={false}
                            />
                            <Tooltip isAnimationActive={false} content={peakClassTooltip} />
                            {focusedPeakClass && focusedPeakClass.peakCount > 0 && (
                              <ReferenceLine
                                x={focusedPeakClass.peakLabel}
                                stroke={focusedPeakClass.color}
                                strokeDasharray="4 4"
                                strokeWidth={1.6}
                                ifOverflow="hidden"
                                label={(props) => (
                                  <PeakClassChartLabel
                                    {...props}
                                    name={focusedPeakClass.label}
                                    value={focusedPeakClass.peakCount.toLocaleString()}
                                    fill={focusedPeakClass.color}
                                  />
                                )}
                              />
                            )}
                            {peakClassIntervalModel.series.filter((series) => series.totalCount > 0).map((series) => {
                              const hasFocus = Boolean(activePeakClassKey);
                              const focused = activePeakClassKey === series.key;
                              return (
                                <Line
                                  key={series.key}
                                  type="monotone"
                                  dataKey={series.key}
                                  name={series.label}
                                  stroke={series.color}
                                  strokeWidth={focused ? 2.8 : 1.4}
                                  strokeOpacity={hasFocus ? (focused ? 1 : 0.18) : 0.62}
                                  dot={focused ? ({ cx, cy, payload, value }) => {
                                    const numeric = Number(value) || 0;
                                    if (numeric <= 0 || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
                                    const isPeak = isPeakClassSlot(payload?.slot, focusedPeakClass?.peakSlot);
                                    if (!isPeak) {
                                      return <circle cx={cx} cy={cy} r={1.8} fill={series.color} fillOpacity={0.9} />;
                                    }
                                    return (
                                      <g>
                                        <circle cx={cx} cy={cy} r={9} fill={series.color} fillOpacity={0.16} />
                                        <circle cx={cx} cy={cy} r={5} fill={series.color} stroke={d ? "#f8fafc" : "#0f172a"} strokeWidth={1.8} />
                                      </g>
                                    );
                                  } : false}
                                  activeDot={focused ? { r: 5, strokeWidth: 2 } : false}
                                  isAnimationActive
                                  animationDuration={260}
                                />
                              );
                            })}
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* ── Statistics per Day ──────────────────────────────── */}
              {dailyStatistics.length > 0 && (() => {
                const {
                  visibleDays,
                  showPagination,
                  page,
                  totalPages,
                  rangeLabel,
                } = dailyStatsPagination;
                return (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <p className={`${secTitle} mb-0`}>Statistics per Day</p>
                    <div className="flex items-center gap-3 flex-wrap">
                      <DailyStatsPaginationControls
                        d={d}
                        showPagination={showPagination}
                        page={page}
                        totalPages={totalPages}
                        rangeLabel={rangeLabel}
                        onPageChange={setDailyStatsPage}
                      />
                      <PeakModeToggle peakMode={peakMode} onChange={setPeakMode} d={d} />
                    </div>
                  </div>
                  {visibleDays.map((day) => {
                    const fmtV = (v) => (v == null ? "—" : v.toLocaleString());
                    const fmtP = (v) => (v == null ? "—" : v.toFixed(3));
                    // Neutral blue baseline; one distinct color per stats block
                    // so its highlighted 60-min window stands out in the chart,
                    // the legend, and the table dot. Where two windows overlap
                    // (a half's period peak == its rush peak) the bar is filled
                    // with the rush-peak color and outlined in the period color.
                    const barBase = d ? "#38bdf8" : "#3b82f6";
                    const winColor = {
                      amPeriod: d ? "#fbbf24" : "#d97706",
                      amPeak: d ? "#f472b6" : "#be185d",
                      noonPeriod: d ? "#34d399" : "#059669",
                      noonPeak: d ? "#10b981" : "#047857",
                      pmPeriod: d ? "#fb923c" : "#ea580c",
                      pmPeak: d ? "#c084fc" : "#9333ea",
                    };
                    // Active slot range highlighted from the stats table hover.
                    const range = statHover?.dayKey === day.dayKey ? statHover : null;
                    // Red bands over missing-file windows (no source TRJ uploaded).
                    const dayMissingSpans = buildMissingFileSpans(day.intervals);
                    return (
                      <div key={day.dayKey} className="flex flex-col xl:flex-row xl:items-stretch gap-4">
                        {/* Statistics — 25% (matches Top 10 Peak Intervals) */}
                        <div className={`${card} p-4 w-full min-w-0 xl:w-[22rem] xl:max-w-[40%] xl:shrink-0`}>
                          <div className="flex items-baseline justify-between gap-2 mb-3 flex-wrap">
                            <p className={`text-xs font-bold ${d ? "text-slate-200" : "text-slate-700"}`}>{day.label}</p>
                            <span className={`text-[10px] font-medium shrink-0 tabular-nums ${d ? "text-slate-400" : "text-slate-500"}`}>
                              {day.dailyTotal.toLocaleString()} veh
                            </span>
                          </div>
                          <div className="min-w-0">
                            <table className="w-full table-fixed border-collapse text-[10px]">
                              <colgroup>
                                <col className="w-[8.25rem]" />
                                {day.cols.map((c) => (
                                  <col key={c} />
                                ))}
                              </colgroup>
                              <thead>
                                <tr className={d ? "text-slate-400" : "text-slate-500"}>
                                  <th className="text-left font-semibold py-1 pr-2" />
                                  {day.cols.map((c) => (
                                    <th key={c} className="text-right font-semibold py-1 px-0.5">
                                      {c === "TOTAL" ? "Total" : c === "OTHER" ? "Other" : c}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              {day.blocks.map((blk, index) => {
                                const sectionPad = index === 0 ? "pt-1.5" : "pt-3";
                                const blkActive = range?.key === blk.key;
                                const rows = [
                                  ["Volume", (cd) => fmtV(cd?.volume)],
                                  ...(String(blk.key).endsWith("Peak") ? [["PHF", (cd) => fmtP(cd?.phf)]] : []),
                                ];
                                return (
                                  <tbody
                                    key={blk.key}
                                    onMouseEnter={() => {
                                      if (!blk.covered) return;
                                      const peakStart = blk.key.endsWith("Peak") && blk.covered
                                        ? (blk.fixedWindow ? blk.startSlot : (blk.cols.TOTAL?.peakStart ?? null))
                                        : null;
                                      const peakEnd = peakStart != null
                                        ? (blk.fixedWindow ? blk.endSlot : peakStart + day.windowSlots)
                                        : null;
                                      setStatHover({
                                        dayKey: day.dayKey,
                                        key: blk.key,
                                        start: blk.startSlot,
                                        end: blk.endSlot,
                                        peakStart,
                                        peakEnd,
                                      });
                                    }}
                                    onMouseLeave={() => setStatHover(null)}
                                    className={`${blk.covered ? "cursor-pointer" : ""} ${
                                      blkActive ? (d ? "bg-slate-700/40" : "bg-slate-100") : ""
                                    }`}
                                  >
                                    <tr>
                                      <td
                                        colSpan={day.cols.length + 1}
                                        className={`${sectionPad} pb-1 pr-2 align-top`}
                                      >
                                        <div className="flex items-baseline gap-x-1.5 flex-nowrap min-w-0">
                                          <span
                                            className="w-1.5 h-1.5 rounded-full shrink-0 self-center"
                                            style={{ backgroundColor: winColor[blk.key] }}
                                          />
                                          <span className={`font-bold uppercase tracking-wide leading-tight shrink-0 ${d ? "text-slate-300" : "text-slate-600"}`}>
                                            {blk.label}
                                          </span>
                                          <span className={`leading-tight truncate ${d ? "text-slate-500" : "text-slate-400"}`}>
                                            {blk.covered ? blk.note : DAILY_PEAK_NO_DATA_NOTE}
                                          </span>
                                        </div>
                                      </td>
                                    </tr>
                                    {rows.map(([rowLabel, get]) => (
                                      <tr key={rowLabel}>
                                        <td className={`text-left py-1 pr-2 ${d ? "text-slate-400" : "text-slate-500"}`}>
                                          {rowLabel}
                                        </td>
                                        {day.cols.map((c) => (
                                          <td
                                            key={c}
                                            className={`text-right py-1 px-0.5 font-medium tabular-nums ${d ? "text-slate-200" : "text-slate-700"}`}
                                          >
                                            {blk.covered ? (
                                              get(blk.cols[c])
                                            ) : (
                                              <span className={`font-normal ${d ? "text-slate-500" : "text-slate-400"}`}>N/A</span>
                                            )}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                );
                              })}
                            </table>
                          </div>
                        </div>

                        {/* Peak-hour bar graph — 75% (matches Interval Distribution) */}
                        <div className={`${card} p-4 w-full min-w-0 flex flex-col xl:flex-1 min-h-[280px]`}>
                          <div className="flex items-center justify-between mb-3 gap-2 flex-wrap shrink-0">
                            <p className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>
                              Volume by 15-min &amp; Peak Hours
                            </p>
                            <div className="flex items-center justify-end gap-x-3 gap-y-1 text-[10px] flex-wrap">
                              {dayMissingSpans.length > 0 && (
                                <span className="inline-flex items-center gap-1">
                                  <span
                                    className="w-2.5 h-2.5 rounded-sm shrink-0 border"
                                    style={{
                                      background: d ? "rgba(148,163,184,0.22)" : "rgba(100,116,139,0.16)",
                                      borderColor: d ? "rgba(148,163,184,0.7)" : "rgba(100,116,139,0.6)",
                                    }}
                                  />
                                  <span className={d ? "text-slate-300" : "text-slate-600"}>
                                    {dayMissingSpans.length} missing file gap{dayMissingSpans.length === 1 ? "" : "s"}
                                  </span>
                                </span>
                              )}
                              {dailyPeakLegendItems(peakMode).map(([k, lbl]) => (
                                <span key={k} className="inline-flex items-center gap-1">
                                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: winColor[k] }} />
                                  <span className={d ? "text-slate-300" : "text-slate-600"}>
                                    {lbl} {day.peaks[k] ? `${day.peaks[k].hour} · ${day.peaks[k].vol.toLocaleString()}` : "—"}
                                  </span>
                                </span>
                              ))}
                              {day.intervals.some((it) => it.wins.length > 1) && (
                                <span className="inline-flex items-center gap-1">
                                  <span
                                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                                    style={{ backgroundColor: winColor.amPeak, outline: `2px solid ${winColor.amPeriod}`, outlineOffset: -1 }}
                                  />
                                  <span className={d ? "text-slate-400" : "text-slate-500"}>= both (peak in period)</span>
                                </span>
                              )}
                            </div>
                          </div>
                          <div
                            className="relative w-full flex-1 min-h-[240px] select-none"
                            style={{ userSelect: "none", WebkitUserSelect: "none" }}
                            onMouseDown={(e) => e.preventDefault()}
                          >
                            <div className="absolute inset-0">
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart data={day.intervals} margin={{ top: 12, right: 4, bottom: 0, left: -10 }} barCategoryGap={1}>
                                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                                {dayMissingSpans.map((span, i) => (
                                  <ReferenceArea
                                    key={`stat-missing-${i}`}
                                    x1={span.x1}
                                    x2={span.x2}
                                    ifOverflow="extendDomain"
                                    fill={d ? "rgba(148,163,184,0.22)" : "rgba(100,116,139,0.16)"}
                                    stroke={d ? "rgba(148,163,184,0.7)" : "rgba(100,116,139,0.6)"}
                                    strokeDasharray="4 3"
                                  />
                                ))}
                                {/* Accent band over the hovered block's 60-min
                                    peak window — marks the peak bars instead of a
                                    glow; the rest of the half-day just dims. */}
                                {range?.peakStart != null && (
                                  <ReferenceArea
                                    x1={day.intervals[range.peakStart]?.label}
                                    x2={day.intervals[range.peakEnd - 1]?.label}
                                    ifOverflow="extendDomain"
                                    fill={winColor[range.key]}
                                    fillOpacity={d ? 0.22 : 0.16}
                                    stroke="none"
                                  />
                                )}
                                <XAxis
                                  dataKey="label"
                                  tick={{ fill: axisColor, fontSize: 9 }}
                                  tickLine={false}
                                  axisLine={false}
                              interval="preserveStartEnd"
                              minTickGap={24}
                              tickFormatter={(v) => String(v).replace(":00 ", " ")}
                                />
                                <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                                <Tooltip
                                  isAnimationActive={false}
                                  cursor={{ fill: d ? "rgba(148,163,184,0.1)" : "rgba(148,163,184,0.15)" }}
                                  content={(props) => <ChartTip {...props} d={d} />}
                                />
                                <Bar
                                  dataKey="total"
                                  name="vehicles"
                                  radius={[1, 1, 0, 0]}
                                  activeBar={{ stroke: d ? "#e2e8f0" : "#334155", strokeWidth: 1.5 }}
                                >
                                  {day.intervals.map((it, i) => {
                                    // A slot can fall in two windows (a half's
                                    // period peak == its rush peak). Default
                                    // (no hover): fill with the rush-peak color
                                    // and outline in the period color so the
                                    // overlap stays visible; otherwise blue base.
                                    const peakWin = it.wins.find((w) => w.endsWith("Peak"));
                                    const periodWin = it.wins.find((w) => w.endsWith("Period"));
                                    const baseFill = it.wins.length ? winColor[peakWin ?? periodWin] : barBase;
                                    const baseStroke = peakWin && periodWin ? winColor[periodWin] : undefined;
                                    // While hovering a stats block, only that
                                    // block's own peak bars keep their accent
                                    // color (and carry the peak band above);
                                    // every other bar drops to the neutral blue
                                    // base. The hovered half-day stays at full
                                    // strength; the opposite half fades back.
                                    const inRange = !range || (i >= range.start && i < range.end);
                                    const isHoveredPeak = range && it.wins.includes(range.key);
                                    const fill = !range ? baseFill : isHoveredPeak ? winColor[range.key] : barBase;
                                    const stroke = !range ? baseStroke : undefined;
                                    const fillOpacity = !range || inRange ? 1 : 0.15;
                                    return (
                                      <Cell
                                        key={i}
                                        fill={fill}
                                        stroke={stroke}
                                        strokeWidth={stroke ? 2 : undefined}
                                        fillOpacity={fillOpacity}
                                        style={{ transition: "fill 150ms ease, fill-opacity 150ms ease" }}
                                      />
                                    );
                                  })}
                                </Bar>
                              </BarChart>
                            </ResponsiveContainer>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                );
              })()}
            </div>
          )}

          {/* ── Data Quality Tab ──────────────────────────────────────── */}
          {chartTab === "quality" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className={`rounded-xl border px-4 py-3 min-w-0 overflow-hidden ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 truncate ${d ? "text-slate-500" : "text-slate-400"}`}>Total Rows</p>
                  <p className={`text-xl font-bold tabular-nums leading-tight ${d ? "text-sky-400" : "text-sky-700"}`}>{dataQuality.totalRows.toLocaleString()}</p>
                </div>
                <div className={`rounded-xl border px-4 py-3 min-w-0 overflow-hidden ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 truncate ${d ? "text-slate-500" : "text-slate-400"}`}>Total Issues</p>
                  <p className={`text-xl font-bold tabular-nums leading-tight ${displayedTotalIssues > 0 ? (d ? "text-red-400" : "text-red-600") : (d ? "text-emerald-400" : "text-emerald-600")}`}>
                    {displayedTotalIssues.toLocaleString()}
                  </p>
                </div>
                <div className={`rounded-xl border px-4 py-3 min-w-0 overflow-hidden ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 truncate ${d ? "text-slate-500" : "text-slate-400"}`}>Categories Affected</p>
                  <p className={`text-xl font-bold tabular-nums leading-tight ${qualityCategoriesAffected > 0 ? (d ? "text-amber-400" : "text-amber-600") : (d ? "text-emerald-400" : "text-emerald-600")}`}>
                    {qualityCategoriesAffected.toLocaleString()}
                  </p>
                  <p className={`text-[11px] mt-1 truncate ${d ? "text-slate-500" : "text-slate-500"}`}>
                    {qualityCategoriesAffected === 0
                      ? "All clear"
                      : `of ${qualityCategoryTotal} ${qualityCategoryTotal === 1 ? "category" : "categories"}`}
                  </p>
                </div>
                <div className={`rounded-xl border px-4 py-3 min-w-0 overflow-hidden ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 truncate ${d ? "text-slate-500" : "text-slate-400"}`}>Coverage</p>
                  <p className={`text-xl font-bold tabular-nums leading-tight break-words ${
                    trjCoveragePct == null
                      ? (d ? "text-slate-400" : "text-slate-500")
                      : trjCoveragePct >= 95
                        ? (d ? "text-emerald-400" : "text-emerald-600")
                        : trjCoveragePct >= 80
                          ? (d ? "text-amber-400" : "text-amber-600")
                          : (d ? "text-red-400" : "text-red-600")
                  }`}>
                    {trjIntervalsExpected > 0
                      ? `${trjIntervalsWithData.toLocaleString()} of ${trjIntervalsExpected.toLocaleString()} ${trjIntervalsExpected === 1 ? "interval" : "intervals"}`
                      : "—"}
                  </p>
                  {trjIntervalsMissing != null ? (
                    <p className={`text-[11px] mt-1 truncate ${d ? "text-slate-500" : "text-slate-500"}`}>
                      {trjIntervalsMissing === 0
                        ? "All intervals present"
                        : `${trjIntervalsMissing.toLocaleString()} interval${trjIntervalsMissing === 1 ? "" : "s"} missing`}
                    </p>
                  ) : null}
                </div>
              </div>

              {/* Interval Coverage Timeline */}
              {coverageWithIssues && (
                <div className={`${card} p-4 sm:p-5`}>
                  <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                    <p className={`text-xs font-bold uppercase tracking-wider ${d ? "text-slate-400" : "text-slate-500"}`}>
                      Interval Coverage
                    </p>
                    <div className="flex items-center gap-2 flex-wrap">
                      <DailyStatsPaginationControls
                        d={d}
                        showPagination={coveragePagination.showPagination}
                        page={coveragePagination.page}
                        totalPages={coveragePagination.totalPages}
                        rangeLabel={coveragePagination.rangeLabel}
                        onPageChange={setCoveragePage}
                      />
                      <span className={`text-[11px] font-semibold ${
                        coverageWithIssues.coverage >= 95 ? (d ? "text-green-400" : "text-green-600") :
                        coverageWithIssues.coverage >= 80 ? (d ? "text-yellow-400" : "text-yellow-600") :
                        (d ? "text-red-400" : "text-red-600")
                      }`}>
                        {coverageWithIssues.coverage}% covered
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-3 text-[11px]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: d ? "#22c55e" : "#16a34a" }} />
                      <span className={d ? "text-slate-300" : "text-slate-600"}>{(coverageWithIssues.present + coverageWithIssues.empty).toLocaleString()} with data</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: d ? "#94a3b8" : "#64748b" }} />
                      <span className={d ? "text-slate-300" : "text-slate-600"}>
                        {coverageMissingFileCount.toLocaleString()} missing file{coverageMissingFileCount === 1 ? "" : "s"}
                      </span>
                    </span>
                    {coverageWithIssues.issueCounts.anomaly > 0 && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: ISSUE_COLORS.anomaly }} />
                        <span className={d ? "text-slate-300" : "text-slate-600"}>{trjCountPhrase(coverageWithIssues.issueCounts.anomaly, "volume or flatline issue", "volume or flatline issues")}</span>
                      </span>
                    )}
                    {coverageWithIssues.issueCounts.missingData > 0 && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: ISSUE_COLORS.missingData }} />
                        <span className={d ? "text-slate-300" : "text-slate-600"}>{coverageWithIssues.issueCounts.missingData.toLocaleString()} missing data</span>
                      </span>
                    )}
                    {coverageWithIssues.issueCounts.error > 0 && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: ISSUE_COLORS.error }} />
                        <span className={d ? "text-slate-300" : "text-slate-600"}>{coverageWithIssues.issueCounts.error.toLocaleString()} other issue{coverageWithIssues.issueCounts.error === 1 ? "" : "s"}</span>
                      </span>
                    )}
                  </div>
                  <div className={`overflow-x-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}>
                    <div className="flex flex-col gap-[3px] min-w-[600px]">
                      {coveragePagination.visibleRows.map((day, dayIdx) => (
                        <div key={day.key} className="flex gap-[2px] items-center dq-rise" style={{ animationDelay: `${dayIdx * 45}ms` }}>
                          <div className={`w-20 text-[10px] font-medium text-right pr-2 shrink-0 ${d ? "text-slate-400" : "text-slate-500"}`}>
                            {day.label}
                          </div>
                          <div className="flex gap-[2px] flex-1 min-w-0">
                            {day.slots.map((slot, i) => (
                              <div
                                key={i}
                                onMouseEnter={(e) => setCoverageHover({ day, slotIdx: i, slot, x: e.clientX, y: e.clientY })}
                                onMouseMove={(e) => setCoverageHover((prev) => (prev && prev.day === day && prev.slotIdx === i ? { ...prev, x: e.clientX, y: e.clientY } : prev))}
                                onMouseLeave={() => setCoverageHover((prev) => (prev && prev.day === day && prev.slotIdx === i ? null : prev))}
                                className="flex-1 h-4 rounded-[1px] heat-cell-animate relative cursor-pointer transition-transform duration-150 hover:scale-[1.6] hover:z-10 hover:shadow-md"
                                style={{ backgroundColor: coverageColor(slot), animationDelay: `${Math.min(dayIdx * 45 + i * 6, 520)}ms` }}
                              />
                            ))}
                          </div>
                          <div className={`w-24 text-[10px] pl-2 shrink-0 ${d ? "text-slate-400" : "text-slate-500"}`}>
                            {day.coverage}% · {day.volume.toLocaleString()}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                  {/* Interactive cell tooltip: status, volume, and per-file issues. */}
                  {coverageHover && (() => {
                    const { day, slotIdx, slot, x, y } = coverageHover;
                    const slotIssues = slot && slot.issues ? slot.issues : [];
                    const statusLabel = !slot
                      ? "Outside collection window"
                      : slot.status === "missing" ? "Missing file"
                      : slot.status === "empty" ? "Empty interval"
                      : "With data";
                    // Group issues by their source file so the tooltip lists each
                    // problem file once with its issue types underneath.
                    const byFile = new Map();
                    for (const it of slotIssues) {
                      const key = it.file || "Run";
                      if (!byFile.has(key)) byFile.set(key, []);
                      byFile.get(key).push(it);
                    }
                    return (
                      <div
                        className={`fixed z-50 pointer-events-none max-w-xs rounded-md border px-3 py-2 text-[11px] shadow-xl ${d ? "bg-slate-900 border-slate-700 text-slate-200" : "bg-white border-slate-200 text-slate-700"}`}
                        style={{ left: Math.min(x + 14, (typeof window !== "undefined" ? window.innerWidth : 9999) - 300), top: y + 14 }}
                      >
                        <div className="font-semibold mb-0.5">
                          {day.label} {fmtClock(slotIdx * 15)}
                        </div>
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: coverageColor(slot) }} />
                          <span>{statusLabel}</span>
                        </div>
                        <div className={d ? "text-slate-400" : "text-slate-500"}>
                          Volume: <span className={`font-semibold ${d ? "text-slate-200" : "text-slate-700"}`}>{slot && slot.count != null ? slot.count.toLocaleString() : "—"}</span>
                        </div>
                        {slotIssues.length > 0 ? (
                          <div className={`mt-1.5 pt-1.5 border-t ${d ? "border-slate-700" : "border-slate-200"}`}>
                            <div className={`font-semibold mb-1 ${d ? "text-red-400" : "text-red-600"}`}>
                              {slotIssues.length} issue{slotIssues.length === 1 ? "" : "s"}
                            </div>
                            <div className="space-y-1">
                              {[...byFile.entries()].map(([file, items]) => (
                                <div key={file}>
                                  <div className={`font-medium truncate ${d ? "text-slate-300" : "text-slate-600"}`}>{file}</div>
                                  <ul className="ml-2 list-disc list-inside">
                                    {items.map((it, idx) => (
                                      <li key={idx} className={d ? "text-slate-400" : "text-slate-500"}>
                                        <span className="font-medium">{it.label}</span>{it.text ? ` — ${it.text}` : ""}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : (
                          slot && (
                            <div className={`mt-1 ${d ? "text-slate-500" : "text-slate-400"}`}>No issues</div>
                          )
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              <div className={`${card} p-4 sm:p-5`}>
                <div
                  className={`flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 ${(displayedTotalIssues > 0 || clearBreakdownOpen) ? "mb-4" : ""} ${displayedTotalIssues === 0 ? "cursor-pointer" : ""}`}
                  onClick={displayedTotalIssues === 0 ? () => setClearBreakdownOpen((open) => !open) : undefined}
                  onKeyDown={displayedTotalIssues === 0 ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setClearBreakdownOpen((open) => !open); } } : undefined}
                  role={displayedTotalIssues === 0 ? "button" : undefined}
                  tabIndex={displayedTotalIssues === 0 ? 0 : undefined}
                  aria-expanded={displayedTotalIssues === 0 ? clearBreakdownOpen : undefined}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {displayedTotalIssues === 0 && (
                      <span className={`text-[10px] transition-transform duration-200 shrink-0 ${clearBreakdownOpen ? "rotate-90" : ""} ${d ? "text-slate-500" : "text-slate-400"}`}>▶</span>
                    )}
                    <p className={`text-xs font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-400" : "text-slate-500"}`}>Issue Breakdown</p>
                    {displayedTotalIssues > 0 && clearQualityCategories.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setClearBreakdownOpen((open) => !open)}
                        aria-expanded={clearBreakdownOpen}
                        className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${d ? "text-slate-400 hover:text-slate-200" : "text-slate-500 hover:text-slate-800"}`}
                      >
                        <span>
                          {clearQualityCategories.length} other {clearQualityCategories.length === 1 ? "category" : "categories"}
                        </span>
                        <span className={`text-[10px] transition-transform duration-200 ${clearBreakdownOpen ? "rotate-90" : ""}`}>▶</span>
                      </button>
                    )}
                  </div>
                  {displayedTotalIssues > 0 ? (
                    <p className={`text-[11px] font-semibold tabular-nums ${d ? "text-slate-400" : "text-slate-500"}`}>
                      {displayedTotalIssues.toLocaleString()} total issue{displayedTotalIssues === 1 ? "" : "s"}
                    </p>
                  ) : (
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums shrink-0 ${d ? "bg-green-500/15 text-green-300 border-green-700/40" : "bg-green-50 text-green-700 border-green-200"}`}>
                      None
                    </span>
                  )}
                </div>
                <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${(displayedTotalIssues > 0 || clearBreakdownOpen) ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
                <div className={`overflow-hidden ${(displayedTotalIssues > 0 || clearBreakdownOpen) ? "" : "pointer-events-none"}`} aria-hidden={!(displayedTotalIssues > 0 || clearBreakdownOpen)}>
                <div className="space-y-3">
                  {primaryQualityCategories.map((issue, idx) => {
                    const pct = displayedTotalIssues > 0 ? (issue.count / displayedTotalIssues) * 100 : 0;
                    const details = issue.details || [];
                    const expandable = issue.count > 0 && details.length > 0;
                    const expanded = expandedIssues.has(issue.label);
                    const toggle = () =>
                      setExpandedIssues((prev) => {
                        const next = new Set(prev);
                        if (next.has(issue.label)) next.delete(issue.label);
                        else next.add(issue.label);
                        return next;
                      });
                    return (
                      <div key={issue.label || idx}>
                        <div
                          role={expandable ? "button" : undefined}
                          tabIndex={expandable ? 0 : undefined}
                          aria-expanded={expandable ? expanded : undefined}
                          onClick={expandable ? toggle : undefined}
                          onKeyDown={expandable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } } : undefined}
                          className={expandable ? "cursor-pointer" : undefined}
                        >
                          <div className="flex items-center justify-between gap-3 mb-1">
                            <div className="flex items-center gap-2 min-w-0">
                              {expandable && (
                                <span className={`text-[10px] transition-transform shrink-0 ${expanded ? "rotate-90" : ""} ${d ? "text-slate-500" : "text-slate-400"}`}>▶</span>
                              )}
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: issue.color }} />
                              <span className={`text-[12px] font-semibold truncate ${d ? "text-slate-200" : "text-slate-700"}`}>
                                {issue.label}
                              </span>
                            </div>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums shrink-0 ${
                              issue.count > 0
                                ? (d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200")
                                : (d ? "bg-green-500/15 text-green-300 border-green-700/40" : "bg-green-50 text-green-700 border-green-200")
                            }`}>
                              {issue.count > 0
                                ? `${issue.count.toLocaleString()} issue${issue.count === 1 ? "" : "s"}`
                                : "None"}
                            </span>
                          </div>
                          <div
                            className="relative h-6 rounded-lg overflow-hidden"
                            style={{ backgroundColor: d ? "rgba(51,65,85,0.45)" : "rgba(226,232,240,0.8)" }}
                          >
                            <div
                              className="absolute inset-y-0 left-0 rounded-lg transition-all duration-500 ease-out"
                              style={{
                                width: `${issue.count > 0 ? Math.max(pct, 4) : 0}%`,
                                backgroundColor: issue.color,
                                opacity: issue.count > 0 ? 0.85 : 0,
                              }}
                            />
                          </div>
                        </div>
                        {expandable && expanded && (
                          <div className={`ml-4 mt-2 rounded-lg border ${d ? "border-slate-700/50 bg-slate-800/30" : "border-slate-200 bg-slate-50"}`}>
                            <div className={`max-h-52 overflow-y-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"} divide-y ${d ? "divide-slate-700/40" : "divide-slate-200/70"}`}>
                              {details.slice(0, 50).map((item, dIdx) => (
                                <div key={dIdx} className="flex items-start gap-2 px-3 py-1.5 text-[11px]">
                                  {item.file ? (
                                    <span className={`font-mono font-medium shrink-0 max-w-[40%] truncate ${d ? "text-sky-300" : "text-sky-700"}`} title={item.file}>
                                      {item.file}
                                    </span>
                                  ) : null}
                                  <span className={`break-all ${d ? "text-slate-300" : "text-slate-600"}`}>
                                    {item.text}
                                  </span>
                                </div>
                              ))}
                              {details.length > 50 && (
                                <div className={`px-3 py-1.5 text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
                                  +{(details.length - 50).toLocaleString()} more
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {displayedTotalIssues > 0 && clearQualityCategories.length > 0 && (
                  <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${clearBreakdownOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
                    <div className={`overflow-hidden ${clearBreakdownOpen ? "" : "pointer-events-none"}`} aria-hidden={!clearBreakdownOpen}>
                      <div className="space-y-3 pt-3">
                        {clearQualityCategories.map((issue, idx) => {
                          return (
                            <div key={issue.label || idx}>
                              <div className="flex items-center justify-between gap-3 mb-1">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: issue.color }} />
                                  <span className={`text-[12px] font-semibold truncate ${d ? "text-slate-200" : "text-slate-700"}`}>
                                    {issue.label}
                                  </span>
                                </div>
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums shrink-0 ${d ? "bg-green-500/15 text-green-300 border-green-700/40" : "bg-green-50 text-green-700 border-green-200"}`}>
                                  None
                                </span>
                              </div>
                              <div
                                className="relative h-6 rounded-lg overflow-hidden"
                                style={{ backgroundColor: d ? "rgba(51,65,85,0.45)" : "rgba(226,232,240,0.8)" }}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
                </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function TrjAnalytics(props) {
  const {
    variant = "trj",
    classTablesOnly = false,
    d,
    projectId: projectIdProp,
    locationId: locationIdProp,
    locationIds: locationIdsProp = EMPTY_ANALYTICS_LIST,
    validationResult,
    analyticsRows = EMPTY_ANALYTICS_LIST,
    analyticsSource,
    showLocationFilter = false,
  } = props;
  const [dataView, setDataView] = useState("raw");
  const [selectedLocationId, setSelectedLocationId] = useState("all");
  const [selectedFileId, setSelectedFileId] = useState(null);
  const [savedAlgReports, setSavedAlgReports] = useState([]);
  const [savedAlgReportsLoadedFor, setSavedAlgReportsLoadedFor] = useState("");
  const [modifiedRowsResult, setModifiedRowsResult] = useState(null);
  const projectId = String(
    projectIdProp || analyticsSource?.project_code || validationResult?.project_code || "",
  ).trim();
  const runTransId = validationResult?.run_trans_id
    || analyticsRows.find((file) => file?.run_trans_id)?.run_trans_id
    || null;
  const knownLocationIds = [
    ...new Set([
      ...locationIdsProp,
      ...(analyticsSource?.location_ids || []),
      locationIdProp,
      analyticsSource?.location_id,
    ].map((id) => String(id || "").trim()).filter(Boolean)),
  ];
  const locationChoices = useMemo(
    () => trjAnalyticsLocationChoices(locationIdsProp, analyticsSource),
    [analyticsSource, locationIdsProp],
  );
  const reportLocationIds = selectedLocationId !== "all"
    ? [selectedLocationId]
    : (locationChoices.length > 1
      ? locationChoices
      : [String(locationIdProp || knownLocationIds[0] || validationResult?.location_id || "").trim()].filter(Boolean));
  const reportLocationIdsKey = JSON.stringify(reportLocationIds);
  const savedAlgReportLookupKey = JSON.stringify([projectId, runTransId, reportLocationIds]);

  useEffect(() => {
    if (variant === "deliverable" || classTablesOnly) return undefined;
    const locationIds = JSON.parse(reportLocationIdsKey);
    setSavedAlgReports([]);
    setSavedAlgReportsLoadedFor("");
    if (!projectId || !locationIds.length) {
      setSavedAlgReportsLoadedFor(savedAlgReportLookupKey);
      return undefined;
    }

    let active = true;
    fetchSavedAlgReportsByLocation(projectId, locationIds, runTransId, () => active).then((reports) => {
      if (!active) return;
      setSavedAlgReports(reports);
      setSavedAlgReportsLoadedFor(savedAlgReportLookupKey);
    });

    return () => {
      active = false;
    };
  }, [classTablesOnly, projectId, reportLocationIdsKey, runTransId, savedAlgReportLookupKey, variant]);

  const currentLocationIds = useMemo(() => JSON.parse(reportLocationIdsKey), [reportLocationIdsKey]);
  const savedAlgReportsReady = savedAlgReportsLoadedFor === savedAlgReportLookupKey;
  const activeSavedAlgReports = useMemo(() => (
    savedAlgReportsReady
      ? savedAlgReports.filter((report) => (
        currentLocationIds.some((locationId) => locationIndexesMatch(report.location_id, locationId))
      ))
      : EMPTY_ANALYTICS_LIST
  ), [currentLocationIds, reportLocationIdsKey, savedAlgReports, savedAlgReportsReady]);
  const modifiedExportKinds = useMemo(() => ({
    volume: activeSavedAlgReports.some((report) => Array.isArray(report.intervals) && report.intervals.length > 0),
    class: activeSavedAlgReports.some((report) => Array.isArray(report.class_intervals) && report.class_intervals.length > 0),
  }), [activeSavedAlgReports]);
  const modifiedSourceRows = useMemo(() => {
    if (showLocationFilter && selectedLocationId !== "all" && locationChoices.length > 1) {
      return buildTrjAnalyticsRowsForLocation(analyticsSource, selectedLocationId, locationChoices);
    }
    return analyticsRows;
  }, [analyticsRows, analyticsSource, locationChoices, selectedLocationId, showLocationFilter]);
  const modifiedFile = modifiedSourceRows.find((file) => file.id === selectedFileId)
    || modifiedSourceRows[0]
    || null;
  const modifiedWorkerRows = useMemo(
    () => modifiedFile ? [modifiedFile] : EMPTY_ANALYTICS_LIST,
    [modifiedFile],
  );
  const modifiedRowsResultMatches = modifiedRowsResult?.sourceRows === modifiedSourceRows
    && modifiedRowsResult?.reports === activeSavedAlgReports
    && modifiedRowsResult?.locationId === selectedLocationId
    && modifiedRowsResult?.fileId === modifiedFile?.id;
  const modifiedAnalyticsRows = useMemo(() => {
    if (!modifiedRowsResultMatches || !modifiedRowsResult?.rows?.length) return EMPTY_ANALYTICS_LIST;
    const transformedFile = modifiedRowsResult.rows[0];
    return modifiedSourceRows.map((file) => (
      file.id === modifiedFile?.id ? transformedFile : file
    ));
  }, [modifiedFile?.id, modifiedRowsResult, modifiedRowsResultMatches, modifiedSourceRows]);

  useEffect(() => {
    if (!classTablesOnly && variant !== "deliverable" && dataView === "modified-raw" && savedAlgReportsReady && !activeSavedAlgReports.length) {
      setDataView("raw");
    }
  }, [activeSavedAlgReports.length, classTablesOnly, dataView, savedAlgReportsReady, variant]);

  useEffect(() => {
    if (variant === "deliverable" || dataView !== "modified-raw" || !activeSavedAlgReports.length) {
      return undefined;
    }
    if (modifiedRowsResultMatches) return undefined;

    let active = true;
    let worker;
    setModifiedRowsResult(null);
    try {
      worker = new Worker(new URL("../workers/trjAlgModifiedRows.worker.js", import.meta.url), {
        type: "module",
      });
      worker.onmessage = (event) => {
        if (!active) return;
        const rows = event.data?.error
          ? trjRowsForSavedAlgReports(modifiedWorkerRows, activeSavedAlgReports, selectedLocationId)
          : event.data?.rows;
        setModifiedRowsResult({
          sourceRows: modifiedSourceRows,
          reports: activeSavedAlgReports,
          locationId: selectedLocationId,
          fileId: modifiedFile?.id,
          rows: Array.isArray(rows) ? rows : [],
        });
      };
      worker.onerror = () => {
        if (!active) return;
        setModifiedRowsResult({
          sourceRows: modifiedSourceRows,
          reports: activeSavedAlgReports,
          locationId: selectedLocationId,
          fileId: modifiedFile?.id,
          rows: trjRowsForSavedAlgReports(modifiedWorkerRows, activeSavedAlgReports, selectedLocationId),
        });
      };
      worker.postMessage({
        rows: modifiedWorkerRows,
        reports: activeSavedAlgReports,
        selectedLocationId,
      });
    } catch {
      setModifiedRowsResult({
        sourceRows: modifiedSourceRows,
        reports: activeSavedAlgReports,
        locationId: selectedLocationId,
        fileId: modifiedFile?.id,
        rows: trjRowsForSavedAlgReports(modifiedWorkerRows, activeSavedAlgReports, selectedLocationId),
      });
    }

    return () => {
      active = false;
      worker?.terminate();
    };
  }, [
    activeSavedAlgReports,
    dataView,
    modifiedRowsResultMatches,
    modifiedFile?.id,
    modifiedWorkerRows,
    modifiedSourceRows,
    selectedLocationId,
    variant,
  ]);

  const hasSavedAlgReport = activeSavedAlgReports.length > 0
    || (dataView === "modified-raw" && !savedAlgReportsReady);
  const handleSelectedLocationChange = (locationId) => {
    setSelectedLocationId(locationId);
    setSelectedFileId(null);
  };
  const handleSelectedFileChange = (fileId) => {
    setSelectedFileId(fileId);
  };

  if (variant === "deliverable") {
    return <TrjAnalyticsContent {...props} />;
  }

  if (classTablesOnly) {
    return <TrjAnalyticsContent {...props} dataView="raw" classTablesOnly />;
  }

  return (
    <div className="space-y-3">
      {hasSavedAlgReport ? (
        <SegmentedTabs
          tabs={[
            { id: "raw", label: "RAW" },
            { id: "modified-raw", label: "MODIFIED" },
          ]}
          activeId={dataView}
          onChange={setDataView}
          d={d}
        />
      ) : null}
      <TrjAnalyticsContent
        {...props}
        analyticsRows={dataView === "modified-raw"
          ? (modifiedRowsResultMatches ? modifiedAnalyticsRows : EMPTY_ANALYTICS_LIST)
          : analyticsRows}
        selectedLocationId={showLocationFilter ? selectedLocationId : undefined}
        onSelectedLocationChange={showLocationFilter ? handleSelectedLocationChange : undefined}
        selectedFileId={selectedFileId}
        onSelectedFileChange={handleSelectedFileChange}
        dataView={dataView}
        modifiedExportKinds={modifiedExportKinds}
        exportLocationIds={reportLocationIds}
        isModifiedLoading={dataView === "modified-raw" && !modifiedRowsResultMatches}
      />
    </div>
  );
}
