import { useRef, useState } from "react";
import {
  APPROACH_ROTATION_DEG,
  ARROW_TEMPLATE_META,
  arrowFlowChevronsMarkup,
  arrowTemplateSvgMarkup,
  nearestArrowLayoutId,
} from "../lib/flowArrowDraw.js";
import { formatPinSlotValue } from "../lib/pinDirectionList.js";

export const PIN_MAP_ZOOM = 19;
/** Large enough that out/in value chips don't hide the glyph. */
export const GRID_ARROW_SIZE = 42;
export const APPROACH_ARM = 108;
export const SVG_SIZE = 400;
/**
 * On-screen width of the traffic-flow mini map (panel is 22rem minus px-3).
 * Ties one SVG unit to a fixed ground distance at PIN_MAP_ZOOM, so the main
 * map can redraw the same arrows and scale them with its own zoom.
 */
export const GRID_MAP_VIEW_PX = 328;

export const APPROACH_BASE = {
  north: { x: 200, y: 200 + APPROACH_ARM },
  south: { x: 200, y: 200 - APPROACH_ARM },
  east: { x: 200 - APPROACH_ARM, y: 200 },
  west: { x: 200 + APPROACH_ARM, y: 200 },
};

const TEMPLATE_FAN_X = {
  left: -26,
  through: 0,
  right: 26,
  uturn: 0,
};

const TEMPLATE_FAN_Y = {
  left: 6,
  through: 8,
  right: 6,
  // Past L/T/R, still on the asphalt — U-turns need the extra arm length.
  uturn: 36,
};

/** Default SVG position for a row (after approach rotate + fan). */
export function defaultGridArrowLayout(row) {
  const base = APPROACH_BASE[row.approach] || { x: 200, y: 200 };
  const rot = APPROACH_ROTATION_DEG[row.approach] ?? 0;
  const fanX = TEMPLATE_FAN_X[row.template] ?? 0;
  const fanY = TEMPLATE_FAN_Y[row.template] ?? 0;
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    id: row.id,
    code: row.code,
    approach: row.approach,
    template: row.template,
    x: base.x + fanX * cos - fanY * sin,
    y: base.y + fanX * sin + fanY * cos,
    rotation: rot,
    flipX: false,
    flipY: false,
  };
}

/** Out (tail) / in (tip) anchors in local arrow coords (tip toward −Y for through). */
export function valueLabelAnchors(template, size) {
  const s = size;
  if (template === "right") {
    return { out: { x: 0, y: s * 0.92 }, inn: { x: s * 1.05, y: 0 } };
  }
  if (template === "left") {
    return { out: { x: 0, y: s * 0.92 }, inn: { x: -s * 1.05, y: 0 } };
  }
  if (template === "uturn") {
    return { out: { x: -s * 0.5, y: s * 0.92 }, inn: { x: s * 0.5, y: s * 0.92 } };
  }
  return { out: { x: 0, y: s * 0.95 }, inn: { x: 0, y: -s * 1.0 } };
}

function clientToSvg(svgEl, clientX, clientY) {
  const pt = svgEl.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = svgEl.getScreenCTM();
  if (!ctm) return null;
  const local = pt.matrixTransform(ctm.inverse());
  return {
    x: Math.min(SVG_SIZE - 8, Math.max(8, local.x)),
    y: Math.min(SVG_SIZE - 8, Math.max(8, local.y)),
  };
}

/**
 * Shared 400×400 SVG arrow layer used by the legs view and Traffic Flow panel.
 * @param {boolean} [editable=true] — when false, arrows are select-only (no drag).
 */
