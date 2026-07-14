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
  theme,
  d,
  width = 220,
  height = 200,
  ariaPrefix = "",
}) {
  const slotSet = new Set(visibleSlots || []);
  const inputCls = `w-10 rounded border text-center text-[11px] font-mono tabular-nums py-0.5 focus:outline-none focus:ring-1 ${theme.input} ${theme.inputFocus}`;
  const centerCls = `absolute flex items-center justify-center overflow-hidden rounded-lg border-2 px-1 text-center text-[11px] font-bold leading-tight break-words ${
    d
      ? "bg-[#1d1733] border-violet-800/60 text-violet-200"
      : "bg-violet-100 border-violet-300 text-violet-800"
  }`;
  const shellCls = `relative overflow-hidden rounded-xl border ${
    d ? "border-[#1e3052] bg-[#0d1a2e]/40" : "border-slate-200 bg-slate-50/80"
  }`;

  return (
    <div className={`mx-auto ${shellCls}`} style={{ width, height }}>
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
        return (
          <div
            key={mvKey}
            className="absolute"
            style={{ left: x, top: y, transform: "translate(-50%, -50%)" }}
          >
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
              className={inputCls}
              aria-label={ariaPrefix ? `${ariaPrefix} slot ${mvKey}` : `Flow slot ${mvKey}`}
            />
          </div>
        );
      })}
    </div>
  );
}
