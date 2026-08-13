import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GoogleMap } from "@react-google-maps/api";
import {
  APPROACH_ROTATION_DEG,
  ARROW_APPROACHES,
  ARROW_TEMPLATE_META,
  ARROW_TEMPLATES,
  arrowTemplateSvgMarkup,
} from "../lib/flowArrowDraw.js";
import { estimateCorridorHeadingDeg, estimateIntersectionApproaches } from "../lib/flowCompareCore.js";
import {
  AUTO_PLOT_ARROW_TEMPLATES,
  buildGridMapArrowRow,
  buildGridMapArrowRows,
  formatGridMapArrowRowLabel,
  formatPinSlotValue,
} from "../lib/pinDirectionList.js";

const GRID_BOUNCE_STYLE_ID = "bt-flow-grid-arrow-bounce-style";
export const PIN_MAP_ZOOM = 19;
/** Large enough that out/in value chips don't hide the glyph. */
export const GRID_ARROW_SIZE = 42;
const APPROACH_ARM = 86;
export const SVG_SIZE = 400;
/**
 * On-screen width of the traffic-flow mini map (panel is 22rem minus px-3).
 * Ties one SVG unit to a fixed ground distance at PIN_MAP_ZOOM, so the main
 * map can redraw the same arrows and scale them with its own zoom.
 */
export const GRID_MAP_VIEW_PX = 328;
/**
 * When the map is CSS-rotated, grow the layer so corners stay filled
 * (√2 covers up to 45°/135°). Arrow glyphs are drawn smaller by this factor
 * so they keep the same on-screen size as north-up.
 */
const MAP_ROTATE_FILL = Math.SQRT2;

const PIN_MAP_OPTIONS = {
  disableDefaultUI: true,
  zoomControl: false,
  mapTypeControl: false,
  streetViewControl: false,
  fullscreenControl: false,
  clickableIcons: false,
  gestureHandling: "none",
  keyboardShortcuts: false,
  draggable: false,
  scrollwheel: false,
  disableDoubleClickZoom: true,
};

export function ensureGridBounceStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById(GRID_BOUNCE_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = GRID_BOUNCE_STYLE_ID;
  style.textContent = `
@keyframes bt-grid-arrow-bounce {
  0%, 100% { transform: translateY(0); }
  35% { transform: translateY(-14px); }
  55% { transform: translateY(-7px); }
}
.bt-grid-arrow-bounce {
  animation: bt-grid-arrow-bounce 0.7s ease-in-out 2;
}
`;
  document.head.appendChild(style);
}

const APPROACH_BASE = {
  north: { x: 200, y: 200 + APPROACH_ARM },
  south: { x: 200, y: 200 - APPROACH_ARM },
  east: { x: 200 - APPROACH_ARM, y: 200 },
  west: { x: 200 + APPROACH_ARM, y: 200 },
};

const TEMPLATE_FAN_X = {
  left: -28,
  through: 0,
  right: 28,
  uturn: -48,
};

const TEMPLATE_FAN_Y = {
  left: 8,
  through: 10,
  right: 8,
  uturn: 14,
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
  };
}

