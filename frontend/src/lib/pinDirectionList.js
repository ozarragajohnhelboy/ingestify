/**
 * Shared All Flow pin direction list (info box) + View Grid Map arrow rows.
 * Grid map uses raw CSV movements (NL/NT/NR/NU…) so L / T / R / U can each plot.
 */

import {
  ARROW_APPROACHES,
  ARROW_TEMPLATE_META,
  ARROW_TEMPLATES,
  arrowEndpointSlots,
  arrowMovementCode,
  arrowTravelLabels,
  movementsForArrow,
} from "./flowArrowDraw.js";
import {
  expandFlowMovementAllowlist,
  fileMovementTotals,
  movementInFlowAllowlist,
  startSlotValues,
} from "./flowCompareCore.js";

/** Compact through pairs — fallback when CSV movements are unavailable. */
export const PIN_DIRECTION_LIST_ROWS = [
  {
    code: "NT",
    approach: "north",
    template: "through",
    parts: [
      { label: "south-out", slot: "NT" },
      { label: "north-in", slot: "ST" },
    ],
  },
  {
    code: "ST",
    approach: "south",
    template: "through",
    parts: [
      { label: "north-out", slot: "SL" },
      { label: "south-in", slot: "NL" },
    ],
  },
  {
    code: "WT",
    approach: "west",
    template: "through",
    parts: [
      { label: "east-out", slot: "WL" },
      { label: "west-in", slot: "EL" },
    ],
  },
  {
    code: "ET",
    approach: "east",
    template: "through",
    parts: [
      { label: "west-out", slot: "ET" },
      { label: "east-in", slot: "WT" },
    ],
  },
];

export function formatPinSlotValue(raw) {
  if (raw == null || raw === "") return "—";
  if (String(raw).toLowerCase() === "null") return "null";
  return String(raw);
}

export function pinDirectionRowsForSlots(visibleSlots) {
  const slotSet = new Set(visibleSlots || []);
  return PIN_DIRECTION_LIST_ROWS.filter((row) => (
    row.parts.some((part) => slotSet.has(part.slot))
  ));
}

export function formatPinDirectionRowLabel(row, values) {
  const body = (row.parts || [])
    .map((part) => `${part.label} ${formatPinSlotValue(values?.[part.slot])}`)
    .join(", ");
  return `${row.code} (${body})`;
}

function sumMatchedMovements(totals, movementKeys) {
  const allow = expandFlowMovementAllowlist(movementKeys);
  let sum = 0;
  let any = false;
  let hasNull = false;
  for (const key of Object.keys(totals || {})) {
    if (!movementInFlowAllowlist(key, allow)) continue;
    any = true;
    const t = totals[key];
    if (t === null) {
      hasNull = true;
      continue;
    }
    sum += Number(t) || 0;
  }
  if (!any) return { present: false, value: null };
  if (hasNull && sum === 0) return { present: true, value: null };
  return { present: true, value: hasNull ? null : sum };
}

/**
 * One View Grid Map row for approach × template (even if not in CSV — values may be empty).
 * @param {string} [idOverride]
 */
export function buildGridMapArrowRow(template, approach, file, fromMin, toMin, idOverride) {
  const meta = ARROW_TEMPLATE_META[template] || ARROW_TEMPLATE_META.through;
  const movementKeys = movementsForArrow(template, approach);
  const code = arrowMovementCode(template, approach) || `${String(approach || "?").slice(0, 1).toUpperCase()}?`;
  const travel = arrowTravelLabels(approach, template);
  const { startSlot, endSlot } = arrowEndpointSlots(approach, movementKeys);
  const startLabel = String(travel.startLabel || "out").toLowerCase().replace(/_/g, "-");
  const endLabel = String(travel.endLabel || "in").toLowerCase().replace(/_/g, "-");

  let startValue = null;
  let endValue = null;
  let value = null;
  if (file && fromMin != null && toMin != null) {
    const totals = fileMovementTotals(file, fromMin, toMin);
    const slotValues = startSlotValues(file, fromMin, toMin);
    const { present: hasTotal, value: sum } = sumMatchedMovements(totals, movementKeys);
    if (hasTotal) value = sum;
    startValue = startSlot != null ? slotValues[startSlot] : null;
    endValue = endSlot != null ? slotValues[endSlot] : null;
  }

  return {
    id: idOverride || `${approach}-${template}`,
    code,
    approach,
    template,
    color: meta.color,
    templateLabel: meta.label,
    startLabel,
    endLabel,
    startSlot,
    endSlot,
    startValue,
    endValue,
    value,
  };
}

/** Templates auto-seeded on first View Traffic Flow open (U-turn is manual). */
export const AUTO_PLOT_ARROW_TEMPLATES = ["through", "left", "right"];

/**
 * Auto-plot rows for View Grid Map: one entry per approach × turn that exists
 * in the pin’s CSV movements for the selected period.
 * Labels use All Flow slot totals: "NT (south-out 121, north-in 0)".
 *
 * @param {object} [opts]
 * @param {string[]} [opts.templates] — default all L/T/R/U; traffic-flow seed uses through/left/right
 * @param {string[]} [opts.approaches] — default all cardinals; may be narrowed from nearby pins
 */
export function buildGridMapArrowRows(file, fromMin, toMin, opts = {}) {
  if (!file || fromMin == null || toMin == null) return [];
  const present = new Set(
    [...(file.movements || [])].map((m) => String(m || "").trim().toUpperCase()).filter(Boolean),
  );
  if (!present.size) return [];

  const templates = (opts.templates || ARROW_TEMPLATES).filter((t) => ARROW_TEMPLATES.includes(t));
  const approaches = (opts.approaches || ARROW_APPROACHES).filter((a) => ARROW_APPROACHES.includes(a));
  if (!templates.length || !approaches.length) return [];

  const rows = [];

  for (const approach of approaches) {
    for (const template of templates) {
      const movementKeys = movementsForArrow(template, approach);
      if (!movementKeys.length) continue;
      const allow = expandFlowMovementAllowlist(movementKeys);
      const inFile = [...present].some((mv) => allow.has(mv) || movementInFlowAllowlist(mv, allow));
      if (!inFile) continue;

      const totals = fileMovementTotals(file, fromMin, toMin);
      const { present: hasTotal } = sumMatchedMovements(totals, movementKeys);
      if (!hasTotal) continue;

      rows.push(buildGridMapArrowRow(template, approach, file, fromMin, toMin));
    }
  }
  return rows;
}

/** e.g. NT (south-out 121, north-in 0) — same style as the pin info list. */
export function formatGridMapArrowRowLabel(row) {
  const start = row?.startLabel || "out";
  const end = row?.endLabel || "in";
  return `${row.code} (${start} ${formatPinSlotValue(row?.startValue)}, ${end} ${formatPinSlotValue(row?.endValue)})`;
}
