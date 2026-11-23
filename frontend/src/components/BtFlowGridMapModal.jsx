import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GoogleMap } from "@react-google-maps/api";
import {
  ARROW_APPROACHES,
  ARROW_TEMPLATES,
  FACE_ROTATION_DEG,
  approachFromArrowId,
  syncLayoutDirection,
} from "../lib/flowArrowDraw.js";
import {
  atrPhysicalSides,
  atrThroughAxisFromFile,
  estimateCorridorHeadingDeg,
  estimateIntersectionApproaches,
  isAtrLocIndex,
  startSlotValues,
  throughAxisFromHeadingDeg,
} from "../lib/flowCompareCore.js";
import {
  APPROACH_OPPOSITE,
  AUTO_PLOT_ARROW_TEMPLATES,
  BOUND_REVEAL_ARROW_TEMPLATES,
  boundRevealShowsApproach,
  figureRevealApproaches,
  isEphemeralBoundRevealLayout,
  nextFigureBoundApproach,
  activeExtraLegs,
  approachesForPin,
  arrowIdsForApproach,
  buildGridMapArrowRow,
  buildGridMapArrowRows,
  cardinalDeviationDeg,
  normalizeHeadingDeg,
  locationTravelApproaches,
  physicalSidesFromTravel,
  physicalSidesFromSlotValues,
} from "../lib/pinDirectionList.js";
import { IntersectionSchematic } from "./IntersectionSchematic.jsx";
import {
  FlowArrowsCanvas,
  PIN_MAP_ZOOM,
  GRID_ARROW_SIZE,
  SVG_SIZE,
  GRID_MAP_VIEW_PX,
  defaultGridArrowLayout,
  orientedBoundArrowLayout,
  resolveGridArrowLayout,
} from "./FlowArrowsCanvas.jsx";
import { ApproachSummaryTable } from "./ApproachSummaryTable.jsx";
import { PinComparePercentages } from "./PinComparePercentages.jsx";

// Re-export for BtFlowCompareMap / PinFlowArrows consumers.
export { PIN_MAP_ZOOM, GRID_ARROW_SIZE, SVG_SIZE, GRID_MAP_VIEW_PX, defaultGridArrowLayout };

const MAP_ROTATE_FILL = Math.SQRT2;
/** Extra SVG units around the 400 schematic so the N/E/S/W plus is not clipped. */
const TRAFFIC_FLOW_VIEW_PAD = 52;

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

