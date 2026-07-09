import React, { useEffect, useState } from "react";
import { ALL_FHWA_CLASSES } from "./constants.js";
import { fmtHour } from "./utils.js";
import { exportMcData } from "./exportUtils.js";
import { exportMcRawFileBatch, resolveMcTransId } from "./rawFileExport.js";
import { MC_ANALYTICS_EXPORT_FORMATS } from "../../lib/featureFlags.js";
import { fetchUnifiedAnalytics, fetchMcRawFile } from "../../api/ops.js";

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
    width: 18, height: 18, viewBox: "0 0 24 24", fill: "none",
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

function buildRawDownloadName(file, { locationLabel, directionLabel, fileFormat }) {
  const base = String(file?.file_name || file?.fileName || "metrocount").replace(/\.(txt|prn)$/i, "");
  const ext = fileFormat === "prn" ? ".prn" : ".txt";
  const parts = [base];
  if (locationLabel) parts.unshift(String(locationLabel).trim());
  if (directionLabel) parts.push(String(directionLabel).trim());
  return `${parts.filter(Boolean).join("_")}${ext}`.replace(/\.(txt|prn)\.(txt|prn)$/i, ext);
}

function pickLatestFiles(files, keyFn) {
  const latest = new Map();
  for (const file of files) {
    const mapKey = keyFn(file);
    const current = latest.get(mapKey);
    const currentKey = `${current?.created_at || ""}|${current?.trans_id || ""}`;
    const nextKey = `${file?.created_at || ""}|${file?.trans_id || ""}`;
    if (!current || compareVersionKey(nextKey, currentKey) > 0) {
      latest.set(mapKey, file);
    }
  }
  return [...latest.values()];
}

function fileMatchesExportKind(file, selectedKind) {
  if (selectedKind === "all") return true;
  return inferMcFileKind(file) === selectedKind;
}

function reportKindLabel(kindValue) {
  const normalized = String(kindValue || "").toLowerCase();
  if (normalized === "class") return "Class Report";
  if (normalized === "all") return "Class-Volume Report";
  return "Volume Report";
}

function formatUploadCreatedAt(value) {
  if (!value) return "Unknown upload time";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  const date = dt.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const time = dt.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "UTC",
  });
  return `${date} ${time} UTC`;
}

// ─── Sub-components ────────────────────────────────────────────────────────────

