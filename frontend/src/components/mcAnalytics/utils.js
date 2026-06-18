/** DB interval_start wall-clock is GMT+8; analytics charts/reports use UTC. */
const DB_INTERVAL_GMT8_OFFSET_MS = 8 * 60 * 60 * 1000;
const INTERVAL_START_WALL_CLOCK_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?/;
const INTERVAL_HAS_TIMEZONE_RE = /(Z|[+-]\d{2}:?\d{2})$/i;

/**
 * Parse DB interval_start as GMT+8 wall time (ignoring any timezone suffix)
 * and return the equivalent UTC instant.
 */
export function intervalStartDbGmt8ToUtc(iso) {
  if (!iso) return null;
  const raw = String(iso).trim();
  // If DB/API already sent an explicit timezone, trust it and avoid double-shifting.
  if (INTERVAL_HAS_TIMEZONE_RE.test(raw)) {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const match = raw.match(INTERVAL_START_WALL_CLOCK_RE);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const gmt8WallMs = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second || 0),
  );
  return new Date(gmt8WallMs - DB_INTERVAL_GMT8_OFFSET_MS);
}

/** DB GMT+8 interval_start → UTC ISO string for analytics. */
export function intervalStartDbGmt8ToUtcIso(iso) {
  const dt = intervalStartDbGmt8ToUtc(iso);
  if (!dt || Number.isNaN(dt.getTime())) return iso || "";
  return dt.toISOString();
}

/** Class direction (1/2) is stored on lane; legacy rows may still have payload.direction. */
export function mcClassDirectionFromRow(row) {
  const lane = Number(row?.lane);
  if (lane === 1 || lane === 2) return lane;
  const legacy = Number(row?.payload?.direction);
  if (legacy === 1 || legacy === 2) return legacy;
  return null;
}

/** Normalize MetroCount analytics rows: interval_start from DB (GMT+8) → UTC. */
export function normalizeMcAnalyticsRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => {
    if (!row?.interval_start) return row;
    return {
      ...row,
      interval_start: intervalStartDbGmt8ToUtcIso(row.interval_start),
    };
  });
}

export function fmtTs(ts) {
  if (!ts) return "—";
  return String(ts)
    .replace("T", " ")
    .replace(/\+\d{2}:\d{2}$/, "")
    .replace(/Z$/, "")
    .trim();
}
export function fmtHour(h) {
  if (h === 0) return "12am";
  if (h === 12) return "12pm";
  return h < 12 ? `${h}am` : `${h - 12}pm`;
}

