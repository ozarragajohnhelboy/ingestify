/**
 * Placement for the Class Type by Time Interval peak callout.
 * Recharts clips to the plot, so a centered / insideTopRight label is cut off
 * at midnight (left edge) and when the peak sits near the Y max (top edge).
 */

export const PEAK_CLASS_CHART_MARGIN = { top: 28, right: 16, bottom: 4, left: 8 };

export function estimatePeakLabelWidth(text, fontSize = 10) {
  return Math.ceil(String(text || "").length * fontSize * 0.62);
}

export function isPeakClassSlot(payloadSlot, peakSlot) {
  if (payloadSlot == null || peakSlot == null) return false;
  return Number(payloadSlot) === Number(peakSlot);
}

/**
 * Keep the two-line peak callout (value + "Class peak") inside the plot.
 * `viewBox` is the vertical ReferenceLine rect (x = line, y/height = plot).
 */
export function placePeakClassChartLabel(viewBox, {
  labelWidth = 72,
  pad = 6,
  fontSize = 10,
} = {}) {
  const lineX = Number(viewBox?.x) || 0;
  const top = Number(viewBox?.y) || 0;
  const leftGutter = pad + labelWidth * 0.55;

  let textAnchor = "middle";
  let x = lineX;
  if (lineX < leftGutter) {
    textAnchor = "start";
    x = lineX + pad;
  }

  const valueY = top + pad + fontSize;
  const nameY = valueY + fontSize + 2;
  return { x, textAnchor, valueY, nameY };
}
