/**
 * Iterate Mode: each location picks one bound (NB, SB, EB, WB) so a
 * northbound loc can be compared to an eastbound neighbor on a curve.
 */

export const ITER_BOUNDS = ["NB", "SB", "EB", "WB"];

/**
 * The slot that holds this direction's own volume at a location.
 * NB is the N movements (drawn on the south edge), not the facing pair
 * ST at one loc and NT at the other.
 */
export const ITER_DIRECTION_SLOT = {
  NB: "ST",
  SB: "NL",
  EB: "WT",
  WB: "EL",
};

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

export function iterateSectionTitle(boundA, boundB) {
  const a = normalizeIterateBound(boundA);
  const b = normalizeIterateBound(boundB);
  if (!a) return b;
  if (!b || a === b) return a;
  // Different bounds stay on each location column. No "NB → SB" title.
  return "";
}

function sectionForDirections(label, boundOnA, boundOnB) {
  const a = normalizeIterateBound(boundOnA);
  const b = normalizeIterateBound(boundOnB);
  return {
    stream: label || (a === b ? a : `${a}|${b}`),
    boundA: a,
    boundB: b,
    title: label,
    slotA: ITER_DIRECTION_SLOT[a],
    slotB: ITER_DIRECTION_SLOT[b],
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
 * One comparison of the two chosen bounds, using each bound's own volume.
 * Same bound reads that direction at both locations.
 */
export function iterateSectionForBounds(boundA, boundB) {
  const a = sanitizeIterateBound(boundA, ITER_BOUNDS, "NB");
  const b = sanitizeIterateBound(boundB, ITER_BOUNDS, "NB");
  return sectionForDirections(iterateSectionTitle(a, b), a, b);
}
