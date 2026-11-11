/**
 * Turn "this In/Out slot should now read N" into per-interval count changes.
 *
 * The slot total is the sum of many movement cells (and, over a period, many
 * intervals). The new total is spread over those cells in proportion to what they
 * hold now, so the shape of the data survives the edit. Whole numbers only: the
 * leftover units go to the cells with the largest remainders. A slot that is all
 * zero puts the new total on its Through cells.
 *
 * ATR class and volume stay in step. A class edit moves the volume series by the
 * same delta. A volume edit scales the class buckets of that interval.
 */
import { intervalMinutes, slotMovementAllowlist } from "./flowCompareCore.js";

const THROUGH_MOVEMENT = /^[NSEW]\d*T\d*$/;

function isCount(value) {
  return value != null && Number.isFinite(Number(value));
}

/** Split `total` into whole numbers that follow `weights` and add up to `total`. */
export function distributeTotal(total, weights) {
  if (!weights.length) return [];
  const clean = weights.map((weight) => Math.max(0, Number(weight) || 0));
  const sum = clean.reduce((acc, weight) => acc + weight, 0);
  const useWeights = sum > 0 ? clean : clean.map(() => 1);
  const useSum = sum > 0 ? sum : clean.length;
  const exact = useWeights.map((weight) => (weight * total) / useSum);
  const whole = exact.map((value) => Math.floor(value));
  let left = total - whole.reduce((acc, value) => acc + value, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (let i = 0; left > 0; i = (i + 1) % order.length) {
    whole[order[i].index] += 1;
    left -= 1;
  }
  return whole;
}

/**
 * Positions of intervals inside the window whose label is unique in the file.
 * With `window.labels`, only those labels count: the view shows a day subset and
 * the edit must not touch days it does not show.
 */
function windowPositions(file, window) {
  const labels = file?.intervals || [];
  const seen = new Map();
  for (const label of labels) seen.set(label, (seen.get(label) || 0) + 1);
  const out = [];
  labels.forEach((label, position) => {
    const mins = intervalMinutes(label);
    if (mins == null || mins < window.fromMin || mins > window.toMin) return;
    if (window.labels && !window.labels.has(label)) return;
    if (seen.get(label) === 1) out.push({ position, interval: label });
  });
  return out;
}

function cellFor(source, mvName, spot, classKey, value, kind) {
  return {
    source,
    kind,
    mvName,
    movement: String(mvName).trim().toUpperCase(),
    position: spot.position,
    interval: spot.interval,
    classKey,
    value: Number(value),
  };
}

function seriesCells(source, allow, spots) {
  const cells = [];
  for (const mvName of source.file.movements || []) {
    if (!allow.has(String(mvName).trim().toUpperCase())) continue;
    const values = source.file.series?.[mvName]?.values || [];
    for (const spot of spots) {
      if (isCount(values[spot.position])) {
        cells.push(cellFor(source, mvName, spot, source.classKey || "", values[spot.position], "series"));
      }
    }
  }
  return cells;
}

function classCells(source, allow, spots) {
  const cells = [];
  for (const [mvName, byClass] of Object.entries(source.file.class_series || {})) {
    if (!allow.has(String(mvName).trim().toUpperCase())) continue;
    for (const classKey of source.classKeys || []) {
      const values = byClass?.[classKey]?.values || [];
      for (const spot of spots) {
        if (isCount(values[spot.position])) {
          cells.push(cellFor(source, mvName, spot, classKey, values[spot.position], "class"));
        }
      }
    }
  }
  return cells;
}

function cellsForSource(source, allow, window) {
  const spots = windowPositions(source.file, window);
  return source.mode === "class" ? classCells(source, allow, spots) : seriesCells(source, allow, spots);
}

function cellWeights(cells) {
  const total = cells.reduce((acc, cell) => acc + cell.value, 0);
  if (total > 0) return cells.map((cell) => cell.value);
  const through = cells.map((cell) => (THROUGH_MOVEMENT.test(cell.movement) ? 1 : 0));
  return through.some(Boolean) ? through : cells.map(() => 1);
}

function withTarget(cell, to) {
  return { ...cell, to };
}

/** Class edits also move the volume series of the same interval by the same delta. */
function classToVolumeEdits(edits) {
  const groups = new Map();
  for (const edit of edits) {
    if (edit.kind !== "class") continue;
    const key = `${edit.source.loc}|${edit.mvName}|${edit.position}`;
    const group = groups.get(key) || { edit, delta: 0 };
    group.delta += edit.to - edit.value;
    groups.set(key, group);
  }
  const out = [];
  for (const { edit, delta } of groups.values()) {
    const current = edit.source.file.series?.[edit.mvName]?.values?.[edit.position];
    if (!isCount(current) || !delta) continue;
    const to = Math.max(0, Number(current) + delta);
    out.push({ ...edit, kind: "series", classKey: "", value: Number(current), to });
  }
  return out;
}

/** A volume edit scales the class buckets of that interval to the new volume. */
function volumeToClassEdits(edits) {
  const out = [];
  for (const edit of edits) {
    const byClass = edit.source.file.class_series?.[edit.mvName];
    if (edit.kind !== "series" || edit.source.study !== "atr" || !byClass || edit.value <= 0) continue;
    const keys = Object.keys(byClass);
    const values = keys.map((key) => Number(byClass[key]?.values?.[edit.position]) || 0);
    const classTotal = values.reduce((acc, value) => acc + value, 0);
    if (classTotal <= 0) continue;
    const next = distributeTotal(Math.round((classTotal * edit.to) / edit.value), values);
    keys.forEach((key, i) => {
      if (next[i] !== values[i]) {
        out.push({ ...edit, kind: "class", classKey: key, value: values[i], to: next[i] });
      }
    });
  }
  return out;
}

function toChange(edit) {
  return {
    study: edit.source.study,
    loc: edit.source.loc,
    interval: edit.interval,
    movement: edit.movement,
    classKey: edit.classKey,
    from: edit.value,
    to: edit.to,
  };
}

/**
 * @param {object} args
 * @param {object[]} args.sources One per file: { study, loc, file, mode: "series"|"class", classKey?, classKeys? }.
 * @param {string} args.slotKey Underlying slot (NL, ET, ...).
 * @param {{fromMin:number, toMin:number, labels?:Set<string>}} args.window Inclusive interval-start minutes
 *   (one interval: both equal), optionally limited to the labels the view shows.
 * @param {number} args.target New slot total.
 * @returns {object[]} Changes for allFlowEditCache.mergeEdits. Empty when nothing should change.
 */
export function planSlotEdit({ sources, slotKey, window, target }) {
  if (!Number.isInteger(target) || target < 0) return [];
  const allow = slotMovementAllowlist(slotKey);
  const cells = (sources || []).flatMap((source) => cellsForSource(source, allow, window));
  if (!cells.length) return [];
  const current = cells.reduce((acc, cell) => acc + cell.value, 0);
  if (current === target) return [];
  const next = distributeTotal(target, cellWeights(cells));
  const direct = cells.map((cell, i) => withTarget(cell, next[i])).filter((edit) => edit.to !== edit.value);
  return [...direct, ...classToVolumeEdits(direct), ...volumeToClassEdits(direct)].map(toChange);
}
