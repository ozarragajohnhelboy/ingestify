import React, { useEffect, useState } from "react";
import { ALL_FHWA_CLASSES } from "./constants.js";
import { fmtHour } from "./utils.js";
import { exportMcData } from "./exportUtils.js";
import { MC_ANALYTICS_EXPORT_FORMATS } from "../../lib/featureFlags.js";
import { fetchUnifiedAnalytics } from "../../api/ops.js";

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
  { label: "M",  value: 1, full: "Monday"    },
  { label: "T",  value: 2, full: "Tuesday"   },
  { label: "W",  value: 3, full: "Wednesday" },
  { label: "Th", value: 4, full: "Thursday"  },
  { label: "F",  value: 5, full: "Friday"    },
  { label: "Sa", value: 6, full: "Saturday"  },
  { label: "Su", value: 0, full: "Sunday"    },
];

const PEAK_PRESETS = [
  { label: "AM Peak",  value: "am",   start: 0,  end: 11, hint: "12:00 AM – 11:00 AM" },
  { label: "PM Peak",  value: "pm",   start: 12, end: 23, hint: "12:00 PM – 11:00 PM" },
  { label: "Midday",   value: "mid",  start: 10, end: 14, hint: "10:00 AM – 2:00 PM"  },
  { label: "Full Day", value: "full", start: 0,  end: 23, hint: "All hours"            },
];

const EXPORT_FORMATS = [
  { value: "csv",  label: "CSV"  },
  { value: "json", label: "JSON" },
  { value: "xlsx", label: "XLSX" },
  { value: "pdf",  label: "PDF"  },
  { value: "docx", label: "DOCX" },
];

// ─── Export format metadata & icons ───────────────────────────────────────────

const FORMAT_META = {
  csv:  { desc: "Tabular text — opens in Excel and compatible with any tool" },
  json: { desc: "Structured JSON — ideal for APIs and data pipelines" },
  xlsx: { desc: "Multi-sheet Excel workbook with peak analysis and daily summaries" },
  pdf:  { desc: "Formatted PDF report with embedded charts, ready to share" },
  docx: { desc: "Editable Word document with tables and analysis sections" },
};

