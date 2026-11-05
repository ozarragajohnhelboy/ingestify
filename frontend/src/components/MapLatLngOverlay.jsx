import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  overlayDivPixelStyle,
  overlayPaneHasPanTransform,
} from "../lib/mapLatLngOverlay.js";

/**
 * Lat/lng HTML overlay. Follows the pane transform during a CSS pan; rebases
 * left/top only when Maps has cleared that transform (long-drag tile rebase).
 */
export function MapLatLngOverlay({
  map,
  position,
  mapPaneName = "overlayMouseTarget",
  zIndex,
  getPixelPositionOffset,
  children,
}) {
  const container = useMemo(() => {
    const el = document.createElement("div");
    el.style.position = "absolute";
    // Empty overlay chrome must not swallow clicks for pins underneath.
    el.style.pointerEvents = "none";
    return el;
  }, []);
  const [ready, setReady] = useState(false);
  const overlayRef = useRef(null);
  const positionRef = useRef(position);
  positionRef.current = position;
  const offsetRef = useRef(getPixelPositionOffset);
  offsetRef.current = getPixelPositionOffset;
  const paneRef = useRef(mapPaneName);
  paneRef.current = mapPaneName;
  const positionRetryRef = useRef(0);

  useEffect(() => {
    container.style.zIndex = zIndex == null ? "" : String(zIndex);
  }, [container, zIndex]);

  useEffect(() => {
    if (!map || !window.google?.maps?.OverlayView) return undefined;

    const overlay = new window.google.maps.OverlayView();
    overlayRef.current = overlay;
    let retryTimer = null;

    const scheduleRetry = () => {
      // The first draw often runs before the projection exists, or while a
      // pan is still on the pane. One miss leaves the pin blank until a
      // later resize.
      if (positionRetryRef.current >= 12 || retryTimer != null) return;
      positionRetryRef.current += 1;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        applyPosition();
      }, 80);
    };

    const applyPosition = () => {
      const pane = overlay.getPanes()?.[paneRef.current] || container.parentElement;
      const projection = overlay.getProjection?.();
      const pos = positionRef.current;
      const projectionReady = Boolean(
        projection && pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lng),
      );
      // Short pans keep a CSS translate on the pane — do not write left/top.
      // Long pans clear that translate and call draw() so we can rebase.
      if (!projectionReady || overlayPaneHasPanTransform(pane)) {
        scheduleRetry();
        return;
      }
      positionRetryRef.current = 0;
      const point = projection.fromLatLngToDivPixel(
        new window.google.maps.LatLng(pos.lat, pos.lng),
      );
      const offsetFn = offsetRef.current;
      const offset = typeof offsetFn === "function"
        ? offsetFn(container.offsetWidth, container.offsetHeight)
        : { x: 0, y: 0 };
      const style = overlayDivPixelStyle(point, offset);
      if (!style) return;
      container.style.left = style.left;
      container.style.top = style.top;
    };

    overlay.onAdd = () => {
      const pane = overlay.getPanes()?.[paneRef.current];
      pane?.appendChild(container);
      setReady(true);
    };
    overlay.draw = applyPosition;
    overlay.onRemove = () => {
      if (retryTimer != null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      overlayRef.current = null;
      if (container.parentNode) container.parentNode.removeChild(container);
      setReady(false);
    };

    overlay.setMap(map);
    return () => {
      if (retryTimer != null) window.clearTimeout(retryTimer);
      overlay.setMap(null);
    };
  }, [map, container]);

  useEffect(() => {
    positionRetryRef.current = 0;
    overlayRef.current?.draw?.();
  }, [position?.lat, position?.lng]);

  if (!map || !ready) return null;
  return createPortal(children, container);
}
