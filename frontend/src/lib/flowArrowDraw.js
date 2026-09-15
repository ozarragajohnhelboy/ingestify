/**
 * All Flow close-map arrow templates + binding to IN/OUT / slot totals.
 * SVG paths adapted from nds_platform_final prototype.html (placeArrowTemplate).
 */

import {
  expandFlowMovementAllowlist,
  SLOT_COORDS,
  slotsAffectedByMovements,
} from "./flowCompareCore.js";

export const ARROW_TEMPLATES = ["through", "left", "right", "uturn"];
export const ARROW_APPROACHES = ["north", "south", "east", "west"];

const TEMPLATE_TURN = {
  through: "T",
  left: "L",
  right: "R",
  uturn: "U",
};

const APPROACH_LETTER = {
  north: "N",
  south: "S",
  east: "E",
  west: "W",
};

/** Degrees to rotate template SVGs (drawn pointing “up” / −Y). */
export const APPROACH_ROTATION_DEG = {
  north: 0,
  east: 90,
  south: 180,
  west: 270,
};

export const ARROW_TEMPLATE_META = {
  through: { label: "Through", color: "#2563eb" },
  left: { label: "Left Turn", color: "#16a34a" },
  right: { label: "Right Turn", color: "#ea580c" },
  uturn: { label: "U-Turn", color: "#7c3aed" },
};

/** Build SVG inner markup for a template (paths use {c} for color). */
export function arrowTemplateSvgBody(type, size = 40, { decorativeThrough = false } = {}) {
  const s = Math.min(Math.max(Number(size) || 40, 20), 72);
  const sw = Math.max(1.8, s / 10);
  const hs = Math.max(4, s / 4);
  if (type === "through") {
    if (decorativeThrough) {
      // Idle default only: one triangle per lane (in / out), not the tool/bound glyph.
      const t = Math.max(5, s * 0.17);
      const lane = 13;
      return (
        `<polygon points="${-lane},${-t} ${-lane - t * 0.72},${t * 0.55} ${-lane + t * 0.72},${t * 0.55}" fill="{c}"/>` +
        `<polygon points="${lane},${t} ${lane - t * 0.72},${-t * 0.55} ${lane + t * 0.72},${-t * 0.55}" fill="{c}"/>`
      );
    }
    return (
      `<line x1="0" y1="${s}" x2="0" y2="-${s - hs}" stroke="{c}" stroke-width="${sw}" stroke-linecap="square"/>` +
      `<polygon points="0,-${s} -${hs},${-(s - hs)} ${hs},${-(s - hs)}" fill="{c}"/>`
    );
  }
  if (type === "right") {
    // Soft elbow: up from tail, curve into a rightward tip.
    const arm = s * 0.85;
    return (
      `<path d="M0,${s} L0,${hs * 0.2} Q0,0 ${arm * 0.35},0 L${arm},0" fill="none" stroke="{c}" stroke-width="${sw}" stroke-linecap="square" stroke-linejoin="round"/>` +
      `<polygon points="${s},0 ${s - hs * 1.5},-${hs} ${s - hs * 1.5},${hs}" fill="{c}"/>`
    );
  }
  if (type === "left") {
    const arm = s * 0.85;
    return (
      `<path d="M0,${s} L0,${hs * 0.2} Q0,0 -${arm * 0.35},0 L-${arm},0" fill="none" stroke="{c}" stroke-width="${sw}" stroke-linecap="square" stroke-linejoin="round"/>` +
      `<polygon points="-${s},0 -${s - hs * 1.5},${hs} -${s - hs * 1.5},-${hs}" fill="{c}"/>`
    );
  }
  if (type === "uturn") {
    // Road-sign ∩: up, loop on top, down, tip ↓ — same stroke weight as other arrows.
    const w = Math.max(s * 0.34, 8);
    const yBot = s * 0.88;
    const yJoin = -s * 0.05;
    const apex = yJoin - w * 1.25;
    const ah = Math.max(hs, 5);
    return (
      `<path d="M${-w},${yBot} L${-w},${yJoin} C${-w},${apex} ${w},${apex} ${w},${yJoin} L${w},${yBot - ah * 0.2}" fill="none" stroke="{c}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<polygon points="${w},${yBot} ${w - ah * 0.85},${yBot - ah * 1.35} ${w + ah * 0.85},${yBot - ah * 1.35}" fill="{c}"/>`
    );
  }
  return "";
}

/**
 * Shaft path `d` (SVG coords) used for hover dash animation — follows each template.
 * @param {"through"|"left"|"right"|"uturn"} type
 * @param {number} [size]
 */
