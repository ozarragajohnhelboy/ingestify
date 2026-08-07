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
export function arrowTemplateSvgBody(type, size = 40) {
  const s = Math.min(Math.max(Number(size) || 40, 20), 72);
  const sw = Math.max(1.8, s / 10);
  const hs = Math.max(4, s / 4);
  if (type === "through") {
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
    // Letter-U / horseshoe: wide bowl, short stems so it still reads as "U"
    // after map rotation (long stems + tiny arc looked like a hook/P).
    // Opens toward tip direction (SVG −Y); exit = right stem + arrowhead.
    // Arc sweep=1 (clockwise) puts the bowl at +Y — sweep=0 would loop upward into a P.
    const w = Math.max(s * 0.58, 13);
    const yTop = -(s * 0.52);
    const yArc = s * 0.08;
    const swU = Math.max(sw * 1.05, 2.2);
    return (
      `<path d="M${-w},${yTop} L${-w},${yArc} A${w},${w} 0 0,1 ${w},${yArc} L${w},${yTop}" fill="none" stroke="{c}" stroke-width="${swU}" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<polygon points="${w},${yTop - hs * 0.15} ${w - hs * 0.95},${yTop + hs * 1.05} ${w + hs * 0.95},${yTop + hs * 1.05}" fill="{c}"/>`
    );
  }
  return "";
}

/**
 * Shaft path `d` (SVG coords) used for hover dash animation — follows each template.
 * @param {"through"|"left"|"right"|"uturn"} type
 * @param {number} [size]
 */
export function arrowTemplateAnimPath(type, size = 40) {
  const s = Math.min(Math.max(Number(size) || 40, 20), 72);
  const hs = Math.max(4, s / 4);
  if (type === "through") {
    return `M0,${s} L0,${-(s - hs)}`;
  }
  if (type === "right") {
    const arm = s * 0.85;
    return `M0,${s} L0,${hs * 0.2} Q0,0 ${arm * 0.35},0 L${arm},0`;
  }
  if (type === "left") {
    const arm = s * 0.85;
    return `M0,${s} L0,${hs * 0.2} Q0,0 -${arm * 0.35},0 L-${arm},0`;
  }
  if (type === "uturn") {
    const w = Math.max(s * 0.58, 13);
    const yTop = -(s * 0.52);
    const yArc = s * 0.08;
    return `M${-w},${yTop} L${-w},${yArc} A${w},${w} 0 0,1 ${w},${yArc} L${w},${yTop}`;
  }
  return `M0,${s} L0,${-(s - hs)}`;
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
    // Wide horseshoe: tail/tip near open end (top), mid at the bowl.
    return {
      tail: { x: cx - b * 0.28, y: b * 0.22 },
      mid: { x: cx, y: b * 0.72 },
      tip: { x: cx + b * 0.28, y: b * 0.18 },
    };
  }
  // through
  return {
    tail,
    mid: { x: cx, y: b * 0.5 },
    tip: { x: cx, y: 8 },
  };
}

