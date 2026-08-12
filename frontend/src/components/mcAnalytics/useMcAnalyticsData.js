import { useEffect, useMemo, useState } from "react";
import {
  DAYS,
  DAYS_FULL,
  DEFAULT_CHART_TYPES,
  FHWA_NAMES,
} from "./constants.js";
import {
  chartIntervalBucketKey,
  computePeakHourEntries,
  detectSuddenShifts,
  expandTimeSeriesToIntervalGrid,
  fmtHour,
  fmtClock,
  fmtIntervalLabel,
  bucketTimeKey,
  computeMcDailyStatistics,
  computeIntervalCoverageTimeline,
  buildCoverageIssueRows,
  buildMissingIntervalKeys,
  hasDirectionTokenInFileName,
  mcClassDirectionFromRow,
  normalizeMcAnalyticsRows,
  parseMcSourceQualityIssues,
  resolveActiveFileScopeIds,
  stripIntervalTimezone,
} from "./utils.js";

const QUALITY_CATEGORIES = [
  { key: "missing_data", label: "Missing Data" },
  { key: "negative_values", label: "Negative Values" },
  { key: "sudden_rise", label: "Sudden Rise" },
  { key: "sudden_drop", label: "Sudden Drop" },
  { key: "flatlines", label: "Flatlines" },
  { key: "duplicate_timestamps", label: "Duplicate Timestamps" },
];

function computeQualityScore(totalIssues, totalRows) {
  if (totalIssues === 0) return 100;
  if (totalRows <= 0) return 0;
  const rawScore = ((totalRows - totalIssues) / totalRows) * 100;
  // Any detected issue should always lower the score below a perfect 100.
  return Math.max(0, Math.min(99, Math.round(rawScore)));
}

function deriveValidationStatus(report, totalIssues) {
  const errorCount = Number(report?.error_count) || 0;
  const backendStatus = String(report?.status || "pass").toLowerCase();
  if (totalIssues === 0 && backendStatus !== "error" && errorCount === 0) {
    return "PASSED";
  }
  if (backendStatus === "error" || errorCount > 0) {
    return "FAILED";
  }
  return "WARNING";
}

export function extractRowQualityDetails(rawRows, kind = "volume", activeTransId = "") {
  const missingTimestampRows = [];
  const nullValueRows = [];
  const nonNumericalValueRows = [];
  const negativeValueRows = [];
  const duplicateTimestamps = [];
  const seenKeys = new Map();
  const duplicateScopes = new Map();

  for (const row of rawRows) {
    const ts = row.interval_start ? stripIntervalTimezone(row.interval_start) : null;
    const movement = row.movement ?? null;
    const lane = row.lane ?? (kind === "class" ? mcClassDirectionFromRow(row) : null);

    if (!ts) {
      missingTimestampRows.push({
        timestamp: null,
        movement,
        lane,
      });
      continue;
    }

    const versionScope = String(
      activeTransId
      || row?.__sourceTransId
      || row?.source_trans_id
      || row?.run_trans_id
      || "active-trans",
    );
    const rowScope = kind === "class"
      ? `${ts}|${lane ?? ""}|${String(row.types?.[0] ?? "")}`
      : `${ts}|${lane ?? ""}|${movement ?? ""}`;
    const duplicateScope = kind === "class"
      ? `${ts}|${lane ?? ""}`
      : `${ts}|${lane ?? ""}|${movement ?? ""}`;
    const key = `${versionScope}|${rowScope}`;
    if (seenKeys.has(key)) {
      duplicateScopes.set(`${versionScope}|${duplicateScope}`, {
        timestamp: ts,
        movement,
        lane,
      });
    } else {
      seenKeys.set(key, true);
    }

    const value = row.count_value;
    if (value == null) {
      nullValueRows.push({ timestamp: ts, movement, lane });
      continue;
    }
    if (typeof value === "boolean" || !Number.isFinite(Number(value))) {
      nonNumericalValueRows.push({
        timestamp: ts,
        movement,
        lane,
        value: String(value),
      });
      continue;
    }
    if (Number(value) < 0) {
      negativeValueRows.push({
        timestamp: ts,
        movement,
        lane,
        value: Number(value),
      });
    }
  }

  duplicateScopes.forEach((entry) => {
    duplicateTimestamps.push(entry);
  });

  return {
    missingTimestampRows,
    nullValueRows,
    nonNumericalValueRows,
    negativeValueRows,
    duplicateTimestamps,
  };
}

