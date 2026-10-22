/** Shared 15m / 1h / Daily / custom interval filter used by BT, TRJ, and MetroCount. */

export const ANALYTICS_INTERVAL_PRESETS = [
  { label: "15m", value: "15m", minutes: 15, hint: "15 minutes" },
  { label: "1h", value: "1h", minutes: 60, hint: "1 hour" },
  { label: "Daily", value: "24h", minutes: 1440, hint: "24 hours / 1 day" },
];

export const INTERVAL_PRESET_MINUTES = {
  "15m": 15,
  "1h": 60,
  "24h": 24 * 60,
};

/** Hard cap for typed custom intervals (one day). */
export const MAX_CUSTOM_INTERVAL_MINUTES = 1440;

export function clampCustomIntervalMinutes(minutes, minMinutes = 1) {
  const min = Math.max(1, Number(minMinutes) || 1);
  const n = Number(minutes);
  if (!Number.isFinite(n) || n <= 0) return min;
  return Math.min(MAX_CUSTOM_INTERVAL_MINUTES, Math.max(min, n));
}

/**
 * True when a typed custom interval is shorter than the data's own interval.
 * Empty and non-numeric values are a separate invalid state.
 */
export function isCustomIntervalBelowNativeMinimum(value, unit = "min", minMinutes = 15) {
  if (value === "" || value == null) return false;
  const n = Number(value);
  if (!Number.isFinite(n)) return false;
  const mins = String(unit || "min").toLowerCase() === "hr" ? n * 60 : n;
  const min = Math.max(1, Number(minMinutes) || 1);
  return mins < min;
}

/**
 * Sanitize the custom interval text field.
 * Empty stays empty so digits can be deleted; non-digits are rejected (null).
 */
export function sanitizeCustomIntervalInput(raw, { max = MAX_CUSTOM_INTERVAL_MINUTES } = {}) {
  const text = String(raw ?? "").trim();
  if (text === "") return "";
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  return Math.min(Math.max(0, max), n);
}

/** Parse legacy/disallowed preset keys still stored in session state. */
export const LEGACY_INTERVAL_PRESET_MINUTES = {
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

export function parseIntervalMinutes(value, fallback = 15) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return fallback;
  if (LEGACY_INTERVAL_PRESET_MINUTES[raw] != null) return LEGACY_INTERVAL_PRESET_MINUTES[raw];
  const custom = raw.match(/^custom:(\d+)$/);
  if (custom) {
    const n = Number(custom[1]);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.min(MAX_CUSTOM_INTERVAL_MINUTES, Math.max(1, n));
  }
  return fallback;
}

export function intervalMinutesToPreset(minutes) {
  const mins = clampCustomIntervalMinutes(Number(minutes) || 15, 1);
  const preset = Object.entries(INTERVAL_PRESET_MINUTES).find(([, value]) => value === mins);
  return preset?.[0] ?? `custom:${mins}`;
}

export function nearestAllowedIntervalMinutes(value, minIntervalMinutes = 1) {
  const min = Math.max(1, Number(minIntervalMinutes) || 1);
  const parsed = parseIntervalMinutes(value, min);
  const raw = String(value || "").trim().toLowerCase();

  if (raw.startsWith("custom:")) {
    return intervalMinutesToPreset(clampCustomIntervalMinutes(parsed || min, min));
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
    return intervalMinutesToPreset(clampCustomIntervalMinutes(parsed, min));
  }

  return allowedPresets[0]?.[0] ?? intervalMinutesToPreset(clampCustomIntervalMinutes(min, min));
}

export function allowedIntervalPresets(minIntervalMinutes = 1) {
  const min = Math.max(1, Number(minIntervalMinutes) || 1);
  return ANALYTICS_INTERVAL_PRESETS.filter((opt) => opt.minutes >= min);
}

export function isCustomIntervalValue(value) {
  return String(value || "").trim().toLowerCase().startsWith("custom:");
}

export function intervalFilterActive(timeInterval, minIntervalMinutes = 15) {
  if (timeInterval == null || timeInterval === "") return false;
  const min = Math.max(1, Number(minIntervalMinutes) || 15);
  return parseIntervalMinutes(timeInterval, min) !== min;
}

