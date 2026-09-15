/**
 * Close-view Ctrl+drag rotate: preview heading from pointer motion.
 * The live schematic stays put until mouse-up.
 */

/** Ghost copy of the original roads, on top of the full-opacity live legs. */
export const ROTATE_SHADOW_OPACITY = 0.3;

export function headingFromRotatePointer(
  startHeading,
  startPointerAngleDeg,
  clientX,
  clientY,
  originX,
  originY,
) {
  const pointerDeg = (Math.atan2(clientY - originY, clientX - originX) * 180) / Math.PI;
  return Number(startHeading) + (pointerDeg - Number(startPointerAngleDeg));
}

export function rotatePreviewTransform(headingDeg) {
  return `rotate(${Number(headingDeg) || 0}deg)`;
}

export function rotatePreviewMoved(startHeading, nextHeading, thresholdDeg = 0.4) {
  return Math.abs(Number(nextHeading) - Number(startHeading)) > thresholdDeg;
}

/** Show or hide the CSS preview without a React render. Pass null heading to hide. */
export function setRotatePreviewEls(shadowEl, headingDeg) {
  const show = headingDeg != null && Number.isFinite(Number(headingDeg));
  if (!shadowEl) return;
  shadowEl.style.display = show ? "block" : "none";
  if (show) shadowEl.style.transform = rotatePreviewTransform(headingDeg);
}
