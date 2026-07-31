/**
 * Screen geometry for All Flow pin info boxes — keep in sync with PinMarker
 * layout in BtFlowCompareMap.jsx (side offset + bottom: PIN_H + 2).
 */

export const FLOW_PIN_H = 52;
export const FLOW_POPUP_W = 260;
export const FLOW_INFO_BOX_SIDE_OFFSET_PX = 14;
/** Approx max info-box height (header + FlowSlotGrid) for overlap checks. */
export const FLOW_INFO_BOX_H_PX = 290;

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
