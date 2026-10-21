/**
 * Shared All Flow pin direction list (info box) + View Grid Map arrow rows.
 * Grid map uses raw CSV movements (NL/NT/NR/NU…) so L / T / R / U can each plot.
 */

import {
  ARROW_APPROACHES,
  ARROW_TEMPLATE_META,
  ARROW_TEMPLATES,
  arrowDestinationApproach,
  arrowEndpointSlots,
  arrowMovementCode,
  arrowTravelLabels,
  movementsForArrow,
} from "./flowArrowDraw.js";
import {
  expandFlowMovementAllowlist,
  fileMovementTotals,
  intervalMinutes,
  isPedsMovement,
  movementInFlowAllowlist,
  startSlotValues,
} from "./flowCompareCore.js";
import { applyOrientationToLegend, remapSlotValuesForOrientation } from "./locationOrientation.js";

/** Compact through pairs — fallback when CSV movements are unavailable. */
export const PIN_DIRECTION_LIST_ROWS = [
  {
    code: "NT",
    approach: "north",
    template: "through",
    parts: [
      { label: "south-out", slot: "NT" },
      { label: "north-in", slot: "ST" },
    ],
  },
  {
    code: "ST",
    approach: "south",
    template: "through",
    parts: [
      { label: "north-out", slot: "SL" },
      { label: "south-in", slot: "NL" },
    ],
  },
  {
    code: "WT",
    approach: "west",
    template: "through",
    parts: [
      { label: "east-out", slot: "WL" },
      { label: "west-in", slot: "EL" },
    ],
  },
  {
    code: "ET",
    approach: "east",
    template: "through",
    parts: [
      { label: "west-out", slot: "ET" },
      { label: "east-in", slot: "WT" },
    ],
  },
];

export function formatPinSlotValue(raw) {
  if (raw == null || raw === "") return "—";
  if (String(raw).toLowerCase() === "null") return "null";
  return String(raw);
}

export function pinDirectionRowsForSlots(visibleSlots) {
  const slotSet = new Set(visibleSlots || []);
  return PIN_DIRECTION_LIST_ROWS.filter((row) => (
    row.parts.some((part) => slotSet.has(part.slot))
  ));
}

export function formatPinDirectionRowLabel(row, values) {
  const body = (row.parts || [])
    .map((part) => `${part.label} ${formatPinSlotValue(values?.[part.slot])}`)
    .join(", ");
  return `${row.code} (${body})`;
}

function sumMatchedMovements(totals, movementKeys) {
  const allow = expandFlowMovementAllowlist(movementKeys);
  let sum = 0;
  let any = false;
  let hasNull = false;
  for (const key of Object.keys(totals || {})) {
    if (isPedsMovement(key)) continue;
    if (!movementInFlowAllowlist(key, allow)) continue;
    any = true;
    const t = totals[key];
    if (t === null) {
      hasNull = true;
      continue;
    }
    sum += Number(t) || 0;
  }
  if (!any) return { present: false, value: null };
  if (hasNull && sum === 0) return { present: true, value: null };
  return { present: true, value: hasNull ? null : sum };
}

/**
 * One View Grid Map row for approach × template (even if not in CSV — values may be empty).
 * @param {string} [idOverride]
 */
export function buildGridMapArrowRow(template, approach, file, fromMin, toMin, idOverride) {
  const meta = ARROW_TEMPLATE_META[template] || ARROW_TEMPLATE_META.through;
  const movementKeys = movementsForArrow(template, approach);
  const code = arrowMovementCode(template, approach) || `${String(approach || "?").slice(0, 1).toUpperCase()}?`;
  const travel = arrowTravelLabels(approach, template);
  const { startSlot, endSlot } = arrowEndpointSlots(approach, movementKeys);
  const startLabel = String(travel.startLabel || "out").toLowerCase().replace(/_/g, "-");
  const endLabel = String(travel.endLabel || "in").toLowerCase().replace(/_/g, "-");

  let startValue = null;
  let endValue = null;
  let value = null;
  if (file && fromMin != null && toMin != null) {
    const totals = fileMovementTotals(file, fromMin, toMin);
    const slotValues = startSlotValues(file, fromMin, toMin);
    const { present: hasTotal, value: sum } = sumMatchedMovements(totals, movementKeys);
    if (hasTotal) value = sum;
    startValue = startSlot != null ? slotValues[startSlot] : null;
    endValue = endSlot != null ? slotValues[endSlot] : null;
  }

  return {
    id: idOverride || `${approach}-${template}`,
    code,
    approach,
    template,
    color: meta.color,
    templateLabel: meta.label,
    startLabel,
    endLabel,
    startSlot,
    endSlot,
    startValue,
    endValue,
    value,
  };
}