function ExportFormatIcon({ format, active, d }) {
  const col = active ? "#3b82f6" : d ? "#94a3b8" : "#64748b";
  const c = {
    width: 15, height: 15, viewBox: "0 0 24 24", fill: "none",
    stroke: col, strokeWidth: "1.75", strokeLinecap: "round", strokeLinejoin: "round",
  };
  if (format === "csv") return (
    <svg {...c}>
      <rect x="3" y="3" width="18" height="18" rx="2"/>
      <path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>
    </svg>
  );
  if (format === "json") return (
    <svg {...c}>
      <path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1"/>
      <path d="M16 3h1a2 2 0 0 1 2 2v5c0 1.1.9 2 2 2a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2h-1"/>
    </svg>
  );
  if (format === "xlsx") return (
    <svg {...c}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <rect x="7" y="12" width="10" height="6" rx="0.5"/>
      <line x1="11" y1="12" x2="11" y2="18"/>
      <line x1="7"  y1="15" x2="17" y2="15"/>
    </svg>
  );
  if (format === "pdf") return (
    <svg {...c}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <path d="M8 12h3a1.5 1.5 0 0 1 0 3H8v-3z"/>
      <line x1="8" y1="18" x2="14" y2="18"/>
    </svg>
  );
  if (format === "docx") return (
    <svg {...c}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="8" y1="13" x2="16" y2="13"/>
      <line x1="8" y1="17" x2="16" y2="17"/>
      <line x1="8" y1="9"  x2="12" y2="9"/>
    </svg>
  );
  return null;
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function parseDirectionFileMeta(fileName) {
  const stem = String(fileName || "").trim().replace(/\.[^/.]+$/, "");
  if (!stem) return null;
  const parts = stem.split(/[\s_-]+/).filter(Boolean);
  const directionToken = parts.find((p) => /^[NSEW]B\d*$/i.test(p));
  if (!directionToken || !parts[0]) return null;
  return { baseKey: parts[0], direction: directionToken.toUpperCase() };
}

function compareVersionKey(a, b) {
  return String(a || "").localeCompare(String(b || ""));
}

function inferMcFileKind(file) {
  const explicit = String(file?.kind || "").toLowerCase();
  if (explicit === "class" || explicit === "volume") return explicit;
  const rows = Array.isArray(file?.rows) ? file.rows : [];
  const hasClassTypes = rows.some((row) => Array.isArray(row?.types) && row.types.length > 0);
  return hasClassTypes ? "class" : "volume";
}

function normalizeLocationKey(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (!digits) return raw.toLowerCase();
  return String(Number.parseInt(digits, 10));
}

function movementToDirectionToken(movement) {
  const token = String(movement || "").trim().toUpperCase();
  if (!token) return "";
  if (token.startsWith("N")) return "NB";
  if (token.startsWith("S")) return "SB";
  if (token.startsWith("E")) return "EB";
  if (token.startsWith("W")) return "WB";
  return token;
}

function fileDirectionToken(file) {
  const fromName = parseDirectionFileMeta(file?.file_name || file?.fileName)?.direction || "";
  if (fromName) return fromName;
  const rows = Array.isArray(file?.rows) ? file.rows : [];
  const rowTokens = [...new Set(rows.map((row) => movementToDirectionToken(row?.movement)).filter(Boolean))];
  return rowTokens.length === 1 ? rowTokens[0] : "";
}

function fileMatchesExportKind(file, selectedKind) {
  if (selectedKind === "all") return true;
  return inferMcFileKind(file) === selectedKind;
}

// ─── Sub-components ────────────────────────────────────────────────────────────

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

/** Reusable section label inside the export panel */
function ExportLabel({ d, children }) {
  return (
    <span className={`block text-[9px] font-bold uppercase tracking-wider mb-1.5 ${
      d ? "text-slate-500" : "text-slate-400"
    }`}>
      {children}
    </span>
  );
}

// ─── Main component ────────────────────────────────────────────────────────────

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
  dateRangeStart: extDateStart,
  setDateRangeStart: extSetDateStart,
  dateRangeEnd: extDateEnd,
  setDateRangeEnd: extSetDateEnd,
}) {
  const { card } = theme;

  const [intDateStart, setIntDateStart] = useState("");
  const [intDateEnd,   setIntDateEnd]   = useState("");

  const dateRangeStart    = extDateStart    ?? intDateStart;
  const setDateRangeStart = extSetDateStart ?? setIntDateStart;
  const dateRangeEnd      = extDateEnd      ?? intDateEnd;
  const setDateRangeEnd   = extSetDateEnd   ?? setIntDateEnd;

  // ── Local UI state ──────────────────────────────────────────────────────────
  const [isCustomInterval,   setIsCustomInterval]   = useState(false);
  const [customIntervalVal,  setCustomIntervalVal]  = useState(10);
  const [customIntervalUnit, setCustomIntervalUnit] = useState("min");
  const [showCustomHourRange, setShowCustomHourRange] = useState(false);

  // ── Feature-flag: resolve allowed formats ───────────────────────────────────
  const exportFormats = MC_ANALYTICS_EXPORT_FORMATS === "csvonly"
    ? EXPORT_FORMATS.filter((fmt) => fmt.value === "csv")
    : EXPORT_FORMATS;
  const isCsvOnlyMode = exportFormats.length === 1 && exportFormats[0].value === "csv";

  // ── Export state ────────────────────────────────────────────────────────────
  const [exportFormat,     setExportFormat]     = useState(exportFormats[0]?.value || "csv");
  const [includeMetadata,  setIncludeMetadata]  = useState(false);
  const [includeStats,     setIncludeStats]     = useState(true);
  const [appendTimestamp,  setAppendTimestamp]  = useState(false);
  const [customFileName,   setCustomFileName]   = useState("");
  const [exportScope,      setExportScope]      = useState("current");
  const [exportKindChoice, setExportKindChoice] = useState("volume");
  const [exportLoading,    setExportLoading]    = useState(false);

  const activeFileDirection  = parseDirectionFileMeta(activeFile?.fileName);
  const detectedReportType   = inferMcFileKind(activeFile) || String(kind || "volume").toLowerCase();
  const isCurrentFileScope   = exportScope === "current";
  const resolvedExportKind   = isCurrentFileScope ? detectedReportType : exportKindChoice;

  useEffect(() => {
    if (isCurrentFileScope) {
      setExportKindChoice(detectedReportType === "class" ? "class" : "volume");
    }
  }, [isCurrentFileScope, detectedReportType]);
  const useDirectionScope    = exportScope === "location_directions";
  const useAllLocationsScope = exportScope === "project_locations";
  const useMultiSheetExport  = useDirectionScope || useAllLocationsScope;

  const exportFileExtension =
    exportFormat === "pdf"  ? ".pdf"  :
    exportFormat === "docx" ? ".docx" :
    exportFormat === "json" ? ".json" :
    (exportFormat === "xlsx" || exportFormat === "excel" || useMultiSheetExport) ? ".xlsx" : ".csv";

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

  // ── Interval helpers ────────────────────────────────────────────────────────
  const intervalPresetMinutes = {
    raw: 0, "1m": 1, "5m": 5, "15m": 15, "30m": 30,
    "1h": 60, "2h": 120, "4h": 240, "6h": 360, "12h": 720, "24h": 1440,
  };
  const customIntervalMin      = Math.max(1, minIntervalMinutes);
  const allowedIntervalPresets = INTERVAL_PRESETS.filter((opt) => {
    const mins = intervalPresetMinutes[opt.value] ?? 0;
    return mins === 0 || mins >= minIntervalMinutes;
  });
  const currentInterval = isCustomInterval ? "custom" : timeInterval;

  // ── Handlers ───────────────────────────────────────────────────────────────
  const toggleDay = (dayValue) => {
    if (!setSelectedDays) return;
    setSelectedDays(
      selectedDays.includes(dayValue)
        ? selectedDays.filter((v) => v !== dayValue)
        : [...selectedDays, dayValue],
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
    const mins    = Math.max(customIntervalMin, rawMins);
    setTimeInterval?.(`custom:${mins}`);
  };

  const handleExport = async () => {
    setExportLoading(true);
    try {
      await new Promise((r) => setTimeout(r, 100));
      const selectedFormat = isCsvOnlyMode ? "csv" : exportFormat;
      const filenameInput  = customFileName.trim();
      const projectId      = String(activeFile?.projectId || "").trim();
      const locationId     = String(activeFile?.locIndex  || "").trim();
      const locationKey    = normalizeLocationKey(locationId);
      const requestedKind  =
        resolvedExportKind === "all" ? "all"
        : resolvedExportKind === "class" ? "class"
        : "volume";

      let exportRows               = rows;
      let reportExportAllDirections = false;
      let reportExportAllLocations  = false;

      if (useDirectionScope) {
        if (!projectId || !locationId) {
          throw new Error("Project ID and Location ID are required to export all directions for this location.");
        }
        const payload = await fetchUnifiedAnalytics({
          project_id: projectId, location_id: locationId, include_all_locations: false,
          include_all_direction_files: true,
        });
        const sourceFiles    = Array.isArray(payload?.metrocount?.files) ? payload.metrocount.files : [];
        const locationFiles  = sourceFiles
          .filter((file) => {
            const fileLocs = [
              file?.loc_index,
              parseDirectionFileMeta(file?.file_name || file?.fileName)?.baseKey,
            ];
            return fileLocs.some((candidate) => normalizeLocationKey(candidate) === locationKey);
          })
          .filter((file) => {
            // When exporting volume, also accept class files so that volume can be
            // derived from them downstream via deriveVolumeFromClassRows.
            if (requestedKind === "all") return true;
            if (requestedKind === "volume") {
              return inferMcFileKind(file) === "volume" || inferMcFileKind(file) === "class";
            }
            return fileMatchesExportKind(file, requestedKind);
          });
        const byDirectionAndKind = new Map();
        for (const file of locationFiles) {
          const directionKey = String(fileDirectionToken(file) || `DIR-${file?.trans_id || file?.file_name || file?.fileName || ""}`).toUpperCase();
          const kindKey      = inferMcFileKind(file);
          const mapKey       = `${kindKey}|${directionKey}`;
          const current      = byDirectionAndKind.get(mapKey);
          const currentKey   = `${current?.created_at || ""}|${current?.trans_id || ""}`;
          const nextKey      = `${file?.created_at || ""}|${file?.trans_id || ""}`;
          if (!current || compareVersionKey(nextKey, currentKey) > 0) {
            byDirectionAndKind.set(mapKey, file);
          }
        }
        exportRows = [...byDirectionAndKind.values()].flatMap((file) => {
          const fileRows      = Array.isArray(file?.rows) ? file.rows : [];
          const fileDirection = fileDirectionToken(file);
          const fileKind      = inferMcFileKind(file);
          return fileRows.map((row) => ({
            ...row,
            __exportDirection: fileDirection || movementToDirectionToken(row?.movement) || activeFileDirection?.direction || "",
            __exportKind: fileKind,
          }));
        });
        reportExportAllDirections = true;
      }

      if (useAllLocationsScope) {
        if (!projectId || !locationId) {
          throw new Error("Project ID and Location ID are required to include all project locations.");
        }
        const payload = await fetchUnifiedAnalytics({
          project_id: projectId, location_id: locationId, include_all_locations: true,
          include_all_direction_files: true,
        });
        const sourceFiles   = Array.isArray(payload?.metrocount?.files) ? payload.metrocount.files : [];
        const matchingFiles = sourceFiles.filter((file) => {
          // When exporting volume, also accept class files so that volume can be
          // derived from them downstream via deriveVolumeFromClassRows.
          if (requestedKind === "all") return true;
          if (requestedKind === "volume") {
            return inferMcFileKind(file) === "volume" || inferMcFileKind(file) === "class";
          }
          return fileMatchesExportKind(file, requestedKind);
        });
        const latestByLocationDirectionAndKind = new Map();
        for (const file of matchingFiles) {
          const locLabel = String(file?.loc_index || "").trim()
            || parseDirectionFileMeta(file?.file_name || file?.fileName)?.baseKey
            || "Unknown";
          const direction = fileDirectionToken(file) || "DIR";
          const kindKey = inferMcFileKind(file);
          const mapKey = `${normalizeLocationKey(locLabel)}|${direction}|${kindKey}`;
          const current = latestByLocationDirectionAndKind.get(mapKey);
          const currentKey = `${current?.created_at || ""}|${current?.trans_id || ""}`;
          const nextKey = `${file?.created_at || ""}|${file?.trans_id || ""}`;
          if (!current || compareVersionKey(nextKey, currentKey) > 0) {
            latestByLocationDirectionAndKind.set(mapKey, file);
          }
        }
        exportRows = [...latestByLocationDirectionAndKind.values()].flatMap((file) => {
          const fileRows      = Array.isArray(file?.rows) ? file.rows : [];
          const locationLabel = String(file?.loc_index || "").trim()
            || parseDirectionFileMeta(file?.file_name || file?.fileName)?.baseKey
            || "Unknown";
          const directionLabel = fileDirectionToken(file);
          const fileKind      = inferMcFileKind(file);
          return fileRows.map((row) => ({
            ...row,
            __exportLocation: locationLabel,
            __exportDirection: directionLabel || movementToDirectionToken(row?.movement) || "",
            __exportKind: fileKind,
          }));
        });
        reportExportAllLocations = true;
      }

      await exportMcData(exportRows.length ? exportRows : rows, {
        format:          selectedFormat,
        includeMetadata,
        includeStats,
        fileName:        filenameInput || defaultFileBaseName || "metrocount-export",
        appendTimestamp,
        stats,
        report: {
          fileName:           filenameInput || defaultFileBaseName || "metrocount-export",
          projectId:          projectId || "",
          locId:              activeFile?.locIndex ?? "",
          kind:               requestedKind === "all" ? String(kind || "volume").toLowerCase() : requestedKind,
          exportKind:         requestedKind,
          exportAllDirections: reportExportAllDirections,
          exportAllLocations:  reportExportAllLocations,
          dataQuality,
          rootSelector:       "#mc-analytics-report",
        },
      });
    } catch (err) {
      const message = err?.response?.data?.detail || err?.message || "Export failed.";
      window.alert(message);
    } finally {
      setExportLoading(false);
    }
  };

  // ── Chip classes ────────────────────────────────────────────────────────────
  const chipOn  = "text-[10px] font-mono font-semibold px-2 py-0.5 rounded border transition-all bg-blue-600 border-blue-500 text-white";
  const chipOff = `text-[10px] font-mono font-semibold px-2 py-0.5 rounded border transition-all ${
    d ? "bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-100 hover:border-slate-500"
      : "bg-white border-slate-300 text-slate-500 hover:text-slate-800 hover:border-slate-400"
  }`;

  // ── Separator ───────────────────────────────────────────────────────────────
  const Sep = () => (
    <div className={`w-px h-7 self-center shrink-0 ${d ? "bg-slate-700" : "bg-slate-200"}`} />
  );

  // ── Export scope options ────────────────────────────────────────────────────
  const SCOPE_OPTIONS = [
    {
      id:   "current",
      name: "Current file only",
      hint: "Default — active file in view",
    },
    {
      id:   "location_directions",
      name: "All directions for this location",
      hint: "Fetches NB / SB / EB / WB files for this location ID",
    },
    {
      id:   "project_locations",
      name: "All locations for this project",
      hint: "Fetches every location ID in the project",
    },
  ];

  // ── Option toggles config ───────────────────────────────────────────────────
  const OPTION_TOGGLES = [
    { label: "Include metadata header",      state: includeMetadata, setter: setIncludeMetadata },
    { label: "Include summary statistics",   state: includeStats,    setter: setIncludeStats    },
    { label: "Append timestamp to filename", state: appendTimestamp,  setter: setAppendTimestamp },
  ];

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
                  const versionTag    = String(f.run_trans_id || f.id || "").slice(0, 8);
                  const label         = sameNameCount > 1 && versionTag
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
                type="number"
                min={customIntervalMin}
                max={1440}
                value={Math.max(customIntervalVal, customIntervalMin)}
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
                    {new Date(dt + "T12:00:00Z").toLocaleDateString("en-US", {
                      month: "short", day: "numeric", year: "numeric",
                    })}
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

          {/* Filters button */}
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

          {/* Export button */}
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
                : d ? "text-blue-400"   : "text-blue-600"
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
                        <span className={`block text-[9px] mt-0.5 font-normal ${
                          active ? "text-blue-100" : d ? "text-slate-500" : "text-slate-400"
                        }`}>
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
                    <span className={`block text-[9px] mt-0.5 font-normal ${
                      showCustomHourRange || !isPresetHourRange
                        ? "text-blue-100"
                        : d ? "text-slate-500" : "text-slate-400"
                    }`}>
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
                            if (key === "end"   && v >= hourRange.start) setHourRange({ ...hourRange, end: v });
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
                <div className="flex gap-1.5 mb-2.5">
                  {[
                    { label: "Weekdays", days: [1, 2, 3, 4, 5]       },
                    { label: "Weekend",  days: [0, 6]                 },
                    { label: "All",      days: [0, 1, 2, 3, 4, 5, 6] },
                  ].map(({ label, days }) => {
                    const active =
                      JSON.stringify([...days].sort()) ===
                      JSON.stringify([...selectedDays].sort());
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
                        type="date"
                        value={value}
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
            <div className="p-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">

                {/* ════════════════════════════════
                    LEFT COL — Format · Filename · Options
                ════════════════════════════════ */}
                <div className="flex flex-col gap-5">

                  {!isCsvOnlyMode && (
                    <div>
                      <ExportLabel d={d}>Format</ExportLabel>
                      <div className="grid grid-cols-5 gap-1.5">
                        {exportFormats.map((fmt) => {
                          const active = exportFormat === fmt.value;
                          return (
                            <button
                              key={fmt.value}
                              onClick={() => setExportFormat(fmt.value)}
                              title={FORMAT_META[fmt.value]?.desc}
                              className={`flex flex-col items-center gap-1.5 py-2.5 px-1 rounded-lg border transition-all ${
                                active
                                  ? d
                                    ? "border-blue-500 bg-blue-600/10"
                                    : "border-blue-400 bg-blue-50"
                                  : d
                                    ? "border-slate-700 hover:border-slate-600 hover:bg-slate-800/60"
                                    : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                              }`}
                            >
                              <ExportFormatIcon format={fmt.value} active={active} d={d} />
                              <span className={`text-[9px] font-bold uppercase tracking-wider ${
                                active
                                  ? "text-blue-500"
                                  : d ? "text-slate-400" : "text-slate-500"
                              }`}>
                                {fmt.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <p className={`mt-2 text-[10px] leading-relaxed px-2.5 py-1.5 rounded-md ${
                        d ? "bg-slate-800/60 text-slate-400 border border-slate-700/60"
                          : "bg-slate-50 text-slate-500 border border-slate-200"
                      }`}>
                        {FORMAT_META[exportFormat]?.desc ?? ""}
                      </p>
                    </div>
                  )}

                  {/* Filename */}
                  <div>
                    <ExportLabel d={d}>Filename</ExportLabel>
                    <div className={`flex items-center rounded-md border overflow-hidden ${
                      d ? "bg-slate-800 border-slate-700" : "bg-white border-slate-300"
                    }`}>
                      <input
                        type="text"
                        placeholder={defaultFileBaseName || "metrocount-export"}
                        value={customFileName}
                        onChange={(e) => setCustomFileName(e.target.value)}
                        className={`w-full text-[11px] px-2.5 py-1.5 outline-none font-mono border-0 bg-transparent ${
                          d ? "text-slate-200 placeholder:text-slate-600"
                            : "text-slate-700 placeholder:text-slate-400"
                        }`}
                      />
                      <span className={`text-[10px] px-2.5 py-1.5 font-mono border-l shrink-0 ${
                        d ? "border-slate-700 text-slate-500 bg-slate-900/50"
                          : "border-slate-200 text-slate-400 bg-slate-50"
                      }`}>
                        {exportFileExtension}
                      </span>
                    </div>
                    <p className={`mt-1 text-[10px] ${d ? "text-slate-600" : "text-slate-400"}`}>
                      Leave blank to use the source filename.
                    </p>
                  </div>

                  {/* Options toggles */}
                  <div>
                    <ExportLabel d={d}>Options</ExportLabel>
                    <div className={`flex flex-col divide-y rounded-lg border overflow-hidden ${
                      d ? "border-slate-700 divide-slate-700/80"
                        : "border-slate-200 divide-slate-100"
                    }`}>
                      {OPTION_TOGGLES.map(({ label, state, setter }) => (
                        <label
                          key={label}
                          className={`flex items-center justify-between gap-3 px-3 py-2 cursor-pointer select-none ${
                            d ? "hover:bg-slate-800/60" : "hover:bg-slate-50"
                          }`}
                        >
                          <span className={`text-[11px] ${d ? "text-slate-300" : "text-slate-600"}`}>
                            {label}
                          </span>
                          {/* Toggle switch */}
                          <div
                            onClick={() => setter(!state)}
                            className={`relative w-7 h-4 rounded-full flex-shrink-0 transition-colors cursor-pointer ${
                              state
                                ? "bg-blue-600"
                                : d ? "bg-slate-700" : "bg-slate-300"
                            }`}
                          >
                            <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white shadow transition-all ${
                              state ? "left-3.5" : "left-0.5"
                            }`} />
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>

                {/* ════════════════════════════════
                    RIGHT COL — Scope · Kind · Run
                ════════════════════════════════ */}
                <div className="flex flex-col gap-5">

                  {/* Export scope */}
                  <div>
                    <ExportLabel d={d}>Export scope</ExportLabel>
                    <div className="flex flex-col gap-1.5">
                      {SCOPE_OPTIONS.map((opt) => {
                        const active = exportScope === opt.id;
                        return (
                          <button
                            key={opt.id}
                            onClick={() => setExportScope(opt.id)}
                            className={`w-full flex items-start gap-2.5 px-3 py-2.5 rounded-lg border text-left transition-all ${
                              active
                                ? d
                                  ? "border-blue-500 bg-blue-600/10"
                                  : "border-blue-400 bg-blue-50"
                                : d
                                  ? "border-slate-700 hover:border-slate-600 hover:bg-slate-800/60"
                                  : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                            }`}
                          >
                            {/* Custom radio indicator */}
                            <span className={`mt-0.5 w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                              active
                                ? "border-blue-500 bg-blue-600"
                                : d ? "border-slate-600" : "border-slate-400"
                            }`}>
                              {active && (
                                <span className="w-1.5 h-1.5 rounded-full bg-white" />
                              )}
                            </span>
                            <span className="flex flex-col gap-0.5">
                              <span className={`text-[11px] font-semibold leading-snug ${
                                active
                                  ? "text-blue-500"
                                  : d ? "text-slate-200" : "text-slate-700"
                              }`}>
                                {opt.name}
                              </span>
                              <span className={`text-[10px] ${d ? "text-slate-500" : "text-slate-400"}`}>
                                {opt.hint}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Report type */}
                  <div>
                    <ExportLabel d={d}>Report type</ExportLabel>
                    <select
                      value={isCurrentFileScope ? detectedReportType : exportKindChoice}
                      onChange={(e) => setExportKindChoice(e.target.value)}
                      disabled={isCurrentFileScope}
                      className={`w-full text-[11px] rounded-md border px-2.5 py-1.5 font-medium outline-none transition-opacity ${
                        d ? "bg-slate-800 border-slate-700 text-slate-100"
                          : "bg-white border-slate-300 text-slate-800"
                      } ${isCurrentFileScope ? "opacity-60 cursor-not-allowed" : ""}`}
                    >
                      <option value="class">Class only</option>
                      <option value="volume">Volume only</option>
                      <option value="all">Both class and volume</option>
                    </select>
                    <p className={`mt-1 text-[10px] ${d ? "text-slate-600" : "text-slate-400"}`}>
                      {isCurrentFileScope
                        ? `Auto-detected from current file (${detectedReportType}).`
                        : "Choose which report type to include."}
                    </p>
                  </div>

                  {/* Run export — pinned to bottom of right col */}
                  <div className="mt-auto pt-1">
                    <button
                      onClick={handleExport}
                      disabled={exportLoading}
                      className={`w-full py-2.5 rounded-lg font-bold text-[12px] flex items-center justify-center gap-2 transition-all ${
                        exportLoading
                          ? d
                            ? "bg-slate-700 text-slate-500 cursor-not-allowed"
                            : "bg-slate-200 text-slate-400 cursor-not-allowed"
                          : "bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white shadow-sm"
                      }`}
                    >
                      {exportLoading ? (
                        <>
                          <span className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                          Generating…
                        </>
                      ) : (
                        <>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                            <polyline points="7 10 12 15 17 10"/>
                            <line x1="12" y1="15" x2="12" y2="3"/>
                          </svg>
                          Run export
                        </>
                      )}
                    </button>
                  </div>

                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}