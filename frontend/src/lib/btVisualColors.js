/** Canonical BT Data Visual colors — shared across line graph, heat map, peak stats. */

export const BT_VIS_ANOMALY = "#FFA600";

/** Peak 15-min highlight — chart border + PEAK HR label. */
export const BT_VIS_PEAK_FIFTEEN = "#eab308";

export const BT_VIS_LINE_BLUE = {
  light: { stroke: "#2563eb", fill: "#3b82f6" },
  dark: { stroke: "#0ea5e9", fill: "#38bdf8" },
};

export const BT_VIS_MISSING = {
  bandFill: { light: "rgba(100,116,139,0.16)", dark: "rgba(148,163,184,0.22)" },
  bandStroke: { light: "rgba(100,116,139,0.6)", dark: "rgba(148,163,184,0.7)" },
  cellBg: { light: "#e2e8f0", dark: "#334155" },
  text: { light: "#64748b", dark: "#cbd5e1" },
};

/** Heat map traffic scale: green (light) → yellow (mid) → red (heavy). */
export const BT_HEAT_GREEN = { r: 34, g: 197, b: 94 };
export const BT_HEAT_YELLOW = { r: 234, g: 179, b: 8 };
export const BT_HEAT_RED = { r: 220, g: 38, b: 38 };

function lerpChannel(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function rgbString(r, g, b) {
  return `rgb(${r}, ${g}, ${b})`;
}

export function heatTrafficRgb(t) {
  const clamped = Math.min(1, Math.max(0, t));
  if (clamped <= 0.5) {
    const u = clamped * 2;
    return rgbString(
      lerpChannel(BT_HEAT_GREEN.r, BT_HEAT_YELLOW.r, u),
      lerpChannel(BT_HEAT_GREEN.g, BT_HEAT_YELLOW.g, u),
      lerpChannel(BT_HEAT_GREEN.b, BT_HEAT_YELLOW.b, u),
    );
  }
  const u = (clamped - 0.5) * 2;
  return rgbString(
    lerpChannel(BT_HEAT_YELLOW.r, BT_HEAT_RED.r, u),
    lerpChannel(BT_HEAT_YELLOW.g, BT_HEAT_RED.g, u),
    lerpChannel(BT_HEAT_YELLOW.b, BT_HEAT_RED.b, u),
  );
}

export function isBtNegativeValue(value) {
  return value != null && Number.isFinite(Number(value)) && Number(value) < 0;
}

export const BT_VIS_NEGATIVE_TEXT = { light: "#dc2626", dark: "#f87171" };

export function negativeValueText(d) {
  return d ? BT_VIS_NEGATIVE_TEXT.dark : BT_VIS_NEGATIVE_TEXT.light;
}

export function heatTrafficColor(value, maxVal) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  const n = Number(value);
  // Soft zero tint is applied by the heatmap UI (TRJ-style light green).
  if (n === 0) return null;
  const t = n < 0 ? 0 : (maxVal > 0 ? n / maxVal : 0);
  return heatTrafficRgb(Math.min(1, Math.max(0, t)));
}

export function heatTrafficTextColor(value, _maxVal, d) {
  if (value == null) return null;
  const n = Number(value);
  if (n < 0) return negativeValueText(d);
  // Theme-locked for readability: black on light mode, white on dark — never
  // flip by heat intensity (that mixed white/black texts on the same heatmap).
  return d ? "#ffffff" : "#0f172a";
}

export function missingCellBg(d) {
  return d ? BT_VIS_MISSING.cellBg.dark : BT_VIS_MISSING.cellBg.light;
}

export function missingCellText(d) {
  return d ? BT_VIS_MISSING.text.dark : BT_VIS_MISSING.text.light;
}

export function missingBandFill(d) {
  return d ? BT_VIS_MISSING.bandFill.dark : BT_VIS_MISSING.bandFill.light;
}

export function missingBandStroke(d) {
  return d ? BT_VIS_MISSING.bandStroke.dark : BT_VIS_MISSING.bandStroke.light;
}

export function lineChartTheme(d) {
  const mode = d ? BT_VIS_LINE_BLUE.dark : BT_VIS_LINE_BLUE.light;
  return {
    accentColor: mode.fill,
    accentStroke: mode.stroke,
    axisColor: d ? "#64748b" : "#94a3b8",
    gridColor: d ? "#1e293b" : "#e2e8f0",
  };
}

/**
 * Palette for multi-direction line graph (“All directions”).
 *
 * Ordered so neighbouring entries stay far apart in hue — a TMC file draws all 16
 * movements at once, so every slot has to be tellable from the one beside it.
 */
export const BT_DIRECTION_LINE_COLORS = [
  "#3b82f6",
  "#ef4444",
  "#22c55e",
  "#f59e0b",
  "#a855f7",
  "#06b6d4",
  "#f97316",
  "#ec4899",
  "#84cc16",
  "#6366f1",
  "#14b8a6",
  "#f43f5e",
  "#eab308",
  "#d946ef",
  "#0ea5e9",
  "#7c3aed",
];

export function directionLineColor(movement, index = 0) {
  // Hashing the movement name collided (ENB/NWB, NEB/WNB, …) and drew several
  // directions in the same colour; the series position cannot collide.
  const slot = Number.isInteger(index) && index >= 0 ? index : 0;
  return BT_DIRECTION_LINE_COLORS[slot % BT_DIRECTION_LINE_COLORS.length];
}

/** Shared Recharts layout for BT line graphs (volume + peak bound). */
export const BT_LINE_CHART_LAYOUT = {
  height: 300,
  margin: { top: 4, right: 12, bottom: 4, left: -10 },
  xAxis: {
    height: 68,
    tickMargin: 4,
    tickDy: 16,
    fontSize: 10,
  },
  brush: {
    height: 20,
    bottomGap: 4,
  },
};

export function lineChartXAxisTick(axisColor) {
  return {
    fill: axisColor,
    fontSize: BT_LINE_CHART_LAYOUT.xAxis.fontSize,
    dy: BT_LINE_CHART_LAYOUT.xAxis.tickDy,
  };
}
