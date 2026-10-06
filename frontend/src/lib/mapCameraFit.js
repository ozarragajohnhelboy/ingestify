/**
 * Opening All Flow starts the map far from most projects. fitBounds does not
 * move the camera in the same turn, and a read during that flight locks the
 * view before the pins are on screen. A tight cluster or a single site is
 * placed directly. A wider set is jumped to its center first, then fitted
 * once — a second zoom in and back out is what lags when there are many pins.
 */

/** About 200m. Closer than this, fitBounds zooms into a flight instead of a frame. */
export const DIRECT_FIT_SPAN_DEG = 0.002;

export function mapViewportIsReady(width, height) {
  return Number(width) >= 2 && Number(height) >= 2;
}

/** True when the controlled center already matches the settled camera. */
export function centerMatches(prev, lat, lng) {
  if (!prev || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return Math.abs(prev.lat - lat) < 1e-8 && Math.abs(prev.lng - lng) < 1e-8;
}

/**
 * @param {{ lat: number, lng: number }[]} coords
 * @returns {{ lat: number, lng: number, latSpan: number, lngSpan: number, direct: boolean, points: { lat: number, lng: number }[] } | null}
 */
export function coordFocusPlan(coords) {
  const points = (Array.isArray(coords) ? coords : []).filter(
    (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng),
  );
  if (!points.length) return null;
  let lat = 0;
  let lng = 0;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const point of points) {
    lat += point.lat;
    lng += point.lng;
    minLat = Math.min(minLat, point.lat);
    maxLat = Math.max(maxLat, point.lat);
    minLng = Math.min(minLng, point.lng);
    maxLng = Math.max(maxLng, point.lng);
  }
  const latSpan = maxLat - minLat;
  const lngSpan = maxLng - minLng;
  return {
    lat: lat / points.length,
    lng: lng / points.length,
    latSpan,
    lngSpan,
    direct: points.length === 1 || (latSpan < DIRECT_FIT_SPAN_DEG && lngSpan < DIRECT_FIT_SPAN_DEG),
    points,
  };
}

/** True when every pin is inside the map bounds. A missing bounds is not a fit. */
export function mapBoundsContain(bounds, points) {
  if (!bounds || typeof bounds.contains !== "function") return false;
  const list = Array.isArray(points) ? points : [];
  if (!list.length) return false;
  return list.every(
    (point) => Number.isFinite(point?.lat)
      && Number.isFinite(point?.lng)
      && bounds.contains({ lat: point.lat, lng: point.lng }),
  );
}
