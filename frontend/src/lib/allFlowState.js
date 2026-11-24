/**
 * Serialize / hydrate All Flow layout for GET/PUT /ops/all-flow-state.
 * Stable keys are loc_index / locationKey — not ephemeral React pin UUIDs.
 */

import { isAtrLocIndex, newMapPinId, normalizeLocIndex, pinIsAtrStation } from "./flowCompareCore.js";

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

/** Grid-map arrow layout (SVG coords in the 400×400 schematic). */
export function sanitizeGridArrow(arrow) {
  if (!arrow || typeof arrow !== "object") return null;
  const x = Number(arrow.x);
  const y = Number(arrow.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const id = String(arrow.id || "").trim();
  if (!id) return null;
  return {
    id,
    code: String(arrow.code || "").trim() || undefined,
    approach: arrow.approach || undefined,
    template: arrow.template || undefined,
    x,
    y,
    rotation: Number.isFinite(Number(arrow.rotation)) ? Number(arrow.rotation) : 0,
    flipX: Boolean(arrow.flipX ?? arrow.flipped),
    flipY: Boolean(arrow.flipY),
  };
}

/**
 * A pin from the other study that was dropped on top as a reference: a TMC pin in an ATR study,
 * an ATR pin in a TMC study. It is never saved. `atrStudy` undefined keeps every pin.
 */
export function isOverlayPin(pin, labels = {}, atrStudy) {
  if (atrStudy === undefined || atrStudy === null) return false;
  return pinIsAtrStation(pin, labels) !== Boolean(atrStudy);
}

export function pinsIncludeOverlay(pins, labels = {}, atrStudy) {
  return (pins || []).some((pin) => isOverlayPin(pin, labels, atrStudy));
}

function locIdentity(raw, labels, pinId) {
  const fromLabel = normalizeLocIndex(labels?.[pinId]);
  if (fromLabel) return fromLabel;
  const token = String(raw || "").replace(/^atr:/i, "").trim();
  return normalizeLocIndex(token) || token;
}

function addLiveIdentityTokens(into, raw) {
  const token = String(raw || "").trim();
  if (!token) return;
  const stripped = token.replace(/^atr:/i, "").trim();
  for (const part of [token, stripped]) {
    if (!part) continue;
    into.add(part);
    const normalized = normalizeLocIndex(part);
    if (normalized) into.add(normalized);
  }
}

/** Every loc token a live pin row or map pin might use after remap. */
function livePinIdentityTokens(row = {}, labels = {}, pinId = "") {
  const into = new Set();
  addLiveIdentityTokens(into, row.pin_key);
  addLiveIdentityTokens(into, row.loc_index);
  addLiveIdentityTokens(into, row.locIndex);
  addLiveIdentityTokens(into, row.code);
  addLiveIdentityTokens(into, row.location_key);
  addLiveIdentityTokens(into, row.locationKey);
  addLiveIdentityTokens(into, labels[pinId]);
  addLiveIdentityTokens(into, pinPersistenceKey(row, labels));
  return into;
}

/**
 * True when a live snapshot has none of this tab's overlay loc keys.
 * A new view tab hydrates from the saved study-only layout; applying that
 * would wipe overlay pins the open tab still has.
 */
export function liveIncomingOmitsOverlayPins(currentPins, currentLabels, incomingRows, atrStudy) {
  if (atrStudy === undefined || atrStudy === null) return false;
  const overlays = (currentPins || []).filter((pin) => isOverlayPin(pin, currentLabels, atrStudy));
  if (!overlays.length) return false;
  const incomingKeys = new Set();
  for (const row of incomingRows || []) {
    for (const key of livePinIdentityTokens(row)) incomingKeys.add(key);
  }
  return overlays.every((pin) => {
    for (const key of livePinIdentityTokens(pin, currentLabels, pin.id)) {
      if (incomingKeys.has(key)) return false;
    }
    return true;
  });
}

function savedRowIsOverlay(row, atrStudy) {
  const code = row?.code || row?.loc_index || row?.pin_key;
  return isOverlayPin({ locationKey: row?.location_key, locIndex: code }, {}, atrStudy);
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
  pinGridArrowsById = {},
  iterateAdjByPairKey = {},
  ui = null,
  atrStudy,
} = {}) {
  const pinRows = [];
  const cellsByKey = {};
  const slotsByKey = {};
  const arrowsByKey = {};

  for (const pin of pins) {
    if (!pin || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) continue;
    if (isOverlayPin(pin, labels, atrStudy)) continue;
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
      in_scope: true,
    });

    // ATR volume comes from the ALG report and only shows in the ATR/ADT view. Do not freeze it into the layout.
    const keepSlotValues = !isAtrLocIndex(code);
    if (keepSlotValues && cells?.[pin.id] && typeof cells[pin.id] === "object") {
      cellsByKey[pinKey] = { ...cells[pin.id] };
    }
    if (keepSlotValues && Array.isArray(nodeSlots?.[pin.id])) {
      slotsByKey[pinKey] = [...nodeSlots[pin.id]];
    }
    const arrows = (pinGridArrowsById?.[pin.id] || []).map(sanitizeGridArrow).filter(Boolean);
    if (arrows.length) arrowsByKey[pinKey] = arrows;
  }

  const iterateAdj = sanitizeIterateAdj(iterateAdjByPairKey);

  return {
    version: ALL_FLOW_STATE_VERSION,
    ui: ui && typeof ui === "object" ? ui : undefined,
    pins: pinRows,
    cells_by_pin_key: cellsByKey,
    node_slots_by_pin_key: slotsByKey,
    arrows_by_pin_key: arrowsByKey,
    iterate_adj_by_pair_key: iterateAdj,
  };
}

