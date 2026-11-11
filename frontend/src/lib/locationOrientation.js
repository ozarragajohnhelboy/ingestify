/**
 * Per-location compass orientation for All Flow.
 *
 * Physical legs (roads, street names, CSV slots) stay put. N/S/E/W letters
 * rotate as a ring: setting one badge to N (or S/E/W) turns the other three
 * with it. Display-only — uploaded counts are never rewritten.
 *
 * Persistence: `northPhysical` is the physical approach the user defined as
 * North (`"east"` means the east road is labeled N).
 */

export const CARDINAL_ORDER = ["north", "east", "south", "west"];

export const CARDINAL_LETTER = {
  north: "N",
  south: "S",
  east: "E",
  west: "W",
};

const LETTER_TO_CARDINAL = {
  N: "north",
  S: "south",
  E: "east",
  W: "west",
};

export const BOUND_BY_CARDINAL = {
  north: "NB",
  south: "SB",
  east: "EB",
  west: "WB",
};

const CARDINAL_BY_BOUND = {
  NB: "north",
  SB: "south",
  EB: "east",
  WB: "west",
};

const TRAVEL_NAME_BY_CARDINAL = {
  north: "northbound",
  south: "southbound",
  east: "eastbound",
  west: "westbound",
};

/** @param {unknown} raw */
export function sanitizeNorthApproach(raw) {
  const s = String(raw || "").trim().toUpperCase();
  if (!s) return null;
  if (LETTER_TO_CARDINAL[s]) return LETTER_TO_CARDINAL[s];
  if (CARDINAL_BY_BOUND[s]) return CARDINAL_BY_BOUND[s];
  const lower = s.toLowerCase();
  if (CARDINAL_ORDER.includes(lower)) return lower;
  return null;
}

/** Drop identity (north) keys so the saved blob stays small. */
export function sanitizeNorthApproachMap(raw) {
  if (!raw || typeof raw !== "object") return {};
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    const k = String(key || "").trim();
    const side = sanitizeNorthApproach(val);
    if (!k || !side || side === "north") continue;
    out[k] = side;
  }
  return out;
}

const CARDINAL_OPPOSITE = {
  north: "south",
  south: "north",
  east: "west",
  west: "east",
};

function resolvedNorth(northPhysical) {
  return sanitizeNorthApproach(northPhysical) || "north";
}

/**
 * Compass cardinal shown on a physical leg after the user redefines North.
 * Clockwise ring: if physical east is North, physical south displays as East.
 */
export function displayCardinalForPhysical(physicalSide, northPhysical) {
  const physical = sanitizeNorthApproach(physicalSide);
  if (!physical) return null;
  const north = resolvedNorth(northPhysical);
  const iNorth = CARDINAL_ORDER.indexOf(north);
  const iSide = CARDINAL_ORDER.indexOf(physical);
  return CARDINAL_ORDER[(iSide - iNorth + 4) % 4];
}

export function displayLetterForPhysical(physicalSide, northPhysical) {
  const cardinal = displayCardinalForPhysical(physicalSide, northPhysical);
  return cardinal ? CARDINAL_LETTER[cardinal] : "";
}

/**
 * User set the badge on `physicalSide` to N/S/E/W (or north/south/…).
 * Returns the physical approach that becomes North so the other three follow.
 */
export function northApproachFromBadge(physicalSide, displayCardinalOrLetter) {
  const physical = sanitizeNorthApproach(physicalSide);
  const display = sanitizeNorthApproach(displayCardinalOrLetter);
  if (!physical || !display) return null;
  const iPhys = CARDINAL_ORDER.indexOf(physical);
  const iDisp = CARDINAL_ORDER.indexOf(display);
  return CARDINAL_ORDER[(iPhys - iDisp + 4) % 4];
}

/**
 * Physical arm that currently shows a display cardinal.
 * If east is labeled N, display north lives on the east road.
 */
export function physicalCardinalForDisplay(displayCardinal, northPhysical) {
  const display = sanitizeNorthApproach(displayCardinal);
  if (!display) return null;
  const north = resolvedNorth(northPhysical);
  const iNorth = CARDINAL_ORDER.indexOf(north);
  const iDisp = CARDINAL_ORDER.indexOf(display);
  return CARDINAL_ORDER[(iDisp + iNorth) % 4];
}

/** Approach used to pose NB/SB/EB/WB arrows after the user redefines North. */
export function boundDrawApproach(displayApproach, northPhysical) {
  const display = sanitizeNorthApproach(displayApproach);
  if (!display) return null;
  return physicalCardinalForDisplay(display, northPhysical) || display;
}

