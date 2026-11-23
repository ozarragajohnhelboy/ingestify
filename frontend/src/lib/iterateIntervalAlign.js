/**
 * Iterate / Global View Data: ATR and TMC often do not share a clock.
 * Align interval minutes over the common available range. A source that has
 * no row at a minute inside that range counts as 0, not a dropped row.
 */

import { minutesToHHMM } from "./flowCompareCore.js";

function eachMinute(source, visit) {
  if (!source) return;
  if (source instanceof Map) {
    for (const key of source.keys()) visit(Number(key));
    return;
  }
  for (const key of Object.keys(source)) visit(Number(key));
}

/**
 * Sorted clock minutes that any source has inside [fromMin, toMin].
 * `source` is an interval map `{ [minute]: … }` or a Map keyed by minute.
 */
export function unionMinutesInRange(sources, fromMin, toMin) {
  const lo = Number(fromMin);
  const hi = Number(toMin);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  const start = Math.min(lo, hi);
  const end = Math.max(lo, hi);
  const set = new Set();
  for (const source of sources || []) {
    eachMinute(source, (minute) => {
      if (!Number.isFinite(minute)) return;
      if (minute < start || minute > end) return;
      set.add(minute);
    });
  }
  return [...set].sort((a, b) => a - b);
}

/** Sorted union of interval minutes within the overlap of every source's range. */
export function minutesInCommonRange(sources) {
  if (!Array.isArray(sources) || !sources.length) return [];
  let commonStart = -Infinity;
  let commonEnd = Infinity;
  for (const source of sources) {
    let sourceStart = Infinity;
    let sourceEnd = -Infinity;
    eachMinute(source, (minute) => {
      if (!Number.isFinite(minute)) return;
      sourceStart = Math.min(sourceStart, minute);
      sourceEnd = Math.max(sourceEnd, minute);
    });
    if (sourceStart === Infinity) return [];
    commonStart = Math.max(commonStart, sourceStart);
    commonEnd = Math.min(commonEnd, sourceEnd);
  }
  return commonStart <= commonEnd
    ? unionMinutesInRange(sources, commonStart, commonEnd)
    : [];
}

/** Interval label from the first source that has that minute. */
export function iterateIntervalLabel(intervalMaps, minute) {
  for (const map of intervalMaps || []) {
    const label = map?.[minute]?.label;
    if (label != null && String(label).trim()) return label;
  }
  return minutesToHHMM(minute);
}

/** Missing clock on one study is 0 so Dif / totals still run. */
export function iterateSlotOrZero(slotValues, slot) {
  if (!slotValues) return 0;
  const raw = slotValues[slot];
  if (raw == null || raw === "" || raw === "null") return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}