/**
 * Projects the saved layout points at. Only the open study's own project is kept:
 * atr = where the ATR volume is read (ATR study). The overlay KMZ's project is never saved or restored.
 */
export function savedKmzDataProjects(ui, atrStudy = false) {
  const clean = (value) => String(value || "").trim();
  return {
    tmc: "",
    atr: atrStudy ? clean(ui?.atr_data_project_id) : "",
  };
}

/** Live tabs keep overlay KMZ project IDs so the other study can load volume. */
export function liveKmzDataProjects(ui) {
  const clean = (value) => String(value || "").trim();
  return {
    tmc: clean(ui?.tmc_data_project_id),
    atr: clean(ui?.atr_data_project_id),
  };
}

/** Persist custom AM/Noon/PM ranges without persisting the selected period radio. */
export function serializeAllFlowTimeRanges(timeRangesByStudy = {}) {
  const serializeOverrides = (study) => {
    const saved = study?.periodRangeOverrides;
    const periodRangeOverrides = {};
    for (const period of ["AM", "NOON", "PM"]) {
      const range = saved?.[period];
      if (!range || typeof range !== "object") continue;
      periodRangeOverrides[period] = {
        from: Number.isFinite(range.from) ? range.from : null,
        to: Number.isFinite(range.to) ? range.to : null,
      };
    }
    return { periodRangeOverrides };
  };

  return {
    tmc: serializeOverrides(timeRangesByStudy.tmc),
    atr: serializeOverrides(timeRangesByStudy.atr),
  };
}

/** Restore custom period ranges while always opening on Whole Collection Hours. */
export function restoreAllFlowTimeRanges(saved, current = {}) {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return current;

  const restoreStudy = (study, fallback) => {
    if (!study || typeof study !== "object" || Array.isArray(study)) return fallback;
    const periodRangeOverrides = {};
    for (const period of ["AM", "NOON", "PM"]) {
      const range = study.periodRangeOverrides?.[period];
      if (!range || typeof range !== "object") continue;
      periodRangeOverrides[period] = {
        from: Number.isFinite(range.from) ? range.from : null,
        to: Number.isFinite(range.to) ? range.to : null,
      };
    }
    return {
      activePeriods: ["WHOLE_DAY"],
      fromMin: null,
      toMin: null,
      periodRangeOverrides,
    };
  };

  return {
    ...current,
    tmc: restoreStudy(saved.tmc, current.tmc),
    atr: restoreStudy(saved.atr, current.atr),
  };
}

/** Copy saved AM/Noon/PM overrides onto live tabs without resetting the selected period. */
export function mergeAllFlowTimeRangeOverrides(saved, current = {}) {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return current;
  const mergeStudy = (study, fallback) => {
    if (!study || typeof study !== "object" || Array.isArray(study)) return fallback;
    const periodRangeOverrides = {};
    for (const period of ["AM", "NOON", "PM"]) {
      const range = study.periodRangeOverrides?.[period];
      if (!range || typeof range !== "object") continue;
      periodRangeOverrides[period] = {
        from: Number.isFinite(range.from) ? range.from : null,
        to: Number.isFinite(range.to) ? range.to : null,
      };
    }
    return {
      ...fallback,
      periodRangeOverrides,
    };
  };
  return {
    ...current,
    tmc: mergeStudy(saved.tmc, current.tmc),
    atr: mergeStudy(saved.atr, current.atr),
  };
}

