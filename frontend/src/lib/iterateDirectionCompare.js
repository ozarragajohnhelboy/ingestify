/**
 * Iterate Mode: each location picks one bound (NB, SB, EB, WB) so a
 * northbound loc can be compared to an eastbound neighbor on a curve.
 *
 * The number under a bound is the Excel iterate_2025 facing total for that
 * end of the pair. Loc A is the west end of an E/W bound and the north end
 * of an N/S bound.
 *   WB: west in (EL) at the west loc, east out (WL) at the east loc
 *   EB: west out (ET) at the west loc, east in (WT) at the east loc
 *   NB: north in (ST) at the north loc, south out (NT) at the south loc
 *   SB: north out (SL) at the north loc, south in (NL) at the south loc
 */

import { iterateSlotDif } from "./flowCompareCore.js";

export const ITER_BOUNDS = ["NB", "SB", "EB", "WB"];

/** Facing slots from Excel iterate_2025 (loc A = west/north of the pair). */
export const ITER_BOUND_SLOTS = {
  NB: { slotA: "ST", slotB: "NT" },
  SB: { slotA: "SL", slotB: "NL" },
  EB: { slotA: "ET", slotB: "WT" },
  WB: { slotA: "EL", slotB: "WL" },
};

const OPPOSITE_BOUND = { NB: "SB", SB: "NB", EB: "WB", WB: "EB" };
const MAJOR_BOUND = { NB: "NB", SB: "NB", EB: "EB", WB: "EB" };

const APPROACH_TO_BOUND = {
  north: "NB",
  south: "SB",
  east: "EB",
  west: "WB",
};

export function isIterateBound(value) {
  return ITER_BOUNDS.includes(String(value || "").trim().toUpperCase());
}

export function normalizeIterateBound(value) {
  const b = String(value || "").trim().toUpperCase();
  return isIterateBound(b) ? b : "";
}

export function iterateBoundForConnectionSide(side) {
  return APPROACH_TO_BOUND[String(side || "").trim().toLowerCase()] || "";
}

/**
 * Default bound for one end of a Global View connection.
 * End "a" is the west location on an east/west link and the north location
 * on a north/south link. Each end faces the other, so the west loc starts
 * on EB and the north loc starts on SB.
 */
export function dataTabConnectionEndBound(direction, end) {
  if (direction === "v") return end === "b" ? "NB" : "SB";
  return end === "b" ? "WB" : "EB";
}

/** Bounds that have volume at this loc. */
export function iterateBoundsForApproaches(travelApproaches) {
  const set = new Set();
  for (const a of travelApproaches || []) {
    const bound = APPROACH_TO_BOUND[String(a || "").trim().toLowerCase()];
    if (bound) set.add(bound);
  }
  return ITER_BOUNDS.filter((b) => set.has(b));
}

/** Corridor default: horizontal → EB, vertical → NB, if that bound exists. */
export function defaultIterateBound(horizontal, availableBounds) {
  const available = Array.isArray(availableBounds) && availableBounds.length
    ? availableBounds.map(normalizeIterateBound).filter(Boolean)
    : ITER_BOUNDS;
  const prefer = horizontal ? "EB" : "NB";
  if (available.includes(prefer)) return prefer;
  return available[0] || prefer;
}

/** Prefer the bound of the connected N/S/E/W; fall back to corridor default. */
export function defaultIterateBoundFromConnection(side, availableBounds, horizontal) {
  const fromSide = iterateBoundForConnectionSide(side);
  return sanitizeIterateBound(
    fromSide,
    availableBounds,
    defaultIterateBound(horizontal, availableBounds),
  );
}

export function sanitizeIterateBound(value, availableBounds, fallback) {
  const available = Array.isArray(availableBounds) && availableBounds.length
    ? availableBounds.map(normalizeIterateBound).filter(Boolean)
    : ITER_BOUNDS;
  const chosen = normalizeIterateBound(value);
  if (chosen && available.includes(chosen)) return chosen;
  const fb = normalizeIterateBound(fallback);
  if (fb && available.includes(fb)) return fb;
  return available[0] || "NB";
}

function approachSide(raw) {
  const side = String(raw || "").trim().toLowerCase();
  return side === "north" || side === "south" || side === "east" || side === "west" ? side : "";
}

/**
 * Bound pairs that share a link, so the notice stays quiet.
 * Straight links are the facing pair. A turn has two pairs:
 * south–west and north–east are NB+WB and SB+EB;
 * north–west and south–east are NB+EB and SB+WB.
 */
const CONNECTED_BOUND_PAIRS = {
  "east|west": ["EB|WB"],
  "north|south": ["NB|SB"],
  "east|north": ["EB|SB", "NB|WB"],
  "south|west": ["EB|SB", "NB|WB"],
  "north|west": ["EB|NB", "SB|WB"],
  "east|south": ["EB|NB", "SB|WB"],
};

