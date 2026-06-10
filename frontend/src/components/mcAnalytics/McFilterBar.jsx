import React, { useState } from "react";
import { ALL_FHWA_CLASSES } from "./constants.js";
import { fmtHour } from "./utils.js";
import { exportMcData } from "./exportUtils.js";
import { MC_ANALYTICS_EXPORT_FORMATS } from "../../lib/featureFlags.js";

// ─── Constants ─────────────────────────────────────────────────────────────────

const INTERVAL_PRESETS = [
  { label: "Raw",   value: "raw",  hint: "Per vehicle event" },
  { label: "1m",    value: "1m",   hint: "1 minute" },
  { label: "5m",    value: "5m",   hint: "5 minutes" },
  { label: "15m",   value: "15m",  hint: "15 minutes" },
  { label: "30m",   value: "30m",  hint: "30 minutes" },
  { label: "1h",    value: "1h",   hint: "1 hour" },
  { label: "2h",    value: "2h",   hint: "2 hours" },
  { label: "4h",    value: "4h",   hint: "4 hours" },
  { label: "6h",    value: "6h",   hint: "6 hours" },
  { label: "12h",   value: "12h",  hint: "12 hours" },
  { label: "Daily", value: "24h",  hint: "24 hours / 1 day" },
];

const DAYS_OF_WEEK = [
  { label: "M",  value: 1, full: "Monday" },
  { label: "T",  value: 2, full: "Tuesday" },
  { label: "W",  value: 3, full: "Wednesday" },
  { label: "Th", value: 4, full: "Thursday" },
  { label: "F",  value: 5, full: "Friday" },
  { label: "Sa", value: 6, full: "Saturday" },
  { label: "Su", value: 0, full: "Sunday" },
];

const PEAK_PRESETS = [
  { label: "AM Peak",  value: "am",    start: 0,  end: 11, hint: "12:00 AM – 11:00 AM" },
  { label: "PM Peak",  value: "pm",    start: 12, end: 23, hint: "12:00 PM – 11:00 PM" },
  { label: "Midday",   value: "mid",   start: 10, end: 14, hint: "10:00 AM – 2:00 PM" },
  { label: "Full Day", value: "full",  start: 0,  end: 23, hint: "All hours" },
];

const EXPORT_FORMATS = [
  {
    value: "csv",
    label: "CSV",
  },
  {
    value: "json",
    label: "JSON",
  },
  {
    value: "pdf",
    label: "PDF",
  },
  {
    value: "docx",
    label: "DOCX",
  },
];

const EXPORT_COLUMNS = [
  { key: "interval_start", label: "Timestamp",                required: true  },
  { key: "count_value",    label: "Volume Count",             required: true  },
  { key: "movement",       label: "Movement / Direction",     required: false },
  { key: "lane",           label: "Lane Number",              required: false },
  { key: "date_key",       label: "Date Key (YYYY-MM-DD)",    required: false, derived: true },
  { key: "hour_interval",  label: "Hour Interval (HH:mm)",    required: false, derived: true },
  { key: "day_of_week",    label: "Day of Week",              required: false, derived: true },
  { key: "peak_period",    label: "Peak Period Label",         required: false, derived: true },
  { key: "class_type",     label: "Vehicle Class (FHWA)",     required: false },
];

const DEFAULT_COLS = EXPORT_COLUMNS.filter((c) => c.required || c.derived).map((c) => c.key);

function parseDirectionFileMeta(fileName) {
  const stem = String(fileName || "")
    .trim()
    .replace(/\.[^/.]+$/, "");
  if (!stem) return null;
  const parts = stem.split(/[\s_-]+/).filter(Boolean);
  const directionToken = parts.find((p) => /^[NSEW]B\d*$/i.test(p));
  if (!directionToken || !parts[0]) return null;
  return {
    baseKey: parts[0],
    direction: directionToken.toUpperCase(),
  };
}

function compareVersionKey(a, b) {
  return String(a || "").localeCompare(String(b || ""));
}

function latestDirectionalFiles(analyticsRows, activeFile, kind) {
  if (kind !== "volume" && kind !== "class") return [];
  const activeMeta = parseDirectionFileMeta(activeFile?.fileName);
  if (!activeMeta) return [];
  const siblings = (Array.isArray(analyticsRows) ? analyticsRows : []).filter((file) => {
    if (String(file?.kind || "").toLowerCase() !== String(kind || "").toLowerCase()) return false;
    const meta = parseDirectionFileMeta(file?.fileName);
    return !!meta && meta.baseKey === activeMeta.baseKey;
  });
  const byDirection = new Map();
  for (const file of siblings) {
    const meta = parseDirectionFileMeta(file?.fileName);
    if (!meta) continue;
    const current = byDirection.get(meta.direction);
    if (!current) {
      byDirection.set(meta.direction, file);
      continue;
    }
    const currentKey = `${current?.run_trans_id || ""}|${current?.id || ""}`;
    const nextKey = `${file?.run_trans_id || ""}|${file?.id || ""}`;
    if (compareVersionKey(nextKey, currentKey) > 0) {
      byDirection.set(meta.direction, file);
    }
  }
  return [...byDirection.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, file]) => file);
}