export function arrowTemplateSvgMarkup(type, { color, size = 40 } = {}) {
  const meta = ARROW_TEMPLATE_META[type] || ARROW_TEMPLATE_META.through;
  const fill = color || meta.color;
  const s = Math.min(Math.max(Number(size) || 40, 20), 72);
  const vb = s + 16;
  const body = arrowTemplateSvgBody(type, s).replace(/\{c\}/g, fill);
  return {
    viewBox: `-${vb} -${vb} ${vb * 2} ${vb * 2}`,
    body,
    size: s,
    color: fill,
  };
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

/**
 * Build a prototype-style corridor SLD SVG for pins + user arrows (view-only).
 * @param {{
 *   pins: { id: string; lat: number; lng: number; label: string; name?: string }[];
 *   focusPinId?: string;
 *   arrows: object[];
 *   valuesByPinId?: Record<string, Record<string, string|number>>;
 *   width?: number;
 *   height?: number;
 * }} opts
 */
export function buildCorridorSldSvg(opts) {
  const pins = (opts.pins || []).filter(
    (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng),
  );
  const arrows = opts.arrows || [];
  const focusPinId = opts.focusPinId;
  const valuesByPinId = opts.valuesByPinId || {};

  const W = opts.width || 720;
  const H = opts.height || 480;
  const BG = "#f0f0f0";
  const GF = "#d4d8e0";
  const GB = "#c0c4cc";
  const ROAD = "#cc2200";
  const NODE = "#6688aa";
  const SIGN_BG = "#1a5c3a";
  const SIGN_TC = "#fff";

  const esc = (s) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  if (!pins.length) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="${BG}"/><text x="50%" y="50%" text-anchor="middle" fill="#7a90b0" font-family="Arial" font-size="13">No pin geometry for diagram</text></svg>`;
  }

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

  const PAD_L = 160;
  const PAD_R = 80;
  const PAD_T = 60;
  const PAD_B = 50;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const toXY = (lat, lng) => {
    const x = PAD_L + ((lng - minLng) / (maxLng - minLng || 1)) * plotW;
    const y = PAD_T + ((maxLat - lat) / (maxLat - minLat || 1)) * plotH;
    return { x, y };
  };

  // Unique NS (by lng buckets) and EW (by lat buckets) corridor lines
  const nsLines = [];
  const ewLines = [];
  const lngTol = (maxLng - minLng) / 8 || 0.0003;
  const latTol = (maxLat - minLat) / 8 || 0.0003;
  const streetLabel = (p) => String(p.name || p.label || "").trim();
  for (const p of pins) {
    if (!nsLines.some((n) => Math.abs(n.lng - p.lng) < lngTol)) {
      nsLines.push({ lng: p.lng, name: streetLabel(p) });
    }
    if (!ewLines.some((e) => Math.abs(e.lat - p.lat) < latTol)) {
      ewLines.push({ lat: p.lat, name: streetLabel(p) });
    }
  }
  // Ensure at least a cross through the focus / first pin (prototype corridor look)
  const focus = pins.find((p) => p.id === focusPinId) || pins[0];
  if (!nsLines.some((n) => Math.abs(n.lng - focus.lng) < lngTol)) {
    nsLines.push({ lng: focus.lng, name: streetLabel(focus) });
  }
  if (!ewLines.some((e) => Math.abs(e.lat - focus.lat) < latTol)) {
    ewLines.push({ lat: focus.lat, name: streetLabel(focus) });
  }
  if (!nsLines.length) nsLines.push({ lng: focus.lng, name: streetLabel(focus) });
  if (!ewLines.length) ewLines.push({ lat: focus.lat, name: streetLabel(focus) });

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

  // NS roads
  for (const line of nsLines) {
    const { x } = toXY(focus.lat, line.lng);
    s += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${ROAD}" stroke-width="1.6"/>`;
    const label = (line.name || "N–S").slice(0, 28);
    const tw = label.length * 6.5 + 24;
    s += `<g transform="translate(${x + 14},${H / 2}) rotate(90)">`;
    s += `<rect x="${-tw / 2}" y="-11" width="${tw}" height="22" rx="3" fill="${SIGN_BG}" filter="url(#nds-sld-sh)"/>`;
    s += `<text x="0" y="5" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="${SIGN_TC}">${esc(label)}</text>`;
    s += `</g>`;
  }

  // EW roads
  for (const line of ewLines) {
    const { y } = toXY(line.lat, focus.lng);
    s += `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${ROAD}" stroke-width="1.6"/>`;
    const label = (line.name || "E–W").slice(0, 28);
    const tw = label.length * 6.5 + 24;
    s += `<rect x="4" y="${y - 22}" width="${tw}" height="21" rx="3" fill="${SIGN_BG}" filter="url(#nds-sld-sh)"/>`;
    s += `<text x="${4 + tw / 2}" y="${y - 7}" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="${SIGN_TC}">${esc(label)}</text>`;
  }

  // Intersection nodes
  for (const p of pins) {
    const { x, y } = toXY(p.lat, p.lng);
    const isFocus = p.id === focusPinId;
    s += `<circle cx="${x}" cy="${y}" r="${isFocus ? 7 : 5}" fill="${NODE}" stroke="#fff" stroke-width="1.5"/>`;
    const loc = (p.label || p.name || "").slice(0, 12);
    if (loc) {
      const tw = loc.length * 7 + 16;
      s += `<rect x="${x - tw / 2}" y="${y + 10}" width="${tw}" height="18" rx="3" fill="${isFocus ? "#1a2a4a" : SIGN_BG}"/>`;
      s += `<text x="${x}" y="${y + 23}" text-anchor="middle" font-family="Arial,sans-serif" font-size="11" font-weight="700" fill="#fff">${esc(loc)}</text>`;
    }
  }

  // User arrows (schematic offsets from focus pin by approach)
  const focusXY = toXY(focus.lat, focus.lng);
  const approachOffset = {
    north: { dx: 0, dy: -42 },
    south: { dx: 0, dy: 42 },
    east: { dx: 48, dy: 0 },
    west: { dx: -48, dy: 0 },
  };
  for (const arrow of arrows) {
    const off = approachOffset[arrow.approach] || approachOffset.north;
    // Prefer real lat/lng projection when available
    let ax = focusXY.x + off.dx;
    let ay = focusXY.y + off.dy;
    if (Number.isFinite(arrow.lat) && Number.isFinite(arrow.lng)) {
      const pt = toXY(arrow.lat, arrow.lng);
      ax = pt.x;
      ay = pt.y;
    }
    const svg = arrowTemplateSvgMarkup(arrow.template, {
      color: arrow.color || "#1a2a4a",
      size: 28,
    });
    const rot = arrow.rotation ?? (APPROACH_ROTATION_DEG[arrow.approach] || 0);
    const pinVals = valuesByPinId[focusPinId] || {};
    const binding = summarizeArrowBinding(pinVals, arrow.movementKeys);
    s += `<g transform="translate(${ax},${ay}) rotate(${rot})">`;
    s += `<svg x="-28" y="-28" width="56" height="56" viewBox="${svg.viewBox}">${svg.body}</svg>`;
    s += `</g>`;
    s += `<rect x="${ax - 18}" y="${ay + 22}" width="36" height="16" rx="3" fill="#1a2a4a"/>`;
    s += `<text x="${ax}" y="${ay + 34}" text-anchor="middle" font-family="ui-monospace,monospace" font-size="10" font-weight="700" fill="#fff">${esc(binding.label)}</text>`;
  }

  s += `</svg>`;
  return s;
}
