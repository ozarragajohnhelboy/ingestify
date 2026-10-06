/**
 * fitBounds does not move the camera in the same turn. Reading getCenter /
 * getZoom immediately returns the previous view. Writing that view back into
 * controlled map props snaps the camera away from the pins.
 */

export function mapViewportIsReady(width, height) {
  return Number(width) >= 2 && Number(height) >= 2;
}

/**
 * Zoom to keep once fitBounds has settled.
 * A null minimum leaves the fitted zoom alone (grid ↔ map sync).
 */
export function zoomAfterLocationsFit(zoom, minZoom) {
  if (minZoom == null || !Number.isFinite(minZoom)) {
    return Number.isFinite(zoom) ? zoom : null;
  }
  if (!Number.isFinite(zoom)) return minZoom;
  return zoom < minZoom ? minZoom : zoom;
}

/** True when the controlled center already matches the settled camera. */
export function centerMatches(prev, lat, lng) {
  if (!prev || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return Math.abs(prev.lat - lat) < 1e-8 && Math.abs(prev.lng - lng) < 1e-8;
}