/**
 * Right-side panel.
 * - panelMode "trafficFlow": legged schematic + arrows (from main map).
 * - panelMode "exactMap": Google Map only, no arrows (from legs "view exact map").
 *   Bound clicks in Data Summary animate arrows on the close-view schematic.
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
  /** All-vehicle file used for leg geometry (falls back to `file`). */
  geometryFile = null,
  fromMin = null,
  toMin = null,
  savedArrows = null,
  savedHeadingOffset = null,
  confirmedSides = [],
  onToggleSide = null,
  onArrowsChange,
  onHeadingOffsetChange,
  toolsApiRef = null,
  onSlotEdit = null,
  onSelectedIdsChange = null,
  onBounceIdChange = null,
  /** When false, no drag / place / delete — selection + rotate only. */
  arrowsEditable = true,
  /** "trafficFlow" = legs + arrows; "exactMap" = Google Map, no arrows. */
  panelMode = "trafficFlow",
  /** When set, select that approach's arrows after layouts seed (NB → north). */
  selectApproach = null,
  /** Fired when a Data Summary bound is picked (exact map uses this to pulse the schematic). */
  onFigureBoundSelect = null,
  northApproach = null,
  onSetNorthApproach = null,
  comparisonGroups = [],
  theme,
  d,
}) {
  const exactMap = panelMode === "exactMap";
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bounceId, setBounceId] = useState(null);
  const [boundAnimateIds, setBoundAnimateIds] = useState(() => new Set());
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

  // Mirror selection out so the same arrows highlight on the main map.
  const onSelectedIdsChangeRef = useRef(onSelectedIdsChange);
  onSelectedIdsChangeRef.current = onSelectedIdsChange;
  const onBounceIdChangeRef = useRef(onBounceIdChange);
  onBounceIdChangeRef.current = onBounceIdChange;

  useEffect(() => {
    onSelectedIdsChangeRef.current?.(selectedIds);
  }, [selectedIds]);

  useEffect(() => {
    onBounceIdChangeRef.current?.(bounceId);
  }, [bounceId]);

  useEffect(() => {
    if (!open) {
      setSelectedIds(new Set());
      setBounceId(null);
      setBoundAnimateIds(new Set());
      setPinMap(null);
      setLayoutsById({});
      seededForPinRef.current = null;
      return;
    }
    if (exactMap) {
      setSelectedIds(new Set());
      setBounceId(null);
      setBoundAnimateIds(new Set());
    }
  }, [open, pinId, exactMap]);

  /**
   * Keep this panel's tilt in lockstep with Grid View: stored override when
   * present, otherwise the auto corridor lean. CSS rotate uses the same sign
   * as IntersectionSchematic (positive = clockwise).
   */
  useEffect(() => {
    if (!open) return;
    if (savedHeadingOffset != null && Number.isFinite(Number(savedHeadingOffset))) {
      setHeadingOffset(Number(savedHeadingOffset));
      return;
    }
    let next = 0;
    // An ATR draws its own N/S or E/W arms, so it never leans toward a neighbor.
    if (!isAtrLocIndex(pinCode) && Number.isFinite(Number(pinLat)) && Number.isFinite(Number(pinLng))) {
      next = cardinalDeviationDeg(
        estimateCorridorHeadingDeg(
          { id: pinId, lat: Number(pinLat), lng: Number(pinLng) },
          neighborPins,
        ),
      );
    }
    setHeadingOffset(next);
    if (!exactMap) onHeadingOffsetChange?.(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pinId, exactMap, savedHeadingOffset, pinLat, pinLng, neighborPins]);

  /** Legs the user confirmed despite zero volume, as travel directions. */
  const confirmedKey = useMemo(
    () => [...(confirmedSides || [])].sort().join(","),
    [confirmedSides],
  );

  const autoApproaches = useMemo(() => {
    const confirmed = (confirmedKey ? confirmedKey.split(",") : [])
      .map((side) => APPROACH_OPPOSITE[side] || side);
    const base = Number.isFinite(Number(pinLat)) && Number.isFinite(Number(pinLng))
      ? approachesForPin(
        file,
        { id: pinId, lat: Number(pinLat), lng: Number(pinLng) },
        neighborPins,
        estimateIntersectionApproaches,
        fromMin,
        toMin,
      )
      : approachesForPin(file, null, [], estimateIntersectionApproaches, fromMin, toMin);
    return [...new Set([...base, ...confirmed])];
  }, [file, pinId, pinLat, pinLng, neighborPins, fromMin, toMin, confirmedKey]);

  /** Legs geometry from every Flow Type at this loc (volume only, no column fallback). */
  const geometryApproaches = useMemo(
    () => locationTravelApproaches(geometryFile || file),
    [geometryFile, file],
  );

  const csvRows = useMemo(
    () => buildGridMapArrowRows(file, fromMin, toMin, {
      templates: AUTO_PLOT_ARROW_TEMPLATES,
      approaches: autoApproaches,
      geometryApproaches: [
        ...geometryApproaches,
        ...((confirmedKey ? confirmedKey.split(",") : []).map(
          (side) => APPROACH_OPPOSITE[side] || side,
        )),
      ],
      slotValues: file && fromMin != null && toMin != null
        ? startSlotValues(file, fromMin, toMin)
        : null,
    }),
    [file, fromMin, toMin, autoApproaches, geometryApproaches, confirmedKey],
  );

  // Re-seed when pin / flow-type file / period changes so arrows follow Filters.
  // Exact map never plots arrows — bare Google Map only.
  useEffect(() => {
    if (!open || !pinId) return;
    if (exactMap) {
      setLayoutsById({});
      seededForPinRef.current = `${pinId}|exact`;
      return;
    }
    const seedKey = `${pinId}|${file?.file_name || ""}|${fromMin}|${toMin}`;
    if (seededForPinRef.current === seedKey) return;
    seededForPinRef.current = seedKey;

    const savedById = {};
    if (Array.isArray(savedArrows)) {
      for (const s of savedArrows) {
        if (s?.id) savedById[s.id] = s;
      }
    }

    const next = {};
    for (const row of csvRows) {
      next[row.id] = syncLayoutDirection(
        resolveGridArrowLayout(row, savedById[row.id]),
        "position",
      );
    }
    setLayoutsById(next);
    publishLayoutsRef.current?.(next);
  }, [open, pinId, savedArrows, csvRows, file, fromMin, toMin, exactMap]);

  const [activeBoundApproach, setActiveBoundApproach] = useState(null);

  useEffect(() => {
    if (!open) {
      setActiveBoundApproach(null);
      return;
    }
    if (selectApproach) setActiveBoundApproach(selectApproach);
  }, [open, selectApproach]);

  // Exact map list: CSV movements (view-only). Editable: from arrow layouts.
  const rows = useMemo(() => {
    const reveal = String(activeBoundApproach || "").toLowerCase();
    const pushFromLayout = (list, layout) => {
      if (!layout?.id) return;
      const template = ARROW_TEMPLATES.includes(layout.template) ? layout.template : "through";
      const fromLayout = ARROW_APPROACHES.includes(layout.approach) ? layout.approach : "north";
      const approach = approachFromArrowId(layout.id, fromLayout) || fromLayout;
      // Default: through only. Bound select: also L/R/U for that approach.
      // Toolbar/manual placements always stay visible.
      if (template !== "through") {
        const isManual = String(layout.id).startsWith("manual-");
        if (!isManual && !boundRevealShowsApproach(reveal, approach)) return;
      }
      list.push(buildGridMapArrowRow(template, approach, file, fromMin, toMin, layout.id));
    };
    if (!arrowsEditable) {
      // Prefer plotted layouts (shared with legs); fall back to CSV catalog.
      const fromLayouts = [];
      for (const layout of Object.values(layoutsById)) {
        pushFromLayout(fromLayouts, layout);
      }
      if (fromLayouts.length) {
        fromLayouts.sort((a, b) => String(a.code).localeCompare(String(b.code)));
        return fromLayouts;
      }
      const revealApproaches = figureRevealApproaches(reveal);
      return buildGridMapArrowRows(file, fromMin, toMin, {
        templates: revealApproaches.length ? BOUND_REVEAL_ARROW_TEMPLATES : AUTO_PLOT_ARROW_TEMPLATES,
        approaches: revealApproaches.length ? revealApproaches : autoApproaches,
        geometryApproaches,
      });
    }
    const list = [];
    for (const layout of Object.values(layoutsById)) {
      pushFromLayout(list, layout);
    }
    list.sort((a, b) => String(a.code).localeCompare(String(b.code)));
    return list;
  }, [arrowsEditable, layoutsById, file, fromMin, toMin, autoApproaches, geometryApproaches, activeBoundApproach]);

  useEffect(() => {
    if (!open || !activeBoundApproach) return;
    const approaches = figureRevealApproaches(activeBoundApproach);
    if (!approaches.length) return;
    if (!file || fromMin == null || toMin == null) return;
    setLayoutsById((prev) => {
      const made = buildGridMapArrowRows(file, fromMin, toMin, {
        templates: BOUND_REVEAL_ARROW_TEMPLATES,
        approaches,
        geometryApproaches: [...geometryApproaches, ...approaches],
        requireVolume: false,
      });
      let changed = false;
      const next = { ...prev };
      for (const row of made) {
        const placed = orientedBoundArrowLayout(row, northApproach, { decorativeThrough: false });
        const cur = next[row.id];
        if (
          !cur
          || cur.x !== placed.x
          || cur.y !== placed.y
          || cur.rotation !== placed.rotation
          || cur.approach !== placed.approach
          || cur.template !== placed.template
        ) {
          next[row.id] = placed;
          changed = true;
        }
      }
      if (!changed) return prev;
      publishLayoutsRef.current?.(next);
      return next;
    });
  }, [open, exactMap, activeBoundApproach, file, fromMin, toMin, geometryApproaches, northApproach]);

  useEffect(() => {
    if (!open || exactMap) return;
    if (!activeBoundApproach) {
      setBoundAnimateIds(new Set());
      setLayoutsById((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [id, layout] of Object.entries(prev)) {
          if (!isEphemeralBoundRevealLayout(layout)) continue;
          delete next[id];
          changed = true;
        }
        if (!changed) return prev;
        publishLayoutsRef.current?.(next);
        return next;
      });
      return;
    }
    const ids = arrowIdsForApproach(layoutsById, activeBoundApproach);
    const fromRows = arrowIdsForApproach(rows, activeBoundApproach);
    const next = ids.length ? ids : fromRows;
    for (const a of figureRevealApproaches(activeBoundApproach)) {
      for (const t of BOUND_REVEAL_ARROW_TEMPLATES) {
        const id = `${a}-${t}`;
        if (!next.includes(id)) next.push(id);
      }
    }
    setBoundAnimateIds(new Set(next));
    setSelectedIds(new Set());
    setBounceId(null);
  }, [open, exactMap, activeBoundApproach, layoutsById, rows]);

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

  /** All Flow In/Out slot totals (same as Excel AM) for leg-end chips + leg lighting. */
  const slotValues = useMemo(
    () => (file && fromMin != null && toMin != null ? startSlotValues(file, fromMin, toMin) : null),
    [file, fromMin, toMin],
  );

  const throughAxis = useMemo(() => {
    if (!isAtrLocIndex(pinCode)) return null;
    const fromFile = atrThroughAxisFromFile(geometryFile || file);
    if (fromFile) return fromFile;
    const lat = Number(pinLat);
    const lng = Number(pinLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "ns";
    return throughAxisFromHeadingDeg(
      estimateCorridorHeadingDeg({ id: pinId, lat, lng }, neighborPins),
    ) || "ns";
  }, [pinCode, pinId, pinLat, pinLng, neighborPins, geometryFile, file]);

  const legSides = useMemo(() => {
    if (throughAxis) return atrPhysicalSides(throughAxis);
    const fromTravel = new Set(
      physicalSidesFromTravel(locationTravelApproaches(geometryFile || file)),
    );
    const fromSlots = new Set(physicalSidesFromSlotValues(slotValues));
    return ["north", "south", "east", "west"].filter(
      (s) => fromTravel.has(s) || fromSlots.has(s),
    );
  }, [throughAxis, geometryFile, file, slotValues]);

  const extraLegs = useMemo(
    () => (throughAxis ? [] : activeExtraLegs(geometryFile || file, null, null)),
    [throughAxis, geometryFile, file],
  );

  const corridorHeading = useMemo(() => {
    if (!center) return 0;
    return estimateCorridorHeadingDeg(
      { id: pinId, lat: center.lat, lng: center.lng },
      neighborPins,
    );
  }, [center, pinId, neighborPins]);

  const headingDeg = ((headingOffset % 360) + 360) % 360;

  useEffect(() => {
    if (!exactMap || !pinMap || !center) return;
    pinMap.setCenter(center);
    pinMap.setZoom(PIN_MAP_ZOOM);
    if (window.google?.maps?.event) {
      window.google.maps.event.trigger(pinMap, "resize");
    }
  }, [exactMap, pinMap, center, headingDeg]);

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
      flipX: Boolean(a.flipX ?? a.flipped),
      flipY: Boolean(a.flipY),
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
        [id]: syncLayoutDirection({ ...cur, x: pos.x, y: pos.y }, "position"),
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

  const placeTemplate = useCallback((template) => {
    const kind = ARROW_TEMPLATES.includes(template) ? template : "through";
    const byId = layoutsByIdRef.current;
    const approach = ARROW_APPROACHES.find((a) => !byId[`${a}-${kind}`]) || "north";
    const id = `manual-${kind}-${Date.now()}`;
    const row = buildGridMapArrowRow(kind, approach, file, fromMin, toMin, id);
    const layout = defaultGridArrowLayout(row);
    const n = Object.keys(byId).filter((k) => String(k).includes(kind)).length;
    layout.x += (n % 4) * 10;
    layout.y += Math.floor(n / 4) * 10;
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
    const faceRot = FACE_ROTATION_DEG[action];
    const delta = action === "left" ? -5 : action === "right" ? 5 : 0;
    if (faceRot == null && !delta) return false;
    setLayoutsById((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of ids) {
        const cur = next[id];
        if (!cur) continue;
        const rotation = faceRot != null
          ? faceRot
          : (((Number(cur.rotation) || 0) + delta) % 360 + 360) % 360;
        next[id] = syncLayoutDirection({ ...cur, rotation }, "rotation");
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

  // Expose tools to the header toolbar while this panel is open (editable mode only).
  useEffect(() => {
    if (!toolsApiRef) return undefined;
    if (!open || !arrowsEditable) {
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
  }, [open, arrowsEditable, toolsApiRef, placeTemplate, rotateSelected, commitLayouts, deleteSelected]);

  // Escape unselects; Delete / Backspace removes highlighted arrow(s) when editable.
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

      if (!arrowsEditable) return;
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      if (!selectedIdsRef.current.size) return;
      e.preventDefault();
      deleteSelected();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, arrowsEditable, deleteSelected, clearSelection]);

  const nudgeHeading = (delta) => {
    setHeadingOffset((prev) => {
      const next = normalizeHeadingDeg(prev + delta);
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
      className={`pointer-events-auto absolute inset-y-2 right-2 z-[1200] flex w-[min(100%-1rem,30rem)] flex-col overflow-hidden rounded-2xl border shadow-2xl ${theme.card}`}
      style={{ isolation: "isolate" }}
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
            Loc {locLabel} · {exactMap ? "exact map" : "traffic flow"}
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

      {arrowsEditable ? (
        <div className={`shrink-0 border-b px-3 py-2 ${d ? "border-[#1e3052] bg-amber-500/10" : "border-slate-200 bg-amber-50"}`}>
          <p className={`text-[11px] leading-snug ${d ? "text-amber-100/90" : "text-amber-950"}`}>
            Use header Arrows to plot · Rotate for highlighted · Delete removes. First open auto-plots Through / Left / Right / U-turn when the CSV has volume.
          </p>
        </div>
      ) : null}

      <div className={`shrink-0 border-b px-3 py-2.5 ${d ? "border-[#1e3052] bg-[#07111f]" : "border-slate-200 bg-slate-100"}`}>
        <div
          data-testid="traffic-flow-schematic"
          className={`relative mx-auto aspect-square w-full overflow-hidden rounded-xl border shadow-inner ${
            d ? "border-[#1e3052]" : "border-slate-300"
          }`}
          style={{ clipPath: "inset(0)", isolation: "isolate" }}
        >
          {exactMap ? (
            center ? (
              <div className="absolute inset-0 overflow-hidden" style={{ background: d ? "#0b1730" : "#e2e8f0" }}>
                <div
                  style={{
                    position: "absolute",
                    left: "50%",
                    top: "50%",
                    width: headingDeg === 0 ? "100%" : `${MAP_ROTATE_FILL * 100}%`,
                    height: headingDeg === 0 ? "100%" : `${MAP_ROTATE_FILL * 100}%`,
                    transform: `translate(-50%, -50%) rotate(${headingDeg}deg)`,
                  }}
                >
                  <GoogleMap
                    mapContainerStyle={{ width: "100%", height: "100%", position: "absolute", inset: 0 }}
                    center={center}
                    zoom={PIN_MAP_ZOOM}
                    options={PIN_MAP_OPTIONS}
                    onLoad={onPinMapLoad}
                  />
                </div>
              </div>
            ) : (
              <div className={`absolute inset-0 flex items-center justify-center text-xs ${d ? "bg-[#0b1730] text-slate-500" : "bg-slate-200 text-slate-500"}`}>
                No pin coordinates
              </div>
            )
          ) : (
            <div className="absolute inset-0 overflow-hidden bg-slate-100">
              {/*
                Expanded viewBox (not an inward picker) so rotated legs, In/Out
                chips, and the N/E/S/W plus stay inside the clipped square.
              */}
              <div className="absolute inset-0">
              <div
                className="pointer-events-none absolute inset-0 opacity-50"
                style={{
                  backgroundImage:
                    "linear-gradient(#cbd5e1 1px, transparent 1px), linear-gradient(90deg, #cbd5e1 1px, transparent 1px)",
                  backgroundSize: "24px 24px",
                }}
                aria-hidden
              />
              <svg
                className="pointer-events-none absolute inset-0 h-full w-full"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden
              >
                <line x1="50" y1="0" x2="50" y2="100" stroke="#f87171" strokeWidth="0.35" opacity="0.55" />
                <line x1="0" y1="50" x2="100" y2="50" stroke="#f87171" strokeWidth="0.35" opacity="0.55" />
              </svg>
              <IntersectionSchematic
                locCode={locLabel}
                sides={legSides}
                extraLegs={extraLegs}
                angleDeg={normalizeHeadingDeg(headingOffset)}
                confirmedSides={confirmedSides}
                onToggleSide={throughAxis ? null : onToggleSide}
                northApproach={northApproach}
                onSetNorthApproach={onSetNorthApproach}
                viewPad={TRAFFIC_FLOW_VIEW_PAD}
                layer="roads"
                throughAxis={throughAxis}
                d={false}
              />
              {Object.keys(layoutsById).length ? (
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{
                    transform: `rotate(${normalizeHeadingDeg(headingOffset)}deg)`,
                    transformOrigin: "center center",
                  }}
                >
                  <FlowArrowsCanvas
                    rows={rows}
                    layoutsById={layoutsById}
                    selectedIds={selectedIds}
                    bounceId={bounceId}
                    animateIds={boundAnimateIds}
                    onPickRow={onPickRow}
                    showValues={Boolean(activeBoundApproach)}
                    valueApproach={activeBoundApproach}
                    alwaysAnimate={false}
                    editable={false}
                    northApproach={northApproach}
                    viewPad={TRAFFIC_FLOW_VIEW_PAD}
                  />
                </div>
              ) : null}
              <IntersectionSchematic
                locCode={locLabel}
                sides={legSides}
                extraLegs={extraLegs}
                angleDeg={normalizeHeadingDeg(headingOffset)}
                layer="slots"
                slotValues={slotValues}
                onSlotCommit={onSlotEdit && pinId
                  ? (slotKey, raw) => onSlotEdit({ pinId, slotKey, raw, fromMin, toMin, file })
                  : null}
                northApproach={northApproach}
                viewPad={TRAFFIC_FLOW_VIEW_PAD}
                throughAxis={throughAxis}
                d={false}
              />
              </div>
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
                <g transform={`rotate(${exactMap ? headingDeg : 0} 24 24)`}>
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

        <div className="mt-2 flex items-center justify-end gap-2">
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => nudgeHeading(-5)}
              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                d ? "border-[#1e3052] text-slate-200 hover:bg-[#122447]" : "border-slate-300 text-slate-700 hover:bg-white"
              }`}
              title="Rotate counter-clockwise (same as Grid View)"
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
              title="Rotate clockwise (same as Grid View)"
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

      <div
        data-testid="traffic-flow-summary"
        className={`themed-scroll relative z-10 min-h-0 flex-1 overflow-y-auto px-3 py-2.5 ${
          d ? "themed-scroll--dark bg-[#0e1829]" : "themed-scroll--light bg-[#f4f7fb]"
        }`}
      >
        {file && fromMin != null && toMin != null ? (
          <div>
            <p className={`mb-2 text-[10px] font-bold uppercase tracking-wide ${d ? "text-slate-400" : "text-slate-500"}`}>
              Data summary
            </p>
            <ApproachSummaryTable
              file={file}
              fromMin={fromMin}
              toMin={toMin}
              d={d}
              compact={false}
              showFigureLegend
              northApproach={northApproach}
              onBoundSelect={(approach) => {
                const next = nextFigureBoundApproach(activeBoundApproach, approach);
                setActiveBoundApproach(next);
                onFigureBoundSelect?.(next);
              }}
            />
            {!exactMap ? (
              <PinComparePercentages
                pinId={pinId}
                pinLabel={locLabel}
                comparisonGroups={comparisonGroups}
                northApproach={northApproach}
                d={d}
              />
            ) : null}
          </div>
        ) : (
          <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
            No movement totals for this period.
          </p>
        )}

        {arrowsEditable && rows.length ? (
          <div className="mt-3 space-y-1 border-t pt-3 border-[#1e3052]/60">
            <p className={`mb-1 text-[10px] font-bold uppercase tracking-wide ${d ? "text-slate-400" : "text-slate-500"}`}>
              Plotted arrows
            </p>
            <ul className="space-y-1">
              {rows.map((row) => {
                const active = selectedIds.has(row.id);
                const rowCls = `w-full rounded-lg border px-2.5 py-1.5 text-left font-mono text-[11px] leading-snug ${
                  active
                    ? d
                      ? "border-amber-500/60 bg-amber-500/15 text-amber-100"
                      : "border-amber-400 bg-amber-50 text-amber-950"
                    : d
                      ? "border-[#1e3052] bg-[#0d1a2e]/40 text-slate-200"
                      : "border-slate-200 bg-white text-slate-700"
                }`;
                return (
                  <li key={row.id} ref={(el) => { listItemRefs.current[row.id] = el; }}>
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onPickRow(row.id);
                      }}
                      className={`${rowCls} transition-colors ${
                        d
                          ? "hover:border-blue-500/40 hover:bg-[#122447]"
                          : "hover:border-blue-300 hover:bg-blue-50"
                      }`}
                    >
                      <span className="font-semibold">{row.code}</span>
                      <span className={`mt-0.5 block text-[10px] font-sans normal-case ${d ? "text-slate-500" : "text-slate-400"}`}>
                        {row.templateLabel}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </aside>
  );
}

export default BtFlowGridMapModal;
