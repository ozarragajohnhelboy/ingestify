/**
 * Layout helpers for browser zoom and narrow CSS viewports.
 *
 * Ctrl+/- zoom shrinks `window.innerWidth` (fewer CSS pixels) but usually
 * leaves `visualViewport.scale` at 1. Fixed-percent tables and bar labels
 * then overflow into neighbors. Use these checks so cells scroll/clip and
 * labels hide instead of colliding.
 */

export const CHART_BAR_LABEL_HIDDEN_PX = 28;
export const CHART_BAR_LABEL_PCT_ONLY_PX = 48;
/** Minimum CSS width for stretch-to-fill heatmap columns (FHWA / speed bins). */
export const HEAT_STRETCH_COL_MIN_PX = 36;

/** @returns {"hidden" | "pct" | "full"} */
export function chartBarLabelMode(width) {
  const w = Number(width);
  if (!Number.isFinite(w)) return "full";
  if (w < CHART_BAR_LABEL_HIDDEN_PX) return "hidden";
  if (w < CHART_BAR_LABEL_PCT_ONLY_PX) return "pct";
  return "full";
}

export function chartBarLabelFits(width, minWidth = CHART_BAR_LABEL_HIDDEN_PX) {
  const w = Number(width);
  if (!Number.isFinite(w)) return true;
  const min = Number(minWidth);
  return Number.isFinite(min) && w >= min;
}
