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
  const MIN_BASELINE = 3;
  const MIN_ABS_CHANGE = 1;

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