/** Templates auto-seeded on first open (L/R/U only after Data Summary bound click). */
export const AUTO_PLOT_ARROW_TEMPLATES = ["through"];

/** Templates revealed when a Data Summary bound is selected. */
export const BOUND_REVEAL_ARROW_TEMPLATES = ["through", "left", "right", "uturn"];

/**
 * Second click on the same bound (or an explicit null) clears the figure reveal.
 * `incoming` is the physical approach from Data Summary (`"north"`), not NB/SB.
 * `"all"` reveals every bound at once.
 */
export const FIGURE_BOUND_ALL = "all";
export const FIGURE_BOUND_ALL_LABEL = "ALL";

export function isFigureBoundAll(approachOrBound) {
  const v = String(approachOrBound || "").trim().toLowerCase();
  return v === FIGURE_BOUND_ALL;
}

/** Physical approaches to seed/show for a Data Summary bound (or All). */
export function figureRevealApproaches(approach) {
  if (isFigureBoundAll(approach)) return [...ARROW_APPROACHES];
  const next = String(approach || "").toLowerCase();
  return ARROW_APPROACHES.includes(next) ? [next] : [];
}

export function boundRevealShowsApproach(reveal, approach) {
  if (isFigureBoundAll(reveal)) return true;
  const r = String(reveal || "").toLowerCase();
  const a = String(approach || "").toLowerCase();
  return Boolean(r) && r === a;
}

export function nextFigureBoundApproach(current, incoming) {
  if (incoming == null || incoming === "") return null;
  const next = String(incoming).toLowerCase();
  const cur = String(current || "").toLowerCase();
  return cur === next ? null : next;
}

/** Auto-revealed L/R/U (not toolbar/manual placements). */
export function isEphemeralBoundRevealLayout(layout) {
  if (!layout) return false;
  if (String(layout.id || "").startsWith("manual-")) return false;
  const template = String(layout.template || "");
  return Boolean(template) && template !== "through";
}

const MOVEMENT_LEG_RE = /^([NSEW])(\d*)([LTRU])(\d*)$/i;
const LETTER_TO_APPROACH = { N: "north", S: "south", E: "east", W: "west" };
const APPROACH_ORDER = ["north", "south", "east", "west"];

function parseMovementLeg(raw) {
  const mv = String(raw || "").trim().toUpperCase();
  if (!mv || isPedsMovement(mv)) return null;
  const m = MOVEMENT_LEG_RE.exec(mv);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  const extra = m[2] || "";
  const approach = LETTER_TO_APPROACH[letter];
  if (!approach) return null;
  return { id: `${letter}${extra}`, approach, letter, extra, movement: mv };
}

/**
 * Derive intersection legs from CSV movement columns.
 * "NL" → { id: "N", approach: "north", letter: "N", extra: "" }
 * "E2L2" → { id: "E2", approach: "east", letter: "E", extra: "2" }
 * Peds 3-letter columns (NEB, NWB, …) are ignored — they are not All Flow.
 */
