import { FLOW_SLOT_ORDER, atrThroughSlots, slotPixel } from "../lib/flowCompareCore.js";
import { SlotCountInput } from "./SlotCountInput.jsx";

/** ATR four-box layout: in and out side by side on each end of the through-street. */
const ATR_SLOT_COORDS = {
  NL: { x: 0.25, y: 0.12 },
  NT: { x: 0.75, y: 0.12 },
  SL: { x: 0.25, y: 0.88 },
  ST: { x: 0.75, y: 0.88 },
  WL: { x: 0.12, y: 0.32 },
  WT: { x: 0.12, y: 0.68 },
  EL: { x: 0.88, y: 0.32 },
  ET: { x: 0.88, y: 0.68 },
};

function atrSlotPixel(mvKey, width, height) {
  const c = ATR_SLOT_COORDS[mvKey];
  if (!c) return slotPixel(mvKey, width, height);
  return { x: c.x * width, y: c.y * height };
}

/**
 * Excel-style 5×5 block: center location ID + 8 peripheral value boxes.
 * Spatial layout only — no direction name labels beside inputs.
 * ATR (`layout="atr"`) is a midblock tube: in and out on each end of one axis.
 */
export function FlowSlotGrid({
  values,
  visibleSlots,
  centerLabel,
  onValueChange,
  onMouseDown,
  onClick,
  d,
  width = 220,
  height = 200,
  ariaPrefix = "",
  highlightSlots = null,
  readOnly = false,
  onSlotCommit = null,
  layout = "intersection",
  throughAxis = "ns",
}) {
  const atr = layout === "atr";
  const axis = throughAxis === "ew" ? "ew" : "ns";
  const slotSet = new Set(atr ? atrThroughSlots(axis) : (visibleSlots || []));
  const highlightSet = new Set(
    (highlightSlots || []).map((s) => String(s || "").trim().toUpperCase()).filter(Boolean),
  );
  const valueCls = d
    ? "bg-[#0b1730] border-white/80 text-white"
    : "bg-white border-[#0B0B45] text-[#0B0B45]";
  const inputCls = `w-10 rounded-md border text-center text-[11px] font-mono tabular-nums py-0.5 shadow-sm transition-shadow focus:outline-none focus:ring-2 focus:shadow ${valueCls} ${
    d ? "focus:border-white focus:ring-white/30" : "focus:border-[#0B0B45] focus:ring-[#0B0B45]/30"
  }`;
  const staticCls = `w-10 rounded-md border text-center text-[11px] font-mono tabular-nums py-0.5 shadow-sm ${valueCls}`;
  const centerCls = `absolute flex items-center justify-center overflow-hidden rounded-xl border-2 px-0.5 text-center font-bold leading-none break-words shadow-md ${
    atr ? "text-[8px]" : "text-[11px] leading-tight"
  } ${
    d
      ? "bg-white border-white text-[#0b1730]"
      : "bg-[#0B0B45] border-[#0B0B45] text-white"
  }`;
  const shellCls = `relative overflow-hidden rounded-xl border shadow-inner ${
    d ? "border-white bg-[#0b1730]" : "border-[#0B0B45] bg-[#eef3f8]"
  }`;
  const guideCls = d ? "bg-white" : "bg-[#0B0B45]";

  return (
    <div
      className={`mx-auto ${shellCls}`}
      style={{ width, height }}
      data-station={atr ? "atr" : "tmc"}
      data-through-axis={atr ? axis : undefined}
    >
      {atr ? (
        axis === "ew" ? (
          <div
            className={`pointer-events-none absolute left-0 top-1/2 h-1.5 w-full -translate-y-1/2 rounded-full opacity-50 ${guideCls}`}
            aria-hidden
          />
        ) : (
          <div
            className={`pointer-events-none absolute left-1/2 top-0 h-full w-1.5 -translate-x-1/2 rounded-full opacity-50 ${guideCls}`}
            aria-hidden
          />
        )
      ) : (
        <>
          {/* Crosshair guides toward the center — reinforces the N/S/E/W intersection layout. */}
          <div
            className={`pointer-events-none absolute left-1/2 top-0 h-full w-px ${guideCls}`}
            aria-hidden
          />
          <div
            className={`pointer-events-none absolute top-1/2 left-0 h-px w-full ${guideCls}`}
            aria-hidden
          />
        </>
      )}

      <div
        className={centerCls}
        style={{ left: "30%", top: "30%", width: "40%", height: "40%" }}
        title="Location"
      >
        {centerLabel || "—"}
      </div>

      {FLOW_SLOT_ORDER.map((mvKey) => {
        if (!slotSet.has(mvKey)) return null;
        const { x, y } = atr ? atrSlotPixel(mvKey, width, height) : slotPixel(mvKey, width, height);
        const highlighted = highlightSet.has(mvKey);
        const highlightCls = highlighted
          ? d
            ? " ring-2 ring-amber-400/90 border-amber-400"
            : " ring-2 ring-amber-500/80 border-amber-500"
          : "";
        return (
          <div
            key={mvKey}
            className="absolute"
            style={{ left: x, top: y, transform: "translate(-50%, -50%)" }}
          >
            {readOnly && onSlotCommit && values?.[mvKey] && values[mvKey] !== "null" ? (
              <SlotCountInput
                value={values[mvKey]}
                onCommit={(raw) => onSlotCommit(mvKey, raw)}
                className={`${inputCls}${highlightCls}`}
                ariaLabel={ariaPrefix ? `${ariaPrefix} slot ${mvKey}` : `Flow slot ${mvKey}`}
              />
            ) : readOnly ? (
              <div
                className={`${staticCls}${highlightCls}`}
                aria-label={ariaPrefix ? `${ariaPrefix} slot ${mvKey}` : `Flow slot ${mvKey}`}
              >
                {values?.[mvKey] ? values[mvKey] : "\u00A0"}
              </div>
            ) : (
            <input
              type="text"
              inputMode={values?.[mvKey] === "null" ? "text" : "numeric"}
              value={values?.[mvKey] ?? ""}
              readOnly={values?.[mvKey] === "null"}
              onChange={(e) => {
                if (values?.[mvKey] === "null") return;
                onValueChange?.(mvKey, e.target.value.replace(/\D/g, ""));
              }}
              onMouseDown={onMouseDown}
              onClick={onClick}
              className={`${inputCls}${highlightCls}`}
              aria-label={ariaPrefix ? `${ariaPrefix} slot ${mvKey}` : `Flow slot ${mvKey}`}
            />
            )}
          </div>
        );
      })}
    </div>
  );
}