// ─── Component ─────────────────────────────────────────────────────────────────

export default function McFilterBar({
  d,
  theme,
  analyticsRows,
  activeFile,
  kind,
  movementFilterOptions,
  lanes,
  availableDates,
  movement,
  setMovement,
  lane,
  setLane,
  classType,
  setClassType,
  dateFilter,
  setDateFilter,
  setFileId,
  setDirection,
  advPanel,
  setAdvPanel,
  hourRange,
  setHourRange,
  rows = [],
  stats = {},
  dataQuality = null,
  onResetFilters,
  timeInterval = "15m",
  setTimeInterval,
  minIntervalMinutes = 1,
  selectedDays = [0, 1, 2, 3, 4, 5, 6],
  setSelectedDays,
  // Extended optional props — all have internal fallback state
  volumeRange: extVolumeRange,
  setVolumeRange: extSetVolumeRange,
  showAnomaliesOnly: extShowAnomalies,
  setShowAnomaliesOnly: extSetShowAnomalies,
  dateRangeStart: extDateStart,
  setDateRangeStart: extSetDateStart,
  dateRangeEnd: extDateEnd,
  setDateRangeEnd: extSetDateEnd,
}) {
  const { card } = theme;

  // ── Internal state fallbacks for new optional props ─────────────────────────
  const [intVolumeRange,    setIntVolumeRange]    = useState({ min: "", max: "" });
  const [intShowAnomalies,  setIntShowAnomalies]  = useState(false);
  const [intDateStart,      setIntDateStart]      = useState("");
  const [intDateEnd,        setIntDateEnd]        = useState("");

  const volumeRange        = extVolumeRange        ?? intVolumeRange;
  const setVolumeRange     = extSetVolumeRange     ?? setIntVolumeRange;
  const showAnomaliesOnly  = extShowAnomalies      ?? intShowAnomalies;
  const setShowAnomaliesOnly = extSetShowAnomalies ?? setIntShowAnomalies;
  const dateRangeStart     = extDateStart          ?? intDateStart;
  const setDateRangeStart  = extSetDateStart       ?? setIntDateStart;
  const dateRangeEnd       = extDateEnd            ?? intDateEnd;
  const setDateRangeEnd    = extSetDateEnd         ?? setIntDateEnd;

  // ── Local UI state ──────────────────────────────────────────────────────────
  const [isCustomInterval,  setIsCustomInterval]  = useState(false);
  const [customIntervalVal, setCustomIntervalVal] = useState(10);
  const [customIntervalUnit,setCustomIntervalUnit]= useState("min");
  const [showCustomHourRange, setShowCustomHourRange] = useState(false);
  const exportFormats = MC_ANALYTICS_EXPORT_FORMATS === "csvonly"
    ? EXPORT_FORMATS.filter((fmt) => fmt.value === "csv")
    : EXPORT_FORMATS;
  const isCsvOnlyMode = exportFormats.length === 1 && exportFormats[0].value === "csv";

  // ── Export state ────────────────────────────────────────────────────────────
  const [exportFormat,    setExportFormat]    = useState(exportFormats[0]?.value || "csv");
  const [includeMetadata, setIncludeMetadata] = useState(false);
  const [includeStats,    setIncludeStats]    = useState(true);
  const [appendTimestamp, setAppendTimestamp] = useState(false);
  const [customFileName,  setCustomFileName]  = useState("");
  const [selectedCols,    setSelectedCols]    = useState(DEFAULT_COLS);
  const [exportAllDirections, setExportAllDirections] = useState(false);
  const [exportLoading,   setExportLoading]   = useState(false);
  const activeFileDirection = parseDirectionFileMeta(activeFile?.fileName);
  const allDirectionalFiles = latestDirectionalFiles(analyticsRows, activeFile, kind);
  const canExportAllDirections = allDirectionalFiles.length > 1;
  const useMultiSheetExport = exportAllDirections && canExportAllDirections;
  const exportFileExtension = useMultiSheetExport ? ".xlsx" : ".csv";
  const defaultFileBaseName = String(activeFile?.fileName || "metrocount-export")
    .replace(/\.[^/.]+$/, "");

  // ── Active filter count badge ───────────────────────────────────────────────
  const activeFilterCount = [
    movement !== "all",
    lane !== "all",
    classType !== "all",
    dateFilter !== "all",
    selectedDays.length < 7,
    hourRange.start !== 0 || hourRange.end !== 23,
    !!(dateRangeStart || dateRangeEnd),
  ].filter(Boolean).length;

  // ── Handlers ───────────────────────────────────────────────────────────────
  const toggleDay = (dayValue) => {
    if (!setSelectedDays) return;
    setSelectedDays(
      selectedDays.includes(dayValue)
        ? selectedDays.filter((v) => v !== dayValue)
        : [...selectedDays, dayValue]
    );
  };

  const applyPeak = (preset) => {
    setHourRange({ start: preset.start, end: preset.end });
    setShowCustomHourRange(false);
  };

  const isPresetHourRange = PEAK_PRESETS.some(
    (p) => p.start === hourRange.start && p.end === hourRange.end,
  );

  const handleSelectInterval = (val) => {
    setIsCustomInterval(false);
    setTimeInterval?.(val);
  };

  const applyCustomInterval = () => {
    const rawMins = customIntervalUnit === "hr" ? customIntervalVal * 60 : customIntervalVal;
    const mins = Math.max(customIntervalMin, rawMins);
    setTimeInterval?.(`custom:${mins}`);
  };

  const toggleCol = (key) => {
    const col = EXPORT_COLUMNS.find((c) => c.key === key);
    if (col?.required) return;
    setSelectedCols((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleExport = async () => {
    setExportLoading(true);
    await new Promise((r) => setTimeout(r, 100));
    const selectedFormat = isCsvOnlyMode ? "csv" : exportFormat;
    const filenameInput = customFileName.trim();
    const exportRows = exportAllDirections && canExportAllDirections
      ? allDirectionalFiles.flatMap((file) => {
          const fileRows = Array.isArray(file?.rows) ? file.rows : [];
          const fileDirection = parseDirectionFileMeta(file?.fileName)?.direction || "";
          return fileRows.map((row) => ({
            ...row,
            __exportDirection: fileDirection || activeFileDirection?.direction || "",
          }));
        })
      : rows;
    await exportMcData(exportRows.length ? exportRows : rows, {
      format: selectedFormat,
      includeMetadata,
      includeStats,
      fileName: filenameInput || defaultFileBaseName || "metrocount-export",
      appendTimestamp,
      stats,
      selectedCols,
      report: {
        fileName: filenameInput || defaultFileBaseName || "metrocount-export",
        projectId: activeFile?.projectId || "",
        locId: activeFile?.locIndex ?? "",
        kind,
        exportAllDirections: exportAllDirections && canExportAllDirections,
        dataQuality,
        rootSelector: "#mc-analytics-report",
      },
    });
    setExportLoading(false);
  };

  // ── Chip classes ────────────────────────────────────────────────────────────
  const chipOn  = "text-[10px] font-mono font-semibold px-2 py-0.5 rounded border transition-all bg-blue-600 border-blue-500 text-white";
  const chipOff = `text-[10px] font-mono font-semibold px-2 py-0.5 rounded border transition-all ${
    d ? "bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-100 hover:border-slate-500"
      : "bg-white border-slate-300 text-slate-500 hover:text-slate-800 hover:border-slate-400"
  }`;

  const currentInterval = isCustomInterval ? "custom" : timeInterval;

  const intervalPresetMinutes = {
    raw: 0,
    "1m": 1,
    "5m": 5,
    "15m": 15,
    "30m": 30,
    "1h": 60,
    "2h": 120,
    "4h": 240,
    "6h": 360,
    "12h": 720,
    "24h": 24 * 60,
  };
  const allowedIntervalPresets = INTERVAL_PRESETS.filter((opt) => {
    const mins = intervalPresetMinutes[opt.value] ?? 0;
    return mins === 0 || mins >= minIntervalMinutes;
  });
  const customIntervalMin = Math.max(1, minIntervalMinutes);

  // ── Separator ───────────────────────────────────────────────────────────────
  const Sep = () => (
    <div className={`w-px h-7 self-center shrink-0 ${d ? "bg-slate-700" : "bg-slate-200"}`} />
  );

  return (
    <div className="space-y-2 w-full">

      {/* ════════════════════════════════════════════════════════════════
          QUICK BAR — always visible
      ════════════════════════════════════════════════════════════════ */}
      <div className={`${card} px-4 py-2.5 flex flex-wrap gap-x-4 gap-y-2.5 items-center justify-between border shadow-sm ${
        d ? "border-slate-700/60 bg-slate-900/80" : "border-slate-200"
      }`}>

        <div className="flex flex-wrap items-center gap-3 min-w-0 flex-1">

          {/* ── File selector ── */}
          {analyticsRows.length === 1 ? (
            <div className="flex flex-col min-w-0">
              <span className="text-[9px] font-bold uppercase tracking-widest text-slate-400">File</span>
              <span className={`text-[11px] font-semibold truncate max-w-[140px] ${d ? "text-slate-200" : "text-slate-700"}`}>
                {activeFile?.fileName ?? "—"}
              </span>
            </div>
          ) : analyticsRows.length > 1 ? (
            <div className="flex flex-col min-w-0">
              <label className="text-[9px] font-bold uppercase tracking-widest text-slate-400 mb-0.5">File</label>
              <select
                value={activeFile?.id ?? ""}
                onChange={(e) => {
                  setFileId(e.target.value);
                  setMovement("all"); setLane("all"); setClassType("all");
                  setDirection("all"); setDateFilter("all");
                }}
                className={`text-[11px] rounded-md border px-2 py-1 font-medium outline-none w-36 ${
                  d ? "bg-slate-800 border-slate-700 text-slate-100 focus:border-blue-500"
                    : "bg-white border-slate-300 text-slate-800 focus:border-blue-500"
                }`}
              >
                {analyticsRows.map((f) => {
                  const sameNameCount = analyticsRows.filter((row) => row.fileName === f.fileName).length;
                  const versionTag = String(f.run_trans_id || f.id || "").slice(0, 8);
                  const label = sameNameCount > 1 && versionTag
                    ? `${f.fileName} (${versionTag})`
                    : f.fileName;
                  return <option key={f.id} value={f.id}>{label}</option>;
                })}
              </select>
            </div>
          ) : null}

          <Sep />

          {/* ── Interval presets ── */}
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Interval</span>
            <div className="flex items-center gap-0.5 flex-wrap">
              {allowedIntervalPresets.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => handleSelectInterval(opt.value)}
                  title={opt.hint}
                  className={currentInterval === opt.value ? chipOn : chipOff}
                >
                  {opt.label}
                </button>
              ))}
              <button
                onClick={() => setIsCustomInterval((v) => !v)}
                title="Custom interval"
                className={`${isCustomInterval ? chipOn : chipOff} !px-2.5`}
              >
                ✏ Custom
              </button>
            </div>
          </div>

          {/* ── Custom interval inline input ── */}
          {isCustomInterval && (
            <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border ${
              d ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-300"
            }`}>
              <input
                type="number" min={customIntervalMin} max={1440} value={Math.max(customIntervalVal, customIntervalMin)}
                onChange={(e) => setCustomIntervalVal(Math.max(customIntervalMin, Number(e.target.value) || customIntervalMin))}
                className={`w-10 text-[11px] text-center font-mono bg-transparent border-0 outline-none font-semibold ${
                  d ? "text-slate-100" : "text-slate-800"
                }`}
              />
              <select
                value={customIntervalUnit}
                onChange={(e) => setCustomIntervalUnit(e.target.value)}
                className={`text-[10px] bg-transparent border-0 outline-none font-semibold cursor-pointer ${
                  d ? "text-slate-300" : "text-slate-600"
                }`}
              >
                <option value="min">min</option>
                <option value="hr">hr</option>
              </select>
              <button
                onClick={applyCustomInterval}
                className="text-[10px] px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-bold transition-colors"
              >
                Apply
              </button>
            </div>
          )}

          <Sep />

          {/* ── Direction ── */}
          {movementFilterOptions.length > 0 && (
            <div className="flex flex-col gap-0.5">
              <span className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Direction</span>
              <div className="flex items-center gap-0.5">
                {movementFilterOptions.map((m) => (
                  <button
                    key={m}
                    onClick={() => setMovement(m)}
                    className={`text-[10px] font-semibold px-2.5 py-0.5 rounded border transition-all ${
                      movement === m
                        ? "bg-blue-600 border-blue-500 text-white"
                        : d ? "bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-100"
                             : "bg-white border-slate-200 text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {m === "all" ? "All" : m}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ── Lane ── */}
          {lanes.length > 1 && (
            <div className="flex flex-col gap-0.5">
              <span className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Lane</span>
              <div className="flex items-center gap-0.5">
                {["all", ...lanes.map(String)].map((l) => (
                  <button
                    key={l}
                    onClick={() => setLane(l)}
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded border transition-all ${
                      lane === l
                        ? "bg-blue-600 border-blue-500 text-white"
                        : d ? "bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-100"
                             : "bg-white border-slate-200 text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {l === "all" ? "All" : `L${l}`}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ── Date (volume mode) ── */}
          {kind === "volume" && availableDates.length > 1 && (
            <div className="flex flex-col">
              <label className="text-[9px] font-bold uppercase tracking-widest text-slate-400 mb-0.5">Date</label>
              <select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className={`text-[11px] rounded-md border px-2 py-1 font-medium outline-none w-36 ${
                  d ? "bg-slate-800 border-slate-700 text-slate-100" : "bg-white border-slate-300 text-slate-800"
                }`}
              >
                <option value="all">All Dates</option>
                {availableDates.map((dt) => (
                  <option key={dt} value={dt}>
                    {new Date(dt + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* ── FHWA class (class mode) ── */}
          {kind === "class" && (
            <div className="flex flex-col">
              <label className="text-[9px] font-bold uppercase tracking-widest text-slate-400 mb-0.5">FHWA Class</label>
              <select
                value={classType}
                onChange={(e) => setClassType(e.target.value)}
                className={`text-[11px] rounded-md border px-2 py-1 font-medium outline-none w-40 ${
                  d ? "bg-slate-800 border-slate-700 text-slate-100" : "bg-white border-slate-300 text-slate-800"
                }`}
              >
                <option value="all">All Classes</option>
                {ALL_FHWA_CLASSES.map((ct) => <option key={ct} value={ct}>{ct}</option>)}
              </select>
            </div>
          )}
        </div>

        {/* ── Right controls ── */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Kind badge */}
          <span className={`text-[9px] px-2 py-1 rounded border font-bold uppercase tracking-widest ${
            kind === "class"
              ? d ? "bg-violet-900/30 border-violet-700/50 text-violet-300"
                  : "bg-violet-50 border-violet-200 text-violet-700"
              : d ? "bg-sky-900/30 border-sky-700/50 text-sky-300"
                  : "bg-sky-50 border-sky-200 text-sky-700"
          }`}>
            {kind}
          </span>

          {/* Active filter count badge */}
          {activeFilterCount > 0 && (
            <span className="text-[9px] min-w-[18px] h-[18px] flex items-center justify-center px-1.5 rounded-full bg-blue-600 text-white font-bold">
              {activeFilterCount}
            </span>
          )}

          {/* Filters */}
          <button
            onClick={() => setAdvPanel(advPanel === "filters" ? null : "filters")}
            className={`text-[11px] px-3 py-1.5 rounded-lg border font-semibold transition-all flex items-center gap-1.5 ${
              advPanel === "filters"
                ? "bg-blue-600 border-blue-500 text-white"
                : d ? "bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700"
                    : "bg-white border-slate-300 text-slate-600 hover:bg-slate-50"
            }`}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
            </svg>
            <span>Filters</span>
          </button>

          {/* Export */}
          <button
            onClick={() => setAdvPanel(advPanel === "export" ? null : "export")}
            className={`text-[11px] px-3 py-1.5 rounded-lg border font-semibold transition-all flex items-center gap-1.5 ${
              advPanel === "export"
                ? "bg-emerald-600 border-emerald-500 text-white"
                : d ? "bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700"
                    : "bg-white border-slate-300 text-slate-600 hover:bg-slate-50"
            }`}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            <span>Export</span>
          </button>
        </div>
      </div>

      {/* ════════════════════════════════════════════════════════════════
          ADVANCED PANEL
      ════════════════════════════════════════════════════════════════ */}
      {advPanel && (
        <div className={`${card} border shadow-lg overflow-hidden ${
          d ? "border-slate-700/80 bg-slate-900/95" : "border-slate-200 bg-white"
        }`}>

          {/* Panel header */}
          <div className={`flex items-center border-b px-5 py-3 ${
            d ? "border-slate-800 bg-slate-900/80" : "border-slate-200 bg-slate-50"
          }`}>
            <span className={`text-[11px] font-bold uppercase tracking-wider ${
              advPanel === "export"
                ? d ? "text-emerald-400" : "text-emerald-600"
                : d ? "text-blue-400" : "text-blue-600"
            }`}>
              {advPanel === "export" ? "Export & Output" : "Analysis Filters"}
            </span>
            <div className="flex-1" />
            <div className="flex items-center gap-3">
              <span className={`text-[10px] font-mono ${d ? "text-slate-500" : "text-slate-400"}`}>
                {rows.length.toLocaleString()} rows · {(stats.total ?? 0).toLocaleString()} vehicles
              </span>
              {advPanel === "filters" && (
                <button
                  onClick={onResetFilters}
                  className={`text-[10px] px-2.5 py-1 rounded border font-semibold transition-colors ${
                    d ? "border-slate-700 text-slate-400 hover:text-red-400 hover:border-red-800/60"
                      : "border-slate-300 text-slate-500 hover:text-red-600 hover:border-red-300"
                  }`}
                >
                  ↺ Reset All
                </button>
              )}
            </div>
          </div>

          {/* ── FILTERS PANEL ──────────────────────────────────────────── */}
          {advPanel === "filters" && (
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 auto-rows-fr items-stretch">

              {/* Hour Range */}
              <FilterPanel d={d} title="Hour Range" badge={`${fmtHour(hourRange.start)} – ${fmtHour(hourRange.end)}`}>
                <div className="flex flex-col gap-1.5">
                  {PEAK_PRESETS.map((p) => {
                    const active = !showCustomHourRange && hourRange.start === p.start && hourRange.end === p.end;
                    return (
                      <button
                        key={p.value}
                        onClick={() => applyPeak(p)}
                        title={p.hint}
                        className={`text-[10px] px-3 py-2 rounded-lg border font-semibold text-left transition-all ${
                          active
                            ? "bg-blue-600 border-blue-500 text-white"
                            : d ? "border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-500"
                                : "border-slate-300 text-slate-500 hover:text-slate-700 hover:border-slate-400"
                        }`}
                      >
                        <span className="block font-bold">{p.label}</span>
                        <span className={`block text-[9px] mt-0.5 font-normal ${active ? "text-blue-100" : d ? "text-slate-500" : "text-slate-400"}`}>
                          {p.hint}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setShowCustomHourRange((v) => !v)}
                    className={`text-[10px] px-3 py-2 rounded-lg border font-semibold text-left transition-all ${
                      showCustomHourRange || !isPresetHourRange
                        ? "bg-blue-600 border-blue-500 text-white"
                        : d ? "border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-500"
                            : "border-slate-300 text-slate-500 hover:text-slate-700 hover:border-slate-400"
                    }`}
                  >
                    <span className="block font-bold">Custom Range</span>
                    <span className={`block text-[9px] mt-0.5 font-normal ${showCustomHourRange || !isPresetHourRange ? "text-blue-100" : d ? "text-slate-500" : "text-slate-400"}`}>
                      Choose your own start and end hour
                    </span>
                  </button>
                </div>
                {(showCustomHourRange || !isPresetHourRange) && (
                  <div className={`mt-3 pt-3 border-t space-y-2 ${d ? "border-slate-700" : "border-slate-200"}`}>
                    {[{ label: "From", key: "start" }, { label: "To", key: "end" }].map(({ label, key }) => (
                      <div key={key} className="flex items-center gap-2">
                        <span className={`text-[9px] w-8 text-right font-semibold shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>
                          {label}
                        </span>
                        <input
                          type="range" min={0} max={23} value={hourRange[key]}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            if (key === "start" && v <= hourRange.end) setHourRange({ ...hourRange, start: v });
                            if (key === "end" && v >= hourRange.start) setHourRange({ ...hourRange, end: v });
                          }}
                          className="flex-1 h-1 rounded appearance-none cursor-pointer accent-blue-500"
                        />
                        <span className={`text-[9px] w-10 font-mono font-semibold shrink-0 ${d ? "text-slate-300" : "text-slate-600"}`}>
                          {fmtHour(hourRange[key])}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </FilterPanel>

              {/* Day of Week */}
              <FilterPanel d={d} title="Day of Week" badge={`${selectedDays.length}/7`}>
                {/* Quick selects */}
                <div className="flex gap-1.5 mb-2.5">
                  {[
                    { label: "Weekdays", days: [1, 2, 3, 4, 5] },
                    { label: "Weekend",  days: [0, 6] },
                    { label: "All",      days: [0, 1, 2, 3, 4, 5, 6] },
                  ].map(({ label, days }) => {
                    const active = JSON.stringify([...days].sort()) === JSON.stringify([...selectedDays].sort());
                    return (
                      <button
                        key={label}
                        onClick={() => setSelectedDays?.(days)}
                        className={`text-[9px] flex-1 px-1.5 py-1 rounded-md border font-bold transition-all ${
                          active
                            ? "bg-blue-600 border-blue-500 text-white"
                            : d ? "border-slate-700 text-slate-400 hover:text-slate-200"
                                : "border-slate-300 text-slate-500 hover:text-slate-700"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {/* Day chips */}
                <div className="flex gap-0.5">
                  {DAYS_OF_WEEK.map((day) => {
                    const active = selectedDays.includes(day.value);
                    return (
                      <button
                        key={day.value}
                        onClick={() => toggleDay(day.value)}
                        title={day.full}
                        className={`flex-1 h-8 rounded-lg border text-[9px] font-bold transition-all ${
                          active
                            ? "bg-blue-600 border-blue-500 text-white"
                            : d ? "bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200"
                                : "bg-white border-slate-200 text-slate-500 hover:bg-slate-100"
                        }`}
                      >
                        {day.label}
                      </button>
                    );
                  })}
                </div>
              </FilterPanel>

              {/* Date Range */}
              <FilterPanel d={d} title="Date Range" badge={dateRangeStart || dateRangeEnd ? "Active" : "All"}>
                <div className="space-y-2">
                  {[
                    { label: "From", value: dateRangeStart, setter: setDateRangeStart },
                    { label: "To",   value: dateRangeEnd,   setter: setDateRangeEnd   },
                  ].map(({ label, value, setter }) => (
                    <div key={label} className="flex items-center gap-2">
                      <span className={`text-[9px] w-6 font-bold ${d ? "text-slate-500" : "text-slate-400"}`}>{label}</span>
                      <input
                        type="date" value={value}
                        onChange={(e) => setter?.(e.target.value)}
                        className={`flex-1 text-[11px] rounded-md border px-2 py-1 font-mono outline-none ${
                          d ? "bg-slate-800 border-slate-700 text-slate-200 focus:border-blue-500"
                            : "bg-white border-slate-300 text-slate-700 focus:border-blue-500"
                        }`}
                      />
                    </div>
                  ))}
                </div>
                {(dateRangeStart || dateRangeEnd) && (
                  <button
                    onClick={() => { setDateRangeStart?.(""); setDateRangeEnd?.(""); }}
                    className={`mt-2 w-full text-[9px] py-1 rounded border font-semibold transition-colors ${
                      d ? "border-slate-700 text-slate-500 hover:text-red-400 hover:border-red-800/60"
                        : "border-slate-200 text-slate-400 hover:text-red-500 hover:border-red-300"
                    }`}
                  >
                    Clear date range
                  </button>
                )}
              </FilterPanel>
            </div>
          )}

          {/* ── EXPORT PANEL ───────────────────────────────────────────── */}
          {advPanel === "export" && (
            <div className={`p-5 grid grid-cols-1 gap-5 ${isCsvOnlyMode ? "md:grid-cols-2" : "md:grid-cols-3"}`}>

              {/* Format picker */}
              {!isCsvOnlyMode && (
                <div className="space-y-2">
                  <span className={`text-[10px] font-bold uppercase tracking-widest block ${d ? "text-slate-400" : "text-slate-500"}`}>
                    Output Format
                  </span>
                  <div className="space-y-1.5">
                    {exportFormats.map((fmt) => (
                      <label
                        key={fmt.value}
                        className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                          exportFormat === fmt.value
                            ? d ? "border-blue-500 bg-blue-600/10" : "border-blue-500 bg-blue-50"
                            : d ? "border-slate-700 hover:border-slate-600 bg-slate-800/20"
                                : "border-slate-200 hover:border-slate-300"
                        }`}
                      >
                        <input
                          type="radio" name="exportFmt" value={fmt.value}
                          checked={exportFormat === fmt.value}
                          onChange={() => setExportFormat(fmt.value)}
                          className="mt-0.5 accent-blue-500 shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <span className={`text-[11px] font-bold ${exportFormat === fmt.value ? "text-blue-400" : d ? "text-slate-200" : "text-slate-700"}`}>
                            {fmt.label}
                          </span>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Column selection */}
              <div className="space-y-2">
                <span className={`text-[10px] font-bold uppercase tracking-widest block ${d ? "text-slate-400" : "text-slate-500"}`}>
                  Column Selection
                </span>
                <div className={`rounded-xl border overflow-hidden ${d ? "border-slate-700" : "border-slate-200"}`}>
                  {EXPORT_COLUMNS.map((col) => (
                    <label
                      key={col.key}
                      className={`flex items-center gap-2.5 px-3 py-2.5 border-b last:border-b-0 transition-all ${
                        d ? "border-slate-700/60 hover:bg-slate-800/50" : "border-slate-100 hover:bg-slate-50"
                      } ${col.required ? "cursor-default" : "cursor-pointer"}`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedCols.includes(col.key)}
                        onChange={() => toggleCol(col.key)}
                        disabled={col.required}
                        className="accent-blue-500 disabled:opacity-40 shrink-0"
                      />
                      <span className={`text-[11px] font-medium flex-1 ${d ? "text-slate-200" : "text-slate-700"}`}>
                        {col.label}
                      </span>
                      {col.required && (
                        <span className={`text-[8px] font-bold px-1 rounded ${d ? "bg-slate-700 text-slate-500" : "bg-slate-100 text-slate-400"}`}>
                          req
                        </span>
                      )}
                      {col.derived && !col.required && (
                        <span className={`text-[8px] font-bold px-1 rounded ${d ? "bg-blue-900/50 text-blue-400" : "bg-blue-50 text-blue-500"}`}>
                          derived
                        </span>
                      )}
                    </label>
                  ))}
                </div>
              </div>

              {/* Options + run */}
              <div className="space-y-3">
                <span className={`text-[10px] font-bold uppercase tracking-widest block ${d ? "text-slate-400" : "text-slate-500"}`}>
                  Export Options
                </span>

                {/* Filename */}
                <div>
                  <label className={`text-[9px] font-semibold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>
                    Custom Filename
                  </label>
                  {isCsvOnlyMode ? (
                    <div className={`mt-1 flex items-center rounded-md border overflow-hidden ${
                      d ? "bg-slate-800 border-slate-700" : "bg-white border-slate-300"
                    }`}>
                      <input
                        type="text"
                        placeholder={defaultFileBaseName || "metrocount-export"}
                        value={customFileName}
                        onChange={(e) => setCustomFileName(e.target.value)}
                        className={`w-full text-[11px] px-2.5 py-1.5 outline-none font-mono border-0 ${
                          d ? "bg-slate-800 text-slate-200 focus:border-blue-500"
                            : "bg-white text-slate-700"
                        }`}
                      />
                      <span className={`text-[10px] px-2.5 py-1.5 font-mono border-l ${d ? "border-slate-700 text-slate-400" : "border-slate-300 text-slate-500"}`}>
                        {exportFileExtension}
                      </span>
                    </div>
                  ) : (
                    <input
                      type="text"
                      placeholder={defaultFileBaseName || "metrocount-export"}
                      value={customFileName}
                      onChange={(e) => setCustomFileName(e.target.value)}
                      className={`mt-1 w-full text-[11px] rounded-md border px-2.5 py-1.5 outline-none font-mono ${
                        d ? "bg-slate-800 border-slate-700 text-slate-200 focus:border-blue-500"
                          : "bg-white border-slate-300 text-slate-700"
                      }`}
                    />
                  )}
                </div>

                {/* Toggle switches */}
                <div className={`rounded-xl border overflow-hidden ${d ? "border-slate-700" : "border-slate-200"}`}>
                  {canExportAllDirections && (
                    <label
                      className={`flex items-center justify-between gap-3 px-3 py-2.5 cursor-pointer border-b ${
                        d ? "border-slate-700/60 hover:bg-slate-800/40" : "border-slate-100 hover:bg-slate-50"
                      }`}
                    >
                      <div>
                        <div className={`text-[11px] font-medium ${d ? "text-slate-200" : "text-slate-700"}`}>
                          Export all bounds/directions
                        </div>
                        <div className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>
                          Exports one worksheet per bound for {activeFileDirection?.baseKey || "this site"} plus a Totals worksheet (.xlsx)
                        </div>
                      </div>
                      <div
                        onClick={(e) => { e.preventDefault(); setExportAllDirections(!exportAllDirections); }}
                        className={`w-9 h-5 rounded-full border-2 relative transition-all shrink-0 cursor-pointer ${
                          exportAllDirections ? "bg-blue-600 border-blue-500"
                            : d ? "bg-slate-700 border-slate-600" : "bg-slate-200 border-slate-300"
                        }`}
                      >
                        <div className={`w-3 h-3 rounded-full bg-white absolute top-0.5 transition-all ${exportAllDirections ? "left-4" : "left-0.5"}`} />
                      </div>
                    </label>
                  )}
                  {[
                    { label: "Append timestamp",         desc: "Adds epoch suffix to filename",          val: appendTimestamp, set: setAppendTimestamp },
                    { label: "Inject audit header",      desc: "Prepend metadata comment block",         val: includeMetadata, set: setIncludeMetadata },
                    { label: "Include summary stats",    desc: "Append totals and averages section",     val: includeStats,    set: setIncludeStats    },
                  ].map((opt, i) => (
                    <label
                      key={i}
                      className={`flex items-center justify-between gap-3 px-3 py-2.5 cursor-pointer border-b last:border-b-0 ${
                        d ? "border-slate-700/60 hover:bg-slate-800/40" : "border-slate-100 hover:bg-slate-50"
                      }`}
                    >
                      <div>
                        <div className={`text-[11px] font-medium ${d ? "text-slate-200" : "text-slate-700"}`}>{opt.label}</div>
                        <div className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>{opt.desc}</div>
                      </div>
                      <div
                        onClick={(e) => { e.preventDefault(); opt.set(!opt.val); }}
                        className={`w-9 h-5 rounded-full border-2 relative transition-all shrink-0 cursor-pointer ${
                          opt.val ? "bg-blue-600 border-blue-500"
                                  : d ? "bg-slate-700 border-slate-600" : "bg-slate-200 border-slate-300"
                        }`}
                      >
                        <div className={`w-3 h-3 rounded-full bg-white absolute top-0.5 transition-all ${opt.val ? "left-4" : "left-0.5"}`} />
                      </div>
                    </label>
                  ))}
                </div>

                {/* Run export block */}
                <div className={`p-3.5 rounded-xl border ${d ? "bg-slate-800/30 border-slate-700" : "bg-slate-50 border-slate-200"}`}>
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <div className={`text-[10px] font-bold ${d ? "text-slate-300" : "text-slate-600"}`}>
                        {useMultiSheetExport
                          ? `XLSX · ${allDirectionalFiles.length} directions + Totals`
                          : (exportFormats.find((f) => f.value === exportFormat)?.label || "CSV")}
                      </div>
                      <div className={`text-[9px] font-mono mt-0.5 ${d ? "text-slate-500" : "text-slate-400"}`}>
                        {useMultiSheetExport
                          ? `${allDirectionalFiles.length + 1} worksheets`
                          : `${rows.length.toLocaleString()} rows · ${selectedCols.length} columns`}
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={handleExport}
                    disabled={exportLoading}
                    className={`w-full py-2 rounded-lg font-bold text-[12px] flex items-center justify-center gap-2 transition-all ${
                      exportLoading
                        ? d ? "bg-slate-700 text-slate-500 cursor-not-allowed"
                            : "bg-slate-200 text-slate-400 cursor-not-allowed"
                        : "bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm"
                    }`}
                  >
                    {exportLoading
                      ? <><span className="animate-spin inline-block">⟳</span> Generating...</>
                      : <><span>⚡</span> Run Export</>
                    }
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── FilterPanel sub-component ────────────────────────────────────────────────

function FilterPanel({ d, title, badge, children }) {
  return (
    <div className={`p-4 rounded-xl border space-y-3 h-full ${
      d ? "bg-slate-800/40 border-slate-700/60" : "bg-slate-50 border-slate-200"
    }`}>
      <div className={`flex items-center justify-between pb-1.5 border-b ${
        d ? "border-slate-700/60" : "border-slate-200"
      }`}>
        <span className={`text-[10px] font-bold uppercase tracking-widest ${d ? "text-slate-400" : "text-slate-500"}`}>
          {title}
        </span>
        {badge && (
          <span className={`text-[9px] font-mono font-semibold ${d ? "text-blue-400" : "text-blue-500"}`}>
            {badge}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}