/**
 * True when the chosen bounds are one of the pairs for this link.
 * Order does not matter. A missing link does not connect.
 */
export function iterateChosenBoundsConnect(boundA, boundB, sideA, sideB) {
  const a = normalizeIterateBound(boundA);
  const b = normalizeIterateBound(boundB);
  const sides = [approachSide(sideA), approachSide(sideB)].filter(Boolean).sort().join("|");
  const pairs = CONNECTED_BOUND_PAIRS[sides];
  if (!a || !b || !pairs) return false;
  return pairs.includes([a, b].sort().join("|"));
}

/**
 * One mixed comparison. Columns keep the bounds the user picked.
 * The first table uses each bound's own geographic formula. The second uses
 * the other formula on that same end (NB's other face is SB, WB's is EB).
 */
function mixedFlowSection(boundA, boundB, useOpposite, title) {
  return {
    stream: `${title}|${boundA}|${boundB}`,
    boundA,
    boundB,
    title,
    slotA: "",
    slotB: "",
    mixedPair: true,
    useOppositeSlots: useOpposite,
    inSide: "",
    fixedSlots: false,
  };
}

/**
 * Turn tables for every project. Each leg keeps the bound for that table.
 * Straight E–W stays EB then WB. Straight N–S stays NB then SB.
 */
const TURN_TABLES = {
  "south|west": [
    { title: "SB → EB", boundBySide: { south: "SB", west: "EB" } },
    { title: "WB → NB", boundBySide: { south: "NB", west: "WB" } },
  ],
  "east|north": [
    { title: "NB → WB", boundBySide: { north: "NB", east: "WB" } },
    { title: "EB → SB", boundBySide: { north: "SB", east: "EB" } },
  ],
  "north|west": [
    { title: "NB → EB", boundBySide: { north: "NB", west: "EB" } },
    { title: "WB → SB", boundBySide: { north: "SB", west: "WB" } },
  ],
  "east|south": [
    { title: "SB → WB", boundBySide: { south: "SB", east: "WB" } },
    { title: "EB → NB", boundBySide: { south: "NB", east: "EB" } },
  ],
};

function turnSections(sidesKey) {
  const tables = TURN_TABLES[sidesKey];
  if (!tables) return null;
  return tables.map((table) => ({
    stream: table.title.replace(/\s/g, ""),
    title: table.title,
    turnPair: true,
    boundBySide: table.boundBySide,
    boundA: Object.values(table.boundBySide)[0],
    boundB: Object.values(table.boundBySide)[1],
    mixedPair: false,
    useOppositeSlots: false,
    inSide: "",
    fixedSlots: false,
  }));
}

/**
 * Iterate panel tables for one pair.
 * Opposite bounds (EB and WB, NB and SB) use two tables only when those
 * approaches actually connect. Every turn uses its own two tables, on every
 * project. Any other mix computes two tables from the facing formulas.
 */
export function iteratePanelSections(boundA, boundB, connected, sideA = "", sideB = "") {
  const a = sanitizeIterateBound(boundA, ITER_BOUNDS, "NB");
  const b = sanitizeIterateBound(boundB, ITER_BOUNDS, "NB");
  const sides = [approachSide(sideA), approachSide(sideB)].filter(Boolean).sort().join("|");
  if (connected) {
    const turn = turnSections(sides);
    if (turn) return turn;
  }
  if (a !== b && OPPOSITE_BOUND[a] !== b) {
    return [
      mixedFlowSection(a, b, false, a),
      mixedFlowSection(a, b, true, b),
    ];
  }
  if (connected && a !== b && OPPOSITE_BOUND[a] === b) {
    return iterateDirectionSections(a, b);
  }
  return [sectionForDirections(a === b ? a : "", a, b)];
}

export function iterateSectionTitle(boundA, boundB) {
  const a = normalizeIterateBound(boundA);
  const b = normalizeIterateBound(boundB);
  if (!a) return b;
  if (!b || a === b) return a;
  // Different bounds stay on each location column. No "NB → SB" title.
  return "";
}

/** "a" is the west/north end of this bound. "b" is the east/south end. */
export function iterateMacroSlot(bound, end) {
  const slots = ITER_BOUND_SLOTS[normalizeIterateBound(bound)];
  if (!slots) return "";
  return end === "b" ? slots.slotB : slots.slotA;
}

function tieEnd(pin, other) {
  const id = String(pin?.id ?? "");
  const oid = String(other?.id ?? "");
  if (id === oid) return "a";
  return id < oid ? "a" : "b";
}

/**
 * Which end of this bound the pin sits on, from the two pins' coordinates.
 * E/W bounds use longitude. N/S bounds use latitude.
 */
