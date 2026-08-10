/**
 * Serialize / hydrate All Flow layout for GET/PUT /ops/all-flow-state.
 * Stable keys are loc_index / locationKey — not ephemeral React pin UUIDs.
 */

import { newMapPinId, normalizeLocIndex } from "./flowCompareCore.js";

export const ALL_FLOW_STATE_VERSION = 1;

/** Prefer locationKey / loc_index / label code as the durable pin key. */
export function pinPersistenceKey(pin, labels = {}, pinDisplayNames = {}) {
  const fromKey = normalizeLocIndex(pin?.locationKey);
  if (fromKey) return fromKey;
  const fromLabel = normalizeLocIndex(labels?.[pin?.id]);
  if (fromLabel) return fromLabel;
  const fromName = normalizeLocIndex(pinDisplayNames?.[pin?.id]);
  if (fromName) return fromName;
  const id = String(pin?.id || "").trim();
  return id || null;
}

/** Stable Iterate pair key from loc codes (pinA|pinB order as shown). */
export function iteratePairAdjKey(codeA, codeB) {
  const a = normalizeLocIndex(codeA) || String(codeA || "").trim() || "?";
  const b = normalizeLocIndex(codeB) || String(codeB || "").trim() || "?";
  return `${a}|${b}`;
}

/**
 * Iterate Loc adjust map:
 *   { "001|002": { EB: { "420": { a: "0", b: "5" } } } }
 * Minutes are intervalMinutes keys so labels can change without losing edits.
 */
export function sanitizeIterateAdj(raw) {
  if (!raw || typeof raw !== "object") return {};
  const out = {};
  for (const [pairKey, sections] of Object.entries(raw)) {
    const pk = String(pairKey || "").trim();
    if (!pk || !sections || typeof sections !== "object") continue;
    const secOut = {};
    for (const [section, rows] of Object.entries(sections)) {
      const sec = String(section || "").trim();
      if (!sec || !rows || typeof rows !== "object") continue;
      const rowOut = {};
      for (const [minKey, sides] of Object.entries(rows)) {
        const mk = String(minKey || "").trim();
        if (!mk || !sides || typeof sides !== "object") continue;
        const a = sides.a == null ? undefined : String(sides.a).replace(/[^\d-]/g, "");
        const b = sides.b == null ? undefined : String(sides.b).replace(/[^\d-]/g, "");
        if (a == null && b == null) continue;
        // Skip pure defaults so the payload stays small.
        if ((a == null || a === "" || a === "0") && (b == null || b === "" || b === "0")) continue;
        rowOut[mk] = {
          ...(a != null && a !== "" ? { a } : {}),
          ...(b != null && b !== "" ? { b } : {}),
        };
      }
      if (Object.keys(rowOut).length) secOut[sec] = rowOut;
    }
    if (Object.keys(secOut).length) out[pk] = secOut;
  }
  return out;
}

function sanitizeArrow(arrow) {
  if (!arrow || typeof arrow !== "object") return null;
  const lat = Number(arrow.lat);
  const lng = Number(arrow.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    id: String(arrow.id || ""),
    template: arrow.template || "through",
    approach: arrow.approach || "north",
    lat,
    lng,
    rotation: Number.isFinite(Number(arrow.rotation)) ? Number(arrow.rotation) : 0,
    flipX: Boolean(arrow.flipX ?? arrow.flipped),
    flipY: Boolean(arrow.flipY),
    flipped: Boolean(arrow.flipX ?? arrow.flipped),
    color: arrow.color || undefined,
    size: Number.isFinite(Number(arrow.size)) ? Number(arrow.size) : 40,
    movementKeys: Array.isArray(arrow.movementKeys) ? [...arrow.movementKeys] : [],
  };
}

function sanitizeCamera(cam) {
  if (!cam || typeof cam !== "object") return null;
  const lat = Number(cam.lat);
  const lng = Number(cam.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    lat,
    lng,
    zoom: Number.isFinite(Number(cam.zoom)) ? Number(cam.zoom) : 19,
    heading: Number.isFinite(Number(cam.heading)) ? Number(cam.heading) : 0,
  };
}

/**
 * Build the payload body for PUT /ops/all-flow-state.
 */