export function legsFromFileMovements(file) {
  const present = [...(file?.movements || [])]
    .map((m) => String(m || "").trim().toUpperCase())
    .filter(Boolean);
  if (!present.length) return [];

  const byId = new Map();
  for (const mv of present) {
    const parsed = parseMovementLeg(mv);
    if (!parsed) continue;
    if (!byId.has(parsed.id)) {
      byId.set(parsed.id, {
        id: parsed.id,
        approach: parsed.approach,
        letter: parsed.letter,
        extra: parsed.extra,
      });
    }
  }

  const legs = [...byId.values()];
  legs.sort((a, b) => {
    const ai = APPROACH_ORDER.indexOf(a.approach);
    const bi = APPROACH_ORDER.indexOf(b.approach);
    if (ai !== bi) return ai - bi;
    const an = Number(a.extra) || 0;
    const bn = Number(b.extra) || 0;
    return an - bn;
  });
  return legs;
}

/**
 * Approaches that actually carry traffic, read from the interval series.
 *
 * Manual-count CSVs template all four cardinals even at a T-junction, so the
 * column list alone cannot tell 3-leg from 4-leg. A leg that does not exist
 * stays 0 for every interval, while a real leg has at least one non-zero
 * count somewhere. That "zero the whole time" signal is what we test here.
 *
 * @param {number|null} fromMin — window start; null scans every interval
 * @param {number|null} toMin
 * @returns {string[]} cardinal approach names, or [] when undecidable
 */
export function activeApproachesFromSeries(file, fromMin = null, toMin = null) {
  const intervals = file?.intervals || [];
  const series = file?.series || {};
  if (!intervals.length) return [];

  const inWindow = intervals.map((iv) => {
    const mins = intervalMinutes(iv);
    if (mins == null) return false;
    if (fromMin != null && mins < fromMin) return false;
    if (toMin != null && mins > toMin) return false;
    return true;
  });
  if (!inWindow.some(Boolean)) return [];

  const live = new Set();
  for (const mv of file?.movements || []) {
    const parsed = parseMovementLeg(mv);
    if (!parsed || parsed.extra) continue;
    if (live.has(parsed.approach)) continue;
    const values = series[mv]?.values || [];
    for (let i = 0; i < intervals.length; i += 1) {
      if (!inWindow[i]) continue;
      const v = values[i];
      if (v == null) continue;
      if (Number(v) > 0) {
        live.add(parsed.approach);
        break;
      }
    }
  }

  if (!live.size) return [];
  return APPROACH_ORDER.filter((a) => live.has(a));
}

/**
 * Movement letters name the direction of travel — an "N" movement heads north,
 * so those vehicles enter the box from the SOUTH leg. Use this to turn a
 * travel direction into the physical side of the intersection it belongs to.
 */
export const APPROACH_OPPOSITE = {
  north: "south",
  south: "north",
  east: "west",
  west: "east",
};

/** Total volume per travel direction in the window (null when unknown). */
export function approachVolumes(file, fromMin = null, toMin = null) {
  const out = { north: null, south: null, east: null, west: null };
  if (!file || fromMin == null || toMin == null) return out;
  const totals = fileMovementTotals(file, fromMin, toMin);
  for (const [key, val] of Object.entries(totals || {})) {
    const parsed = parseMovementLeg(key);
    if (!parsed || parsed.extra) continue;
    if (val == null) continue;
    const n = Number(val);
    if (!Number.isFinite(n)) continue;
    out[parsed.approach] = (out[parsed.approach] ?? 0) + n;
  }
  return out;
}

const TURN_ORDER = ["L", "T", "R", "U"];
export const APPROACH_BOUND_LABEL = {
  north: "NB",
  south: "SB",
  east: "EB",
  west: "WB",
};

export const BOUND_TO_APPROACH = {
  NB: "north",
  SB: "south",
  EB: "east",
  WB: "west",
};

const TURN_TEMPLATE = { L: "left", T: "through", R: "right", U: "uturn" };
const APPROACH_LETTER = { north: "N", south: "S", east: "E", west: "W" };
const APPROACH_TRAVEL_NAME = {
  north: "northbound",
  south: "southbound",
  east: "eastbound",
  west: "westbound",
};

