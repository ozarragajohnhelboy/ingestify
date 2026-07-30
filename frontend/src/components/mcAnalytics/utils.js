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

/** Numeric site prefix in MetroCount filenames → dim_loc.loc_index. */
export function extractMcLocIndexFromFilename(fileName) {
  const stem = String(fileName || "").trim().replace(/\.[^/.]+$/, "");
  if (!stem) return "";
  const parts = stem.split(/[\s_-]+/).filter(Boolean);
  const site = String(parts[0] || "").trim();
  if (!site) return "";
  const digits = site.replace(/\D/g, "");
  if (!digits) return site;
  return String(Number.parseInt(digits, 10));
}

/** Resolve project/location IDs from the currently selected analytics file. */
export function resolveActiveFileScopeIds(activeFile) {
  if (!activeFile) return { projectId: "", locationId: "" };
  const projectId = String(
    activeFile.projectId
    ?? activeFile.projectCode
    ?? activeFile.project_id
    ?? "",
  ).trim();
  const locationId = String(
    activeFile.locIndex
    ?? activeFile.loc_index
    ?? activeFile.location_id
    ?? activeFile.locationId
    ?? extractMcLocIndexFromFilename(activeFile.fileName)
    ?? "",
  ).trim();
  return { projectId, locationId };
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

/** Strip timezone suffix from DB interval_start; keep wall-clock date/time as stored. */
export function stripIntervalTimezone(iso) {
  if (!iso) return "";
  return String(iso)
    .trim()
    .replace(/\s+[A-Z]{2,5}$/i, "")
    .replace(/(Z|[+-]\d{2}:?\d{2})$/i, "");
}

export function fmtTs(ts) {
  if (!ts) return "—";
  return stripIntervalTimezone(ts).replace("T", " ").trim();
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
 * Class files use the same +1h interval_start clock normalization as other peak charts.
 */
export function computePeakHourEntries(rows, nativeIntervalMinutes = 60, kind = "volume") {
  if (nativeIntervalMinutes >= 60) {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const clock = utcClockPartsFromInterval(r.interval_start, { kind });
      if (!clock) continue;
      const hourIndex = Math.min(23, Math.max(0, Number(clock.hour) || 0));
      byHour[hourIndex] += r.count_value ?? 0;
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
    const clock = utcClockPartsFromInterval(r.interval_start, { kind });
    if (!clock) continue;
    const mins = (Number(clock.hour) || 0) * 60 + (Number(clock.minute) || 0);
    const idx = Math.min(totalBuckets - 1, Math.max(0, Math.floor(mins / bucketMinutes)));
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
 * Inclusive survey-day grid bounds so leading/trailing missing intervals appear.
 * Charts plot interval *start* times, so the final 11pm–12am hour needs a 23:00 bucket.
 */
export function surveyDayGridBounds(startIso, endIso, intervalMinutes) {
  if (!startIso || !endIso || !intervalMinutes || intervalMinutes <= 0) {
    return { start: startIso || "", end: endIso || "" };
  }
  const startDayMs = utcSurveyDayAnchorMs(startIso);
  const endDayMs = utcSurveyDayAnchorMs(endIso);
  if (startDayMs == null || endDayMs == null) {
    return {
      start: bucketIntervalStart(startIso, intervalMinutes),
      end: bucketIntervalStart(endIso, intervalMinutes),
    };
  }
  const stepMs = intervalMinutes * 60_000;
  const slotsPerDay = Math.max(1, Math.round((24 * 60) / intervalMinutes));
  const lastSlotOffsetMs = (slotsPerDay - 1) * stepMs;
  return {
    start: new Date(startDayMs).toISOString(),
    end: new Date(endDayMs + lastSlotOffsetMs).toISOString(),
  };
}

/**
 * Expand sparse buckets across the full survey-day span so charts keep the same
 * time coverage regardless of the selected interval granularity.
 * Pads to day edges so missing start/end intervals (e.g. 11pm–12am) appear on the x-axis.
 */
export function expandTimeSeriesToIntervalGrid(
  points,
  intervalMinutes,
  spanBounds,
  { includeDate = false, createEmptyPoint, padToSurveyDays = true } = {},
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

  const gridBounds = padToSurveyDays
    ? surveyDayGridBounds(startIso, endIso, intervalMinutes)
    : {
        start: bucketIntervalStart(startIso, intervalMinutes),
        end: bucketIntervalStart(endIso, intervalMinutes),
      };
  const alignedStart = gridBounds.start;
  const alignedEnd = gridBounds.end;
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

export const CHART_MISSING_FILL = { light: "rgba(148,163,184,0.55)", dark: "rgba(148,163,184,0.65)" };
export const CHART_NEGATIVE_FILL = { light: "rgba(220,38,38,0.55)", dark: "rgba(239,68,68,0.65)" };
/** @deprecated use CHART_MISSING_FILL */
export const CHART_NULL_FILL = CHART_MISSING_FILL;

export const HEAT_MISSING_STYLE = {
  light: {
    border: "#64748b",
    text: "#64748b",
    bg: "rgba(148,163,184,0.35)",
    stripe: "rgba(148,163,184,0.35)",
    stripeAlt: "rgba(148,163,184,0.12)",
  },
  dark: {
    border: "#94a3b8",
    text: "#94a3b8",
    bg: "rgba(148,163,184,0.25)",
    stripe: "rgba(148,163,184,0.35)",
    stripeAlt: "rgba(148,163,184,0.08)",
  },
};

export const HEAT_NEGATIVE_STYLE = {
  light: {
    border: "#dc2626",
    text: "#dc2626",
    bg: "rgba(220,38,38,0.2)",
    stripe: "rgba(220,38,38,0.2)",
    stripeAlt: "rgba(220,38,38,0.03)",
  },
  dark: {
    border: "#ef4444",
    text: "#f87171",
    bg: "rgba(239,68,68,0.3)",
    stripe: "rgba(239,68,68,0.3)",
    stripeAlt: "rgba(239,68,68,0.05)",
  },
};

export function missingStripeBackground(dark) {
  const s = HEAT_MISSING_STYLE[dark ? "dark" : "light"];
  return `repeating-linear-gradient(45deg, ${s.stripe} 0px, ${s.stripe} 3px, ${s.stripeAlt} 3px, ${s.stripeAlt} 6px)`;
}

export function negativeStripeBackground(dark) {
  const s = HEAT_NEGATIVE_STYLE[dark ? "dark" : "light"];
  return `repeating-linear-gradient(45deg, ${s.stripe} 0px, ${s.stripe} 3px, ${s.stripeAlt} 3px, ${s.stripeAlt} 6px)`;
}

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
  if (isNull) return d ? CHART_MISSING_FILL.dark : CHART_MISSING_FILL.light;
  if (isNegative) return d ? CHART_NEGATIVE_FILL.dark : CHART_NEGATIVE_FILL.light;
  return color;
}

export function chartBarStroke(isNull, isNegative, d) {
  if (isNull) {
    return {
      stroke: d ? "#94a3b8" : "#64748b",
      strokeWidth: 2,
      strokeDasharray: "4 3",
    };
  }
  if (isNegative) {
    return {
      stroke: d ? "#ef4444" : "#dc2626",
      strokeWidth: 2,
      strokeDasharray: "4 3",
    };
  }
  return {};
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

const FLATLINE_MIN_BASELINE = 10;
const FLATLINE_PRE_WINDOW = 2;

/** Minimum consecutive zero intervals (~1 hour at 15-min granularity). */
function flatlineMinRun(intervalMinutes = 15) {
  return Math.max(2, Math.ceil(60 / Math.max(Number(intervalMinutes) || 15, 1)));
}

/** Detect sustained flat-zero stretches after substantial volume (TRJ approach). */
export function detectFlatlines(points, intervalMinutes = 15) {
  const minRun = flatlineMinRun(intervalMinutes);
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

    const pre = [];
    for (let k = i - 1; k >= 0 && pre.length < FLATLINE_PRE_WINDOW; k--) {
      if (Number.isFinite(points[k].value)) pre.push(points[k].value);
    }
    const preLevel = pre.length ? pre.reduce((sum, value) => sum + value, 0) / pre.length : NaN;

    if (runLen >= minRun && Number.isFinite(preLevel) && preLevel >= FLATLINE_MIN_BASELINE) {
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

/** Interval-to-interval sudden spike/drop detector (same approach as TRJ charts). */
export function detectSuddenEdges(points) {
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

export function detectSuddenShifts(series, intervalMinutes = 15) {
  if (!Array.isArray(series) || series.length < 3) {
    return {
      rises: [],
      drops: [],
      flatlines: [],
      anomalies: [],
      changeSegments: [],
      flatSegments: [],
      data: Array.isArray(series) ? series : [],
    };
  }

  const points = series.map((row, index) => ({
    index,
    label: row.label,
    value: row.count == null ? NaN : Number(row.count),
  }));

  const edgeAnomalies = detectSuddenEdges(points).map((anomaly) => ({
    ...anomaly,
    baseline: Math.round(anomaly.baseline),
    nextLevel: Math.round(anomaly.nextLevel),
    change: Math.round(anomaly.change),
    absChange: Math.round(anomaly.absChange),
    pctChange: Math.round(anomaly.pctChange * 100),
    localNoise: Number(anomaly.localNoise.toFixed(2)),
  }));

  const flatlineRuns = detectFlatlines(points, intervalMinutes).map((flat) => ({
    ...flat,
    baseline: Math.round(flat.baseline),
  }));

  const flatlineAnomalies = flatlineRuns.map((flat) => ({
    type: "flatline",
    index: flat.startIndex,
    label: flat.label,
    baseline: flat.baseline,
    nextLevel: 0,
    change: -flat.baseline,
    absChange: flat.baseline,
    pctChange: 100,
    length: flat.length,
    endIndex: flat.endIndex,
  }));

  const anomalies = [...edgeAnomalies, ...flatlineAnomalies]
    .sort((a, b) => a.index - b.index);

  const rises = edgeAnomalies.filter((item) => item.type === "spike");
  const drops = edgeAnomalies.filter((item) => item.type === "drop");
  const changeSegments = edgeAnomalies
    .filter((anomaly) => anomaly.index > 0)
    .map((anomaly, idx) => ({ ...anomaly, key: `suddenChange${idx}` }));
  const flatSegments = flatlineRuns.map((flat, idx) => ({
    ...flat,
    key: `flatline${idx}`,
  }));

  return {
    rises,
    drops,
    flatlines: flatlineAnomalies,
    anomalies,
    changeSegments,
    flatSegments,
    data: series.map((row, i) => {
      const anomaly = anomalies.find((item) => item.index === i);
      const output = {
        ...row,
        isAnomaly: Boolean(anomaly),
        anomalyType: anomaly?.type || null,
        isMissing: row.count == null,
      };
      for (const segment of changeSegments) {
        const start = Math.max(0, segment.index - 1);
        const end = Math.min(series.length - 1, segment.index);
        if (i >= start && i <= end) {
          output[segment.key] = row.count;
        }
      }
      for (const segment of flatSegments) {
        if (i >= segment.startIndex && i <= segment.endIndex && row.count != null) {
          output[segment.key] = 0;
        }
      }
      return output;
    }),
  };
}

/**
 * Shaded gap bands for missing intervals.
 * Middle gaps: first null → next present tick.
 * Consecutive trailing nulls (2+): last present → final null so the band reads as a
 * filled region after the line ends (not a thin dashed box between two end ticks).
 * A single trailing null is not shaded — it uses the end-interval line marker instead.
 */
export function buildGapSpans(data, labelKey = "label", dataKey = "count") {
  const spans = [];
  let gapStart = null;

  for (let i = 0; i < data.length; i++) {
    const isNull = data[i][dataKey] == null;
    if (isNull && gapStart === null) gapStart = i;
    if (!isNull && gapStart !== null) {
      const x1 = data[gapStart][labelKey];
      const x2 = data[i][labelKey];
      if (x1 !== x2) spans.push({ x1, x2 });
      gapStart = null;
    }
  }

  if (gapStart !== null) {
    const runLen = data.length - gapStart;
    if (runLen > 1) {
      const from = gapStart > 0 ? gapStart - 1 : gapStart;
      spans.push({
        x1: data[from][labelKey],
        x2: data[data.length - 1][labelKey],
      });
    }
  }

  return spans;
}

/** Count consecutive null values from `startIndex` through the end of the series. */
export function countTrailingNullRun(data, startIndex, dataKey = "count") {
  if (!Array.isArray(data) || startIndex < 0 || startIndex >= data.length) return 0;
  let count = 0;
  for (let i = startIndex; i < data.length; i += 1) {
    if (data[i]?.[dataKey] != null) break;
    count += 1;
  }
  return count;
}

/** True when `startIndex` begins a null run that extends to the final interval. */
export function isTrailingNullRun(data, startIndex, dataKey = "count") {
  const runLen = countTrailingNullRun(data, startIndex, dataKey);
  return runLen > 0 && startIndex + runLen >= data.length;
}

/**
 * Horizontal bridge from the last present interval into the first missing slot.
 * Used for middle gaps and for a single trailing end gap only — consecutive trailing
 * missing intervals are shaded instead (see buildGapSpans).
 */
export function buildGapLeadBridgeValues(data, dataKey = "count") {
  if (!Array.isArray(data) || !data.length) return [];
  const bridges = data.map(() => null);
  for (let i = 1; i < data.length; i += 1) {
    const prev = data[i - 1]?.[dataKey];
    const curr = data[i]?.[dataKey];
    if (prev != null && curr == null) {
      if (isTrailingNullRun(data, i, dataKey) && countTrailingNullRun(data, i, dataKey) > 1) {
        continue;
      }
      const y = Number(prev);
      if (Number.isFinite(y)) {
        bridges[i - 1] = y;
        bridges[i] = y;
      }
    }
  }
  return bridges;
}

/**
 * Vertical end marker for a single trailing missing interval only.
 * Consecutive trailing misses are shaded by buildGapSpans — stacking dashed markers
 * on top creates the disconnected-line visual bug.
 */
export function buildTrailingGapMarkers(data, labelKey = "label", dataKey = "count") {
  if (!Array.isArray(data) || !data.length) return [];
  const markers = [];
  for (let i = data.length - 1; i >= 0; i -= 1) {
    if (data[i][dataKey] != null) break;
    markers.push(data[i][labelKey]);
  }
  if (markers.length !== 1) return [];
  return markers;
}

/** Last trailing missing interval label when exactly one end gap exists (line bridge target). */
export function getLastTrailingGapLabel(data, labelKey = "label", dataKey = "count") {
  const markers = buildTrailingGapMarkers(data, labelKey, dataKey);
  return markers.length === 1 ? markers[0] : null;
}

/** All consecutive trailing null labels (for tests / diagnostics; not used for dashed markers). */
export function listTrailingGapLabels(data, labelKey = "label", dataKey = "count") {
  if (!Array.isArray(data) || !data.length) return [];
  const markers = [];
  for (let i = data.length - 1; i >= 0; i -= 1) {
    if (data[i][dataKey] != null) break;
    markers.push(data[i][labelKey]);
  }
  return markers.reverse();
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

/** 12-hour clock label from minutes-from-midnight, e.g. 7:00 AM */
export function fmtClock(minutes) {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  const minute = normalized % 60;
  const suffix = hour < 12 ? "AM" : "PM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

/** Contiguous missing-file spans for ReferenceArea bands on interval charts. */
export function buildMissingFileSpans(data, labelKey = "label", missingKey = "missingFile") {
  const spans = [];
  let start = null;
  for (let i = 0; i < data.length; i++) {
    const miss = Boolean(data[i][missingKey]);
    if (miss && start === null) start = i;
    if (!miss && start !== null) {
      spans.push({ x1: data[start > 0 ? start - 1 : start][labelKey], x2: data[i][labelKey] });
      start = null;
    }
  }
  if (start !== null) {
    spans.push({ x1: data[start > 0 ? start - 1 : start][labelKey], x2: data[data.length - 1][labelKey] });
  }
  return spans;
}

/** UTC clock parts from normalized analytics interval_start. */
export function utcClockPartsFromInterval(iso, { kind = "volume" } = {}) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return {
    dayKey: dt.toISOString().slice(0, 10),
    hour: dt.getUTCHours(),
    minute: dt.getUTCMinutes(),
  };
}

/**
 * Per-day AM/PM period statistics on a 15-minute UTC grid.
 * PHF = peak 60-min volume / (n × busiest sub-hour interval in that hour).
 * For hourly-or-coarser files (no sub-hour detail), PHF is null (not applicable).
 * Movement columns: NT, ST, ET, WT.
 */
export function computeMcDailyStatistics(rows, { intervalMinutes = 15, kind = "volume" } = {}) {
  const nativeSlotMinutes = intervalMinutes >= 60 ? 60 : 15;
  const slotMinutes = nativeSlotMinutes;
  const slotsPerDay = Math.round((24 * 60) / slotMinutes);
  const windowSlots = Math.max(1, Math.round(60 / slotMinutes));

  const BOUND_OF = { N: "NT", S: "ST", E: "ET", W: "WT" };
  const ALL_BOUNDS = ["NT", "ST", "ET", "WT"];
  const PERIODS = [
    { key: "amPeriod", label: "AM Period", note: "12 AM – 12 PM", start: 0, end: 720 },
    { key: "pmPeriod", label: "PM Period", note: "12 PM – 12 AM", start: 720, end: 1440 },
    { key: "amPeak", label: "AM Peak", note: "7 – 9 AM", start: 420, end: 540 },
    { key: "pmPeak", label: "PM Peak", note: "4 – 6 PM", start: 960, end: 1080 },
  ];

  const slotIso = (dayKey, slot) => {
    const minuteOfDay = slot * slotMinutes;
    const hour = Math.floor(minuteOfDay / 60);
    const minute = minuteOfDay % 60;
    return `${dayKey}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;
  };

  const days = new Map();
  for (const r of rows) {
    if (!r.interval_start) continue;
    const clock = utcClockPartsFromInterval(r.interval_start, { kind });
    if (!clock) continue;

    const slotRaw = Math.floor((clock.hour * 60 + clock.minute) / slotMinutes);
    const slot = slotRaw >= slotsPerDay ? slotsPerDay - 1 : slotRaw;
    if (slot < 0) continue;

    let day = days.get(clock.dayKey);
    if (!day) {
      day = {
        slots: { TOTAL: new Array(slotsPerDay).fill(0) },
        present: new Array(slotsPerDay).fill(false),
        missing: new Array(slotsPerDay).fill(false),
        bounds: new Set(),
        labels: new Array(slotsPerDay).fill(null),
        isos: new Array(slotsPerDay).fill(null),
      };
      days.set(clock.dayKey, day);
    }

    const bucketIso = slotIso(clock.dayKey, slot);
    day.present[slot] = true;
    day.slots.TOTAL[slot] += r.count_value ?? 0;
    day.labels[slot] = fmtIntervalLabel(bucketIso, { intervalMinutes: slotMinutes });
    day.isos[slot] = bucketIso;

    const bound = BOUND_OF[String(r.movement || "").trim().toUpperCase()[0]];
    if (bound) {
      if (!day.slots[bound]) day.slots[bound] = new Array(slotsPerDay).fill(0);
      day.slots[bound][slot] += r.count_value ?? 0;
      day.bounds.add(bound);
    }
  }

  const computeCol = (arr, startSlot, endSlot, labels) => {
    let volume = 0;
    for (let s = startSlot; s < endSlot; s++) volume += arr[s];
    const nativeSlots = Math.max(1, Math.round(nativeSlotMinutes / slotMinutes));
    const useAlignedStarts = nativeSlotMinutes >= 60;
    const firstStart = useAlignedStarts
      ? Math.ceil(startSlot / nativeSlots) * nativeSlots
      : startSlot;
    const startStep = useAlignedStarts ? nativeSlots : 1;
    let bestSum = -1;
    let bestStart = -1;
    for (let s = firstStart; s + windowSlots <= endSlot; s += startStep) {
      let sum = 0;
      for (let i = 0; i < windowSlots; i += 1) {
        sum += arr[s + i] ?? 0;
      }
      if (sum > bestSum) { bestSum = sum; bestStart = s; }
    }
    if (bestStart < 0 || bestSum <= 0) {
      return { volume, peakHour: null, peakVolume: bestStart < 0 ? null : 0, peakStart: null, phf: null };
    }
    let peakSubHour = 0;
    for (let i = 0; i < windowSlots; i += 1) {
      peakSubHour = Math.max(peakSubHour, arr[bestStart + i] ?? 0);
    }
    const peakLabel = labels[bestStart] || fmtMinuteOfDay(bestStart * slotMinutes);
    const subHourFactor = nativeSlotMinutes < 60 && 60 % nativeSlotMinutes === 0
      ? 60 / nativeSlotMinutes
      : null;
    const phf = subHourFactor && peakSubHour > 0
      ? Number((bestSum / (subHourFactor * peakSubHour)).toFixed(3))
      : null;
    return {
      volume,
      peakHour: peakLabel,
      peakVolume: bestSum,
      peakStart: bestStart,
      phf,
    };
  };

  const startSlotOf = (minutes) => minutes / slotMinutes;
  const endSlotOf = (minutes) => minutes / slotMinutes;

  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dayKey, day]) => {
      const dirs = ALL_BOUNDS.filter((b) => day.bounds.has(b));
      const cols = [...dirs, "TOTAL"];
      const blocks = PERIODS.map((p) => {
        const startSlot = startSlotOf(p.start);
        const endSlot = endSlotOf(p.end);
        let covered = false;
        for (let s = startSlot; s < endSlot && !covered; s++) covered = day.present[s];
        const colData = {};
        for (const c of cols) {
          colData[c] = covered
            ? computeCol(day.slots[c], startSlot, endSlot, day.labels)
            : null;
        }
        return { key: p.key, label: p.label, note: p.note, covered, cols: colData, startSlot, endSlot };
      });

      const byKey = Object.fromEntries(blocks.map((b) => [b.key, b]));
      const winStart = {
        amPeriod: byKey.amPeriod.cols.TOTAL?.peakStart ?? null,
        pmPeriod: byKey.pmPeriod.cols.TOTAL?.peakStart ?? null,
        amPeak: byKey.amPeak.cols.TOTAL?.peakStart ?? null,
        pmPeak: byKey.pmPeak.cols.TOTAL?.peakStart ?? null,
      };
      const inWindow = (slot, start) => start != null && slot >= start && slot < start + windowSlots;
      const inFixedBlock = (slot, blockKey) => {
        const blk = byKey[blockKey];
        return blk ? slot >= blk.startSlot && slot < blk.endSlot : false;
      };
      const WIN_KEYS = ["amPeriod", "pmPeriod", "amPeak", "pmPeak"];
      const slotInWin = (slot, key) => {
        if (key === "amPeak" || key === "pmPeak") return inFixedBlock(slot, key);
        return inWindow(slot, winStart[key]);
      };
      const intervals = [];
      for (let s = 0; s < slotsPerDay; s++) {
        const iso = day.isos[s] || slotIso(dayKey, s);
        intervals.push({
          slot: s,
          label: day.labels[s] || fmtIntervalLabel(iso, { intervalMinutes: slotMinutes }),
          total: day.slots.TOTAL[s],
          wins: WIN_KEYS.filter((k) => slotInWin(s, k)),
          missingFile: day.missing[s],
        });
      }
      const peakOf = (blk) => {
        const t = blk.cols.TOTAL;
        return t?.peakStart != null ? { hour: t.peakHour, vol: t.peakVolume } : null;
      };
      const peaks = {
        amPeriod: peakOf(byKey.amPeriod),
        pmPeriod: peakOf(byKey.pmPeriod),
        amPeak: peakOf(byKey.amPeak),
        pmPeak: peakOf(byKey.pmPeak),
      };

      const dailyTotal = day.slots.TOTAL.reduce((a, v) => a + v, 0);
      const [y, mo, dd] = dayKey.split("-").map(Number);
      const dateObj = new Date(Date.UTC(y, mo - 1, dd, 12));
      const label = dateObj.toLocaleDateString("en-US", {
        weekday: "short", month: "short", day: "numeric", year: "numeric",
      });
      const shortLabel = `${mo}/${dd} ${dateObj.toLocaleDateString("en-US", { weekday: "short" })}`;
      const missingCount = day.missing.reduce((a, v) => a + (v ? 1 : 0), 0);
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
        slotMinutes,
        nativeSlotMinutes,
        windowSlots,
      };
    });
}

function parseIntervalMs(ts) {
  const match = String(ts || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return NaN;
  const [, year, month, day, hour, minute, second = "0"] = match;
  return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
}

function intervalIsoFromMs(ms) {
  return new Date(ms).toISOString().slice(0, 19);
}

/** Parse backend validation interval label into an ISO interval_start key. */
export function validationIntervalIso(label, dateKeys = []) {
  const text = String(label || "").trim();
  if (!text) return null;

  const fullMatch = text.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  if (fullMatch) {
    const [, month, day, year, hour, minute] = fullMatch;
    const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
    return Number.isFinite(ms) ? intervalIsoFromMs(ms) : null;
  }

  const clockMatch = text.match(/^(\d{1,2}):(\d{2})$/);
  if (!clockMatch || !dateKeys.length) return null;
  const hour = Number(clockMatch[1]);
  const minute = Number(clockMatch[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return dateKeys.map((dayKey) => {
    const [year, month, day] = String(dayKey).split("-");
    const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), hour, minute);
    return Number.isFinite(ms) ? intervalIsoFromMs(ms) : null;
  }).filter(Boolean);
}

export function coverageSlotMinutesFromRows(rows) {
  const timestamps = (rows || [])
    .map((row) => row?.interval_start)
    .filter(Boolean)
    .sort();
  if (timestamps.length < 2) {
    const payloadInterval = Number(rows?.[0]?.payload?.source_headers?.interval_minutes);
    if (Number.isFinite(payloadInterval) && payloadInterval > 0) {
      return payloadInterval >= 60 ? 60 : 15;
    }
    return 60;
  }
  let minDiff = Infinity;
  for (let i = 1; i < timestamps.length; i += 1) {
    const diff = (+new Date(timestamps[i]) - +new Date(timestamps[i - 1])) / 60_000;
    if (diff > 0) minDiff = Math.min(minDiff, diff);
  }
  const rounded = minDiff === Infinity ? 60 : Math.max(1, Math.round(minDiff));
  return rounded >= 60 ? 60 : 15;
}

function coverageDateKeysFromRows(rows) {
  const keys = new Set();
  for (const row of rows || []) {
    const match = String(row?.interval_start || "").match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) keys.add(match[1]);
  }
  return [...keys].sort();
}

export function fillMissingQuarterHours(sortedEntries, missingFileKeys) {
  if (sortedEntries.length < 2) return sortedEntries;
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
  for (let ms = startMs; ms <= endMs; ms += 15 * 60 * 1000) {
    const ts = intervalIsoFromMs(ms);
    const count = byTs.has(ts)
      ? byTs.get(ts)
      : (missingFileKeys?.has(ts) ? null : 0);
    filled.push([ts, count]);
  }
  return filled;
}

export function coverageSlotColor(slot, d) {
  const heatLow = d ? "rgba(51,65,85,0.45)" : "rgba(226,232,240,0.8)";
  if (!slot) return heatLow;
  if (slot.status === "missing_data" || slot.status === "missing_timestamp") {
    return d ? "#ef4444" : "#dc2626";
  }
  return d ? "#22c55e" : "#16a34a";
}

const COVERAGE_STATUS_LABELS = {
  present: "With data",
  missing_data: "Missing data",
  missing_timestamp: "Missing timestamp",
};

/** Human-readable hover text for one interval-coverage cell. */
export function formatCoverageSlotTooltip(slot, dayLabel, slotIndexMinutes = 0, slotMinutes = 15) {
  const startClock = fmtClock(slotIndexMinutes);
  const endClock = fmtClock(slotIndexMinutes + slotMinutes);
  const header = `${dayLabel} · ${startClock} – ${endClock}`;

  if (!slot) {
    return {
      title: header,
      status: "Outside collection window",
      detail: "No intervals are tracked for this time on this day.",
    };
  }

  const statusLabel = COVERAGE_STATUS_LABELS[slot.status] || slot.status;
  const intervalLine = slot.ts ? `Interval: ${fmtTs(slot.ts)} UTC` : null;

  if (slot.status === "present") {
    const count = Number(slot.count) || 0;
    return {
      title: header,
      status: statusLabel,
      detail: count === 0
        ? `Count is 0 — interval is recorded in the file/database (not a gap).`
        : `Total count: ${count.toLocaleString()} vehicles in this ${slotMinutes}-minute window.`,
      meta: intervalLine,
    };
  }
  if (slot.status === "missing_timestamp") {
    return {
      title: header,
      status: "Missing data",
      detail: "No interval_start row exists for this hour in the full survey day (00:00–23:00).",
      meta: intervalLine,
    };
  }
  if (slot.status === "missing_data") {
    if (slot.missingLanes?.length) {
      const laneLabel = slot.missingLanes.map((lane) => `Lane ${lane}`).join(", ");
      return {
        title: header,
        status: statusLabel,
        detail: `Expected lane data is missing at this interval (${laneLabel}).`,
        meta: intervalLine,
      };
    }
    return {
      title: header,
      status: statusLabel,
      detail: "A row exists for this timestamp but count_value is null. Re-upload or fix the saved row.",
      meta: intervalLine,
    };
  }

  return {
    title: header,
    status: statusLabel,
    detail: slot.count != null ? `Count: ${Number(slot.count).toLocaleString()}` : null,
    meta: intervalLine,
  };
}

function laneFromCoverageRow(row, kind) {
  const normalizedKind = String(kind || "volume").toLowerCase();
  if (normalizedKind === "class") return mcClassDirectionFromRow(row);
  const lane = row?.lane;
  return lane != null && lane !== "" ? Number(lane) : null;
}

function expectedLanesFromRows(rows, kind = "volume") {
  const allLanes = new Set();
  for (const row of rows) {
    const lane = laneFromCoverageRow(row, kind);
    if (lane != null && Number.isFinite(lane)) allLanes.add(lane);
  }
  if (!allLanes.size) return [];
  const normalizedKind = String(kind || "volume").toLowerCase();
  if (normalizedKind === "class" && allLanes.has(1) && allLanes.has(2)) {
    return [1, 2];
  }
  return [...allLanes].sort((a, b) => a - b);
}

function aggregateCoverageByTimestamp(rows, kind = "volume") {
  const expectedLanes = expectedLanesFromRows(rows, kind);
  const byTs = new Map();
  for (const r of rows) {
    if (!r.interval_start) continue;
    const ms = parseIntervalMs(r.interval_start);
    if (!Number.isFinite(ms)) continue;
    const ts = intervalIsoFromMs(ms);
    const entry = byTs.get(ts) || { sum: 0, hasNull: false, presentLanes: new Set() };
    const lane = laneFromCoverageRow(r, kind);
    if (lane != null && Number.isFinite(lane)) entry.presentLanes.add(lane);
    if (r.count_value == null) {
      entry.hasNull = true;
    } else {
      const numeric = Number(r.count_value);
      if (Number.isFinite(numeric)) entry.sum += numeric;
    }
    byTs.set(ts, entry);
  }
  return { byTs, expectedLanes };
}

function fillCoverageDayGrid(dayKey, coverageAgg, slotMinutes, slotsPerDay) {
  const { byTs, expectedLanes } = coverageAgg;
  const [year, month, day] = dayKey.split("-").map(Number);
  const dayStartMs = Date.UTC(year, month - 1, day, 0, 0, 0);
  const stepMs = slotMinutes * 60 * 1000;
  const filled = [];

  for (let slotIndex = 0; slotIndex < slotsPerDay; slotIndex += 1) {
    const ms = dayStartMs + slotIndex * stepMs;
    const ts = intervalIsoFromMs(ms);
    const entry = byTs.get(ts);
    if (!entry) {
      filled.push({ ts, status: "missing_timestamp", count: null, missingLanes: [] });
      continue;
    }
    const missingLanes = expectedLanes.length
      ? expectedLanes.filter((lane) => !entry.presentLanes.has(lane))
      : [];
    if (missingLanes.length > 0 || entry.hasNull) {
      filled.push({
        ts,
        status: "missing_data",
        count: entry.hasNull ? null : entry.sum,
        missingLanes,
      });
      continue;
    }
    filled.push({ ts, status: "present", count: entry.sum, missingLanes: [] });
  }
  return filled;
}

function fillCoverageTimeline(coverageAgg, dayKeys = [], slotMinutes = 15) {
  if (!dayKeys.length) return null;
  const slotsPerDay = Math.max(1, Math.round(1440 / slotMinutes));
  const filled = [];
  for (const dayKey of dayKeys) {
    filled.push(...fillCoverageDayGrid(dayKey, coverageAgg, slotMinutes, slotsPerDay));
  }
  return filled.length ? filled : null;
}

/**
 * Interval coverage timeline aligned to native file interval (15-min or hourly).
 */
export function computeIntervalCoverageTimeline(
  rows,
  _missingFileKeys = new Set(),
  { days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], slotMinutes: slotMinutesOverride, kind = "volume" } = {},
) {
  const slotMinutes = slotMinutesOverride ?? coverageSlotMinutesFromRows(rows);
  const slotsPerDay = Math.max(1, Math.round(1440 / slotMinutes));
  const coverageAgg = aggregateCoverageByTimestamp(rows, kind);
  const dayKeys = coverageDateKeysFromRows(rows);
  const filled = fillCoverageTimeline(coverageAgg, dayKeys, slotMinutes);
  if (!filled?.length) return null;

  const byDay = new Map();
  let present = 0;
  let missingData = 0;
  let missingTimestamp = 0;

  for (const slotEntry of filled) {
    const { ts, status, count } = slotEntry;
    const match = String(ts).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!match) continue;
    const [, year, month, day, hourRaw, minuteRaw] = match;
    const dayKey = `${year}-${month}-${day}`;
    if (!byDay.has(dayKey)) {
      const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
      byDay.set(dayKey, {
        key: dayKey,
        label: `${days[date.getUTCDay()]} ${Number(month)}/${Number(day)}`,
        slots: new Array(slotsPerDay).fill(null),
        present: 0,
        missingData: 0,
        missingTimestamp: 0,
        volume: 0,
      });
    }
    const bucket = byDay.get(dayKey);
    const slotIndex = Math.min(
      slotsPerDay - 1,
      Math.floor((Number(hourRaw) * 60 + Number(minuteRaw)) / slotMinutes),
    );
    if (status === "present") {
      present++;
      bucket.present++;
      bucket.volume += count || 0;
    } else if (status === "missing_data") {
      missingData++;
      bucket.missingData++;
    } else if (status === "missing_timestamp") {
      missingTimestamp++;
      bucket.missingTimestamp++;
    }
    bucket.slots[slotIndex] = { status, count, ts, missingLanes: slotEntry.missingLanes || [] };
  }

  const rowsOut = [...byDay.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((dayRow) => {
      const tracked = dayRow.present + dayRow.missingData + dayRow.missingTimestamp;
      return { ...dayRow, coverage: tracked ? Math.round((dayRow.present / tracked) * 100) : 0 };
    });
  const tracked = present + missingData + missingTimestamp;
  return {
    rows: rowsOut,
    present,
    missingData,
    missingTimestamp,
    coverage: tracked ? Math.round((present / tracked) * 100) : 0,
    slotMinutes,
    slotsPerDay,
  };
}

/**
 * Issue-breakdown rows derived from interval-coverage slots (same rules as the heatmap).
 */
export function buildCoverageIssueRows(coverageTimeline, qualityRows = [], kind = "volume") {
  const empty = { missingDataRows: [] };
  if (!coverageTimeline?.rows?.length) return empty;

  const nullRowsByTs = new Map();
  for (const row of qualityRows) {
    if (row.count_value != null || !row.interval_start) continue;
    const ts = stripIntervalTimezone(row.interval_start);
    if (!nullRowsByTs.has(ts)) nullRowsByTs.set(ts, []);
    nullRowsByTs.get(ts).push({ lane: row.lane ?? laneFromCoverageRow(row, kind) });
  }

  const missingDataRows = [];
  const seenData = new Set();

  for (const day of coverageTimeline.rows) {
    for (const slot of day.slots) {
      if (!slot || slot.status === "present") continue;
      if (slot.status === "missing_timestamp") {
        const key = slot.ts;
        if (seenData.has(key)) continue;
        seenData.add(key);
        missingDataRows.push({ timestamp: slot.ts, lane: null, missingTimestamp: true });
        continue;
      }
      if (slot.status === "missing_data") {
        if (slot.missingLanes?.length) {
          for (const lane of slot.missingLanes) {
            const key = `${slot.ts}|${lane}`;
            if (seenData.has(key)) continue;
            seenData.add(key);
            missingDataRows.push({
              timestamp: slot.ts,
              lane,
              badge: { label: "Missing lane" },
            });
          }
          continue;
        }
        const nullRows = nullRowsByTs.get(slot.ts);
        if (nullRows?.length) {
          for (const detail of nullRows) {
            const key = `${slot.ts}|${detail.lane ?? ""}`;
            if (seenData.has(key)) continue;
            seenData.add(key);
            missingDataRows.push({
              timestamp: slot.ts,
              lane: detail.lane ?? null,
              badge: { label: "Null count" },
            });
          }
        } else {
          const key = slot.ts;
          if (seenData.has(key)) continue;
          seenData.add(key);
          missingDataRows.push({ timestamp: slot.ts, lane: null });
        }
      }
    }
  }

  return { missingDataRows };
}

export function buildMissingIntervalKeys(validationReport, rawRows = []) {
  const keys = new Set();
  if (!validationReport || typeof validationReport !== "object") return keys;
  const dateKeys = coverageDateKeysFromRows(rawRows);
  const details = validationReport.details && typeof validationReport.details === "object"
    ? validationReport.details
    : {};
  const labels = [];
  if (Array.isArray(details.missing_interval_timestamps)) {
    labels.push(...details.missing_interval_timestamps);
  }
  if (Array.isArray(details.gap_ranges)) {
    for (const gap of details.gap_ranges) {
      if (gap?.start) labels.push(gap.start);
      if (gap?.interval) labels.push(gap.interval);
    }
  }
  const messages = Array.isArray(validationReport.messages) ? validationReport.messages : [];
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
  for (const label of labels) {
    const parsed = validationIntervalIso(label, dateKeys);
    if (Array.isArray(parsed)) {
      parsed.forEach((iso) => keys.add(iso));
    } else if (parsed) {
      keys.add(parsed);
    }
  }
  return keys;
}

/** Expand validation missing labels into display rows for issue breakdown. */
export function expandMissingIntervalDetailRows(labels, rawRows = [], gapRanges = []) {
  const dateKeys = coverageDateKeysFromRows(rawRows);
  const rows = [];
  const seen = new Set();
  const missingTimestamps = new Set();

  const normalizeTimestampKey = (timestamp) => {
    const match = String(timestamp || "").match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/);
    return match ? match[1] : String(timestamp || "").trim();
  };

  const pushRow = (timestamp, badgeLabel) => {
    const key = `${normalizeTimestampKey(timestamp)}|${badgeLabel}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({
      timestamp,
      movement: null,
      lane: null,
      badge: { label: badgeLabel },
    });
  };

  for (const label of labels || []) {
    const text = String(label || "").trim();
    if (!text) continue;
    const parsed = validationIntervalIso(text, dateKeys);
    if (Array.isArray(parsed)) {
      parsed.forEach((iso) => {
        missingTimestamps.add(normalizeTimestampKey(iso));
        pushRow(iso, "Missing interval");
      });
    } else if (parsed) {
      missingTimestamps.add(normalizeTimestampKey(parsed));
      pushRow(parsed, "Missing interval");
    } else {
      pushRow(text, "Missing interval");
    }
  }

  for (const gap of gapRanges || []) {
    const start = String(gap?.start || "").trim();
    const end = String(gap?.end || "").trim();
    if (!start) continue;
    const badgeLabel = end ? `Gap ${start}–${end}` : "Gap range";
    const parsed = validationIntervalIso(start, dateKeys);
    const candidates = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : [start]);
    for (const timestamp of candidates) {
      if (missingTimestamps.has(normalizeTimestampKey(timestamp))) continue;
      pushRow(timestamp, badgeLabel);
    }
  }

  return rows;
}

const EMPTY_SOURCE_QUALITY = {
  duplicateTimestamps: [],
  missingTimestampRows: [],
  missingDataRows: [],
};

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

function isValidClassDateToken(token) {
  const value = String(token || "").trim();
  if (!/^\d{6}$/.test(value)) return false;
  const year = 2000 + Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function isValidClassTimeToken(token) {
  const value = String(token || "").trim();
  if (!/^\d{4}$/.test(value)) return false;
  if (value === "2400") return true;
  const hour = Number(value.slice(0, 2));
  const minute = Number(value.slice(2));
  return Number.isFinite(hour) && Number.isFinite(minute) && minute === 0 && hour <= 23;
}

function isValidVolumeDateToken(token) {
  const value = String(token || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function isValidVolumeTimeToken(token) {
  const value = String(token || "").trim();
  if (!/^\d{2}:\d{2}$/.test(value)) return false;
  const [hour, minute] = value.split(":").map(Number);
  return Number.isFinite(hour) && Number.isFinite(minute) && hour <= 23 && minute <= 59;
}

function classTokensToIso(dateToken, timeToken) {
  if (!isValidClassDateToken(dateToken) || !isValidClassTimeToken(timeToken)) return null;
  const year = 2000 + Number(dateToken.slice(0, 2));
  const month = dateToken.slice(2, 4);
  const day = dateToken.slice(4, 6);
  if (timeToken === "2400") return `${year}-${month}-${day}T00:00:00`;
  return `${year}-${month}-${day}T${timeToken.slice(0, 2)}:${timeToken.slice(2)}:00`;
}

function volumeTokensToIso(dateToken, timeToken) {
  if (!isValidVolumeDateToken(dateToken) || !isValidVolumeTimeToken(timeToken)) return null;
  return `${dateToken.trim()}T${timeToken.trim()}:00`;
}

function hasNumericCountContent(...tokens) {
  return tokens.some((token) => {
    const value = String(token ?? "").trim();
    return value !== "" && /^-?\d+$/.test(value);
  });
}

function countsSectionEmpty(countPart) {
  const tokens = String(countPart || "").trim().split(/\s+/).filter(Boolean);
  return tokens.length === 0;
}

function classSourceTimestampLabel(dateToken, timeToken) {
  return `${String(dateToken || "").trim()} ${String(timeToken || "").trim()}`.trim();
}

function extractDuplicateTimestampsFromValidationReport(validationReport) {
  const messages = Array.isArray(validationReport?.messages) ? validationReport.messages : [];
  const duplicates = [];
  const seen = new Set();

  for (const item of messages) {
    const msg = String(item?.message || "").trim();
    if (!msg || !msg.toLowerCase().includes("duplicate")) continue;
    if (/key\(s\) were detected/i.test(msg)) continue;

    const timestampMatches = msg.match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/g) || [];
    const classMatch = msg.match(/(\d{6})\s+(\d{4})/);
    const dirMatch = msg.match(/direction\s+(\d+)/i);

    if (timestampMatches.length > 0) {
      for (const ts of timestampMatches) {
        const normalized = ts.replace(" ", "T");
        if (seen.has(normalized)) continue;
        seen.add(normalized);
        duplicates.push({ timestamp: normalized, label: normalized, movement: null, lane: null });
      }
      continue;
    }

    if (classMatch) {
      const direction = dirMatch ? Number(dirMatch[1]) : null;
      const label = classSourceTimestampLabel(classMatch[1], classMatch[2]);
      const dedupeKey = `${label}|${direction ?? ""}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      duplicates.push({
        timestamp: classTokensToIso(classMatch[1], classMatch[2]),
        label,
        movement: null,
        lane: direction,
      });
    }
  }

  return duplicates;
}

function parseClassRawTextQuality(rawText) {
  const duplicateTimestamps = [];
  const missingTimestampRows = [];
  const missingDataRows = [];
  const seenKeys = new Set();

  for (const line of String(rawText || "").split(/\r?\n/)) {
    const stripped = line.trim();
    if (!stripped || stripped.startsWith("*")) continue;

    const candidate = stripped.match(/^(\S+)\s+(\S+)\s+([12])(?:\s+(.*))?$/);
    if (!candidate) continue;

    const dateToken = candidate[1];
    const timeToken = candidate[2];
    const direction = candidate[3];
    const countPart = candidate[4] || "";
    const dateValid = isValidClassDateToken(dateToken);
    const timeValid = isValidClassTimeToken(timeToken);
    const hasCounts = !countsSectionEmpty(countPart);
    const timestampLabel = classSourceTimestampLabel(dateToken, timeToken);

    if (!dateValid || !timeValid) {
      if (hasCounts) {
        missingTimestampRows.push({
          timestamp: null,
          label: timestampLabel,
          movement: null,
          lane: Number(direction),
        });
      }
      continue;
    }

    if (!hasCounts) {
      missingDataRows.push({
        timestamp: classTokensToIso(dateToken, timeToken),
        label: timestampLabel,
        movement: null,
        lane: Number(direction),
        badge: { label: "Missing count" },
      });
      continue;
    }

    const dupKey = `${dateToken}|${timeToken}|${direction}`;
    if (seenKeys.has(dupKey)) {
      duplicateTimestamps.push({
        timestamp: classTokensToIso(dateToken, timeToken),
        label: timestampLabel,
        movement: null,
        lane: Number(direction),
      });
    } else {
      seenKeys.add(dupKey);
    }
  }

  return { duplicateTimestamps, missingTimestampRows, missingDataRows };
}

function parseVolumeRawTextQuality(rawText) {
  const duplicateTimestamps = [];
  const missingTimestampRows = [];
  const missingDataRows = [];
  const seenKeys = new Set();

  for (const line of String(rawText || "").split(/\r?\n/)) {
    const stripped = line.trim();
    if (!stripped || stripped.startsWith("*") || !/^\d/.test(stripped)) continue;

    const candidate = stripped.match(/^([^,]*),([^,]*),\s*([^,]*),\s*(.*)$/);
    if (!candidate) continue;

    const dateToken = candidate[1].trim();
    const timeToken = candidate[2].trim();
    const aToken = candidate[3].trim();
    const bToken = candidate[4].trim();
    const dateValid = isValidVolumeDateToken(dateToken);
    const timeValid = isValidVolumeTimeToken(timeToken);
    const hasCounts = hasNumericCountContent(aToken, bToken);
    const label = `${dateToken || "—"},${timeToken || "—"}`;

    if (!dateValid || !timeValid) {
      if (hasCounts) {
        missingTimestampRows.push({
          timestamp: null,
          label,
          movement: null,
          lane: null,
        });
      }
      continue;
    }

    if (!hasCounts) {
      missingDataRows.push({
        timestamp: volumeTokensToIso(dateToken, timeToken),
        label,
        movement: null,
        lane: null,
        badge: { label: "Missing count" },
      });
      continue;
    }

    const iso = volumeTokensToIso(dateToken, timeToken);
    if (seenKeys.has(iso)) {
      duplicateTimestamps.push({
        timestamp: iso,
        label: iso.replace("T", " "),
        movement: null,
        lane: null,
      });
    } else {
      seenKeys.add(iso);
    }
  }

  return { duplicateTimestamps, missingTimestampRows, missingDataRows };
}

/** Parse MetroCount source text from dim_job_trans.payload.raw_text for row-level quality issues. */
export function parseMcRawTextQualityIssues(rawText, kind = "volume") {
  if (!rawText || typeof rawText !== "string") return { ...EMPTY_SOURCE_QUALITY };
  const normalizedKind = String(kind || "volume").toLowerCase();
  if (normalizedKind === "class") return parseClassRawTextQuality(rawText);
  return parseVolumeRawTextQuality(rawText);
}

function duplicateTimestampRowKey(row) {
  return `${row.label || row.timestamp || ""}|${row.lane ?? ""}`;
}

/** Combine raw_text parsing with validation report duplicate messages. */
export function parseMcSourceQualityIssues(rawText, kind = "volume", validationReport = null) {
  const fromRaw = parseMcRawTextQualityIssues(rawText, kind);
  const fromMessages = extractDuplicateTimestampsFromValidationReport(validationReport);
  return {
    duplicateTimestamps: mergeQualityDetailRows(
      fromRaw.duplicateTimestamps,
      fromMessages,
      duplicateTimestampRowKey,
    ),
    missingTimestampRows: fromRaw.missingTimestampRows,
    missingDataRows: fromRaw.missingDataRows,
  };
}

export function formatMcQualityRowLabel(row) {
  if (row?.label) return row.label;
  if (row?.timestamp) return fmtTs(row.timestamp);
  return "—";
}
