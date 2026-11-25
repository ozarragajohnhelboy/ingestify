/**
 * Cache of hand-edited All Flow counts.
 *
 * One entry is one interval of one movement of one file. TMC entries are keyed by
 * loc and vehicle type. ATR entries are keyed by loc and class (FHWA key), or by
 * an empty class key for the volume series. The cache holds the edit only. The raw
 * upload stays untouched, so removing an entry restores the original count.
 */

import { normalizeLocIndex } from "./flowCompareCore.js";

const STORAGE_PREFIX = "bt-allflow-edits:";
const STORAGE_VERSION = 1;

export function allFlowEditKey({ study, loc, interval, movement, classKey }) {
  return [study, loc, interval, movement, classKey || ""].join("|");
}

export function editEntries(cache) {
  return Object.values(cache && typeof cache === "object" ? cache : {});
}

export function editCount(cache) {
  return editEntries(cache).length;
}

function atrClassSlot(entry) {
  return `${entry.loc}|${String(entry.movement || "").trim().toUpperCase()}|${entry.interval}`;
}

/**
 * Fields the user typed. An ATR class edit also writes a volume mirror so Totals
 * stay the class sum; that mirror is not a field on the Edit data badge.
 */
export function editFieldCount(cache) {
  const entries = editEntries(cache);
  const classSlots = new Set();
  for (const entry of entries) {
    if (entry.study === "atr" && entry.classKey) classSlots.add(atrClassSlot(entry));
  }
  let count = 0;
  for (const entry of entries) {
    if (entry.study === "atr" && !entry.classKey && classSlots.has(atrClassSlot(entry))) continue;
    count += 1;
  }
  return count;
}

function isCount(value) {
  return Number.isFinite(value) && value >= 0;
}

/**
 * Fold planned changes into the cache. A change that lands back on the original
 * value removes its entry instead of keeping a no-op edit.
 * @param {object} cache
 * @param {{study:string, loc:string, interval:string, movement:string, classKey?:string, from:number, to:number}[]} changes
 */
export function mergeEdits(cache, changes) {
  if (!Array.isArray(changes) || !changes.length) return cache;
  const next = { ...(cache || {}) };
  for (const change of changes) {
    if (!isCount(change.to)) continue;
    const key = allFlowEditKey(change);
    const original = next[key] ? next[key].original : change.from;
    if (change.to === original) {
      delete next[key];
      continue;
    }
    next[key] = {
      study: change.study,
      loc: change.loc,
      interval: change.interval,
      movement: change.movement,
      classKey: change.classKey || "",
      original,
      value: change.to,
    };
  }
  return next;
}

/** Drop the imported cells from a cache (saved overlay) so the CSV can show. */
export function omitEditKeys(cache, changes) {
  if (!cache || !Object.keys(cache).length || !Array.isArray(changes) || !changes.length) {
    return cache || {};
  }
  const next = { ...cache };
  let changed = false;
  for (const change of changes) {
    const key = allFlowEditKey(change);
    if (key in next) {
      delete next[key];
      changed = true;
    }
  }
  return changed ? next : cache;
}

function editLocOfCode(code) {
  const text = String(code || "").trim();
  return /^\d+$/.test(text) ? normalizeLocIndex(text) : text.toLowerCase();
}

/**
 * Drop the pins that have a hand edit from a by-pin-id map (cells, nodeSlots).
 * Edits stay in the session cache, so the saved layout must not freeze them.
 */
export function withoutEditedPins(byPinId, labels, cache) {
  const locs = new Set(editEntries(cache).map((entry) => entry.loc));
  if (!locs.size || !byPinId) return byPinId;
  const next = {};
  for (const [pinId, value] of Object.entries(byPinId)) {
    if (!locs.has(editLocOfCode(labels?.[pinId]))) next[pinId] = value;
  }
  return next;
}

function storageFor(projectId) {
  const id = String(projectId || "").trim();
  if (!id || typeof sessionStorage === "undefined") return null;
  return { id: `${STORAGE_PREFIX}${id}`, store: sessionStorage };
}

function validEntry(entry) {
  return Boolean(entry)
    && typeof entry.study === "string"
    && typeof entry.loc === "string"
    && typeof entry.interval === "string"
    && typeof entry.movement === "string"
    && isCount(entry.value)
    && isCount(entry.original);
}

/** Read the cache saved for this project in this browser tab. Bad data reads as empty. */
export function readStoredEdits(projectId) {
  const target = storageFor(projectId);
  if (!target) return {};
  try {
    const parsed = JSON.parse(target.store.getItem(target.id) || "null");
    if (!parsed || parsed.version !== STORAGE_VERSION || !Array.isArray(parsed.entries)) return {};
    const cache = {};
    for (const entry of parsed.entries) {
      if (validEntry(entry)) cache[allFlowEditKey(entry)] = entry;
    }
    return cache;
  } catch {
    return {};
  }
}

export function writeStoredEdits(projectId, cache) {
  const target = storageFor(projectId);
  if (!target) return;
  try {
    const entries = editEntries(cache);
    if (!entries.length) {
      target.store.removeItem(target.id);
      return;
    }
    target.store.setItem(target.id, JSON.stringify({ version: STORAGE_VERSION, entries }));
  } catch {
    // Storage full or blocked: the in-memory cache still works for this session.
  }
}

/** Body for PUT /ops/all-flow-edits. */
export function editsForSave(cache) {
  return editEntries(cache).map((entry) => ({
    study: entry.study,
    loc: entry.loc,
    interval: entry.interval,
    movement: entry.movement,
    class_key: entry.classKey || "",
    value: entry.value,
  }));
}

/** Overlay returned by GET /ops/all-flow-edits, same shape as the session cache. */
export function cacheFromSavedEdits(edits) {
  const cache = {};
  for (const raw of Array.isArray(edits) ? edits : []) {
    const entry = {
      study: String(raw?.study || ""),
      loc: String(raw?.loc || ""),
      interval: String(raw?.interval || ""),
      movement: String(raw?.movement || ""),
      classKey: String(raw?.class_key || raw?.classKey || ""),
      original: raw?.original,
      value: raw?.value,
    };
    if (entry.original == null) entry.original = entry.value;
    if (validEntry(entry)) cache[allFlowEditKey(entry)] = entry;
  }
  return cache;
}