/**
 * Close-view Data Summary ↔ figure mapping for the selected bound.
 * WB → westbound arrows (WL/WT/WR/WU), entering from the east leg.
 */
export function boundFigureLegend(boundOrApproach, northPhysical) {
  const raw = String(boundOrApproach || "").trim();
  const approach = BOUND_TO_APPROACH[raw.toUpperCase()]
    || (ARROW_APPROACHES.includes(raw.toLowerCase()) ? raw.toLowerCase() : null);
  if (!approach) return null;
  const letter = APPROACH_LETTER[approach];
  const entry = APPROACH_OPPOSITE[approach] || approach;
  return applyOrientationToLegend({
    bound: APPROACH_BOUND_LABEL[approach],
    approach,
    travelName: APPROACH_TRAVEL_NAME[approach],
    entrySide: entry,
    entryLetter: APPROACH_LETTER[entry],
    turns: TURN_ORDER.map((turn) => {
      const template = TURN_TEMPLATE[turn];
      const meta = ARROW_TEMPLATE_META[template] || { label: turn, color: "#64748b" };
      return {
        turn,
        code: `${letter}${turn}`,
        template,
        label: meta.label,
        color: meta.color,
      };
    }),
  }, northPhysical);
}

/** Arrow layout/row ids whose travel approach matches (NB → north, …). */
export function arrowIdsForApproach(items, approach) {
  const want = String(approach || "").toLowerCase();
  if (!want) return [];
  const list = Array.isArray(items) ? items : Object.values(items || {});
  const ids = [];
  const matchAll = isFigureBoundAll(want);
  for (const item of list) {
    if (!item?.id) continue;
    if (matchAll || String(item.approach || "").toLowerCase() === want) ids.push(item.id);
  }
  return ids;
}

/**
 * Per-approach movement table for the Summary panel.
 * @returns {{ approach: string, bound: string, turns: { code: string, turn: string, value: number|null }[] }[]}
 */
export function approachMovementSummary(file, fromMin = null, toMin = null) {
  if (!file || fromMin == null || toMin == null) return [];
  const totals = fileMovementTotals(file, fromMin, toMin);
  const byApproach = new Map();

  for (const [key, val] of Object.entries(totals || {})) {
    const mv = String(key || "").trim().toUpperCase();
    if (isPedsMovement(mv)) continue;
    const m = MOVEMENT_LEG_RE.exec(mv);
    if (!m) continue;
    const letter = m[1].toUpperCase();
    const turn = (m[3] || "").toUpperCase();
    if (!letter || !turn) continue;
    const approach = LETTER_TO_APPROACH[letter];
    if (!approach) continue;
    if (!byApproach.has(approach)) byApproach.set(approach, new Map());
    const turns = byApproach.get(approach);
    const code = `${letter}${turn}`;
    const n = val == null ? null : Number(val);
    const prev = turns.get(code);
    if (prev == null || prev.value == null) {
      turns.set(code, { code, turn, value: Number.isFinite(n) ? n : null });
    } else if (Number.isFinite(n)) {
      turns.set(code, { code, turn, value: prev.value + n });
    }
  }

  return APPROACH_ORDER
    .filter((a) => byApproach.has(a))
    .map((approach) => {
      const turnsMap = byApproach.get(approach);
      const turns = TURN_ORDER
        .map((t) => {
          const letter = { north: "N", south: "S", east: "E", west: "W" }[approach];
          const code = `${letter}${t}`;
          return turnsMap.get(code) || null;
        })
        .filter(Boolean);
      // Include any extra turn codes not in L/T/R/U order
      for (const row of turnsMap.values()) {
        if (!turns.some((t) => t.code === row.code)) turns.push(row);
      }
      return {
        approach,
        bound: APPROACH_BOUND_LABEL[approach] || approach,
        turns,
      };
    })
    .filter((row) => row.turns.length > 0);
}

/**
 * How far a road axis leans off the nearest cardinal, in (−45, 45].
 * Corridor bearings fold onto a 90° axis, so a road at 115° reads as +25°.
 * Do NOT use this for manual pin rotate — that needs continuous degrees.
 */
