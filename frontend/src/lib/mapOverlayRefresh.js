/**
 * Pin OverlayViews live on a map pane that CSS-transforms during pan/zoom.
 * Triggering resize + panTo mid-gesture redraws them from lat/lng without that
 * transform, so markers and info boxes jump then snap back.
 */

export function mapGestureBlocksOverlayRefresh(gestureActive) {
  return Boolean(gestureActive);
}

/**
 * @param {google.maps.Map | null | undefined} mapInstance
 * @param {{ gestureActive?: boolean, skipPan?: boolean, mapsEvent?: { trigger: Function } }} [options]
 * @returns {boolean} true when resize/panTo ran
 */
export function refreshGoogleMapOverlays(mapInstance, options = {}) {
  if (mapGestureBlocksOverlayRefresh(options.gestureActive)) return false;
  if (!mapInstance) return false;
  const mapsEvent = options.mapsEvent
    || (typeof window !== "undefined" ? window.google?.maps?.event : null);
  if (typeof mapsEvent?.trigger !== "function") return false;
  mapsEvent.trigger(mapInstance, "resize");
  // panTo(getCenter()) during a fit reads the previous camera and cancels
  // the jump onto the pins.
  if (options.skipPan) return true;
  if (typeof mapInstance.getCenter !== "function" || typeof mapInstance.panTo !== "function") {
    return true;
  }
  const center = mapInstance.getCenter();
  if (center) mapInstance.panTo(center);
  return true;
}
