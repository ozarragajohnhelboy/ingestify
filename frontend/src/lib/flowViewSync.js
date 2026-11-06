import { bearingDeg, estimateCorridorHeadingDeg, pinIsAtrStation, throughAxisFromSide } from "./flowCompareCore.js";
import { cardinalDeviationDeg, normalizeHeadingDeg } from "./pinDirectionList.js";

/** On-canvas schematic draw size (px) — must match BtFlowLegsView. */
export const NODE_PX = 400;
/**
 * Inset around the 400px schematic. Covers compass badges (~34px past the
 * box) plus the N/E/S/W picker (~39px) so direction choices stay inside the
 * blue ring instead of sitting on the loc name.
 */
export const NODE_FRAME_PAD = 88;
export const NODE_FRAME_PX = NODE_PX + NODE_FRAME_PAD * 2;
/** Extra world-px around the cluster so zoomed-in pan can clear street pills / N-E-S-W. */
export const VIEW_CLAMP_PAD = 168;

/** Overview camera fill fraction (lower = more zoomed out). */
export const OVERVIEW_FILL = 0.72;
/** Comfort floor when every schematic already fits the viewport. */
export const ZOOM_MIN = 0.28;
/** Hard floor so k never hits 0 on very wide layouts. */
export const ZOOM_ABS_MIN = 0.02;
export const ZOOM_MAX = 6;

export const DEFAULT_GRID_VIEW = { x: 0, y: 0, k: OVERVIEW_FILL, r: 0, animate: false };

function positionsExtent(positionsById) {
  const pts = Object.values(positionsById || {}).filter(
    (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y),
  );
  if (!pts.length) return null;
  const half = NODE_FRAME_PX / 2;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x - half);
    maxX = Math.max(maxX, p.x + half);
    minY = Math.min(minY, p.y - half);
    maxY = Math.max(maxY, p.y + half);
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

/** Unclamped scale that frames every schematic with `fill` margin. */
export function fitScaleForPositions(positionsById, canvasW, canvasH, fill = OVERVIEW_FILL) {
  const ext = positionsExtent(positionsById);
  if (!ext || canvasW < 1 || canvasH < 1) return fill;
  const spanX = Math.max(ext.maxX - ext.minX, NODE_FRAME_PX);
  const spanY = Math.max(ext.maxY - ext.minY, NODE_FRAME_PX);
  const kFit = Math.min((canvasW * fill) / spanX, (canvasH * fill) / spanY);
  return Number.isFinite(kFit) ? kFit : fill;
}

/** Lowest k the camera may use — the scale that frames every current pin. */
export function gridZoomFloor(positionsById, canvasW, canvasH) {
  const kFit = fitScaleForPositions(positionsById, canvasW, canvasH);
  return Math.max(ZOOM_ABS_MIN, kFit);
}

/**
 * Keep the leg cluster on screen without fighting zoom-to-cursor.
 * Does not change k — only nudges x/y.
 * Zoomed out (content fits): stop pan before any schematic leaves the canvas.
 * Zoomed in (content larger): pad the box so street pills / N-E-S-W can clear
 * the edge, then stop pan before the viewport leaves that padded cluster.
 */
function padExtent(ext, pad = VIEW_CLAMP_PAD) {
  if (!ext) return null;
  const px = pad && typeof pad === "object"
    ? Math.max(0, Number(pad.x) || 0)
    : Math.max(0, Number(pad) || 0);
  const py = pad && typeof pad === "object"
    ? Math.max(0, Number(pad.y) || 0)
    : Math.max(0, Number(pad) || 0);
  return {
    minX: ext.minX - px,
    maxX: ext.maxX + px,
    minY: ext.minY - py,
    maxY: ext.maxY + py,
    cx: ext.cx,
    cy: ext.cy,
  };
}

function screenBoxForExtent(ext, view) {
  const corners = [
    worldToScreen(ext.minX, ext.minY, view),
    worldToScreen(ext.maxX, ext.minY, view),
    worldToScreen(ext.maxX, ext.maxY, view),
    worldToScreen(ext.minX, ext.maxY, view),
  ];
  let minSX = Infinity;
  let maxSX = -Infinity;
  let minSY = Infinity;
  let maxSY = -Infinity;
  for (const c of corners) {
    minSX = Math.min(minSX, c.x);
    maxSX = Math.max(maxSX, c.x);
    minSY = Math.min(minSY, c.y);
    maxSY = Math.max(maxSY, c.y);
  }
  return { minSX, maxSX, minSY, maxSY };
}

export function clampViewToContent(view, positionsById, canvasW, canvasH) {
  const base = positionsExtent(positionsById);
  if (!base || canvasW < 1 || canvasH < 1) return view;
  const next = {
    x: Number(view?.x) || 0,
    y: Number(view?.y) || 0,
    k: Number(view?.k) > 0 ? Number(view.k) : 1,
    r: Number(view?.r) || 0,
    animate: Boolean(view?.animate),
  };
  const fitted = screenBoxForExtent(base, next);
  const ext = padExtent(base, {
    x: (fitted.maxSX - fitted.minSX) <= canvasW ? 0 : VIEW_CLAMP_PAD,
    y: (fitted.maxSY - fitted.minSY) <= canvasH ? 0 : VIEW_CLAMP_PAD,
  });
  const box = screenBoxForExtent(ext, next);
  const dx = clampAxisShift(box.minSX, box.maxSX, canvasW);
  const dy = clampAxisShift(box.minSY, box.maxSY, canvasH);
  if (Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25) return view;
  return { ...next, x: next.x + dx, y: next.y + dy };
}