function buildMissingDataRows(rowDetails) {
  const rows = [];
  const seen = new Set();
  const pushRow = (row, badgeLabel) => {
    const key = `${row.timestamp || ""}|${row.movement ?? ""}|${row.lane ?? ""}|${badgeLabel}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({
      timestamp: row.timestamp,
      movement: row.movement,
      lane: row.lane,
      badge: { label: badgeLabel },
    });
  };

  for (const row of rowDetails.nullValueRows) {
    pushRow(row, "Null count");
  }
  for (const row of rowDetails.nonNumericalValueRows) {
    pushRow(row, `"${row.value}"`);
  }
  for (const row of rowDetails.missingTimestampRows) {
    pushRow(row, "Missing data");
  }
  return rows;
}

function mergeMissingIssueRows(primary = [], secondary = []) {
  return mergeQualityDetailRows(
    primary,
    secondary,
    (row) => `${row.timestamp || row.label || ""}|${row.movement ?? ""}|${row.lane ?? ""}|${row.badge?.label || ""}`,
  );
}

function backendMissingDataCount(backendByKey) {
  const dataCount = Number(backendByKey.get("missing_data")?.count) || 0;
  const timestampCount = Number(
    backendByKey.get("missing_timestamp")?.count
    ?? backendByKey.get("missing_timestamps")?.count,
  ) || 0;
  return dataCount + timestampCount;
}

function coverageMissingSlotCount(coverageTimeline) {
  if (!coverageTimeline) return 0;
  return (Number(coverageTimeline.missingData) || 0) + (Number(coverageTimeline.missingTimestamp) || 0);
}

function mergeQualityDetailRows(primary = [], secondary = [], keyFn) {
  const seen = new Set();
  const merged = [];
  for (const row of [...primary, ...secondary]) {
    const key = keyFn(row);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(row);
  }
  return merged;
}

function buildDataQualityFromValidationReport(
  report,
  suddenShiftMetrics,
  rawRows = [],
  kind = "volume",
  activeTransId = "",
  sourceQuality = null,
  coverageTimeline = null,
) {
  const sourceIssues = sourceQuality || {
    duplicateTimestamps: [],
    missingTimestampRows: [],
    missingDataRows: [],
  };
  const rowDetails = extractRowQualityDetails(rawRows, kind, activeTransId);
  const suddenRiseCount = suddenShiftMetrics.rises.length;
  const suddenDropCount = suddenShiftMetrics.drops.length;
  const flatlineCount = suddenShiftMetrics.flatlines?.length || 0;
  const hasDbRows = Array.isArray(rawRows) && rawRows.length > 0;

  const duplicateTimestamps = hasDbRows
    ? rowDetails.duplicateTimestamps
    : mergeQualityDetailRows(
      sourceIssues.duplicateTimestamps,
      [],
      (row) => `${row.label || row.timestamp || ""}|${row.lane ?? ""}|${row.movement ?? ""}`,
    );
  const coverageIssues = coverageTimeline
    ? buildCoverageIssueRows(coverageTimeline, rawRows, kind)
    : { missingDataRows: [] };
  const missingDataRows = hasDbRows
    ? coverageIssues.missingDataRows
    : (coverageIssues.missingDataRows.length > 0
      ? coverageIssues.missingDataRows
      : mergeMissingIssueRows(
        sourceIssues.missingDataRows,
        sourceIssues.missingTimestampRows,
      ));

  const emptyBreakdown = QUALITY_CATEGORIES.map((spec) => ({
    key: spec.key,
    label: spec.label,
    count: spec.key === "sudden_rise"
      ? suddenRiseCount
      : spec.key === "sudden_drop"
        ? suddenDropCount
        : spec.key === "flatlines"
          ? flatlineCount
        : 0,
  }));

  const fallback = {
    missingDataRows: [],
    negativeValueRows: rowDetails.negativeValueRows,
    gapRanges: [],
    duplicateTimestamps,
    suddenRiseCount,
    suddenDropCount,
    flatlineCount,
    suddenRiseRows: suddenShiftMetrics.rises,
    suddenDropRows: suddenShiftMetrics.drops,
    flatlineRows: suddenShiftMetrics.flatlines || [],
    issueBreakdown: emptyBreakdown,
    totalIssues: suddenRiseCount + suddenDropCount + flatlineCount,
    totalRows: rawRows.length,
    qualityScore: computeQualityScore(suddenRiseCount + suddenDropCount + flatlineCount, rawRows.length),
    validationStatus: deriveValidationStatus(report, suddenRiseCount + suddenDropCount + flatlineCount),
  };

  if (!report || typeof report !== "object") {
    fallback.issueBreakdown = emptyBreakdown.map((item) => ({
      ...item,
      count: item.key === "missing_data"
        ? (hasDbRows && coverageTimeline
          ? coverageMissingSlotCount(coverageTimeline)
          : missingDataRows.length)
        : item.key === "negative_values"
          ? rowDetails.negativeValueRows.length
        : item.key === "duplicate_timestamps"
          ? duplicateTimestamps.length
          : item.count,
    }));
    fallback.missingDataRows = missingDataRows;
    fallback.duplicateTimestamps = duplicateTimestamps;
    fallback.totalIssues = fallback.issueBreakdown.reduce((sum, item) => sum + item.count, 0);
    fallback.qualityScore = computeQualityScore(fallback.totalIssues, fallback.totalRows);
    fallback.validationStatus = deriveValidationStatus(report, fallback.totalIssues);
    return fallback;
  }

  const details = report.details && typeof report.details === "object" ? report.details : {};

  const gapRanges = Array.isArray(details.gap_ranges) ? details.gap_ranges : [];
  const reportDuplicateCount = Number(details.duplicate_timestamp_count);
  const duplicateCount = hasDbRows
    ? duplicateTimestamps.length
    : (duplicateTimestamps.length > 0
      ? duplicateTimestamps.length
      : (Number.isFinite(reportDuplicateCount) ? reportDuplicateCount : 0));
  const missingDataCount = hasDbRows && coverageTimeline
    ? coverageMissingSlotCount(coverageTimeline)
    : missingDataRows.length;
  const negativeValueCount = Number(details.negative_count_values) || rowDetails.negativeValueRows.length;

  const countByKey = {
    missing_data: missingDataCount,
    negative_values: negativeValueCount,
    sudden_rise: suddenRiseCount,
    sudden_drop: suddenDropCount,
    flatlines: flatlineCount,
    duplicate_timestamps: duplicateCount,
  };

  const backendBreakdown = Array.isArray(report.issue_breakdown) ? report.issue_breakdown : [];
  const backendByKey = new Map(
    backendBreakdown.map((item) => [String(item?.key || "").trim(), item]),
  );

  const issueBreakdown = QUALITY_CATEGORIES.map((spec) => {
    const backendItem = backendByKey.get(spec.key);
    const count = spec.key === "sudden_rise" || spec.key === "sudden_drop" || spec.key === "flatlines"
      ? countByKey[spec.key]
      : spec.key === "missing_data"
        ? (missingDataCount || backendMissingDataCount(backendByKey))
        : spec.key === "duplicate_timestamps"
          ? duplicateCount
        : Number(backendItem?.count ?? countByKey[spec.key]) || 0;
    return {
      key: spec.key,
      label: String(backendItem?.label || spec.label),
      count,
    };
  });

  const totalIssues = issueBreakdown.reduce((sum, item) => sum + item.count, 0);

  return {
    ...fallback,
    missingDataRows,
    negativeValueRows: rowDetails.negativeValueRows,
    gapRanges,
    duplicateTimestamps,
    issueBreakdown,
    totalIssues,
    qualityScore: computeQualityScore(totalIssues, fallback.totalRows),
    validationStatus: deriveValidationStatus(report, totalIssues),
  };
}

export function resetFilters(setters) {
  const {
    setHourRange,
    setMovement,
    setLane,
    setClassType,
    setDirection,
    setDateFilter,
    setSelectedDays,
    setDateRangeStart,
    setDateRangeEnd,
    setVolumeRange,
    setShowAnomaliesOnly,
    setTimeInterval,
  } = setters;
  setHourRange({ start: 0, end: 23 });
  setMovement("all");
  setLane("all");
  setClassType("all");
  setDirection("all");
  setDateFilter("all");
  setSelectedDays?.([0, 1, 2, 3, 4, 5, 6]);
  setDateRangeStart?.("");
  setDateRangeEnd?.("");
  setVolumeRange?.({ min: "", max: "" });
  setShowAnomaliesOnly?.(false);
  setTimeInterval?.("1h");
}

const INTERVAL_PRESET_MINUTES = {
  "15m": 15,
  "1h": 60,
  "24h": 24 * 60,
};

/** Parse legacy/disallowed preset keys still stored in session state. */
const LEGACY_INTERVAL_PRESET_MINUTES = {
  raw: 0,
  "1m": 1,
  "5m": 5,
  "30m": 30,
  "2h": 120,
  "4h": 240,
  "6h": 360,
  "12h": 720,
  ...INTERVAL_PRESET_MINUTES,
};

function parseIntervalMinutes(value) {
  const raw = String(value || "1h").trim().toLowerCase();
  if (LEGACY_INTERVAL_PRESET_MINUTES[raw] != null) return LEGACY_INTERVAL_PRESET_MINUTES[raw];
  const custom = raw.match(/^custom:(\d+)$/);
  if (custom) return Math.max(1, Number(custom[1]) || 60);
  return 60;
}

function intervalMinutesToPreset(minutes) {
  const preset = Object.entries(INTERVAL_PRESET_MINUTES)
    .find(([, value]) => value === minutes);
  return preset?.[0] ?? `custom:${minutes}`;
}

function detectNativeIntervalMinutes(rawRows) {
  const timestamps = rawRows
    .map((row) => row.interval_start)
    .filter(Boolean)
    .sort();
  if (timestamps.length < 2) {
    const payloadInterval = Number(rawRows[0]?.payload?.source_headers?.interval_minutes);
    if (Number.isFinite(payloadInterval) && payloadInterval > 0) return payloadInterval;
    return 60;
  }
  let minDiff = Infinity;
  for (let i = 1; i < timestamps.length; i += 1) {
    const diff = (+new Date(timestamps[i]) - +new Date(timestamps[i - 1])) / 60_000;
    if (diff > 0) minDiff = Math.min(minDiff, diff);
  }
  return minDiff === Infinity ? 60 : Math.max(1, Math.round(minDiff));
}

function nearestAllowedIntervalMinutes(value, minIntervalMinutes) {
  const min = Math.max(1, minIntervalMinutes || 1);
  const parsed = parseIntervalMinutes(value);
  const raw = String(value || "").trim().toLowerCase();

  if (raw.startsWith("custom:")) {
    return `custom:${Math.max(min, parsed || min)}`;
  }

  const allowedPresets = Object.entries(INTERVAL_PRESET_MINUTES)
    .filter(([, mins]) => mins >= min)
    .sort((a, b) => a[1] - b[1]);

  if (INTERVAL_PRESET_MINUTES[raw] != null && INTERVAL_PRESET_MINUTES[raw] >= min) {
    return raw;
  }

  const exactPreset = allowedPresets.find(([, mins]) => mins === parsed);
  if (exactPreset) return exactPreset[0];

  if (parsed >= min) {
    return `custom:${parsed}`;
  }

  return allowedPresets[0]?.[0] ?? `custom:${min}`;
}

export function useMcAnalyticsData(analyticsRows, options = {}) {
  const chartTypeOptionsEnabled = options?.chartTypeOptionsEnabled !== false;
  const [fileId, setFileId] = useState(() => analyticsRows[0]?.id ?? null);
  const [movement, setMovement] = useState("all");
  const [lane, setLane] = useState("all");
  const [classType, setClassType] = useState("all");
  const [direction, setDirection] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");
  const [chartTab, setChartTab] = useState("overview");
  const [hourRange, setHourRange] = useState({ start: 0, end: 23 });
  const [advPanel, setAdvPanel] = useState(null);
  const [timeInterval, setTimeInterval] = useState("1h");
  const [classHeatInterval, setClassHeatInterval] = useState("1h");
  const [selectedDays, setSelectedDays] = useState([0, 1, 2, 3, 4, 5, 6]);
  const [dateRangeStart, setDateRangeStart] = useState("");
  const [dateRangeEnd, setDateRangeEnd] = useState("");
  const [volumeRange, setVolumeRange] = useState({ min: "", max: "" });
  const [showAnomaliesOnly, setShowAnomaliesOnly] = useState(false);

  const [chartTypes, setChartTypes] = useState({
    ...DEFAULT_CHART_TYPES,
  });
  function setChartType(key, val) {
    if (!chartTypeOptionsEnabled) return;
    setChartTypes((prev) => ({ ...prev, [key]: val }));
  }

  useEffect(() => {
    if (!chartTypeOptionsEnabled) {
      setChartTypes({ ...DEFAULT_CHART_TYPES });
    }
  }, [chartTypeOptionsEnabled]);

  const activeFile = useMemo(
    () => analyticsRows.find((f) => f.id === fileId) ?? analyticsRows[0],
    [analyticsRows, fileId],
  );
  const { projectId: activeFileProjectId, locationId: activeFileLocationId } = useMemo(
    () => resolveActiveFileScopeIds(activeFile),
    [activeFile],
  );
  const activeTransId = String(
    activeFile?.transId
    || activeFile?.source_trans_id
    || activeFile?.run_trans_id
    || "",
  ).trim();
  const kind = (activeFile?.kind ?? "VOLUME").toLowerCase();
  const normalizedRows = useMemo(
    () => normalizeMcAnalyticsRows(activeFile?.rows ?? []),
    [activeFile],
  );
  const rawRows = useMemo(() => {
    if (!activeTransId) return normalizedRows;
    return normalizedRows.filter((row) => {
      const rowTransId = String(row?.__sourceTransId || row?.source_trans_id || row?.run_trans_id || "").trim();
      return !rowTransId || rowTransId === activeTransId;
    });
  }, [activeTransId, normalizedRows]);
  // Data quality / interval coverage must use the same GMT+8→UTC normalization as charts
  // so Explorer matches post-upload analytics (strip-only kept +08:00 wall digits and invented a day).
  const qualityRows = rawRows;
  const fileHasDirectionToken = useMemo(
    () => hasDirectionTokenInFileName(activeFile?.fileName),
    [activeFile?.fileName],
  );
  const movements = useMemo(
    () => [...new Set(rawRows.map((r) => r.movement).filter(Boolean))].sort(),
    [rawRows],
  );
  const movementFilterOptions = (fileHasDirectionToken || movements.length <= 1)
    ? []
    : ["all", ...movements];
  const lanes = useMemo(
    () => [...new Set(rawRows.map((r) => r.lane).filter((v) => v != null))].sort((a, b) => a - b),
    [rawRows],
  );
  const hideLaneFilter = useMemo(() => {
    if (fileHasDirectionToken) return false;
    if (movements.length <= 1) return false;
    if (lanes.length <= 1) return false;

    // If every movement maps to exactly one lane (and no movement has multiple lanes),
    // lane is effectively just a direction proxy and should not be exposed as a filter.
    const lanesByMovement = new Map();
    for (const row of rawRows) {
      const movementKey = String(row?.movement || "").trim();
      const laneValue = row?.lane;
      if (!movementKey || laneValue == null) continue;
      if (!lanesByMovement.has(movementKey)) lanesByMovement.set(movementKey, new Set());
      lanesByMovement.get(movementKey).add(String(laneValue));
    }
    if (!lanesByMovement.size) return false;
    const hasPerMovementLaneSubdivision = [...lanesByMovement.values()].some((laneSet) => laneSet.size > 1);
    if (hasPerMovementLaneSubdivision) return false;
    return lanesByMovement.size >= 2;
  }, [fileHasDirectionToken, movements, lanes, rawRows]);
  const directions = useMemo(
    () => kind === "class"
      ? [...new Set(rawRows.map((r) => mcClassDirectionFromRow(r)).filter((v) => v != null))].sort((a, b) => a - b)
      : [],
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

  const minIntervalMinutes = useMemo(
    () => detectNativeIntervalMinutes(rawRows),
    [rawRows],
  );

  useEffect(() => {
    if (!minIntervalMinutes) return;
    setTimeInterval(intervalMinutesToPreset(minIntervalMinutes));
  }, [fileId, minIntervalMinutes]);

  useEffect(() => {
    const allowed = nearestAllowedIntervalMinutes(timeInterval, minIntervalMinutes);
    if (allowed !== timeInterval) setTimeInterval(allowed);
  }, [timeInterval, minIntervalMinutes]);

  useEffect(() => {
    // Class Type heatmap: only 15m / 1h / Daily, floored to native resolution.
    const floor = Math.max(1, Number(minIntervalMinutes) || 15);
    const allowed = [
      ...(floor <= 15 ? ["15m"] : []),
      ...(floor <= 60 ? ["1h"] : []),
      "1d",
    ];
    const preferred = floor <= 15 ? "15m" : floor <= 60 ? "1h" : "1d";
    setClassHeatInterval((prev) => (allowed.includes(prev) ? prev : preferred));
  }, [fileId, minIntervalMinutes]);

  useEffect(() => {
    if (!hideLaneFilter) return;
    if (lane !== "all") setLane("all");
  }, [hideLaneFilter, lane]);

  const intervalMinutes = useMemo(() => parseIntervalMinutes(timeInterval), [timeInterval]);

  const baseRows = useMemo(
    () =>
      rawRows.filter((r) => {
        if (movement !== "all" && r.movement !== movement) return false;
        if (lane !== "all" && String(r.lane) !== lane) return false;
        if (classType !== "all" && (!r.types || !r.types.includes(classType))) return false;
        if (direction !== "all" && String(mcClassDirectionFromRow(r)) !== direction) return false;
        if (dateFilter !== "all" && r.interval_start?.slice(0, 10) !== dateFilter) return false;
        if (r.interval_start) {
          const hour = new Date(r.interval_start).getUTCHours();
          if (hour < hourRange.start || hour > hourRange.end) return false;
          const day = new Date(r.interval_start).getUTCDay();
          if (!selectedDays.includes(day)) return false;
          const dateKey = r.interval_start.slice(0, 10);
          if (dateRangeStart && dateKey < dateRangeStart) return false;
          if (dateRangeEnd && dateKey > dateRangeEnd) return false;
        }
        const count = r.count_value ?? 0;
        if (volumeRange.min !== "" && volumeRange.min != null && count < Number(volumeRange.min)) return false;
        if (volumeRange.max !== "" && volumeRange.max != null && count > Number(volumeRange.max)) return false;
        return true;
      }),
    [rawRows, movement, lane, classType, direction, dateFilter, hourRange, selectedDays, dateRangeStart, dateRangeEnd, volumeRange],
  );

  const timeSpanBounds = useMemo(() => {
    const timestamps = baseRows
      .map((row) => row.interval_start)
      .filter(Boolean)
      .sort();
    if (!timestamps.length) return null;
    return { start: timestamps[0], end: timestamps[timestamps.length - 1] };
  }, [baseRows]);

  // Full-day views pad to survey-day edges so missing start/end intervals appear on charts.
  const padVolumeGridToSurveyDays = hourRange.start === 0 && hourRange.end === 23;

  const preAnomalyTimeData = useMemo(() => {
    const byTs = new Map();
    for (const r of baseRows) {
      if (!r.interval_start) continue;
      const key = chartIntervalBucketKey(r.interval_start, intervalMinutes);
      byTs.set(key, (byTs.get(key) ?? 0) + (r.count_value ?? 0));
    }
    const sorted = [...byTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (!sorted.length) return [];
    const includeDate = timeSpanBounds
      && timeSpanBounds.start.slice(0, 10) !== timeSpanBounds.end.slice(0, 10);
    const aggregated = sorted.map(([ts, count]) => ({
      ts,
      label: fmtIntervalLabel(ts, { includeDate, intervalMinutes }),
      count,
    }));
    return expandTimeSeriesToIntervalGrid(
      aggregated,
      intervalMinutes,
      timeSpanBounds,
      { includeDate, padToSurveyDays: padVolumeGridToSurveyDays },
    );
  }, [baseRows, intervalMinutes, timeSpanBounds, padVolumeGridToSurveyDays]);

  const suddenShiftMetrics = useMemo(
    () => detectSuddenShifts(preAnomalyTimeData, intervalMinutes),
    [preAnomalyTimeData, intervalMinutes],
  );

  const timeSeriesIncludeDate = useMemo(() => {
    if (preAnomalyTimeData.length < 2) return false;
    const first = preAnomalyTimeData.find((p) => p.ts)?.ts;
    const last = [...preAnomalyTimeData].reverse().find((p) => p.ts)?.ts;
    return !!(first && last && first.slice(0, 10) !== last.slice(0, 10));
  }, [preAnomalyTimeData]);

  const anomalyTimeKeys = useMemo(() => {
    const keys = new Set();
    for (const item of [...suddenShiftMetrics.rises, ...suddenShiftMetrics.drops, ...(suddenShiftMetrics.flatlines || [])]) {
      const point = preAnomalyTimeData[item.index];
      const ms = bucketTimeKey(point?.ts, intervalMinutes);
      if (ms != null) keys.add(ms);
    }
    return keys;
  }, [suddenShiftMetrics, preAnomalyTimeData, intervalMinutes]);

  const anomalyLabels = useMemo(() => {
    const labels = new Set();
    for (const item of [...suddenShiftMetrics.rises, ...suddenShiftMetrics.drops, ...(suddenShiftMetrics.flatlines || [])]) {
      if (item?.label) labels.add(item.label);
      const point = preAnomalyTimeData[item.index];
      if (point?.label) labels.add(point.label);
    }
    return labels;
  }, [suddenShiftMetrics, preAnomalyTimeData]);

  const rows = useMemo(() => {
    if (!showAnomaliesOnly) return baseRows;
    if (anomalyTimeKeys.size === 0 && anomalyLabels.size === 0) return [];
    return baseRows.filter((row) => {
      if (!row.interval_start) return false;
      const ms = bucketTimeKey(row.interval_start, intervalMinutes);
      if (ms != null && anomalyTimeKeys.has(ms)) return true;
      const label = fmtIntervalLabel(
        chartIntervalBucketKey(row.interval_start, intervalMinutes),
        { includeDate: timeSeriesIncludeDate, intervalMinutes },
      );
      return anomalyLabels.has(label);
    });
  }, [baseRows, showAnomaliesOnly, anomalyTimeKeys, anomalyLabels, intervalMinutes, timeSeriesIncludeDate]);

  const stats = useMemo(() => {
    const total = rows.reduce((s, r) => s + (r.count_value ?? 0), 0);
    const perTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const key = chartIntervalBucketKey(r.interval_start, intervalMinutes);
      perTs.set(key, (perTs.get(key) ?? 0) + (r.count_value ?? 0));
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
          : `${fmt(first, { month: "short", day: "numeric" })} - ${fmt(last, { month: "short", day: "numeric", year: "numeric" })}`
        : "—";
    const peakEntries = computePeakHourEntries(rows, minIntervalMinutes, kind);
    const topPeak = peakEntries[0];
    const peakCount = topPeak?.count ?? 0;
    const peakLabel = peakCount > 0 ? topPeak.hour : "—";
    return { total, avg, peakLabel, peakCount, dateRange };
  }, [rows, intervalMinutes, minIntervalMinutes, kind]);

  const timeData = useMemo(() => {
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const key = chartIntervalBucketKey(r.interval_start, intervalMinutes);
      const ex = byTs.get(key) ?? { sum: 0, hasData: false, hasNull: false };
      if (r.count_value == null) { ex.hasNull = true; }
      else { ex.sum += r.count_value; ex.hasData = true; }
      byTs.set(key, ex);
    }
    const sorted = [...byTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (!sorted.length) return [];
    const includeDate = timeSpanBounds
      && timeSpanBounds.start.slice(0, 10) !== timeSpanBounds.end.slice(0, 10);
    const aggregated = sorted.map(([ts, v]) => ({
      ts,
      label: fmtIntervalLabel(ts, { includeDate, intervalMinutes }),
      hourNum: new Date(ts).getUTCHours(),
      count: v.hasData ? v.sum : (v.hasNull ? null : 0),
    }));
    return expandTimeSeriesToIntervalGrid(
      aggregated,
      intervalMinutes,
      timeSpanBounds,
      {
        includeDate,
        padToSurveyDays: padVolumeGridToSurveyDays,
        createEmptyPoint: (bucketed) => ({
          ts: bucketed,
          label: fmtIntervalLabel(bucketed, { includeDate, intervalMinutes }),
          hourNum: new Date(bucketed).getUTCHours(),
          count: null,
        }),
      },
    ).map((point) => ({
      label: point.label,
      hourNum: point.ts ? new Date(point.ts).getUTCHours() : point.hourNum,
      count: point.count,
    }));
  }, [rows, intervalMinutes, timeSpanBounds, padVolumeGridToSurveyDays]);

  const classData = useMemo(() => {
    if (kind !== "class") return [];
    const totals = new Array(13).fill(0);
    for (const r of rows) {
      const n = parseInt((r.types?.[0] ?? "").replace("FHWA", ""), 10);
      if (n >= 1 && n <= 13) totals[n - 1] += r.count_value ?? 0;
    }
    const mapped = totals.map((count, i) => ({ label: `C${i + 1}`, name: FHWA_NAMES[i], count }));
    return showAnomaliesOnly ? mapped.filter((item) => item.count != null && item.count !== 0) : mapped;
  }, [rows, kind, showAnomaliesOnly]);

  const classTotalCount = useMemo(
    () => classData.reduce((sum, item) => sum + (item.count || 0), 0),
    [classData]
  );

  const hourOfDayDistribution = useMemo(() => {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const hour = new Date(r.interval_start).getUTCHours();
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ label: fmtHour(h), hour: fmtHour(h), count }));
  }, [rows]);

  const directionDistribution = useMemo(() => {
    if (kind !== "class") return [];
    const totals = new Map();
    for (const r of rows) {
      const dir = mcClassDirectionFromRow(r);
      if (dir == null) continue;
      totals.set(dir, (totals.get(dir) ?? 0) + (r.count_value ?? 0));
    }
    const palette = { 1: "#d97706", 2: "#7c3aed" };
    return [...totals.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([dir, count]) => ({
        label: `Dir ${dir}`,
        fullLabel: `Direction ${dir}`,
        count,
        fill: palette[dir] || "#64748b",
      }));
  }, [rows, kind]);

  const classTypeHourHeatmap = useMemo(() => {
    if (kind !== "class") return null;

    const minutes =
      classHeatInterval === "15m" ? 15
        : classHeatInterval === "1d" ? 1440
          : 60;

    const CLASS_COUNT = 13;
    const columns = Array.from({ length: CLASS_COUNT }, (_, i) => ({
      key: `FHWA${i + 1}`,
      label: `FHWA${i + 1}`,
      title: `FHWA${i + 1} — ${FHWA_NAMES[i]}`,
      isTotal: false,
    }));
    columns.push({ key: "__total", label: "Total", title: "Total per interval", isTotal: true });

    /** @type {{ key: string, label: string, isTotal?: boolean }[]} */
    let slotMeta = [];

    if (minutes >= 1440) {
      const dateSet = new Set();
      for (const r of rows) {
        if (!r.interval_start) continue;
        dateSet.add(String(r.interval_start).slice(0, 10));
      }
      slotMeta = [...dateSet].sort().map((day) => {
        const [y, m, d] = day.split("-").map(Number);
        const dt = new Date(Date.UTC(y, m - 1, d, 12));
        const label = dt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
        return { key: day, label };
      });
    } else {
      const slotsPerDay = Math.round(1440 / minutes);
      slotMeta = Array.from({ length: slotsPerDay }, (_, slot) => {
        const startMin = slot * minutes;
        const label = minutes >= 60 ? fmtHour(Math.floor(startMin / 60) % 24) : fmtClock(startMin);
        return { key: `slot-${slot}`, label, slot };
      });
    }

    if (!slotMeta.length) return null;

    // cells[slotIdx][classIdx]
    const cells = slotMeta.map(() =>
      Array.from({ length: CLASS_COUNT }, () => ({ sum: 0, hasData: false, hasNull: false })),
    );

    for (const r of rows) {
      const n = parseInt((r.types?.[0] ?? "").replace("FHWA", ""), 10);
      if (!(n >= 1 && n <= 13) || !r.interval_start) continue;
      const classIdx = n - 1;
      let slotIdx = -1;
      if (minutes >= 1440) {
        const day = String(r.interval_start).slice(0, 10);
        slotIdx = slotMeta.findIndex((s) => s.key === day);
      } else {
        const dt = new Date(r.interval_start);
        const minuteOfDay = dt.getUTCHours() * 60 + dt.getUTCMinutes();
        slotIdx = Math.floor(minuteOfDay / minutes);
      }
      if (slotIdx < 0 || slotIdx >= cells.length) continue;
      if (r.count_value == null) {
        cells[slotIdx][classIdx].hasNull = true;
      } else {
        cells[slotIdx][classIdx].sum += Number(r.count_value) || 0;
        cells[slotIdx][classIdx].hasData = true;
      }
    }

    const valueOf = (cell) => {
      if (cell.hasData) return cell.sum;
      if (cell.hasNull) return null;
      return 0; // always show zero for empty FHWA slots (completeness)
    };

    // Body grid: rows = slots, cols = FHWA + row total
    const bodyGrid = cells.map((classCells) => {
      const vals = classCells.map(valueOf);
      let rowTotal = 0;
      let rowHasData = false;
      let rowHasNull = false;
      for (let i = 0; i < CLASS_COUNT; i += 1) {
        const v = vals[i];
        if (v == null) rowHasNull = true;
        else {
          rowTotal += v;
          if (classCells[i].hasData) rowHasData = true;
        }
      }
      const totalCell = rowHasData ? rowTotal : (rowHasNull ? null : 0);
      return [...vals, totalCell];
    });

    // Column totals (per class) + grand total
    const classTotals = Array.from({ length: CLASS_COUNT }, (_, classIdx) => {
      let sum = 0;
      let hasData = false;
      let hasNull = false;
      for (let s = 0; s < cells.length; s += 1) {
        const cell = cells[s][classIdx];
        if (cell.hasData) {
          sum += cell.sum;
          hasData = true;
        } else if (cell.hasNull) {
          hasNull = true;
        }
      }
      return hasData ? sum : (hasNull ? null : 0);
    });
    const grandTotal = classTotals.reduce((acc, v) => acc + (Number(v) || 0), 0);
    const totalRow = [...classTotals, grandTotal];

    const grid = [...bodyGrid, totalRow];
    const rowsOut = [
      ...slotMeta.map((s) => ({ key: s.key, label: s.label, isTotal: false })),
      { key: "__total", label: "Total", isTotal: true },
    ];

    // Color scale from body cells only (exclude totals so they don't dominate).
    const bodyNumeric = bodyGrid
      .flatMap((row) => row.slice(0, CLASS_COUNT))
      .filter((v) => v != null && Number.isFinite(v));
    const max = Math.max(...bodyNumeric.map((v) => (v > 0 ? v : 0)), 1);
    const min = Math.min(...bodyNumeric.map((v) => (v < 0 ? v : 0)), 0);
    const activeClasses = Array.from({ length: CLASS_COUNT }, () => true);

    return {
      columns,
      rows: rowsOut,
      grid,
      max,
      min,
      activeClasses,
      intervalMinutes: minutes,
    };
  }, [rows, kind, classHeatInterval]);

  const heatmap = useMemo(() => {
    const cells = Array.from({ length: 24 }, () =>
      Array.from({ length: 7 }, () => ({ sum: 0, hasData: false, hasNull: false })),
    );
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const h = dt.getUTCHours();
      const dow = dt.getUTCDay();
      if (r.count_value == null) {
        cells[h][dow].hasNull = true;
      } else {
        cells[h][dow].sum += Number(r.count_value) || 0;
        cells[h][dow].hasData = true;
      }
    }
    const grid = cells.map((hourRow) =>
      hourRow.map((cell) => {
        if (cell.hasData) return cell.sum;
        if (cell.hasNull) return null;
        return undefined;
      }),
    );
    const numericValues = grid.flat().filter((v) => v != null && Number.isFinite(v));
    const max = Math.max(...numericValues.map((v) => (v > 0 ? v : 0)), 1);
    const min = Math.min(...numericValues.map((v) => (v < 0 ? v : 0)), 0);
    const activeDays = Array.from({ length: 7 }, (_, dow) =>
      cells.some((hourRow) => hourRow[dow].hasData || hourRow[dow].hasNull),
    );
    return { grid, cells, max, min, activeDays };
  }, [rows]);

  const directionComparisonData = useMemo(() => {
    if (kind !== "class") return [];
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dir = mcClassDirectionFromRow(r);
      if (!dir) continue;
      const key = chartIntervalBucketKey(r.interval_start, intervalMinutes);
      if (!byTs.has(key)) byTs.set(key, { ts: key, dir1: 0, dir2: 0 });
      const entry = byTs.get(key);
      if (dir === 1) entry.dir1 += r.count_value ?? 0;
      else if (dir === 2) entry.dir2 += r.count_value ?? 0;
    }
    const sorted = [...byTs.values()].sort((a, b) => a.ts.localeCompare(b.ts));
    if (!sorted.length) return [];
    const includeDate = timeSpanBounds
      && timeSpanBounds.start.slice(0, 10) !== timeSpanBounds.end.slice(0, 10);
    const expanded = expandTimeSeriesToIntervalGrid(
      sorted,
      intervalMinutes,
      timeSpanBounds,
      {
        includeDate,
        padToSurveyDays: padVolumeGridToSurveyDays,
        createEmptyPoint: (bucketed) => ({
          ts: bucketed,
          dir1: 0,
          dir2: 0,
          label: fmtIntervalLabel(bucketed, { includeDate, intervalMinutes }),
        }),
      },
    );
    return expanded.map((item) => ({
      label: fmtIntervalLabel(item.ts, { includeDate, intervalMinutes }),
      dir1: item.dir1 ?? 0,
      dir2: item.dir2 ?? 0,
    }));
  }, [rows, kind, direction, intervalMinutes, timeSpanBounds, padVolumeGridToSurveyDays]);

  const dayOfWeekData = useMemo(() => {
    const byDay = new Array(7).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      byDay[new Date(r.interval_start).getUTCDay()] += r.count_value ?? 0;
    }
    const mapped = byDay.map((count, i) => ({ day: DAYS_FULL[i], short: DAYS[i], label: DAYS[i], count }));
    return showAnomaliesOnly ? mapped.filter((item) => item.count != null && item.count !== 0) : mapped;
  }, [rows, showAnomaliesOnly]);

  const peakHoursData = useMemo(
    () => computePeakHourEntries(rows, minIntervalMinutes, kind),
    [rows, minIntervalMinutes, kind],
  );

  const hourlyVolumeData = useMemo(() => {
    const byHour = Array.from({ length: 24 }, () => ({ sum: 0, hasData: false, hasNull: false }));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const hour = new Date(r.interval_start).getUTCHours();
      if (r.count_value == null) { byHour[hour].hasNull = true; }
      else { byHour[hour].sum += r.count_value; byHour[hour].hasData = true; }
    }
    const mapped = byHour.map((v, h) => ({
      hour: fmtHour(h),
      label: fmtHour(h),
      hourNum: h,
      count: v.hasNull ? null : (v.hasData ? v.sum : 0),
    }));
    if (showAnomaliesOnly) {
      return mapped.filter((item) => item.count != null && item.count !== 0);
    }
    return mapped;
  }, [rows, showAnomaliesOnly]);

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

  const summaryMetrics = useMemo(() => {
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const key = chartIntervalBucketKey(r.interval_start, intervalMinutes);
      byTs.set(key, (byTs.get(key) ?? 0) + (r.count_value ?? 0));
    }
    const entries = [...byTs.entries()];
    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    const dayCount = new Set(entries.map(([ts]) => String(ts).slice(0, 10))).size;
    const dailyAvg = dayCount ? Math.round(total / dayCount) : 0;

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
      if (hour < 12) {
        if (count > amPeak.count) amPeak = { hour, count };
      } else if (count > pmPeak.count) {
        pmPeak = { hour, count };
      }
    });

    const byClockHour = new Map();
    for (const [ts, count] of entries) {
      const match = String(ts).match(/^(\d{4}-\d{2}-\d{2}T\d{2})/);
      if (!match) continue;
      if (!byClockHour.has(match[1])) byClockHour.set(match[1], { sum: 0, peak15: 0 });
      const bucket = byClockHour.get(match[1]);
      bucket.sum += count;
      bucket.peak15 = Math.max(bucket.peak15, count);
    }
    let peakHourBucket = null;
    for (const bucket of byClockHour.values()) {
      if (!peakHourBucket || bucket.sum > peakHourBucket.sum) peakHourBucket = bucket;
    }
    const subHourFactor = intervalMinutes < 60 && 60 % intervalMinutes === 0
      ? 60 / intervalMinutes
      : null;
    const phf = subHourFactor && peakHourBucket && peakHourBucket.peak15 > 0
      ? Number((peakHourBucket.sum / (subHourFactor * peakHourBucket.peak15)).toFixed(2))
      : null;

    return { total, dayCount, dailyAvg, amPeak, pmPeak, phf, peakHourVolume: peakHourBucket?.sum ?? 0 };
  }, [rows, kind, intervalMinutes]);

  const [peakMode, setPeakMode] = useState("atr");
  const dailyStatistics = useMemo(
    () => computeMcDailyStatistics(rows, { intervalMinutes: minIntervalMinutes, kind, peakMode }),
    [rows, minIntervalMinutes, kind, peakMode],
  );

  const coverageTimeline = useMemo(() => {
    const missingKeys = buildMissingIntervalKeys(activeFile?.validation_report, qualityRows);
    return computeIntervalCoverageTimeline(qualityRows, missingKeys, {
      days: DAYS,
      slotMinutes: minIntervalMinutes >= 60 ? 60 : 15,
      kind,
    });
  }, [qualityRows, activeFile?.validation_report, minIntervalMinutes, kind]);

  const dataQuality = useMemo(() => {
    const sourceQuality = parseMcSourceQualityIssues(
      activeFile?.raw_text,
      kind,
      activeFile?.validation_report,
    );
    return buildDataQualityFromValidationReport(
      activeFile?.validation_report,
      suddenShiftMetrics,
      qualityRows,
      kind,
      activeTransId,
      sourceQuality,
      coverageTimeline,
    );
  }, [activeFile?.validation_report, activeFile?.raw_text, suddenShiftMetrics, qualityRows, kind, activeTransId, coverageTimeline]);

  const volumeAnomalies = useMemo(() => {
    if (!showAnomaliesOnly) return suddenShiftMetrics;
    const filtered = suddenShiftMetrics.data.filter((point) => point.isAnomaly);
    return {
      ...suddenShiftMetrics,
      data: filtered.length > 0 ? filtered : suddenShiftMetrics.data.filter((point) => {
        const ms = bucketTimeKey(point?.ts, intervalMinutes);
        return (ms != null && anomalyTimeKeys.has(ms)) || (point?.label && anomalyLabels.has(point.label));
      }),
    };
  }, [suddenShiftMetrics, showAnomaliesOnly, anomalyTimeKeys, anomalyLabels, intervalMinutes]);
  const noData = rows.length === 0;

  return {
    fileId, setFileId,
    movement, setMovement,
    lane, setLane,
    classType, setClassType,
    direction, setDirection,
    dateFilter, setDateFilter,
    chartTab, setChartTab,
    hourRange, setHourRange,
    advPanel, setAdvPanel,
    chartTypes, setChartType,
    timeInterval, setTimeInterval,
    classHeatInterval, setClassHeatInterval,
    minIntervalMinutes,
    selectedDays, setSelectedDays,
    dateRangeStart, setDateRangeStart,
    dateRangeEnd, setDateRangeEnd,
    volumeRange, setVolumeRange,
    showAnomaliesOnly, setShowAnomaliesOnly,
    activeFile, activeFileProjectId, activeFileLocationId, kind, rawRows, fileHasDirectionToken,
    movements, movementFilterOptions, lanes, hideLaneFilter, directions, availableDates,
    rows, stats, timeData, classData, classTotalCount,
    heatmap, classTypeHourHeatmap, directionComparisonData, dayOfWeekData, peakHoursData, hourlyVolumeData,
    hourOfDayDistribution, directionDistribution,
    detailInsights, summaryMetrics, dailyStatistics, suddenShiftMetrics, dataQuality, coverageTimeline, volumeAnomalies,
    peakMode, setPeakMode,
    noData,
  };
}
