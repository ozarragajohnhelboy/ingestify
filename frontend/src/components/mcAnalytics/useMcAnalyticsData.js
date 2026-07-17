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
  fmtIntervalLabel,
  bucketTimeKey,
  computeMcDailyStatistics,
  computeIntervalCoverageTimeline,
  buildMissingIntervalKeys,
  expandMissingIntervalDetailRows,
  hasDirectionTokenInFileName,
  mcClassDirectionFromRow,
  normalizeMcAnalyticsRows,
  parseMcSourceQualityIssues,
  resolveActiveFileScopeIds,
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

function extractRowQualityDetails(rawRows, kind = "volume", activeTransId = "") {
  const missingTimestampRows = [];
  const nullValueRows = [];
  const nonNumericalValueRows = [];
  const negativeValueRows = [];
  const duplicateTimestamps = [];
  const seenKeys = new Map();

  for (const row of rawRows) {
    const ts = row.interval_start;
    if (!ts) {
      missingTimestampRows.push({
        timestamp: null,
        movement: row.movement ?? null,
        lane: row.lane ?? null,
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
    // Volume DB rows are one per (interval, lane[, movement]) — two-tube PRN
    // intentionally stores lane 1 and lane 2 at the same interval_start.
    const duplicateScope = kind === "class"
      ? `${ts}|${String(mcClassDirectionFromRow(row) ?? "")}|${String(row.types?.[0] ?? "")}`
      : `${ts}|${row.lane ?? ""}|${row.movement ?? ""}`;
    const key = `${versionScope}|${duplicateScope}`;
    if (seenKeys.has(key)) {
      duplicateTimestamps.push({
        timestamp: ts,
        movement: row.movement ?? null,
        lane: row.lane ?? null,
      });
    } else {
      seenKeys.set(key, true);
    }

    const value = row.count_value;
    if (value == null) {
      nullValueRows.push({ timestamp: ts, movement: row.movement ?? null, lane: row.lane ?? null });
      continue;
    }
    if (typeof value === "boolean" || !Number.isFinite(Number(value))) {
      nonNumericalValueRows.push({
        timestamp: ts,
        movement: row.movement ?? null,
        lane: row.lane ?? null,
        value: String(value),
      });
      continue;
    }
    if (Number(value) < 0) {
      negativeValueRows.push({
        timestamp: ts,
        movement: row.movement ?? null,
        lane: row.lane ?? null,
        value: Number(value),
      });
    }
  }

  return {
    missingTimestampRows,
    nullValueRows,
    nonNumericalValueRows,
    negativeValueRows,
    duplicateTimestamps,
  };
}

function buildMissingDataRows(details, rowDetails, rawRows = []) {
  const missingIntervalTimestamps = Array.isArray(details.missing_interval_timestamps)
    ? details.missing_interval_timestamps.map((label) => String(label || "").trim()).filter(Boolean)
    : [];
  const gapRanges = Array.isArray(details.gap_ranges) ? details.gap_ranges : [];

  const intervalRows = expandMissingIntervalDetailRows(
    missingIntervalTimestamps,
    rawRows,
    gapRanges,
  );

  return [
    ...intervalRows,
    ...rowDetails.nullValueRows.map((row) => ({
      timestamp: row.timestamp,
      movement: row.movement,
      lane: row.lane,
      badge: { label: "Null count" },
    })),
    ...rowDetails.nonNumericalValueRows.map((row) => ({
      timestamp: row.timestamp,
      movement: row.movement,
      lane: row.lane,
      badge: { label: `"${row.value}"` },
    })),
  ];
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

function missingDataRowKey(row) {
  return `${row.timestamp || row.label || ""}|${row.badge?.label || ""}`;
}

function includeMissingTimestampRowsInMissingData(missingDataRows, missingTimestampRows) {
  const timestampRows = (missingTimestampRows || []).map((row) => ({
    ...row,
    badge: row.badge || { label: "Missing timestamp" },
  }));
  return mergeQualityDetailRows(missingDataRows, timestampRows, missingDataRowKey);
}

function buildDataQualityFromValidationReport(
  report,
  suddenShiftMetrics,
  rawRows = [],
  kind = "volume",
  activeTransId = "",
  sourceQuality = null,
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

  // Prefer DB rows whenever available so multi-day PRN lane pairs and day
  // rollovers are judged from persisted interval_start values, not file re-parse.
  const duplicateTimestamps = hasDbRows
    ? rowDetails.duplicateTimestamps
    : mergeQualityDetailRows(
      sourceIssues.duplicateTimestamps,
      [],
      (row) => `${row.label || row.timestamp || ""}|${row.lane ?? ""}|${row.movement ?? ""}`,
    );
  const missingTimestampRows = mergeQualityDetailRows(
    sourceIssues.missingTimestampRows,
    rowDetails.missingTimestampRows,
    (row) => row.label || row.timestamp || JSON.stringify(row),
  );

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
    const missingDataRows = includeMissingTimestampRowsInMissingData(
      mergeQualityDetailRows(
        sourceIssues.missingDataRows,
        buildMissingDataRows({}, rowDetails, rawRows),
        missingDataRowKey,
      ),
      missingTimestampRows,
    );
    fallback.issueBreakdown = emptyBreakdown.map((item) => ({
      ...item,
      count: item.key === "missing_data"
        ? missingDataRows.length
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

  const messages = Array.isArray(report.messages) ? report.messages : [];
  const details = report.details && typeof report.details === "object" ? report.details : {};

  const missingIntervalTimestamps = Array.isArray(details.missing_interval_timestamps)
    ? details.missing_interval_timestamps.map((label) => String(label || "").trim()).filter(Boolean)
    : parseMissingIntervalsFromMessages(messages);

  const gapRanges = Array.isArray(details.gap_ranges) ? details.gap_ranges : [];
  const reportDuplicateCount = Number(details.duplicate_timestamp_count);
  const duplicateCount = hasDbRows
    ? duplicateTimestamps.length
    : (duplicateTimestamps.length > 0
      ? duplicateTimestamps.length
      : (Number.isFinite(reportDuplicateCount) ? reportDuplicateCount : 0));
  const missingDataRows = includeMissingTimestampRowsInMissingData(
    mergeQualityDetailRows(
      sourceIssues.missingDataRows,
      buildMissingDataRows(
        { ...details, missing_interval_timestamps: missingIntervalTimestamps, gap_ranges: gapRanges },
        rowDetails,
        rawRows,
      ),
      missingDataRowKey,
    ),
    missingTimestampRows,
  );
  // Keep breakdown counts aligned with rendered rows in the expanded table.
  const missingDataCount = missingDataRows.length;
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
        ? missingDataCount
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

function parseMissingIntervalsFromMessages(messages) {
  const labels = [];
  for (const item of messages) {
    const msg = String(item?.message || "").trim();
    if (!/^missing \d+ hourly/i.test(msg)) continue;
    const afterColon = msg.split(":", 2)[1] || "";
    const cleaned = afterColon.replace(/\(\+\d+ more\)\s*$/i, "").trim();
    for (const part of cleaned.split(",")) {
      const label = part.trim();
      if (label) labels.push(label);
    }
  }
  return labels;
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

function parseIntervalMinutes(value) {
  const raw = String(value || "1h").trim().toLowerCase();
  if (INTERVAL_PRESET_MINUTES[raw] != null) return INTERVAL_PRESET_MINUTES[raw];
  const custom = raw.match(/^custom:(\d+)$/);
  if (custom) return Math.max(1, Number(custom[1]) || 60);
  return 60;
}

function intervalMinutesToPreset(minutes) {
  const preset = Object.entries(INTERVAL_PRESET_MINUTES)
    .filter(([key]) => key !== "raw")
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
  const parsed = parseIntervalMinutes(value);
  const raw = String(value || "").trim().toLowerCase();
  if (parsed === 0) return "raw";
  if (raw.startsWith("custom:")) {
    return `custom:${Math.max(1, parsed || 1)}`;
  }
  if (parsed < minIntervalMinutes) {
    const nextPreset = Object.entries(INTERVAL_PRESET_MINUTES)
      .filter(([key, mins]) => key !== "raw" && mins >= minIntervalMinutes)
      .sort((a, b) => a[1] - b[1])[0];
    if (nextPreset) return nextPreset[0];
    return `custom:${minIntervalMinutes}`;
  }
  const presetEntry = Object.entries(INTERVAL_PRESET_MINUTES).find(([, mins]) => mins === parsed);
  return presetEntry?.[0] ?? `custom:${parsed}`;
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
    const cells = Array.from({ length: 13 }, () =>
      Array.from({ length: 24 }, () => ({ sum: 0, hasData: false, hasNull: false })),
    );
    for (const r of rows) {
      const n = parseInt((r.types?.[0] ?? "").replace("FHWA", ""), 10);
      if (!(n >= 1 && n <= 13) || !r.interval_start) continue;
      const hour = new Date(r.interval_start).getUTCHours();
      const classIdx = n - 1;
      if (r.count_value == null) {
        cells[classIdx][hour].hasNull = true;
      } else {
        cells[classIdx][hour].sum += Number(r.count_value) || 0;
        cells[classIdx][hour].hasData = true;
      }
    }
    const grid = cells.map((classRow) =>
      classRow.map((cell) => {
        if (cell.hasData) return cell.sum;
        if (cell.hasNull) return null;
        return undefined;
      }),
    );
    const numericValues = grid.flat().filter((v) => v != null && Number.isFinite(v));
    const max = Math.max(...numericValues.map((v) => (v > 0 ? v : 0)), 1);
    const min = Math.min(...numericValues.map((v) => (v < 0 ? v : 0)), 0);
    const activeClasses = Array.from({ length: 13 }, (_, classIdx) =>
      cells[classIdx].some((cell) => cell.hasData || cell.hasNull),
    );
    return { grid, cells, max, min, activeClasses };
  }, [rows, kind]);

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
    const phf = peakHourBucket && peakHourBucket.peak15 > 0
      ? Number((peakHourBucket.sum / (4 * peakHourBucket.peak15)).toFixed(2))
      : null;

    return { total, dayCount, dailyAvg, amPeak, pmPeak, phf, peakHourVolume: peakHourBucket?.sum ?? 0 };
  }, [rows, kind, intervalMinutes]);

  const dailyStatistics = useMemo(
    () => computeMcDailyStatistics(rows, { intervalMinutes: minIntervalMinutes, kind }),
    [rows, minIntervalMinutes, kind],
  );

  const dataQuality = useMemo(() => {
    const sourceQuality = parseMcSourceQualityIssues(
      activeFile?.raw_text,
      kind,
      activeFile?.validation_report,
    );
    return buildDataQualityFromValidationReport(
      activeFile?.validation_report,
      suddenShiftMetrics,
      rawRows,
      kind,
      activeTransId,
      sourceQuality,
    );
  }, [activeFile?.validation_report, activeFile?.raw_text, suddenShiftMetrics, rawRows, kind, activeTransId]);

  const coverageTimeline = useMemo(() => {
    const missingKeys = buildMissingIntervalKeys(activeFile?.validation_report, rawRows);
    return computeIntervalCoverageTimeline(rawRows, missingKeys, {
      days: DAYS,
      slotMinutes: minIntervalMinutes >= 60 ? 60 : 15,
    });
  }, [rawRows, activeFile?.validation_report, minIntervalMinutes]);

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
    noData,
  };
}
