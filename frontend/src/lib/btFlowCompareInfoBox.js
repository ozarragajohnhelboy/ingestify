/**
 * Screen geometry for All Flow pin info boxes — keep in sync with PinMarker
 * layout in BtFlowCompareMap.jsx (side offset + bottom: PIN_H + 2).
 */

export const FLOW_PIN_H = 52;
export const FLOW_POPUP_W = 280;
export const FLOW_INFO_BOX_SIDE_OFFSET_PX = 14;
/** Approx max pin popup height (header + View Grid; grid lives in modal now). */
export const FLOW_INFO_BOX_H_PX = 170;

/** Screen AABB of the pin info box relative to the pin tip (container pixels). */
export function infoBoxScreenRect(pinX, pinY) {
  const bottom = pinY - FLOW_PIN_H + 20;
  const top = bottom - FLOW_INFO_BOX_H_PX;
  const left = pinX + FLOW_INFO_BOX_SIDE_OFFSET_PX;
  const right = left + FLOW_POPUP_W;
  return { left, right, top, bottom };
}

export function infoBoxesOverlap(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** Lat/lng → map-container pixels (inverse of the pin-drag linear approx). */
export function latLngToContainerPixel(map, lat, lng) {
  if (!map?.getBounds || !map?.getDiv) return null;
  const bounds = map.getBounds();
  const div = map.getDiv();
  if (!bounds || !div) return null;
  const ne = bounds.getNorthEast();
  const sw = bounds.getSouthWest();
  const width = div.clientWidth;
  const height = div.clientHeight;
  const lngSpan = ne.lng() - sw.lng();
  const latSpan = ne.lat() - sw.lat();
  if (!width || !height || !lngSpan || !latSpan) return null;
  return {
    x: ((lng - sw.lng()) / lngSpan) * width,
    y: ((ne.lat() - lat) / latSpan) * height,
  };
}

/**
 * Keep `pinId` open; drop any already-open pin whose info box would collide with it.
 * If the map projection is unavailable, fall back to a single open box.
 */
export function openPinIdsWithoutOverlap(prevOpenIds, pinId, pinList, map) {
  const next = new Set([pinId]);
  const opening = pinList.find((row) => row.id === pinId);
  const openingPx = opening && map
    ? latLngToContainerPixel(map, opening.lat, opening.lng)
    : null;
  if (!openingPx) return next;

  const openingRect = infoBoxScreenRect(openingPx.x, openingPx.y);
  for (const id of prevOpenIds) {
    if (id === pinId) continue;
    const other = pinList.find((row) => row.id === id);
    if (!other) continue;
    const otherPx = latLngToContainerPixel(map, other.lat, other.lng);
    if (!otherPx) continue;
    if (!infoBoxesOverlap(openingRect, infoBoxScreenRect(otherPx.x, otherPx.y))) {
      next.add(id);
    }
  }
  return next;
}

/** Pixel radius for treating two pins as stacked on the map. */
export const PIN_STACK_RADIUS_PX = 18;

function pixelDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * All pins whose tip lies within `radiusPx` of the given map-container pixel.
 * Stable order follows `pins` array order.
 */
export function pinsNearPixel(pins, map, x, y, radiusPx = PIN_STACK_RADIUS_PX) {
  if (!map || !Array.isArray(pins) || !Number.isFinite(x) || !Number.isFinite(y)) return [];
  const origin = { x, y };
  const out = [];
  for (const pin of pins) {
    if (!pin || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) continue;
    const px = latLngToContainerPixel(map, pin.lat, pin.lng);
    if (!px) continue;
    if (pixelDistance(origin, px) <= radiusPx) out.push(pin);
  }
  return out;
}

/**
 * Pins stacked on top of `anchorPin` (including itself), by current viewport pixels.
 * Returns [] when the map/anchor is missing; a single-element list when alone.
 */
export function overlappingPinsAt(pins, map, anchorPin, radiusPx = PIN_STACK_RADIUS_PX) {
  if (!anchorPin || !Number.isFinite(anchorPin.lat) || !Number.isFinite(anchorPin.lng)) {
    return [];
  }
  const px = map ? latLngToContainerPixel(map, anchorPin.lat, anchorPin.lng) : null;
  if (!px) {
    // No projection — only exact lat/lng matches count as stacked.
    return (pins || []).filter(
      (pin) => pin
        && pin.lat === anchorPin.lat
        && pin.lng === anchorPin.lng,
    );
  }
  return pinsNearPixel(pins, map, px.x, px.y, radiusPx);
}

export function overlappingPinIds(pins, map, anchorPin, radiusPx = PIN_STACK_RADIUS_PX) {
  return overlappingPinsAt(pins, map, anchorPin, radiusPx).map((pin) => pin.id);
}

/** Stable key for a stack so focus can persist across re-hovers. */
export function pinStackKey(pinIds) {
  return [...(pinIds || [])].map(String).sort().join("|");
}

/**
 * Advance focus within a stack (wrap). Returns the next index into `stackIds`.
 */
export function nextStackFocusIndex(stackIds, currentIndex) {
  const n = stackIds?.length || 0;
  if (n <= 0) return 0;
  const cur = Number.isInteger(currentIndex) ? currentIndex : 0;
  return (cur + 1 + n * 10) % n;
}
