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

/**
 * True when the two chosen bounds are the approaches that link these locations.
 * Order does not matter: EB+WB matches an east–west link, NB+WB matches a
 * north leg tied to a west leg. A missing link does not connect.
 */
export function iterateChosenBoundsConnect(boundA, boundB, sideA, sideB) {
  const linkA = iterateBoundForConnectionSide(sideA);
  const linkB = iterateBoundForConnectionSide(sideB);
  const a = normalizeIterateBound(boundA);
  const b = normalizeIterateBound(boundB);
  if (!linkA || !linkB || !a || !b) return false;
  return [a, b].sort().join("|") === [linkA, linkB].sort().join("|");
}

/**
 * Iterate panel tables for one pair.
 * Connecting bounds show two tables (EB/WB, NB/SB, or a mixed pair such as
 * NB/WB and its swap). Bounds that do not connect stay on one table.
 */
export function iteratePanelSections(boundA, boundB, connected) {
  const a = sanitizeIterateBound(boundA, ITER_BOUNDS, "NB");
  const b = sanitizeIterateBound(boundB, ITER_BOUNDS, "NB");
  if (connected && a !== b && OPPOSITE_BOUND[a] === b) {
    return iterateDirectionSections(a, b);
  }
  if (connected && a !== b) {
    return [
      sectionForDirections(`${a} / ${b}`, a, b),
      sectionForDirections(`${b} / ${a}`, b, a),
    ];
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
 * Dif for one iterate row. A same-bound pair uses the Excel sign with the
 * west/north volume first (WB/NB = that end − the other, EB/SB = the other − that end).
 * `endA` says which end the first column sits on. Mixed bounds stay second − first.
 */
export function iterateDisplayedDif(boundA, boundB, valA, valB, endA = "a") {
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