/** Format minutes-from-midnight (UTC) as compact clock label, e.g. 7:15am. */
export function fmtMinuteOfDay(minutes) {
  const total = ((minutes % (24 * 60)) + (24 * 60)) % (24 * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (m === 0) return fmtHour(h);
  const period = h < 12 ? "am" : "pm";
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${String(m).padStart(2, "0")}${period}`;
}

/** Format a time-of-day window, e.g. 7:15am–8:00am. */
export function fmtWindowRange(startMin, endMin) {
  return `${fmtMinuteOfDay(startMin)}–${fmtMinuteOfDay(endMin)}`;
}

/**
 * Peak-hour entries sorted by count descending.
 * Hourly native data uses clock-hour totals; sub-hour raw data uses sliding 1-hour windows.
 */
export function computePeakHourEntries(rows, nativeIntervalMinutes = 60) {
  if (nativeIntervalMinutes >= 60) {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      byHour[new Date(r.interval_start).getUTCHours()] += r.count_value ?? 0;
    }
    return byHour
      .map((count, hourNum) => ({
        hour: fmtHour(hourNum),
        hourNum,
        count,
        windowStartMin: hourNum * 60,
        windowEndMin: (hourNum + 1) * 60,
        chartHourNum: hourNum,
      }))
      .sort((a, b) => b.count - a.count);
  }

  const bucketMinutes = nativeIntervalMinutes;
  const bucketsPerHour = 60 / bucketMinutes;
  if (!Number.isInteger(bucketsPerHour) || bucketsPerHour <= 0) {
    return computePeakHourEntries(rows, 60);
  }

  const totalBuckets = 24 * bucketsPerHour;
  const byBucket = new Array(totalBuckets).fill(0);
  for (const r of rows) {
    if (!r.interval_start) continue;
    const dt = new Date(r.interval_start);
    const mins = dt.getUTCHours() * 60 + dt.getUTCMinutes();
    const idx = Math.floor(mins / bucketMinutes);
    if (idx >= 0 && idx < totalBuckets) {
      byBucket[idx] += r.count_value ?? 0;
    }
  }

  const windows = [];
  for (let i = 0; i <= totalBuckets - bucketsPerHour; i += 1) {
    let count = 0;
    for (let j = 0; j < bucketsPerHour; j += 1) {
      count += byBucket[i + j];
    }
    const windowStartMin = i * bucketMinutes;
    const windowEndMin = windowStartMin + 60;
    windows.push({
      hour: fmtWindowRange(windowStartMin, windowEndMin),
      hourNum: Math.floor(windowStartMin / 60),
      count,
      windowStartMin,
      windowEndMin,
      chartHourNum: Math.floor(windowStartMin / 60),
    });
  }
  return windows.sort((a, b) => b.count - a.count);
}

/** Format interval_start for chart axes — always UTC, never local timezone. */
export function fmtIntervalLabel(iso, { includeDate = false, intervalMinutes = 60 } = {}) {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  const hh = String(dt.getUTCHours()).padStart(2, "0");
  const mm = String(dt.getUTCMinutes()).padStart(2, "0");
  const timePart = intervalMinutes >= 60 && mm === "00"
    ? fmtHour(dt.getUTCHours())
    : `${hh}:${mm}`;
  if (!includeDate) return timePart;
  const datePart = dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return `${datePart} ${timePart}`;
}

/** UTC midnight = 08:00 GMT+8 survey anchor — all interval grids align here. */
export function utcSurveyDayAnchorMs(iso) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
}

export function bucketIntervalStart(iso, intervalMinutes) {
  if (!iso || intervalMinutes <= 0) return iso || "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  if (intervalMinutes >= 24 * 60) {
    return new Date(utcSurveyDayAnchorMs(iso)).toISOString();
  }
  const bucketMs = intervalMinutes * 60 * 1000;
  const dayStart = utcSurveyDayAnchorMs(iso);
  const offsetMs = dt.getTime() - dayStart;
  const floored = dayStart + Math.floor(offsetMs / bucketMs) * bucketMs;
  return new Date(floored).toISOString();
}

/** Chart/report bucket key — always align to the selected interval grid. */
export function chartIntervalBucketKey(iso, intervalMinutes) {
  if (!iso) return "";
  if (intervalMinutes <= 0) return iso;
  return bucketIntervalStart(iso, intervalMinutes);
}

/** Numeric bucket key for reliable anomaly interval matching across ISO formats. */
export function bucketTimeKey(iso, intervalMinutes) {
  if (!iso) return null;
  const bucketed = intervalMinutes > 0 ? chartIntervalBucketKey(iso, intervalMinutes) : iso;
  const ms = +new Date(bucketed);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Expand sparse buckets across the full data span so charts keep the same
 * time coverage regardless of the selected interval granularity.
 */
export function expandTimeSeriesToIntervalGrid(
  points,
  intervalMinutes,
  spanBounds,
  { includeDate = false, createEmptyPoint } = {},
) {
  if (!intervalMinutes || intervalMinutes <= 0) {
    return Array.isArray(points) ? points : [];
  }

  const valueByTs = new Map();
  for (const point of points || []) {
    if (!point?.ts) continue;
    const key = bucketIntervalStart(point.ts, intervalMinutes);
    valueByTs.set(key, { ...point, ts: key });
  }

  const startIso = spanBounds?.start || points?.[0]?.ts;
  const endIso = spanBounds?.end || points?.at(-1)?.ts;
  if (!startIso || !endIso) return Array.isArray(points) ? points : [];

  const alignedStart = bucketIntervalStart(startIso, intervalMinutes);
  const alignedEnd = bucketIntervalStart(endIso, intervalMinutes);
  const stepMs = intervalMinutes * 60_000;
  const out = [];

  for (let ms = +new Date(alignedStart); ms <= +new Date(alignedEnd) + 1; ms += stepMs) {
    const bucketed = bucketIntervalStart(new Date(ms).toISOString(), intervalMinutes);
    const existing = valueByTs.get(bucketed);
    if (existing) {
      out.push({
        ...existing,
        ts: bucketed,
        label: fmtIntervalLabel(bucketed, { includeDate, intervalMinutes }),
      });
      continue;
    }
    out.push(
      createEmptyPoint?.(bucketed, { includeDate, intervalMinutes })
      ?? {
        ts: bucketed,
        label: fmtIntervalLabel(bucketed, { includeDate, intervalMinutes }),
        count: null,
      },
    );
  }

  return out;
}

/** Prepend null slots from UTC midnight (08:00 GMT+8) through the first data point. */
export function prependSurveyAnchorGaps(points, intervalMinutes, { includeDate = false } = {}) {
  if (!Array.isArray(points) || !points.length || intervalMinutes <= 0) {
    return Array.isArray(points) ? points : [];
  }
  const first = points.find((point) => point?.ts);
  if (!first?.ts) return points;
  const anchorMs = utcSurveyDayAnchorMs(first.ts);
  if (anchorMs == null) return points;
  const firstMs = +new Date(first.ts);
  if (!Number.isFinite(firstMs) || firstMs <= anchorMs) return points;

  const stepMs = intervalMinutes * 60_000;
  const prepended = [];
  for (let probeMs = anchorMs; probeMs < firstMs - 1; probeMs += stepMs) {
    const bucketed = new Date(probeMs).toISOString();
    prepended.push({
      ts: bucketed,
      count: null,
      label: fmtIntervalLabel(bucketed, { includeDate, intervalMinutes }),
    });
  }
  return [...prepended, ...points];
}

/** Insert null-count slots for missing intervals so charts do not connect across gaps. */
export function fillTimeSeriesGaps(points, intervalMinutes, { includeDate = false } = {}) {
  if (!Array.isArray(points) || intervalMinutes <= 0) {
    return Array.isArray(points) ? points : [];
  }
  if (points.length < 2) {
    return prependSurveyAnchorGaps(points, intervalMinutes, { includeDate });
  }
  const stepMs = intervalMinutes * 60_000;
  const filled = [];

  for (let i = 0; i < points.length; i += 1) {
    const curr = points[i];
    filled.push(curr);
    if (i >= points.length - 1) continue;

    const currTs = curr.ts || bucketIntervalStart(curr.label, intervalMinutes);
    const nextTs = points[i + 1].ts || bucketIntervalStart(points[i + 1].label, intervalMinutes);
    let probeMs = +new Date(currTs) + stepMs;
    const nextMs = +new Date(nextTs);
    while (probeMs < nextMs - 1) {
      const bucketed = bucketIntervalStart(new Date(probeMs).toISOString(), intervalMinutes);
      filled.push({
        ts: bucketed,
        count: null,
        label: fmtIntervalLabel(bucketed, { includeDate, intervalMinutes }),
      });
      probeMs += stepMs;
    }
  }

  return filled;
}

export const CHART_NEGATIVE_FILL = { light: "rgba(219,39,119,0.75)", dark: "rgba(236,72,153,0.85)" };
export const CHART_NULL_FILL = { light: "rgba(220,38,38,0.55)", dark: "rgba(239,68,68,0.65)" };

export function isNullChartValue(value) {
  return value == null;
}

export function isNegativeChartValue(value) {
  return value != null && Number.isFinite(Number(value)) && Number(value) < 0;
}

export function finiteChartValue(value, fallback = null) {
  if (isNullChartValue(value)) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function chartValueExtents(data, dataKey) {
  const values = (data || [])
    .map((row) => finiteChartValue(row?.[dataKey]))
    .filter((n) => n != null);
  if (!values.length) return { min: 0, max: 1, absMax: 1 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const absMax = Math.max(...values.map((v) => Math.abs(v)), 1);
  return { min, max, absMax };
}

export function nullBarDisplayValue(absMax) {
  return Math.max(absMax * 0.06, 1);
}

export function chartYAxisDomain(data, dataKey) {
  const { min, max } = chartValueExtents(data, dataKey);
  if (min >= 0) return undefined;
  const span = Math.max(max - min, 1);
  const pad = Math.max(span * 0.08, 1);
  return [Math.floor(min - pad), Math.ceil(max + pad)];
}

export function chartBarFill({ isNull, isNegative, color, d }) {
  if (isNull) return d ? CHART_NULL_FILL.dark : CHART_NULL_FILL.light;
  if (isNegative) return d ? CHART_NEGATIVE_FILL.dark : CHART_NEGATIVE_FILL.light;
  return color;
}

export function chartBarStroke(isNull, d) {
  if (!isNull) return {};
  return {
    stroke: d ? "#ef4444" : "#dc2626",
    strokeWidth: 2,
    strokeDasharray: "4 3",
  };
}

/** Green (low) → red (high); pink/magenta for negative values. */
export function heatCellColor(val, maxVal, minVal = 0) {
  if (val == null || !Number.isFinite(Number(val))) return null;
  const n = Number(val);
  if (n < 0) {
    const floor = Math.min(minVal, 0);
    const ratio = floor < 0 ? Math.min(1, Math.abs(n / floor)) : 0.65;
    return `hsl(330, ${70 + ratio * 15}%, ${48 + ratio * 10}%)`;
  }
  if (n === 0) return null;
  const ceiling = Math.max(maxVal, 1);
  const ratio = Math.pow(Math.min(1, n / ceiling), 0.75);
  const hue = 120 - ratio * 120;
  return `hsl(${hue}, 85%, ${65 - ratio * 20}%)`;
}

export const HEAT_GRADIENT_LEGEND =
  "linear-gradient(to right, rgba(34,197,94,0.8), rgba(255,193,61,0.8), rgba(239,68,68,0.9))";

export function chartSlotWidth(dataLength, intervalMinutes = 60) {
  if (dataLength <= 8) return 56;
  if (intervalMinutes <= 15) return 40;
  if (intervalMinutes <= 60) return 48;
  return 44;
}

export function hasDirectionTokenInFileName(fileName) {
  const safe = String(fileName || "").trim();
  if (!safe) return false;
  const stem = safe.replace(/\.[^/.]+$/, "");
  const parts = stem.split(/[\s_-]+/).filter(Boolean);
  const token = (parts[1] || "").toUpperCase();
  return /^[NSEW]B?\d*$/.test(token);
}

export function detectSuddenShifts(series) {
  const WINDOW = 4;
  const Z_THRESHOLD = 3.0;
  const MIN_BASELINE = 10;
  const MIN_ABS_CHANGE = 10;

  if (!Array.isArray(series) || series.length < WINDOW + 1) {
    return {
      rises: [],
      drops: [],
      anomalies: [],
      data: Array.isArray(series) ? series : [],
      thresholds: {},
    };
  }

  const rises = [];
  const drops = [];
  const anomalies = [];

  for (let i = WINDOW; i < series.length; i++) {
    const curr = Number(series[i].count);
    if (!Number.isFinite(curr)) continue;

    const history = [];
    for (let j = i - WINDOW; j < i; j++) {
      const val = Number(series[j].count);
      if (Number.isFinite(val) && val !== null) {
        history.push(val);
      }
    }

    // Require a full rolling window of prior numeric points.
    if (history.length < WINDOW) continue;

    const mean = history.reduce((a, b) => a + b, 0) / history.length;
    if (mean < MIN_BASELINE) continue;

    const variance = history.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / history.length;
    const stdDev = Math.sqrt(variance);
    const safeStdDev = Math.max(stdDev, mean * 0.15);
    const zScore = (curr - mean) / safeStdDev;
    const absChange = Math.abs(curr - mean);
    const pctChange = ((curr - mean) / mean) * 100;
    const practicalThreshold = Math.max(MIN_ABS_CHANGE, mean * 0.30);

    const isRise = zScore >= Z_THRESHOLD && absChange >= practicalThreshold;
    const isDrop = zScore <= -Z_THRESHOLD && absChange >= practicalThreshold;

    if (isRise) {
      const item = {
        index: i,
        label: series[i].label,
        type: "spike",
        value: curr,
        baseline: Math.round(mean),
        stdDev: Math.round(stdDev),
        zScore: Number(zScore.toFixed(2)),
        change: Math.round(curr - mean),
        pctChange: Math.round(pctChange),
      };
      rises.push(item);
      anomalies.push(item);
    }

    if (isDrop) {
      const item = {
        index: i,
        label: series[i].label,
        type: "drop",
        value: curr,
        baseline: Math.round(mean),
        stdDev: Math.round(stdDev),
        zScore: Number(zScore.toFixed(2)),
        change: Math.round(curr - mean),
        pctChange: Math.round(pctChange),
      };
      drops.push(item);
      anomalies.push(item);
    }
  }

  return {
    rises,
    drops,
    anomalies,
    data: series.map((row, i) => ({
      ...row,
      isAnomaly: anomalies.some((a) => a.index === i),
    })),
    thresholds: {
      window: WINDOW,
      zThreshold: Z_THRESHOLD,
      minBaseline: MIN_BASELINE,
      minAbsChange: MIN_ABS_CHANGE,
    },
  };
}

export function buildGapSpans(data, labelKey = "label", dataKey = "count") {
  const spans = [];
  let gapStart = null;

  for (let i = 0; i < data.length; i++) {
    const isNull = data[i][dataKey] == null;
    if (isNull && gapStart === null) gapStart = i;
    if (!isNull && gapStart !== null) {
      const x1 = gapStart > 0 ? data[gapStart - 1][labelKey] : data[gapStart][labelKey];
      const x2 = data[i][labelKey];
      spans.push({ x1, x2 });
      gapStart = null;
    }
  }

  if (gapStart !== null) {
    const x1 = gapStart > 0 ? data[gapStart - 1][labelKey] : data[gapStart][labelKey];
    const x2 = data[data.length - 1][labelKey];
    if (x1 !== x2) {
      spans.push({ x1, x2 });
    } else if (data.length >= 2) {
      spans.push({ x1: data[data.length - 2][labelKey], x2 });
    }
  }

  return spans;
}

export function buildWaterfallData(data) {
  let running = 0;
  return data.map((row) => {
    const val = Number(row.count) || 0;
    const base = running;
    running += val;
    return { ...row, base, value: val, total: running, isNeg: val < 0 };
  });
}