export function cardinalDeviationDeg(headingDeg) {
  const h = (((Number(headingDeg) || 0) % 90) + 90) % 90;
  return h > 45 ? h - 90 : h;
}

/** Normalize a free schematic tilt to (−180, 180]. */
export function normalizeHeadingDeg(deg) {
  let n = Number(deg) || 0;
  n = ((n % 360) + 360) % 360;
  if (n > 180) n -= 360;
  return n;
}

/**
 * All Flow UI slots that sit on each physical tip (Excel grid layout).
 * Top of the diagram = NL/NT, etc. — used so a tip with slot volume lights that arm.
 */
export const SLOT_EDGE_SIDES = {
  north: ["NL", "NT"],
  south: ["SL", "ST"],
  west: ["WL", "WT"],
  east: ["EL", "ET"],
};

/**
 * Physical arms that have All Flow slot volume on that edge (number > 0).
 * Complements travel→opposite mapping so a tip showing counts is never ghosted.
 */
export function physicalSidesFromSlotValues(slotValues) {
  if (!slotValues || typeof slotValues !== "object") return [];
  return APPROACH_ORDER.filter((side) => {
    const keys = SLOT_EDGE_SIDES[side] || [];
    return keys.some((k) => {
      const raw = slotValues[k];
      if (raw == null || raw === "") return false;
      if (String(raw).toLowerCase() === "null") return false;
      return Number(raw) > 0;
    });
  });
}

export function liveTravelApproaches(file, fromMin = null, toMin = null) {
  const inWindow = activeApproachesFromSeries(file, fromMin, toMin);
  if (inWindow.length) return inWindow;
  return activeApproachesFromSeries(file, null, null);
}

/**
 * Travel directions that carry volume anywhere in this loc's CSVs.
 * Pass the merged file for every Flow Type at the loc (Cars+Bikes+…).
 * No column-name or neighbor fallback — a bound that is 0 in every type
 * is not a leg until the user confirms it.
 */
export function locationTravelApproaches(file) {
  return activeApproachesFromSeries(file, null, null);
}

const MOVEMENT_TURN = { L: "left", T: "through", R: "right", U: "uturn" };

/**
 * Travel directions Iterate can offer, including a turn that leaves toward a
 * leg the diagram does not have. A missing west leg has no eastbound through,
 * but a southbound left and a northbound right still travel east, so EB stays
 * a choice. The diagram legs themselves stay on `locationTravelApproaches`.
 */
export function travelApproachesIncludingTurns(file) {
  const live = new Set(locationTravelApproaches(file));
  const intervals = file?.intervals || [];
  const series = file?.series || {};
  if (!intervals.length) return [...live];
  for (const mv of file?.movements || []) {
    const parsed = parseMovementLeg(mv);
    const turn = MOVEMENT_LEG_RE.exec(String(mv || "").trim())?.[3]?.toUpperCase();
    const template = MOVEMENT_TURN[turn];
    if (!parsed || !template || template === "through") continue;
    const dest = arrowDestinationApproach(template, parsed.approach);
    if (!dest || live.has(dest)) continue;
    const values = series[mv]?.values || [];
    for (let i = 0; i < intervals.length; i += 1) {
      const v = values[i];
      if (v == null) continue;
      if (Number(v) > 0) {
        live.add(dest);
        break;
      }
    }
  }
  return APPROACH_ORDER.filter((approach) => live.has(approach));
}

/**
 * The leg each bound owns: NB traffic enters from the south, so NB volume
 * proves the SOUTH arm. One bound therefore lights exactly one arm — a bound
 * counted as 0 across the loc leaves its arm shaded with a confirm checkbox.
 */
export function physicalSidesFromTravel(travel) {
  const sides = new Set(
    (travel || []).map((a) => APPROACH_OPPOSITE[a] || a),
  );
  return APPROACH_ORDER.filter((s) => sides.has(s));
}