/** NB/SB/EB/WB follow the same ring as the compass letters. */
export function remapBoundLabel(bound, northPhysical) {
  const raw = String(bound || "").trim();
  if (!raw) return null;
  // Directed turn labels from Iterate / map badges: "SB → EB".
  if (/\s*→\s*/.test(raw)) {
    return raw
      .split(/\s*→\s*/)
      .map((part) => remapBoundLabel(part, northPhysical) || part.trim())
      .join(" → ");
  }
  const token = raw.toUpperCase();
  const cardinal = CARDINAL_BY_BOUND[token];
  if (!cardinal) return bound || null;
  const display = displayCardinalForPhysical(cardinal, northPhysical);
  return display ? BOUND_BY_CARDINAL[display] : token;
}

/** NL/ET/… display prefix follows the new north; the CSV column is unchanged. */
export function remapMovementCode(code, northPhysical) {
  const raw = String(code || "").trim().toUpperCase();
  const m = /^([NSEW])(.*)$/.exec(raw);
  if (!m) return raw;
  const physical = LETTER_TO_CARDINAL[m[1]];
  if (!physical) return raw;
  const display = displayCardinalForPhysical(physical, northPhysical);
  const letter = display ? CARDINAL_LETTER[display] : m[1];
  return `${letter}${m[2]}`;
}

export function remapTravelName(cardinalOrBound, northPhysical) {
  const physical = sanitizeNorthApproach(cardinalOrBound);
  if (!physical) return "";
  const display = displayCardinalForPhysical(physical, northPhysical);
  return display ? TRAVEL_NAME_BY_CARDINAL[display] : TRAVEL_NAME_BY_CARDINAL[physical];
}

/**
 * In/out chips that sit on each physical arm (Excel All Flow layout).
 * North tip: NL in / NT out, etc.
 */
export const SIDE_IN_OUT_SLOTS = {
  north: { in: "NL", out: "NT" },
  south: { in: "ST", out: "SL" },
  east: { in: "EL", out: "ET" },
  west: { in: "WT", out: "WL" },
};

/**
 * Move in/out chip values with the compass letters.
 * If physical east is labeled N, that arm shows the original north in/out totals.
 * CSV / slot keys are unchanged — this is display-only.
 */
export function remapSlotValuesForOrientation(slotValues, northPhysical) {
  if (!slotValues || typeof slotValues !== "object") return slotValues;
  const north = resolvedNorth(northPhysical);
  if (north === "north") return slotValues;
  const out = { ...slotValues };
  for (const physical of CARDINAL_ORDER) {
    const source = displayCardinalForPhysical(physical, north);
    const dest = SIDE_IN_OUT_SLOTS[physical];
    const src = source ? SIDE_IN_OUT_SLOTS[source] : null;
    if (!dest || !src) continue;
    out[dest.in] = slotValues[src.in];
    out[dest.out] = slotValues[src.out];
  }
  return out;
}

/**
 * Inverse of remapSlotValuesForOrientation for one slot. The chip drawn at
 * `displaySlot` holds the count of this underlying slot, so an edit typed into
 * the chip must be written to the underlying slot.
 */
export function underlyingSlotForDisplay(displaySlot, northPhysical) {
  const key = String(displaySlot || "").trim().toUpperCase();
  const north = resolvedNorth(northPhysical);
  if (north === "north") return key;
  for (const physical of CARDINAL_ORDER) {
    const dest = SIDE_IN_OUT_SLOTS[physical];
    const src = SIDE_IN_OUT_SLOTS[displayCardinalForPhysical(physical, north)];
    if (!dest || !src) continue;
    if (dest.in === key) return src.in;
    if (dest.out === key) return src.out;
  }
  return key;
}

/**
 * Relabel a Data Summary table. `approach` stays physical so arrow reveal
 * still highlights the same road.
 */
export function applyOrientationToSummary(summary, northPhysical) {
  const rows = Array.isArray(summary) ? summary : [];
  const north = resolvedNorth(northPhysical);
  if (north === "north") return rows;
  return rows.map((row) => ({
    ...row,
    bound: remapBoundLabel(row.bound, north) || row.bound,
    turns: (row.turns || []).map((turn) => ({
      ...turn,
      code: remapMovementCode(turn.code, north),
    })),
  }));
}

/**
 * Keep NB/NL labels; move the "entering from" letter to the arm opposite
 * the new North so the figure legend matches the remapped arrows.
 */
export function applyOrientationToLegend(legend, northPhysical) {
  if (!legend) return legend;
  const north = resolvedNorth(northPhysical);
  if (north === "north") return legend;
  const display = sanitizeNorthApproach(legend.approach) || sanitizeNorthApproach(legend.bound);
  const physical = boundDrawApproach(display, north) || display;
  const entryPhysical = CARDINAL_OPPOSITE[physical];
  return {
    ...legend,
    entrySide: entryPhysical || legend.entrySide,
    entryLetter: displayLetterForPhysical(entryPhysical, north) || legend.entryLetter,
  };
}
