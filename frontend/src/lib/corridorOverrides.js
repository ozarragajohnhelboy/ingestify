/**
 * Manual All Flow diagram-connection overlay.
 * Loc-code keys (not React pin UUIDs) so corrections survive reopen.
 * Does not touch uploaded traffic counts or slot values.
 */

import {
  bearingDeg,
  findCorridorNeighborPairs,
  haversineMeters,
  normalizeLocIndex,
} from "./flowCompareCore.js";

export const EMPTY_CORRIDOR_OVERRIDES = { removed: [], added: [] };

export const CONNECTION_LEGS = [
  { id: "north", label: "N" },
  { id: "south", label: "S" },
  { id: "east", label: "E" },
  { id: "west", label: "W" },
];

const VALID_SIDES = new Set(["north", "south", "east", "west"]);

function pinNeighborKey(aId, bId) {
  return [String(aId), String(bId)].sort().join("|");
}

function cardinalOfBearing(from, to) {
  const b = ((Number(bearingDeg(from, to)) % 360) + 360) % 360;
  if (b >= 315 || b < 45) return "north";
  if (b < 135) return "east";
  if (b < 225) return "south";
  return "west";
}

function normLoc(raw) {
  return normalizeLocIndex(raw) || String(raw || "").trim();
}

/** Sorted loc-code pair key, e.g. "001|040". Empty when either code is missing. */
export function locPairKey(codeA, codeB) {
  const a = normLoc(codeA);
  const b = normLoc(codeB);
  if (!a || !b || a === b) return "";
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function pinLocCode(pin, labels = {}) {
  const fromLabel = normalizeLocIndex(labels?.[pin?.id]);
  if (fromLabel) return fromLabel;
  const fromPin = normalizeLocIndex(
    pin?.locIndex ?? pin?.loc_index ?? pin?.locationKey ?? pin?.label,
  );
  return fromPin || "";
}

export function inferApproachSides(pinA, pinB) {
  return {
    fromSide: cardinalOfBearing(pinA, pinB),
    toSide: cardinalOfBearing(pinB, pinA),
  };
}

function sanitizeSide(raw) {
  const side = String(raw || "").trim().toLowerCase();
  return VALID_SIDES.has(side) ? side : undefined;
}

export function sanitizeCorridorOverrides(raw) {
  if (!raw || typeof raw !== "object") {
    return { removed: [], added: [] };
  }
  const removed = [];
  const seenRemoved = new Set();
  for (const item of Array.isArray(raw.removed) ? raw.removed : []) {
    const parts = String(item || "").split("|");
    const key = locPairKey(parts[0], parts[1]);
    if (!key || seenRemoved.has(key)) continue;
    seenRemoved.add(key);
    removed.push(key);
  }
  const added = [];
  const seenAdded = new Set();
  for (const row of Array.isArray(raw.added) ? raw.added : []) {
    if (!row || typeof row !== "object") continue;
    const a = normLoc(row.a);
    const b = normLoc(row.b);
    const key = locPairKey(a, b);
    if (!key || seenAdded.has(key)) continue;
    seenAdded.add(key);
    const fromSide = sanitizeSide(row.fromSide);
    const toSide = sanitizeSide(row.toSide);
    added.push({
      a,
      b,
      ...(fromSide ? { fromSide } : {}),
      ...(toSide ? { toSide } : {}),
    });
  }
  return { removed, added };
}

export function cloneCorridorOverrides(raw) {
  const clean = sanitizeCorridorOverrides(raw);
  return {
    removed: [...clean.removed],
    added: clean.added.map((row) => ({ ...row })),
  };
}

export function corridorOverridesEqual(a, b) {
  const left = sanitizeCorridorOverrides(a);
  const right = sanitizeCorridorOverrides(b);
  if (left.removed.length !== right.removed.length) return false;
  if (left.added.length !== right.added.length) return false;
  const removedL = [...left.removed].sort();
  const removedR = [...right.removed].sort();
  if (removedL.some((k, i) => k !== removedR[i])) return false;
  const addedKey = (row) => `${locPairKey(row.a, row.b)}:${row.fromSide || ""}:${row.toSide || ""}`;
  const addedL = left.added.map(addedKey).sort();
  const addedR = right.added.map(addedKey).sort();
  return addedL.every((k, i) => k === addedR[i]);
}

export function hasCorridorOverrides(raw) {
  const clean = sanitizeCorridorOverrides(raw);
  return clean.removed.length > 0 || clean.added.length > 0;
}

export function withRemovedPair(overrides, codeA, codeB) {
  const clean = sanitizeCorridorOverrides(overrides);
  const key = locPairKey(codeA, codeB);
  if (!key) return cloneCorridorOverrides(clean);
  const added = clean.added.filter((row) => locPairKey(row.a, row.b) !== key);
  const wasUserAdd = added.length !== clean.added.length;
  const removed = wasUserAdd
    ? clean.removed.filter((item) => item !== key)
    : [...new Set([...clean.removed, key])];
  return { removed, added };
}

export function withAddedPair(overrides, spec = {}) {
  const clean = sanitizeCorridorOverrides(overrides);
  const a = normLoc(spec.a);
  const b = normLoc(spec.b);
  const key = locPairKey(a, b);
  if (!key) return cloneCorridorOverrides(clean);
  const fromSide = sanitizeSide(spec.fromSide);
  const toSide = sanitizeSide(spec.toSide);
  return {
    removed: clean.removed.filter((item) => item !== key),
    added: [
      ...clean.added.filter((row) => locPairKey(row.a, row.b) !== key),
      {
        a,
        b,
        ...(fromSide ? { fromSide } : {}),
        ...(toSide ? { toSide } : {}),
      },
    ],
  };
}

export function withReassignedPair(overrides, oldA, oldB, keepCode, newCode, sides = {}) {
  return withAddedPair(withRemovedPair(overrides, oldA, oldB), {
    a: keepCode,
    b: newCode,
    fromSide: sides.fromSide,
    toSide: sides.toSide,
  });
}

/** Keep the farther endpoint; replace the end closer to the clicked pin. */
export function keepAndReplaceForReassign(pinA, pinB, pinC) {
  const distA = haversineMeters(pinA, pinC);
  const distB = haversineMeters(pinB, pinC);
  if (distA <= distB) return { keep: pinB, replace: pinA };
  return { keep: pinA, replace: pinB };
}

function locKeyOfPair(pair, labels) {
  return locPairKey(pinLocCode(pair?.a, labels), pinLocCode(pair?.b, labels));
}

function resolvedSides(pairA, pairB, fromSide, toSide) {
  const inferred = inferApproachSides(pairA, pairB);
  return {
    fromSide: sanitizeSide(fromSide) || inferred.fromSide,
    toSide: sanitizeSide(toSide) || inferred.toSide,
  };
}

/**
 * Overlay removals / additions on auto-generated corridor pairs.
 * Added links occupy a pin+side; a conflicting auto (or earlier added) link is dropped.
 */
export function applyCorridorOverrides(autoPairs, overrides, pins = [], labels = {}) {
  const { removed, added } = sanitizeCorridorOverrides(overrides);
  const removedSet = new Set(removed);
  const pinByCode = new Map();
  for (const pin of pins || []) {
    const code = pinLocCode(pin, labels);
    if (code && !pinByCode.has(code)) pinByCode.set(code, pin);
  }

  const seenLoc = new Set();
  let out = [];
  for (const pair of autoPairs || []) {
    if (!pair?.a || !pair?.b) continue;
    const locKey = locKeyOfPair(pair, labels);
    if (locKey && removedSet.has(locKey)) continue;
    if (locKey && seenLoc.has(locKey)) continue;
    if (locKey) seenLoc.add(locKey);
    out.push(pair);
  }

  const occupy = (pairs) => {
    const map = new Map();
    for (const pair of pairs) {
      const codeA = pinLocCode(pair.a, labels);
      const codeB = pinLocCode(pair.b, labels);
      if (!codeA || !codeB) continue;
      const sides = resolvedSides(pair.a, pair.b, pair.approachA, pair.approachB);
      const locKey = locPairKey(codeA, codeB);
      map.set(`${codeA}:${sides.fromSide}`, locKey);
      map.set(`${codeB}:${sides.toSide}`, locKey);
    }
    return map;
  };

  for (const row of added) {
    const pinA = pinByCode.get(normLoc(row.a));
    const pinB = pinByCode.get(normLoc(row.b));
    if (!pinA || !pinB || pinA.id === pinB.id) continue;
    const locKey = locPairKey(pinLocCode(pinA, labels), pinLocCode(pinB, labels));
    if (!locKey || seenLoc.has(locKey)) continue;
    const sides = resolvedSides(pinA, pinB, row.fromSide, row.toSide);
    const occupied = occupy(out);
    const conflict = new Set();
    const hitA = occupied.get(`${pinLocCode(pinA, labels)}:${sides.fromSide}`);
    const hitB = occupied.get(`${pinLocCode(pinB, labels)}:${sides.toSide}`);
    if (hitA) conflict.add(hitA);
    if (hitB) conflict.add(hitB);
    if (conflict.size) {
      out = out.filter((pair) => {
        const key = locKeyOfPair(pair, labels);
        return !key || !conflict.has(key);
      });
      for (const key of conflict) seenLoc.delete(key);
    }
    seenLoc.add(locKey);
    out.push({
      a: pinA,
      b: pinB,
      key: pinNeighborKey(pinA.id, pinB.id),
      dist: haversineMeters(pinA, pinB),
      approachA: sides.fromSide,
      approachB: sides.toSide,
    });
  }

  return out;
}

/** Loc-code → { north|south|east|west: true } for sides that already have a dash. */
export function occupiedSidesByLocCode(pairs, labels = {}) {
  const out = {};
  for (const pair of pairs || []) {
    if (!pair?.a || !pair?.b) continue;
    const codeA = pinLocCode(pair.a, labels);
    const codeB = pinLocCode(pair.b, labels);
    if (!codeA || !codeB) continue;
    const sides = resolvedSides(pair.a, pair.b, pair.approachA, pair.approachB);
    if (!out[codeA]) out[codeA] = {};
    if (!out[codeB]) out[codeB] = {};
    out[codeA][sides.fromSide] = true;
    out[codeB][sides.toSide] = true;
  }
  return out;
}

/** Current corridor approach for a loc code, if it is on one of the pairs. */
export function locApproachSide(pairs, code, labels = {}) {
  const want = normLoc(code);
  if (!want) return "";
  for (const pair of pairs || []) {
    if (!pair?.a || !pair?.b) continue;
    const codeA = pinLocCode(pair.a, labels);
    const codeB = pinLocCode(pair.b, labels);
    const sides = resolvedSides(pair.a, pair.b, pair.approachA, pair.approachB);
    if (codeA === want) return sides.fromSide;
    if (codeB === want) return sides.toSide;
  }
  return "";
}

export function effectiveCorridorNeighborPairs(pins, options = {}) {
  const auto = Array.isArray(options.pairs)
    ? options.pairs
    : findCorridorNeighborPairs(pins, options);
  return applyCorridorOverrides(auto, options.corridorOverrides, pins, options.labels);
}

/**
 * Walk selected pins along corridor edges when the graph is a path.
 * Returns null when there is no useful corridor path (caller should geo-sort).
 */
export function orderPinsByCorridorPairs(pins, pairs) {
  const list = (pins || []).filter((p) => p?.id != null);
  if (list.length < 2) return null;
  const idSet = new Set(list.map((p) => String(p.id)));
  const byId = new Map(list.map((p) => [String(p.id), p]));
  const adj = new Map(list.map((p) => [String(p.id), []]));
  let edgeCount = 0;
  for (const pair of pairs || []) {
    const a = String(pair?.a?.id || "");
    const b = String(pair?.b?.id || "");
    if (!idSet.has(a) || !idSet.has(b) || a === b) continue;
    adj.get(a).push(b);
    adj.get(b).push(a);
    edgeCount += 1;
  }
  if (!edgeCount) return null;

  const degree = (id) => (adj.get(id) || []).length;
  const starts = [...idSet].filter((id) => degree(id) === 1);
  const start = starts[0] || [...idSet].find((id) => degree(id) > 0);
  if (!start) return null;
  const orderedIds = [];
  const seen = new Set();
  let cur = start;
  let prev = null;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    orderedIds.push(cur);
    const next = (adj.get(cur) || []).find((id) => id !== prev && !seen.has(id));
    prev = cur;
    cur = next || null;
  }
  if (orderedIds.length < 2) return null;
  for (const pin of list) {
    const id = String(pin.id);
    if (!seen.has(id)) orderedIds.push(id);
  }
  return orderedIds.map((id) => byId.get(id)).filter(Boolean);
}
