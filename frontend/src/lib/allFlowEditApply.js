/**
 * Lay the edit cache over the uploaded All Flow files.
 *
 * Every surface (iterate, Grid View, Global View, traffic flow) reads the same file
 * arrays, so patching the arrays here makes an edit show up everywhere at once.
 * The result is a copy. The raw upload is never mutated, and with no matching edit
 * the very same array comes back.
 */
import {
  detectFlowType,
  flowFileLocIndexes,
  isAtrLocIndex,
  normalizeClassificationTypeKey,
  toAtrLocIndex,
} from "./flowCompareCore.js";
import { editEntries } from "./allFlowEditCache.js";
import { atrExportLocationId } from "./allFlowExport.js";

/** Same key the planner writes: ATR loc is a001, TMC loc is the padded digits. */
export function atrEditLoc(file) {
  const raw = String(file?.loc_index || file?.location_id || "").trim().toLowerCase();
  return toAtrLocIndex(raw) || raw;
}

export function tmcEditClassKey(file) {
  return normalizeClassificationTypeKey(detectFlowType(file?.file_name));
}

/** loc → classKey → movement → interval label → value, split by study. */
function indexEdits(cache) {
  const index = new Map();
  for (const entry of editEntries(cache)) {
    const slot = `${entry.study}|${entry.loc}`;
    if (!index.has(slot)) index.set(slot, new Map());
    const byClass = index.get(slot);
    const classKey = entry.classKey || "";
    if (!byClass.has(classKey)) byClass.set(classKey, new Map());
    const byMovement = byClass.get(classKey);
    if (!byMovement.has(entry.movement)) byMovement.set(entry.movement, new Map());
    byMovement.get(entry.movement).set(entry.interval, entry.value);
  }
  return index;
}

/** Copy of `values` with the edited intervals replaced. Null when nothing changed. */
function patchedValues(values, intervals, byInterval) {
  if (!byInterval || !Array.isArray(values)) return null;
  let next = null;
  intervals.forEach((label, position) => {
    if (!byInterval.has(label)) return;
    if (!next) next = values.slice();
    next[position] = byInterval.get(label);
  });
  return next;
}

function movementEdits(byMovement, movement) {
  return byMovement?.get(String(movement || "").trim().toUpperCase());
}

function patchSeries(file, byMovement) {
  if (!byMovement || !file.series) return null;
  let series = null;
  for (const [movement, entry] of Object.entries(file.series)) {
    const values = patchedValues(entry?.values, file.intervals || [], movementEdits(byMovement, movement));
    if (!values) continue;
    if (!series) series = { ...file.series };
    series[movement] = { ...entry, values };
  }
  return series;
}

function patchClassMovement(byClassKey, intervals, edits) {
  let next = null;
  for (const [classKey, entry] of Object.entries(byClassKey || {})) {
    const values = patchedValues(entry?.values, intervals, edits.get(classKey));
    if (!values) continue;
    if (!next) next = { ...byClassKey };
    next[classKey] = { ...entry, values };
  }
  return next;
}

function patchClassSeries(file, byClass) {
  if (!file.class_series || !byClass) return null;
  const perMovement = new Map();
  for (const [classKey, byMovement] of byClass) {
    if (!classKey) continue;
    for (const [movement, byInterval] of byMovement) {
      if (!perMovement.has(movement)) perMovement.set(movement, new Map());
      perMovement.get(movement).set(classKey, byInterval);
    }
  }
  let next = null;
  for (const [movement, byClassKey] of Object.entries(file.class_series)) {
    const edits = perMovement.get(String(movement || "").trim().toUpperCase());
    if (!edits) continue;
    const patched = patchClassMovement(byClassKey, file.intervals || [], edits);
    if (!patched) continue;
    if (!next) next = { ...file.class_series };
    next[movement] = patched;
  }
  return next;
}

/** Volume and class edits both live under atr|a001, including a DB loc of 001. */
function atrEditsForFile(file, index) {
  const keys = [];
  const loc = atrEditLoc(file);
  if (loc) keys.push(`atr|${loc}`);
  const raw = String(file?.loc_index || "").trim().toLowerCase();
  if (raw && `atr|${raw}` !== keys[0]) keys.push(`atr|${raw}`);
  const stored = String(file?.location_id || "").trim().toLowerCase();
  if (stored) keys.push(`atr|${stored}`);
  for (const key of keys) {
    const byClass = index.get(key);
    if (byClass) return byClass;
  }
  return null;
}