export function arrowTemplateAnimPath(type, size = 40, overshoot = 0) {
  const s = Math.min(Math.max(Number(size) || 40, 20), 72);
  const extra = Math.max(0, Number(overshoot) || 0);
  const hs = Math.max(4, s / 4);
  if (type === "through") {
    return `M0,${s + extra} L0,${-(s + extra)}`;
  }
  if (type === "right") {
    const arm = s * 0.85;
    return `M0,${s + extra} L0,${hs * 0.2} Q0,0 ${arm * 0.35},0 L${s + extra},0`;
  }
  if (type === "left") {
    const arm = s * 0.85;
    return `M0,${s + extra} L0,${hs * 0.2} Q0,0 -${arm * 0.35},0 L-${s + extra},0`;
  }
  if (type === "uturn") {
    const w = Math.max(s * 0.34, 8);
    const yBot = s * 0.88 + extra;
    const yJoin = -s * 0.05;
    const apex = yJoin - w * 1.25 - extra * 0.35;
    return `M${-w},${yBot} L${-w},${yJoin} C${-w},${apex} ${w},${apex} ${w},${yJoin} L${w},${yBot}`;
  }
  return `M0,${s + extra} L0,${-(s + extra)}`;
}

/**
 * Label anchors in host-box pixels (origin = top-left of the overlay box).
 * Tail / mid / tip track the drawn glyph so turn tips aren't labeled on empty space.
 * @param {"through"|"left"|"right"|"uturn"} template
 * @param {number} box
 */
export function arrowLabelAnchors(template, box) {
  const b = Math.max(Number(box) || 56, 40);
  const cx = b / 2;
  const tail = { x: cx, y: b - 4 };
  if (template === "right") {
    return {
      tail,
      mid: { x: cx + b * 0.22, y: b * 0.42 },
      tip: { x: b - 6, y: b * 0.42 },
    };
  }
  if (template === "left") {
    return {
      tail,
      mid: { x: cx - b * 0.22, y: b * 0.42 },
      tip: { x: 6, y: b * 0.42 },
    };
  }
  if (template === "uturn") {
    // Road-sign ∩: enter up left stem, arc on top, exit down right stem.
    return {
      tail: { x: cx - b * 0.22, y: b * 0.78 },
      mid: { x: cx, y: b * 0.28 },
      tip: { x: cx + b * 0.22, y: b * 0.82 },
    };
  }
  // through
  return {
    tail,
    mid: { x: cx, y: b * 0.5 },
    tip: { x: cx, y: 8 },
  };
}

/**
 * Chevrons that travel along the shaft, like a road chevron sign, to mark a
 * selected arrow. Faint by design so the glyph and value chips stay readable.
 * @returns {string} SVG inner markup (self-contained, no ids to collide)
 */
export function arrowFlowChevronsMarkup(type, {
  color = "#f97316",
  size = 40,
  count = 3,
  durSec = 1.5,
  opacity = 0.5,
} = {}) {
  const s = Math.min(Math.max(Number(size) || 40, 20), 72);
  const extra = s * 0.42;
  const path = arrowTemplateAnimPath(type, s, extra);
  const half = Math.max(4, s * 0.2);
  const sw = Math.max(2, s / 9);
  let out = "";
  for (let i = 0; i < count; i += 1) {
    // Negative begin starts each chevron mid-cycle so they stay evenly spaced.
    const begin = -((durSec * i) / count).toFixed(3);
    out +=
      `<g opacity="${opacity}" pointer-events="none">` +
      `<path d="M${-half * 0.55},${-half} L${half * 0.55},0 L${-half * 0.55},${half}"` +
      ` fill="none" stroke="${color}" stroke-width="${sw}"` +
      ` stroke-linecap="round" stroke-linejoin="round"/>` +
      `<animateMotion dur="${durSec}s" begin="${begin}s" repeatCount="indefinite"` +
      ` rotate="auto" path="${path}"/>` +
      `</g>`;
  }
  return out;
}

export function arrowTemplateSvgMarkup(type, {
  color,
  size = 40,
  decorativeThrough = false,
} = {}) {
  const meta = ARROW_TEMPLATE_META[type] || ARROW_TEMPLATE_META.through;
  const fill = color || meta.color;
  const s = Math.min(Math.max(Number(size) || 40, 20), 72);
  const vb = s + 16;
  const body = arrowTemplateSvgBody(type, s, { decorativeThrough }).replace(/\{c\}/g, fill);
  return {
    viewBox: `-${vb} -${vb} ${vb * 2} ${vb * 2}`,
    body,
    size: s,
    color: fill,
  };
}