export function intervalFilterBadge(timeInterval, minIntervalMinutes = 15) {
  const mins = parseIntervalMinutes(timeInterval, minIntervalMinutes);
  if (mins >= 1440 && mins % 1440 === 0) {
    const days = mins / 1440;
    return days === 1 ? "Daily" : `${days}d`;
  }
  if (mins >= 60 && mins % 60 === 0) return `${mins / 60}h`;
  return `${mins}m`;
}

/** Parse BT interval label (M/D/YYYY H:mm) to UTC ms. */
export function parseBtIntervalMs(label) {
  const text = String(label || "").trim();
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/);
  if (!match) return NaN;
  const [, month, day, year, hour, minute] = match;
  return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
}

export function formatBtIntervalLabel(ms) {
  if (!Number.isFinite(ms)) return "";
  const dt = new Date(ms);
  const month = dt.getUTCMonth() + 1;
  const day = dt.getUTCDate();
  const year = dt.getUTCFullYear();
  const hour = dt.getUTCHours();
  const minute = String(dt.getUTCMinutes()).padStart(2, "0");
  return `${month}/${day}/${year} ${hour}:${minute}`;
}

export function bucketBtIntervalMs(ms, minutes) {
  if (!Number.isFinite(ms) || minutes <= 0) return ms;
  if (minutes >= 1440) {
    const dt = new Date(ms);
    return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
  }
  const step = minutes * 60 * 1000;
  return Math.floor(ms / step) * step;
}

/**
 * Aggregate parallel BT interval value arrays into coarser buckets.
 * Chosen minutes are floored to native so we never split a source interval.
 */
export function aggregateBtIntervalSeries(intervals, valueArrays = [], chosenMinutes, nativeMinutes = 15) {
  const native = Math.max(1, Number(nativeMinutes) || 15);
  const minutes = Math.max(Number(chosenMinutes) || native, native);
  const labels = intervals || [];
  const series = Array.isArray(valueArrays) ? valueArrays : [];
  if (!labels.length || minutes <= native) {
    return { intervals: labels, valueArrays: series };
  }

  const buckets = new Map();
  const nSeries = series.length;
  for (let i = 0; i < labels.length; i += 1) {
    const ms = parseBtIntervalMs(labels[i]);
    if (!Number.isFinite(ms)) continue;
    const bucket = bucketBtIntervalMs(ms, minutes);
    if (!buckets.has(bucket)) {
      buckets.set(bucket, {
        label: formatBtIntervalLabel(bucket),
        sums: Array.from({ length: nSeries }, () => 0),
      });
    }
    const entry = buckets.get(bucket);
    for (let s = 0; s < nSeries; s += 1) {
      entry.sums[s] += Number(series[s]?.[i]) || 0;
    }
  }

  const sorted = [...buckets.entries()].sort((a, b) => a[0] - b[0]);
  return {
    intervals: sorted.map(([, entry]) => entry.label),
    valueArrays: Array.from({ length: nSeries }, (_, s) => sorted.map(([, entry]) => entry.sums[s])),
  };
}

/** Return a BT visual file whose intervals/series are rolled up to `chosenMinutes`. */
export function aggregateBtVisualFile(file, chosenMinutes) {
  if (!file) return file;
  const native = Math.max(1, Number(file.interval_minutes) || 15);
  const minutes = Math.max(Number(chosenMinutes) || native, native);
  const intervals = file.intervals || [];
  const seriesMap = file.series || {};
  const movements = Object.keys(seriesMap);
  if (minutes <= native || !intervals.length) {
    return { ...file, interval_minutes: minutes <= native ? native : minutes };
  }
  const valueArrays = movements.map((code) => seriesMap[code]?.values || []);
  const aggregated = aggregateBtIntervalSeries(intervals, valueArrays, minutes, native);
  const series = {};
  movements.forEach((code, idx) => {
    series[code] = { ...seriesMap[code], values: aggregated.valueArrays[idx] };
  });
  return {
    ...file,
    intervals: aggregated.intervals,
    series,
    interval_minutes: minutes,
  };
}
