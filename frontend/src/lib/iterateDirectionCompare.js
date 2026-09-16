/**
 * Iterate Mode: each location picks one bound (NB, SB, EB, WB) so a
 * northbound loc can be compared to an eastbound neighbor on a curve.
 */

export const ITER_BOUNDS = ["NB", "SB", "EB", "WB"];

/** Facing slots from Excel iterate_2025 (loc A = west/north of the pair). */
export const ITER_BOUND_SLOTS = {
  NB: { slotA: "ST", slotB: "NT" },
  SB: { slotA: "SL", slotB: "NL" },
  EB: { slotA: "ET", slotB: "WT" },
  WB: { slotA: "EL", slotB: "WL" },
};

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
  return `${a} \u2194 ${b}`;
}

/**
 * One comparison section for the two chosen bounds.
 * Same bound keeps Excel facing slots. Mixed bounds keep loc A's slot for
 * its bound and loc B's slot for its bound.
 */
export function iterateSectionForBounds(boundA, boundB) {
  const a = sanitizeIterateBound(boundA, ITER_BOUNDS, "NB");
  const b = sanitizeIterateBound(boundB, ITER_BOUNDS, "NB");
  const slotsA = ITER_BOUND_SLOTS[a];
  const slotsB = ITER_BOUND_SLOTS[b];
  return {
    title: iterateSectionTitle(a, b),
    boundA: a,
    boundB: b,
    slotA: slotsA.slotA,
    slotB: slotsB.slotB,
  };
}