/**
 * Auto-plot ids are `{approach}-{template}`. Manual tool ids are `manual-…`.
 * Prefer the id prefix when the layout's approach field drifted.
 */
export function approachFromArrowId(id, fallback = null) {
  const s = String(id || "");
  if (!s || s.startsWith("manual-")) {
    return ARROW_APPROACHES.includes(fallback) ? fallback : null;
  }
  const m = /^(north|south|east|west)(?=-|$)/i.exec(s);
  if (m) return m[1].toLowerCase();
  return ARROW_APPROACHES.includes(fallback) ? fallback : null;
}

/**
 * Idle auto-plot through markers use white lane triangles.
 * Bound reveal + Arrows-tool / manual through keep the classic blue shaft.
 *
 * Auto ids are `{approach}-through`. Prefer that prefix when `approach` on the
 * layout drifted (e.g. after position sync near the hub).
 */
export function isDecorativeThroughArrow(row, valueApproach = null) {
  if (!row || row.template !== "through") return false;
  const id = String(row.id || "");
  if (id.startsWith("manual-")) return false;
  const reveal = String(valueApproach || "").toLowerCase();
  if (!reveal) return true;
  if (reveal === "all") return false;
  const approach = String(
    row.approach || approachFromArrowId(id) || "",
  ).toLowerCase();
  if (approach === reveal) return false;
  if (id === `${reveal}-through`) return false;
  return true;
}

/**
 * Movement codes that feed this arrow (with L/T/R extra-leg expand; U stays listed).
 * @param {"through"|"left"|"right"|"uturn"} template
 * @param {"north"|"south"|"east"|"west"} approach
 * @returns {string[]}
 */
export function movementsForArrow(template, approach) {
  const turn = TEMPLATE_TURN[template];
  const letter = APPROACH_LETTER[approach];
  if (!turn || !letter) return [];
  if (turn === "U") {
    return [...expandFlowMovementAllowlist([`${letter}U`, `${letter}U2`])];
  }
  return [...expandFlowMovementAllowlist([`${letter}${turn}`, `${letter}${turn}2`])];
}

/** Slot keys whose All Flow sum includes any of the arrow movements. */
export function slotsForArrowMovements(movementKeys) {
  return slotsAffectedByMovements(movementKeys);
}

/**
 * @param {Record<string, string|number|null|undefined>} slotValues
 * @param {string[]} movementKeys
 */
export function summarizeArrowBinding(slotValues, movementKeys) {
  const movements = [...new Set(
    (movementKeys || []).map((m) => String(m || "").trim().toUpperCase()).filter(Boolean),
  )];
  const slots = slotsForArrowMovements(movements);
  let total = 0;
  let hasNull = false;
  const parts = [];
  for (const slot of slots) {
    const raw = slotValues?.[slot];
    if (raw === "null" || raw === null) {
      hasNull = true;
      parts.push({ slot, value: null });
      continue;
    }
    if (raw === undefined || raw === "") {
      parts.push({ slot, value: 0 });
      continue;
    }
    const n = Number(raw);
    const v = Number.isFinite(n) ? n : 0;
    total += v;
    parts.push({ slot, value: v });
  }
  return {
    movements,
    slots,
    parts,
    total: hasNull ? null : total,
    label: hasNull ? "null" : String(total),
  };
}

/** Read a pin-grid cell as a display string. */
export function formatSlotValue(raw) {
  if (raw === "null" || raw === null) return "null";
  if (raw === undefined || raw === "") return "0";
  const n = Number(raw);
  return Number.isFinite(n) ? String(n) : String(raw);
}

/**
 * Among All Flow slots touched by this arrow, pick start (tail) + end (tip) in
 * travel order. Approach = travel direction (e.g. west through: east→west, so
 * tail = east-side slot, tip = west-side slot — matching the pin grid).
 */
export function arrowEndpointSlots(approach, movementKeys) {
  const slots = slotsForArrowMovements(movementKeys);
  if (!slots.length) return { startSlot: null, endSlot: null, slots: [] };
  if (slots.length === 1) {
    return { startSlot: slots[0], endSlot: slots[0], slots };
  }

  const scored = slots.map((slot) => {
    const c = SLOT_COORDS[slot] || { x: 0.5, y: 0.5 };
    return { slot, x: c.x, y: c.y };
  });

  const dir = ARROW_APPROACHES.includes(approach) ? approach : "north";
  let ordered;
  if (dir === "west") {
    // Travel west: east (high x) → west (low x)
    ordered = [...scored].sort((a, b) => b.x - a.x || a.y - b.y);
  } else if (dir === "east") {
    ordered = [...scored].sort((a, b) => a.x - b.x || a.y - b.y);
  } else if (dir === "north") {
    // Travel north: south (high y) → north (low y)
    ordered = [...scored].sort((a, b) => b.y - a.y || a.x - b.x);
  } else {
    // south: north (low y) → south (high y)
    ordered = [...scored].sort((a, b) => a.y - b.y || a.x - b.x);
  }

  return {
    startSlot: ordered[0].slot,
    endSlot: ordered[ordered.length - 1].slot,
    slots,
  };
}

