import { FLOW_SLOT_ORDER, slotPixel } from "../lib/flowCompareCore.js";

/**
 * Excel-style 5×5 block: center location ID + 8 peripheral value boxes.
 * Spatial layout only — no direction name labels beside inputs.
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
}) {
  const slotSet = new Set(visibleSlots || []);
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
  const centerCls = `absolute flex items-center justify-center overflow-hidden rounded-xl border-2 px-1 text-center text-[11px] font-bold leading-tight break-words shadow-md ${
    d
      ? "bg-white border-white text-[#0b1730]"
      : "bg-[#0B0B45] border-[#0B0B45] text-white"
  }`;
  const shellCls = `relative overflow-hidden rounded-xl border shadow-inner ${
    d ? "border-white bg-[#0b1730]" : "border-[#0B0B45] bg-[#eef3f8]"
  }`;

  return (
    <div className={`mx-auto ${shellCls}`} style={{ width, height }}>
      {/* Crosshair guides toward the center — reinforces the N/S/E/W intersection layout. */}
      <div
        className={`pointer-events-none absolute left-1/2 top-0 h-full w-px ${d ? "bg-white" : "bg-[#0B0B45]"}`}
        aria-hidden
      />
      <div
        className={`pointer-events-none absolute top-1/2 left-0 h-px w-full ${d ? "bg-white" : "bg-[#0B0B45]"}`}
        aria-hidden
      />

      <div
        className={centerCls}
        style={{ left: "30%", top: "30%", width: "40%", height: "40%" }}
        title="Location"
      >
        {centerLabel || "—"}
      </div>

      {FLOW_SLOT_ORDER.map((mvKey) => {
        if (!slotSet.has(mvKey)) return null;
        const { x, y } = slotPixel(mvKey, width, height);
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
            {readOnly ? (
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