function FilterPanel({ d, title, badge, children }) {
  return (
    <div className={`p-2.5 rounded-lg border space-y-2 h-full ${
      d ? "bg-slate-800/40 border-slate-700/60" : "bg-slate-50 border-slate-200"
    }`}>
      <div className={`flex items-center justify-between pb-1.5 border-b ${
        d ? "border-slate-700/60" : "border-slate-200"
      }`}>
        <span className={`text-[10px] font-bold uppercase tracking-widest ${d ? "text-slate-400" : "text-slate-500"}`}>
          {title}
        </span>
        {badge && (
          <span className={`text-[10px] font-mono font-semibold ${d ? "text-blue-400" : "text-blue-500"}`}>
            {badge}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

function ExportLabel({ d, children }) {
  return (
    <span className={`block text-[10px] font-bold uppercase tracking-widest ${
      d ? "text-slate-400" : "text-slate-500"
    }`}>
      {children}
    </span>
  );
}

// ─── Step badge used inside export panel ──────────────────────────────────────
function StepBadge({ n, d }) {
  return (
    <span className={`inline-flex items-center justify-center w-[18px] h-[18px] rounded-full text-[9px] font-black shrink-0 tabular-nums select-none ${
      d ? "bg-blue-500/20 text-blue-400" : "bg-blue-100 text-blue-600"
    }`}>
      {n}
    </span>
  );
}

// ─── Main component ────────────────────────────────────────────────────────────

export default function McFilterBar({
  d,
  theme,
  analyticsRows,
  activeFile,
  activeFileProjectId = "",
  activeFileLocationId = "",
  kind,
  movementFilterOptions,
  lanes,
  hideLaneFilter = false,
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
  const [customIntervalVal,  setCustomIntervalVal]  = useState("10");
  const [customIntervalUnit, setCustomIntervalUnit] = useState("min");
  const [showCustomHourRange, setShowCustomHourRange] = useState(false);
  const selectColorScheme = { colorScheme: d ? "dark" : "light" };

  // ── Feature-flag: resolve allowed formats ───────────────────────────────────
  const exportFormats = MC_ANALYTICS_EXPORT_FORMATS === "csvonly"
    ? EXPORT_FORMATS.filter((fmt) => fmt.value === "csv")
    : EXPORT_FORMATS;
  const isCsvOnlyMode = exportFormats.length === 1 && exportFormats[0].value === "csv";

  // ── Export state ────────────────────────────────────────────────────────────
  const [exportFormat,     setExportFormat]     = useState(exportFormats[0]?.value || "csv");
  const [customFileName,   setCustomFileName]   = useState("");
  const [exportScope,      setExportScope]      = useState("current");
  const [exportKindChoice, setExportKindChoice] = useState("volume");
  const [exportFileLayout, setExportFileLayout] = useState("single");
  const [exportLoading,    setExportLoading]    = useState(false);
  const [rawExportLoading, setRawExportLoading]  = useState(false);
  const [rawExportFormat,  setRawExportFormat]   = useState("txt");

  const resolvedTransId = resolveMcTransId(activeFile);
  const fileOptions = analyticsRows.map((row) => ({
    id: row.id,
    fileName: String(row.fileName || "Unnamed file"),
    createdAt: row.createdAt || row.created_at || null,
    versionTag: String(row.run_trans_id || row.id || "").slice(0, 8),
  }));
  const latestByFileName = new Map();
  for (const option of fileOptions) {
    const current = latestByFileName.get(option.fileName);
    const currentKey = `${current?.createdAt || ""}|${current?.id || ""}`;
    const nextKey = `${option.createdAt || ""}|${option.id || ""}`;
    if (!current || compareVersionKey(nextKey, currentKey) > 0) {
      latestByFileName.set(option.fileName, option);
    }
  }
  const fileNameChoices = [...latestByFileName.values()].sort((a, b) => a.fileName.localeCompare(b.fileName));
  const activeFileName = String(activeFile?.fileName || fileNameChoices[0]?.fileName || "");
  const activeFileVersions = fileOptions
    .filter((option) => option.fileName === activeFileName)
    .sort((a, b) => compareVersionKey(`${b.createdAt || ""}|${b.id || ""}`, `${a.createdAt || ""}|${a.id || ""}`));
  const hasUploadVersions = activeFileVersions.length > 1;
  const defaultRawExt = String(activeFile?.fileName || "").match(/\.(txt|prn)$/i)?.[1]?.toLowerCase();

  const activeFileDirection  = parseDirectionFileMeta(activeFile?.fileName);
  const detectedReportType   = inferMcFileKind(activeFile) || String(kind || "volume").toLowerCase();
  const isCurrentFileScope   = exportScope === "current";
  const resolvedExportKind   = isCurrentFileScope ? detectedReportType : exportKindChoice;

  useEffect(() => {
    if (defaultRawExt === "txt" || defaultRawExt === "prn") {
      setRawExportFormat(defaultRawExt);
    }
  }, [activeFile?.fileName, defaultRawExt]);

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

  const defaultFileBaseName = (() => {
    const projectId = String(activeFileProjectId || "").trim();
    const locationId = String(activeFileLocationId || "").trim();
    const reportLabel = reportKindLabel(resolvedExportKind);

    if (useAllLocationsScope) {
      return [projectId, reportLabel].filter(Boolean).join(" ").trim() || "metrocount-export";
    }
    if (useDirectionScope) {
      const scopeLabel = projectId && locationId
        ? `${projectId}-${locationId}`
        : (projectId || locationId);
      return [scopeLabel, reportLabel].filter(Boolean).join(" ").trim() || "metrocount-export";
    }
    return reportLabel;
  })();

  // ── Active filter count badge ───────────────────────────────────────────────
  const activeFilterCount = [
    movement !== "all",
    !hideLaneFilter && lane !== "all",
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
    const parsed = Number.parseInt(String(customIntervalVal).trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1) return;
    const rawMins = customIntervalUnit === "hr" ? parsed * 60 : parsed;
    const mins    = Math.max(1, rawMins);
    setTimeInterval?.(`custom:${mins}`);
  };

  const handleExport = async () => {
    setExportLoading(true);
    try {
      await new Promise((r) => setTimeout(r, 100));
      const selectedFormat = isCsvOnlyMode ? "csv" : exportFormat;
      const filenameInput  = customFileName.trim();
      const projectId = String(activeFileProjectId || "").trim();
      const locationId = String(activeFileLocationId || "").trim();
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

      const exportBase = filenameInput || defaultFileBaseName || "metrocount-export";
      const baseReport = {
        fileName: exportBase,
        projectId: projectId || "",
        locId: locationId,
        kind: requestedKind === "all" ? String(kind || "volume").toLowerCase() : requestedKind,
        exportKind: requestedKind,
        exportAllDirections: reportExportAllDirections,
        exportAllLocations: reportExportAllLocations,
        dataQuality,
        rootSelector: "#mc-analytics-report",
      };

      const runExport = async (scopeRows, reportOverrides = {}, nameOverride = exportBase) => {
        await exportMcData(scopeRows.length ? scopeRows : rows, {
          format: selectedFormat,
          includeMetadata: false,
          includeStats: false,
          fileName: nameOverride,
          appendTimestamp: false,
          stats,
          report: { ...baseReport, ...reportOverrides, fileName: nameOverride },
        });
      };

      if (exportFileLayout === "per_location" && reportExportAllLocations) {
        const byLocation = new Map();
        for (const row of exportRows) {
          const loc = String(row?.__exportLocation || "").trim() || "Unknown";
          if (!byLocation.has(loc)) byLocation.set(loc, []);
          byLocation.get(loc).push(row);
        }
        const locationKeys = [...byLocation.keys()].sort((a, b) => a.localeCompare(b));
        if (!locationKeys.length) {
          throw new Error("No location data found to export.");
        }
        for (const locKey of locationKeys) {
          const locRows = byLocation.get(locKey) || [];
          const perLocationName = filenameInput
            ? `${filenameInput}_${locKey}`
            : [`${projectId}-${locKey}`, reportKindLabel(requestedKind)].filter(Boolean).join(" ").trim();
          await runExport(locRows, {
            exportAllLocations: false,
            exportAllDirections: true,
            locId: locKey,
          }, perLocationName || `${exportBase}_${locKey}`);
        }
      } else {
        await runExport(exportRows, {
          exportAllDirections: reportExportAllDirections,
          exportAllLocations: reportExportAllLocations,
        });
      }
    } catch (err) {
      const message = err?.response?.data?.detail || err?.message || "Export failed.";
      window.alert(message);
    } finally {
      setExportLoading(false);
    }
  };

  const handleRawExport = async () => {
    setRawExportLoading(true);
    try {
      const projectId = String(activeFileProjectId || "").trim();
      const locationId = String(activeFileLocationId || "").trim();
      const locationKey = normalizeLocationKey(locationId);
      const requestedKind =
        resolvedExportKind === "all" ? "all"
        : resolvedExportKind === "class" ? "class"
        : "volume";

      let targets = [];

      if (exportScope === "current") {
        if (!resolvedTransId) {
          throw new Error("No source file ID available for raw export.");
        }
        targets = [{
          trans_id: resolvedTransId,
          file_name: activeFile?.fileName,
          downloadName: buildRawDownloadName(
            { file_name: activeFile?.fileName },
            { fileFormat: rawExportFormat },
          ),
        }];
      } else if (useDirectionScope) {
        if (!projectId || !locationId) {
          throw new Error("Project ID and Location ID are required to export all directions for this location.");
        }
        const payload = await fetchUnifiedAnalytics({
          project_id: projectId,
          location_id: locationId,
          include_all_locations: false,
          include_all_direction_files: true,
        });
        const sourceFiles = Array.isArray(payload?.metrocount?.files) ? payload.metrocount.files : [];
        const locationFiles = sourceFiles
          .filter((file) => {
            const fileLocs = [
              file?.loc_index,
              parseDirectionFileMeta(file?.file_name || file?.fileName)?.baseKey,
            ];
            return fileLocs.some((candidate) => normalizeLocationKey(candidate) === locationKey);
          })
          .filter((file) => {
            if (requestedKind === "all") return true;
            if (requestedKind === "volume") {
              return inferMcFileKind(file) === "volume" || inferMcFileKind(file) === "class";
            }
            return fileMatchesExportKind(file, requestedKind);
          });
        const latestFiles = pickLatestFiles(locationFiles, (file) => {
          const directionKey = String(fileDirectionToken(file) || `DIR-${file?.trans_id || file?.file_name || ""}`).toUpperCase();
          const kindKey = inferMcFileKind(file);
          return `${kindKey}|${directionKey}`;
        });
        targets = latestFiles.map((file) => {
          const directionLabel = fileDirectionToken(file) || "";
          return {
            ...file,
            downloadName: buildRawDownloadName(file, {
              locationLabel: locationId,
              directionLabel,
              fileFormat: rawExportFormat,
            }),
          };
        });
      } else if (useAllLocationsScope) {
        if (!projectId || !locationId) {
          throw new Error("Project ID and Location ID are required to include all project locations.");
        }
        const payload = await fetchUnifiedAnalytics({
          project_id: projectId,
          location_id: locationId,
          include_all_locations: true,
          include_all_direction_files: true,
        });
        const sourceFiles = Array.isArray(payload?.metrocount?.files) ? payload.metrocount.files : [];
        const matchingFiles = sourceFiles.filter((file) => {
          if (requestedKind === "all") return true;
          if (requestedKind === "volume") {
            return inferMcFileKind(file) === "volume" || inferMcFileKind(file) === "class";
          }
          return fileMatchesExportKind(file, requestedKind);
        });
        const latestFiles = pickLatestFiles(matchingFiles, (file) => {
          const locLabel = String(file?.loc_index || "").trim()
            || parseDirectionFileMeta(file?.file_name || file?.fileName)?.baseKey
            || "Unknown";
          const direction = fileDirectionToken(file) || "DIR";
          const kindKey = inferMcFileKind(file);
          return `${normalizeLocationKey(locLabel)}|${direction}|${kindKey}`;
        });
        targets = latestFiles.map((file) => {
          const locationLabel = String(file?.loc_index || "").trim()
            || parseDirectionFileMeta(file?.file_name || file?.fileName)?.baseKey
            || "Unknown";
          const directionLabel = fileDirectionToken(file) || "";
          return {
            ...file,
            downloadName: buildRawDownloadName(file, {
              locationLabel,
              directionLabel,
              fileFormat: rawExportFormat,
            }),
          };
        });
      }

      const exported = await exportMcRawFileBatch({
        targets,
        fileFormat: rawExportFormat,
        fetchRawFile: fetchMcRawFile,
      });

      if (exported > 1) {
        window.alert(`Downloaded ${exported} raw source file${exported === 1 ? "" : "s"}.`);
      }
    } catch (err) {
      const message = err?.response?.data?.detail || err?.message || "Raw file export failed.";
      window.alert(message);
    } finally {
      setRawExportLoading(false);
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
      hint: "Export only the active file in view",
    },
    {
      id:   "location_directions",
      name: "All directions for this location",
      hint: "Fetches NB, SB, EB, WB files for this location",
    },
    {
      id:   "project_locations",
      name: "All locations for this project",
      hint: "Fetches every location ID within the project",
    },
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
            <div className="flex items-end gap-2.5 min-w-0">
              <div className="flex flex-col min-w-0">
                <label className="text-[9px] font-bold uppercase tracking-widest text-slate-400 mb-0.5">File</label>
                <select
                  value={activeFileName}
                  onChange={(e) => {
                    const selectedName = e.target.value;
                    const firstVersion = fileOptions
                      .filter((option) => option.fileName === selectedName)
                      .sort((a, b) => compareVersionKey(`${b.createdAt || ""}|${b.id || ""}`, `${a.createdAt || ""}|${a.id || ""}`))[0];
                    if (!firstVersion) return;
                    setFileId(firstVersion.id);
                    setMovement("all"); setLane("all"); setClassType("all");
                    setDirection("all"); setDateFilter("all");
                  }}
                  className={`text-[11px] rounded-md border px-2 py-1 font-medium outline-none w-40 ${
                    d ? "bg-slate-800 border-slate-700 text-slate-100 focus:border-blue-500"
                      : "bg-white border-slate-300 text-slate-800 focus:border-blue-500"
                  }`}
                  style={selectColorScheme}
                >
                  {fileNameChoices.map((option) => (
                    <option key={option.fileName} value={option.fileName}>{option.fileName}</option>
                  ))}
                </select>
              </div>
              {hasUploadVersions && (
                <div className="flex flex-col min-w-0">
                  <label className="text-[9px] font-bold uppercase tracking-widest text-slate-400 mb-0.5">Uploaded At</label>
                  <select
                    value={activeFile?.id ?? ""}
                    onChange={(e) => {
                      setFileId(e.target.value);
                      setMovement("all"); setLane("all"); setClassType("all");
                      setDirection("all"); setDateFilter("all");
                    }}
                    className={`text-[11px] rounded-md border px-2 py-1 font-medium outline-none w-52 ${
                      d ? "bg-slate-800 border-slate-700 text-slate-100 focus:border-blue-500"
                        : "bg-white border-slate-300 text-slate-800 focus:border-blue-500"
                    }`}
                    style={selectColorScheme}
                  >
                    {activeFileVersions.map((version) => (
                      <option key={version.id} value={version.id}>
                        {formatUploadCreatedAt(version.createdAt)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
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
                min={1}
                step={1}
                value={customIntervalVal}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next === "" || /^\d+$/.test(next)) {
                    setCustomIntervalVal(next);
                  }
                }}
                className={`w-10 text-[11px] text-center font-mono bg-transparent border-0 outline-none font-semibold ${
                  d ? "text-slate-100" : "text-slate-800"
                }`}
              />
              <select
                value={customIntervalUnit}
                onChange={(e) => setCustomIntervalUnit(e.target.value)}
                className={`text-[10px] rounded-md border px-1.5 py-0.5 outline-none font-semibold cursor-pointer ${
                  d
                    ? "bg-slate-900 border-slate-600 text-slate-200"
                    : "bg-white border-slate-300 text-slate-700"
                }`}
                style={selectColorScheme}
              >
                <option value="min">min</option>
                <option value="hr">hr</option>
              </select>
              <button
                onClick={applyCustomInterval}
                disabled={!/^[1-9]\d*$/.test(String(customIntervalVal))}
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
          {!hideLaneFilter && lanes.length > 1 && (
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
                style={selectColorScheme}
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
                style={selectColorScheme}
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
          <div className={`flex items-center border-b px-4 py-2.5 ${
            d ? "border-slate-800 bg-slate-900/80" : "border-slate-200 bg-slate-50"
          }`}>
            <span className={`text-[10px] font-bold uppercase tracking-wider ${
              advPanel === "export"
                ? d ? "text-emerald-400" : "text-emerald-600"
                : d ? "text-blue-400"   : "text-blue-600"
            }`}>
              {advPanel === "export" ? "Export Configuration" : "Data Filters"}
            </span>
            <div className="flex-1" />
            <div className="flex items-center gap-2">
              <span className={`text-[10px] font-mono ${d ? "text-slate-500" : "text-slate-400"}`}>
                {rows.length.toLocaleString()} rows
              </span>
              {advPanel === "filters" && (
                <button
                  onClick={onResetFilters}
                  className={`text-[9px] px-2 py-0.5 rounded border font-semibold transition-colors ${
                    d ? "border-slate-700 text-slate-400 hover:text-red-400"
                      : "border-slate-300 text-slate-500 hover:text-red-600"
                  }`}
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* ── FILTERS PANEL ──────────────────────────────────────────── */}
          {advPanel === "filters" && (
            <div className="p-3 grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Hour Range */}
              <FilterPanel d={d} title="Hour Range" badge={`${fmtHour(hourRange.start)}–${fmtHour(hourRange.end)}`}>
                <div className="flex flex-wrap gap-1">
                  {PEAK_PRESETS.map((p) => {
                    const active = !showCustomHourRange && hourRange.start === p.start && hourRange.end === p.end;
                    return (
                      <button
                        key={p.value}
                        onClick={() => applyPeak(p)}
                        title={p.hint}
                        className={`text-[10px] px-2.5 py-1 rounded border font-semibold transition-all ${
                          active
                            ? "bg-blue-600 border-blue-500 text-white"
                            : d ? "border-slate-700 text-slate-400 hover:text-slate-200"
                                : "border-slate-300 text-slate-500 hover:text-slate-700"
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setShowCustomHourRange((v) => !v)}
                    className={`text-[10px] px-2.5 py-1 rounded border font-semibold transition-all ${
                      showCustomHourRange || !isPresetHourRange
                        ? "bg-blue-600 border-blue-500 text-white"
                        : d ? "border-slate-700 text-slate-400 hover:text-slate-200"
                            : "border-slate-300 text-slate-500 hover:text-slate-700"
                    }`}
                  >
                    Custom
                  </button>
                </div>
                {(showCustomHourRange || !isPresetHourRange) && (
                  <div className={`mt-2 pt-2 border-t space-y-1.5 ${d ? "border-slate-700/60" : "border-slate-200"}`}>
                    {[{ label: "From", key: "start" }, { label: "To", key: "end" }].map(({ label, key }) => (
                      <div key={key} className="flex items-center gap-2">
                        <span className={`text-[10px] w-8 font-semibold shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>
                          {label}
                        </span>
                        <input
                          type="range" min={0} max={23} value={hourRange[key]}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            if (key === "start" && v <= hourRange.end) setHourRange({ ...hourRange, start: v });
                            if (key === "end"   && v >= hourRange.start) setHourRange({ ...hourRange, end: v });
                          }}
                          className="flex-1 h-1.5 rounded-full appearance-none cursor-pointer accent-blue-500 bg-slate-200 dark:bg-slate-700"
                        />
                        <span className={`text-[10px] w-10 font-mono font-semibold shrink-0 text-right ${d ? "text-slate-300" : "text-slate-600"}`}>
                          {fmtHour(hourRange[key])}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </FilterPanel>

              <FilterPanel d={d} title="Day of Week" badge={`${selectedDays.length}/7`}>
                <div className="flex gap-1.5 mb-2">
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
                        className={`text-[10px] flex-1 py-1 rounded-md border font-bold transition-all ${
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
                <div className="flex gap-1">
                  {DAYS_OF_WEEK.map((day) => {
                    const active = selectedDays.includes(day.value);
                    return (
                      <button
                        key={day.value}
                        onClick={() => toggleDay(day.value)}
                        title={day.full}
                        className={`flex-1 h-8 rounded border text-[10px] font-bold transition-all ${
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
                      <span className={`text-[10px] w-8 font-bold ${d ? "text-slate-500" : "text-slate-400"}`}>{label}</span>
                      <input
                        type="date"
                        value={value}
                        onChange={(e) => setter?.(e.target.value)}
                        className={`flex-1 text-[11px] rounded flex h-7 border px-2 font-mono outline-none transition-colors ${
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
                    className={`mt-2 w-full text-[10px] py-1 rounded border font-semibold transition-colors ${
                      d ? "border-slate-700 text-slate-400 hover:bg-red-500/10 hover:text-red-400 hover:border-red-500/30"
                        : "border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-600 hover:border-red-200"
                    }`}
                  >
                    Clear Dates
                  </button>
                )}
              </FilterPanel>
            </div>
          )}

          {/* ── EXPORT PANEL (REDESIGNED) ───────────────────────────────── */}
          {advPanel === "export" && (
            <div className={`p-5 ${d ? "bg-slate-900/40" : "bg-slate-50/60"}`}>
              <div className="grid grid-cols-1 md:grid-cols-[1fr_1.5fr] gap-8">

                {/* ═══ LEFT: Scope + Data Type ═══════════════════════════ */}
                <div className="flex flex-col gap-6">

                  {/* ① Data Scope */}
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <StepBadge n="1" d={d} />
                      <ExportLabel d={d}>Data Scope</ExportLabel>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {SCOPE_OPTIONS.map((opt) => {
                        const active = exportScope === opt.id;
                        return (
                          <button
                            key={opt.id}
                            onClick={() => setExportScope(opt.id)}
                            className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border text-left transition-all ${
                              active
                                ? d
                                  ? "border-blue-500/60 bg-blue-500/10 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.25)]"
                                  : "border-blue-400 bg-blue-50 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.2)]"
                                : d
                                  ? "border-slate-700/70 bg-slate-800/30 hover:bg-slate-800/60 hover:border-slate-600"
                                  : "border-slate-200 bg-white hover:bg-slate-50/80 hover:border-slate-300"
                            }`}
                          >
                            {/* Radio dot */}
                            <div className={`w-3.5 h-3.5 rounded-full border-[1.5px] flex items-center justify-center shrink-0 transition-colors ${
                              active ? "border-blue-500" : d ? "border-slate-600" : "border-slate-300"
                            }`}>
                              {active && <div className="w-1.5 h-1.5 rounded-full bg-blue-500" />}
                            </div>
                            <div className="flex flex-col min-w-0">
                              <span className={`text-[11px] font-semibold leading-tight ${
                                active
                                  ? d ? "text-blue-300" : "text-blue-700"
                                  : d ? "text-slate-200" : "text-slate-700"
                              }`}>
                                {opt.name}
                              </span>
                              <span className={`text-[10px] mt-0.5 leading-tight ${
                                active
                                  ? d ? "text-blue-400/70" : "text-blue-600/60"
                                  : d ? "text-slate-500" : "text-slate-400"
                              }`}>
                                {opt.hint}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* ② Data Type */}
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <StepBadge n="2" d={d} />
                      <ExportLabel d={d}>Report Type</ExportLabel>
                      {isCurrentFileScope && (
                        <span className={`ml-auto text-[9px] font-semibold px-1.5 py-0.5 rounded-md ${
                          d ? "bg-slate-700/80 text-slate-400" : "bg-slate-100 text-slate-500"
                        }`}>
                          auto-detected
                        </span>
                      )}
                    </div>
                    <div className={`grid grid-cols-3 p-0.5 rounded-xl border ${
                      d ? "bg-slate-800/80 border-slate-700/80" : "bg-slate-100 border-slate-200"
                    }`}>
                      {[
                        { value: "volume", label: "Volume" },
                        { value: "class",  label: "Class"  },
                        { value: "all",    label: "Both"   },
                      ].map((opt) => {
                        const effective = isCurrentFileScope ? detectedReportType : exportKindChoice;
                        const active    = effective === opt.value;
                        return (
                          <button
                            key={opt.value}
                            onClick={() => !isCurrentFileScope && setExportKindChoice(opt.value)}
                            disabled={isCurrentFileScope}
                            className={`py-2 rounded-[10px] text-[11px] font-bold transition-all ${
                              active
                                ? d ? "bg-slate-700 text-white shadow-sm" : "bg-white text-slate-800 shadow-sm"
                                : d ? "text-slate-500 hover:text-slate-300" : "text-slate-400 hover:text-slate-600"
                            } ${isCurrentFileScope ? "cursor-default pointer-events-none" : "cursor-pointer"}`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    {isCurrentFileScope && (
                      <p className={`mt-1.5 text-[9px] leading-snug ${d ? "text-slate-500" : "text-slate-400"}`}>
                        Inferred from active file. Switch scope to override.
                      </p>
                    )}
                  </div>

                </div>

                {/* ═══ RIGHT: Format + Filename + Actions ════════════════ */}
                <div className="flex flex-col gap-5">

                  {/* ③ Output Format */}
                  {!isCsvOnlyMode && (
                    <div>
                      <div className="flex items-center gap-2 mb-3">
                        <StepBadge n="3" d={d} />
                        <ExportLabel d={d}>Output Format</ExportLabel>
                      </div>
                      <div className="grid grid-cols-5 gap-1.5">
                        {exportFormats.map((fmt) => {
                          const active = exportFormat === fmt.value;
                          return (
                            <button
                              key={fmt.value}
                              onClick={() => setExportFormat(fmt.value)}
                              title={FORMAT_META[fmt.value]?.desc}
                              className={`flex flex-col items-center justify-center gap-1.5 py-3 rounded-xl border transition-all ${
                                active
                                  ? d
                                    ? "border-blue-500/60 bg-blue-500/10 text-blue-400 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.25)]"
                                    : "border-blue-400 bg-blue-50 text-blue-600 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.2)]"
                                  : d
                                    ? "border-slate-700/70 bg-slate-800/30 text-slate-400 hover:bg-slate-800 hover:border-slate-600 hover:text-slate-200"
                                    : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:border-slate-300 hover:text-slate-700"
                              }`}
                            >
                              <ExportFormatIcon format={fmt.value} active={active} d={d} />
                              <span className="text-[9px] font-bold uppercase tracking-wider">{fmt.label}</span>
                              {/* Active indicator dot */}
                              <div className={`w-1 h-1 rounded-full transition-opacity ${
                                active
                                  ? d ? "bg-blue-400 opacity-100" : "bg-blue-500 opacity-100"
                                  : "opacity-0"
                              }`} />
                            </button>
                          );
                        })}
                      </div>
                      {/* Inline format description */}
                      {FORMAT_META[exportFormat]?.desc && (
                        <p className={`mt-2 text-[9px] leading-snug ${d ? "text-slate-500" : "text-slate-400"}`}>
                          {FORMAT_META[exportFormat].desc}
                        </p>
                      )}
                    </div>
                  )}

                  {/* ④ Filename */}
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <StepBadge n={isCsvOnlyMode ? "3" : "4"} d={d} />
                      <ExportLabel d={d}>Filename</ExportLabel>
                    </div>
                    <div className={`flex items-center rounded-xl border overflow-hidden transition-colors focus-within:ring-2 focus-within:ring-blue-500/40 focus-within:border-blue-500 ${
                      d ? "bg-slate-800 border-slate-700" : "bg-white border-slate-300"
                    }`}>
                      <input
                        type="text"
                        placeholder={defaultFileBaseName || "metrocount-export"}
                        value={customFileName}
                        onChange={(e) => setCustomFileName(e.target.value)}
                        className={`flex-1 text-[11px] px-3 py-2.5 outline-none font-mono font-medium bg-transparent ${
                          d ? "text-slate-200 placeholder:text-slate-600" : "text-slate-700 placeholder:text-slate-400"
                        }`}
                      />
                      <span className={`text-[11px] px-3 py-2.5 font-mono font-bold border-l shrink-0 select-none ${
                        d ? "border-slate-700 bg-slate-800/80 text-slate-400" : "border-slate-200 bg-slate-50 text-slate-500"
                      }`}>
                        {exportFileExtension}
                      </span>
                    </div>
                  </div>

                  {/* Workbook Layout — conditional on all-locations scope */}
                  {useAllLocationsScope && (
                    <div>
                      <ExportLabel d={d}>Workbook Layout</ExportLabel>
                      <div className={`grid grid-cols-2 p-0.5 mt-2.5 rounded-xl border ${
                        d ? "bg-slate-800/80 border-slate-700/80" : "bg-slate-100 border-slate-200"
                      }`}>
                        {[
                          { id: "single",       name: "One master file"   },
                          { id: "per_location", name: "File per location" },
                        ].map((opt) => {
                          const active = exportFileLayout === opt.id;
                          return (
                            <button
                              key={opt.id}
                              onClick={() => setExportFileLayout(opt.id)}
                              className={`py-2 rounded-[10px] text-[11px] font-bold transition-all ${
                                active
                                  ? d ? "bg-slate-700 text-white shadow-sm" : "bg-white text-slate-800 shadow-sm"
                                  : d ? "text-slate-500 hover:text-slate-300" : "text-slate-400 hover:text-slate-700"
                              }`}
                            >
                              {opt.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* ─── Primary Action ──────────────────────────────────── */}
                  <div className="mt-auto">
                    <button
                      onClick={handleExport}
                      disabled={exportLoading || rawExportLoading}
                      className={`w-full py-3 rounded-xl font-bold text-[12px] flex items-center justify-center gap-2 transition-all ${
                        exportLoading
                          ? d
                            ? "bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700/80"
                            : "bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200"
                          : "bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white shadow-sm shadow-emerald-700/20 hover:shadow-md hover:shadow-emerald-600/25"
                      }`}
                    >
                      {exportLoading ? (
                        <>
                          <span className="w-4 h-4 rounded-full border-[2.5px] border-current border-t-transparent animate-spin" />
                          Generating export…
                        </>
                      ) : (
                        <>
                          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                            <polyline points="7 10 12 15 17 10"/>
                            <line x1="12" y1="15" x2="12" y2="3"/>
                          </svg>
                          Export Data
                        </>
                      )}
                    </button>

                    {/* ─── Secondary: Raw Source ─────────────────────────── */}
                    <div className={`mt-4 pt-4 border-t ${d ? "border-slate-800" : "border-slate-200"}`}>
                      <div className="flex items-center justify-between mb-2.5">
                        <span className={`text-[10px] font-bold uppercase tracking-widest ${
                          d ? "text-slate-500" : "text-slate-400"
                        }`}>
                          Raw Source File
                        </span>
                        {/* .txt / .prn toggle */}
                        <div className={`flex p-0.5 rounded-lg border ${
                          d ? "bg-slate-800 border-slate-700/80" : "bg-slate-100 border-slate-200"
                        }`}>
                          {[
                            { id: "txt", label: ".txt" },
                            { id: "prn", label: ".prn" },
                          ].map((opt) => {
                            const active = rawExportFormat === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setRawExportFormat(opt.id)}
                                className={`text-[10px] px-2.5 py-0.5 rounded-md font-bold transition-all ${
                                  active
                                    ? d ? "bg-slate-600 text-white shadow-sm" : "bg-white text-slate-800 shadow-sm"
                                    : d ? "text-slate-500 hover:text-slate-300" : "text-slate-400 hover:text-slate-700"
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <button
                        onClick={handleRawExport}
                        disabled={rawExportLoading || exportLoading}
                        title="Download original source from dim_job_trans.payload.raw_text"
                        className={`w-full py-2.5 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-2 transition-all border ${
                          rawExportLoading
                            ? d
                              ? "bg-slate-800 text-slate-500 cursor-not-allowed border-slate-700/80"
                              : "bg-slate-100 text-slate-400 cursor-not-allowed border-slate-200"
                            : d
                              ? "bg-slate-800/50 border-slate-700/80 text-slate-300 hover:bg-slate-700/70 hover:border-slate-600 hover:text-slate-100"
                              : "bg-white border-slate-300 text-slate-600 hover:bg-slate-50 hover:border-slate-400 hover:text-slate-800"
                        }`}
                      >
                        {rawExportLoading ? (
                          <>
                            <span className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                            Fetching…
                          </>
                        ) : (
                          <>
                            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                              <polyline points="14 2 14 8 20 8"/>
                            </svg>
                            Download Original Source ({rawExportFormat.toUpperCase()})
                          </>
                        )}
                      </button>
                    </div>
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