/** Opposite cardinal for travel-label pairing (west through → east-out / west-in). */
const OPPOSITE_APPROACH = {
  north: "south",
  south: "north",
  east: "west",
  west: "east",
};

/** Destination after a right turn (RH traffic) from an approach. */
const RIGHT_TURN_DEST = {
  north: "east",
  east: "south",
  south: "west",
  west: "north",
};

/** Destination after a left turn (RH traffic) from an approach. */
const LEFT_TURN_DEST = {
  north: "west",
  west: "south",
  south: "east",
  east: "north",
};

/**
 * Travel direction a movement ends up in: through keeps its direction, turns
 * bend to the side. Used to reject movements that would exit a leg the
 * intersection does not have (e.g. a right turn to south at a 3-leg).
 */
export function arrowDestinationApproach(template, approach) {
  const dir = ARROW_APPROACHES.includes(approach) ? approach : null;
  if (!dir) return null;
  if (template === "right") return RIGHT_TURN_DEST[dir] || null;
  if (template === "left") return LEFT_TURN_DEST[dir] || null;
  if (template === "uturn") return OPPOSITE_APPROACH[dir] || null;
  return dir;
}

function titleCaseDir(dir) {
  const s = String(dir || "");
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}

/**
 * Travel labels for an arrow:
 * - through west → East-Out / West-In
 * - WR (west right → north) → East-Out / North-In
 * - WL (west left → south) → East-Out / South-In
 * - EU (east u-turn) → East-In / East-Out
 */
export function arrowTravelLabels(approach, template = "through") {
  const dir = ARROW_APPROACHES.includes(approach) ? approach : "north";
  const kind = ARROW_TEMPLATES.includes(template) ? template : "through";

  if (kind === "uturn") {
    return {
      startLabel: `${titleCaseDir(dir)}-In`,
      endLabel: `${titleCaseDir(dir)}-Out`,
    };
  }

  const from = OPPOSITE_APPROACH[dir] || "south";
  if (kind === "through") {
    return {
      startLabel: `${titleCaseDir(from)}-Out`,
      endLabel: `${titleCaseDir(dir)}-In`,
    };
  }

  const dest = kind === "right" ? RIGHT_TURN_DEST[dir] : LEFT_TURN_DEST[dir];
  return {
    startLabel: `${titleCaseDir(from)}-Out`,
    endLabel: `${titleCaseDir(dest)}-In`,
  };
}

/** Canonical movement code for an arrow (e.g. WR, NT, EU). */
export function arrowMovementCode(template, approach) {
  const turn = TEMPLATE_TURN[template];
  const letter = APPROACH_LETTER[approach];
  if (!turn || !letter) return "";
  return `${letter}${turn}`;
}

/**
 * Dual endpoint values + travel labels for close-map arrows.
 * Movement code (WT/WR/…) is shown separately on the arrow body.
 */
export function arrowBadgeModel(slotValues, arrow) {
  const movementCode = arrowMovementCode(arrow?.template, arrow?.approach);
  const { startSlot, endSlot, slots } = arrowEndpointSlots(
    arrow?.approach,
    arrow?.movementKeys,
  );
  const travel = arrowTravelLabels(arrow?.approach, arrow?.template);
  const startValue = startSlot ? formatSlotValue(slotValues?.[startSlot]) : "—";
  const endValue = endSlot ? formatSlotValue(slotValues?.[endSlot]) : "—";
  return {
    movementCode,
    slots,
    startSlot,
    endSlot,
    startValue,
    endValue,
    startLabel: travel.startLabel,
    endLabel: travel.endLabel,
    startCaption: travel.startLabel,
    endCaption: travel.endLabel,
    /** @deprecated kept for older callers — prefer start/end */
    editSlot: endSlot || startSlot,
    valueLabel: endValue,
    badgeText: movementCode ? `${movementCode} · ${endValue}` : endValue,
  };
}