export function FlowArrowsCanvas({
  rows,
  layoutsById,
  selectedIds,
  bounceId,
  /** Bound-pick pulse: these arrows run chevrons without changing color. */
  animateIds = null,
  onPickRow,
  onLayoutChange,
  showValues,
  /** When set, only this approach's arrows get value chips (bound selection). */
  valueApproach = null,
  /** Run the flow chevrons on every arrow, not just the selected one. */
  alwaysAnimate = false,
  /** CSS layer scale vs viewport (1 = north-up; √2 when rotated fill). */
  layerScale = 1,
  /** Glyph size in SVG units (toolbar Size slider). */
  arrowSize = GRID_ARROW_SIZE,
  editable = true,
  className = "pointer-events-none absolute inset-0 h-full w-full",
}) {
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const lastPosRef = useRef(null);
  const [hoveredId, setHoveredId] = useState(null);
  const selectedSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  const pulseSet = animateIds instanceof Set ? animateIds : new Set(animateIds || []);
  const scale = Number(layerScale) > 0 ? Number(layerScale) : 1;
  const baseSize = Number(arrowSize) > 0 ? Number(arrowSize) : GRID_ARROW_SIZE;
  // Counter-scale glyphs so a larger rotated layer does not make arrows look bigger.
  const glyphSize = baseSize / scale;
  const hitR = Math.max(14, baseSize * 0.52) / scale;
  const labelFont = 11 / scale;

  const pickNearest = (clientX, clientY) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const pt = clientToSvg(svg, clientX, clientY);
    if (!pt) return null;
    const layouts = Object.values(layoutsById || {});
    return nearestArrowLayoutId(pt, layouts, hitR * 1.2);
  };

  const onPointerDown = (e, rowId) => {
    e.preventDefault();
    e.stopPropagation();
    const svg = svgRef.current;
    if (!svg) return;
    const id = pickNearest(e.clientX, e.clientY) || rowId;
    const layout = layoutsById[id];
    if (!layout) return;
    const pt = clientToSvg(svg, e.clientX, e.clientY);
    if (!pt) return;
    const alreadySelected = selectedSet.has(id);

    if (!editable) {
      onPickRow?.(id);
      return;
    }

    dragRef.current = {
      id,
      ox: pt.x - layout.x,
      oy: pt.y - layout.y,
      moved: false,
      pointerId: e.pointerId,
      startX: layout.x,
      startY: layout.y,
      wasSelected: alreadySelected,
    };
    lastPosRef.current = { x: layout.x, y: layout.y };
    setHoveredId(id);
    if (!alreadySelected) {
      onPickRow?.(id);
    }

    const onMove = (ev) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== ev.pointerId) return;
      const nextPt = clientToSvg(svg, ev.clientX, ev.clientY);
      if (!nextPt) return;
      const next = { x: nextPt.x - drag.ox, y: nextPt.y - drag.oy };
      if (Math.abs(next.x - drag.startX) > 2 || Math.abs(next.y - drag.startY) > 2) {
        drag.moved = true;
      }
      lastPosRef.current = next;
      onLayoutChange?.(drag.id, next, false);
    };
    const onUp = (ev) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== ev.pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      dragRef.current = null;
      if (drag.moved && lastPosRef.current) {
        onLayoutChange?.(drag.id, lastPosRef.current, true);
      } else if (drag.wasSelected && !drag.moved) {
        onPickRow?.(drag.id);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const paintRows = [...rows].sort((a, b) => {
    const score = (id) => (id === hoveredId ? 2 : selectedSet.has(id) ? 1 : 0);
    return score(a.id) - score(b.id);
  });

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
      overflow="hidden"
      className={className}
      style={{ overflow: "hidden" }}
      aria-label={editable ? "Draggable direction arrows" : "Direction arrows"}
      onPointerMove={(e) => {
        if (dragRef.current) return;
        setHoveredId(pickNearest(e.clientX, e.clientY));
      }}
      onPointerLeave={() => {
        if (!dragRef.current) setHoveredId(null);
      }}
    >
      {/* Arrow bodies first so value chips can paint above every glyph. */}
      {paintRows.map((row) => {
        const layout = layoutsById[row.id];
        if (!layout) return null;
        const selected = selectedSet.has(row.id);
        const bouncing = bounceId === row.id;
        const pulsing = pulseSet.has(row.id);
        const hovered = hoveredId === row.id;
        const baseColor = row.color || ARROW_TEMPLATE_META[row.template]?.color || "#2563eb";
        const color = baseColor;
        const mark = arrowTemplateSvgMarkup(row.template, { color, size: glyphSize });
        const rot = layout.rotation ?? 0;
        const sx = layout.flipX || layout.flipped ? -1 : 1;
        const sy = layout.flipY ? -1 : 1;
        const showChevrons = pulsing || bouncing || (pulseSet.size === 0 && (alwaysAnimate || selected));
        return (
          <g
            key={`arrow-${row.id}`}
            className={editable ? "pointer-events-auto" : "pointer-events-none"}
            transform={`translate(${layout.x} ${layout.y}) rotate(${rot}) scale(${sx} ${sy})`}
            style={{ cursor: editable ? "grab" : "default", touchAction: "none" }}
            onPointerDown={editable ? (e) => onPointerDown(e, row.id) : undefined}
            onPointerMove={(e) => {
              if (dragRef.current) return;
              setHoveredId(pickNearest(e.clientX, e.clientY));
            }}
            onPointerLeave={(e) => {
              if (dragRef.current) return;
              setHoveredId(pickNearest(e.clientX, e.clientY));
            }}
          >
            <circle r={hitR} fill="transparent" />
            <g
              style={{
                pointerEvents: "none",
                filter: hovered
                  ? "drop-shadow(0 0 1.5px #fff) drop-shadow(0 0 3.5px #fff)"
                  : undefined,
              }}
              dangerouslySetInnerHTML={{ __html: mark.body }}
            />
            {showChevrons ? (
              <g
                style={{ pointerEvents: "none" }}
                dangerouslySetInnerHTML={{
                  __html: arrowFlowChevronsMarkup(row.template, { size: glyphSize }),
                }}
              />
            ) : null}
          </g>
        );
      })}
      {/* Value chips on top — never covered by neighboring arrows. */}
      {showValues
        ? rows.map((row) => {
            if (valueApproach && String(row.approach || "").toLowerCase() !== String(valueApproach).toLowerCase()) {
              return null;
            }
            const layout = layoutsById[row.id];
            if (!layout) return null;
            const anchors = valueLabelAnchors(row.template, glyphSize);
            const rot = layout.rotation ?? 0;
            // Bound select: one movement total per arrow (NL/NT/NR/NU = Data Summary).
            // Slot start/end totals are All Flow macros — not the bound turn counts.
            if (valueApproach) {
              // Through → arrow tip (toward hub). U-turn → outer end of loop
              // (keep inside the 400 SVG so the label stays visible).
              const mid = row.template === "uturn"
                ? { x: 0, y: glyphSize * 0.95 }
                : row.template === "through"
                  ? { x: anchors.inn.x, y: anchors.inn.y }
                  : {
                    x: (anchors.out.x + anchors.inn.x) / 2,
                    y: (anchors.out.y + anchors.inn.y) / 2,
                  };
              return (
                <g
                  key={`vals-${row.id}`}
                  transform={`translate(${layout.x} ${layout.y}) rotate(${rot})`}
                  style={{ pointerEvents: "none" }}
                >
                  <g transform={`translate(${mid.x} ${mid.y}) rotate(${-rot})`}>
                    <text
                      textAnchor="middle"
                      y={labelFont * 0.35}
                      fill="#0f172a"
                      fontSize={labelFont}
                      fontWeight="800"
                      fontFamily="ui-monospace,monospace"
                      stroke="#f8fafc"
                      strokeWidth={2.5 / scale}
                      paintOrder="stroke"
                    >
                      {formatPinSlotValue(row.value)}
                    </text>
                  </g>
                </g>
              );
            }
            return (
              <g
                key={`vals-${row.id}`}
                transform={`translate(${layout.x} ${layout.y}) rotate(${rot})`}
                style={{ pointerEvents: "none" }}
              >
                <g transform={`translate(${anchors.out.x} ${anchors.out.y}) rotate(${-rot})`}>
                  <text
                    textAnchor="middle"
                    y={labelFont * 0.35}
                    fill="#b45309"
                    fontSize={labelFont}
                    fontWeight="700"
                    fontFamily="ui-monospace,monospace"
                    stroke="#f8fafc"
                    strokeWidth={2.5 / scale}
                    paintOrder="stroke"
                  >
                    {formatPinSlotValue(row.startValue)}
                  </text>
                </g>
                <g transform={`translate(${anchors.inn.x} ${anchors.inn.y}) rotate(${-rot})`}>
                  <text
                    textAnchor="middle"
                    y={labelFont * 0.35}
                    fill="#1d4ed8"
                    fontSize={labelFont}
                    fontWeight="700"
                    fontFamily="ui-monospace,monospace"
                    stroke="#f8fafc"
                    strokeWidth={2.5 / scale}
                    paintOrder="stroke"
                  >
                    {formatPinSlotValue(row.endValue)}
                  </text>
                </g>
              </g>
            );
          })
        : null}
    </svg>
  );
}

export default FlowArrowsCanvas;