/** Nudge along one axis so content stays visible (small) or covers the view (large). */
function clampAxisShift(minS, maxS, viewSize) {
  const span = maxS - minS;
  if (!(span > 0) || !(viewSize > 0)) return 0;
  if (span <= viewSize) {
    if (minS < 0) return -minS;
    if (maxS > viewSize) return viewSize - maxS;
    return 0;
  }
  if (minS > 0) return -minS;
  if (maxS < viewSize) return viewSize - maxS;
  return 0;
}

/** CSS camera: translate(x,y) scale(k) rotate(r) with origin 0 0. */
export function viewAngleRad(v) {
  return ((Number(v?.r) || 0) * Math.PI) / 180;
}

export const CAMERA_TRANSITION_CSS = "transform 520ms cubic-bezier(0.22, 0.61, 0.36, 1)";

export function cameraTransformCss(v) {
  const x = Number(v?.x) || 0;
  const y = Number(v?.y) || 0;
  const k = Number(v?.k) > 0 ? Number(v.k) : 1;
  const r = Number(v?.r) || 0;
  return `translate(${x}px, ${y}px) scale(${k}) rotate(${r}deg)`;
}

export function cameraTransitionCss(v) {
  return v?.animate ? CAMERA_TRANSITION_CSS : "none";
}

/** Wheel deltaY in CSS pixels (deltaMode 1 = lines, 2 = pages). */
export function wheelDeltaPixels(deltaY, deltaMode = 0) {
  const dy = Number(deltaY) || 0;
  if (deltaMode === 1) return dy * 16;
  if (deltaMode === 2) return dy * 400;
  return dy;
}

/**
 * One animation-frame of wheel zoom. Caps |dy| so a burst of notches
 * cannot explode k / x / y in a single tick.
 */
export function consumeWheelZoomDelta(deltaY, { maxStep = 180, pixelScale = 0.00175 } = {}) {
  const dy = Number(deltaY) || 0;
  const step = Math.max(-maxStep, Math.min(maxStep, dy));
  return {
    factor: Math.exp(-step * pixelScale),
    leftover: dy - step,
  };
}

export function screenToWorld(sx, sy, v) {
  const rad = viewAngleRad(v);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const k = v.k || 1;
  const wxp = (sx - v.x) / k;
  const wyp = (sy - v.y) / k;
  return {
    x: wxp * cos + wyp * sin,
    y: -wxp * sin + wyp * cos,
  };
}

/** Inverse of screenToWorld — place a world point in canvas screen pixels. */
export function worldToScreen(wx, wy, v) {
  const rad = viewAngleRad(v);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const k = v.k || 1;
  const wxp = wx * cos - wy * sin;
  const wyp = wx * sin + wy * cos;
  return {
    x: v.x + wxp * k,
    y: v.y + wyp * k,
  };
}

/** Keep a world point under a fixed screen point after changing k or r. */
export function alignViewToScreen(worldX, worldY, sx, sy, v) {
  const rad = viewAngleRad(v);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const k = v.k || 1;
  const wxp = worldX * cos - worldY * sin;
  const wyp = worldX * sin + worldY * cos;
  return {
    ...v,
    x: sx - wxp * k,
    y: sy - wyp * k,
  };
}

/** Visible world-space bbox for a grid canvas camera. */
export function visibleWorldBounds(view, canvasW, canvasH) {
  const corners = [
    screenToWorld(0, 0, view),
    screenToWorld(canvasW, 0, view),
    screenToWorld(canvasW, canvasH, view),
    screenToWorld(0, canvasH, view),
  ];
  return {
    minX: Math.min(...corners.map((c) => c.x)),
    maxX: Math.max(...corners.map((c) => c.x)),
    minY: Math.min(...corners.map((c) => c.y)),
    maxY: Math.max(...corners.map((c) => c.y)),
  };
}

/**
 * Camera that frames every leg schematic with margin (Grid View entry / overview).
 */
export function fitOverviewToPositions(positionsById, canvasW, canvasH, {
  animate = false,
  fill = OVERVIEW_FILL,
} = {}) {
  const ext = positionsExtent(positionsById);
  if (!ext || canvasW < 1 || canvasH < 1) {
    return {
      ...DEFAULT_GRID_VIEW,
      k: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, fill)),
      animate,
    };
  }
  const kFit = fitScaleForPositions(positionsById, canvasW, canvasH, fill);
  const k = Math.min(ZOOM_MAX, Math.max(gridZoomFloor(positionsById, canvasW, canvasH), kFit));
  return alignViewToScreen(ext.cx, ext.cy, canvasW / 2, canvasH / 2, {
    x: 0,
    y: 0,
    k,
    r: 0,
    animate,
  });
}

/** Normalize Google LatLngBounds or plain bounds objects. */
export function normalizeLatLngBounds(bounds) {
  if (!bounds) return null;
  if (typeof bounds.getNorthEast === "function" && typeof bounds.getSouthWest === "function") {
    const ne = bounds.getNorthEast();
    const sw = bounds.getSouthWest();
    return {
      north: ne.lat(),
      south: sw.lat(),
      east: ne.lng(),
      west: sw.lng(),
    };
  }
  const north = Number(bounds.north);
  const south = Number(bounds.south);
  const east = Number(bounds.east);
  const west = Number(bounds.west);
  if ([north, south, east, west].every(Number.isFinite)) {
    return { north, south, east, west };
  }
  return null;
}

export function pinInLatLngBounds(pin, bounds) {
  const box = normalizeLatLngBounds(bounds);
  if (!box || !Number.isFinite(pin?.lat) || !Number.isFinite(pin?.lng)) return false;
  return pin.lat <= box.north
    && pin.lat >= box.south
    && pin.lng <= box.east
    && pin.lng >= box.west;
}