/**
 * Write one All Flow slot from an arrow badge edit.
 * @returns {Record<string, string>|null}
 */
export function applyArrowBadgeValue(slotKey, nextRaw) {
  const key = String(slotKey || "").trim().toUpperCase();
  if (!key) return null;
  const trimmed = String(nextRaw ?? "").trim();
  if (trimmed === "") return { [key]: "" };
  if (trimmed.toLowerCase() === "null") return { [key]: "null" };
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  return { [key]: String(n) };
}

export function newArrowId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `arrow-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Offset lat/lng a few meters along an approach (for default place near pin).
 * @param {number} lat
 * @param {number} lng
 * @param {"north"|"south"|"east"|"west"} approach
 * @param {number} [meters]
 */
export function offsetLatLngByApproach(lat, lng, approach, meters = 18) {
  const dLat = meters / 111320;
  const dLng = meters / (111320 * Math.cos((Number(lat) * Math.PI) / 180) || 1);
  if (approach === "north") return { lat: lat + dLat, lng };
  if (approach === "south") return { lat: lat - dLat, lng };
  if (approach === "east") return { lat, lng: lng + dLng };
  if (approach === "west") return { lat, lng: lng - dLng };
  return { lat, lng };
}

/**
 * Compass bearing from one point to another, in degrees clockwise from true north.
 * @param {number} lat1
 * @param {number} lng1
 * @param {number} lat2
 * @param {number} lng2
 * @returns {number} 0–360
 */
export function bearingBetween(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2))
    - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** Nearest cardinal approach for a compass bearing (0–360). */
export function approachFromBearing(bearingDeg) {
  const b = (((Number(bearingDeg) || 0) % 360) + 360) % 360;
  if (b >= 315 || b < 45) return "north";
  if (b < 135) return "east";
  if (b < 225) return "south";
  return "west";
}

/**
 * Which intersection leg an arrow sits on (SVG: +x east, +y south, center 200,200).
 * Bottom of the map = northbound approach, right side = westbound, etc.
 */
export function approachFromScreenPosition(x, y, cx = 200, cy = 200, fallback = "north") {
  const dx = Number(x) - cx;
  const dy = Number(y) - cy;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return fallback;
  if (Math.hypot(dx, dy) < 28) return ARROW_APPROACHES.includes(fallback) ? fallback : "north";
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "west" : "east";
  return dy >= 0 ? "north" : "south";
}

/** Snap rotations for Flip → Up / Right / Down / Left (glyph tip / U-loop). */
export const FACE_ROTATION_DEG = {
  "face-up": 0,
  "face-right": 90,
  "face-down": 180,
  "face-left": 270,
};

/** Closest arrow center to a point, within maxDist (SVG units). */
export function nearestArrowLayoutId(pt, layouts, maxDist) {
  if (!pt || !layouts?.length) return null;
  const maxD2 = maxDist * maxDist;
  let best = null;
  let bestD = maxD2;
  for (const a of layouts) {
    if (!a?.id || !Number.isFinite(a.x) || !Number.isFinite(a.y)) continue;
    const d = (pt.x - a.x) ** 2 + (pt.y - a.y) ** 2;
    if (d <= bestD) {
      bestD = d;
      best = a.id;
    }
  }
  return best;
}

/**
 * Keep layout.approach + code aligned with facing and/or map position
 * so the traffic-flow list (NT / SL / …) follows the glyph.
 */
export function syncLayoutDirection(layout, source = "rotation") {
  if (!layout) return layout;
  const rotation = (((Number(layout.rotation) || 0) % 360) + 360) % 360;
  const template = ARROW_TEMPLATES.includes(layout.template) ? layout.template : "through";
  const approach = source === "position"
    ? approachFromScreenPosition(layout.x, layout.y, 200, 200, layout.approach)
    : approachFromBearing(rotation);
  const code = arrowMovementCode(template, approach);
  if (
    layout.approach === approach
    && layout.code === code
    && layout.rotation === rotation
  ) {
    return layout;
  }
  return { ...layout, rotation, approach, code };
}

export const ARROW_SIZE_MIN = 24;
export const ARROW_SIZE_MAX = 72;
export const ARROW_SIZE_STEP = 4;
export const ARROW_ROTATE_STEP = 15;

/**
 * @param {{
 *   template: string;
 *   approach?: string;
 *   lat: number;
 *   lng: number;
 *   rotation?: number;
 *   flipped?: boolean;
 *   flipX?: boolean;
 *   flipY?: boolean;
 *   color?: string;
 *   size?: number;
 * }} opts
 */
export function createFlowArrow(opts) {
  const template = ARROW_TEMPLATES.includes(opts.template) ? opts.template : "through";
  const rotation = Number.isFinite(opts.rotation)
    ? ((Number(opts.rotation) % 360) + 360) % 360
    : null;
  const approach = ARROW_APPROACHES.includes(opts.approach)
    ? opts.approach
    : approachFromBearing(rotation ?? 0);
  const meta = ARROW_TEMPLATE_META[template];
  const movementKeys = movementsForArrow(template, approach);
  const sizeRaw = Number(opts.size) || 40;
  const size = Math.min(ARROW_SIZE_MAX, Math.max(ARROW_SIZE_MIN, sizeRaw));
  const flipX = opts.flipX != null ? Boolean(opts.flipX) : Boolean(opts.flipped);
  const flipY = Boolean(opts.flipY);
  return {
    id: newArrowId(),
    template,
    approach,
    lat: Number(opts.lat),
    lng: Number(opts.lng),
    rotation: rotation ?? (APPROACH_ROTATION_DEG[approach] || 0),
    flipX,
    flipY,
    // legacy alias kept in sync for older sessions
    flipped: flipX,
    color: opts.color || meta.color,
    size,
    movementKeys,
  };
}

/** Patch a placed arrow and keep approach/movement keys in sync with rotation. */
export function updateFlowArrow(arrow, patch = {}) {
  const next = { ...arrow, ...patch };
  if (Number.isFinite(next.rotation)) {
    next.rotation = (((Number(next.rotation) % 360) + 360) % 360);
  }
  if (Number.isFinite(next.size)) {
    next.size = Math.min(ARROW_SIZE_MAX, Math.max(ARROW_SIZE_MIN, Number(next.size)));
  }
  if (patch.flipped != null && patch.flipX == null) {
    next.flipX = Boolean(patch.flipped);
  }
  if (patch.flipX != null) next.flipped = Boolean(next.flipX);
  if (patch.rotation != null || patch.approach != null || patch.template != null) {
    const approach = ARROW_APPROACHES.includes(patch.approach)
      ? patch.approach
      : approachFromBearing(next.rotation);
    next.approach = approach;
    next.movementKeys = movementsForArrow(next.template, approach);
  }
  return next;
}

/** Mirror of the former close-map arrow placement radius. */
const SLD_ARROW_RADIUS_M = 80;

/**
 * Shared geometry for the corridor SLD: projects pins onto a rectangle and
 * groups them into NS/EW "roads" (unique lng / lat buckets). Nodes are then
 * snapped onto their road intersection so the schematic always lines up
 * cleanly (real-world lat/lng rarely forms a perfect grid on its own).
 */
export function computeSldGeometry({ pins: rawPins, focusPinId, width, height }) {
  const pins = (rawPins || []).filter(
    (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng),
  );
  if (!pins.length) return null;

  const W = width || 720;
  const H = height || 480;

  const lats = pins.map((p) => p.lat);
  const lngs = pins.map((p) => p.lng);
  let minLat = Math.min(...lats);
  let maxLat = Math.max(...lats);
  let minLng = Math.min(...lngs);
  let maxLng = Math.max(...lngs);
  // Pad single-pin / tiny span so a cross corridor still has room
  const latPad = Math.max((maxLat - minLat) * 0.35, 0.0008);
  const lngPad = Math.max((maxLng - minLng) * 0.35, 0.0008);
  minLat -= latPad;
  maxLat += latPad;
  minLng -= lngPad;
  maxLng += lngPad;

  // Generous padding so a maximized modal still keeps labels inside the frame.
  const PAD_L = Math.max(36, Math.round(W * 0.06));
  const PAD_R = Math.max(36, Math.round(W * 0.06));
  const PAD_T = Math.max(36, Math.round(H * 0.08));
  const PAD_B = Math.max(44, Math.round(H * 0.10));
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const toXY = (lat, lng) => ({
    x: PAD_L + ((lng - minLng) / (maxLng - minLng || 1)) * plotW,
    y: PAD_T + ((maxLat - lat) / (maxLat - minLat || 1)) * plotH,
  });

  // Unique NS (by lng buckets) and EW (by lat buckets) corridor lines
  const nsLines = [];
  const ewLines = [];
  const lngTol = (maxLng - minLng) / 8 || 0.0003;
  const latTol = (maxLat - minLat) / 8 || 0.0003;
  for (const p of pins) {
    if (!nsLines.some((n) => Math.abs(n.lng - p.lng) < lngTol)) {
      nsLines.push({ lng: p.lng });
    }
    if (!ewLines.some((e) => Math.abs(e.lat - p.lat) < latTol)) {
      ewLines.push({ lat: p.lat });
    }
  }
  // Ensure at least a cross through the focus / first pin (prototype corridor look)
  const focus = pins.find((p) => p.id === focusPinId) || pins[0];
  if (!nsLines.some((n) => Math.abs(n.lng - focus.lng) < lngTol)) {
    nsLines.push({ lng: focus.lng });
  }
  if (!ewLines.some((e) => Math.abs(e.lat - focus.lat) < latTol)) {
    ewLines.push({ lat: focus.lat });
  }
  if (!nsLines.length) nsLines.push({ lng: focus.lng });
  if (!ewLines.length) ewLines.push({ lat: focus.lat });

  const nearestLine = (lines, key, value) => {
    let best = lines[0];
    let bestDist = Infinity;
    for (const line of lines) {
      const dist = Math.abs(line[key] - value);
      if (dist < bestDist) {
        bestDist = dist;
        best = line;
      }
    }
    return best;
  };

  /** Snap a pin onto the exact intersection of its nearest NS/EW road. */
  const snap = (p) => {
    const ns = nearestLine(nsLines, "lng", p.lng);
    const ew = nearestLine(ewLines, "lat", p.lat);
    return toXY(ew.lat, ns.lng);
  };

  return { pins, focus, W, H, toXY, nsLines, ewLines, snap };
}

/**
 * Build a prototype-style corridor SLD SVG for pins (view-only). Arrows are
 * laid out separately via `buildCorridorSldArrowLayout` so callers can render
 * them as interactive (hoverable) overlays instead of baking values into SVG.
 * @param {{
 *   pins: { id: string; lat: number; lng: number; label: string }[];
 *   focusPinId?: string;
 *   width?: number;
 *   height?: number;
 * }} opts
 */
export function buildCorridorSldSvg(opts) {
  const W = opts.width || 720;
  const H = opts.height || 480;
  const BG = "#f0f0f0";
  const GF = "#d4d8e0";
  const GB = "#c0c4cc";
  const ROAD = "#cc2200";
  const SIGN_BG = "#1a5c3a";
  const SIGN_TC = "#fff";

  const esc = (s) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const geo = computeSldGeometry({ pins: opts.pins, focusPinId: opts.focusPinId, width: W, height: H });
  if (!geo) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="${BG}"/><text x="50%" y="50%" text-anchor="middle" fill="#7a90b0" font-family="Arial" font-size="13">No pin geometry for diagram</text></svg>`;
  }
  const { pins, focus, nsLines, ewLines, toXY, snap } = geo;

  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  s += `<defs><filter id="nds-sld-sh"><feDropShadow dx="0" dy="1" stdDeviation="1.5" flood-opacity="0.15"/></filter></defs>`;
  s += `<rect width="${W}" height="${H}" fill="${BG}"/>`;
  for (let gx = 0; gx <= W; gx += 16) {
    s += `<line x1="${gx}" y1="0" x2="${gx}" y2="${H}" stroke="${GF}" stroke-width="0.4"/>`;
  }
  for (let gy = 0; gy <= H; gy += 16) {
    s += `<line x1="0" y1="${gy}" x2="${W}" y2="${gy}" stroke="${GF}" stroke-width="0.4"/>`;
  }
  for (let gx = 0; gx <= W; gx += 80) {
    s += `<line x1="${gx}" y1="0" x2="${gx}" y2="${H}" stroke="${GB}" stroke-width="0.8"/>`;
  }
  for (let gy = 0; gy <= H; gy += 80) {
    s += `<line x1="0" y1="${gy}" x2="${W}" y2="${gy}" stroke="${GB}" stroke-width="0.8"/>`;
  }

  // NS / EW corridor roads only — no street-name signs (loc index lives on the pin boxes).
  for (const line of nsLines) {
    const { x } = toXY(focus.lat, line.lng);
    s += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${ROAD}" stroke-width="1.6"/>`;
  }
  for (const line of ewLines) {
    const { y } = toXY(line.lat, focus.lng);
    s += `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${ROAD}" stroke-width="1.6"/>`;
  }

  // Loc-index name boxes at each snapped intersection (no circular pin dots).
  for (const p of pins) {
    const { x, y } = snap(p);
    const isFocus = p.id === focus.id;
    const loc = String(p.label || "").trim().slice(0, 12);
    if (!loc) continue;
    const tw = loc.length * 7 + 16;
    const th = 18;
    s += `<rect x="${x - tw / 2}" y="${y - th / 2}" width="${tw}" height="${th}" rx="3" fill="${isFocus ? "#1a2a4a" : SIGN_BG}" filter="url(#nds-sld-sh)"/>`;
    s += `<text x="${x}" y="${y + 4}" text-anchor="middle" font-family="Arial,sans-serif" font-size="11" font-weight="700" fill="${SIGN_TC}">${esc(loc)}</text>`;
  }

  s += `</svg>`;
  return s;
}

