import { useMemo, useState } from "react";
import {
  ALL_FHWA_CLASSES,
  DAYS,
  DAYS_FULL,
  DEFAULT_CHART_TYPES,
  FHWA_NAMES,
} from "./constants.js";
import {
  detectSuddenShifts,
  fmtHour,
  hasDirectionTokenInFileName,
} from "./utils.js";

export function resetFilters(setters) {
  const {
    setHourRange,
    setMovement,
    setLane,
    setClassType,
    setDirection,
    setDateFilter,
  } = setters;
  setHourRange({ start: 0, end: 23 });
  setMovement("all");
  setLane("all");
  setClassType("all");
  setDirection("all");
  setDateFilter("all");
}

export function useMcAnalyticsData(analyticsRows) {  const [fileId, setFileId] = useState(() => analyticsRows[0]?.id ?? null);
  const [movement, setMovement] = useState("all");
  const [lane, setLane] = useState("all");
  const [classType, setClassType] = useState("all");
  const [direction, setDirection] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");
  const [chartTab, setChartTab] = useState("overview");
  const [hourRange, setHourRange] = useState({ start: 0, end: 23 });
  const [showFilters, setShowFilters] = useState(false);

  const [chartTypes, setChartTypes] = useState({
    ...DEFAULT_CHART_TYPES,
  });
  function setChartType(key, val) {
    setChartTypes((prev) => ({ ...prev, [key]: val }));
  }

  const activeFile = useMemo(
    () => analyticsRows.find((f) => f.id === fileId) ?? analyticsRows[0],
    [analyticsRows, fileId],
  );
  const kind = (activeFile?.kind ?? "VOLUME").toLowerCase();
  const rawRows = useMemo(() => activeFile?.rows ?? [], [activeFile]);
  const fileHasDirectionToken = useMemo(
    () => hasDirectionTokenInFileName(activeFile?.fileName),
    [activeFile?.fileName],
  );
  const movements = useMemo(
    () => [...new Set(rawRows.map((r) => r.movement).filter(Boolean))].sort(),
    [rawRows],
  );
  const movementFilterOptions = fileHasDirectionToken ? ["all"] : (movements.length > 1 ? ["all", ...movements] : []);
  const lanes = useMemo(
    () => [...new Set(rawRows.map((r) => r.lane).filter((v) => v != null))].sort((a, b) => a - b),
    [rawRows],
  );
  const directions = useMemo(
    () => kind === "class" ? [...new Set(rawRows.map((r) => r.payload?.direction).filter((v) => v != null))].sort((a, b) => a - b) : [],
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

  const rows = useMemo(
    () =>
      rawRows.filter((r) => {
        if (movement !== "all" && r.movement !== movement) return false;
        if (lane !== "all" && String(r.lane) !== lane) return false;
        if (classType !== "all" && (!r.types || !r.types.includes(classType))) return false;
        if (direction !== "all" && String(r.payload?.direction) !== direction) return false;
        if (dateFilter !== "all" && r.interval_start?.slice(0, 10) !== dateFilter) return false;
        if (r.interval_start) {
          const hour = new Date(r.interval_start).getUTCHours();
          if (hour < hourRange.start || hour > hourRange.end) return false;
        }
        return true;
      }),
    [rawRows, movement, lane, classType, direction, dateFilter, hourRange],
  );

  // â”€â”€ Stats â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const stats = useMemo(() => {
    const total = rows.reduce((s, r) => s + (r.count_value ?? 0), 0);
    const perTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      perTs.set(r.interval_start, (perTs.get(r.interval_start) ?? 0) + (r.count_value ?? 0));
    }
    const entries = [...perTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    const avg = entries.length ? Math.round(total / entries.length) : 0;
    const first = entries[0]?.[0];
    const last = entries.at(-1)?.[0];
    const fmt = (ts, opts) => (ts ? new Date(ts).toLocaleDateString("en-US", opts) : "â€”");
    const dateRange =
      first && last
        ? first.slice(0, 10) === last.slice(0, 10)
          ? fmt(first, { month: "short", day: "numeric", year: "numeric" })
          : `${fmt(first, { month: "short", day: "numeric" })} - ${fmt(last, { month: "short", day: "numeric", year: "numeric" })}`
        : "â€”";
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      byHour[hour] += r.count_value ?? 0;
    }
    const peakHourIdx = byHour.indexOf(Math.max(...byHour));
    const peakCount = byHour[peakHourIdx];
    const peakLabel = peakCount > 0 ? fmtHour(peakHourIdx) : "â€”";
    return { total, avg, peakLabel, peakCount, dateRange };
  }, [rows, kind]);

  // â”€â”€ Time Series â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const timeData = useMemo(() => {
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      const ex = byTs.get(r.interval_start) ?? { sum: 0, hasData: false, hasNull: false };
      if (r.count_value == null) { ex.hasNull = true; }
      else { ex.sum += r.count_value; ex.hasData = true; }
      byTs.set(r.interval_start, ex);
    }
    const sorted = [...byTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (!sorted.length) return [];
    const spanMs = +new Date(sorted.at(-1)[0]) - +new Date(sorted[0][0]);
    if (spanMs > 7 * 86_400_000) {
      const byDay = new Map();
      for (const [ts, v] of sorted) {
        const k = ts.slice(0, 10);
        if (!byDay.has(k)) byDay.set(k, { sum: 0, hasData: false, hasNull: false });
        const entry = byDay.get(k);
        if (v.hasData) { entry.sum += v.sum; entry.hasData = true; }
        if (v.hasNull) entry.hasNull = true;
      }
      const sortedDayKeys = [...byDay.keys()].sort();
      if (sortedDayKeys.length >= 2) {
        const cursor = new Date(sortedDayKeys[0] + "T00:00:00Z");
        const endDay = new Date(sortedDayKeys.at(-1) + "T00:00:00Z");
        while (cursor <= endDay) {
          const k = cursor.toISOString().slice(0, 10);
          if (!byDay.has(k)) byDay.set(k, { sum: 0, hasData: false, hasNull: true });
          cursor.setUTCDate(cursor.getUTCDate() + 1);
        }
      }
      return [...byDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, v]) => ({
          label: new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
          count: v.hasData ? v.sum : (v.hasNull ? null : 0),
        }));
    }
    const byHour = Array.from({ length: 24 }, () => ({ sum: 0, hasData: false, hasNull: false }));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      if (r.count_value == null) { byHour[hour].hasNull = true; }
      else { byHour[hour].sum += r.count_value; byHour[hour].hasData = true; }
    }
    const anyHourHasRows = byHour.some((v) => v.hasData || v.hasNull);
    if (anyHourHasRows) {
      byHour.forEach((v) => {
        if (!v.hasData && !v.hasNull) v.hasNull = true;
      });
    }
    return byHour.map((v, h) => ({
      label: fmtHour(h),
      hourNum: h,
      count: v.hasData ? v.sum : (v.hasNull ? null : 0),
    }));
  }, [rows, kind]);

  // â”€â”€ Class Distribution â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const classData = useMemo(() => {
    if (kind !== "class") return [];
    const totals = new Array(13).fill(0);
    for (const r of rows) {
      const n = parseInt((r.types?.[0] ?? "").replace("FHWA", ""), 10);
      if (n >= 1 && n <= 13) totals[n - 1] += r.count_value ?? 0;
    }
    return totals.map((count, i) => ({ label: `C${i + 1}`, name: FHWA_NAMES[i], count }));
  }, [rows, kind]);

  const classTotalCount = useMemo(
    () => classData.reduce((sum, item) => sum + (item.count || 0), 0),
    [classData]
  );

  // â”€â”€ Class Distribution by Time Interval â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const classIntervalSeries = useMemo(() => {
    if (kind !== "class") return { data: [], keys: [] };
    const byHour = Array.from({ length: 24 }, () => new Array(13).fill(0));
    for (const r of rows) {
      const n = parseInt((r.types?.[0] ?? "").replace("FHWA", ""), 10);
      if (!(n >= 1 && n <= 13)) continue;
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      byHour[hour][n - 1] += r.count_value ?? 0;
    }
    const keys = Array.from({ length: 13 }, (_, idx) => `FHWA${idx + 1}`);
    const data = byHour.map((arr, hour) => {
      const row = { label: fmtHour(hour), hourNum: hour };
      for (let i = 0; i < 13; i++) row[`FHWA${i + 1}`] = arr[i];
      return row;
    });
    return { data, keys };
  }, [rows, kind]);

  // â”€â”€ Heatmap â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const heatmap = useMemo(() => {
    const grid = Array.from({ length: 24 }, () => new Array(7).fill(0));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      const day = dt.getUTCDay();
      grid[hour][day] += r.count_value ?? 0;
    }
    const max = Math.max(...grid.flat(), 1);
    const activeDays = Array.from({ length: 7 }, (_, dow) =>
      grid.some((hourRow) => hourRow[dow] > 0)
    );
    return { grid, max, activeDays };
  }, [rows]);

  // â”€â”€ Direction Comparison â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const directionComparisonData = useMemo(() => {
    if (kind !== "class" || direction !== "all") return [];
    const filteredRows = rawRows.filter(row => {
      if (movement !== "all" && row.movement !== movement) return false;
      if (lane !== "all" && String(row.lane) !== lane) return false;
      if (classType !== "all" && (!row.types || !row.types.includes(classType))) return false;
      return true;
    });
    const byTs = new Map();
    for (const r of filteredRows) {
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
        dir1, dir2,
      }));
    }
    const byHour = Array.from({ length: 24 }, () => ({ dir1: 0, dir2: 0 }));
    for (const r of filteredRows) {
      if (!r.interval_start) continue;
      const dir = r.payload?.direction;
      if (!dir) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      if (dir === 1) byHour[hour].dir1 += r.count_value ?? 0;
      else if (dir === 2) byHour[hour].dir2 += r.count_value ?? 0;
    }
    return byHour.map(({ dir1, dir2 }, h) => ({ label: fmtHour(h), hourNum: h, dir1, dir2 }));
  }, [rawRows, kind, movement, lane, classType, direction]);

  // â”€â”€ Day of Week â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const dayOfWeekData = useMemo(() => {
    const byDay = new Array(7).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const dow = dt.getUTCDay();
      byDay[dow] += r.count_value ?? 0;
    }
    return byDay.map((count, i) => ({ day: DAYS_FULL[i], short: DAYS[i], label: DAYS[i], count }));
  }, [rows]);

  // â”€â”€ Peak Hours â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const peakHoursData = useMemo(() => {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ hour: fmtHour(h), hourNum: h, count })).sort((a, b) => b.count - a.count);
  }, [rows]);

  // â”€â”€ Hourly Volume â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const hourlyVolumeData = useMemo(() => {
    const byHour = Array.from({ length: 24 }, () => ({ sum: 0, hasData: false, hasNull: false }));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      if (r.count_value == null) { byHour[hour].hasNull = true; }
      else { byHour[hour].sum += r.count_value; byHour[hour].hasData = true; }
    }
    const anyHourHasRows = byHour.some((v) => v.hasData || v.hasNull);
    if (anyHourHasRows) {
      byHour.forEach((v) => {
        if (!v.hasData && !v.hasNull) v.hasNull = true;
      });
    }
    return byHour.map((v, h) => ({
      hour: fmtHour(h),
      label: fmtHour(h),
      hourNum: h,
      count: v.hasData ? v.sum : (v.hasNull ? null : 0),
    }));
  }, [rows]);

  // â”€â”€ Detail Insights â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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

  // â”€â”€ Anomaly / Sudden Shifts â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const suddenShiftMetrics = useMemo(() => detectSuddenShifts(timeData), [timeData]);

  // â”€â”€ Data Quality â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const dataQuality = useMemo(() => {
    const issues = {
      missingTimestamps: 0,
      missingIntervalTimestamps: [],
      nullValues: 0,
      nullValueRows: [],
      negativeValues: 0,
      negativeValueRows: [],
      nonNumericalValues: 0,
      nonNumericalValueRows: [],
      duplicateTimestamps: [],
      zeroValues: 0,
      suddenRiseCount: suddenShiftMetrics.rises.length,
      suddenDropCount: suddenShiftMetrics.drops.length,
    };
    const seenTimestamps = new Map();
    const hourlyKeys = new Set();
    const observedDates = new Set();
    for (const r of rawRows) {
      if (!r.interval_start) { issues.missingTimestamps++; continue; }
      const dtForKey = new Date(r.interval_start);
      if (!Number.isNaN(dtForKey.getTime())) {
        const y = dtForKey.getUTCFullYear();
        const m = String(dtForKey.getUTCMonth() + 1).padStart(2, "0");
        const dv = String(dtForKey.getUTCDate()).padStart(2, "0");
        const h = String(dtForKey.getUTCHours()).padStart(2, "0");
        const dateKey = `${y}-${m}-${dv}`;
        const hourKey = `${dateKey}T${h}:00:00+00:00`;
        observedDates.add(dateKey);
        hourlyKeys.add(hourKey);
      }
      const dirVal = r.payload?.direction || null;
      const classKey = kind === "class" ? (r.types || []).sort().join(",") : "";
      const tsKey = [r.interval_start, r.movement, r.lane, dirVal, classKey].join("|");
      if (seenTimestamps.has(tsKey)) {
        issues.duplicateTimestamps.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane, direction: dirVal });
      }
      seenTimestamps.set(tsKey, true);
      const val = r.count_value;
      if (val == null) { issues.nullValues++; issues.nullValueRows.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane }); continue; }
      if (typeof val !== "number" || isNaN(val)) { issues.nonNumericalValues++; issues.nonNumericalValueRows.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane, value: String(val) }); continue; }
      if (val < 0) { issues.negativeValues++; issues.negativeValueRows.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane, value: val }); }
      if (val === 0) issues.zeroValues++;
    }
    for (const dateKey of observedDates) {
      for (let h = 0; h < 24; h++) {
        const hh = String(h).padStart(2, "0");
        const expectedKey = `${dateKey}T${hh}:00:00+00:00`;
        if (!hourlyKeys.has(expectedKey)) issues.missingIntervalTimestamps.push(expectedKey);
      }
    }
    issues.missingTimestamps += issues.missingIntervalTimestamps.length;
    const totalIssues =
      issues.missingTimestamps +
      issues.nullValues +
      issues.negativeValues +
      issues.nonNumericalValues +
      issues.duplicateTimestamps.length +
      issues.suddenRiseCount +
      issues.suddenDropCount;

    // Deduct 1% per issue.
    // Any issue guarantees score < 100.
    const qualityScore =
      totalIssues === 0
        ? 100
        : Math.max(0, 100 - totalIssues);

    return {
      ...issues,
      totalIssues,
      totalRows: rawRows.length,
      qualityScore,
    };
  }, [rawRows, suddenShiftMetrics]);

  const volumeAnomalies = suddenShiftMetrics;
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
    showFilters, setShowFilters,
    chartTypes, setChartType,
    activeFile, kind, rawRows, fileHasDirectionToken,
    movements, movementFilterOptions, lanes, directions, availableDates,
    rows, stats, timeData, classData, classTotalCount, classIntervalSeries,
    heatmap, directionComparisonData, dayOfWeekData, peakHoursData, hourlyVolumeData,
    detailInsights, suddenShiftMetrics, dataQuality, volumeAnomalies,
    noData,
  };
}