export function pinsInLatLngBounds(pins, bounds) {
  return (pins || []).filter(
    (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng) && pinInLatLngBounds(p, bounds),
  );
}

export function pinInWorldBounds(pinId, positionsById, worldBounds, marginPx = NODE_FRAME_PX / 2) {
  const pos = positionsById?.[pinId];
  if (!pos || !worldBounds) return false;
  return pos.x + marginPx >= worldBounds.minX
    && pos.x - marginPx <= worldBounds.maxX
    && pos.y + marginPx >= worldBounds.minY
    && pos.y - marginPx <= worldBounds.maxY;
}

/** Pin schematic center inside the grid viewport (tight — for map ↔ grid sync). */
export function pinCenterInWorldBounds(pinId, positionsById, worldBounds) {
  const pos = positionsById?.[pinId];
  if (!pos || !worldBounds) return false;
  return pos.x >= worldBounds.minX
    && pos.x <= worldBounds.maxX
    && pos.y >= worldBounds.minY
    && pos.y <= worldBounds.maxY;
}

export function pinsInWorldBounds(pins, positionsById, worldBounds, marginPx = NODE_FRAME_PX / 2) {
  return (pins || []).filter(
    (p) => p?.id && pinInWorldBounds(p.id, positionsById, worldBounds, marginPx),
  );
}

export function pinsWithCenterInWorldBounds(pins, positionsById, worldBounds) {
  return (pins || []).filter(
    (p) => p?.id && pinCenterInWorldBounds(p.id, positionsById, worldBounds),
  );
}

export function latLngBoundsFromPins(pins, { padRatio = 0.14 } = {}) {
  const geoPins = (pins || []).filter(
    (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng),
  );
  if (!geoPins.length) return null;
  if (geoPins.length === 1) {
    const p = geoPins[0];
    const latPad = 0.0005;
    const lngPad = 0.0005;
    return {
      north: p.lat + latPad,
      south: p.lat - latPad,
      east: p.lng + lngPad,
      west: p.lng - lngPad,
    };
  }
  let north = -Infinity;
  let south = Infinity;
  let east = -Infinity;
  let west = Infinity;
  for (const p of geoPins) {
    north = Math.max(north, p.lat);
    south = Math.min(south, p.lat);
    east = Math.max(east, p.lng);
    west = Math.min(west, p.lng);
  }
  const latPad = Math.max((north - south) * padRatio, 0.0004);
  const lngPad = Math.max((east - west) * padRatio, 0.0004);
  return {
    north: north + latPad,
    south: south - latPad,
    east: east + lngPad,
    west: west - lngPad,
  };
}

/** Build a subset positions map for the given pin ids. */
export function subsetPositions(positionsById, pinIds) {
  const out = {};
  for (const id of pinIds || []) {
    if (positionsById?.[id]) out[id] = positionsById[id];
  }
  return out;
}

/**
 * Match the grid camera to pins visible in the current map viewport.
 * Falls back to all pins when none fall inside the bounds.
 */
export function gridViewForMapBounds({
  bounds,
  pins,
  positionsById,
  canvasW,
  canvasH,
  fill = OVERVIEW_FILL,
  animate = false,
} = {}) {
  const geoPins = (pins || []).filter(
    (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng),
  );
  const inBounds = pinsInLatLngBounds(geoPins, bounds);
  const targetIds = (inBounds.length ? inBounds : geoPins).map((p) => p.id);
  const subset = subsetPositions(positionsById, targetIds);
  return fitOverviewToPositions(subset, canvasW, canvasH, { fill, animate });
}

/**
 * Lat/lng bounds for pins whose schematic center is visible in the grid camera.
 * Padding mirrors Grid View overview fill so round-trips stay aligned.
 */
export function mapBoundsForGridView({
  view,
  canvasW,
  canvasH,
  pins,
  positionsById,
  padRatio = (1 / OVERVIEW_FILL - 1) / 2,
} = {}) {
  const geoPins = (pins || []).filter(
    (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng),
  );
  if (!view || canvasW < 1 || canvasH < 1 || !geoPins.length) {
    return latLngBoundsFromPins(geoPins, { padRatio });
  }
  const worldBounds = visibleWorldBounds(view, canvasW, canvasH);
  const visible = pinsWithCenterInWorldBounds(geoPins, positionsById, worldBounds);
  return latLngBoundsFromPins(visible.length ? visible : geoPins, { padRatio });
}

/**
 * Lat/lng coords for pins currently visible in the grid canvas camera.
 * Falls back to all geo pins when the viewport contains none.
 */
export function mapCoordsForGridView({
  view,
  canvasW,
  canvasH,
  pins,
  positionsById,
} = {}) {
  const geoPins = (pins || []).filter(
    (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng),
  );
  if (!view || canvasW < 1 || canvasH < 1 || !geoPins.length) {
    return geoPins.map((p) => ({ lat: p.lat, lng: p.lng }));
  }
  const worldBounds = visibleWorldBounds(view, canvasW, canvasH);
  const visible = pinsWithCenterInWorldBounds(geoPins, positionsById, worldBounds);
  const target = visible.length ? visible : geoPins;
  return target.map((p) => ({ lat: p.lat, lng: p.lng }));
}

/** Mean meters per degree of latitude (WGS84-ish). */
const METERS_PER_DEG_LAT = 111_320;
const OPPOSITE_SIDE = { north: "south", south: "north", east: "west", west: "east" };

