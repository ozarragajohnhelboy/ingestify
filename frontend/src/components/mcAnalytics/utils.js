/** DB interval_start wall-clock is GMT+8; analytics charts/reports use UTC. */
const DB_INTERVAL_GMT8_OFFSET_MS = 8 * 60 * 60 * 1000;
const INTERVAL_START_WALL_CLOCK_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?/;

/**
 * Parse DB interval_start as GMT+8 wall time (ignoring any timezone suffix)
 * and return the equivalent UTC instant.
 */
export function intervalStartDbGmt8ToUtc(iso) {
  if (!iso) return null;
  const match = String(iso).trim().match(INTERVAL_START_WALL_CLOCK_RE);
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

/** Green (low) → red (high) heatmap cell color — matches Traffic Pattern chart. */
export function heatCellColor(val, maxVal) {
  if (!val || val <= 0 || !maxVal) return null;
  const ratio = Math.pow(Math.min(1, val / maxVal), 0.75);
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
  const Z_THRESHOLD = 3.5;
  const MIN_BASELINE = 5;
  const MIN_ABS_CHANGE = 5;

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

    if (history.length < Math.max(4, WINDOW - 1)) continue;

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