export function iterateMacroEnd(bound, pin, other) {
  const horizontal = normalizeIterateBound(bound) === "EB" || normalizeIterateBound(bound) === "WB";
  const lat = Number(pin?.lat);
  const lng = Number(pin?.lng);
  const olat = Number(other?.lat);
  const olng = Number(other?.lng);
  if (horizontal) {
    if (!Number.isFinite(lng) || !Number.isFinite(olng) || lng === olng) return tieEnd(pin, other);
    return lng < olng ? "a" : "b";
  }
  if (!Number.isFinite(lat) || !Number.isFinite(olat) || lat === olat) return tieEnd(pin, other);
  return lat > olat ? "a" : "b";
}

/** Slots for the two columns, from where each pin sits on that bound's axis. */
export function iterateStreamSlots(boundA, boundB, pinA, pinB) {
  return {
    slotA: iterateMacroSlot(boundA, iterateMacroEnd(boundA, pinA, pinB)),
    slotB: iterateMacroSlot(boundB, iterateMacroEnd(boundB, pinB, pinA)),
  };
}

/**
 * Mixed-pair volumes. Each chosen bound uses its own row of the facing
 * formula: a north location's NB is north in, an east location's WB is east
 * out. The reverse table uses the other row on that same end.
 */
export function iterateMixedSlots(boundA, boundB, pinA, pinB, useOpposite = false) {
  const a = normalizeIterateBound(boundA);
  const b = normalizeIterateBound(boundB);
  const slotA = useOpposite ? OPPOSITE_BOUND[a] : a;
  const slotB = useOpposite ? OPPOSITE_BOUND[b] : b;
  return iterateStreamSlots(slotA, slotB, pinA, pinB);
}

function finiteDifPair(valA, valB) {
  if (valA == null || valB == null || valA === "" || valB === "" || valA === "null" || valB === "null") {
    return null;
  }
  const na = Number(valA);
  const nb = Number(valB);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) return null;
  return [na, nb];
}

/**
 * Dif for one iterate row. A same-bound pair uses the Excel sign with the
 * west/north volume first (WB/NB = that end − the other, EB/SB = the other − that end).
 * `endA` says which end the first column sits on. A mixed pair subtracts the
 * out total from the in total. `inSide` says which column holds the in.
 */
export function iterateDisplayedDif(boundA, boundB, valA, valB, endA = "a", inSide = "") {
  if (inSide === "a" || inSide === "b") {
    const pair = finiteDifPair(valA, valB);
    if (!pair) return null;
    return inSide === "a" ? pair[0] - pair[1] : pair[1] - pair[0];
  }
  const a = normalizeIterateBound(boundA);
  const b = normalizeIterateBound(boundB);
  if (a && b && a === b) {
    return endA === "b" ? iterateSlotDif(a, valB, valA) : iterateSlotDif(a, valA, valB);
  }
  if (valA == null || valB == null || valA === "" || valB === "" || valA === "null" || valB === "null") {
    return null;
  }
  const na = Number(valA);
  const nb = Number(valB);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) return null;
  return nb - na;
}

function sectionForDirections(label, boundOnA, boundOnB, endA = "a", endB = "b") {
  const a = normalizeIterateBound(boundOnA);
  const b = normalizeIterateBound(boundOnB);
  return {
    stream: label || (a === b ? a : `${a}|${b}`),
    boundA: a,
    boundB: b,
    title: label,
    slotA: iterateMacroSlot(a, endA),
    slotB: iterateMacroSlot(b, endB),
  };
}

/**
 * Same direction is one table of that direction at both locations (N vs N).
 * Opposite directions (N/S or E/W) are two tables: the major direction
 * (N or E) on top, its reverse on the bottom, in that order no matter
 * which location was set first. Any other mix is one table of the two
 * selected directions.
 */
export function iterateDirectionSections(boundA, boundB) {
  const a = sanitizeIterateBound(boundA, ITER_BOUNDS, "NB");
  const b = sanitizeIterateBound(boundB, ITER_BOUNDS, "NB");
  if (a === b) return [sectionForDirections(a, a, a)];
  if (OPPOSITE_BOUND[a] === b) {
    const major = MAJOR_BOUND[a];
    const minor = OPPOSITE_BOUND[major];
    return [
      sectionForDirections(major, major, minor),
      sectionForDirections(minor, minor, major),
    ];
  }
  return [sectionForDirections("", a, b)];
}

/**
 * One comparison of the two chosen bounds.
 * Column A is the west/north end and column B is the east/south end.
 */
export function iterateSectionForBounds(boundA, boundB) {
  const a = sanitizeIterateBound(boundA, ITER_BOUNDS, "NB");
  const b = sanitizeIterateBound(boundB, ITER_BOUNDS, "NB");
  return sectionForDirections(iterateSectionTitle(a, b), a, b);
}