/** Arms that exist on the schematic (volume in CSV), before user confirm. */
export function volumeSchematicSides(file, geometryFile = null, fromMin = null, toMin = null) {
  const travel = locationTravelApproaches(geometryFile || file);
  const fromTravel = new Set(physicalSidesFromTravel(travel));
  const slots = file && fromMin != null && toMin != null
    ? startSlotValues(file, fromMin, toMin)
    : null;
  const fromSlots = new Set(physicalSidesFromSlotValues(slots));
  return APPROACH_ORDER.filter((side) => fromTravel.has(side) || fromSlots.has(side));
}

/**
 * Same arms the schematic treats as real: travel, raw slot chips, and
 * orientation-remapped chips. A cyan In/Out tip is never left inactive.
 */
export function connectionVolumeSides(
  file,
  geometryFile = null,
  fromMin = null,
  toMin = null,
  northApproach = null,
) {
  const volume = volumeSchematicSides(file, geometryFile, fromMin, toMin);
  const slots = file && fromMin != null && toMin != null
    ? startSlotValues(file, fromMin, toMin)
    : null;
  const shown = physicalSidesFromSlotValues(
    remapSlotValuesForOrientation(slots, northApproach),
  );
  return APPROACH_ORDER.filter((side) => volume.includes(side) || shown.includes(side));
}

/** Numbered extra legs (E2, S2…) that carry traffic — same zero test. */
export function activeExtraLegs(file, fromMin = null, toMin = null) {
  const intervals = file?.intervals || [];
  const series = file?.series || {};
  if (!intervals.length) return [];

  const inWindow = intervals.map((iv) => {
    const mins = intervalMinutes(iv);
    if (mins == null) return false;
    if (fromMin != null && mins < fromMin) return false;
    if (toMin != null && mins > toMin) return false;
    return true;
  });

  const byId = new Map();
  for (const mv of file?.movements || []) {
    const parsed = parseMovementLeg(mv);
    if (!parsed || !parsed.extra) continue;
    if (byId.has(parsed.id)) continue;
    const values = series[mv]?.values || [];
    for (let i = 0; i < intervals.length; i += 1) {
      if (!inWindow[i]) continue;
      const v = values[i];
      if (v == null) continue;
      if (Number(v) > 0) {
        byId.set(parsed.id, {
          id: parsed.id,
          approach: parsed.approach,
          letter: parsed.letter,
          extra: parsed.extra,
        });
        break;
      }
    }
  }
  return [...byId.values()];
}

/**
 * Approaches (cardinal names) for a pin. Prefers legs that carry traffic in
 * the selected window, then any traffic in the whole file, then the raw column
 * list, then a geography guess.
 */
export function approachesForPin(
  file,
  pin,
  neighborPins = [],
  estimateFn,
  fromMin = null,
  toMin = null,
) {
  const inWindow = activeApproachesFromSeries(file, fromMin, toMin);
  if (inWindow.length) return inWindow;

  const wholeFile = activeApproachesFromSeries(file, null, null);
  if (wholeFile.length) return wholeFile;

  const fromFile = legsFromFileMovements(file)
    .filter((leg) => !leg.extra)
    .map((leg) => leg.approach);
  if (fromFile.length) {
    return APPROACH_ORDER.filter((a) => fromFile.includes(a));
  }
  if (typeof estimateFn === "function" && pin) {
    return estimateFn(pin, neighborPins);
  }
  return [...APPROACH_ORDER];
}

/**
 * Travel approaches that should show a through arrow because the physical
 * entry tip has All Flow In/Out counts (even when that bound's *T is 0).
 * NB enters from south → south tip activity ⇒ north through, etc.
 */
export function throughApproachesFromSlotTips(slotValues) {
  const sides = physicalSidesFromSlotValues(slotValues);
  return sides.map((side) => APPROACH_OPPOSITE[side] || side)
    .filter((a) => APPROACH_ORDER.includes(a));
}

