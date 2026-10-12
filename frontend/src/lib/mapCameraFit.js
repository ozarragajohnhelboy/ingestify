/**
 * Opening All Flow starts the map far from most projects. fitBounds does not
 * move the camera in the same turn, and its animation zooms in, then back
 * out. A tight cluster or a single site is placed directly. A wider set is
 * jumped once to the zoom that still shows every pin.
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

/**
 * Zoom to keep once a fit has been chosen.
 * A null minimum leaves the fitted zoom alone (grid ↔ map sync).
 * This only raises a zoom that landed further out than the minimum.
 */
export function zoomAfterLocationsFit(zoom, minZoom) {
  if (minZoom == null || !Number.isFinite(minZoom)) {
    return Number.isFinite(zoom) ? zoom : null;
  }
  if (!Number.isFinite(zoom)) return minZoom;
  return zoom < minZoom ? minZoom : zoom;
}

/**
 * Zoom for a wide set of pins, applied in the same camera move as the center.
 * The minimum is a floor, not a second zoom. Raising past the zoom that
 * already frames every pin crops the outer ones, and the next fit zooms
 * back out — that is the jitter.
 * A missing fit zoom stays missing. Turning it into the minimum zoom parks
 * the camera on the centroid and leaves the outer pins off screen.
 */
export function frameLocationsZoom(fitZoom, minZoom) {
  if (!Number.isFinite(fitZoom)) return null;
  const floored = zoomAfterLocationsFit(fitZoom, minZoom);
  if (floored == null) return fitZoom;
  return Math.min(floored, fitZoom);
}

/** Smaller than this, padding eats the viewport and the fitted zoom is a guess. */
export function mapViewportCanFrame(width, height, padding = 24) {
  const min = Math.max(Number(padding) * 2 + 64, 112);
  return Number(width) >= min && Number(height) >= min;
}

function latMercator(lat) {
  const sin = Math.sin((lat * Math.PI) / 180);
  const rad = Math.log((1 + sin) / (1 - sin)) / 2;
  return Math.max(Math.min(rad, Math.PI), -Math.PI) / 2;
}

/**
 * Integer zoom that frames a lat/lng span in the viewport, padding included.
 * One level out (floor) so the edge pins stay inside without a follow-up fit.
 * @returns {number | null}
 */
export function fittedZoom({
  latSpan,
  lngSpan,
  centerLat,
  width,
  height,
  padding = 0,
  maxZoom = 21,
}) {
  const mapWidth = Number(width) - padding * 2;
  const mapHeight = Number(height) - padding * 2;
  if (!(mapWidth >= 1) || !(mapHeight >= 1)) return null;
  const halfLat = Math.max(Number(latSpan) || 0, 0) / 2;
  const latFraction = Math.abs(
    latMercator(Number(centerLat) + halfLat) - latMercator(Number(centerLat) - halfLat),
  ) / Math.PI;
  const lngFraction = Math.max(Number(lngSpan) || 0, 0) / 360;
  const zoomFor = (pixels, fraction) => (
    fraction > 0 ? Math.log2(pixels / 256 / fraction) : maxZoom
  );
  const zoom = Math.min(zoomFor(mapHeight, latFraction), zoomFor(mapWidth, lngFraction), maxZoom);
  if (!Number.isFinite(zoom)) return null;
  return Math.max(0, Math.min(Math.floor(zoom), maxZoom));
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

/**
 * True when the camera is actually on the pins, not merely when a still-loading
 * world bounds happens to contain them. That false "already framed" is what
 * leaves All Flow on the default view.
 */
export function mapFramesLocations(bounds, plan) {
  const points = plan?.points;
  if (!mapBoundsContain(bounds, points)) return false;
  const center = bounds.getCenter?.();
  const ne = bounds.getNorthEast?.();
  const sw = bounds.getSouthWest?.();
  if (
    !center || typeof center.lat !== "function"
    || !ne || typeof ne.lat !== "function"
    || !sw || typeof sw.lat !== "function"
  ) {
    return false;
  }
  const latSlack = Math.max(Number(plan.latSpan) || 0, 0.02);
  const lngSlack = Math.max(Number(plan.lngSpan) || 0, 0.02);
  if (Math.abs(center.lat() - plan.lat) > latSlack * 2) return false;
  if (Math.abs(center.lng() - plan.lng) > lngSlack * 2) return false;
  const viewLat = Math.abs(ne.lat() - sw.lat());
  const viewLng = Math.abs(ne.lng() - sw.lng());
  const maxLat = Math.max((Number(plan.latSpan) || 0) * 12, 0.5);
  const maxLng = Math.max((Number(plan.lngSpan) || 0) * 12, 0.5);
  return viewLat <= maxLat && viewLng <= maxLng;
}