/**
 * Project pins to canvas-style XY (x east, y south) with uniform meters.
 * Independent lat/lng stretch (SLD `toXY`) warps bearings on long corridors
 * so a geographic east neighbor can sit NE on the grid — dashes then leave
 * the wrong schematic tip. This stays conformal enough that layout sides
 * still match the map.
 */
export function projectPinsToMeterXY(pins) {
  const list = (pins || []).filter(
    (p) => p && p.id != null && Number.isFinite(p.lat) && Number.isFinite(p.lng),
  );
  if (!list.length) return {};
  const midLat = list.reduce((sum, p) => sum + p.lat, 0) / list.length;
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.max(
    0.01,
    Math.cos((midLat * Math.PI) / 180),
  );
  const minLng = Math.min(...list.map((p) => p.lng));
  const maxLat = Math.max(...list.map((p) => p.lat));
  const out = {};
  for (const p of list) {
    out[p.id] = {
      x: (p.lng - minLng) * metersPerDegLng,
      y: (maxLat - p.lat) * METERS_PER_DEG_LAT,
    };
  }
  return out;
}

/**
 * Named schematic leg whose rotated tip points at (dx, dy) in world space.
 * `headingDeg` is the same tilt IntersectionSchematic uses (clockwise, y-down).
 */
export function schematicSideToward(dx, dy, headingDeg = 0) {
  const rad = ((Number(headingDeg) || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  if (Math.abs(lx) >= Math.abs(ly)) return lx >= 0 ? "east" : "west";
  return ly >= 0 ? "south" : "north";
}

/**
 * All four legs ranked by how closely each faces (dx, dy). Index 0 is the leg
 * the dash uses. A taken leg drops the extra pair instead of borrowing another.
 */
export function schematicSidesToward(dx, dy, headingDeg = 0) {
  const rad = ((Number(headingDeg) || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  const len = Math.hypot(lx, ly) || 1;
  return [
    ["east", lx / len],
    ["west", -lx / len],
    ["south", ly / len],
    ["north", -ly / len],
  ]
    .sort((a, b) => b[1] - a[1])
    .map(([side]) => side);
}

/** Layout-space sides to attach a corridor dash between two pin centers. */
export function layoutApproachSides(fromPos, toPos, headingFrom = 0, headingTo = 0) {
  const dx = Number(toPos?.x) - Number(fromPos?.x);
  const dy = Number(toPos?.y) - Number(fromPos?.y);
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  return {
    fromSide: schematicSideToward(dx, dy, headingFrom),
    toSide: schematicSideToward(-dx, -dy, headingTo),
  };
}

/**
 * Per-pin schematic tilt the Grid View draws with: a stored manual rotation
 * first, then the snapped road axis, else a lean toward the nearest neighbor.
 */
export function resolveSchematicHeadings(pins, options = {}) {
  const { gridHeadingOffsetByPinId = null, roadCorridors = null } = options;
  const list = (pins || []).filter(
    (pin) => pin?.id != null && Number.isFinite(pin.lat) && Number.isFinite(pin.lng),
  );
  const snapped = roadCorridors?.ready ? roadCorridors.snappedPinIds : null;
  const out = {};
  for (const pin of list) {
    const stored = gridHeadingOffsetByPinId?.[pin.id];
    if (stored != null && Number.isFinite(Number(stored))) {
      out[pin.id] = normalizeHeadingDeg(stored);
    } else if (snapped?.has?.(pin.id)) {
      out[pin.id] = Number(roadCorridors.headingByPinId?.[pin.id]) || 0;
    } else {
      out[pin.id] = cardinalDeviationDeg(estimateCorridorHeadingDeg(pin, list));
    }
  }
  return out;
}

const FLOW_MATCH_SIDES = ["north", "east", "south", "west"];
/** Below this many vehicles on the two legs combined, counts are too thin to trust. */
const FLOW_MATCH_MIN_VOLUME = 20;
/** The chosen legs must balance within this share of their combined volume. */
const FLOW_MATCH_MAX_MISMATCH = 0.15;
/** The geometry legs must be at least this much worse before counts move them. */
const FLOW_MATCH_GAIN = 0.05;
/** Every other pair of legs must trail the winner by this much. */
const FLOW_MATCH_MARGIN = 0.03;

function legFlowFor(legFlowByPinId, pinId) {
  if (!legFlowByPinId || pinId == null) return null;
  return typeof legFlowByPinId.get === "function"
    ? legFlowByPinId.get(pinId)
    : legFlowByPinId[pinId];
}

/**
 * Share of volume that does not balance between leg `a` and leg `b`: traffic
 * leaving A toward B should arrive on B, and the reverse. Null when too thin.
 */
export function legFlowMismatch(flowA, flowB) {
  if (!flowA || !flowB) return null;
  const total = flowA.in + flowA.out + flowB.in + flowB.out;
  if (!(total >= FLOW_MATCH_MIN_VOLUME)) return null;
  return (Math.abs(flowA.out - flowB.in) + Math.abs(flowA.in - flowB.out)) / total;
}

/**
 * Legs on both pins whose counts balance clearly better than the legs the
 * road geometry chose. A curved or diagonal road can face the wrong leg on the
 * schematic, but the vehicles leaving one location still arrive at the next.
 * Only free legs (or the pair's own) with counts are tried. Returns null when
 * the geometry legs already balance, or no leg wins by a clear margin.
 */
function matchLegsByFlow(pair, legFlowByPinId, usedOf) {
  const flowsA = legFlowFor(legFlowByPinId, pair.a.id);
  const flowsB = legFlowFor(legFlowByPinId, pair.b.id);
  if (!flowsA || !flowsB || !pair.approachA || !pair.approachB) return null;
  const options = (flows, pinId, own) => FLOW_MATCH_SIDES.filter((side) => {
    const leg = flows[side];
    if (!leg || leg.in + leg.out <= 0) return false;
    return side === own || !usedOf(pinId).has(side);
  });
  const sidesA = options(flowsA, pair.a.id, pair.approachA);
  const sidesB = options(flowsB, pair.b.id, pair.approachB);
  const current = legFlowMismatch(flowsA[pair.approachA], flowsB[pair.approachB]) ?? 1;
  const ranked = [];
  for (const sideA of sidesA) {
    for (const sideB of sidesB) {
      const score = legFlowMismatch(flowsA[sideA], flowsB[sideB]);
      if (score == null || leavesStraightRoad(pair, sideA, sideB)) continue;
      ranked.push({ approachA: sideA, approachB: sideB, score });
    }
  }
  ranked.sort((x, y) => x.score - y.score);
  const best = ranked[0];
  if (!best) return null;
  if (best.approachA === pair.approachA && best.approachB === pair.approachB) return null;
  if (best.score > FLOW_MATCH_MAX_MISMATCH) return null;
  // Halving the mismatch is the bar, so two legs that both balance stay put.
  if (current - best.score < FLOW_MATCH_GAIN || best.score > current / 2) return null;
  const runnerUp = ranked[1];
  if (runnerUp && runnerUp.score - best.score < FLOW_MATCH_MARGIN) return null;
  return { approachA: best.approachA, approachB: best.approachB };
}

/** "ew" or "ns" when one axis is at least three times the other, else null. */
function clearWorldAxis(a, b) {
  if (![a?.lat, a?.lng, b?.lat, b?.lng].every((value) => Number.isFinite(value))) return null;
  const mid = ((Number(a.lat) + Number(b.lat)) / 2) * (Math.PI / 180);
  const dx = (Number(b.lng) - Number(a.lng)) * Math.cos(mid);
  const dy = Number(b.lat) - Number(a.lat);
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (adx >= ady * 3 && adx > 0) return "ew";
  if (ady >= adx * 3 && ady > 0) return "ns";
  return null;
}

function sideOnAxis(side, axis) {
  if (axis === "ew") return side === "east" || side === "west";
  if (axis === "ns") return side === "north" || side === "south";
  return false;
}

/** Counts may not pull a straight road's dash onto the cross street. */
function leavesStraightRoad(pair, sideA, sideB) {
  const axis = clearWorldAxis(pair?.a, pair?.b);
  if (!axis) return false;
  const leaves = (fromSide, toSide) => sideOnAxis(fromSide, axis) && !sideOnAxis(toSide, axis);
  return leaves(pair.approachA, sideA) || leaves(pair.approachB, sideB);
}

function worldCardinal(from, to) {
  const bearing = ((bearingDeg(from, to) % 360) + 360) % 360;
  if (bearing >= 315 || bearing < 45) return "north";
  if (bearing < 135) return "east";
  if (bearing < 225) return "south";
  return "west";
}

function chainHoldsOpposite(pinId, cardinal, self, resolved) {
  const opposite = OPPOSITE_SIDE[cardinal];
  const axis = sideOnAxis(cardinal, "ew") ? "ew" : sideOnAxis(cardinal, "ns") ? "ns" : null;
  if (!opposite || !axis) return false;
  for (const value of resolved.values()) {
    if (!value || value === self || value.manual) continue;
    const onPin = value.a?.id === pinId
      ? value.approachA
      : value.b?.id === pinId
        ? value.approachB
        : null;
    if (onPin !== opposite) continue;
    if (clearWorldAxis(value.a, value.b) === axis) return true;
  }
  return false;
}

function legCarriesVolume(pinId, side, legFlowByPinId, legsWithVolumeByPinId) {
  const live = legsWithVolumeByPinId?.get?.(pinId);
  if (live) return live.has(side);
  const leg = legFlowFor(legFlowByPinId, pinId)?.[side];
  return Boolean(leg && leg.in + leg.out > 0);
}

function legOwnerKey(pinId, side) {
  return `${pinId}:${side}`;
}

function isTmcTmcPair(pair) {
  return Boolean(pair?.a && pair?.b && !pinIsAtrStation(pair.a) && !pinIsAtrStation(pair.b));
}

function isAtrTmcPair(pair) {
  if (!pair?.a || !pair?.b) return false;
  return pinIsAtrStation(pair.a) !== pinIsAtrStation(pair.b);
}

function isThroughPair(pair) {
  return OPPOSITE_SIDE[pair?.approachA] === pair?.approachB;
}

/** A through TMC may share the leg an ATR already holds. A turn may not. */
function sideSharedWithAtr(legOwner, pinId, side, pair) {
  if (!side || !isThroughPair(pair)) return null;
  const owner = legOwner.get(legOwnerKey(pinId, side));
  if (!owner || !isThroughPair(owner)) return null;
  const share = (isAtrTmcPair(owner) && isTmcTmcPair(pair))
    || (isTmcTmcPair(owner) && isAtrTmcPair(pair));
  return share ? side : null;
}

function rememberLegOwner(legOwner, pinId, side, pair) {
  if (pinId == null || !side) return;
  const key = legOwnerKey(pinId, side);
  const prev = legOwner.get(key);
  if (!prev || isTmcTmcPair(pair)) legOwner.set(key, pair);
}

/**
 * Fills each corridor pair's `approachA`/`approachB` from schematic space
 * (meter XY plus the pin's tilt), which is what the dash-line connectors draw.
 * Raw geographic bearing disagrees with the schematic once a pin is rotated, so
 * every view has to read the sides from here or an EB/WB link reads as NB/SB.
 * Each pair keeps the leg that faces the other pin, or the street leg it was
 * given. A second pair that wants that same leg is dropped. Same street name
 * connects only the next facing location, so the dash is not moved onto
 * another side.
 */
export function resolveCorridorPairSides(pairs, pins, headingByPinId = {}, {
  legsWithVolumeByPinId = null,
  legFlowByPinId = null,
} = {}) {
  const list = pairs || [];
  if (!list.length) return list;
  const xy = projectPinsToMeterXY(pins);
  /** @type {Map<string, Set<string>>} */
  const taken = new Map();
  const usedOf = (pinId) => {
    let used = taken.get(pinId);
    if (!used) {
      used = new Set();
      taken.set(pinId, used);
    }
    return used;
  };
  const claim = (pinId, ranked) => {
    if (pinId == null) return null;
    const side = (ranked || []).find((option) => option && !usedOf(pinId).has(option));
    if (!side) return null;
    usedOf(pinId).add(side);
    return side;
  };
  const release = (pinId, side) => {
    if (pinId == null || !side) return;
    taken.get(pinId)?.delete(side);
  };
  const rankedBetween = (fromId, toId, headingId) => {
    const from = xy[fromId];
    const to = xy[toId];
    const dx = Number(to?.x) - Number(from?.x);
    const dy = Number(to?.y) - Number(from?.y);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return [];
    return schematicSidesToward(dx, dy, headingByPinId?.[headingId]);
  };
  const onlySide = (preset, ranked) => {
    const side = preset || ranked[0];
    return side ? [side] : [];
  };
  // A curved road can reach a tilted pin closer to its empty leg's compass
  // bearing than to the leg it really joins. The move happens only after every
  // neighbor has claimed a leg, and only onto a leg nobody else is using.
  const facingScore = (fromId, toId, headingId, side) => {
    const from = xy[fromId];
    const to = xy[toId];
    const dx = Number(to?.x) - Number(from?.x);
    const dy = Number(to?.y) - Number(from?.y);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return -1;
    const rad = ((Number(headingByPinId?.[headingId]) || 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    const len = Math.hypot(lx, ly) || 1;
    const score = { east: lx / len, west: -lx / len, south: ly / len, north: -ly / len };
    return score[side] ?? -1;
  };
  const relocateEmpty = (pair, pinId, side, ranked, fromId, toId) => {
    if (pair?.manual || pinId == null || !side) return side;
    const live = legsWithVolumeByPinId?.get?.(pinId);
    if (!live?.size || live.has(side)) return side;
    const alt = (ranked || []).find((option) => (
      option
      && option !== side
      && option !== OPPOSITE_SIDE[side]
      && live.has(option)
      && !usedOf(pinId).has(option)
      && facingScore(fromId, toId, pinId, option) > 0
    ));
    if (!alt) return side;
    release(pinId, side);
    const claimed = claim(pinId, [alt]);
    if (claimed) return claimed;
    claim(pinId, [side]);
    return side;
  };

  // A connection the user drew claims its leg first. Shorter automatic links
  // claim next, so the adjacent pin keeps the leg and a same-name hop past it
  // is dropped.
  const legOwner = new Map();
  const claimOrder = [
    ...list.filter((pair) => pair?.manual),
    ...list.filter((pair) => !pair?.manual).sort(
      (a, b) => (Number(a?.dist) || 0) - (Number(b?.dist) || 0),
    ),
  ];
  /** @type {Map<object, object | null>} */
  const resolved = new Map();
  for (const pair of claimOrder) {
    if (pair?.a?.id == null || pair?.b?.id == null) {
      resolved.set(pair, pair);
      continue;
    }
    const rankedA = rankedBetween(pair.a.id, pair.b.id, pair.a.id);
    const rankedB = rankedBetween(pair.b.id, pair.a.id, pair.b.id);
    const wantA = onlySide(pair.approachA, rankedA);
    const wantB = onlySide(pair.approachB, rankedB);
    if (!wantA.length || !wantB.length) {
      if (pair.approachA) claim(pair.a.id, [pair.approachA]);
      if (pair.approachB) claim(pair.b.id, [pair.approachB]);
      resolved.set(pair, pair);
      continue;
    }
    const claimedA = claim(pair.a.id, wantA);
    const claimedB = claim(pair.b.id, wantB);
    const approachA = claimedA || sideSharedWithAtr(legOwner, pair.a.id, wantA[0], pair);
    const approachB = claimedB || sideSharedWithAtr(legOwner, pair.b.id, wantB[0], pair);
    if (!approachA || !approachB) {
      if (claimedA) release(pair.a.id, claimedA);
      if (claimedB) release(pair.b.id, claimedB);
      resolved.set(pair, null);
      continue;
    }
    rememberLegOwner(legOwner, pair.a.id, approachA, pair);
    rememberLegOwner(legOwner, pair.b.id, approachB, pair);
    resolved.set(
      pair,
      approachA === pair.approachA && approachB === pair.approachB
        ? pair
        : { ...pair, approachA, approachB },
    );
  }
  for (const pair of claimOrder) {
    const next = resolved.get(pair);
    if (!next?.a?.id || next.manual) continue;
    const approachA = relocateEmpty(
      next,
      next.a.id,
      next.approachA,
      rankedBetween(next.a.id, next.b.id, next.a.id),
      next.a.id,
      next.b.id,
    );
    const approachB = relocateEmpty(
      next,
      next.b.id,
      next.approachB,
      rankedBetween(next.b.id, next.a.id, next.b.id),
      next.b.id,
      next.a.id,
    );
    if (approachA === next.approachA && approachB === next.approachB) continue;
    resolved.set(pair, { ...next, approachA, approachB });
  }
  for (const pair of claimOrder) {
    const next = resolved.get(pair);
    if (!next?.a?.id || next.manual) continue;
    const matched = matchLegsByFlow(next, legFlowByPinId, usedOf);
    if (!matched) continue;
    release(next.a.id, next.approachA);
    release(next.b.id, next.approachB);
    claim(next.a.id, [matched.approachA]);
    claim(next.b.id, [matched.approachB]);
    resolved.set(pair, { ...next, ...matched, flowMatched: true });
  }
  // A straight run of pins is one east/west or north/south road. A dash that
  // turns onto the cross street (the L at the end of the row) goes back to
  // the two facing legs. A curve the counts already matched, a T whose stem
  // is the only leg with traffic, and a leg the user drew stay where they are.
  for (const pair of claimOrder) {
    const next = resolved.get(pair);
    if (!next?.a?.id || next.manual) continue;
    const axis = clearWorldAxis(next.a, next.b);
    if (!axis) continue;
    const sideA = worldCardinal(next.a, next.b);
    const sideB = worldCardinal(next.b, next.a);
    if (!sideOnAxis(sideA, axis) || !sideOnAxis(sideB, axis)) continue;
    if (next.approachA === sideA && next.approachB === sideB) continue;
    // The previous location on this same straight road already holds the
    // opposite leg, so the end dash is the other way down that road.
    const chained = chainHoldsOpposite(next.a.id, sideA, next, resolved)
      || chainHoldsOpposite(next.b.id, sideB, next, resolved);
    if (!chained && next.flowMatched) continue;
    const crossedRoad = (pin, chosen, cardinal) => (
      chosen
      && !sideOnAxis(chosen, axis)
      && legCarriesVolume(pin.id, chosen, legFlowByPinId, legsWithVolumeByPinId)
      && !legCarriesVolume(pin.id, cardinal, legFlowByPinId, legsWithVolumeByPinId)
    );
    if (crossedRoad(next.a, next.approachA, sideA) || crossedRoad(next.b, next.approachB, sideB)) {
      if (!chained) continue;
    }
    if (
      (usedOf(next.a.id).has(sideA) && next.approachA !== sideA)
      || (usedOf(next.b.id).has(sideB) && next.approachB !== sideB)
    ) continue;
    release(next.a.id, next.approachA);
    release(next.b.id, next.approachB);
    claim(next.a.id, [sideA]);
    claim(next.b.id, [sideB]);
    const snapped = { ...next, approachA: sideA, approachB: sideB };
    delete snapped.flowMatched;
    resolved.set(pair, snapped);
  }
  return list.flatMap((pair) => {
    const next = resolved.get(pair);
    return next ? [next] : [];
  });
}

/**
 * Sides for Iterate. A manual rotate only tilts the traffic-flow drawing, so
 * those stored headings are left out and the legs stay on the unrotated
 * schematic. A connection the user placed (`manual`) keeps the leg they chose.
 */
export function corridorPairsForIterate(pairs, pins, headingByPinId = {}) {
  const stripped = (pairs || []).map((pair) => {
    if (!pair || pair.manual) return pair;
    const next = { ...pair };
    delete next.approachA;
    delete next.approachB;
    return next;
  });
  return resolveCorridorPairSides(stripped, pins, headingByPinId);
}

/** How squarely `side` points along (dx, dy) on a schematic tilted by `headingDeg`: 1 is dead on. */
function sideFacing(dx, dy, headingDeg, side) {
  const rad = ((Number(headingDeg) || 0) * Math.PI) / 180;
  const lx = dx * Math.cos(rad) + dy * Math.sin(rad);
  const ly = -dx * Math.sin(rad) + dy * Math.cos(rad);
  const len = Math.hypot(lx, ly) || 1;
  const score = { east: lx / len, west: -lx / len, south: ly / len, north: -ly / len };
  return score[side] ?? -1;
}

/** Below this summed facing gain a quarter turn is not worth redrawing the location. */
const CONNECTION_TURN_MIN_GAIN = 0.5;
/** After a turn every connected leg must point within 60° of its neighbor. */
const CONNECTION_TURN_MIN_FACING = 0.5;

/**
 * Schematic tilts turned a quarter turn where a connection leaves through a
 * leg the drawing points away from its neighbor. The road axis fixes the tilt
 * only up to a quarter turn: a diagonal road fits +45° and -45° equally, and a
 * T-junction's stem fits either side. The connection legs (picked from the
 * counts, the street names, or the user) say which one is right. A pin turns
 * only when every connected leg then faces its neighbor.
 * @param {{ skipPinIds?: Set<string> }} [options] pins the user rotated by hand
 * @returns {Record<string, number>} pin id → new tilt, for turned pins only
 */
export function connectionHeadingTurns(pairs, pins, headingByPinId = {}, { skipPinIds = null } = {}) {
  const xy = projectPinsToMeterXY(pins);
  /** @type {Map<string, { side: string, toId: string }[]>} */
  const linksByPin = new Map();
  const link = (pinId, side, toId) => {
    if (pinId == null || !side || skipPinIds?.has?.(pinId)) return;
    if (!linksByPin.has(pinId)) linksByPin.set(pinId, []);
    linksByPin.get(pinId).push({ side, toId });
  };
  for (const pair of pairs || []) {
    if (pair?.a?.id == null || pair?.b?.id == null) continue;
    link(pair.a.id, pair.approachA, pair.b.id);
    link(pair.b.id, pair.approachB, pair.a.id);
  }
  const out = {};
  for (const [pinId, links] of linksByPin) {
    const from = xy[pinId];
    if (!from) continue;
    const facings = (heading) => links.flatMap((row) => {
      const to = xy[row.toId];
      return to ? [sideFacing(to.x - from.x, to.y - from.y, heading, row.side)] : [];
    });
    const sum = (list) => list.reduce((total, value) => total + value, 0);
    const base = Number(headingByPinId?.[pinId]) || 0;
    const kept = sum(facings(base));
    let best = null;
    for (const turn of [90, -90]) {
      const heading = base + turn;
      const list = facings(heading);
      if (!list.length || list.some((value) => value < CONNECTION_TURN_MIN_FACING)) continue;
      const score = sum(list);
      if (!best || score > best.score) best = { heading, score };
    }
    if (!best || best.score - kept < CONNECTION_TURN_MIN_GAIN) continue;
    out[pinId] = normalizeHeadingDeg(best.heading);
  }
  return out;
}

const SIDE_BEARING_DEG = { north: 0, east: 90, south: 180, west: 270 };

/** Compass bearing (0 = north, 90 = east) of a layout vector where y grows south. */
function layoutBearingDeg(dx, dy) {
  return (Math.atan2(dx, -dy) * 180) / Math.PI;
}

/** Circular mean of angles in degrees. */
function meanAngleDeg(angles) {
  const x = angles.reduce((sum, deg) => sum + Math.cos((deg * Math.PI) / 180), 0);
  const y = angles.reduce((sum, deg) => sum + Math.sin((deg * Math.PI) / 180), 0);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/**
 * Tilt that puts an ATR's through-street on the line to its TMC partners.
 * The ATR keeps its own N/S or E/W arms; only the drawn tilt follows the
 * bearing to the TMC on the leg that connects to it. Without this the ATR box
 * sits beside the dash instead of on it. ATR–ATR and TMC–TMC pairs are left alone.
 */
export function atrHeadingOnTmcCorridor(pairs, pins, labels = {}, { skipPinIds = null, atrAxisByPinId = null } = {}) {
  const xy = projectPinsToMeterXY(pins);
  const aims = new Map();
  const aim = (atr, side, other) => {
    const from = xy[atr?.id];
    const to = xy[other?.id];
    const sideBearing = SIDE_BEARING_DEG[side];
    if (!from || !to || sideBearing == null || skipPinIds?.has?.(atr.id)) return;
    const axis = atrAxisByPinId?.[atr.id];
    if (axis && throughAxisFromSide(side) && throughAxisFromSide(side) !== axis) return;
    const heading = layoutBearingDeg(to.x - from.x, to.y - from.y) - sideBearing;
    if (!aims.has(atr.id)) aims.set(atr.id, []);
    aims.get(atr.id).push(heading);
  };
  for (const pair of pairs || []) {
    if (pair?.a?.id == null || pair?.b?.id == null) continue;
    const aAtr = pinIsAtrStation(pair.a, labels);
    if (aAtr === pinIsAtrStation(pair.b, labels)) continue;
    if (aAtr) aim(pair.a, pair.approachA, pair.b);
    else aim(pair.b, pair.approachB, pair.a);
  }
  const out = {};
  for (const [pinId, headings] of aims) out[pinId] = normalizeHeadingDeg(meanAngleDeg(headings));
  return out;
}

/**
 * True when another pin's center lies on the layout segment (a skip-hop that
 * would draw a dash through an in-between schematic). End caps are ignored so
 * the pair's own frames do not count.
 */
export function layoutCorridorCrossesOtherNode(
  x1,
  y1,
  x2,
  y2,
  positionsById,
  idA,
  idB,
  radius = NODE_FRAME_PX * 0.42,
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return false;
  for (const [id, p] of Object.entries(positionsById || {})) {
    if (id === idA || id === idB) continue;
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) continue;
    const t = ((p.x - x1) * dx + (p.y - y1) * dy) / len2;
    if (t < 0.12 || t > 0.88) continue;
    const dist = Math.hypot(p.x - (x1 + t * dx), p.y - (y1 + t * dy));
    if (dist < radius) return true;
  }
  return false;
}

/**
 * Sides to draw a corridor on from layout Δx/Δy and each pin's heading.
 * Named street-facing approaches in the pair override these in the view.
 */
export function layoutCorridorLink(idA, idB, positionsById, headingA = 0, headingB = 0) {
  const pa = positionsById?.[idA];
  const pb = positionsById?.[idB];
  if (!Number.isFinite(pa?.x) || !Number.isFinite(pa?.y)) return null;
  if (!Number.isFinite(pb?.x) || !Number.isFinite(pb?.y)) return null;
  return layoutApproachSides(pa, pb, headingA, headingB);
}

/** World-space box covering canvas plus overlay points (corridor tips, labels). */
export function worldOverlayBox(points, canvasW, canvasH, pad = NODE_PX) {
  let minX = 0;
  let minY = 0;
  let maxX = Number(canvasW) || 0;
  let maxY = Number(canvasH) || 0;
  for (const p of points || []) {
    const x = Number(p?.x);
    const y = Number(p?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const p = Number.isFinite(pad) ? pad : NODE_PX;
  minX -= p;
  minY -= p;
  maxX += p;
  maxY += p;
  return {
    left: minX,
    top: minY,
    width: Math.max(maxX - minX, 1),
    height: Math.max(maxY - minY, 1),
  };
}