export function buildAllFlowStatePayload({
  pins = [],
  labels = {},
  pinDisplayNames = {},
  cells = {},
  nodeSlots = {},
  pinArrowsById = {},
  pinCloseMapCameraById = {},
  iterateAdjByPairKey = {},
  ui = null,
} = {}) {
  const pinRows = [];
  const cellsByKey = {};
  const slotsByKey = {};
  const arrowsByKey = {};
  const cameraByKey = {};

  for (const pin of pins) {
    if (!pin || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) continue;
    const pinKey = pinPersistenceKey(pin, labels, pinDisplayNames);
    if (!pinKey) continue;
    const code = normalizeLocIndex(labels?.[pin.id]) || pinKey;
    const displayName = String(pinDisplayNames?.[pin.id] ?? labels?.[pin.id] ?? "").trim();
    pinRows.push({
      pin_key: pinKey,
      loc_id: pin.locId || null,
      loc_index: code,
      location_key: pin.locationKey || null,
      lat: Number(pin.lat),
      lng: Number(pin.lng),
      code,
      display_name: displayName || code,
      in_scope: pin.inScope !== false,
    });

    if (cells?.[pin.id] && typeof cells[pin.id] === "object") {
      cellsByKey[pinKey] = { ...cells[pin.id] };
    }
    if (Array.isArray(nodeSlots?.[pin.id])) {
      slotsByKey[pinKey] = [...nodeSlots[pin.id]];
    }
    const arrows = (pinArrowsById?.[pin.id] || []).map(sanitizeArrow).filter(Boolean);
    if (arrows.length) arrowsByKey[pinKey] = arrows;
    const cam = sanitizeCamera(pinCloseMapCameraById?.[pin.id]);
    if (cam) cameraByKey[pinKey] = cam;
  }

  const iterateAdj = sanitizeIterateAdj(iterateAdjByPairKey);

  return {
    version: ALL_FLOW_STATE_VERSION,
    ui: ui && typeof ui === "object" ? ui : undefined,
    pins: pinRows,
    cells_by_pin_key: cellsByKey,
    node_slots_by_pin_key: slotsByKey,
    arrows_by_pin_key: arrowsByKey,
    close_map_camera_by_pin_key: cameraByKey,
    iterate_adj_by_pair_key: iterateAdj,
  };
}

/**
 * Hydrate React state from a saved All Flow snapshot.
 * Returns null when the snapshot has nothing useful.
 */
export function hydrateAllFlowState(state) {
  if (!state || typeof state !== "object") return null;
  const savedPins = Array.isArray(state.pins) ? state.pins : [];
  if (!savedPins.length) return null;

  const mapPins = [];
  const labels = {};
  const pinNameEdits = {};
  const cells = {};
  const nodeSlots = {};
  const pinArrowsById = {};
  const pinCloseMapCameraById = {};
  const nodeKeys = [];

  for (const row of savedPins) {
    if (!row || typeof row !== "object") continue;
    const lat = Number(row.lat);
    const lng = Number(row.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const pinKey = normalizeLocIndex(row.pin_key || row.loc_index || row.code) || String(row.pin_key || "").trim();
    if (!pinKey) continue;

    const id = newMapPinId();
    const code = normalizeLocIndex(row.code || row.loc_index || pinKey) || pinKey;
    mapPins.push({
      id,
      lat,
      lng,
      inScope: row.in_scope !== false,
      locationKey: row.location_key || pinKey,
      locId: row.loc_id || null,
    });
    labels[id] = code;
    nodeKeys.push(id);

    const displayName = String(row.display_name || "").trim();
    if (displayName && displayName !== code) {
      pinNameEdits[id] = displayName;
    }

    const savedCells = state.cells_by_pin_key?.[pinKey];
    if (savedCells && typeof savedCells === "object") {
      cells[id] = { ...savedCells };
    }
    const savedSlots = state.node_slots_by_pin_key?.[pinKey];
    if (Array.isArray(savedSlots) && savedSlots.length) {
      nodeSlots[id] = [...savedSlots];
    }
    const savedArrows = state.arrows_by_pin_key?.[pinKey];
    if (Array.isArray(savedArrows) && savedArrows.length) {
      pinArrowsById[id] = savedArrows.map(sanitizeArrow).filter(Boolean);
    }
    const savedCam = sanitizeCamera(state.close_map_camera_by_pin_key?.[pinKey]);
    if (savedCam) pinCloseMapCameraById[id] = savedCam;
  }

  if (!mapPins.length) return null;

  return {
    mapPins,
    labels,
    pinNameEdits,
    cells,
    nodeSlots,
    nodeKeys,
    pinArrowsById,
    pinCloseMapCameraById,
    iterateAdjByPairKey: sanitizeIterateAdj(state.iterate_adj_by_pair_key),
    ui: state.ui && typeof state.ui === "object" ? state.ui : null,
  };
}
