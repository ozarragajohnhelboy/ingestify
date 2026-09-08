/** TRJ Analytics sudden-change detection — reused for BT Data Visual line graph. */

import { BT_VIS_ANOMALY } from "./btVisualColors.js";

export const BT_VOLUME_ANOMALY_COLOR = BT_VIS_ANOMALY;

// MetroCount/PRN concept (not the same wall-clock formula):
// after real volume, a short run of hard zeros is a flatline. On PRN @ 1h the
// detector requires ≥2 consecutive zero bins (max(2, ceil(60/interval))).
// BT is typically 15-min, so we use that same ≥2-bin floor — two 15-min zeros —
// rather than four (a full hour). A single value→0 is still not a flatline on
// either side; that may surface as a sudden drop instead.
const FLATLINE_MIN_RUN = 2;
const FLATLINE_MIN_BASELINE = 20;
const FLATLINE_PRE_WINDOW = 4;

function intervalChartLabel(label) {
  const text = String(label || "").trim();
  if (text.includes(" ")) return text.split(" ").slice(1).join(" ");
  return text || "—";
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

export function detectSuddenEdges(points) {
  const anomalies = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]?.value;
    const current = points[index]?.value;
    if (!Number.isFinite(previous) || !Number.isFinite(current)) continue;

    const diff = current - previous;
    const absChange = Math.abs(diff);
    const baseline = Math.max(previous, 0);
    const pctChange = absChange / Math.max(baseline, 10);
    const type = diff > 0 ? "spike" : "drop";
    const surroundingDeltas = [];
    for (let i = Math.max(1, index - 6); i <= Math.min(points.length - 1, index + 6); i += 1) {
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

function detectFlatlines(points) {
  const segments = [];
  let i = 0;
  while (i < points.length) {
    if (points[i].value !== 0) {
      i += 1;
      continue;
    }
    let j = i;
    while (j + 1 < points.length && points[j + 1].value === 0) j += 1;
    const runLen = j - i + 1;
    const pre = [];
    for (let k = i - 1; k >= 0 && pre.length < FLATLINE_PRE_WINDOW; k -= 1) {
      if (Number.isFinite(points[k].value)) pre.push(points[k].value);
    }
    const preLevel = pre.length ? pre.reduce((a, b) => a + b, 0) / pre.length : NaN;
    if (runLen >= FLATLINE_MIN_RUN && Number.isFinite(preLevel) && preLevel >= FLATLINE_MIN_BASELINE) {
      segments.push({
        startIndex: points[i].index,
        endIndex: points[j].index,
        startLocal: i,
        endLocal: j,
        length: runLen,
        label: points[i].label,
        baseline: Math.max(preLevel, 0),
      });
    }
    i = j + 1;
  }
  return segments;
}

export function buildGapSpans(data, labelKey = "label", valueKey = "count") {
  const spans = [];
  let start = null;
  for (let i = 0; i < data.length; i += 1) {
    const miss = data[i][valueKey] == null;
    if (miss && start === null) start = i;
    if (!miss && start !== null) {
      spans.push({
        x1: data[start > 0 ? start - 1 : start][labelKey],
        x2: data[i][labelKey],
      });
      start = null;
    }
  }
  if (start !== null) {
    spans.push({
      x1: data[start > 0 ? start - 1 : start][labelKey],
      x2: data[data.length - 1][labelKey],
    });
  }
  return spans;
}

/** Gray bands when every listed series key is null at the same interval. */
export function buildGapSpansForAllNull(data, valueKeys, labelKey = "label") {
  if (!valueKeys?.length) return [];
  const spans = [];
  let start = null;
  for (let i = 0; i < data.length; i += 1) {
    const allMissing = valueKeys.every((key) => data[i][key] == null);
    if (allMissing && start === null) start = i;
    if (!allMissing && start !== null) {
      spans.push({
        x1: data[start > 0 ? start - 1 : start][labelKey],
        x2: data[i][labelKey],
      });
      start = null;
    }
  }
  if (start !== null) {
    spans.push({
      x1: data[start > 0 ? start - 1 : start][labelKey],
      x2: data[data.length - 1][labelKey],
    });
  }
  return spans;
}

/** Keep only gap bands whose endpoints exist on the visible (sliced) axis. */
export function clipGapSpansToLabels(spans, labels) {
  if (!Array.isArray(spans) || !spans.length) return [];
  const present = new Set(Array.isArray(labels) ? labels : []);
  if (!present.size) return [];
  return spans.filter((span) => present.has(span?.x1) && present.has(span?.x2));
}

/**
 * Build Recharts dataset + sudden-change overlays for one BT movement series.
 * @param {string[]} intervals
 * @param {(number|null)[]} values
 */
export function buildBtVolumeAnomalyChart(intervals, values) {
  const baseRows = (intervals || []).map((fullLabel, index) => ({
    index,
    fullLabel,
    label: intervalChartLabel(fullLabel),
    count: values?.[index] == null ? null : Number(values[index]),
  }));

  if (baseRows.length < 3) {
    return {
      anomalies: [],
      changeSegments: [],
      flatSegments: [],
      flatlines: [],
      data: baseRows,
      gapSpans: buildGapSpans(baseRows),
    };
  }

  const points = baseRows.map((row) => ({
    index: row.index,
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

  const flatlines = detectFlatlines(points).map((flat) => ({
    ...flat,
    baseline: Math.round(flat.baseline),
  }));

  const flatAnomalies = flatlines.map((flat) => ({
    type: "flatline",
    index: flat.startIndex,
    label: flat.label,
    baseline: flat.baseline,
    nextLevel: 0,
    change: -flat.baseline,
    absChange: flat.baseline,
    pctChange: 100,
    length: flat.length,
  }));

  const anomalies = [...edgeAnomalies, ...flatAnomalies].sort(
    (a, b) => a.index - b.index || String(a.type).localeCompare(String(b.type)),
  );

  const changeSegments = edgeAnomalies
    .filter((anomaly) => anomaly.index > 0)
    .map((anomaly, idx) => ({ ...anomaly, key: `suddenChange${idx}` }));

  const flatSegments = flatlines.map((flat, idx) => ({
    ...flat,
    type: "flatline",
    key: `flatline${idx}`,
  }));

  const data = baseRows.map((row) => ({ ...row }));
  for (const segment of changeSegments) {
    if (data[segment.index - 1]) data[segment.index - 1][segment.key] = data[segment.index - 1].count;
    if (data[segment.index]) data[segment.index][segment.key] = data[segment.index].count;
  }
  for (const segment of flatSegments) {
    for (let i = segment.startIndex; i <= segment.endIndex; i += 1) {
      if (data[i] && data[i].count != null) data[i][segment.key] = 0;
    }
  }

  return {
    anomalies,
    changeSegments,
    flatSegments,
    flatlines,
    data,
    gapSpans: buildGapSpans(data),
  };
}
