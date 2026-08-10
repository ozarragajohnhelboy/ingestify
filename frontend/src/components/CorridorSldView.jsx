import { useEffect, useMemo, useRef, useState } from "react";
import {
  arrowTemplateSvgMarkup,
  buildCorridorSldArrowLayout,
  buildCorridorSldSvg,
} from "../lib/flowArrowDraw.js";
import { FLOW_SLOT_ORDER, resolvePinLocDisplay } from "../lib/flowCompareCore.js";
import { FlowSlotGrid } from "./FlowSlotGrid.jsx";

const SLD_INFO_BOX_W = 224;
const SLD_INFO_BOX_H = 232;
const SLD_DEFAULT_W = 1100;
const SLD_DEFAULT_H = 720;

/**
 * Hover-only info box for a Straight Line Diagram arrow — same slot-grid card
 * as the All Flow pin info box. Only slots belonging to plotted arrows carry a
 * value; the hovered arrow's slots are highlighted.
 */
export function SldArrowInfoBox({ item, values, centerLabel, title, canvasW, canvasH, theme, d }) {
  if (!item) return null;
  const left = Math.max(
    4,
    Math.min(canvasW - SLD_INFO_BOX_W - 4, item.x - SLD_INFO_BOX_W / 2),
  );
  const above = item.y - SLD_INFO_BOX_H - 14;
  const top = above >= 4
    ? above
    : Math.max(4, Math.min(canvasH - SLD_INFO_BOX_H - 4, item.y + 14));
  return (
    <div
      className="pointer-events-none absolute z-30"
      style={{ left, top, width: SLD_INFO_BOX_W }}
    >
      <div
        className={`overflow-hidden rounded-xl border shadow-2xl ring-1 ${
          d ? "border-[#1e3052] bg-[#0a1525] ring-black/20" : "border-slate-200 bg-white ring-black/5"
        }`}
      >
        <div className="h-[3px] w-full" style={{ background: item.color }} aria-hidden />
        <div
          className={`flex items-start justify-between gap-2 border-b px-2.5 py-1.5 ${
            d ? "border-[#1e3052] bg-[#0d1a2e]/50" : "border-slate-100 bg-slate-50/60"
          }`}
        >
          <div className="min-w-0">
            <p className={`truncate text-[11px] font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
              {title || centerLabel}
            </p>
            <p className={`text-[10px] ${d ? "text-slate-500" : "text-slate-400"}`}>
              Loc {centerLabel}
            </p>
          </div>
          <span
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold text-white"
            style={{ background: item.color }}
          >
            {item.badge?.movementCode || "—"}
          </span>
        </div>
        <div className="px-2 py-2">
          <FlowSlotGrid
            values={values}
            visibleSlots={FLOW_SLOT_ORDER}
            highlightSlots={item.slots}
            centerLabel={centerLabel}
            theme={theme}
            d={d}
            width={196}
            height={168}
            readOnly
            ariaPrefix="Straight line diagram"
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Layout arrows for every pin that has plotted close-map arrows, each relative
 * to its own pin on the shared corridor schematic.
 */
export function buildAllPinsCorridorSldArrows({
  pins,
  pinArrowsById = {},
  valuesByPinId = {},
  width,
  height,
}) {
  const list = Array.isArray(pins) ? pins : [];
  const out = [];
  for (const pin of list) {
    if (!pin?.id || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) continue;
    const arrows = pinArrowsById[pin.id] || [];
    if (!arrows.length) continue;
    const laid = buildCorridorSldArrowLayout({
      pins: list,
      focusPinId: pin.id,
      arrows,
      valuesByPinId,
      width,
      height,
    });
    for (const item of laid) {
      out.push({
        ...item,
        id: `${pin.id}:${item.id}`,
        pinId: pin.id,
        arrowId: item.id,
        pinLabel: pin.label || pin.id,
        pinTitle: pin.name || pin.label || pin.id,
      });
    }
  }
  return out;
}

function gridValuesForArrow(values, item) {
  const plotted = new Set(item?.slots || []);
  const out = {};
  for (const slot of FLOW_SLOT_ORDER) {
    const raw = values?.[slot];
    out[slot] = plotted.has(slot) && raw !== undefined && raw !== null ? String(raw) : "";
  }
  return out;
}

/**
 * Corridor Straight Line Diagram canvas — used by the close-map SLD tab and the
 * main-map Filters SLD toggle (all pins / all plotted arrows).
 */
export function CorridorSldView({
  pins = [],
  focusPinId = "",
  /** Single-pin mode: arrows for one focus pin. */
  arrows = null,
  /** Multi-pin mode: arrows keyed by pin id (main map). */
  pinArrowsById = null,
  valuesByPinId = {},
  /** Optional single-pin values fallback when valuesByPinId is empty. */
  values = null,
  theme,
  d,
  className = "",
  emptyMessage = "Plot arrows on Close Map to see them here.",
}) {
  const hostRef = useRef(null);
  const [size, setSize] = useState({ w: SLD_DEFAULT_W, h: SLD_DEFAULT_H });
  const [hoveredId, setHoveredId] = useState(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === "undefined") return undefined;
    const apply = () => {
      const w = Math.max(320, Math.floor(host.clientWidth));
      const h = Math.max(240, Math.floor(host.clientHeight));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  const sldPins = useMemo(() => {
    return (pins || []).filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng));
  }, [pins]);

  const multi = pinArrowsById != null && arrows == null;

  const sldArrows = useMemo(() => {
    if (!sldPins.length) return [];
    if (multi) {
      return buildAllPinsCorridorSldArrows({
        pins: sldPins,
        pinArrowsById,
        valuesByPinId,
        width: size.w,
        height: size.h,
      });
    }
    const list = arrows || [];
    if (!list.length) return [];
    const focus = focusPinId || sldPins[0]?.id;
    const byPin = valuesByPinId && Object.keys(valuesByPinId).length
      ? valuesByPinId
      : focus
        ? { [focus]: values || {} }
        : {};
    return buildCorridorSldArrowLayout({
      pins: sldPins,
      focusPinId: focus,
      arrows: list,
      valuesByPinId: byPin,
      width: size.w,
      height: size.h,
    }).map((item) => ({
      ...item,
      pinId: focus,
      pinLabel: resolvePinLocDisplay(
        sldPins.find((p) => p.id === focus)?.name || "",
        sldPins.find((p) => p.id === focus)?.label || "",
      ) || focus,
      pinTitle: sldPins.find((p) => p.id === focus)?.name
        || sldPins.find((p) => p.id === focus)?.label
        || focus,
    }));
  }, [sldPins, multi, pinArrowsById, arrows, focusPinId, valuesByPinId, values, size]);

  const sldSvg = useMemo(() => {
    if (!sldPins.length) return "";
    return buildCorridorSldSvg({
      pins: sldPins,
      focusPinId: focusPinId || sldPins[0]?.id,
      width: size.w,
      height: size.h,
    });
  }, [sldPins, focusPinId, size]);

  const hovered = useMemo(
    () => sldArrows.find((a) => a.id === hoveredId) || null,
    [sldArrows, hoveredId],
  );

  const hoverValues = useMemo(() => {
    if (!hovered) return {};
    const pinVals = valuesByPinId?.[hovered.pinId] || values || {};
    return gridValuesForArrow(pinVals, hovered);
  }, [hovered, valuesByPinId, values]);

  const hasArrows = sldArrows.length > 0;

  return (
    <div ref={hostRef} className={`relative min-h-0 min-w-0 flex-1 ${className}`}>
      {!hasArrows ? (
        <div
          className={`flex h-full min-h-[240px] items-center justify-center px-6 text-center text-sm ${
            d ? "text-slate-400" : "text-slate-500"
          }`}
        >
          {emptyMessage}
        </div>
      ) : (
        <div
          className="relative h-full w-full overflow-hidden rounded-xl border border-slate-300 bg-[#f0f0f0]"
          onMouseLeave={() => setHoveredId(null)}
        >
          <div
            className="pointer-events-none absolute inset-0"
            dangerouslySetInnerHTML={{ __html: sldSvg }}
          />
          {sldArrows.map((item) => {
            const box = Math.max(40, item.size * 2 + 8);
            const svg = arrowTemplateSvgMarkup(item.template, { color: item.color, size: item.size });
            const isHovered = item.id === hoveredId;
            return (
              <div
                key={item.id}
                className="absolute"
                style={{
                  left: item.x - box / 2,
                  top: item.y - box,
                  width: box,
                  height: box,
                  transform: `rotate(${item.rot}deg) scaleX(${item.flipX ? -1 : 1}) scaleY(${item.flipY ? -1 : 1})`,
                  transformOrigin: "bottom center",
                  cursor: item.hasData ? "pointer" : "default",
                  zIndex: isHovered ? 20 : 10,
                }}
                onMouseEnter={() => {
                  if (item.hasData) setHoveredId(item.id);
                }}
                onMouseLeave={() =>
                  setHoveredId((id) => (id === item.id ? null : id))
                }
              >
                <svg
                  width={box}
                  height={box}
                  viewBox={svg.viewBox}
                  style={
                    isHovered
                      ? { filter: "drop-shadow(0 0 3px rgba(37,99,235,0.9))" }
                      : undefined
                  }
                >
                  <g dangerouslySetInnerHTML={{ __html: svg.body }} />
                </svg>
              </div>
            );
          })}
          <SldArrowInfoBox
            item={hovered}
            values={hoverValues}
            centerLabel={hovered?.pinLabel || "—"}
            title={hovered?.pinTitle || ""}
            canvasW={size.w}
            canvasH={size.h}
            theme={theme}
            d={d}
          />
        </div>
      )}
    </div>
  );
}

export default CorridorSldView;
