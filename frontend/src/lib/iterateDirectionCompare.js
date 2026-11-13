/**
 * Iterate Mode: each location picks one bound (NB, SB, EB, WB) so a
 * northbound loc can be compared to an eastbound neighbor on a curve.
 *
 * The number under a bound is that flow's out total where the flow starts
 * and its in total where the flow arrives. Loc A is the west end of an
 * E/W bound and the north end of an N/S bound.
 *   EB: east out (WL) at the west loc, east in (WT) at the east loc
 *   WB: west in (EL) at the west loc, west out (ET) at the east loc
 *   NB: north in (ST) at the north loc, north out (SL) at the south loc
 *   SB: south out (NT) at the north loc, south in (NL) at the south loc
 */

import { iterateSlotDif } from "./flowCompareCore.js";
import { displayCardinalForPhysical } from "./locationOrientation.js";

export const ITER_BOUNDS = ["NB", "SB", "EB", "WB"];

/** Flow slots. End "a" is west/north. End "b" is east/south. Out is upstream. */
export const ITER_BOUND_SLOTS = {
  NB: { slotA: "ST", slotB: "SL" },
  SB: { slotA: "NT", slotB: "NL" },
  EB: { slotA: "WL", slotB: "WT" },
  WB: { slotA: "EL", slotB: "ET" },
};

/**
 * The in/out chip already drawn on each physical leg of the schematic.
 * South in is ST, south out is SL, west in is WT, west out is WL.
 */
const LEG_IN = { north: "NL", south: "ST", east: "EL", west: "WT" };
const LEG_OUT = { north: "NT", south: "SL", east: "ET", west: "WL" };

/**
 * IN total for a bound that is not a fit with the other location.
 * NB arrives on the south leg, EB on the west leg, SB on the north leg,
 * WB on the east leg.
 */