/**
 * Hydrate React state from a saved All Flow snapshot.
 * Returns null when the snapshot has nothing useful.
 */
export function hydrateAllFlowState(state, atrStudy) {
  if (!state || typeof state !== "object") return null;
  const savedPins = Array.isArray(state.pins) ? state.pins : [];
  if (!savedPins.length) return null;

  const mapPins = [];
  const labels = {};
  const pinNameEdits = {};
  const cells = {};
  const nodeSlots = {};
  const pinGridArrowsById = {};
  const nodeKeys = [];

  for (const row of savedPins) {
    if (!row || typeof row !== "object") continue;
    const lat = Number(row.lat);
    const lng = Number(row.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (savedRowIsOverlay(row, atrStudy)) continue;
    const pinKey = normalizeLocIndex(row.pin_key || row.loc_index || row.code) || String(row.pin_key || "").trim();
    if (!pinKey) continue;

    const id = newMapPinId();
    const code = normalizeLocIndex(row.code || row.loc_index || pinKey) || pinKey;
    mapPins.push({
      id,
      lat,
      lng,
      inScope: true,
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
      const grid = savedArrows.map(sanitizeGridArrow).filter(Boolean);
      if (grid.length) pinGridArrowsById[id] = grid;
    }
  }

  if (!mapPins.length) return null;

  return {
    mapPins,
    labels,
    pinNameEdits,
    cells,
    nodeSlots,
    nodeKeys,
    pinGridArrowsById,
    iterateAdjByPairKey: sanitizeIterateAdj(state.iterate_adj_by_pair_key),
    ui: state.ui && typeof state.ui === "object" ? state.ui : null,
  };
}

/**
 * Saved Iterate loc codes → current pin ids. Used as a stash while Iterate is off
 * so a reopen does not paint pins yellow.
 */
export function iteratePinIdsFromSavedKeys(savedKeys, mapPins, labels) {
  if (!Array.isArray(savedKeys) || !savedKeys.length) return [];
  const keyToId = new Map();
  for (const pin of mapPins || []) {
    const code = normalizeLocIndex(labels?.[pin.id] || pin.locationKey || "");
    if (code) keyToId.set(code, pin.id);
  }
  return savedKeys
    .map((key) => keyToId.get(normalizeLocIndex(key) || String(key || "").trim()))
    .filter(Boolean);
}

/**
 * Keep existing React pin ids when a live snapshot uses the same loc keys.
 * New KMZ pins keep the ids hydrate created.
 */
export function remapHydratedPinIds(hydrated, currentPins = [], currentLabels = {}) {
  if (!hydrated?.mapPins?.length) return hydrated;
  const oldIdByKey = new Map();
  for (const pin of currentPins) {
    const key = pinPersistenceKey(pin, currentLabels);
    if (key) oldIdByKey.set(key, pin.id);
  }
  const idMap = {};
  const mapPins = hydrated.mapPins.map((pin) => {
    const key = pinPersistenceKey(pin, hydrated.labels, hydrated.pinNameEdits);
    const oldId = key ? oldIdByKey.get(key) : "";
    if (!oldId || oldId === pin.id) return pin;
    idMap[pin.id] = oldId;
    return { ...pin, id: oldId };
  });
  const remap = (obj) => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
    const out = {};
    for (const [id, value] of Object.entries(obj)) out[idMap[id] || id] = value;
    return out;
  };
  return {
    ...hydrated,
    mapPins,
    labels: remap(hydrated.labels),
    pinNameEdits: remap(hydrated.pinNameEdits),
    cells: remap(hydrated.cells),
    nodeSlots: remap(hydrated.nodeSlots),
    pinGridArrowsById: remap(hydrated.pinGridArrowsById),
    nodeKeys: (hydrated.nodeKeys || []).map((id) => idMap[id] || id),
  };
}

/** Pin ids → loc codes for All Flow ui.selected_pin_keys. */
export function iteratePinKeysForState(pinIds, labels) {
  return (pinIds || [])
    .map((id) => normalizeLocIndex(labels?.[id] || "") || String(labels?.[id] || "").trim())
    .filter(Boolean);
}
