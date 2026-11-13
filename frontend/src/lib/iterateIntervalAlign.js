/**
 * Iterate / Global View Data: ATR and TMC often do not share a clock.
 * Align on the union of interval minutes in the From–To window. A study
 * that has no row at that minute counts as 0, not a dropped row.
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