const BOUND_IN_SLOT = {
  NB: LEG_IN.south,
  EB: LEG_IN.west,
  SB: LEG_IN.north,
  WB: LEG_IN.east,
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
 * Compass direction Iterate should use for a physical leg.
 * Clicking a leg's N/E/S/W badge turns this. A manual rotate of the drawing does not.
 */
export function iterateDisplaySide(physicalSide, northApproach) {
  return displayCardinalForPhysical(physicalSide, northApproach) || "";
}

export function iterateDisplayApproaches(travelApproaches, northApproach) {
  const seen = new Set();
  const out = [];
  for (const approach of travelApproaches || []) {
    const side = iterateDisplaySide(approach, northApproach) || String(approach || "").trim().toLowerCase();
    if (!side || seen.has(side)) continue;
    seen.add(side);
    out.push(side);
  }
  return out;
}

/**
 * Fallback default bound when the connection legs are unknown.
 * A fit compares the same flow, so both ends start on EB (east/west) or
 * NB (north/south).
 */
export function dataTabConnectionEndBound(direction) {
  return direction === "v" ? "NB" : "EB";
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

/**
 * Default bound for a location from its connection. Both ends start on a flow
 * that is a fit: a straight E–W link starts both on EB, a turn gives each leg
 * its own token (south leg SB, west leg EB).
 */
export function defaultBoundForConnection(sideSelf, sideOther, thisSide = sideSelf) {
  const key = [approachSide(sideSelf), approachSide(sideOther)].filter(Boolean).sort().join("|");
  const self = approachSide(thisSide);
  const tables = DIRECTED_TABLES[key];
  if (tables && self && tables[0].boundBySide[self]) return tables[0].boundBySide[self];
  return "";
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

const OPPOSITE_SIDE = { north: "south", south: "north", east: "west", west: "east" };

export function oppositeIterateSide(side) {
  return OPPOSITE_SIDE[approachSide(side)] || "";
}

/**
 * Mixed TMC–ATR: the ATR often has no corridor side. Use the facing compass
 * of the TMC leg so iterate can still read each bound's IN, same as TMC–TMC
 * when the pair is not a fit. Do not invent a new slot formula.
 */
export function iterateSidesForPair(sideA, sideB, atrA = false, atrB = false) {
  let a = approachSide(sideA);
  let b = approachSide(sideB);
  if (atrA && atrB) return { sideA: a, sideB: b };
  if (!a && atrA && b) a = oppositeIterateSide(b);
  if (!b && atrB && a) b = oppositeIterateSide(a);
  return { sideA: a, sideB: b };
}

/**
 * True when each chosen bound sits on its own leg of one directed flow.
 * EB+EB on an east–west link fits. On an east–north link, east WB with
 * north NB fits, and so does east EB with north SB. The swapped pair
 * (east NB with north WB) does not, even though the letters are the same.
 * A missing link does not connect.
 */
export function iterateChosenBoundsConnect(boundA, boundB, sideA, sideB) {
  const a = normalizeIterateBound(boundA);
  const b = normalizeIterateBound(boundB);
  const sideAn = approachSide(sideA);
  const sideBn = approachSide(sideB);
  if (!a || !b || !sideAn || !sideBn) return false;
  return Boolean(directedTableForChoice(sideAn, sideBn, a, b));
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
 * Each connection shows two directed flows. `outSide` is the leg where the
 * flow leaves (its OUT total); the other leg is where it arrives (its IN total).
 * Straight E–W is EB then WB; straight N–S is NB then SB; a turn keeps the pair.
 */
const DIRECTED_TABLES = {
  "east|west": [
    { title: "EB", boundBySide: { east: "EB", west: "EB" }, outSide: "east" },
    { title: "WB", boundBySide: { east: "WB", west: "WB" }, outSide: "west" },
  ],
  "north|south": [
    { title: "NB", boundBySide: { north: "NB", south: "NB" }, outSide: "north" },
    { title: "SB", boundBySide: { north: "SB", south: "SB" }, outSide: "south" },
  ],
  "south|west": [
    { title: "SB → EB", boundBySide: { south: "SB", west: "EB" }, outSide: "south" },
    { title: "WB → NB", boundBySide: { south: "NB", west: "WB" }, outSide: "west" },
  ],
  "east|north": [
    { title: "NB → WB", boundBySide: { north: "NB", east: "WB" }, outSide: "north" },
    { title: "EB → SB", boundBySide: { north: "SB", east: "EB" }, outSide: "east" },
  ],
  "north|west": [
    { title: "NB → EB", boundBySide: { north: "NB", west: "EB" }, outSide: "north" },
    { title: "WB → SB", boundBySide: { north: "SB", west: "WB" }, outSide: "west" },
  ],
  "east|south": [
    { title: "SB → WB", boundBySide: { south: "SB", east: "WB" }, outSide: "south" },
    { title: "EB → NB", boundBySide: { south: "NB", east: "EB" }, outSide: "east" },
  ],
};

/** Column slots for a directed flow: OUT on the source leg, IN on the other. */
function legStreamSlots(sideA, sideB, outSide) {
  const slotFor = (side) => (side === outSide ? LEG_OUT[side] : LEG_IN[side]);
  return {
    slotA: slotFor(sideA),
    slotB: slotFor(sideB),
    inSide: outSide === sideA ? "b" : "a",
  };
}

function directedSection(table, sideA, sideB) {
  const { slotA, slotB, inSide } = legStreamSlots(sideA, sideB, table.outSide);
  return {
    stream: table.title.replace(/\s/g, ""),
    title: table.title,
    turnPair: true,
    boundBySide: table.boundBySide,
    boundA: table.boundBySide[sideA],
    boundB: table.boundBySide[sideB],
    slotA,
    slotB,
    inSide,
    mixedPair: false,
    useOppositeSlots: false,
    fixedSlots: true,
  };
}

/**
 * Both legs show the same letter, after one compass was clicked.
 * The bound that matches the letter leaves (OUT). The opposite bound
 * arrives (IN). Two west legs: WB → EB, then EB ← WB.
 */
function sameSideSections(side) {
  const outBound = APPROACH_TO_BOUND[side];
  const inBound = OPPOSITE_BOUND[outBound];
  if (!outBound || !inBound) return [];
  const section = (boundA, boundB, title) => ({
    stream: title.replace(/\s/g, ""),
    title,
    turnPair: false,
    boundA,
    boundB,
    slotA: boundA === outBound ? LEG_OUT[side] : LEG_IN[side],
    slotB: boundB === outBound ? LEG_OUT[side] : LEG_IN[side],
    inSide: boundA === outBound ? "b" : "a",
    mixedPair: false,
    useOppositeSlots: false,
    fixedSlots: true,
  });
  return [
    section(outBound, inBound, `${outBound} → ${inBound}`),
    section(inBound, outBound, `${inBound} ← ${outBound}`),
  ];
}

/** The one directed table whose legs match the bounds the user picked. */
function directedTableForChoice(sideA, sideB, boundA, boundB) {
  const a = approachSide(sideA);
  const b = approachSide(sideB);
  if (a && a === b) {
    return sameSideSections(a).find((section) => section.boundA === boundA && section.boundB === boundB) || null;
  }
  const key = [a, b].sort().join("|");
  const tables = DIRECTED_TABLES[key];
  if (!tables) return null;
  const table = tables.find((t) => t.boundBySide[a] === boundA && t.boundBySide[b] === boundB);
  return table ? directedSection(table, a, b) : null;
}

/** True when the two connection legs form a turn (not opposite E–W / N–S). */
export function isTurnConnectionSides(sideA, sideB) {
  const a = approachSide(sideA);
  const b = approachSide(sideB);
  if (!a || !b || a === b) return false;
  const opp = { north: "south", south: "north", east: "west", west: "east" };
  return opp[a] !== b;
}

/**
 * Both directed flows for a connection (same titles/slots as the Iterate panel).
 * `sideA` / `sideB` belong to pin A / pin B of the corridor pair.
 */
export function directedConnectionStreams(sideA, sideB) {
  const a = approachSide(sideA);
  const b = approachSide(sideB);
  if (!a || !b) return [];
  if (a === b) return sameSideSections(a);
  const key = [a, b].sort().join("|");
  const tables = DIRECTED_TABLES[key];
  if (!tables) return [];
  return tables.map((table) => directedSection(table, a, b));
}

/** Partner axis chip: "W↔E", "N↔S", or turn sides e.g. "S↔W". */
export function connectionAxisLabel(sideA, sideB) {
  const letter = { north: "N", south: "S", east: "E", west: "W" };
  const a = approachSide(sideA);
  const b = approachSide(sideB);
  if (!a || !b) return "";
  if (!isTurnConnectionSides(a, b)) {
    return a === "north" || a === "south" ? "N↔S" : "W↔E";
  }
  return `${letter[a]}↔${letter[b]}`;
}

/**
 * Iterate panel tables for one pair.
 * Each location reads the IN and OUT values of its connected leg. One table
 * shows OUT at the upstream leg against IN at the downstream leg, following
 * the bounds the user picked. A pair that is not a fit still shows one table,
 * and each column is the IN of the leg for the bound that location picked.
 */
export function iteratePanelSections(boundA, boundB, connected, sideA = "", sideB = "") {
  const a = sanitizeIterateBound(boundA, ITER_BOUNDS, "NB");
  const b = sanitizeIterateBound(boundB, ITER_BOUNDS, "NB");
  const sideAn = approachSide(sideA);
  const sideBn = approachSide(sideB);
  if (sideAn && sideBn) {
    if (connected) {
      const directed = directedTableForChoice(sideAn, sideBn, a, b);
      if (directed) return [directed];
    }
    return [{
      stream: `${a}|${b}`,
      title: a === b ? a : "",
      turnPair: false,
      boundA: a,
      boundB: b,
      slotA: BOUND_IN_SLOT[a],
      slotB: BOUND_IN_SLOT[b],
      inSide: "",
      mixedPair: false,
      useOppositeSlots: false,
      fixedSlots: true,
    }];
  }
  return [sectionForDirections(a === b ? a : "", a, b)];
}

/**
 * TMC–TMC and TMC–ATR share this table. A recorded fit uses OUT upstream
 * and IN downstream. An ATR with no side is not a fit, so both columns
 * stay on that bound's IN. ATR–ATR keeps atrIteratePanelSections.
 */
export function iteratePanelSectionsForPair(
  boundA,
  boundB,
  connected,
  sideA = "",
  sideB = "",
  atrA = false,
  atrB = false,
) {
  const sides = iterateSidesForPair(sideA, sideB, atrA, atrB);
  const fit = Boolean(connected && approachSide(sideA) && approachSide(sideB));
  return iteratePanelSections(boundA, boundB, fit, sides.sideA, sides.sideB);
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
