/** On-canvas schematic draw size (px) — must match BtFlowLegsView. */
export const NODE_PX = 400;
export const NODE_FRAME_PAD = 36;
export const NODE_FRAME_PX = NODE_PX + NODE_FRAME_PAD * 2;

/** Overview camera fill fraction (lower = more zoomed out). */
export const OVERVIEW_FILL = 0.72;
/** Comfort floor when every schematic already fits the viewport. */
export const ZOOM_MIN = 0.28;
/** Hard floor so k never hits 0 on very wide layouts. */
export const ZOOM_ABS_MIN = 0.02;
export const ZOOM_MAX = 6;
/** Wheel / − button may go slightly past the fit scale. */
const FIT_ZOOM_SLACK = 0.9;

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

/** Lowest k the camera may use so all current pins can still fit on screen. */
export function gridZoomFloor(positionsById, canvasW, canvasH) {
  const kFit = fitScaleForPositions(positionsById, canvasW, canvasH);
  return Math.max(ZOOM_ABS_MIN, Math.min(ZOOM_MIN, kFit * FIT_ZOOM_SLACK));
}

/** CSS camera: translate(x,y) scale(k) rotate(r) with origin 0 0. */
export function viewAngleRad(v) {
  return ((Number(v?.r) || 0) * Math.PI) / 180;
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