/**
 * Auto-plot rows for View Grid Map: one entry per approach × turn that exists
 * in the pin’s CSV movements for the selected period.
 * Labels use All Flow slot totals: "NT (south-out 121, north-in 0)".
 *
 * @param {object} [opts]
 * @param {string[]} [opts.templates] — default all L/T/R/U; traffic-flow seed uses through/left/right
 * @param {string[]} [opts.approaches] — default all cardinals; may be narrowed from nearby pins
 * @param {string[]} [opts.geometryApproaches] — travel dirs that exist physically
 *   (union of every vehicle CSV). Used to drop turns into a missing 3-leg side
 *   without hiding a Flow Type that only uses one direction (e.g. bikes NB-only).
 * @param {Record<string, string>|null} [opts.slotValues] — when set, through is also
 *   seeded for tips that show In/Out even if that approach's T count is 0.
 */
export function buildGridMapArrowRows(file, fromMin, toMin, opts = {}) {
  if (!file || fromMin == null || toMin == null) return [];
  const present = new Set(
    [...(file.movements || [])]
      .map((m) => String(m || "").trim().toUpperCase())
      .filter((m) => m && !isPedsMovement(m)),
  );
  if (!present.size) return [];

  const templates = (opts.templates || ARROW_TEMPLATES).filter((t) => ARROW_TEMPLATES.includes(t));
  const slotTipApproaches = throughApproachesFromSlotTips(opts.slotValues || null);
  const approaches = [...new Set([
    ...(opts.approaches || ARROW_APPROACHES).filter((a) => ARROW_APPROACHES.includes(a)),
    ...slotTipApproaches,
  ])];
  if (!templates.length || !approaches.length) return [];

  const requireVolume = opts.requireVolume !== false;
  const tipActiveByApproach = new Set(slotTipApproaches);
  const geometryList = (opts.geometryApproaches || []).filter((a) => ARROW_APPROACHES.includes(a));
  const travelSet = new Set(geometryList.length ? geometryList : approaches);
  /**
   * A movement also needs the leg it exits through. The leg on the side a
   * vehicle travels toward only exists when the opposite travel direction is
   * counted too, so a 3-leg junction drops turns into the missing side.
   * Counted volume still plots — a quiet opposing direction (typical for
   * bikes) must not hide a real NT/NL/NR in Data Summary.
   */
  const legExistsForDestination = (template, approach) => {
    const dest = arrowDestinationApproach(template, approach);
    if (!dest) return false;
    return travelSet.has(APPROACH_OPPOSITE[dest] || dest);
  };

  const rows = [];

  for (const approach of approaches) {
    for (const template of templates) {
      const movementKeys = movementsForArrow(template, approach);
      if (!movementKeys.length) continue;
      const allow = expandFlowMovementAllowlist(movementKeys);
      const inFile = [...present].some((mv) => allow.has(mv) || movementInFlowAllowlist(mv, allow));
      if (!inFile) continue;

      const totals = fileMovementTotals(file, fromMin, toMin);
      const { present: hasTotal, value } = sumMatchedMovements(totals, movementKeys);
      if (!hasTotal) continue;
      // Through on a tip that already shows In/Out: still draw the glyph so every
      // arm with counts has a through arrow (value may be 0).
      const tipNeedsThrough = template === "through" && tipActiveByApproach.has(approach);
      if (requireVolume && value === 0 && !tipNeedsThrough) continue;
      if (!(Number(value) > 0) && !tipNeedsThrough && !legExistsForDestination(template, approach)) continue;

      rows.push(buildGridMapArrowRow(template, approach, file, fromMin, toMin));
    }
  }
  return rows;
}

/** e.g. NT (south-out 121, north-in 0) — same style as the pin info list. */
export function formatGridMapArrowRowLabel(row) {
  const start = row?.startLabel || "out";
  const end = row?.endLabel || "in";
  return `${row.code} (${start} ${formatPinSlotValue(row?.startValue)}, ${end} ${formatPinSlotValue(row?.endValue)})`;
}