/**
 * Layout + data-availability for each plotted arrow on the corridor SLD.
 * Arrows are drawn around the focus pin using the same relative east/north
 * offsets as the close map (so WT stays west of ET, etc.), then fanned a little
 * when several arrows share an approach so they do not collapse into one line.
 * @param {{
 *   pins: { id: string; lat: number; lng: number; label: string }[];
 *   focusPinId?: string;
 *   arrows: object[];
 *   valuesByPinId?: Record<string, Record<string, string|number>>;
 *   width?: number;
 *   height?: number;
 * }} opts
 */
export function buildCorridorSldArrowLayout(opts) {
  const geo = computeSldGeometry({ pins: opts.pins, focusPinId: opts.focusPinId, width: opts.width, height: opts.height });
  if (!geo) return [];
  const { focus, snap, W, H } = geo;
  const arrows = opts.arrows || [];
  const valuesByPinId = opts.valuesByPinId || {};
  const pinVals = valuesByPinId[opts.focusPinId] || valuesByPinId[focus.id] || {};
  const focusXY = snap(focus);

  // Local metres→pixels around the focus pin (independent of corridor span).
  const radiusPx = Math.min(W, H) * 0.22;
  const pxPerM = radiusPx / SLD_ARROW_RADIUS_M;
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos((focus.lat * Math.PI) / 180) || 111320;
  const approachFallback = {
    north: { dx: 0, dy: -radiusPx * 0.55 },
    south: { dx: 0, dy: radiusPx * 0.55 },
    east: { dx: radiusPx * 0.55, dy: 0 },
    west: { dx: -radiusPx * 0.55, dy: 0 },
  };

  // Count per approach so same-direction arrows can fan out cleanly.
  const approachCounts = {};
  const approachIndex = {};
  for (const arrow of arrows) {
    const key = arrow.approach || "north";
    approachIndex[arrow.id] = approachCounts[key] || 0;
    approachCounts[key] = (approachCounts[key] || 0) + 1;
  }

  return arrows.map((arrow) => {
    const approach = arrow.approach || "north";
    let dx;
    let dy;
    if (Number.isFinite(arrow.lat) && Number.isFinite(arrow.lng)) {
      dx = (arrow.lng - focus.lng) * mPerDegLng * pxPerM;
      dy = -(arrow.lat - focus.lat) * mPerDegLat * pxPerM;
      // If the arrow landed almost on the pin, fall back to approach slot.
      if (Math.hypot(dx, dy) < 8) {
        const off = approachFallback[approach] || approachFallback.north;
        dx = off.dx;
        dy = off.dy;
      }
    } else {
      const off = approachFallback[approach] || approachFallback.north;
      dx = off.dx;
      dy = off.dy;
    }

    // Fan siblings that share an approach so WT/ET don't merge into one stroke.
    const siblings = approachCounts[approach] || 1;
    const idx = approachIndex[arrow.id] || 0;
    if (siblings > 1) {
      const spread = 18;
      const shift = (idx - (siblings - 1) / 2) * spread;
      if (approach === "north" || approach === "south") dx += shift;
      else dy += shift;
    }

    const rot = arrow.rotation ?? (APPROACH_ROTATION_DEG[approach] || 0);
    const badge = arrowBadgeModel(pinVals, arrow);
    const slots = slotsForArrowMovements(arrow.movementKeys);
    const hasData = slots.some((slot) => {
      const raw = pinVals?.[slot];
      return raw !== undefined && raw !== null && String(raw).trim() !== "";
    });
    const size = Math.max(22, Math.min(48, Math.round((arrow.size || 40) * 0.7)));
    return {
      id: arrow.id,
      // Tail anchor — matches how the close map pins an arrow to its lat/lng.
      x: Math.max(8, Math.min(W - 8, focusXY.x + dx)),
      y: Math.max(8, Math.min(H - 8, focusXY.y + dy)),
      rot,
      flipX: Boolean(arrow.flipX ?? arrow.flipped),
      flipY: Boolean(arrow.flipY),
      template: arrow.template,
      color: arrow.color || "#1a2a4a",
      size,
      slots,
      hasData,
      badge,
    };
  });
}