function isAtrEditFile(file) {
  if (isAtrLocIndex(file?.loc_index) || file?.class_series) return true;
  if (String(file?.source || "") === "alg_report") return true;
  return Boolean(toAtrLocIndex(file?.loc_index || file?.location_id));
}

function patchAtrFile(file, index) {
  const byClass = atrEditsForFile(file, index);
  if (!byClass) return file;
  const series = patchSeries(file, byClass.get(""));
  const classSeries = patchClassSeries(file, byClass);
  if (!series && !classSeries) return file;
  return {
    ...file,
    ...(series ? { series } : {}),
    ...(classSeries ? { class_series: classSeries } : {}),
  };
}

function patchTmcFile(file, index) {
  const classKey = tmcEditClassKey(file);
  for (const loc of flowFileLocIndexes(file?.file_name)) {
    const byMovement = index.get(`tmc|${loc}`)?.get(classKey);
    const series = patchSeries(file, byMovement);
    if (series) return { ...file, series };
  }
  return file;
}

function patchFile(file, index) {
  if (!file) return file;
  return isAtrEditFile(file) ? patchAtrFile(file, index) : patchTmcFile(file, index);
}

/** One uploaded TMC file's edits as {interval, movement, value}, on any loc set. */
function tmcFileEdits(file, index) {
  const classKey = tmcEditClassKey(file);
  const out = [];
  for (const loc of flowFileLocIndexes(file?.file_name)) {
    const byMovement = index.get(`tmc|${loc}`)?.get(classKey);
    for (const [movement, byInterval] of byMovement || []) {
      for (const [interval, value] of byInterval) out.push({ interval, movement, value });
    }
    if (out.length) break;
  }
  return out;
}

/**
 * Edits grouped by the uploaded file they belong to, so the raw CSV export can
 * change those cells and keep the rest of the template as uploaded.
 * @param {object[]} files Uploaded TMC files (raw).
 * @param {object} cache Edit cache from allFlowEditCache.
 * @returns {Record<string, {interval:string, movement:string, value:number}[]>}
 */
export function tmcEditsByObjectName(files, cache) {
  const out = {};
  if (!Array.isArray(files) || !editEntries(cache).length) return out;
  const index = indexEdits(cache);
  for (const file of files) {
    const name = String(file?.object_name || "");
    if (!name || isAtrEditFile(file)) continue;
    const edits = tmcFileEdits(file, index);
    if (edits.length) out[name] = edits;
  }
  return out;
}

/** One ATR file's volume and class edits as {interval, movement, class_key, value}. */
function atrFileEdits(file, index) {
  const byClass = atrEditsForFile(file, index);
  if (!byClass) return [];
  const out = [];
  for (const [classKey, byMovement] of byClass) {
    for (const [movement, byInterval] of byMovement) {
      for (const [interval, value] of byInterval) {
        out.push({ interval, movement, class_key: classKey || "", value });
      }
    }
  }
  return out;
}

/**
 * ATR edits grouped by the Location ID the ALG export uses, so volume and class
 * workbooks can change those cells and keep the finished ALG template.
 * @param {object[]} files ATR files (raw).
 * @param {object} cache Edit cache from allFlowEditCache.
 * @returns {Record<string, {interval:string, movement:string, class_key:string, value:number}[]>}
 */
export function atrEditsByLocation(files, cache) {
  const out = {};
  if (!Array.isArray(files) || !editEntries(cache).length) return out;
  const index = indexEdits(cache);
  for (const file of files) {
    if (!file || !isAtrEditFile(file)) continue;
    const locationId = atrExportLocationId(file);
    if (!locationId) continue;
    const edits = atrFileEdits(file, index);
    if (!edits.length) continue;
    out[locationId] = (out[locationId] || []).concat(edits);
  }
  return out;
}

/**
 * @param {object[]} files Uploaded TMC files or ATR files.
 * @param {object} cache Edit cache from allFlowEditCache.
 * @returns {object[]} The same array when no edit applies, else a patched copy.
 */
export function applyAllFlowEdits(files, cache) {
  if (!Array.isArray(files) || !files.length) return files;
  if (!editEntries(cache).length) return files;
  const index = indexEdits(cache);
  let changed = false;
  const next = files.map((file) => {
    const patched = patchFile(file, index);
    if (patched !== file) changed = true;
    return patched;
  });
  if (!changed) return files;
  if (Array.isArray(files.countDates)) next.countDates = files.countDates;
  return next;
}