/** Out (tail) / in (tip) anchors in local arrow coords (tip toward −Y for through). */
function valueLabelAnchors(template, size) {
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

/** Yellow-highlight only numeric tokens in list labels. */
function highlightGridListNumbers(text, valueClassName) {
  const raw = String(text || "");
  if (!raw) return null;
  const parts = raw.split(/(-?\d+(?:\.\d+)?|null|—)/gi);
  return parts.map((part, i) => {
    if (!part) return null;
    if (/^(?:-?\d+(?:\.\d+)?|null|—)$/i.test(part)) {
      return (
        <span key={`n-${i}`} className={`font-semibold ${valueClassName}`}>
          {part}
        </span>
      );
    }
    return <span key={`t-${i}`}>{part}</span>;
  });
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

function GridArrowsSvg({
  rows,
  layoutsById,
  selectedIds,
  bounceId,
  onPickRow,
  onLayoutChange,
  showValues,
  /** CSS layer scale vs viewport (1 = north-up; √2 when rotated fill). */
  layerScale = 1,
}) {
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const lastPosRef = useRef(null);
  const selectedSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  const scale = Number(layerScale) > 0 ? Number(layerScale) : 1;
  // Counter-scale glyphs so a larger rotated layer does not make arrows look bigger.
  const glyphSize = GRID_ARROW_SIZE / scale;
  const hitR = 34 / scale;
  const labelFont = 11 / scale;
  const labelW = 44 / scale;
  const labelH = 18 / scale;
  const labelRx = 3 / scale;

  const onPointerDown = (e, rowId) => {
    e.preventDefault();
    e.stopPropagation();
    const svg = svgRef.current;
    if (!svg) return;
    const layout = layoutsById[rowId];
    if (!layout) return;
    const pt = clientToSvg(svg, e.clientX, e.clientY);
    if (!pt) return;
    const alreadySelected = selectedSet.has(rowId);
    dragRef.current = {
      id: rowId,
      ox: pt.x - layout.x,
      oy: pt.y - layout.y,
      moved: false,
      pointerId: e.pointerId,
      startX: layout.x,
      startY: layout.y,
      wasSelected: alreadySelected,
    };
    lastPosRef.current = { x: layout.x, y: layout.y };
    if (!alreadySelected) {
      onPickRow?.(rowId);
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
        // Click again on selected arrow → unselect (skip if it was a drag).
        onPickRow?.(drag.id);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-label="Draggable direction arrows"
    >
      {/* Arrow bodies first so value chips can paint above every glyph. */}
      {rows.map((row) => {
        const layout = layoutsById[row.id];
        if (!layout) return null;
        const selected = selectedSet.has(row.id);
        const bouncing = bounceId === row.id;
        const baseColor = row.color || ARROW_TEMPLATE_META[row.template]?.color || "#2563eb";
        const color = selected || bouncing ? "#f59e0b" : baseColor;
        const mark = arrowTemplateSvgMarkup(row.template, { color, size: glyphSize });
        const rot = layout.rotation ?? 0;
        return (
          <g
            key={`arrow-${row.id}`}
            className="pointer-events-auto"
            transform={`translate(${layout.x} ${layout.y}) rotate(${rot})`}
            style={{ cursor: "grab", touchAction: "none" }}
            onPointerDown={(e) => onPointerDown(e, row.id)}
          >
            <g className={bouncing ? "bt-grid-arrow-bounce" : undefined}>
              <circle r={hitR} fill="transparent" />
              <g dangerouslySetInnerHTML={{ __html: mark.body }} />
            </g>
          </g>
        );
      })}
      {/* Value chips on top — never covered by neighboring arrows. */}
      {showValues
        ? rows.map((row) => {
            if (!selectedSet.has(row.id)) return null;
            const layout = layoutsById[row.id];
            if (!layout) return null;
            const anchors = valueLabelAnchors(row.template, glyphSize);
            const rot = layout.rotation ?? 0;
            return (
              <g
                key={`vals-${row.id}`}
                transform={`translate(${layout.x} ${layout.y}) rotate(${rot})`}
                style={{ pointerEvents: "none" }}
              >
                <g transform={`translate(${anchors.out.x} ${anchors.out.y}) rotate(${-rot})`}>
                  <rect
                    x={-labelW / 2}
                    y={-labelH / 2}
                    width={labelW}
                    height={labelH}
                    rx={labelRx}
                    fill="rgba(15,23,42,0.92)"
                  />
                  <text
                    textAnchor="middle"
                    y={labelFont * 0.35}
                    fill="#fbbf24"
                    fontSize={labelFont}
                    fontWeight="700"
                    fontFamily="ui-monospace,monospace"
                  >
                    {formatPinSlotValue(row.startValue)}
                  </text>
                </g>
                <g transform={`translate(${anchors.inn.x} ${anchors.inn.y}) rotate(${-rot})`}>
                  <rect
                    x={-labelW / 2}
                    y={-labelH / 2}
                    width={labelW}
                    height={labelH}
                    rx={labelRx}
                    fill="rgba(15,23,42,0.92)"
                  />
                  <text
                    textAnchor="middle"
                    y={labelFont * 0.35}
                    fill="#93c5fd"
                    fontSize={labelFont}
                    fontWeight="700"
                    fontFamily="ui-monospace,monospace"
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

/**
 * Right-side panel: pin map + draggable direction arrows (saved to dim_loc.payload).
 */
export function BtFlowGridMapModal({
  open,
  onClose,
  title,
  pinCode,
  pinLat = null,
  pinLng = null,
  pinId = null,
  neighborPins = [],
  file = null,
  fromMin = null,
  toMin = null,
  savedArrows = null,
  savedHeadingOffset = 0,
  onArrowsChange,
  onHeadingOffsetChange,
  toolsApiRef = null,
  selectedIds: selectedIdsProp = null,
  onSelectedIdsChange = null,
  bounceId: bounceIdProp = null,
  onBounceIdChange = null,
  theme,
  d,
}) {
  const [selectedIdsInner, setSelectedIdsInner] = useState(() => new Set());
  const [bounceIdInner, setBounceIdInner] = useState(null);
  const selectedIds = onSelectedIdsChange && selectedIdsProp instanceof Set
    ? selectedIdsProp
    : selectedIdsInner;
  const bounceId = onBounceIdChange ? bounceIdProp : bounceIdInner;
  const setSelectedIds = useCallback((updater) => {
    const prev = onSelectedIdsChange && selectedIdsProp instanceof Set
      ? selectedIdsProp
      : selectedIdsInner;
    const next = typeof updater === "function" ? updater(prev) : updater;
    if (next === prev) return;
    if (onSelectedIdsChange) onSelectedIdsChange(next);
    else setSelectedIdsInner(next);
  }, [onSelectedIdsChange, selectedIdsProp, selectedIdsInner]);
  const setBounceId = useCallback((id) => {
    if (onBounceIdChange) onBounceIdChange(id);
    else setBounceIdInner(id);
  }, [onBounceIdChange]);
  const [pinMap, setPinMap] = useState(null);
  const [headingOffset, setHeadingOffset] = useState(0);
  const [layoutsById, setLayoutsById] = useState({});
  const listItemRefs = useRef({});
  const seededForPinRef = useRef(null);
  const publishLayoutsRef = useRef(null);
  const layoutsByIdRef = useRef(layoutsById);
  layoutsByIdRef.current = layoutsById;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  useEffect(() => {
    ensureGridBounceStyles();
  }, []);

  useEffect(() => {
    if (!open) {
      setPinMap(null);
      setLayoutsById({});
      seededForPinRef.current = null;
      return;
    }
    // Always open north-up (same orientation as the main map).
    setHeadingOffset(0);
    onHeadingOffsetChange?.(0);
    // Intentionally omit onHeadingOffsetChange from deps (inline parent callback).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pinId]);

  const autoApproaches = useMemo(() => {
    if (!Number.isFinite(Number(pinLat)) || !Number.isFinite(Number(pinLng))) {
      return ["north", "south", "east", "west"];
    }
    return estimateIntersectionApproaches(
      { id: pinId, lat: Number(pinLat), lng: Number(pinLng) },
      neighborPins,
    );
  }, [pinId, pinLat, pinLng, neighborPins]);

  const csvRows = useMemo(
    () => buildGridMapArrowRows(file, fromMin, toMin, {
      templates: AUTO_PLOT_ARROW_TEMPLATES,
      approaches: autoApproaches,
    }),
    [file, fromMin, toMin, autoApproaches],
  );

  // Seed layouts once per open/pin (saved wins; else CSV auto-plot).
  useEffect(() => {
    if (!open || !pinId) return;
    if (seededForPinRef.current === pinId) return;
    seededForPinRef.current = pinId;

    const savedList = Array.isArray(savedArrows) ? savedArrows : null;
    if (savedList && savedList.length) {
      const next = {};
      for (const s of savedList) {
        if (!s?.id || !Number.isFinite(s.x) || !Number.isFinite(s.y)) continue;
        const template = ARROW_TEMPLATES.includes(s.template) ? s.template : "through";
        const approach = ARROW_APPROACHES.includes(s.approach) ? s.approach : "north";
        const row = buildGridMapArrowRow(template, approach, file, fromMin, toMin, s.id);
        const def = defaultGridArrowLayout(row);
        next[s.id] = {
          ...def,
          x: s.x,
          y: s.y,
          rotation: Number.isFinite(s.rotation) ? s.rotation : def.rotation,
        };
      }
      setLayoutsById(next);
      return;
    }
    if (savedList && savedList.length === 0) {
      setLayoutsById({});
      return;
    }
    const next = {};
    for (const row of csvRows) {
      next[row.id] = defaultGridArrowLayout(row);
    }
    setLayoutsById(next);
    // Publish the auto-plot so the same arrows show on the main map right away.
    publishLayoutsRef.current?.(next);
  }, [open, pinId, savedArrows, csvRows, file, fromMin, toMin]);

  const rows = useMemo(() => {
    const list = [];
    for (const layout of Object.values(layoutsById)) {
      if (!layout?.id) continue;
      const template = ARROW_TEMPLATES.includes(layout.template) ? layout.template : "through";
      const approach = ARROW_APPROACHES.includes(layout.approach) ? layout.approach : "north";
      list.push(buildGridMapArrowRow(template, approach, file, fromMin, toMin, layout.id));
    }
    list.sort((a, b) => String(a.code).localeCompare(String(b.code)));
    return list;
  }, [layoutsById, file, fromMin, toMin]);

  useEffect(() => {
    if (!bounceId) return undefined;
    const t = window.setTimeout(() => setBounceId(null), 1500);
    return () => window.clearTimeout(t);
  }, [bounceId]);

  useEffect(() => {
    if (!selectedIds.size) return;
    const firstId = [...selectedIds][0];
    const el = listItemRefs.current[firstId];
    el?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [selectedIds]);

  // Drop selection for arrows that no longer exist.
  useEffect(() => {
    const live = new Set(rows.map((r) => r.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set();
      for (const id of prev) {
        if (live.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [rows]);

  const center = useMemo(() => {
    const lat = Number(pinLat);
    const lng = Number(pinLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  }, [pinLat, pinLng]);

  const corridorHeading = useMemo(() => {
    if (!center) return 0;
    return estimateCorridorHeadingDeg(
      { id: pinId, lat: center.lat, lng: center.lng },
      neighborPins,
    );
  }, [center, pinId, neighborPins]);

  // Default = north-up (same orientation as the main map). Manual buttons only.
  const headingDeg = ((headingOffset % 360) + 360) % 360;

  useEffect(() => {
    if (!pinMap || !center) return;
    pinMap.setCenter(center);
    pinMap.setZoom(PIN_MAP_ZOOM);
    if (window.google?.maps?.event) {
      window.google.maps.event.trigger(pinMap, "resize");
    }
  }, [pinMap, center, headingDeg]);

  const onPinMapLoad = useCallback((map) => {
    setPinMap(map);
  }, []);

  const publishLayouts = useCallback((byId) => {
    if (!onArrowsChange) return;
    const list = Object.values(byId).map((a) => ({
      id: a.id,
      code: a.code,
      approach: a.approach,
      template: a.template,
      x: a.x,
      y: a.y,
      rotation: a.rotation,
    }));
    onArrowsChange(list);
  }, [onArrowsChange]);
  publishLayoutsRef.current = publishLayouts;

  const onLayoutChange = useCallback((id, pos, commit) => {
    setLayoutsById((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      const next = {
        ...prev,
        [id]: { ...cur, x: pos.x, y: pos.y },
      };
      if (commit) publishLayouts(next);
      return next;
    });
  }, [publishLayouts]);

  const onPickRow = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setBounceId(id);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setBounceId(null);
  }, []);

  const allSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.id));

  const toggleSelectAll = useCallback(() => {
    if (!rows.length) return;
    if (rows.every((r) => selectedIdsRef.current.has(r.id))) {
      setSelectedIds(new Set());
      setBounceId(null);
      return;
    }
    const next = new Set(rows.map((r) => r.id));
    setSelectedIds(next);
    setBounceId(rows[0]?.id || null);
  }, [rows]);

  const placeTemplate = useCallback((template) => {
    const kind = ARROW_TEMPLATES.includes(template) ? template : "through";
    const byId = layoutsByIdRef.current;
    let approach = ARROW_APPROACHES.find((a) => !byId[`${a}-${kind}`]) || null;
    let id;
    if (approach) {
      id = `${approach}-${kind}`;
    } else {
      approach = "north";
      id = `manual-${kind}-${Date.now()}`;
    }
    const row = buildGridMapArrowRow(kind, approach, file, fromMin, toMin, id);
    const layout = defaultGridArrowLayout(row);
    // Nudge duplicates so stacked manuals are visible.
    if (String(id).startsWith("manual-")) {
      const n = Object.keys(byId).filter((k) => k.includes(kind)).length;
      layout.x += (n % 4) * 10;
      layout.y += Math.floor(n / 4) * 10;
    }
    setLayoutsById((prev) => {
      const next = { ...prev, [id]: layout };
      publishLayouts(next);
      return next;
    });
    setSelectedIds(new Set([id]));
    setBounceId(id);
    return id;
  }, [file, fromMin, toMin, publishLayouts]);

  const rotateSelected = useCallback((action, opts = {}) => {
    const ids = [...selectedIdsRef.current];
    if (!ids.length) return false;
    const commit = opts.commit !== false;
    // Fine nudge for left/right; flip stays 180°.
    const delta = action === "left" ? -5 : action === "right" ? 5 : action === "flip" ? 180 : 0;
    if (!delta) return false;
    setLayoutsById((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of ids) {
        const cur = next[id];
        if (!cur) continue;
        const rotation = (((Number(cur.rotation) || 0) + delta) % 360 + 360) % 360;
        next[id] = { ...cur, rotation };
        changed = true;
      }
      if (!changed) return prev;
      layoutsByIdRef.current = next;
      if (commit) publishLayouts(next);
      return next;
    });
    if (opts.bounce !== false) setBounceId(ids[ids.length - 1]);
    return true;
  }, [publishLayouts]);

  const commitLayouts = useCallback(() => {
    publishLayouts(layoutsByIdRef.current);
  }, [publishLayouts]);

  const deleteSelected = useCallback(() => {
    const ids = [...selectedIdsRef.current];
    if (!ids.length) return false;
    setLayoutsById((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const id of ids) {
        if (!next[id]) continue;
        delete next[id];
        changed = true;
      }
      if (!changed) return prev;
      publishLayouts(next);
      return next;
    });
    setSelectedIds(new Set());
    setBounceId(null);
    return true;
  }, [publishLayouts]);

  // Expose tools to the header toolbar while this panel is open.
  useEffect(() => {
    if (!toolsApiRef) return undefined;
    if (!open) {
      toolsApiRef.current = null;
      return undefined;
    }
    toolsApiRef.current = {
      placeTemplate,
      rotateSelected,
      commitLayouts,
      deleteSelected,
      hasSelection: () => selectedIdsRef.current.size > 0,
    };
    return () => {
      toolsApiRef.current = null;
    };
  }, [open, toolsApiRef, placeTemplate, rotateSelected, commitLayouts, deleteSelected]);

  // Escape unselects; Delete / Backspace removes highlighted arrow(s).
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      const tag = String(e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;

      if (e.key === "Escape") {
        if (!selectedIdsRef.current.size) return;
        e.preventDefault();
        clearSelection();
        return;
      }

      if (e.key !== "Delete" && e.key !== "Backspace") return;
      if (!selectedIdsRef.current.size) return;
      e.preventDefault();
      deleteSelected();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, deleteSelected, clearSelection]);

  const nudgeHeading = (delta) => {
    setHeadingOffset((prev) => {
      const next = prev + delta;
      onHeadingOffsetChange?.(next);
      return next;
    });
  };

  const resetHeading = () => {
    setHeadingOffset(0);
    onHeadingOffsetChange?.(0);
  };

  const alignToRoad = () => {
    setHeadingOffset(corridorHeading);
    onHeadingOffsetChange?.(corridorHeading);
  };

  if (!open) return null;

  const locLabel = String(pinCode || "").trim() || "—";
  const heading = String(title || locLabel || "Location").trim();

  return (
    <aside
      className={`pointer-events-auto absolute inset-y-2 right-2 z-40 flex w-[min(100%-1rem,22rem)] flex-col overflow-hidden rounded-2xl border shadow-2xl ${theme.card}`}
      role="complementary"
      aria-labelledby="bt-flow-grid-map-title"
    >
      <div
        className={`flex shrink-0 items-start justify-between gap-3 border-b px-3 py-2.5 ${
          d ? "border-[#1e3052]" : "border-slate-200"
        }`}
      >
        <div className="min-w-0">
          <h2
            id="bt-flow-grid-map-title"
            className={`truncate text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}
          >
            {heading}
          </h2>
          <p className={`mt-0.5 text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
            Loc {locLabel} · traffic flow
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={`shrink-0 rounded-lg px-2 py-1 text-sm font-semibold ${
            d ? "text-slate-300 hover:bg-[#122447]" : "text-slate-600 hover:bg-slate-100"
          }`}
          aria-label="Close"
        >
          ✕
        </button>
      </div>

      <div className={`shrink-0 border-b px-3 py-2 ${d ? "border-[#1e3052] bg-amber-500/10" : "border-slate-200 bg-amber-50"}`}>
        <p className={`text-[11px] leading-snug ${d ? "text-amber-100/90" : "text-amber-950"}`}>
          Use header Arrows to plot (U-turn is manual) · Rotate for highlighted · Delete removes.
          First open auto-plots Through / Left / Right on approaches guessed from nearby pins.
        </p>
      </div>

      <div className={`shrink-0 border-b px-3 py-2.5 ${d ? "border-[#1e3052] bg-[#07111f]" : "border-slate-200 bg-slate-100"}`}>
        <div
          className={`relative mx-auto aspect-square w-full overflow-hidden rounded-xl border shadow-inner ${
            d ? "border-[#1e3052]" : "border-slate-300"
          }`}
        >
          {center ? (
            <div className="absolute inset-0 overflow-hidden" style={{ background: d ? "#0b1730" : "#e2e8f0" }}>
              <div
                style={{
                  position: "absolute",
                  left: "50%",
                  top: "50%",
                  width: headingDeg === 0 ? "100%" : `${MAP_ROTATE_FILL * 100}%`,
                  height: headingDeg === 0 ? "100%" : `${MAP_ROTATE_FILL * 100}%`,
                  transform: `translate(-50%, -50%) rotate(${-headingDeg}deg)`,
                }}
              >
                <GoogleMap
                  mapContainerStyle={{ width: "100%", height: "100%", position: "absolute", inset: 0 }}
                  center={center}
                  zoom={PIN_MAP_ZOOM}
                  options={PIN_MAP_OPTIONS}
                  onLoad={onPinMapLoad}
                />
                <div className="pointer-events-none absolute inset-0">
                  <GridArrowsSvg
                    rows={rows}
                    layoutsById={layoutsById}
                    selectedIds={selectedIds}
                    bounceId={bounceId}
                    onPickRow={onPickRow}
                    onLayoutChange={onLayoutChange}
                    showValues
                    layerScale={headingDeg === 0 ? 1 : MAP_ROTATE_FILL}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className={`absolute inset-0 flex items-center justify-center text-xs ${d ? "bg-[#0b1730] text-slate-500" : "bg-slate-200 text-slate-500"}`}>
              No pin coordinates
            </div>
          )}

          <div className="pointer-events-none absolute right-2 top-2 z-[1]">
            <div
              className="flex h-14 w-14 flex-col items-center justify-center rounded-full border border-slate-300/80 shadow-md"
              style={{ background: "rgba(248,250,252,0.94)" }}
              title="True geographic north"
            >
              <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden>
                <circle cx="24" cy="24" r="22" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.25" />
                <circle cx="24" cy="24" r="15" fill="#eef2f7" stroke="#cbd5e1" strokeWidth="0.75" />
                <g transform={`rotate(${-headingDeg} 24 24)`}>
                  <polygon points="24,11 20.8,24 27.2,24" fill="#dc2626" />
                  <polygon points="24,37 20.8,24 27.2,24" fill="#64748b" />
                  <circle cx="24" cy="24" r="2" fill="#0f172a" />
                  <text x="24" y="9" textAnchor="middle" fill="#b91c1c" fontSize="7.5" fontWeight="800" fontFamily="system-ui,sans-serif">N</text>
                  <text x="39.5" y="26.5" textAnchor="middle" fill="#334155" fontSize="7" fontWeight="700" fontFamily="system-ui,sans-serif">E</text>
                  <text x="24" y="43" textAnchor="middle" fill="#334155" fontSize="7" fontWeight="700" fontFamily="system-ui,sans-serif">S</text>
                  <text x="8.5" y="26.5" textAnchor="middle" fill="#334155" fontSize="7" fontWeight="700" fontFamily="system-ui,sans-serif">W</text>
                </g>
              </svg>
            </div>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <label
            className={`inline-flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-[11px] font-semibold select-none ${
              d
                ? "border-[#1e3052] bg-[#0b1730] text-slate-200 hover:bg-[#122447]"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            } ${!rows.length ? "opacity-50 pointer-events-none" : ""}`}
            title={allSelected ? "Unselect all arrows" : "Select all arrows in the list"}
          >
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-blue-600"
              checked={allSelected}
              onChange={toggleSelectAll}
              disabled={!rows.length}
            />
            All
          </label>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => nudgeHeading(-5)}
              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                d ? "border-[#1e3052] text-slate-200 hover:bg-[#122447]" : "border-slate-300 text-slate-700 hover:bg-white"
              }`}
              title="Rotate map −5°"
            >
              ↶
            </button>
            <button
              type="button"
              onClick={resetHeading}
              className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                d ? "border-[#1e3052] text-slate-300 hover:bg-[#122447]" : "border-slate-300 text-slate-600 hover:bg-white"
              }`}
              title="North-up — same orientation as the main map"
            >
              N-up
            </button>
            <button
              type="button"
              onClick={alignToRoad}
              className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                d ? "border-[#1e3052] text-slate-300 hover:bg-[#122447]" : "border-slate-300 text-slate-600 hover:bg-white"
              }`}
              title="Rotate map so nearby-pin corridor is vertical"
            >
              Road
            </button>
            <button
              type="button"
              onClick={() => nudgeHeading(5)}
              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                d ? "border-[#1e3052] text-slate-200 hover:bg-[#122447]" : "border-slate-300 text-slate-700 hover:bg-white"
              }`}
              title="Rotate map +5°"
            >
              ↷
            </button>
            <button
              type="button"
              onClick={() => nudgeHeading(90)}
              className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                d ? "border-[#1e3052] text-slate-300 hover:bg-[#122447]" : "border-slate-300 text-slate-600 hover:bg-white"
              }`}
              title="Rotate 90°"
            >
              90°
            </button>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
        {rows.length ? (
          <ul className="space-y-1">
            {rows.map((row) => {
              const active = selectedIds.has(row.id);
              const label = formatGridMapArrowRowLabel(row);
              const paren = label.indexOf(" (");
              const codeText = paren >= 0 ? label.slice(0, paren) : row.code;
              const rest = paren >= 0 ? label.slice(paren) : "";
              const valueColor = active
                ? (d ? "text-amber-200" : "text-amber-700")
                : (d ? "text-amber-300" : "text-amber-600");
              return (
                <li key={row.id} ref={(el) => { listItemRefs.current[row.id] = el; }}>
                  <button
                    type="button"
                    onClick={() => onPickRow(row.id)}
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-left font-mono text-[11px] leading-snug tabular-nums transition-colors ${
                      active
                        ? d
                          ? "border-amber-500/60 bg-amber-500/15 text-amber-100"
                          : "border-amber-400 bg-amber-50 text-amber-950"
                        : d
                          ? "border-[#1e3052] bg-[#0d1a2e]/40 text-slate-200 hover:border-blue-500/40 hover:bg-[#122447]"
                          : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50"
                    }`}
                  >
                    <span className="font-semibold">{codeText}</span>
                    {rest ? highlightGridListNumbers(rest, valueColor) : null}
                    <span className={`mt-0.5 block text-[10px] font-sans normal-case ${d ? "text-slate-500" : "text-slate-400"}`}>
                      {row.templateLabel}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
            No arrows yet — pick Through / Left / Right / U-Turn from the Arrows tool to plot.
          </p>
        )}
      </div>
    </aside>
  );
}

export default BtFlowGridMapModal;
