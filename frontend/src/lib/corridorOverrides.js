/**
 * Manual All Flow diagram-connection overlay.
 * Loc-code keys (not React pin UUIDs) so corrections survive reopen.
 * Does not touch uploaded traffic counts or slot values.
 */

import {
  bearingDeg,
  addTmcPairsAcrossAtr,
  findCorridorNeighborPairs,
  haversineMeters,
  isAtrLocIndex,
  normalizeLocIndex,
  throughAxisFromSide,
} from "./flowCompareCore.js";

export const EMPTY_CORRIDOR_OVERRIDES = { removed: [], added: [], streets: {} };

export const CONNECTION_SIDES = ["north", "south", "east", "west"];

export const CONNECTION_LEGS = [
  { id: "north", label: "N" },
  { id: "south", label: "S" },
  { id: "east", label: "E" },
  { id: "west", label: "W" },
];

const VALID_SIDES = new Set(CONNECTION_SIDES);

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

/**
 * Loc-code pair plus the N/S/E/W legs. Two dashes between the same locs stay
 * distinct. Without sides this is the same as locPairKey (one dash per pair).
 */
export function locLegPairKey(codeA, fromSide, codeB, toSide) {
  const a = normLoc(codeA);
  const b = normLoc(codeB);
  const from = sanitizeSide(fromSide);
  const to = sanitizeSide(toSide);
  if (!a || !b || a === b) return "";
  if (!from || !to) return locPairKey(a, b);
  return a < b ? `${a}:${from}|${b}:${to}` : `${b}:${to}|${a}:${from}`;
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

function sanitizeStreetName(raw) {
  return String(raw || "").replace(/\s+/g, " ").trim();
}

function sanitizeStreetsMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [item, value] of Object.entries(raw)) {
    const parts = String(item || "").split("|");
    const key = locPairKey(parts[0], parts[1]);
    const name = sanitizeStreetName(value);
    if (key && name) out[key] = name;
  }
  return out;
}

export function sanitizeCorridorOverrides(raw) {
  if (!raw || typeof raw !== "object") {
    return { removed: [], added: [], streets: {} };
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
    const fromSide = sanitizeSide(row.fromSide);
    const toSide = sanitizeSide(row.toSide);
    const key = locLegPairKey(a, fromSide, b, toSide);
    if (!key || seenAdded.has(key)) continue;
    seenAdded.add(key);
    const street = sanitizeStreetName(row.street);
    added.push({
      a,
      b,
      ...(fromSide ? { fromSide } : {}),
      ...(toSide ? { toSide } : {}),
      ...(street ? { street } : {}),
    });
  }
  return { removed, added, streets: sanitizeStreetsMap(raw.streets) };
}

export function cloneCorridorOverrides(raw) {
  const clean = sanitizeCorridorOverrides(raw);
  return {
    removed: [...clean.removed],
    added: clean.added.map((row) => ({ ...row })),
    streets: { ...clean.streets },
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
  const addedKey = (row) => `${locPairKey(row.a, row.b)}:${row.fromSide || ""}:${row.toSide || ""}:${row.street || ""}`;
  const addedL = left.added.map(addedKey).sort();
  const addedR = right.added.map(addedKey).sort();
  if (addedL.some((k, i) => k !== addedR[i])) return false;
  const streetKeys = new Set([...Object.keys(left.streets), ...Object.keys(right.streets)]);
  for (const key of streetKeys) {
    if (left.streets[key] !== right.streets[key]) return false;
  }
  return true;
}

export function hasCorridorOverrides(raw) {
  const clean = sanitizeCorridorOverrides(raw);
  return clean.removed.length > 0 || clean.added.length > 0;
}

export function rememberedStreetForPair(overrides, codeA, codeB) {
  const clean = sanitizeCorridorOverrides(overrides);
  const key = locPairKey(codeA, codeB);
  return key ? sanitizeStreetName(clean.streets[key]) : "";
}

export function withRemovedPair(overrides, codeA, codeB, street = "", sides = null) {
  const clean = sanitizeCorridorOverrides(overrides);
  const key = locPairKey(codeA, codeB);
  if (!key) return cloneCorridorOverrides(clean);
  const fromSide = sanitizeSide(sides?.fromSide);
  const toSide = sanitizeSide(sides?.toSide);
  const legKey = locLegPairKey(codeA, fromSide, codeB, toSide);
  const unconnectingAdded = Boolean(fromSide && toSide && clean.added.some(
    (row) => locLegPairKey(row.a, row.fromSide, row.b, row.toSide) === legKey,
  ));
  const added = unconnectingAdded
    ? clean.added.filter((row) => locLegPairKey(row.a, row.fromSide, row.b, row.toSide) !== legKey)
    : clean.added.filter((row) => locPairKey(row.a, row.b) !== key);
  const stillHasPair = added.some((row) => locPairKey(row.a, row.b) === key);
  const wasRemoved = clean.removed.includes(key);
  // A vacant-leg extra can leave without killing the original auto dash.
  const removed = stillHasPair
    ? clean.removed.filter((item) => item !== key)
    : (unconnectingAdded && !wasRemoved)
      ? clean.removed
      : [...new Set([...clean.removed, key])];
  const name = sanitizeStreetName(street) || sanitizeStreetName(clean.streets[key]);
  const streets = { ...clean.streets };
  if (name) streets[key] = name;
  return { removed, added, streets };
}

export function withAddedPair(overrides, spec = {}) {
  const clean = sanitizeCorridorOverrides(overrides);
  const a = normLoc(spec.a);
  const b = normLoc(spec.b);
  const key = locPairKey(a, b);
  if (!key) return cloneCorridorOverrides(clean);
  const fromSide = sanitizeSide(spec.fromSide);
  const toSide = sanitizeSide(spec.toSide);
  const street = sanitizeStreetName(spec.street) || sanitizeStreetName(clean.streets[key]);
  const streets = { ...clean.streets };
  if (street) streets[key] = street;
  const legKey = locLegPairKey(a, fromSide, b, toSide) || key;
  return {
    removed: clean.removed.filter((item) => item !== key),
    added: [
      ...clean.added.filter((row) => locLegPairKey(row.a, row.fromSide, row.b, row.toSide) !== legKey),
      {
        a,
        b,
        ...(fromSide ? { fromSide } : {}),
        ...(toSide ? { toSide } : {}),
        ...(street ? { street } : {}),
      },
    ],
    streets,
  };
}

export function withReassignedPair(overrides, oldA, oldB, keepCode, newCode, sides = {}) {
  const removed = withRemovedPair(
    overrides,
    oldA,
    oldB,
    sides.oldStreet || rememberedStreetForPair(overrides, oldA, oldB),
  );
  return withAddedPair(removed, {
    a: keepCode,
    b: newCode,
    fromSide: sides.fromSide,
    toSide: sides.toSide,
    street: sides.street,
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

function pairLegId(pair, labels) {
  if (!pair?.a || !pair?.b) return "";
  const sides = resolvedSides(pair.a, pair.b, pair.approachA, pair.approachB);
  return locLegPairKey(
    pinLocCode(pair.a, labels),
    sides.fromSide,
    pinLocCode(pair.b, labels),
    sides.toSide,
  ) || locKeyOfPair(pair, labels);
}

function resolvedSides(pairA, pairB, fromSide, toSide) {
  const inferred = inferApproachSides(pairA, pairB);
  return {
    fromSide: sanitizeSide(fromSide) || inferred.fromSide,
    toSide: sanitizeSide(toSide) || inferred.toSide,
  };
}

/** True when an added dash is the same loc pair and legs as this auto pair. */
function addedCoversAutoPair(pair, added, labels) {
  const locKey = locKeyOfPair(pair, labels);
  if (!locKey) return false;
  const autoSides = resolvedSides(pair.a, pair.b, pair.approachA, pair.approachB);
  const autoLeg = locLegPairKey(
    pinLocCode(pair.a, labels),
    autoSides.fromSide,
    pinLocCode(pair.b, labels),
    autoSides.toSide,
  );
  return (added || []).some((row) => {
    const key = locPairKey(row.a, row.b);
    if (key !== locKey) return false;
    if (!row.fromSide || !row.toSide) return true;
    return locLegPairKey(row.a, row.fromSide, row.b, row.toSide) === autoLeg;
  });
}

/**
 * Overlay removals / additions on auto-generated corridor pairs.
 * An added loc-pair replaces the auto dash (so reconnect can change N/S/E/W).
 * A Global View connect that reuses a taken N/S/E/W drops the auto dash on
 * that leg so the user-chosen L or angle survives close/reopen.
 */
export function applyCorridorOverrides(autoPairs, overrides, pins = [], labels = {}) {
  const { removed, added, streets } = sanitizeCorridorOverrides(overrides);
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
    if (addedCoversAutoPair(pair, added, labels)) continue;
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
      const id = pairLegId(pair, labels);
      map.set(`${codeA}:${sides.fromSide}`, id);
      map.set(`${codeB}:${sides.toSide}`, id);
    }
    return map;
  };

  for (const row of added) {
    const pinA = pinByCode.get(normLoc(row.a));
    const pinB = pinByCode.get(normLoc(row.b));
    if (!pinA || !pinB || pinA.id === pinB.id) continue;
    const locKey = locPairKey(pinLocCode(pinA, labels), pinLocCode(pinB, labels));
    const sides = resolvedSides(pinA, pinB, row.fromSide, row.toSide);
    const legKey = locLegPairKey(
      pinLocCode(pinA, labels),
      sides.fromSide,
      pinLocCode(pinB, labels),
      sides.toSide,
    ) || locKey;
    if (!locKey || !legKey || seenLoc.has(legKey)) continue;
    const occupied = occupy(out);
    const hitA = occupied.get(`${pinLocCode(pinA, labels)}:${sides.fromSide}`);
    const hitB = occupied.get(`${pinLocCode(pinB, labels)}:${sides.toSide}`);
    if (hitA || hitB) {
      const evict = new Set([hitA, hitB].filter(Boolean));
      out = out.filter((pair) => !evict.has(pairLegId(pair, labels)));
      for (const key of evict) seenLoc.delete(key);
    }
    const street = sanitizeStreetName(row.street) || sanitizeStreetName(streets[locKey]);
    seenLoc.add(legKey);
    out.push({
      a: pinA,
      b: pinB,
      key: `${pinNeighborKey(pinA.id, pinB.id)}:${sides.fromSide}:${sides.toSide}`,
      dist: haversineMeters(pinA, pinB),
      approachA: sides.fromSide,
      approachB: sides.toSide,
      ...(street ? { street } : {}),
      manual: true,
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

export function freeConnectionSides(occupiedForCode = {}, activeForCode = null) {
  const occupied = occupiedForCode && typeof occupiedForCode === "object" ? occupiedForCode : {};
  const active = asConnectionSideMap(activeForCode);
  const pool = active
    ? CONNECTION_SIDES.filter((side) => active[side])
    : CONNECTION_SIDES;
  return pool.filter((side) => !occupied[side]);
}

/**
 * Volume ∪ confirmed schematic arms. If neither is known, all four are eligible
 * so locs without CSV still accept a dash.
 */
export function mergeActiveConnectionSides(volumeSides, confirmedSides) {
  const volume = asConnectionSideMap(volumeSides) || {};
  const confirmed = asConnectionSideMap(confirmedSides) || {};
  const known = CONNECTION_SIDES.some((side) => volume[side] || confirmed[side]);
  if (!known) {
    return Object.fromEntries(CONNECTION_SIDES.map((side) => [side, true]));
  }
  const out = {};
  for (const side of CONNECTION_SIDES) {
    if (volume[side] || confirmed[side]) out[side] = true;
  }
  return out;
}

export function isConnectionSideBlocked(side, occupiedForCode = {}, activeForCode = null) {
  const want = String(side || "").trim().toLowerCase();
  if (!VALID_SIDES.has(want)) return true;
  const occupied = occupiedForCode && typeof occupiedForCode === "object" ? occupiedForCode : {};
  if (occupied[want]) return true;
  const active = asConnectionSideMap(activeForCode);
  if (active && !active[want]) return true;
  return false;
}

function asConnectionSideMap(raw) {
  if (raw == null) return null;
  if (raw instanceof Set) {
    const out = {};
    for (const side of CONNECTION_SIDES) {
      if (raw.has(side)) out[side] = true;
    }
    return out;
  }
  if (Array.isArray(raw)) {
    const out = {};
    for (const item of raw) {
      const side = String(item || "").trim().toLowerCase();
      if (VALID_SIDES.has(side)) out[side] = true;
    }
    return out;
  }
  if (typeof raw === "object") return raw;
  return null;
}

/** Prefer `preferred` when it is free; otherwise the first open N/S/E/W. */
export function pickFreeConnectionSide(occupiedForCode = {}, preferred = "", activeForCode = null) {
  const free = freeConnectionSides(occupiedForCode, activeForCode);
  const want = String(preferred || "").trim().toLowerCase();
  if (want && free.includes(want)) return want;
  return free[0] || "";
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

/** ATR through-street axis from the corridor dash that already touches it. */
export function atrThroughAxisFromPairs(code, pairs, labels = {}) {
  if (!isAtrLocIndex(code)) return "";
  return throughAxisFromSide(locApproachSide(pairs, code, labels));
}

/** Approach of `wantCode` on the specific loc-code pair, not any other dash. */
/** Pairs that already touch this loc code. */
export function pairsForLocCode(pairs, code, labels = {}) {
  const want = normLoc(code);
  if (!want) return [];
  return (pairs || []).filter((pair) => {
    if (!pair?.a || !pair?.b) return false;
    return pinLocCode(pair.a, labels) === want || pinLocCode(pair.b, labels) === want;
  });
}

/** Move one end of an existing dash onto a vacant N/S/E/W. */
export function withMovedConnectionSide(overrides, pair, labels, moveCode, newSide) {
  const codeA = pinLocCode(pair?.a, labels);
  const codeB = pinLocCode(pair?.b, labels);
  const want = normLoc(moveCode);
  const nextSide = sanitizeSide(newSide);
  if (!codeA || !codeB || !want || !nextSide || (want !== codeA && want !== codeB)) {
    return cloneCorridorOverrides(overrides);
  }
  const sides = resolvedSides(pair.a, pair.b, pair.approachA, pair.approachB);
  return withAddedPair(overrides, {
    a: codeA,
    b: codeB,
    fromSide: want === codeA ? nextSide : sides.fromSide,
    toSide: want === codeB ? nextSide : sides.toSide,
    street: pair?.street,
  });
}

export function locApproachOnPair(pairs, codeA, codeB, wantCode, labels = {}) {
  const key = locPairKey(codeA, codeB);
  const want = normLoc(wantCode);
  if (!key || !want) return "";
  for (const pair of pairs || []) {
    if (locKeyOfPair(pair, labels) !== key) continue;
    const sides = resolvedSides(pair.a, pair.b, pair.approachA, pair.approachB);
    const a = pinLocCode(pair.a, labels);
    const b = pinLocCode(pair.b, labels);
    if (a === want) return sides.fromSide;
    if (b === want) return sides.toSide;
  }
  return "";
}

export function effectiveCorridorNeighborPairs(pins, options = {}) {
  // An array (including []) is the caller's pairing. Omit `pairs` only when a
  // test wants geometric auto neighbors. The map always passes Google pairs.
  const auto = Array.isArray(options.pairs)
    ? options.pairs
    : findCorridorNeighborPairs(pins, options);
  const withTmcAcrossAtr = addTmcPairsAcrossAtr(auto, pins, options.labels);
  return applyCorridorOverrides(withTmcAcrossAtr, options.corridorOverrides, pins, options.labels);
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
