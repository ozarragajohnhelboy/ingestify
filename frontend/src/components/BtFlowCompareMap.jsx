import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  GoogleMap,
  Marker,
  useJsApiLoader,
} from "@react-google-maps/api";
import { MapLatLngOverlay } from "./MapLatLngOverlay.jsx";
import { InlineEditableCount } from "./InlineEditableCount.jsx";
import { BT_FLOW_GRID_VIEW_ENABLED, BT_FLOW_STATUS_COLUMN_ENABLED } from "../lib/featureFlags.js";
import {
  comparisonBadgeBoundLabel,
  sortComparisonBadgesByBound,
  comparisonBadgeTooltip,
  comparisonToneClass,
  computeMapComparisonBadges,
  groupPinComparisonsByPartner,
  buildLocationStreetLookup,
  buildGeocodeQuery,
  DEFAULT_MAP_CENTER,
  intervalMinutes,
  locationRowKey,
  mergeProjectLocations,
  minutesToHHMM,
  flowCompare,
  geocodeStreetFitsApproach,
  lookupLocationRow,
  streetNameForPinApproach,
  normalizeLocIndex,
  resolvePinLocDisplay,
  isAutoFlowPinLabel,
  OUT_OF_SCOPE_PIN_MESSAGE,
  hasAtrPinCoords,
  hasKmzPinCoords,
  hasTmcPinCoords,
  atrThroughAxisFromFile,
  isAtrLocIndex,
  tmcPinsFromKmzLocations,
  kmzStudyPinIds,
  legFlowTotals,
  pinIsAtrStation,
} from "../lib/flowCompareCore.js";
import {
  GLOBAL_VIEW_GOOD,
  globalViewStatusChipClass,
  globalViewStatusForCmp,
  globalViewStatusRowClass,
  globalViewStatusText,
} from "../lib/globalView.js";
import { iterateDisplayedDif } from "../lib/iterateDirectionCompare.js";
import { fetchProjectLocationsCached } from "../api/ops.js";
import {
  atrPinsFromPlacemarks,
  mergeKmzOverridesIntoCoords,
  parseKmzOrKmlFile,
  tmcPinsFromPlacemarks,
} from "../lib/kmzPinCoords.js";
import {
  ATR_PIN_FILL,
  TMC_PIN_FILL,
  atrProjectIdFromKmzName,
  atrViewToggleLabel,
  atrViewToggleTitle,
  atrViewSideLabelClass,
  atrViewToggleTrackClass,
  mapPinFillColor,
  pinsForStreetView,
  streetPreviewFollowMapPosition,
  streetPreviewLocatorPins,
} from "../lib/atrView.js";
import {
  kmzToolbarStatusClass,
  kmzToolbarUploadLocked,
  overlayKmzConfirmCopy,
  skipAtrStudyKmzGate,
  pickAtrKmz,
  uploadAndPlotAtrKmz,
  uploadAndPlotKmz,
  validateKmzPick,
} from "../lib/btFlowCompareLaunch.js";
import {
  legStreetSamplePoint,
  notifyGoogleGeocoderReady,
  reverseGeocodeStreetBatch,
} from "../lib/reverseGeocodeStreet.js";
import {
  mapBoundsForGridView,
  normalizeLatLngBounds,
  resolveCorridorPairSides,
  resolveSchematicHeadings,
} from "../lib/flowViewSync.js";
import { refreshGoogleMapOverlays } from "../lib/mapOverlayRefresh.js";
import {
  centerMatches,
  coordFocusPlan,
  fittedZoom,
  frameLocationsZoom,
  mapFramesLocations,
  mapViewportCanFrame,
} from "../lib/mapCameraFit.js";
import {
  effectiveCorridorNeighborPairs,
  occupiedSidesByLocCode,
} from "../lib/corridorOverrides.js";
import { roadNetworkCacheKey } from "../lib/roadNetwork.js";
import {
  clearGoogleDirectionsCache,
  corridorsFromGoogleRoutes,
  loadGoogleRoadCorridors,
  pairsFromFacingStreets,
} from "../lib/googleRoadCorridors.js";
import {
  BtFlowGridMapModal,
  GRID_ARROW_SIZE,
  GRID_MAP_VIEW_PX,
  PIN_MAP_ZOOM,
  SVG_SIZE as GRID_SVG_SIZE,
} from "./BtFlowGridMapModal.jsx";
import { BtFlowGlobalViewModal } from "./BtFlowGlobalViewModal.jsx";
import { AtrKmzGateModal } from "./AtrKmzGateModal.jsx";
import { BtFlowLegsView } from "./BtFlowLegsView.jsx";
import { OpenInNewTabButton } from "./OpenInNewTabButton.jsx";
import { ConnectionLocationsPanel } from "./ConnectionLocationsPanel.jsx";
import { ApproachSummaryTable } from "./ApproachSummaryTable.jsx";
import { remapBoundLabel } from "../lib/locationOrientation.js";
import {
  ARROW_TEMPLATE_META,
  arrowFlowChevronsMarkup,
  arrowTemplateSvgMarkup,
  isDecorativeThroughArrow,
  nearestArrowLayoutId,
  syncLayoutDirection,
} from "../lib/flowArrowDraw.js";
import {
  formatPinDirectionRowLabel,
  pinDirectionRowsForSlots,
  volumeSchematicSides,
} from "../lib/pinDirectionList.js";
import {
  FLOW_INFO_BOX_SIDE_OFFSET_PX,
  FLOW_PIN_H,
  FLOW_POPUP_W,
  openPinIdsWithoutOverlap,
  overlappingPinIds,
} from "../lib/btFlowCompareInfoBox.js";
import { readViewportScale, useViewportScale } from "../lib/visualViewportBox.js";
import { EMPTY_TRAFFIC_FLOW_OPEN, nextTrafficFlowOpen } from "../lib/mapPinTrafficFlow.js";
import { mapIterateStatusLines } from "../lib/mapIterateHint.js";

/** Stable empty list for pins with no user-confirmed zero-volume legs. */
const EMPTY_CONFIRMED_SIDES = [];

const FLOW_COMPARE_MAP_HELP = [
  "Pan and zoom to navigate the map.",
  "Pins outside the blue data radius have no data.",
  "Set Period and Flow Type in Filters to load traffic.",
  "Left-click two or more pins to iterate. Right-click a pin for traffic flow.",
  ...(BT_FLOW_GRID_VIEW_ENABLED ? ["Switch to Grid view for legged schematics."] : []),
];

const FLOW_COMPARE_GLOBAL_HELP = [
  "Drag the canvas to pan; scroll to zoom. Edit mode moves a location or connects vacant sides.",
  "Time Period and Flow Type on the left apply to this view, Map View, and Grid view.",
  "Switch to Map View to iterate pins, or Grid view for legged schematics.",
];

const FLOW_COMPARE_GRID_HELP = [
  "Drag to pan; use scroll or +/− to zoom.",
  "Hover a pin for close view, exact map, and data summary.",
  "Left-click two or more pins on Map View to iterate.",
  "Shaded legs have zero volume — check them if the leg is real.",
  "Use Arrows / Rotate on the active pin to edit movements.",
  "Close view focuses one pin; press Esc to exit.",
];

export function FlowCompareHelp({ theme, d, viewMode = "global", className = "" }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const wrapRef = useRef(null);
  const panelRef = useRef(null);
  const closeTimerRef = useRef(null);
  const lines = viewMode === "global"
    ? FLOW_COMPARE_GLOBAL_HELP
    : viewMode === "map"
      ? FLOW_COMPARE_MAP_HELP
      : FLOW_COMPARE_GRID_HELP;
  const title = viewMode === "global"
    ? "How to use — Global View"
    : viewMode === "map"
      ? "How to use — Map"
      : "How to use — Grid view";

  const cancelClose = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => setOpen(false), 160);
  };

  const updatePos = () => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      top: Math.round(r.bottom + 6),
      right: Math.round(window.innerWidth - r.right),
    });
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    updatePos();
    const onWin = () => updatePos();
    window.addEventListener("resize", onWin);
    window.addEventListener("scroll", onWin, true);
    return () => {
      window.removeEventListener("resize", onWin);
      window.removeEventListener("scroll", onWin, true);
    };
  }, [open, viewMode]);

  useEffect(() => () => cancelClose(), []);

  const panel = open && typeof document !== "undefined"
    ? createPortal(
        <div
          ref={panelRef}
          className={`fixed z-[300] w-72 rounded-xl border p-3 text-left shadow-2xl ${
            d ? "border-[#1e3052] bg-[#0a1525] text-slate-200" : "border-slate-200 bg-white text-slate-700"
          }`}
          style={{ top: pos.top, right: pos.right }}
          onMouseEnter={() => {
            cancelClose();
            setOpen(true);
          }}
          onMouseLeave={scheduleClose}
        >
          <p className={`mb-2 text-xs font-bold ${theme.text}`}>{title}</p>
          <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-snug">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </div>,
        document.body,
      )
    : null;

  return (
    <div
      ref={wrapRef}
      className={`relative z-30 inline-flex ${className}`}
      onMouseEnter={() => {
        cancelClose();
        updatePos();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-all hover:shadow ${
          d
            ? "border-slate-500 text-slate-300 hover:border-slate-400 hover:bg-[#1e3052]"
            : "border-slate-400 text-slate-600 hover:border-slate-500 hover:bg-slate-100"
        }`}
        aria-label={title}
        aria-expanded={open}
        onClick={() => {
          cancelClose();
          updatePos();
          setOpen((prev) => !prev);
        }}
      >
        <span
          className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
            d ? "bg-blue-500/20 text-blue-300" : "bg-blue-100 text-blue-700"
          }`}
          aria-hidden
        >
          ?
        </span>
        How to use
      </button>
      {panel}
    </div>
  );
}

const MAP_MIN_HEIGHT_PX = 520;

const MAP_OPTIONS = {
  disableDefaultUI: false,
  zoomControl: true,
  // Pegman / Street View — same Maps JS API; pin clicks stay on the normal map only.
  streetViewControl: true,
  mapTypeControl: true,
  fullscreenControl: false,
  clickableIcons: false,
  gestureHandling: "greedy",
};

const PIN_W = 40;
const PIN_H = FLOW_PIN_H;
const PIN_HIT_PAD = 16;
const PIN_HOST_W = PIN_W + PIN_HIT_PAD * 2;
const POPUP_W = FLOW_POPUP_W;
/**
 * Loc chip under the pin — keep it narrower than the overlay so a long name
 * does not steal clicks / hover from a neighboring marker.
 */
const PIN_LABEL_MAX_W = PIN_HOST_W;
/**
 * Info box sits to the upper-right of the pin (not centered on it) so the pin
 * stays visible and the caret on the box’s bottom-left still points at it.
 */
const INFO_BOX_SIDE_OFFSET_PX = FLOW_INFO_BOX_SIDE_OFFSET_PX;
const INFO_BOX_CARET_LEFT_PX = 12;

/** Yellow-highlight only numeric tokens (not direction words). */
function highlightNumericValues(text, valueClassName) {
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

/** Compact NB/SB/EB/WB movement table for the pin info box (no scroll list). */
function PinDirectionValueList({
  file,
  fromMin,
  toMin,
  values,
  visibleSlots,
  d,
  northApproach = null,
}) {
  if (file && fromMin != null && toMin != null) {
    return (
      <ApproachSummaryTable
        file={file}
        fromMin={fromMin}
        toMin={toMin}
        d={d}
        compact
        northApproach={northApproach}
      />
    );
  }

  // Fallback when no file window: keep a tiny through-slot preview.
  const rows = pinDirectionRowsForSlots(visibleSlots).map((row) => ({
    key: row.code,
    code: row.code,
    label: formatPinDirectionRowLabel(row, values),
  }));
  if (!rows.length) return null;

  const text = d ? "text-slate-200" : "text-slate-700";
  const code = d ? "text-slate-100" : "text-slate-900";
  const valueColor = d ? "text-amber-300" : "text-amber-600";

  return (
    <ul className={`space-y-1 font-mono text-[11px] leading-relaxed tabular-nums ${text}`}>
      {rows.map((row) => {
        const paren = row.label.indexOf(" (");
        const codeText = paren >= 0 ? row.label.slice(0, paren) : row.code;
        const rest = paren >= 0 ? row.label.slice(paren) : "";
        return (
          <li key={row.key} className="whitespace-nowrap">
            <span className={`font-semibold ${code}`}>{codeText}</span>
            {rest ? highlightNumericValues(rest, valueColor) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Alternate bounce duration for overlapping pins (matches CSS keyframes). */
const PIN_STACK_BOUNCE_MS = 750;
const PIN_BOUNCE_STYLE_ID = "bt-flow-pin-bounce-style";

function ensurePinBounceStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById(PIN_BOUNCE_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = PIN_BOUNCE_STYLE_ID;
  style.textContent = `
@keyframes bt-flow-pin-bounce {
  0%, 100% { transform: translateX(-50%) translateY(0); }
  40% { transform: translateX(-50%) translateY(-10px); }
  60% { transform: translateX(-50%) translateY(-6px); }
}
`;
  document.head.appendChild(style);
}

// Offset: pin-sized host, centered; pin tip (bottom of SVG) at lat/lng
function getPinOffset() {
  return { x: -(PIN_HOST_W / 2), y: -(PIN_HIT_PAD + PIN_H) };
}


// SVG teardrop pin — tip at the bottom-center
function PinSVG({ fillColor, highlighted = false, ...svgProps }) {
  return (
    <svg
      width={PIN_W}
      height={PIN_H}
      viewBox="0 0 28 36"
      {...svgProps}
      style={{
        display: "block",
        pointerEvents: "all",
        cursor: "pointer",
        outline: "none",
        transform: highlighted ? "scale(1.12)" : "scale(1)",
        transformOrigin: "bottom center",
        transition: "transform 120ms ease-out, filter 120ms ease-out",
        filter: highlighted
          ? "drop-shadow(0 4px 10px rgba(0,0,0,0.55)) drop-shadow(0 0 6px rgba(59,130,246,0.85))"
          : "drop-shadow(0 2px 4px rgba(0,0,0,0.45))",
        ...(svgProps.style || {}),
      }}
    >
      <rect width="28" height="36" fill="transparent" pointerEvents="all" />
      <path
        d="M14 34 C11 28 3 22 3 13 A11 11 0 0 1 25 13 C25 22 17 28 14 34 Z"
        fill={fillColor}
        stroke={highlighted ? "#ffffff" : "none"}
        strokeWidth={highlighted ? 1.6 : 0}
      />
      <circle cx="14" cy="13" r="5.5" fill="white" opacity={highlighted ? 0.35 : 0.22} />
    </svg>
  );
}

/** Below this zoom the pin arrows would be unreadable specks, so they hide. */
const PIN_ARROWS_MIN_ZOOM = 16;

function clientToLocalSvg(svgEl, clientX, clientY) {
  const pt = svgEl.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = svgEl.getScreenCTM();
  if (!ctm) return null;
  const local = pt.matrixTransform(ctm.inverse());
  return {
    x: Math.min(GRID_SVG_SIZE - 8, Math.max(8, local.x)),
    y: Math.min(GRID_SVG_SIZE - 8, Math.max(8, local.y)),
  };
}

/**
 * Arrows arranged in View Traffic Flow, redrawn on the main map at their pin.
 * One SVG unit is a fixed ground distance (GRID_MAP_VIEW_PX at PIN_MAP_ZOOM),
 * so the layer grows and shrinks with the map zoom instead of staying a
 * constant pixel size. Arrows can be dragged here; sizing stays in the panel.
 */
function PinFlowArrows({
  map,
  pin,
  arrows,
  zoom,
  selectedIds,
  bounceId,
  onPickRow,
  onArrowsChange,
  onInteractionStart,
  onInteractionEnd,
  interactive = true,
}) {
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const [draft, setDraft] = useState(null);
  const [hoveredId, setHoveredId] = useState(null);
  const selectedSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);

  const list = useMemo(
    () => (arrows || []).filter((a) => a && a.id && Number.isFinite(a.x) && Number.isFinite(a.y)),
    [arrows],
  );

  const boxPx = GRID_MAP_VIEW_PX * (2 ** (zoom - PIN_MAP_ZOOM));
  const getOffset = useCallback(() => ({ x: -boxPx / 2, y: -boxPx / 2 }), [boxPx]);
  const hitR = 22;

  if (!list.length || zoom < PIN_ARROWS_MIN_ZOOM) return null;

  const stopMapClick = (e) => {
    e.stopPropagation();
    if (typeof e.nativeEvent?.stopImmediatePropagation === "function") {
      e.nativeEvent.stopImmediatePropagation();
    }
  };

  const pickNearest = (clientX, clientY) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const pt = clientToLocalSvg(svg, clientX, clientY);
    if (!pt) return null;
    const layouts = list.map((a) => {
      const live = draft && draft.id === a.id ? draft : a;
      return { id: a.id, x: live.x, y: live.y };
    });
    return nearestArrowLayoutId(pt, layouts, hitR * 1.2);
  };

  const onPointerDown = (e, arrowId) => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault();
    stopMapClick(e);
    const svg = svgRef.current;
    if (!svg) return;
    const id = pickNearest(e.clientX, e.clientY) || arrowId;
    const arrow = list.find((a) => a.id === id);
    if (!arrow) return;
    const pt = clientToLocalSvg(svg, e.clientX, e.clientY);
    if (!pt) return;
    onInteractionStart?.();
    const alreadySelected = selectedSet.has(id);
    dragRef.current = {
      id,
      ox: pt.x - arrow.x,
      oy: pt.y - arrow.y,
      pointerId: e.pointerId,
      startX: arrow.x,
      startY: arrow.y,
      last: { x: arrow.x, y: arrow.y },
      moved: false,
      wasSelected: alreadySelected,
    };
    setHoveredId(id);
    if (!alreadySelected) onPickRow?.(id);
    e.currentTarget.setPointerCapture?.(e.pointerId);

    const onMove = (ev) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== ev.pointerId) return;
      ev.preventDefault();
      ev.stopPropagation();
      const next = clientToLocalSvg(svg, ev.clientX, ev.clientY);
      if (!next) return;
      const pos = { x: next.x - drag.ox, y: next.y - drag.oy };
      if (Math.abs(pos.x - drag.startX) > 2 || Math.abs(pos.y - drag.startY) > 2) {
        drag.moved = true;
      }
      drag.last = pos;
      setDraft({ id: drag.id, ...pos });
    };
    const onUp = (ev) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== ev.pointerId) return;
      ev.preventDefault();
      ev.stopPropagation();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      try {
        e.currentTarget.releasePointerCapture?.(ev.pointerId);
      } catch {
        // ignore
      }
      dragRef.current = null;
      setDraft(null);
      if (drag.moved) {
        onArrowsChange?.(
          pin.id,
          list.map((a) => (
            a.id === drag.id
              ? syncLayoutDirection({ ...a, x: drag.last.x, y: drag.last.y }, "position")
              : a
          )),
        );
      } else if (drag.wasSelected) {
        onPickRow?.(drag.id);
      }
      onInteractionEnd?.();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  return (
    <MapLatLngOverlay
      map={map}
      position={{ lat: pin.lat, lng: pin.lng }}
      zIndex={40}
      getPixelPositionOffset={getOffset}
    >
      <div style={{ width: boxPx, height: boxPx, pointerEvents: "none" }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${GRID_SVG_SIZE} ${GRID_SVG_SIZE}`}
          width={boxPx}
          height={boxPx}
          style={{ overflow: "visible", pointerEvents: "none" }}
          aria-hidden
        >
          {([...list].sort((a, b) => {
            const score = (id) => (id === hoveredId ? 2 : selectedSet.has(id) ? 1 : 0);
            return score(a.id) - score(b.id);
          })).map((a) => {
            const decorativeThrough = isDecorativeThroughArrow(a, null);
            const live = draft && draft.id === a.id ? draft : a;
            const selected = !decorativeThrough && selectedSet.has(a.id);
            const bouncing = !decorativeThrough && bounceId === a.id;
            const hovered = !decorativeThrough && hoveredId === a.id;
            const meta = ARROW_TEMPLATE_META[a.template] || ARROW_TEMPLATE_META.through;
            const color = decorativeThrough
              ? "#ffffff"
              : meta.color;
            const mark = arrowTemplateSvgMarkup(a.template, {
              color,
              size: GRID_ARROW_SIZE,
              decorativeThrough,
            });
            const canInteract = interactive && !decorativeThrough;
            return (
              <g
                key={a.id}
                transform={`translate(${live.x} ${live.y}) rotate(${a.rotation ?? 0})`}
                style={{
                  pointerEvents: canInteract ? "auto" : "none",
                  cursor: canInteract ? "grab" : "default",
                  touchAction: "none",
                }}
                onPointerDown={canInteract ? (e) => onPointerDown(e, a.id) : undefined}
                onPointerMove={
                  canInteract
                    ? (e) => {
                        if (dragRef.current) return;
                        setHoveredId(pickNearest(e.clientX, e.clientY));
                      }
                    : undefined
                }
                onPointerLeave={
                  canInteract
                    ? (e) => {
                        if (dragRef.current) return;
                        setHoveredId(pickNearest(e.clientX, e.clientY));
                      }
                    : undefined
                }
                onMouseDown={canInteract ? stopMapClick : undefined}
                onMouseUp={canInteract ? stopMapClick : undefined}
                onClick={canInteract ? stopMapClick : undefined}
              >
                {canInteract ? <circle r={hitR} fill="transparent" /> : null}
                <g
                  style={{
                    pointerEvents: "none",
                    filter: hovered
                      ? "drop-shadow(0 0 1.5px #fff) drop-shadow(0 0 3.5px #fff)"
                      : undefined,
                  }}
                  dangerouslySetInnerHTML={{ __html: mark.body }} // nosemgrep: typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml -- SVG body is built from local arrow templates, not user HTML.
                />
                {!decorativeThrough && (selected || bouncing) ? (
                  <g
                    style={{ pointerEvents: "none" }}
                    dangerouslySetInnerHTML={{ // nosemgrep: typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml -- chevrons are local SVG markup, not user HTML.
                      __html: arrowFlowChevronsMarkup(a.template, { size: GRID_ARROW_SIZE }),
                    }}
                  />
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
    </MapLatLngOverlay>
  );
}

function PinMarker({
  map,
  pin,
  values,
  visibleSlots,
  file = null,
  fromMin = null,
  toMin = null,
  displayName,
  pinCode,
  inScope = true,
  checked,
  onCheckedChange,
  iterateMode = false,
  isOpen,
  onToggleOpen,
  onEnsureOpen = null,
  onCloseOpen = null,
  onViewGridMap,
  onTrafficFlowSticky = null,
  onInteractionStart,
  onInteractionEnd,
  comparisonGroups = [],
  onStackHoverEnter,
  onStackHoverLeave,
  isInStack = false,
  isStackBounceActive = false,
  showStackHint = false,
  stackCount = 0,
  iterateHovered = false,
  onIterateHoverChange = null,
  trafficCardOpen = false,
  theme,
  d,
  zIndex,
  northApproach = null,
}) {
  const [editName, setEditName] = useState(() => displayName || pinCode || "");
  const [compareOpen, setCompareOpen] = useState(true);
  const hoverLeaveTimerRef = useRef(null);
  const pinHoveringRef = useRef(false);
  const pinHostRef = useRef(null);
  const cardRef = useRef(null);
  const comparePartnerKey = comparisonGroups.map((g) => g.partnerId).join("|");

  useEffect(() => {
    ensurePinBounceStyles();
  }, []);

  useEffect(() => {
    setEditName(displayName || pinCode || "");
  }, [displayName, pinCode, pin.id]);

  const showInfoBox = false;

  // New / changed partners — expand so the updated compare is visible.
  useEffect(() => {
    if (comparePartnerKey) setCompareOpen(true);
  }, [comparePartnerKey]);

  const matched = inScope && visibleSlots.length > 0;
  const atr = pinIsAtrStation(pin, pinCode ? { [pin.id]: pinCode } : {});
  const pinColor = mapPinFillColor({ inScope, checked, matched, atr });
  // Solo pins bounce on local hover; stacks alternate bounce via parent.
  // Iterate Mode keeps bounce even while the hover info box is visible.
  const showHoverFx = Boolean(isStackBounceActive);

  const stopMapClick = (e) => {
    e.stopPropagation();
  };

  const startPinInteraction = (e) => {
    e.stopPropagation();
    onInteractionStart?.();
  };

  const endPinInteraction = (e) => {
    e.stopPropagation();
    onInteractionEnd?.();
  };

  const locLabel = resolvePinLocDisplay(editName || displayName, pinCode);
  const shortLabel = isAutoFlowPinLabel(editName || displayName)
    ? (pinCode || locLabel || "")
    : String(editName || displayName || pinCode || locLabel || "").slice(0, 28);
  const hasComparisons = comparisonGroups.length > 0;
  const compareSummary = hasComparisons
    ? comparisonGroups.length === 1
      ? `Compare with Loc ${comparisonGroups[0].partnerLabel}`
      : `Compare (${comparisonGroups.length} partners)`
    : "";

  const handlePinToggle = (e) => {
    stopMapClick(e);
    onIterateHoverChange?.(pin.id, false);
    if (!inScope) return;
    onCheckedChange?.(!checked);
  };

  const handlePinContextMenu = (e) => {
    e.preventDefault();
    stopMapClick(e);
    onTrafficFlowSticky?.(pin.id);
  };

  const preventPinFocus = (e) => {
    stopMapClick(e);
  };

  const handlePinHoverEnter = () => {
    if (hoverLeaveTimerRef.current) {
      window.clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
    pinHoveringRef.current = true;
    onStackHoverEnter?.(pin);
  };

  const handlePinHoverLeave = () => {
    hoverLeaveTimerRef.current = window.setTimeout(() => {
      hoverLeaveTimerRef.current = null;
      pinHoveringRef.current = false;
      onStackHoverLeave?.(pin);
    }, 80);
  };

  useEffect(() => () => {
    if (hoverLeaveTimerRef.current) {
      window.clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
    pinHoveringRef.current = false;
  }, [pin.id]);

  useEffect(() => {
    if (!iterateMode || !iterateHovered) return undefined;
    const over = (node, x, y) => {
      if (!node?.getBoundingClientRect) return false;
      const r = node.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const onMove = (e) => {
      if (over(pinHostRef.current, e.clientX, e.clientY)) return;
      if (over(cardRef.current, e.clientX, e.clientY)) return;
      if (hoverLeaveTimerRef.current) {
        window.clearTimeout(hoverLeaveTimerRef.current);
        hoverLeaveTimerRef.current = null;
      }
      onIterateHoverChange?.(pin.id, false);
      onStackHoverLeave?.(pin);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [iterateMode, iterateHovered, onIterateHoverChange, onStackHoverLeave, pin]);

  return (
    <MapLatLngOverlay
      map={map}
      position={{ lat: pin.lat, lng: pin.lng }}
      zIndex={
        showInfoBox || showHoverFx
          ? zIndex + (showHoverFx ? 800 : 500)
          : zIndex
      }
      getPixelPositionOffset={getPinOffset}
    >
      <div
        style={{
          position: "relative",
          width: PIN_HOST_W,
          height: PIN_HIT_PAD + PIN_H + 22,
          overflow: "visible",
          pointerEvents: "none",
        }}
      >
        {showInfoBox && (
          <div
            ref={cardRef}
            style={{
              position: "absolute",
              bottom: PIN_H + 2,
              // Pin sits at horizontal center; park the box just to its right.
              left: PIN_HOST_W / 2 + INFO_BOX_SIDE_OFFSET_PX,
              width: POPUP_W,
              zIndex: 20,
              pointerEvents: "auto",
            }}
            className={`overflow-visible rounded-xl border shadow-2xl ring-1 ${
              d ? "border-[#1e3052] bg-[#0a1525] ring-black/20" : "border-slate-200 bg-white ring-black/5"
            }`}
            onMouseDown={startPinInteraction}
            onMouseUp={endPinInteraction}
            onClick={stopMapClick}
            onMouseEnter={handlePinHoverEnter}
            onMouseLeave={handlePinHoverLeave}
          >
            <div className="overflow-hidden rounded-xl">
              <div className="h-[3px] w-full" style={{ background: pinColor }} aria-hidden />
              <div
                className={`flex items-start gap-2 border-b px-3 py-2.5 ${
                  d ? "border-[#1e3052] bg-[#0d1a2e]/50" : "border-slate-100 bg-slate-50/60"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p
                    className={`truncate text-xs font-bold leading-snug ${
                      d ? "text-slate-100" : "text-slate-900"
                    }`}
                    title={editName || displayName || pinCode || ""}
                  >
                    {editName || displayName || pinCode || "—"}
                  </p>
                  {locLabel ? (
                    <p className={`mt-0.5 text-[10px] ${d ? "text-slate-500" : "text-slate-400"}`}>
                      Loc {locLabel}
                    </p>
                  ) : null}
                </div>
                {!iterateMode ? (
                  <button
                    type="button"
                    onMouseDown={stopMapClick}
                    onPointerDown={stopMapClick}
                    onClick={(e) => {
                      stopMapClick(e);
                      onCloseOpen?.();
                    }}
                    title="Close"
                    aria-label="Close pin details"
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-sm font-bold transition-colors ${
                      d
                        ? "text-slate-400 hover:bg-[#122447] hover:text-slate-100"
                        : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    }`}
                  >
                    ×
                  </button>
                ) : null}
              </div>

              {hasComparisons ? (
                <div className={`border-b ${d ? "border-[#1e3052]" : "border-slate-100"}`}>
                  <button
                    type="button"
                    onMouseDown={stopMapClick}
                    onPointerDown={stopMapClick}
                    onClick={(e) => {
                      stopMapClick(e);
                      setCompareOpen((open) => !open);
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] font-semibold transition-colors ${
                      d
                        ? "text-slate-300 hover:bg-[#122447]"
                        : "text-slate-600 hover:bg-slate-50"
                    }`}
                    aria-expanded={compareOpen}
                  >
                    <span className="min-w-0 truncate">{compareSummary}</span>
                    <span className={`shrink-0 text-[10px] ${d ? "text-slate-500" : "text-slate-400"}`} aria-hidden>
                      {compareOpen ? "▾" : "▸"}
                    </span>
                  </button>
                  {compareOpen ? (
                    <div className="space-y-2 px-3 pb-2.5">
                      {comparisonGroups.map((group) => (
                        <div key={group.partnerId} className="space-y-1">
                          {comparisonGroups.length > 1 ? (
                            <p className={`text-[10px] font-semibold ${d ? "text-slate-400" : "text-slate-500"}`}>
                              Loc {group.partnerLabel}
                              <span className="ml-1 font-normal opacity-70">
                                ({group.axisLabel || (group.direction === "v" ? "N↔S" : group.direction === "h" ? "W↔E" : "")})
                              </span>
                            </p>
                          ) : null}
                          <div className="flex flex-col gap-1.5">
                            {sortComparisonBadgesByBound(group.badges.map((badge) => ({
                              ...badge,
                              boundLabel: remapBoundLabel(
                                comparisonBadgeBoundLabel(badge),
                                northApproach,
                              ),
                            }))).map((badge) => {
                              const bound = comparisonBadgeBoundLabel(badge);
                              return (
                              <span
                                key={badge.id}
                                title={comparisonBadgeTooltip(badge, (id) => {
                                  if (id === pin.id) return locLabel || pinCode || id;
                                  return group.partnerLabel;
                                })}
                                className={`inline-flex w-fit items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold leading-tight ${comparisonToneClass(badge.cmp.tone, d)}`}
                              >
                                {bound ? (
                                  <span
                                    className={`shrink-0 rounded px-1 py-px text-[9px] font-bold uppercase tracking-wide ${
                                      d ? "bg-black/25 text-slate-100" : "bg-white/80 text-slate-800"
                                    }`}
                                  >
                                    {bound}
                                  </span>
                                ) : null}
                                <span>{badge.cmp.text}</span>
                              </span>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {!inScope ? (
                <p className={`px-3 py-3 text-xs leading-snug ${d ? "text-slate-400" : "text-slate-500"}`}>
                  {OUT_OF_SCOPE_PIN_MESSAGE}
                </p>
              ) : visibleSlots.length > 0 ? (
                <div className="space-y-2 px-3 py-3">
                  <PinDirectionValueList
                    file={file}
                    fromMin={fromMin}
                    toMin={toMin}
                    values={values}
                    visibleSlots={visibleSlots}
                    d={d}
                    northApproach={northApproach}
                  />
                  <button
                    type="button"
                    onMouseDown={stopMapClick}
                    onPointerDown={stopMapClick}
                    onClick={(e) => {
                      stopMapClick(e);
                      onViewGridMap?.();
                    }}
                    disabled={!inScope}
                    className={`w-full rounded-lg px-3 py-2 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      d
                        ? "bg-blue-600 text-white hover:bg-blue-500"
                        : "bg-blue-600 text-white hover:bg-blue-700"
                    }`}
                  >
                    View Traffic Flow
                  </button>
                </div>
              ) : (
                <div className="space-y-2 px-3 py-3">
                  <p className={`text-xs leading-snug ${d ? "text-slate-500" : "text-slate-400"}`}>
                    {locLabel || pinCode
                      ? `No matching file for "${editName || locLabel || pinCode}"`
                      : "No matching file"}
                  </p>
                  <button
                    type="button"
                    onMouseDown={stopMapClick}
                    onPointerDown={stopMapClick}
                    onClick={(e) => {
                      stopMapClick(e);
                      onViewGridMap?.();
                    }}
                    disabled={!inScope}
                    className={`w-full rounded-lg px-3 py-2 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      d
                        ? "bg-blue-600 text-white hover:bg-blue-500"
                        : "bg-blue-600 text-white hover:bg-blue-700"
                    }`}
                  >
                    View Traffic Flow
                  </button>
                </div>
              )}
            </div>

            {/* Caret on the bottom-left — points back at the pin tip. */}
            <div
              style={{
                position: "absolute",
                bottom: -7,
                left: INFO_BOX_CARET_LEFT_PX,
                width: 0,
                height: 0,
                borderLeft: "7px solid transparent",
                borderRight: "7px solid transparent",
                borderTop: d ? "7px solid #1e3052" : "7px solid #e2e8f0",
              }}
              aria-hidden
            />
          </div>
        )}

        <div
          ref={pinHostRef}
          style={{
            position: "absolute",
            left: "50%",
            top: 0,
            transform: "translateX(-50%)",
            width: PIN_HOST_W,
            height: PIN_H + PIN_HIT_PAD,
            lineHeight: 0,
            pointerEvents: "auto",
            cursor: "pointer",
          }}
          onMouseDown={preventPinFocus}
          onPointerDown={preventPinFocus}
          onClick={handlePinToggle}
          onContextMenu={handlePinContextMenu}
          onMouseEnter={handlePinHoverEnter}
          onMouseLeave={handlePinHoverLeave}
          role="button"
          tabIndex={-1}
          aria-expanded={trafficCardOpen}
          aria-label={
            checked
              ? "Deselect pin for Iterate. Right-click for traffic flow"
              : isInStack
                ? `Select pin for Iterate — ${stackCount} markers overlap. Right-click for traffic flow`
                : "Select pin for Iterate. Right-click for traffic flow"
          }
          title={
            checked
              ? "Deselect for Iterate. Right-click for traffic flow"
              : isInStack
                ? `${stackCount} markers overlap. Right-click for traffic flow`
                : "Select for Iterate. Right-click for traffic flow"
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handlePinToggle(e);
            }
          }}
        >
          <div
            style={{
              position: "absolute",
              left: "50%",
              bottom: 0,
              transform: "translateX(-50%)",
              lineHeight: 0,
              pointerEvents: "none",
              animation: showHoverFx ? "bt-flow-pin-bounce 0.75s ease-in-out infinite" : undefined,
            }}
          >
            <PinSVG fillColor={pinColor} highlighted={showHoverFx} />
          </div>
        </div>

        {showStackHint && !showInfoBox ? (
          <div
            style={{
              position: "absolute",
              left: "50%",
              top: -22,
              transform: "translateX(-50%)",
              pointerEvents: "none",
              whiteSpace: "nowrap",
              zIndex: 30,
            }}
            className={`rounded px-1.5 py-0.5 text-[9px] font-semibold shadow-sm ${
              d
                ? "bg-[#0a1525]/95 text-sky-200 ring-1 ring-sky-500/40"
                : "bg-white/95 text-sky-800 ring-1 ring-sky-300"
            }`}
          >
            {stackCount} markers overlap
          </div>
        ) : null}

        {!showInfoBox && shortLabel && (
          <div
            style={{
              position: "absolute",
              top: PIN_HIT_PAD + PIN_H + 4,
              left: "50%",
              transform: "translateX(-50%)",
              maxWidth: PIN_LABEL_MAX_W,
              pointerEvents: "auto",
              cursor: "pointer",
            }}
            onClick={handlePinToggle}
            onContextMenu={handlePinContextMenu}
            onMouseDown={preventPinFocus}
            onPointerDown={preventPinFocus}
            onMouseEnter={handlePinHoverEnter}
            onMouseLeave={handlePinHoverLeave}
            role="button"
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handlePinToggle(e);
              }
            }}
            className={`truncate rounded px-2 py-0.5 text-[10px] font-bold leading-snug shadow-sm ${
              atr
                ? (d ? "bg-[#0a1525]/95 text-red-300 ring-1 ring-red-600/50" : "bg-red-50/95 text-red-800 ring-1 ring-red-300")
                : (d ? "bg-[#0a1525]/95 text-yellow-200 ring-1 ring-yellow-600/40" : "bg-yellow-50/95 text-yellow-900 ring-1 ring-yellow-300")
            }`}
            title={displayName || pinCode}
          >
            {shortLabel}
          </div>
        )}
      </div>
    </MapLatLngOverlay>
  );
}

const PIN_LEGEND_ITEMS = [
  { color: "#2563eb", label: "Has data" },
  { color: "#eab308", label: "No matching data" },
  { color: ATR_PIN_FILL, label: "ATR station (has data)" },
  { color: "#d97706", label: "Selected (Iterate)" },
  { color: "#9ca3af", label: "Out of data radius" },
];

function MapLegend({ theme, d }) {
  const [open, setOpen] = useState(true);

  const panelBg = d ? "rgba(10, 21, 37, 0.78)" : "rgba(255, 255, 255, 0.82)";
  const shellCls = `overflow-hidden rounded-xl border shadow-2xl ring-1 backdrop-blur-sm ${
    d ? "border-[#1e3052] ring-black/20" : "border-slate-200 ring-black/5"
  }`;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${shellCls} flex items-center gap-1.5 px-3 py-2 text-[11px] font-semibold ${theme.text}`}
        style={{ pointerEvents: "auto", background: panelBg }}
        title="Show legend"
      >
        <span aria-hidden>◔</span>
        Legend
      </button>
    );
  }

  return (
    <div
      className={`${shellCls} w-[10.5rem]`}
      style={{ pointerEvents: "auto", background: panelBg }}
    >
      <div className={`flex items-center justify-between border-b px-3 py-1.5 ${d ? "border-[#1e3052]" : "border-slate-100"}`}>
        <span className={`text-[10px] font-bold uppercase tracking-wider ${theme.textSub}`}>Legend</span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className={`rounded px-1 text-[11px] leading-none transition-colors ${
            d ? "text-slate-400 hover:bg-[#1e3052] hover:text-slate-200" : "text-slate-500 hover:bg-slate-100 hover:text-slate-700"
          }`}
          title="Hide legend"
        >
          ✕
        </button>
      </div>
      <ul className="space-y-1.5 px-3 py-2">
        {PIN_LEGEND_ITEMS.map((item) => (
          <li key={item.label} className={`flex items-center gap-2 text-[11px] leading-tight ${theme.text}`}>
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/20"
              style={{ background: item.color }}
              aria-hidden
            />
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Absolute-north compass for the main map (map stays north-up). */
function MapCompass() {
  return (
    <div
      className="flex h-14 w-14 flex-col items-center justify-center rounded-full border border-slate-300/80 shadow-md"
      style={{ pointerEvents: "none", background: "rgba(248,250,252,0.94)" }}
      title="Absolute north"
      aria-label="Compass — north is up"
    >
      <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden>
        <circle cx="24" cy="24" r="22" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.25" />
        <circle cx="24" cy="24" r="15" fill="#eef2f7" stroke="#cbd5e1" strokeWidth="0.75" />
        <polygon points="24,11 20.8,24 27.2,24" fill="#dc2626" />
        <polygon points="24,37 20.8,24 27.2,24" fill="#64748b" />
        <circle cx="24" cy="24" r="2" fill="#0f172a" />
        <text x="24" y="9" textAnchor="middle" fill="#b91c1c" fontSize="7.5" fontWeight="800" fontFamily="system-ui,sans-serif">N</text>
        <text x="39.5" y="26.5" textAnchor="middle" fill="#334155" fontSize="7" fontWeight="700" fontFamily="system-ui,sans-serif">E</text>
        <text x="24" y="43" textAnchor="middle" fill="#334155" fontSize="7" fontWeight="700" fontFamily="system-ui,sans-serif">S</text>
        <text x="8.5" y="26.5" textAnchor="middle" fill="#334155" fontSize="7" fontWeight="700" fontFamily="system-ui,sans-serif">W</text>
      </svg>
    </div>
  );
}

function iterateRowStatus(row) {
  const list = row?.segments || [];
  if (!list.length || list.some((seg) => seg.status !== GLOBAL_VIEW_GOOD)) return "review";
  return GLOBAL_VIEW_GOOD;
}

function iterateSigned(value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const n = Number(value);
  return n > 0 ? `+${n}` : String(n);
}

function iterateCount(value) {
  if (value == null || value === "") return "—";
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : "—";
}

function resolveIterateSegment(seg, adjRow, boundA, boundB, endA, inSide) {
  const overrideA = adjRow?.a;
  const overrideB = adjRow?.b;
  const numA = overrideA != null && overrideA !== "" ? Number(overrideA) : Number(seg?.valA);
  const numB = overrideB != null && overrideB !== "" ? Number(overrideB) : Number(seg?.valB);
  const valA = Number.isFinite(numA) ? numA : null;
  const valB = Number.isFinite(numB) ? numB : null;
  const cmp = flowCompare(valA, valB);
  return {
    valA,
    valB,
    dif: iterateDisplayedDif(boundA, boundB, valA, valB, endA, inSide),
    status: globalViewStatusForCmp(cmp),
  };
}

function resolveIterateRows(rows, pairKey, sectionKey, iterateAdjByPairKey, segments = []) {
  return (rows || []).map((row) => {
    const minutesKey = String(intervalMinutes(row.label));
    const adjRow = iterateAdjByPairKey?.[pairKey]?.[sectionKey]?.[minutesKey];
    const resolved = (row.segments || []).map((seg, index) => resolveIterateSegment(
      seg,
      adjRow,
      segments[index]?.boundA,
      segments[index]?.boundB,
      segments[index]?.endA,
      segments[index]?.inSide,
    ));
    return { ...row, minutesKey, segments: resolved };
  });
}

function iterateTotals(segments, rows) {
  return segments.map((segment, index) => {
    let sumA = 0;
    let sumB = 0;
    let any = false;
    for (const row of rows) {
      const seg = row.segments?.[index];
      const a = Number(seg?.valA);
      const b = Number(seg?.valB);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      sumA += a;
      sumB += b;
      any = true;
    }
    const cmp = any ? flowCompare(sumA, sumB) : { diff: null, pctA: null, pctB: null };
    return {
      dif: any ? iterateDisplayedDif(segment?.boundA, segment?.boundB, sumA, sumB, segment?.endA, segment?.inSide) : null,
      status: globalViewStatusForCmp(cmp),
    };
  });
}

const MapIterateSectionTable = memo(function MapIterateSectionTable({
  title,
  segments,
  rows,
  pairKey,
  sectionKey,
  iterateAdjByPairKey = {},
  onIterateLocChange = null,
  theme,
  d,
}) {
  if (!rows?.length || !segments?.length) return null;

  const thCls = `border px-[0.65em] py-[0.4em] text-right text-[0.92em] font-semibold uppercase ${
    d ? "border-[#1e3052]/80 bg-[#0d1a2e]/70 text-slate-400" : "border-slate-200/80 bg-slate-50/70 text-slate-500"
  }`;
  const tdCls = `border px-[0.65em] py-[0.28em] text-right font-mono text-[1em] tabular-nums ${
    d ? "border-[#1e3052]/80" : "border-slate-200/80"
  }`;
  const resolvedRows = resolveIterateRows(rows, pairKey, sectionKey, iterateAdjByPairKey, segments);
  const totals = iterateTotals(segments, resolvedRows);

  return (
    <div className="flex shrink-0 flex-col">
      {title ? (
        <p className={`mb-[0.35em] shrink-0 text-[0.85em] font-bold uppercase tracking-wide ${theme.textSub}`}>
          {title}
        </p>
      ) : null}
      <div className="overflow-auto">
        <table className={`w-full border-collapse text-[1em] leading-tight ${d ? "border border-[#1e3052] text-slate-100" : "border border-slate-200 text-black"}`}>
          <thead>
            <tr>
              <th className={`${thCls} text-left`}>Time</th>
              {segments.map((seg, i) => (
                <Fragment key={`h-${i}`}>
                  <th className={thCls}>Dif</th>
                  <th className={`${thCls} truncate`} title={`${seg.headA}${seg.boundA ? ` ${seg.boundA}` : ""}`}>
                    <span className="block">{seg.headA}</span>
                    {seg.boundA ? <span className="block font-bold">{seg.boundA}</span> : null}
                  </th>
                  <th className={`${thCls} truncate`} title={`${seg.headB}${seg.boundB ? ` ${seg.boundB}` : ""}`}>
                    <span className="block">{seg.headB}</span>
                    {seg.boundB ? <span className="block font-bold">{seg.boundB}</span> : null}
                  </th>
                  {BT_FLOW_STATUS_COLUMN_ENABLED ? <th className={thCls}>Status</th> : null}
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {resolvedRows.map((r) => (
              <tr key={r.label} className={BT_FLOW_STATUS_COLUMN_ENABLED ? globalViewStatusRowClass(iterateRowStatus(r), d) : undefined}>
                <td className={`${tdCls} text-left whitespace-nowrap`}>
                  {minutesToHHMM(intervalMinutes(r.label))}
                </td>
                {r.segments.map((seg, i) => (
                  <Fragment key={`c-${i}`}>
                    <td className={`${tdCls} font-bold`}>{iterateSigned(seg.dif)}</td>
                    <td className={tdCls}>
                      <InlineEditableCount
                        text={iterateCount(seg.valA)}
                        editable={Boolean(onIterateLocChange)}
                        onCommit={(raw) => onIterateLocChange?.(
                          pairKey,
                          sectionKey,
                          r.minutesKey,
                          "a",
                          raw,
                          segments[i],
                        )}
                        ariaLabel={`${segments[i]?.headA || "Loc A"} at ${minutesToHHMM(intervalMinutes(r.label))}`}
                      />
                    </td>
                    <td className={tdCls}>
                      <InlineEditableCount
                        text={iterateCount(seg.valB)}
                        editable={Boolean(onIterateLocChange)}
                        onCommit={(raw) => onIterateLocChange?.(
                          pairKey,
                          sectionKey,
                          r.minutesKey,
                          "b",
                          raw,
                          segments[i],
                        )}
                        ariaLabel={`${segments[i]?.headB || "Loc B"} at ${minutesToHHMM(intervalMinutes(r.label))}`}
                      />
                    </td>
                    {BT_FLOW_STATUS_COLUMN_ENABLED ? (
                      <td className={tdCls}>
                        <span className={`inline-block rounded border px-[0.35em] py-[0.1em] text-[0.85em] font-bold ${globalViewStatusChipClass(seg.status, d)}`}>
                          {globalViewStatusText(seg.status)}
                        </span>
                      </td>
                    ) : null}
                  </Fragment>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className={BT_FLOW_STATUS_COLUMN_ENABLED ? globalViewStatusRowClass(iterateRowStatus({ segments: totals }), d) : undefined}>
              <td className={`${tdCls} text-left font-bold`}>Total</td>
              {totals.map((total, i) => (
                <Fragment key={`t-${i}`}>
                  <td className={`${tdCls} font-bold`}>{iterateSigned(total.dif)}</td>
                  <td className={tdCls} />
                  <td className={tdCls} />
                  {BT_FLOW_STATUS_COLUMN_ENABLED ? (
                    <td className={tdCls}>
                      <span className={`inline-block rounded border px-[0.35em] py-[0.1em] text-[0.85em] font-bold ${globalViewStatusChipClass(total.status, d)}`}>
                        {globalViewStatusText(total.status)}
                      </span>
                    </td>
                  ) : null}
                </Fragment>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
});

const ITERATE_PANEL_SESSION_KEY = "bt-flow-iterate-panel";
const ITERATE_PANEL_DEFAULT_W = 560;
const ITERATE_PANEL_DEFAULT_H = 420;
const ITERATE_PANEL_MIN_W = 300;
const ITERATE_PANEL_MIN_H = 180;
const ITERATE_PANEL_MAX_W = 920;
/** Viewport anchor when the panel has not been dragged (matches bottom-3 right-16). */
const ITERATE_PANEL_ANCHOR = { right: 64, bottom: 12 };

function iteratePanelMaxHeight() {
  return Math.max(ITERATE_PANEL_MIN_H, Math.round(window.innerHeight * 0.88));
}

/** Type size follows the panel. Height drives it; width caps it so columns still fit. */
function iteratePanelContentScale(size) {
  const w = size.w / ITERATE_PANEL_DEFAULT_W;
  const h = size.h / ITERATE_PANEL_DEFAULT_H;
  return Math.min(2, Math.max(0.8, Math.min(h, w * 1.35)));
}

function clampIteratePanelSize(w, h) {
  const maxH = iteratePanelMaxHeight();
  return {
    w: Math.min(Math.max(ITERATE_PANEL_MIN_W, Math.round(w)), ITERATE_PANEL_MAX_W),
    h: Math.min(Math.max(ITERATE_PANEL_MIN_H, Math.round(h)), maxH),
  };
}

function readIteratePanelSession() {
  try {
    const raw = sessionStorage.getItem(ITERATE_PANEL_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const size = clampIteratePanelSize(
      Number(parsed.width) || ITERATE_PANEL_DEFAULT_W,
      Number(parsed.height) || ITERATE_PANEL_DEFAULT_H,
    );
    const pos = parsed.pos && typeof parsed.pos === "object"
      ? {
        left: Number.isFinite(parsed.pos.left) ? parsed.pos.left : null,
        top: Number.isFinite(parsed.pos.top) ? parsed.pos.top : null,
      }
      : null;
    return { size, pos };
  } catch {
    return null;
  }
}

function writeIteratePanelSession(size, pos) {
  try {
    sessionStorage.setItem(ITERATE_PANEL_SESSION_KEY, JSON.stringify({
      width: size.w,
      height: size.h,
      pos: pos?.left != null && pos?.top != null ? { left: pos.left, top: pos.top } : null,
    }));
  } catch {
    /* ignore quota / private mode */
  }
}

function MapIteratePanel({
  iteratePairs,
  selectedCount,
  iterateAdjByPairKey = {},
  onIterateLocChange = null,
  onIterateBoundChange = null,
  theme,
  d,
}) {
  const saved = useMemo(() => readIteratePanelSession(), []);
  const [minimized, setMinimized] = useState(false);
  const [fixedPos, setFixedPos] = useState(() => saved?.pos || null);
  const [panelSize, setPanelSize] = useState(() => saved?.size || clampIteratePanelSize(
    ITERATE_PANEL_DEFAULT_W,
    ITERATE_PANEL_DEFAULT_H,
  ));
  const panelRef = useRef(null);
  const dragRef = useRef(null);
  const resizeRef = useRef(null);
  const [resizing, setResizing] = useState(false);
  const contentFontPx = Math.round(10 * iteratePanelContentScale(panelSize) * 10) / 10;

  const panelBg = d ? "rgba(10, 21, 37, 0.75)" : "rgba(255, 255, 255, 0.75)";
  const shellCls = `relative flex flex-col overflow-hidden rounded-xl border shadow-2xl ring-1 backdrop-blur-sm ${
    d ? "border-[#1e3052] ring-black/20" : "border-slate-200 ring-black/5"
  }`;

  const persistSession = useCallback((size, pos) => {
    writeIteratePanelSession(size, pos);
  }, []);

  const clampPanelPosition = useCallback((left, top, size = panelSize) => {
    const margin = 8;
    const header = typeof document !== "undefined"
      ? document.querySelector("[data-bt-flow-header]")
      : null;
    const headerBottom = header?.getBoundingClientRect?.()?.bottom;
    const minTop = (Number.isFinite(headerBottom) ? headerBottom : 0) + margin;
    return {
      left: Math.min(Math.max(margin, left), window.innerWidth - size.w - margin),
      top: Math.min(Math.max(minTop, top), window.innerHeight - size.h - margin),
    };
  }, [panelSize]);

  const panelPositionStyle = useMemo(() => {
    if (minimized) return {};
    if (fixedPos?.left != null && fixedPos?.top != null) {
      return {
        position: "fixed",
        left: fixedPos.left,
        top: fixedPos.top,
        zIndex: 50,
      };
    }
    return {
      position: "fixed",
      right: ITERATE_PANEL_ANCHOR.right,
      bottom: ITERATE_PANEL_ANCHOR.bottom,
      zIndex: 50,
    };
  }, [fixedPos, minimized]);

  const panelDimensionStyle = minimized
    ? {}
    : { width: panelSize.w, height: panelSize.h, maxWidth: "94vw", maxHeight: "88vh" };

  const onHeaderPointerDown = useCallback((e) => {
    if (e.button !== 0) return;
    if (e.target?.closest?.("button, select, label")) return;
    if (resizeRef.current) return;
    const el = panelRef.current;
    if (!el) return;
    e.preventDefault();

    const rect = el.getBoundingClientRect();
    let startLeft = fixedPos?.left ?? rect.left;
    let startTop = fixedPos?.top ?? rect.top;
    const nextPos = clampPanelPosition(startLeft, startTop);
    if (!fixedPos) {
      startLeft = nextPos.left;
      startTop = nextPos.top;
      setFixedPos(nextPos);
    }

    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startLeft,
      startTop,
    };

    const onMove = (ev) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      setFixedPos(clampPanelPosition(
        drag.startLeft + dx,
        drag.startTop + dy,
      ));
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, [clampPanelPosition, fixedPos]);

  const onResizePointerDown = useCallback((e, edges) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = panelRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    let anchorPos = fixedPos;
    if (!anchorPos) {
      anchorPos = clampPanelPosition(rect.left, rect.top);
      setFixedPos(anchorPos);
    }

    resizeRef.current = {
      edges,
      startX: e.clientX,
      startY: e.clientY,
      startW: panelSize.w,
      startH: panelSize.h,
      startLeft: anchorPos.left,
      startTop: anchorPos.top,
      pointerId: e.pointerId,
    };
    setResizing(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, [clampPanelPosition, fixedPos, panelSize]);

  useEffect(() => {
    if (!resizing) return undefined;

    const onMove = (ev) => {
      const r = resizeRef.current;
      if (!r || r.pointerId !== ev.pointerId) return;
      ev.preventDefault();
      const dx = ev.clientX - r.startX;
      const dy = ev.clientY - r.startY;
      let nextW = r.startW;
      let nextH = r.startH;
      let nextLeft = r.startLeft;
      let nextTop = r.startTop;
      if (r.edges.includes("e")) nextW = r.startW + dx;
      if (r.edges.includes("s")) nextH = r.startH + dy;
      if (r.edges.includes("w")) {
        nextW = r.startW - dx;
        nextLeft = r.startLeft + dx;
      }
      if (r.edges.includes("n")) {
        nextH = r.startH - dy;
        nextTop = r.startTop + dy;
      }
      const clamped = clampIteratePanelSize(nextW, nextH);
      if (r.edges.includes("w")) {
        nextLeft = r.startLeft + (r.startW - clamped.w);
      }
      if (r.edges.includes("n")) {
        nextTop = r.startTop + (r.startH - clamped.h);
      }
      setPanelSize(clamped);
      setFixedPos(clampPanelPosition(nextLeft, nextTop, clamped));
    };

    const onUp = (ev) => {
      const r = resizeRef.current;
      if (!r || r.pointerId !== ev.pointerId) return;
      resizeRef.current = null;
      setResizing(false);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [resizing, clampPanelPosition]);

  useEffect(() => {
    if (resizing) return;
    persistSession(panelSize, fixedPos);
  }, [panelSize, fixedPos, resizing, persistSession]);

  useEffect(() => {
    if (!fixedPos || minimized) return undefined;
    const onResize = () => {
      setFixedPos((prev) => (prev ? clampPanelPosition(prev.left, prev.top) : prev));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clampPanelPosition, fixedPos, minimized]);

  const minimizePanel = useCallback(() => {
    setMinimized(true);
  }, []);

  const panelShellProps = {
    style: {
      pointerEvents: "auto",
      background: panelBg,
      ...panelPositionStyle,
      ...panelDimensionStyle,
    },
  };

  const headerDragProps = {
    onPointerDown: onHeaderPointerDown,
    className: `flex shrink-0 cursor-grab items-start justify-between gap-2 border-b px-3 py-2 active:cursor-grabbing ${
      d ? "border-[#1e3052] bg-[#0d1a2e]/50" : "border-slate-100 bg-slate-50/60"
    }`,
    title: "Drag to move · drag edges or corners to resize",
  };

  const resizeHandleCls = (cursor) => `absolute z-10 touch-none ${cursor} ${
    d ? "hover:bg-sky-500/35" : "hover:bg-sky-400/45"
  } ${resizing ? (d ? "bg-sky-500/45" : "bg-sky-400/55") : "bg-transparent"}`;

  const cornerResizeHandle = (edges, positionCls, cursor, roundedCls) => (
    <div
      key={edges}
      role="separator"
      aria-label="Resize iterate panel"
      title="Drag to resize"
      onPointerDown={(e) => onResizePointerDown(e, edges)}
      className={`${resizeHandleCls(cursor)} z-20 h-4 w-4 ${positionCls} ${roundedCls}`}
    />
  );

  const resizeHandles = minimized ? null : (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize iterate panel width"
        title="Drag to resize width"
        onPointerDown={(e) => onResizePointerDown(e, "w")}
        className={`${resizeHandleCls("cursor-ew-resize")} bottom-3 left-0 top-3 w-1.5`}
      />
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize iterate panel width"
        title="Drag to resize width"
        onPointerDown={(e) => onResizePointerDown(e, "e")}
        className={`${resizeHandleCls("cursor-ew-resize")} bottom-3 right-0 top-3 w-1.5`}
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize iterate panel height"
        title="Drag to resize height"
        onPointerDown={(e) => onResizePointerDown(e, "n")}
        className={`${resizeHandleCls("cursor-ns-resize")} left-3 right-3 top-0 h-1.5`}
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize iterate panel height"
        title="Drag to resize height"
        onPointerDown={(e) => onResizePointerDown(e, "s")}
        className={`${resizeHandleCls("cursor-ns-resize")} bottom-0 left-3 right-3 h-1.5`}
      />
      {cornerResizeHandle("nw", "left-0 top-0", "cursor-nwse-resize", "rounded-tl-xl")}
      {cornerResizeHandle("ne", "right-0 top-0", "cursor-nesw-resize", "rounded-tr-xl")}
      {cornerResizeHandle("sw", "left-0 bottom-0", "cursor-nesw-resize", "rounded-bl-xl")}
      {cornerResizeHandle("se", "right-0 bottom-0", "cursor-nwse-resize", "rounded-br-xl")}
    </>
  );

  if (selectedCount < 2) return null;

  const headerBtnCls = `rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
    d ? "text-slate-400 hover:bg-[#1e3052] hover:text-slate-200" : "text-slate-500 hover:bg-slate-100 hover:text-slate-700"
  }`;

  if (minimized) {
    return (
      <div
        data-iterate-minimized="1"
        className={`${shellCls} w-auto`}
        style={{ pointerEvents: "auto", background: panelBg, ...panelPositionStyle }}
      >
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold ${theme.text}`}
          title="Expand iterate panel"
        >
          <span>Iterate</span>
          <span className={`text-[10px] font-normal ${theme.textSub}`}>
            {selectedCount} selected
          </span>
          <span className={headerBtnCls} aria-hidden>▲</span>
        </button>
      </div>
    );
  }

  if (!iteratePairs.length) {
    return (
      <div
        ref={panelRef}
        {...panelShellProps}
        className={shellCls}
      >
        <div {...headerDragProps}>
          <span className={`text-xs font-semibold ${theme.text}`}>Iterate</span>
          <button type="button" onClick={minimizePanel} className={headerBtnCls} title="Minimize">
            ▼
          </button>
        </div>
        <p className={`min-h-0 flex-1 overflow-y-auto px-3 py-3 text-xs leading-snug ${theme.textSub}`}>
          Left-click two or more pins with matching flow data to see Iterate diffs.
        </p>
        {resizeHandles}
      </div>
    );
  }

  return (
    <div
      ref={panelRef}
      {...panelShellProps}
      className={shellCls}
    >
      <div {...headerDragProps}>
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
              d ? "bg-amber-500/15 text-amber-300" : "bg-amber-100 text-amber-700"
            }`}
            aria-hidden
          >
            ⇌
          </span>
          <div className="min-w-0">
            <p className={`text-xs font-bold ${theme.text}`}>Iterate</p>
            <p className={`text-[10px] ${theme.textSub}`}>{selectedCount} selected</p>
          </div>
        </div>
        <button type="button" onClick={minimizePanel} className={headerBtnCls} title="Minimize">
          ▼
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-2">
        {iteratePairs.map((chain, i) => (
          <div
            key={chain.key || i}
            className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border ${d ? "border-[#1e3052]/80 bg-[#0d1a2e]/40" : "border-slate-200/80 bg-white/40"}`}
          >
            <div className={`flex shrink-0 flex-wrap items-center gap-1.5 border-b px-2.5 py-1.5 text-[10px] font-semibold ${d ? "border-[#1e3052] text-slate-200" : "border-slate-200 text-slate-700"}`}>
              {(chain.pinDirs?.length ? chain.pinDirs : (chain.pinLabels || []).map((label) => ({ id: label, label, bound: "", bounds: [] }))).map((pin, li) => (
                <Fragment key={`${chain.key || i}-lab-${pin.id || li}`}>
                  {li > 0 ? <span className={d ? "text-slate-500" : "text-slate-400"}>↔</span> : null}
                  <div className="flex min-w-0 max-w-[16rem] items-center gap-1">
                    <span className="truncate" title={pin.label}>{pin.label}</span>
                    {pin.bounds?.length ? (
                      <span className="flex shrink-0 gap-1" role="group" aria-label={`Direction for ${pin.label}`}>
                        {pin.bounds.map((bound) => {
                          const on = pin.bound === bound;
                          return (
                            <button
                              key={bound}
                              type="button"
                              aria-pressed={on}
                              disabled={!onIterateBoundChange || (pin.bounds.length < 2 && on)}
                              title={pin.unlinked ? `${pin.label} has no direct connection.` : `Compare ${pin.label} ${bound}`}
                              onClick={() => onIterateBoundChange?.(pin.id, bound)}
                              className={`rounded px-1.5 py-1 text-[11px] font-bold leading-none ${
                                on
                                  ? (d ? "bg-amber-500/25 text-amber-200" : "bg-amber-100 text-amber-800")
                                  : (d
                                    ? "bg-[#0b1730] text-slate-400 hover:text-slate-200"
                                    : "bg-slate-100 text-slate-500 hover:text-slate-800")
                              }`}
                            >
                              {bound}
                            </button>
                          );
                        })}
                      </span>
                    ) : null}
                  </div>
                </Fragment>
              ))}
            </div>
            {chain.boundNotices?.length ? (
              <div
                className={`shrink-0 space-y-1 border-b px-2.5 py-1.5 text-[10px] font-semibold leading-snug ${
                  d ? "border-[#1e3052] bg-amber-500/10 text-amber-200" : "border-amber-200 bg-amber-50 text-amber-900"
                }`}
              >
                {chain.boundNotices.map((text) => (
                  <p key={text} role="status">{text}</p>
                ))}
              </div>
            ) : null}
            <div
              className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2"
              style={{ fontSize: `${contentFontPx}px` }}
            >
              {(chain.sections || []).map((sec, si) => (
                <MapIterateSectionTable
                  key={`${chain.key || i}-${sec.sectionKey || sec.title}-${si}`}
                  title={sec.title}
                  segments={sec.segments}
                  rows={sec.rows}
                  pairKey={sec.pairKey}
                  sectionKey={sec.sectionKey}
                  iterateAdjByPairKey={iterateAdjByPairKey}
                  onIterateLocChange={onIterateLocChange}
                  theme={theme}
                  d={d}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      {resizeHandles}
    </div>
  );
}

const INTERSECTION_ZOOM = 19;
const ALL_LOCATIONS_KEY = "all";
/** Placeholder until the user picks All locations or a specific site (no auto-pin yet). */
const PICK_LOCATION_KEY = "";
/** Map viewport only — tighter than before; pin data scope uses the adjustable radius circle separately. */
const FIT_BOUNDS_PADDING = 24;
/** Closest all-locations zoom when every pin still fits. A wider project stays zoomed out enough to show them all. */
const ALL_LOCATIONS_MIN_ZOOM = 16;

/** Wording for the two KMZ uploads: TMC saves pins to the database, ATR overlays a001 pins. */
const KMZ_COPY = {
  tmc: {
    label: "KMZ exact pins",
    upload: "Upload KMZ",
    uploadTitle: "Upload KMZ/KML — saves TMC loc_index pins to the database and plots them on the map",
    lockedTitle: "TMC KMZ is uploaded when All Flow opens",
  },
  atr: {
    label: "ATR KMZ",
    upload: "Upload ATR KMZ",
    uploadTitle: "Optional. Overlay ATR pins (a001) on the map. TMC pins stay where they are.",
    lockedTitle: "ATR KMZ is uploaded when All Flow opens",
  },
};

/** KMZ upload: `tmc` plots TMC placemarks, `atr` overlays a001 pins without moving TMC. */
function KmzExactPinsUpload({
  variant = "tmc",
  disabled,
  locked = false,
  busy,
  status,
  onFile,
  theme,
  d,
}) {
  const copy = KMZ_COPY[variant] || KMZ_COPY.tmc;
  const inputRef = useRef(null);
  const blocked = disabled || busy || locked;
  const btnCls = d
    ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60 disabled:opacity-50"
    : "border-slate-300 text-slate-600 hover:bg-slate-100 disabled:opacity-50";

  return (
    <div className="flex w-full flex-col gap-1.5">
      <span className={`text-[10px] font-bold uppercase tracking-wider ${theme.textMuted}`}>
        {copy.label}
      </span>
      <input
        ref={inputRef}
        type="file"
        accept=".kmz,.kml,application/vnd.google-earth.kmz,application/vnd.google-earth.kml+xml"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0] || null;
          e.target.value = "";
          if (file) onFile?.(file);
        }}
      />
      <button
        type="button"
        disabled={blocked}
        onClick={() => inputRef.current?.click()}
        className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-all hover:shadow disabled:cursor-not-allowed disabled:shadow-none ${btnCls}`}
        title={locked ? copy.lockedTitle : copy.uploadTitle}
      >
        {busy ? "Uploading…" : copy.upload}
      </button>
      {status ? (
        <p className={`text-[10px] leading-snug ${kmzToolbarStatusClass(status, d)}`}>
          {status}
        </p>
      ) : null}
    </div>
  );
}

function FiltersSectionToggle({ on, onChange, d, ariaLabel = "Toggle", titleOn = "On", titleOff = "Off", trackClass = "" }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={ariaLabel}
      title={on ? titleOn : titleOff}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border px-0.5 transition-colors ${
        trackClass
        || (on
          ? d
            ? "justify-end border-violet-400 bg-violet-500"
            : "justify-end border-violet-500 bg-violet-500"
          : d
            ? "justify-start border-[#1e3052] bg-[#0a1525]"
            : "justify-start border-slate-300 bg-slate-200")
      }`}
    >
      <span
        className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow"
        aria-hidden
      />
      <span className="sr-only">{on ? "On" : "Off"}</span>
    </button>
  );
}

function OverlayKmzConfirmModal({ variant = "tmc", onConfirm, onCancel, d, theme }) {
  const copy = overlayKmzConfirmCopy(variant);
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      onClick={onCancel}
      role="presentation"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="flow-overlay-kmz-confirm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg ${
              d ? "bg-amber-500/15 text-amber-300" : "bg-amber-100 text-amber-700"
            }`}
            aria-hidden
          >
            !
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="flow-overlay-kmz-confirm-title" className={`text-base font-bold ${theme.text}`}>
              {copy.title}
            </h2>
            <p className={`mt-2 text-sm leading-relaxed ${theme.textSub}`}>
              {copy.body}
            </p>
          </div>
        </div>
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors ${
              d
                ? "border-[#1e3052] text-slate-200 hover:bg-[#0a1525]/60"
                : "border-slate-300 text-slate-700 hover:bg-slate-50"
            }`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors ${theme.btn}`}
          >
            {copy.action}
          </button>
        </div>
      </div>
    </div>
  );
}

function removePinsById(pinIds, setOpenPinIds, onRemovePin) {
  if (!pinIds.length) return;
  setOpenPinIds((prev) => {
    let changed = false;
    const next = new Set(prev);
    for (const id of pinIds) {
      if (next.delete(id)) changed = true;
    }
    return changed ? next : prev;
  });
  for (const id of pinIds) onRemovePin?.(id);
}

const STREET_PREVIEW_RADIUS_M = 80;
const SIDEBAR_MAP_CHROME_STYLE_ID = "bt-sidebar-map-hide-chrome";

/** Save the ATR pins to the open project so a reopen finds a001, a002 without the KMZ. Returns an error text or "". */
async function saveAtrPins(file, projectId) {
  const saved = await uploadAndPlotAtrKmz(file, projectId);
  return saved.ok ? "" : saved.error || "Could not save the ATR pins.";
}

/** Overlay TMC KMZ: plot pins on the map and load BT data. Do not write TMC pins to the ATR project. */
async function plotOverlayTmcKmz(file, {
  projectId,
  pins,
  labels,
  addPin,
  onRemovePin,
  setOpenPinIds,
  onTmcDataProjectChange,
  setKmzStatus,
  fitMap,
  warning = "",
}) {
  const kmzProjectId = atrProjectIdFromKmzName(file.name) || projectId;
  const tmcPins = tmcPinsFromPlacemarks(await parseKmzOrKmlFile(file));
  if (!tmcPins.length) {
    setKmzStatus("No TMC pin coordinates were found. Check that the KMZ has TMC-### placemarks.");
    return;
  }
  const replacedIds = new Set(kmzStudyPinIds(pins, labels, "tmc"));
  removePinsById([...replacedIds], setOpenPinIds, onRemovePin);
  for (const pin of tmcPins) {
    addPin(pin.lat, pin.lng, { code: pin.code, locationKey: pin.locationKey });
  }
  onTmcDataProjectChange?.(kmzProjectId);
  const countLabel = `${tmcPins.length} pin${tmcPins.length === 1 ? "" : "s"}`;
  const done = `TMC pins (${countLabel}). Not saved to the database.`;
  setKmzStatus(warning ? `${warning} ${done}` : done);
  const fitCoords = [
    ...(pins || [])
      .filter((pin) => !replacedIds.has(pin.id))
      .map((pin) => ({ lat: pin.lat, lng: pin.lng }))
      .filter((pt) => Number.isFinite(pt.lat) && Number.isFinite(pt.lng)),
    ...tmcPins.map((pin) => ({ lat: pin.lat, lng: pin.lng })),
  ];
  if (fitCoords.length) fitMap?.(fitCoords);
}

function ensureSidebarMapChromeHidden() {
  if (typeof document === "undefined") return;
  if (document.getElementById(SIDEBAR_MAP_CHROME_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = SIDEBAR_MAP_CHROME_STYLE_ID;
  // Hide Google attribution/legal chrome inside the compact sidebar map/preview only.
  style.textContent = `
.bt-sidebar-map-chrome .gm-style-cc,
.bt-sidebar-map-chrome .gmnoprint,
.bt-sidebar-map-chrome .gm-iv-address,
.bt-sidebar-map-chrome .gm-bundled-control,
.bt-sidebar-map-chrome button[title="Keyboard shortcuts"],
.bt-sidebar-map-chrome button[aria-label="Report a problem"],
.bt-sidebar-map-chrome button[aria-label="Map Data"],
.bt-sidebar-map-chrome a[href*="terms"],
.bt-sidebar-map-chrome a[href*="report"],
.bt-sidebar-map-chrome a[target="_blank"] {
  display: none !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
`;
  document.head.appendChild(style);
}

/** Live sidebar preview panorama — must be hidden before main pegman SV opens. */
const sidebarStreetPreviewRef = { current: null };

function hideSidebarStreetPreview() {
  const pano = sidebarStreetPreviewRef.current;
  if (!pano) return;
  try {
    pano.setVisible?.(false);
  } catch {
    // ignore
  }
}

function readPanoramaPose(panorama, fallbackLat, fallbackLng) {
  const pos = panorama?.getPosition?.();
  const pov = panorama?.getPov?.() || {};
  const zoom = panorama?.getZoom?.();
  const lat = typeof pos?.lat === "function" ? pos.lat() : fallbackLat;
  const lng = typeof pos?.lng === "function" ? pos.lng() : fallbackLng;
  return {
    lat: Number.isFinite(lat) ? lat : fallbackLat,
    lng: Number.isFinite(lng) ? lng : fallbackLng,
    heading: Number.isFinite(pov.heading) ? pov.heading : 34,
    pitch: Number.isFinite(pov.pitch) ? pov.pitch : 0,
    zoom: Number.isFinite(zoom) ? zoom : 0,
  };
}

function streetPreviewMarkerIcon() {
  if (!window.google?.maps?.SymbolPath) return undefined;
  return {
    path: window.google.maps.SymbolPath.CIRCLE,
    scale: 8,
    fillColor: "#facc15",
    fillOpacity: 1,
    strokeColor: "#ca8a04",
    strokeWeight: 2,
  };
}

function streetPreviewLocatorPinIcon(fill) {
  const color = /^#[0-9a-fA-F]{6}$/.test(fill) ? fill : TMC_PIN_FILL;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36"><path d="M14 34 C11 28 3 22 3 13 A11 11 0 0 1 25 13 C25 22 17 28 14 34 Z" fill="${color}" stroke="#ffffff" stroke-width="1.2"/><circle cx="14" cy="13" r="5.5" fill="white" fill-opacity="0.22"/></svg>`;
  const icon = {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
  };
  if (window.google?.maps?.Size && window.google?.maps?.Point) {
    icon.scaledSize = new window.google.maps.Size(21, 27);
    icon.anchor = new window.google.maps.Point(10.5, 27);
  }
  return icon;
}

/**
 * Street View panorama for one pin (Maps JS only).
 * Compact (sidebar) is locked; interactive (expanded) allows pan / zoom / click-to-go.
 * Unmounted while main pegman Street View is open so the two never run together.
 */
function PinStreetPreview({
  lat,
  lng,
  d,
  interactive = false,
  initialPose = null,
  onPoseChange = null,
  onStatusChange = null,
  className = "",
  ariaLabel = "Street View preview",
}) {
  const containerRef = useRef(null);
  const [status, setStatus] = useState("loading");
  const onPoseChangeRef = useRef(onPoseChange);
  onPoseChangeRef.current = onPoseChange;
  const initialPoseRef = useRef(initialPose);
  initialPoseRef.current = initialPose;

  useEffect(() => {
    ensureSidebarMapChromeHidden();
  }, []);

  useEffect(() => {
    onStatusChange?.(status);
  }, [status, onStatusChange]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !window.google?.maps?.StreetViewPanorama) return undefined;

    let cancelled = false;
    let panorama = null;
    const listeners = [];
    setStatus("loading");

    const seed = initialPoseRef.current;
    const seedLat = Number.isFinite(seed?.lat) ? seed.lat : lat;
    const seedLng = Number.isFinite(seed?.lng) ? seed.lng : lng;

    const request = { location: { lat: seedLat, lng: seedLng }, radius: STREET_PREVIEW_RADIUS_M };
    const outdoor = window.google.maps.StreetViewSource?.OUTDOOR;
    if (outdoor) request.source = outdoor;

    const service = new window.google.maps.StreetViewService();
    service.getPanorama(request, (data, svStatus) => {
      if (cancelled || !containerRef.current) return;
      if (svStatus !== "OK" || !data?.location?.latLng) {
        setStatus("unavailable");
        return;
      }

      const found = data.location.latLng;
      const useSeed =
        Number.isFinite(seed?.lat)
        && Number.isFinite(seed?.lng)
        && Math.abs(seed.lat - found.lat()) < 0.002
        && Math.abs(seed.lng - found.lng()) < 0.002;
      const position = useSeed
        ? { lat: seed.lat, lng: seed.lng }
        : { lat: found.lat(), lng: found.lng() };
      const pov = {
        heading: Number.isFinite(seed?.heading) ? seed.heading : 34,
        pitch: Number.isFinite(seed?.pitch) ? seed.pitch : 0,
      };
      const zoom = Number.isFinite(seed?.zoom) ? seed.zoom : 0;

      panorama = new window.google.maps.StreetViewPanorama(containerRef.current, {
        position,
        pov,
        zoom,
        visible: true,
        disableDefaultUI: !interactive,
        linksControl: interactive,
        panControl: interactive,
        zoomControl: interactive,
        addressControl: false,
        fullscreenControl: false,
        motionTracking: false,
        motionTrackingControl: false,
        enableCloseButton: false,
        clickToGo: interactive,
        scrollwheel: interactive,
      });
      sidebarStreetPreviewRef.current = panorama;

      const emitPose = () => {
        const next = readPanoramaPose(panorama, position.lat, position.lng);
        onPoseChangeRef.current?.(next);
      };
      emitPose();
      listeners.push(
        panorama.addListener("position_changed", emitPose),
        panorama.addListener("pov_changed", emitPose),
        panorama.addListener("zoom_changed", emitPose),
      );

      setStatus("ok");
      window.requestAnimationFrame(() => {
        try {
          window.google?.maps?.event?.trigger(panorama, "resize");
        } catch {
          // ignore
        }
      });
      window.setTimeout(() => {
        try {
          window.google?.maps?.event?.trigger(panorama, "resize");
        } catch {
          // ignore
        }
      }, 80);
    });

    return () => {
      cancelled = true;
      listeners.forEach((l) => {
        try {
          l.remove?.();
        } catch {
          // ignore
        }
      });
      if (sidebarStreetPreviewRef.current === panorama) {
        sidebarStreetPreviewRef.current = null;
      }
      try {
        panorama?.setVisible?.(false);
      } catch {
        // ignore
      }
      panorama = null;
      if (el) el.innerHTML = "";
    };
  }, [lat, lng, interactive]);

  return (
    <div className={`bt-sidebar-map-chrome relative h-full w-full overflow-hidden ${className}`}>
      <div ref={containerRef} className="h-full w-full" aria-label={ariaLabel} />
      {status === "loading" ? (
        <div
          className={`pointer-events-none absolute inset-0 flex items-center justify-center text-xs ${
            d ? "bg-[#0a1525]/85 text-slate-400" : "bg-white/85 text-slate-500"
          }`}
        >
          Loading Street View…
        </div>
      ) : null}
      {status === "unavailable" ? (
        <div
          className={`absolute inset-0 flex items-center justify-center px-3 text-center text-xs leading-snug ${
            d ? "bg-[#0a1525] text-slate-400" : "bg-slate-50 text-slate-500"
          }`}
        >
          No Street View near this pin
        </div>
      ) : null}
    </div>
  );
}

function StreetPreviewExpandOverlay({
  open,
  lat,
  lng,
  pose,
  onPoseChange,
  onMinimize,
  pins = [],
  labels = {},
  pinDisplayNames = {},
  theme,
  d,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onMinimize?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onMinimize]);

  if (!open || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const btnGhost = `rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
    d
      ? "border-[#1e3052] text-slate-200 hover:bg-[#0a1525]/80"
      : "border-slate-300 text-slate-700 hover:bg-slate-50"
  }`;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex flex-col"
      style={{ background: "rgba(0,0,0,0.72)", backdropFilter: "blur(3px)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="street-preview-expand-title"
    >
      <div
        className={`flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2.5 ${
          d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-white"
        }`}
      >
        <div className="min-w-0">
          <h2 id="street-preview-expand-title" className={`truncate text-sm font-bold ${theme.text}`}>
            Street View
          </h2>
          <p className={`text-[11px] ${theme.textSub}`}>
            Three-quarters Street View, one-quarter map — move along the road and the map follows. Esc to minimize
          </p>
        </div>
        <button type="button" onClick={onMinimize} className={btnGhost} title="Minimize Street View">
          Minimize
        </button>
      </div>
      <div className="min-h-0 flex-1 p-3 sm:p-4">
        <div className="flex h-full min-h-0 flex-col gap-3 lg:flex-row">
          <div
            data-testid="street-preview-expand-pano"
            className={`min-h-0 min-w-0 flex-[3] basis-0 overflow-hidden rounded-xl border shadow-2xl ${
              d ? "border-[#1e3052] bg-[#071120]" : "border-slate-200 bg-slate-100"
            }`}
          >
            <PinStreetPreview
              lat={lat}
              lng={lng}
              d={d}
              interactive
              initialPose={pose}
              onPoseChange={onPoseChange}
              className="rounded-xl"
              ariaLabel="Expanded Street View"
            />
          </div>
          <div
            data-testid="street-preview-expand-map"
            className={`min-h-[12rem] min-w-0 flex-1 basis-0 overflow-hidden rounded-xl border shadow-2xl lg:min-h-0 ${
              d ? "border-[#1e3052] bg-[#071120]" : "border-slate-200 bg-slate-100"
            }`}
            aria-label="Map following Street View"
          >
            <StreetViewLocatorMiniMap
              position={streetPreviewFollowMapPosition(pose, lat, lng)}
              locatorPins={streetPreviewLocatorPins(pins, labels, pinDisplayNames)}
              theme={theme}
              d={d}
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Mini map that tracks the yellow pegman while the main view is in Street View. */
function StreetViewLocatorMiniMap({ position, locatorPins = [], theme, d }) {
  const mapRef = useRef(null);
  useEffect(() => {
    ensureSidebarMapChromeHidden();
  }, []);
  useEffect(() => {
    if (!position || !mapRef.current?.panTo) return;
    mapRef.current.panTo(position);
  }, [position?.lat, position?.lng]);

  if (!position) {
    return (
      <div className={`flex h-full items-center justify-center px-3 text-center text-xs ${theme.textSub}`}>
        Move in Street View to update location
      </div>
    );
  }

  return (
    <div className="bt-sidebar-map-chrome h-full w-full overflow-hidden rounded-lg">
      <GoogleMap
        mapContainerStyle={{ width: "100%", height: "100%" }}
        center={position}
        zoom={17}
        onLoad={(map) => { mapRef.current = map; }}
        onUnmount={() => { mapRef.current = null; }}
        options={{
          disableDefaultUI: true,
          gestureHandling: "none",
          keyboardShortcuts: false,
          clickableIcons: false,
          draggable: false,
          scrollwheel: false,
          disableDoubleClickZoom: true,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          zoomControl: false,
        }}
      >
        {(locatorPins || []).map((pin) => (
          <Marker
            key={pin.id}
            position={{ lat: pin.lat, lng: pin.lng }}
            icon={streetPreviewLocatorPinIcon(pin.fill)}
            title={pin.title}
            zIndex={100}
            clickable={false}
          />
        ))}
        <Marker
          position={position}
          icon={streetPreviewMarkerIcon()}
          title="Street View location"
          zIndex={500}
          clickable={false}
        />
      </GoogleMap>
    </div>
  );
}

const SIDEBAR_WIDTH_PX = 300;
const STREET_PREVIEW_MIN_PX = 192;
const STREET_PREVIEW_H_PX = 224;

function SidebarContextPreview({
  pins,
  labels,
  pinDisplayNames,
  previewPinId,
  onPreviewPinChange,
  streetViewOpen,
  streetViewPos,
  mapsReady,
  streetPreviewExpanded = false,
  streetPreviewPose = null,
  onStreetPreviewPoseChange = null,
  onExpandStreetPreview = null,
  theme,
  d,
  stretch = true,
  zoomScale = 1,
}) {
  const selectCls = `w-full max-w-[4.75rem] rounded-lg border px-2 py-1 text-xs shadow-sm ${theme.input} ${theme.inputFocus} focus:outline-none focus:ring-2`;
  const expandBtnCls = `shrink-0 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
    d
      ? "border-[#1e3052] text-slate-200 hover:bg-[#122447]"
      : "border-slate-300 text-slate-700 hover:bg-slate-50"
  }`;
  const previewPin = pins.find((p) => p.id === previewPinId) || pins[0] || null;
  const pinCodeLabel = (pin) => {
    if (!pin) return "";
    return resolvePinLocDisplay(pinDisplayNames?.[pin.id], labels?.[pin.id]) || labels?.[pin.id] || "—";
  };
  const canExpand = Boolean(
    !streetViewOpen && previewPin && mapsReady && !streetPreviewExpanded && onExpandStreetPreview,
  );

  const zoomedPreviewH = Math.round(STREET_PREVIEW_H_PX * Math.max(zoomScale, 1));
  const zoomedPreviewMinH = Math.round(STREET_PREVIEW_MIN_PX * Math.max(zoomScale, 1));

  return (
    <section className={`flex min-w-0 flex-col gap-2 ${stretch ? "h-full min-h-0 flex-1" : "shrink-0"}`}>
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[11px] ${
              d ? "bg-amber-500/15 text-amber-300" : "bg-amber-100 text-amber-700"
            }`}
            aria-hidden
          >
            {streetViewOpen ? "◎" : "👁"}
          </span>
          <span className={`truncate text-[11px] font-bold uppercase tracking-wider ${theme.text}`}>
            {streetViewOpen ? "Your location" : "Street preview"}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {!streetViewOpen && pins.length > 1 ? (
            <select
              className={selectCls}
              value={previewPin?.id || ""}
              onChange={(e) => onPreviewPinChange(e.target.value)}
              aria-label="Pin for Street View preview"
            >
              {pins.map((pin) => (
                <option key={pin.id} value={pin.id}>
                  {pinCodeLabel(pin)}
                </option>
              ))}
            </select>
          ) : null}
          {canExpand ? (
            <button
              type="button"
              onClick={onExpandStreetPreview}
              className={expandBtnCls}
              title="Expand Street View"
              aria-label="Expand Street View"
            >
              Expand
            </button>
          ) : null}
        </div>
      </div>

      <div
        data-bt-street-preview=""
        className={`min-w-0 overflow-hidden rounded-xl border shadow-inner ${
          stretch ? "min-h-0 flex-1" : "w-full shrink-0"
        } ${d ? "border-[#1e3052] bg-[#071120]" : "border-slate-200 bg-slate-100"}`}
        style={stretch ? { minHeight: zoomedPreviewMinH } : { minHeight: zoomedPreviewMinH, height: zoomedPreviewH }}
      >
        {!mapsReady ? (
          <div className={`flex h-full items-center justify-center text-xs ${theme.textSub}`}>
            Loading…
          </div>
        ) : streetViewOpen ? (
          <StreetViewLocatorMiniMap
            position={streetViewPos}
            locatorPins={streetPreviewLocatorPins(pins, labels, pinDisplayNames)}
            theme={theme}
            d={d}
          />
        ) : previewPin && !streetPreviewExpanded ? (
          <PinStreetPreview
            lat={previewPin.lat}
            lng={previewPin.lng}
            d={d}
            interactive={false}
            initialPose={streetPreviewPose}
            onPoseChange={onStreetPreviewPoseChange}
            className="rounded-lg"
          />
        ) : previewPin && streetPreviewExpanded ? (
          <div className={`flex h-full flex-col items-center justify-center gap-1 px-4 text-center ${theme.textSub}`}>
            <p className="text-xs font-medium leading-snug">Street View expanded</p>
            <p className="text-[11px] leading-snug opacity-80">Use Minimize or Esc to return here</p>
          </div>
        ) : (
          <div className={`flex h-full flex-col items-center justify-center gap-1 px-4 text-center ${theme.textSub}`}>
            <p className="text-xs font-medium leading-snug">Place a pin to preview Street View</p>
            <p className="text-[11px] leading-snug opacity-80">
              Yellow person = full Street View
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Grid Iterate Mode: Data Summary cards for selected locs under Undo/Redo.
 * Click a card to focus it; Unselect removes that loc from Iterate selection.
 */
function IterateModeSummariesPanel({
  selectedKeys = [],
  pins = [],
  labels = {},
  pinDisplayNames = {},
  pinFileMap = {},
  fromMin = null,
  toMin = null,
  focusPinId = null,
  onFocusPinId = null,
  onBoundSelect = null,
  onUnselectPin = null,
  onUnselectAll = null,
  northApproachByPinId = {},
  theme,
  d,
}) {
  const listRef = useRef(null);
  const cardRefs = useRef({});

  const entries = useMemo(() => {
    const byId = new Map((pins || []).map((p) => [p.id, p]));
    return (selectedKeys || [])
      .map((id) => {
        const pin = byId.get(id);
        if (!pin) return null;
        const code = normalizeLocIndex(labels[id]) || String(labels[id] || "").trim();
        const name = String(pinDisplayNames[id] || "").trim();
        const locLabel = resolvePinLocDisplay(name, code) || code || "—";
        return {
          id,
          code,
          name,
          locLabel,
          chip: code ? `Loc ${code}` : (name || id),
          file: pinFileMap[id] || null,
        };
      })
      .filter(Boolean);
  }, [selectedKeys, pins, labels, pinDisplayNames, pinFileMap]);

  const activeId = focusPinId && entries.some((e) => e.id === focusPinId)
    ? focusPinId
    : (entries[0]?.id || null);

  useEffect(() => {
    if (!activeId) return;
    const el = cardRefs.current[activeId];
    if (!el || !listRef.current) return;
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeId, entries.length]);

  if (!entries.length) {
    return (
      <p className={`px-1 py-2 text-[11px] leading-snug ${theme.textSub}`}>
        Select locations on the grid to show their Data Summary here.
      </p>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {onUnselectAll ? (
        <div className="flex shrink-0 justify-end">
          <button
            type="button"
            onClick={() => onUnselectAll()}
            className={`rounded-md border px-2 py-1 text-[10px] font-semibold transition-colors ${
              d
                ? "border-[#1e3052] bg-[#0b1730] text-slate-300 hover:border-amber-400/50 hover:text-amber-100"
                : "border-slate-200 bg-white text-slate-600 hover:border-amber-400 hover:text-amber-900"
            }`}
          >
            Unselect all
          </button>
        </div>
      ) : null}
      <div
        ref={listRef}
        className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain pr-0.5"
      >
        {entries.map((e) => {
          const on = e.id === activeId;
          return (
            <div
              key={e.id}
              ref={(node) => {
                if (node) cardRefs.current[e.id] = node;
                else delete cardRefs.current[e.id];
              }}
              role="button"
              tabIndex={0}
              onClick={() => onFocusPinId?.(e.id)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  onFocusPinId?.(e.id);
                }
              }}
              className={`cursor-pointer rounded-lg border p-2 shadow-sm transition-colors ${
                on
                  ? d
                    ? "border-amber-400/50 bg-[#0b1730]"
                    : "border-amber-300 bg-white"
                  : d
                    ? "border-[#1e3052] bg-[#07111f]/80 hover:border-amber-400/30"
                    : "border-slate-200 bg-white/80 hover:border-amber-300"
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <p className={`truncate text-[10px] font-bold uppercase tracking-wide ${theme.textSub}`}>
                  {e.chip}
                  {e.name ? (
                    <span className={`ml-1 font-semibold normal-case tracking-normal ${theme.text}`}>
                      · {e.name}
                    </span>
                  ) : null}
                </p>
                <div className="flex shrink-0 items-center gap-1">
                  {on ? (
                    <span
                      className={`rounded px-1 py-px text-[9px] font-bold uppercase ${
                        d ? "bg-amber-500/20 text-amber-200" : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      viewing
                    </span>
                  ) : null}
                  {onUnselectPin ? (
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onUnselectPin(e.id);
                      }}
                      className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
                        d
                          ? "border-[#1e3052] text-slate-400 hover:border-rose-400/50 hover:text-rose-200"
                          : "border-slate-200 text-slate-500 hover:border-rose-300 hover:text-rose-700"
                      }`}
                    >
                      Unselect
                    </button>
                  ) : null}
                </div>
              </div>
              <ApproachSummaryTable
                file={e.file}
                fromMin={fromMin}
                toMin={toMin}
                d={d}
                compact
                allowParentFocus
                northApproach={northApproachByPinId?.[e.id] || null}
                onBoundSelect={
                  onBoundSelect
                    ? (approach) => {
                      onFocusPinId?.(e.id);
                      onBoundSelect(e.id, approach);
                    }
                    : null
                }
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function toolsDrawerToggleClass(collapsed, d) {
  const size = collapsed
    ? "h-11 w-8 text-lg opacity-100"
    : "h-9 w-7 text-base opacity-0 group-hover/tools:opacity-100 group-hover/hit:opacity-100 hover:opacity-100 focus-visible:opacity-100";
  const tone = d
    ? "border-[#1e3052] bg-[#0e1829] text-slate-200"
    : "border-slate-200 bg-white text-slate-700";
  return `flex items-center justify-center rounded-md border font-bold shadow-md transition-opacity ${size} ${tone}`;
}

export function FlowCompareMapSidebar({
  theme,
  d,
  projectId,
  locationsError,
  sidebarFilters = null,
  pins = [],
  labels = {},
  pinDisplayNames = {},
  previewPinId = "",
  onPreviewPinChange,
  streetViewOpen = false,
  streetViewPos = null,
  mapsReady = false,
  streetPreviewExpanded = false,
  streetPreviewPose = null,
  onStreetPreviewPoseChange = null,
  onExpandStreetPreview = null,
  kmzBusy = false,
  kmzStatus = "",
  onKmzFile,
  atrKmzBusy = false,
  atrKmzStatus = "",
  onAtrKmzFile,
  /** ATR/ADT view: ATR KMZ upload and ATR Street View instead of TMC. */
  atrView = false,
  atrStudy = false,
  onAtrViewChange = null,
  /** Pins the Street preview may pick from (ATR or TMC, never both). */
  streetPins = [],
  /** When true, only Period / From-To / Flow Type filters are shown. */
  legsMode = false,
  canCloseUndo = false,
  canCloseRedo = false,
  onCloseUndo = null,
  onCloseRedo = null,
  iterateMode = false,
  selectedKeys = [],
  pinFileMap = {},
  fromMin = null,
  toMin = null,
  iterateSummaryFocusId = null,
  onIterateSummaryFocus = null,
  onIterateBoundSelect = null,
  onIterateUnselectPin = null,
  onIterateUnselectAll = null,
  northApproachByPinId = {},
  connectionEditMode = false,
  selectedEndpointCodes = [],
  pendingTargetCode = "",
  pendingCreateCode = null,
  pendingFromSide = "",
  occupiedByCode = {},
  activeByCode = {},
  onConnectionUnselectPin = null,
  onConnectionListPick = null,
  onConnectionLegClick = null,
}) {
  const undoCls = d
    ? "border-blue-500/40 bg-blue-500/10 text-blue-200 hover:bg-blue-500/20 disabled:opacity-40"
    : "border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-40";

  const SectionHeader = ({ icon, title, trailing = null }) => (
    <div className="flex flex-nowrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[11px] ${
            d ? "bg-blue-500/15 text-blue-300" : "bg-blue-50 text-blue-600"
          }`}
          aria-hidden
        >
          {icon}
        </span>
        <span className={`truncate text-[11px] font-bold uppercase tracking-wider ${theme.text}`}>{title}</span>
      </div>
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </div>
  );

  const atrViewToggle = (
    <div className="flex items-center gap-1.5">
      <span className={`text-[10px] font-bold uppercase tracking-wide ${atrViewSideLabelClass(false, atrView, d)}`}>
        {atrViewToggleLabel(false)}
      </span>
      <FiltersSectionToggle
        on={atrView}
        onChange={(on) => onAtrViewChange?.(on)}
        d={d}
        trackClass={atrViewToggleTrackClass(atrView, d)}
        ariaLabel="Switch between the TMC view and the ATR/ADT view"
        titleOn={atrViewToggleTitle(true)}
        titleOff={atrViewToggleTitle(false)}
      />
      <span className={`text-[10px] font-bold uppercase tracking-wide ${atrViewSideLabelClass(true, atrView, d)}`}>
        {atrViewToggleLabel(true)}
      </span>
    </div>
  );

  const iterateSidebar = legsMode && iterateMode;
  const connectionSidebar = legsMode && connectionEditMode;
  const listSidebar = iterateSidebar || connectionSidebar;
  const scrollCls = d ? "themed-scroll themed-scroll--dark" : "themed-scroll themed-scroll--light";
  const mapSidebar = !legsMode;
  const viewportScale = useViewportScale();
  const scrollRef = useRef(null);
  const bodyRef = useRef(null);
  const [compactScroll, setCompactScroll] = useState(() => readViewportScale() > 1.001);
  const [toolsPanelMin, setToolsPanelMin] = useState(false);

  useLayoutEffect(() => {
    if (!mapSidebar) {
      setCompactScroll(false);
      return;
    }
    const scrollEl = scrollRef.current;
    const bodyEl = bodyRef.current;
    if (!scrollEl || !bodyEl) return;

    const sync = () => {
      const scale = Math.max(readViewportScale(), 1);
      const previewMin = Math.round(STREET_PREVIEW_MIN_PX * scale);
      const preview = bodyEl.querySelector("[data-bt-street-preview]");
      const squashed = preview && preview.clientHeight > 0 && preview.clientHeight < previewMin - 2;
      const overflow = bodyEl.scrollHeight > scrollEl.clientHeight + 1;
      setCompactScroll(scale > 1.001 || overflow || squashed);
    };

    const ro = new ResizeObserver(sync);
    ro.observe(scrollEl);
    ro.observe(bodyEl);
    sync();
    return () => ro.disconnect();
  }, [mapSidebar, legsMode, iterateMode, connectionEditMode, pins.length, atrView, sidebarFilters, toolsPanelMin]);

  const asideCls = `group/tools relative z-20 flex h-full min-h-0 shrink-0 flex-col border-r ${theme.divider} ${
    d ? "bg-[#0a1525]/60" : "bg-slate-50/80"
  } ${
    toolsPanelMin
      ? "w-10"
      : compactScroll ? "" : "w-[min(300px,34vw)] min-w-0 max-w-full"
  }`;

  return (
    <aside
      role="region"
      aria-label="Tools"
      className={asideCls}
      style={toolsPanelMin || !compactScroll ? undefined : { width: SIDEBAR_WIDTH_PX }}
    >
      <div className={`absolute inset-y-0 z-30 flex items-center justify-center ${
        toolsPanelMin ? "right-0 w-10" : "group/hit right-0 w-5 translate-x-1/2"
      }`}
      >
        <button
          type="button"
          aria-label={toolsPanelMin ? "Expand tools panel" : "Shrink tools panel"}
          title={toolsPanelMin ? "Expand tools panel" : "Shrink tools panel"}
          onClick={() => setToolsPanelMin((on) => !on)}
          className={toolsDrawerToggleClass(toolsPanelMin, d)}
        >
          {toolsPanelMin ? "›" : "‹"}
        </button>
      </div>
      {toolsPanelMin ? null : (
      <div
        ref={scrollRef}
        className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden px-3.5 py-3 ${
          compactScroll || (!mapSidebar && !listSidebar)
            ? `overflow-y-auto overscroll-contain ${scrollCls}`
            : "overflow-hidden"
        }`}
      >
        <div
          ref={bodyRef}
          className={`flex flex-col gap-3.5 ${compactScroll ? "shrink-0" : "min-h-0 flex-1"}`}
        >
        {sidebarFilters ? (
          <section className={`flex shrink-0 flex-col gap-2.5 ${legsMode ? "" : `border-b pb-3.5 ${theme.divider}`}`}>
            <SectionHeader icon="⏱" title="Filters" trailing={atrViewToggle} />
            <div className="space-y-3">{sidebarFilters}</div>
            {legsMode ? (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onCloseUndo}
                  disabled={!canCloseUndo}
                  title={canCloseUndo ? "Undo last close-view change (Ctrl+Z)" : "Nothing to undo"}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-all hover:shadow disabled:cursor-not-allowed disabled:shadow-none ${undoCls}`}
                >
                  Undo
                </button>
                <button
                  type="button"
                  onClick={onCloseRedo}
                  disabled={!canCloseRedo}
                  title={canCloseRedo ? "Redo last undone change (Ctrl+Y)" : "Nothing to redo"}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-all hover:shadow disabled:cursor-not-allowed disabled:shadow-none ${undoCls}`}
                >
                  Redo
                </button>
              </div>
            ) : null}
          </section>
        ) : (
          <section className={`flex shrink-0 flex-col gap-2.5 ${legsMode ? "" : `border-b pb-3.5 ${theme.divider}`}`}>
            <SectionHeader icon="⏱" title="Filters" trailing={atrViewToggle} />
          </section>
        )}

        {legsMode && connectionEditMode ? (
          <section className={`flex min-h-0 flex-1 flex-col gap-2 border-t pt-3 ${theme.divider}`}>
            <SectionHeader
              icon="⌖"
              title="Locations"
              trailing={
                <span className={`text-[10px] font-semibold ${theme.textSub}`}>
                  {selectedEndpointCodes.length} selected
                </span>
              }
            />
            <ConnectionLocationsPanel
              pins={pins}
              labels={labels}
              pinDisplayNames={pinDisplayNames}
              selectedCodes={selectedEndpointCodes}
              pendingTargetCode={pendingTargetCode}
              pendingCreateCode={pendingCreateCode}
              pendingFromSide={pendingFromSide}
              occupiedByCode={occupiedByCode}
              activeByCode={activeByCode}
              onPickPin={onConnectionListPick}
              onUnselectPin={onConnectionUnselectPin}
              onPickLeg={onConnectionLegClick}
              theme={theme}
              d={d}
            />
          </section>
        ) : null}

        {legsMode && iterateMode ? (
          <section className={`flex min-h-0 flex-1 flex-col gap-2 border-t pt-3 ${theme.divider}`}>
            <SectionHeader
              icon="▥"
              title="Data summary"
              trailing={
                <span className={`text-[10px] font-semibold ${theme.textSub}`}>
                  {selectedKeys.length} selected
                </span>
              }
            />
            <IterateModeSummariesPanel
              selectedKeys={selectedKeys}
              pins={pins}
              labels={labels}
              pinDisplayNames={pinDisplayNames}
              pinFileMap={pinFileMap}
              fromMin={fromMin}
              toMin={toMin}
              focusPinId={iterateSummaryFocusId}
              onFocusPinId={onIterateSummaryFocus}
              onBoundSelect={onIterateBoundSelect}
              onUnselectPin={onIterateUnselectPin}
              onUnselectAll={onIterateUnselectAll}
              northApproachByPinId={northApproachByPinId}
              theme={theme}
              d={d}
            />
          </section>
        ) : null}

        {!legsMode ? (
          <section className="flex shrink-0 flex-col gap-2.5">
            <SectionHeader icon="◎" title="Map controls" />
            {atrView ? (
              <KmzExactPinsUpload
                variant="atr"
                disabled={!projectId}
                locked={kmzToolbarUploadLocked(atrStudy, "atr")}
                busy={atrKmzBusy}
                status={atrKmzStatus}
                onFile={onAtrKmzFile}
                theme={theme}
                d={d}
              />
            ) : (
              <KmzExactPinsUpload
                disabled={!projectId}
                locked={kmzToolbarUploadLocked(atrStudy, "tmc")}
                busy={kmzBusy}
                status={kmzStatus}
                onFile={onKmzFile}
                theme={theme}
                d={d}
              />
            )}
          </section>
        ) : null}

        {locationsError && !legsMode ? (
          <p className={`shrink-0 text-[11px] font-medium leading-snug ${d ? "text-amber-300" : "text-amber-700"}`}>
            {locationsError}
          </p>
        ) : null}

        {!legsMode ? (
          <section className={`min-w-0 shrink-0 border-t pt-3 ${theme.divider} ${
            compactScroll ? "" : "flex min-h-0 flex-1 flex-col"
          }`}>
            <SidebarContextPreview
              stretch={!compactScroll}
              zoomScale={viewportScale}
              pins={streetPins}
              labels={labels}
              pinDisplayNames={pinDisplayNames}
              previewPinId={previewPinId}
              onPreviewPinChange={onPreviewPinChange}
              streetViewOpen={streetViewOpen}
              streetViewPos={streetViewPos}
              mapsReady={mapsReady}
              streetPreviewExpanded={streetPreviewExpanded}
              streetPreviewPose={streetPreviewPose}
              onStreetPreviewPoseChange={onStreetPreviewPoseChange}
              onExpandStreetPreview={onExpandStreetPreview}
              theme={theme}
              d={d}
            />
          </section>
        ) : null}
        </div>
      </div>
      )}
    </aside>
  );
}

export default function BtFlowCompareMap({
  pins,
  setPins,
  cells,
  nodeSlots,
  labels,
  pinDisplayNames,
  setLabels,
  setCells,
  setNodeSlots,
  setNodeKeys,
  selectedKeys,
  toggleNodeSelection,
  onClearSelectedPins = null,
  iterateMode = false,
  corridorOverrides = null,
  connectionEditMode = false,
  selectedCorridorKey = null,
  pendingCreateCode = null,
  selectedEndpointCodes = [],
  pendingTargetCode = "",
  pendingFromSide = "",
  onSelectCorridor = null,
  onRememberCorridorStreet = null,
  onConnectionPinClick = null,
  onConnectionUnselectPin = null,
  onConnectionListPick = null,
  onConnectionLegClick = null,
  onCorridorPairsChange = null,
  onIterateCorridorPairsChange = null,
  activeSidesByLocCode = {},
  onAddPin,
  onRemovePin,
  iteratePairs,
  iterateAdjByPairKey = {},
  onIterateLocChange,
  onSlotEdit,
  onIterateBoundChange = null,
  iterateBoundByPinId = {},
  projectId,
  fileLocIndexes = [],
  fillViewport = false,
  sidebarFilters = null,
  pinFileMap = {},
  pinGeometryFileMap = {},
  pinBalanceFileMap = {},
  files = [],
  selectedTypes = [],
  atrClassHint = "",
  flowTypeSelected = true,
  fromMin = null,
  toMin = null,
  pinGridArrowsById = {},
  setPinGridArrowsById,
  gridHeadingOffsetByPinId = {},
  setGridHeadingOffsetByPinId,
  confirmedLegsByPinId = {},
  setConfirmedLegsByPinId,
  northApproachByPinId = {},
  setNorthApproachByPinId,
  gridMapToolsRef = null,
  viewMode = "global",
  countPeriod = null,
  countDays = undefined,
  onGlobalViewCorridorOverridesChange = null,
  globalViewCellPositions = null,
  onGlobalViewLayoutChange = null,
  skipAutoPinAll = false,
  atrView = false,
  onAtrViewChange = null,
  onAtrDataProjectChange = null,
  /** ATR study: ask for the ATR KMZ first; a TMC KMZ names the TMC project to load. */
  atrStudy = false,
  onSkipAtrKmz = null,
  onTmcDataProjectChange = null,
  onOpenViewTab = null,
  theme,
  d,
  shellTheme = null,
  shellD = null,
}) {
  const pageTheme = shellTheme || theme;
  const pageD = shellD == null ? d : shellD;
  const mapRef = useRef(null);
  const [map, setMap] = useState(null);
  const [center, setCenter] = useState(() => ({ ...DEFAULT_MAP_CENTER }));
  const [zoom, setZoom] = useState(11);
  const mapContainerRef = useRef(null);
  const suppressMapClickRef = useRef(false);
  const pinInteractionRef = useRef(false);
  const mapListenersRef = useRef([]);
  const [openPinIds, setOpenPinIds] = useState(() => new Set());
  /** Pin whose View Grid Map panel is open (right side). */
  const [gridModalPinId, setGridModalPinId] = useState(null);
  /** "trafficFlow" from main map; "exactMap" from legs view. */
  const [gridModalMode, setGridModalMode] = useState("trafficFlow");
  const trafficFlowOpenRef = useRef({ ...EMPTY_TRAFFIC_FLOW_OPEN, mode: "trafficFlow" });
  const closeHistoryApiRef = useRef(null);
  const [closeHistory, setCloseHistory] = useState({ canUndo: false, canRedo: false });
  const [legsBoundPulse, setLegsBoundPulse] = useState(null);
  const [iterateSummaryFocusId, setIterateSummaryFocusId] = useState(null);
  const [gridModalBoundApproach, setGridModalBoundApproach] = useState(null);
  const gridCameraRef = useRef(null);
  const [mapSyncRequest, setMapSyncRequest] = useState(null);
  const prevViewModeRef = useRef(viewMode);
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  /** True after the main map has idled at least once while visible. */
  const mapViewportReadyRef = useRef(false);
  /** True while the user is panning or zooming the main map. */
  const mapGestureRef = useRef(false);

  // Keep sidebar Data Summary focus on a currently selected iterate pin.
  useEffect(() => {
    if (!iterateMode) {
      setIterateSummaryFocusId(null);
      setIterateHoverPinId(null);
      return;
    }
    setOpenPinIds(new Set());
    setIterateHoverPinId(null);
    if (!selectedKeys?.length) {
      setIterateSummaryFocusId(null);
      return;
    }
    setIterateSummaryFocusId((prev) => (
      prev && selectedKeys.includes(prev) ? prev : selectedKeys[selectedKeys.length - 1]
    ));
  }, [iterateMode, selectedKeys]);
  const [selectedArrowPinId, setSelectedArrowPinId] = useState(null);
  const [selectedArrowIds, setSelectedArrowIds] = useState(() => new Set());
  const [bounceArrowId, setBounceArrowId] = useState(null);
  const selectedArrowPinIdRef = useRef(null);
  selectedArrowPinIdRef.current = selectedArrowPinId;
  /** Overlapping pins under the cursor (ids); empty or length 1 = no stack UX. */
  const [hoveredStackIds, setHoveredStackIds] = useState([]);
  const [stackBounceIndex, setStackBounceIndex] = useState(0);
  const stackHoverLeaveTimerRef = useRef(null);
  const [iterateHoverPinId, setIterateHoverPinId] = useState(null);
  const [streetViewOpen, setStreetViewOpen] = useState(false);
  const [streetViewPos, setStreetViewPos] = useState(null);
  const [previewPinId, setPreviewPinId] = useState("");
  const [streetPreviewExpanded, setStreetPreviewExpanded] = useState(false);
  const [streetPreviewPose, setStreetPreviewPose] = useState(null);
  const [projectLocations, setProjectLocations] = useState([]);
  const [selectedLocationKey, setSelectedLocationKey] = useState(PICK_LOCATION_KEY);
  const [locationsError, setLocationsError] = useState("");
  const [kmzBusy, setKmzBusy] = useState(false);
  const [kmzStatus, setKmzStatus] = useState("");
  /** Overlay KMZ waiting on the "is this the right file?" dialog. */
  const [pendingOverlayKmz, setPendingOverlayKmz] = useState(null);
  /** ATR KMZ overlay (ATR/ADT view). Separate from the TMC KMZ above. */
  const [atrKmzBusy, setAtrKmzBusy] = useState(false);
  const [atrKmzStatus, setAtrKmzStatus] = useState("");
  /** ATR study asks for the ATR KMZ once saved locations are known and no ATR pin exists. */
  const [projectLocationsChecked, setProjectLocationsChecked] = useState(false);
  const projectLocationsGen = useRef(0);
  const locationCoordsByKeyRef = useRef({});
  /** Baseline coords from saved KMZ payload and/or geocode. */
  const geocodeCoordsByKeyRef = useRef({});
  /** Session KMZ overrides by loc code (001 → {lat,lng}). */
  const kmzByCodeRef = useRef({});
  const pendingAutoPinAllRef = useRef(false);
  /** Fit once to hydrated pins after the Google Map instance exists. */
  const hydratedFitDoneRef = useRef(false);
  const projectLocationsRef = useRef([]);
  const pinsRef = useRef(pins);
  const skipAutoPinAllRef = useRef(skipAutoPinAll);
  const fileLocIndexesRef = useRef(fileLocIndexes);
  const selectedLocationKeyRef = useRef(PICK_LOCATION_KEY);
  const fitMapToCoordsRef = useRef(null);
  const fitMapToLatLngBoundsRef = useRef(null);
  const navigateMapToRef = useRef(null);
  /** Coords ready before GoogleMap onLoad — applied as soon as the map instance exists. */
  const pendingFitCoordsRef = useRef(null);
  /** Bumps so an older fit cannot lock the camera after a newer one starts. */
  const cameraLockRef = useRef(0);
  const cameraLockListenerRef = useRef(null);
  const cameraLockKeyRef = useRef("");
  /** Location key whose pin should open its info box once the pin exists. */
  const pendingAutoPinKeyRef = useRef(null);
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || "";

  useEffect(() => {
    selectedLocationKeyRef.current = selectedLocationKey;
  }, [selectedLocationKey]);

  useEffect(() => {
    pinsRef.current = pins;
  }, [pins]);

  // Keep ref in sync during render too — locations fetch may finish before the
  // pins effect runs, and must see hydrated pins to skip/fit correctly.
  pinsRef.current = pins;
  skipAutoPinAllRef.current = skipAutoPinAll;
  fileLocIndexesRef.current = fileLocIndexes;

  useEffect(() => {
    projectLocationsRef.current = projectLocations;
  }, [projectLocations]);

  const publishLocationCoords = useCallback((coordsByKey, {
    fit = false,
    updatePins = false,
  } = {}) => {
    locationCoordsByKeyRef.current = coordsByKey || {};
    const locations = projectLocationsRef.current || [];
    const scopeCoords = locations
      .map((loc) => coordsByKey[locationRowKey(loc)])
      .filter(Boolean);

    if (updatePins) {
      setPins((prev) => prev.map((pin) => {
        if (!pin.locationKey) return pin;
        const coord = coordsByKey[pin.locationKey]
          || coordsByKey[normalizeLocIndex(
            locations.find((row) => locationRowKey(row) === pin.locationKey)?.loc_index,
          )];
        if (!coord) return pin;
        return { ...pin, lat: coord.lat, lng: coord.lng, inScope: true };
      }));
    }

    if (fit && scopeCoords.length) {
      fitMapToCoordsRef.current?.(scopeCoords);
    }
  }, [setPins]);

  const rebuildCoordsFromGeocodeAndKmz = useCallback((opts = {}) => {
    const merged = mergeKmzOverridesIntoCoords(
      geocodeCoordsByKeyRef.current,
      projectLocationsRef.current,
      kmzByCodeRef.current,
    );
    publishLocationCoords(merged, opts);
    return merged;
  }, [publishLocationCoords]);

  const { isLoaded, loadError } = useJsApiLoader({
    id: "bt-flow-compare-map",
    googleMapsApiKey: apiKey,
  });

  useEffect(() => {
    if (isLoaded) notifyGoogleGeocoderReady();
  }, [isLoaded]);

  const badgePinLabel = useCallback(
    (pinId) => resolvePinLocDisplay(pinDisplayNames?.[pinId], labels?.[pinId]),
    [pinDisplayNames, labels],
  );

  const locByIndex = useMemo(
    () => buildLocationStreetLookup(projectLocations),
    [projectLocations],
  );

  /**
   * Corridor dashes follow Google driving routes between nearby pins. Directions
   * is a separate call from the map display. There is no geometric fallback:
   * if Directions fails, the grid stays empty until Retry succeeds.
   */
  const roadPinKey = useMemo(() => roadNetworkCacheKey(pins), [pins]);
  const roadPinsRef = useRef(pins);
  roadPinsRef.current = pins;
  const roadLabelsRef = useRef(labels);
  roadLabelsRef.current = labels;
  const locByIndexRef = useRef(locByIndex);
  locByIndexRef.current = locByIndex;
  const [roadGraphState, setRoadGraphState] = useState({
    key: "",
    googleRoutes: null,
    status: "idle",
  });
  const [roadRetry, setRoadRetry] = useState(0);
  const retryRoadNetwork = useCallback(() => {
    clearGoogleDirectionsCache();
    setRoadRetry((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!roadPinKey) {
      setRoadGraphState({ key: "", googleRoutes: null, status: "idle" });
      return undefined;
    }
    if (apiKey && !isLoaded && !loadError) {
      setRoadGraphState((prev) => ({
        key: roadPinKey,
        googleRoutes: prev.key === roadPinKey ? prev.googleRoutes : null,
        status: "loading",
      }));
      return undefined;
    }
    let cancelled = false;
    setRoadGraphState((prev) => ({
      key: roadPinKey,
      googleRoutes: prev.key === roadPinKey ? prev.googleRoutes : null,
      status: "loading",
    }));
    const timer = window.setTimeout(async () => {
      if (!isLoaded || loadError) {
        if (!cancelled) {
          setRoadGraphState({ key: roadPinKey, googleRoutes: null, status: "error" });
        }
        return;
      }
      try {
          const routes = await loadGoogleRoadCorridors(roadPinsRef.current, {
            locByIndex,
            onPartial: (partial) => {
            if (!cancelled) {
              setRoadGraphState({
                key: roadPinKey,
                googleRoutes: partial,
                status: "loading",
              });
            }
          },
        });
        if (!cancelled) {
          setRoadGraphState({
            key: roadPinKey,
            googleRoutes: routes,
            status: "ready",
          });
        }
      } catch {
        if (!cancelled) {
          setRoadGraphState({ key: roadPinKey, googleRoutes: null, status: "error" });
        }
      }
    }, roadRetry ? 0 : 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [roadPinKey, roadRetry, isLoaded, loadError, apiKey, locByIndex]);

  const enrichedRoadPins = useMemo(() => pins.map((pin) => {
    if (!pin || pin.locIndex != null || pin.loc_index != null) return pin;
    const fromLabel = labels?.[pin.id];
    return fromLabel == null || fromLabel === "" ? pin : { ...pin, locIndex: fromLabel };
  }), [pins, labels]);

  /** Axis each ATR's report was written for, so the map never overrules its data. */
  const atrDataAxisByPinId = useMemo(() => {
    const out = {};
    for (const pin of pins) {
      if (pin?.id == null || !pinIsAtrStation(pin, labels)) continue;
      const axis = atrThroughAxisFromFile(pinGeometryFileMap?.[pin.id] || pinFileMap?.[pin.id]);
      if (axis) out[pin.id] = axis;
    }
    return out;
  }, [pins, labels, pinFileMap, pinGeometryFileMap]);

  const googleCorridors = useMemo(() => {
    if (!Array.isArray(roadGraphState.googleRoutes)) return null;
    return corridorsFromGoogleRoutes(enrichedRoadPins, roadGraphState.googleRoutes, {
      locByIndex,
      atrDataAxisByPinId,
    });
  }, [enrichedRoadPins, roadGraphState.googleRoutes, locByIndex, atrDataAxisByPinId]);

  // Street names on the leg tips are geocoded along the road axis. A manual
  // rotate only tilts the drawing, so it must not retarget which leg faces which street.
  const facingHeadings = useMemo(
    () => resolveSchematicHeadings(pins, {
      roadCorridors: googleCorridors,
    }),
    [pins, googleCorridors],
  );
  const facingHeadingKey = useMemo(() => {
    if (roadGraphState.status !== "ready" && roadGraphState.status !== "error") return "";
    return pins
      .map((pin) => `${pin.id}:${Math.round(Number(facingHeadings[pin.id]) || 0)}`)
      .join("|");
  }, [roadGraphState.status, pins, facingHeadings]);
  const facingHeadingsRef = useRef(facingHeadings);
  facingHeadingsRef.current = facingHeadings;
  const googlePairsRef = useRef(googleCorridors?.pairs);
  googlePairsRef.current = googleCorridors?.pairs;
  const [facingRoutes, setFacingRoutes] = useState({ key: "", routes: [] });

  useEffect(() => {
    if (!facingHeadingKey || !isLoaded || !roadPinKey) return undefined;
    let cancelled = false;
    const key = `${roadPinKey}::${facingHeadingKey}`;
    const timer = window.setTimeout(async () => {
      const headingsNow = facingHeadingsRef.current;
      const locNow = locByIndexRef.current;
      const labelsNow = roadLabelsRef.current;
      const enriched = (roadPinsRef.current || []).map((pin) => {
        if (!pin || pin.locIndex != null || pin.loc_index != null) return pin;
        const fromLabel = labelsNow?.[pin.id];
        return fromLabel == null || fromLabel === "" ? pin : { ...pin, locIndex: fromLabel };
      });
      const points = [];
      for (const pin of enriched) {
        if (!pin || pin.id == null) continue;
        const heading = headingsNow?.[pin.id] || 0;
        for (const side of ["north", "east", "south", "west"]) {
          const sample = legStreetSamplePoint(pin, side, 100, heading);
          if (!sample) continue;
          points.push({ key: `${pin.id}:${side}`, lat: sample.lat, lng: sample.lng });
        }
      }
      const names = await reverseGeocodeStreetBatch(points, { googleOnly: true, concurrency: 4 });
      if (cancelled) return;
      const streets = {};
      for (const pin of enriched) {
        if (!pin || pin.id == null) continue;
        streets[pin.id] = {};
        const loc = lookupLocationRow(pin, locNow);
        for (const side of ["north", "east", "south", "west"]) {
          // Name every leg, including one a drive already used, so two facing
          // legs that show the same street can still connect.
          const listed = streetNameForPinApproach(pin, side, locNow);
          streets[pin.id][side] = listed
            || geocodeStreetFitsApproach(names[`${pin.id}:${side}`], loc, side);
        }
      }
      const proposed = pairsFromFacingStreets(enriched, streets, headingsNow);
      if (cancelled) return;
      setFacingRoutes({ key, routes: proposed });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [facingHeadingKey, isLoaded, roadPinKey]);

  const legsWithVolumeByPinId = useMemo(() => {
    const map = new Map();
    for (const pin of pins) {
      if (pin?.id == null) continue;
      const file = pinFileMap?.[pin.id] || null;
      const geometryFile = pinGeometryFileMap?.[pin.id] || file;
      if (!geometryFile) continue;
      map.set(pin.id, new Set(volumeSchematicSides(file, geometryFile)));
    }
    return map;
  }, [pins, pinFileMap, pinGeometryFileMap]);

  // Every class that adds up, over the whole file, so the leg a dash uses does
  // not move when the Flow Type or From/To changes.
  const legFlowByPinId = useMemo(() => {
    const map = new Map();
    for (const pin of pins) {
      if (pin?.id == null) continue;
      const flows = legFlowTotals(pinBalanceFileMap?.[pin.id] || pinFileMap?.[pin.id]);
      if (flows) map.set(pin.id, flows);
    }
    return map;
  }, [pins, pinFileMap, pinBalanceFileMap]);

  const roadCorridors = useMemo(() => {
    const googleList = Array.isArray(roadGraphState.googleRoutes) ? roadGraphState.googleRoutes : [];
    const facingKey = `${roadPinKey}::${facingHeadingKey}`;
    const extra = facingRoutes.key === facingKey ? facingRoutes.routes : [];
    const known = new Set(googleList.map((route) => route?.key).filter(Boolean));
    const merged = [
      ...googleList,
      ...extra.filter((route) => route?.key && !known.has(route.key)),
    ];
    if (!Array.isArray(roadGraphState.googleRoutes) && !extra.length) return null;
    return {
      ...corridorsFromGoogleRoutes(enrichedRoadPins, merged, {
        headingOverrides: extra.length ? facingHeadings : undefined,
        locByIndex,
        legsWithVolumeByPinId,
        atrDataAxisByPinId,
      }),
      status: roadGraphState.status,
    };
  }, [
    atrDataAxisByPinId,
    enrichedRoadPins,
    roadGraphState.googleRoutes,
    roadGraphState.status,
    roadPinKey,
    facingHeadingKey,
    facingRoutes,
    facingHeadings,
    locByIndex,
    legsWithVolumeByPinId,
  ]);

  // Manual rotate is stored on the pin. Iterate and the dash legs stay on the
  // road axis, so spinning the traffic-flow drawing does not retarget a direction.
  const iterateHeadingByPinId = useMemo(() => {
    const googleList = Array.isArray(roadGraphState.googleRoutes) ? roadGraphState.googleRoutes : [];
    const unrotated = googleList.length
      ? corridorsFromGoogleRoutes(enrichedRoadPins, googleList, { locByIndex, atrDataAxisByPinId })
      : null;
    return resolveSchematicHeadings(pins, { roadCorridors: unrotated });
  }, [pins, enrichedRoadPins, roadGraphState.googleRoutes, locByIndex, atrDataAxisByPinId]);

  // Which leg a dash uses stays on the road axis. Manual rotate tilts the
  // drawing and does not move the connection onto another direction.
  const corridorPairs = useMemo(() => {
    if (pins.length < 2) return [];
    const enriched = pins.map((pin) => {
      if (!pin || pin.locIndex != null || pin.loc_index != null) return pin;
      const fromLabel = labels?.[pin.id];
      if (fromLabel == null || fromLabel === "") return pin;
      return { ...pin, locIndex: fromLabel };
    });
    return resolveCorridorPairSides(
      effectiveCorridorNeighborPairs(enriched, {
        locByIndex,
        corridorOverrides,
        labels,
        pairs: roadCorridors?.pairs || [],
      }),
      enriched,
      iterateHeadingByPinId,
      { legsWithVolumeByPinId, legFlowByPinId },
    );
  }, [
    pins,
    labels,
    locByIndex,
    corridorOverrides,
    roadCorridors,
    iterateHeadingByPinId,
    legsWithVolumeByPinId,
    legFlowByPinId,
  ]);

  // Edit Connections runs in the parent, so it needs the same pairs drawn here
  // (road network + overrides) — geometric guesses mark different legs occupied.
  useEffect(() => {
    onCorridorPairsChange?.(corridorPairs);
  }, [corridorPairs, onCorridorPairsChange]);

  // corridorPairs already uses the unrotated road axis, so Iterate gets the
  // same legs the Grid View and Global View draw.
  useEffect(() => {
    onIterateCorridorPairsChange?.(corridorPairs);
  }, [corridorPairs, onIterateCorridorPairsChange]);

  const badges = useMemo(() => {
    if (pins.length < 2) return [];
    return computeMapComparisonBadges(pins, cells, nodeSlots, labels, {
      locByIndex,
      pairs: corridorPairs,
    });
  }, [pins, cells, nodeSlots, labels, locByIndex, corridorPairs]);

  const comparisonsByPinId = useMemo(() => {
    const byPin = {};
    for (const pin of pins) {
      byPin[pin.id] = groupPinComparisonsByPartner(badges, pin.id, badgePinLabel);
    }
    return byPin;
  }, [pins, badges, badgePinLabel]);

  const badgesOverlayKey = useMemo(
    () => badges.map((b) => `${b.id}:${b.boundLabel || ""}:${b.cmp.text}:${b.stackIndex ?? 0}`).join("|"),
    [badges],
  );

  const refreshOverlays = useCallback((mapInstance) => {
    // A fit is already moving the camera. resize/panTo here restarts that
    // zoom, which is the lag when many pins appear at once.
    if (cameraLockListenerRef.current) return;
    refreshGoogleMapOverlays(mapInstance, { gestureActive: mapGestureRef.current });
  }, []);

  const addPin = useCallback((lat, lng, options = {}) => {
    onAddPin?.(lat, lng, { ...options, inScope: options.inScope !== false });
    window.requestAnimationFrame(() => refreshOverlays(map));
    window.setTimeout(() => refreshOverlays(map), 50);
  }, [onAddPin, map, refreshOverlays]);

  const syncViewportState = useCallback((mapInstance) => {
    if (!mapInstance) return;
    const mc = mapInstance.getCenter();
    const mz = mapInstance.getZoom();
    if (mc) {
      const lat = mc.lat();
      const lng = mc.lng();
      setCenter((prev) =>
        Math.abs(prev.lat - lat) < 1e-8 && Math.abs(prev.lng - lng) < 1e-8
          ? prev
          : { lat, lng },
      );
    }
    if (mz != null) setZoom((prev) => (prev === mz ? prev : mz));
  }, []);

  const triggerMapResize = useCallback((mapInstance) => {
    // Recenter after resize so tiles refill. Skip during pan/zoom — resize +
    // panTo mid-gesture makes OverlayView pins and info boxes flicker.
    // Also skip panTo while a fit is moving the camera: getCenter() is still
    // the default view, and panTo cancels the jump onto the pins.
    refreshGoogleMapOverlays(mapInstance, {
      gestureActive: mapGestureRef.current,
      skipPan: Boolean(cameraLockListenerRef.current),
    });
  }, []);

  const handlePinInteractionStart = useCallback(() => {
    pinInteractionRef.current = true;
    suppressMapClickRef.current = true;
    map?.setOptions({ draggable: false, gestureHandling: "none" });
  }, [map]);

  const handlePinInteractionEnd = useCallback(() => {
    window.setTimeout(() => {
      pinInteractionRef.current = false;
      suppressMapClickRef.current = false;
      map?.setOptions({ draggable: true, gestureHandling: "greedy" });
    }, 150);
  }, [map]);

  const onPickArrow = useCallback((pinId, arrowId) => {
    const samePin = selectedArrowPinIdRef.current === pinId;
    selectedArrowPinIdRef.current = pinId;
    setSelectedArrowPinId(pinId);
    setSelectedArrowIds((prev) => {
      const next = samePin ? new Set(prev) : new Set();
      if (next.has(arrowId)) next.delete(arrowId);
      else next.add(arrowId);
      return next;
    });
    setBounceArrowId(arrowId);
  }, []);

  const clearArrowSelection = useCallback(() => {
    selectedArrowPinIdRef.current = null;
    setSelectedArrowPinId(null);
    setSelectedArrowIds(new Set());
    setBounceArrowId(null);
  }, []);

  useEffect(() => {
    if (!bounceArrowId) return undefined;
    const t = window.setTimeout(() => setBounceArrowId(null), 1500);
    return () => window.clearTimeout(t);
  }, [bounceArrowId]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (gridModalPinId) return;
      const tag = String(e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;
      if (!selectedArrowIds.size) return;
      e.preventDefault();
      clearArrowSelection();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [gridModalPinId, selectedArrowIds, clearArrowSelection]);

  // Leaving map ↔ grid closes side panels (exact map / traffic flow) and clears arrow pick.
  useEffect(() => {
    setGridModalPinId(null);
    setGridModalBoundApproach(null);
    clearArrowSelection();
  }, [viewMode, clearArrowSelection]);

  // Keep map and grid viewports aligned when switching between them.
  useEffect(() => {
    const prev = prevViewModeRef.current;
    if (prev === viewMode) return;
    prevViewModeRef.current = viewMode;

    if (viewMode !== "map") {
      const mapInstance = mapRef.current;
      if (!mapViewportReadyRef.current || !mapInstance) {
        setMapSyncRequest(null);
        return;
      }
      triggerMapResize(mapInstance);
      syncViewportState(mapInstance);
      const bounds = normalizeLatLngBounds(mapInstance?.getBounds?.());
      if (bounds) {
        setMapSyncRequest({ token: Date.now(), bounds });
      }
      return;
    }

    mapViewportReadyRef.current = false;
    setMapSyncRequest(null);
    const cam = gridCameraRef.current?.getCameraState?.();
    if (!cam) return;
    const bounds = mapBoundsForGridView(cam);
    const applyMapSync = () => {
      const mapInstance = mapRef.current;
      if (!mapInstance) return;
      triggerMapResize(mapInstance);
      if (bounds) {
        fitMapToLatLngBoundsRef.current?.(bounds, { fromViewSync: true });
      }
    };
    window.requestAnimationFrame(applyMapSync);
    window.setTimeout(applyMapSync, 120);
  }, [viewMode, triggerMapResize, syncViewportState]);

  const handleMapLoad = useCallback((mapInstance) => {
    mapRef.current = mapInstance;
    setMap(mapInstance);
    mapListenersRef.current.forEach((l) => l.remove());
    mapListenersRef.current = [];

    // Keep overview map on simple raster pan/zoom (no vector heading) — easier to drag.
    mapInstance.setOptions({
      draggable: true,
      gestureHandling: "greedy",
      headingInteractionEnabled: false,
      tiltInteractionEnabled: false,
      rotateControl: false,
    });

    const dragStart = mapInstance.addListener("dragstart", () => {
      mapGestureRef.current = true;
      suppressMapClickRef.current = true;
    });
    const dragEnd = mapInstance.addListener("dragend", () => {
      mapGestureRef.current = false;
      window.setTimeout(() => {
        if (!pinInteractionRef.current) suppressMapClickRef.current = false;
      }, 200);
    });
    const syncStreetViewVisible = () => {
      const sv = mapInstance.getStreetView?.();
      const visible = Boolean(sv?.getVisible?.());
      // Tear down sidebar live preview BEFORE main pegman paints (avoids black SV).
      if (visible) hideSidebarStreetPreview();
      setStreetViewOpen(visible);
      if (visible) {
        const pos = sv?.getPosition?.();
        if (pos && typeof pos.lat === "function") {
          setStreetViewPos({ lat: pos.lat(), lng: pos.lng() });
        }
        // Wait for React to unmount PinStreetPreview, then force tiles to paint.
        window.setTimeout(() => {
          try {
            window.google?.maps?.event?.trigger(sv, "resize");
            window.google?.maps?.event?.trigger(mapInstance, "resize");
          } catch {
            // ignore
          }
        }, 80);
      } else {
        setStreetViewPos(null);
      }
    };
    syncStreetViewVisible();
    const streetView = mapInstance.getStreetView?.();
    const streetViewVisible = streetView
      ? streetView.addListener("visible_changed", syncStreetViewVisible)
      : null;
    // Keep Street View mini-map position in sync while pegman moves.
    const streetViewMoved = streetView
      ? streetView.addListener("position_changed", () => {
          if (!streetView.getVisible?.()) return;
          const pos = streetView.getPosition?.();
          if (pos && typeof pos.lat === "function") {
            setStreetViewPos({ lat: pos.lat(), lng: pos.lng() });
          }
        })
      : null;

    // Zoom is synced on idle. Updating React `zoom` on every zoom_changed tick
    // re-applies the GoogleMap zoom prop mid-gesture and blanks the tiles.
    // Do not refresh OverlayViews on tilesloaded — that fires during pan as
    // new tiles arrive and makes pins / info boxes jump then snap back.

    mapListenersRef.current = [
      dragStart,
      dragEnd,
      ...(streetViewVisible ? [streetViewVisible] : []),
      ...(streetViewMoved ? [streetViewMoved] : []),
    ];

    const runResize = () => triggerMapResize(mapInstance);
    runResize();
    window.requestAnimationFrame(runResize);
    window.setTimeout(runResize, 50);
    window.setTimeout(runResize, 200);
    window.setTimeout(runResize, 500);

    const pending = pendingFitCoordsRef.current;
    if (pending?.length) {
      window.requestAnimationFrame(() => fitMapToCoordsRef.current?.(pending));
      window.setTimeout(() => fitMapToCoordsRef.current?.(pending), 120);
    } else {
      // Hydrated pins can sit at DEFAULT_MAP_CENTER until locations fetch fits —
      // snap the camera to them as soon as the map exists.
      const pinCoords = (pinsRef.current || [])
        .filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
        .map((p) => ({ lat: p.lat, lng: p.lng }));
      if (pinCoords.length) {
        window.requestAnimationFrame(() => fitMapToCoordsRef.current?.(pinCoords));
        window.setTimeout(() => fitMapToCoordsRef.current?.(pinCoords), 120);
      }
    }
  }, [triggerMapResize]);

  const handleMapIdle = useCallback(() => {
    if (viewModeRef.current === "map") mapViewportReadyRef.current = true;
    // Do not copy camera into React `center`/`zoom` here. GoogleMap would
    // panTo/setZoom those props and OverlayViews flicker after every pan.
  }, []);

  const navigateMapTo = useCallback((lat, lng, nextZoom = 16) => {
    const nextCenter = { lat, lng };
    setCenter(nextCenter);
    setZoom(nextZoom);
    // setCenter jumps. panTo would animate from the default view and can
    // be locked before a far project (Florida, and the like) is on screen.
    mapRef.current?.setCenter(nextCenter);
    mapRef.current?.setZoom(nextZoom);
  }, []);

  const mapHasViewport = useCallback((mapInstance) => {
    const el = mapInstance?.getDiv?.() || mapContainerRef.current;
    if (!el || typeof el.clientWidth !== "number") return false;
    return mapViewportCanFrame(el.clientWidth, el.clientHeight, FIT_BOUNDS_PADDING);
  }, []);

  const syncSettledCamera = useCallback((mapInstance) => {
    const mc = mapInstance.getCenter?.();
    const mz = mapInstance.getZoom?.();
    if (mc && typeof mc.lat === "function") {
      const lat = mc.lat();
      const lng = mc.lng();
      setCenter((prev) => (centerMatches(prev, lat, lng) ? prev : { lat, lng }));
    }
    if (mz != null) setZoom((prev) => (prev === mz ? prev : mz));
    window.google?.maps?.event?.trigger(mapInstance, "resize");
  }, []);

  // One move onto the pins. fitBounds zooms in and then back out, and a
  // later setZoom(minZoom) does that again when many locations are spread out.
  const placeAndWatch = useCallback((mapInstance, coords, { minZoom = null } = {}) => {
    const plan = coordFocusPlan(coords);
    if (!plan || !mapInstance?.addListener) return;
    // A just-opened map can report a world bounds that contains every pin
    // while the camera is still on the default view. That is not a frame.
    if (mapFramesLocations(mapInstance.getBounds?.(), plan)) {
      if (!cameraLockListenerRef.current) syncSettledCamera(mapInstance);
      return;
    }
    const viewport = mapInstance.getDiv?.() || mapContainerRef.current;
    const focusKey = `${plan.points.map((p) => `${Math.round(p.lat * 1e5)},${Math.round(p.lng * 1e5)}`).join(";")}@${viewport?.clientWidth}x${viewport?.clientHeight}`;
    // The open path fits twice (frame + a short timeout). Restarting the
    // same fit is the zoom-in then zoom-out.
    if (cameraLockListenerRef.current && cameraLockKeyRef.current === focusKey) return;
    cameraLockKeyRef.current = focusKey;
    cameraLockListenerRef.current?.remove?.();
    const token = ++cameraLockRef.current;

    const jump = (center, zoom) => {
      if (typeof mapInstance.moveCamera === "function") {
        mapInstance.moveCamera({ center, zoom });
        return;
      }
      mapInstance.setCenter(center);
      mapInstance.setZoom(zoom);
    };

    const place = (zoomNudge = 0) => {
      const center = { lat: plan.lat, lng: plan.lng };
      if (plan.direct) {
        const zoom = plan.points.length === 1
          ? INTERSECTION_ZOOM
          : (minZoom ?? ALL_LOCATIONS_MIN_ZOOM);
        jump(center, zoom);
        return;
      }
      const fitZoom = fittedZoom({
        latSpan: plan.latSpan,
        lngSpan: plan.lngSpan,
        centerLat: plan.lat,
        width: viewport?.clientWidth ?? 0,
        height: viewport?.clientHeight ?? 0,
        padding: FIT_BOUNDS_PADDING,
      });
      // Floor and frame in this same jump. A post-fit setZoom would crop
      // the outer pins, then the next fit would zoom back out.
      const framed = frameLocationsZoom(fitZoom, minZoom);
      if (framed == null) {
        const bounds = new window.google.maps.LatLngBounds();
        plan.points.forEach((point) => bounds.extend({ lat: point.lat, lng: point.lng }));
        mapInstance.setCenter(center);
        mapInstance.fitBounds(bounds, FIT_BOUNDS_PADDING);
        return;
      }
      jump(center, Math.max(0, framed + zoomNudge));
    };

    place();
    let tries = 0;
    let refit = false;
    const finish = () => {
      listener.remove();
      if (cameraLockListenerRef.current === listener) cameraLockListenerRef.current = null;
      syncSettledCamera(mapInstance);
    };

    const listener = mapInstance.addListener("idle", () => {
      if (token !== cameraLockRef.current) {
        listener.remove();
        return;
      }
      tries += 1;
      if (mapFramesLocations(mapInstance.getBounds?.(), plan)) {
        finish();
        return;
      }
      // The first idle can be the jump, before the new zoom is in bounds.
      if (!refit && tries < 3) return;
      if (refit || tries >= 5) {
        finish();
        return;
      }
      refit = true;
      place(-1);
    });
    cameraLockListenerRef.current = listener;
  }, [syncSettledCamera]);

  const fitMapToCoords = useCallback((coords) => {
    const points = Array.isArray(coords) ? coords.filter(Boolean) : [];
    if (!points.length) return;
    if (!mapRef.current || !window.google?.maps) {
      pendingFitCoordsRef.current = points;
      return;
    }
    if (!mapHasViewport(mapRef.current)) {
      pendingFitCoordsRef.current = points;
      return;
    }
    pendingFitCoordsRef.current = null;
    placeAndWatch(mapRef.current, points, { minZoom: ALL_LOCATIONS_MIN_ZOOM });
  }, [mapHasViewport, placeAndWatch]);

  const fitMapToLatLngBounds = useCallback((box, { fromViewSync = false } = {}) => {
    const bounds = normalizeLatLngBounds(box);
    if (!bounds) return;
    if (!mapRef.current || !window.google?.maps) return;
    if (!mapHasViewport(mapRef.current)) return;
    placeAndWatch(mapRef.current, [
      { lat: bounds.north, lng: bounds.west },
      { lat: bounds.north, lng: bounds.east },
      { lat: bounds.south, lng: bounds.west },
      { lat: bounds.south, lng: bounds.east },
    ], { minZoom: fromViewSync ? null : ALL_LOCATIONS_MIN_ZOOM });
  }, [mapHasViewport, placeAndWatch]);

  useEffect(() => {
    fitMapToCoordsRef.current = fitMapToCoords;
    fitMapToLatLngBoundsRef.current = fitMapToLatLngBounds;
    navigateMapToRef.current = navigateMapTo;
  }, [fitMapToCoords, fitMapToLatLngBounds, navigateMapTo]);

  const resolveCoordForKey = useCallback((key) => {
    const map = locationCoordsByKeyRef.current;
    if (!key || key === ALL_LOCATIONS_KEY) return null;
    return map[key]
      || map[normalizeLocIndex(key)]
      || map[String(parseInt(key, 10))]
      || map[String(key).padStart(3, "0")]
      || null;
  }, []);

  const locationCodeForKey = useCallback((key) => {
    const loc = projectLocations.find((row) => locationRowKey(row) === key);
    return normalizeLocIndex(loc?.loc_index) || normalizeLocIndex(key) || key;
  }, [projectLocations]);

  /**
   * Pin owned by a location key. Pins already bound to another location never
   * match, so two sites geocoded to the same spot (001 / 002) keep separate pins;
   * an untagged manual pin is adopted when its code is the location code.
   */
  const findPinForLocationKey = useCallback((key, pinList, labelMap) => {
    const code = locationCodeForKey(key);
    return pinList.find((pin) => (
      pin.locationKey
        ? pin.locationKey === key
        : normalizeLocIndex(labelMap[pin.id]) === code
    )) || null;
  }, [locationCodeForKey]);

  /** Open one location pin; close any open info box that would overlap it. */
  const openLocationInfoBox = useCallback((pinId, pinList) => {
    if (iterateMode) return;
    setOpenPinIds((prev) => openPinIdsWithoutOverlap(prev, pinId, pinList, mapRef.current));
  }, [iterateMode]);

  const autoPinForLocation = useCallback((key) => {
    if (!key || key === ALL_LOCATIONS_KEY) return;
    const coord = resolveCoordForKey(key);
    if (!coord) return;

    const existing = findPinForLocationKey(key, pins, labels);
    if (existing) {
      setPins((prev) => prev.map((pin) => (
        pin.id === existing.id
          ? { ...pin, lat: coord.lat, lng: coord.lng, inScope: true, locationKey: key }
          : pin
      )));
      pendingAutoPinKeyRef.current = null;
      openLocationInfoBox(existing.id, pins);
      return;
    }
    // Info box opens once the new pin lands in state (see effect below).
    pendingAutoPinKeyRef.current = key;
    addPin(coord.lat, coord.lng, { code: locationCodeForKey(key), locationKey: key });
  }, [
    resolveCoordForKey,
    findPinForLocationKey,
    locationCodeForKey,
    openLocationInfoBox,
    addPin,
    pins,
    labels,
    setPins,
  ]);

  const autoPinLocationKeys = useCallback((keys) => {
    const keySet = keys instanceof Set ? keys : new Set(keys || []);
    if (!keySet.size) return;

    const pinned = new Set(pins.map((pin) => pin.locationKey).filter(Boolean));
    const manualCodes = new Set(
      pins
        .filter((pin) => !pin.locationKey)
        .map((pin) => normalizeLocIndex(labels[pin.id]))
        .filter(Boolean),
    );

    projectLocationsRef.current.forEach((loc) => {
      const key = locationRowKey(loc);
      if (!key || !keySet.has(key) || pinned.has(key)) return;
      const coord = resolveCoordForKey(key);
      if (!coord) return;
      const code = locationCodeForKey(key);
      if (manualCodes.has(code)) return;
      pinned.add(key);
      addPin(coord.lat, coord.lng, { code, locationKey: key });
    });
  }, [pins, labels, projectLocations, resolveCoordForKey, locationCodeForKey, addPin]);

  const autoPinAllLocations = useCallback(() => {
    const keys = projectLocations
      .filter((loc) => {
        const atrRow = isAtrLocIndex(loc?.loc_index)
          || String(loc?.pin_study || "").toUpperCase() === "ATR";
        return atrStudy ? atrRow : !atrRow;
      })
      .map((loc) => locationRowKey(loc))
      .filter(Boolean);
    autoPinLocationKeys(keys);
  }, [atrStudy, projectLocations, autoPinLocationKeys]);

  useEffect(() => {
    const key = pendingAutoPinKeyRef.current;
    if (!key) return;
    const target = findPinForLocationKey(key, pins, labels);
    if (!target) return;
    pendingAutoPinKeyRef.current = null;
    openLocationInfoBox(target.id, pins);
  }, [pins, labels, findPinForLocationKey, openLocationInfoBox]);

  const handleKmzFile = useCallback(async (file) => {
    if (!file || !projectId) return;
    const overlay = Boolean(atrStudy);
    setKmzStatus("");
    const picked = validateKmzPick(file, projectId, { matchProjectId: !overlay });
    if (picked.error || !picked.file) {
      setKmzStatus(picked.error || "Could not read TMC KMZ.");
      return;
    }
    if (picked.warning) setKmzStatus(picked.warning);
    setKmzBusy(true);
    try {
      if (overlay) {
        projectLocationsGen.current += 1;
        await plotOverlayTmcKmz(picked.file, {
          projectId,
          pins: pinsRef.current,
          labels,
          addPin,
          onRemovePin,
          setOpenPinIds,
          onTmcDataProjectChange,
          setKmzStatus,
          fitMap: fitMapToCoordsRef.current,
          warning: picked.warning || "",
        });
        return;
      }

      const kmzProjectId = projectId;
      const result = await uploadAndPlotKmz(picked.file, kmzProjectId, { matchProjectId: true });
      if (!result.ok) {
        setKmzStatus(result.error || "Could not upload KMZ.");
        return;
      }

      const fileIndexes = Array.isArray(fileLocIndexes) ? fileLocIndexes : [];
      const locations = mergeProjectLocations(result.locations || [], fileIndexes);
      if (!hasTmcPinCoords(locations)) {
        setKmzStatus(
          "The file uploaded, but no TMC pin coordinates were found. Check that the KMZ has TMC-### placemarks.",
        );
        return;
      }
      const replacedIds = new Set(kmzStudyPinIds(pinsRef.current, labels, "tmc"));
      removePinsById([...replacedIds], setOpenPinIds, onRemovePin);
      const remainingPins = (pinsRef.current || []).filter((pin) => !replacedIds.has(pin.id));
      const tmcPins = tmcPinsFromKmzLocations(locations, remainingPins, labels);

      // Drop an in-flight locations fetch so it cannot wipe these TMC pins.
      projectLocationsGen.current += 1;
      projectLocationsRef.current = locations;
      setProjectLocations(locations);

      const coordsByKey = {};
      kmzByCodeRef.current = {};
      const matchedKeys = new Set();
      for (const loc of locations) {
        if (isAtrLocIndex(loc?.loc_index)) continue;
        const rowKey = locationRowKey(loc);
        const code = normalizeLocIndex(loc?.loc_index);
        const lat = Number(loc.lat);
        const lng = Number(loc.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const coord = { lat, lng };
        if (rowKey) {
          coordsByKey[rowKey] = coord;
          matchedKeys.add(rowKey);
        }
        if (code) {
          coordsByKey[code] = coord;
          kmzByCodeRef.current[code] = coord;
        }
      }
      geocodeCoordsByKeyRef.current = {
        ...geocodeCoordsByKeyRef.current,
        ...coordsByKey,
      };

      rebuildCoordsFromGeocodeAndKmz({ fit: true, updatePins: true });
      for (const pin of tmcPins) {
        addPin(pin.lat, pin.lng, { code: pin.code, locationKey: pin.locationKey });
      }
      const saved = `KMZ saved to database (${matchedKeys.size} location${matchedKeys.size === 1 ? "" : "s"}).`;
      setKmzStatus(picked.warning ? `${picked.warning} ${saved}` : saved);

      setLocationsError("");
      setSelectedLocationKey(ALL_LOCATIONS_KEY);
    } catch (err) {
      setKmzStatus(err?.message || "Could not upload KMZ/KML.");
    } finally {
      setKmzBusy(false);
    }
  }, [
    projectId,
    atrStudy,
    onTmcDataProjectChange,
    fileLocIndexes,
    labels,
    addPin,
    onRemovePin,
    rebuildCoordsFromGeocodeAndKmz,
  ]);

  const handleAtrKmzFile = useCallback(async (file) => {
    if (!file) return;
    setAtrKmzStatus("");
    const picked = pickAtrKmz(file, projectId, atrStudy);
    if (picked.error || !picked.file) {
      setAtrKmzStatus(picked.error || "Could not read ATR KMZ.");
      return;
    }
    if (picked.warning) setAtrKmzStatus(picked.warning);
    setAtrKmzBusy(true);
    try {
      const placemarks = await parseKmzOrKmlFile(picked.file);
      const atrPins = atrPinsFromPlacemarks(placemarks);
      if (!atrPins.length) {
        setAtrKmzStatus("No point placemarks in that ATR KMZ. TMC pins were left as they are.");
        return;
      }

      const replacedIds = new Set(kmzStudyPinIds(pins, labels, "atr"));
      removePinsById([...replacedIds], setOpenPinIds, onRemovePin);

      for (const pin of atrPins) {
        addPin(pin.lat, pin.lng, { code: pin.code, locationKey: pin.locationKey });
      }
      if (atrStudy) setLocationsError("");
      const atrProjectId = atrProjectIdFromKmzName(picked.file.name, projectId);
      onAtrDataProjectChange?.(atrProjectId);
      const countLabel = `${atrPins.length} pin${atrPins.length === 1 ? "" : "s"}`;
      // Main ATR KMZ is saved. Overlay ATR on a TMC study is map-only.
      const saveError = atrStudy ? await saveAtrPins(picked.file, projectId) : "";
      const savedNote = atrStudy
        ? (saveError ? ` Not saved to the database: ${saveError}` : " Saved to the database.")
        : " Not saved to the database.";
      const done = atrProjectId || atrStudy
        ? `ATR pins (${countLabel}). Volume is read from project ${atrProjectId || projectId}.${savedNote}`
        : `ATR pins (${countLabel}). The file name has no project ID, so ALG volume cannot be loaded.${savedNote}`;
      setAtrKmzStatus(picked.warning ? `${picked.warning} ${done}` : done);

      const tmcCoords = pins
        .filter((pin) => !replacedIds.has(pin.id))
        .map((pin) => ({ lat: pin.lat, lng: pin.lng }))
        .filter((pt) => Number.isFinite(pt.lat) && Number.isFinite(pt.lng));
      const fitCoords = [
        ...tmcCoords,
        ...atrPins.map((pin) => ({ lat: pin.lat, lng: pin.lng })),
      ];
      if (fitCoords.length) fitMapToCoordsRef.current?.(fitCoords);
    } catch (err) {
      setAtrKmzStatus(err?.message || "Could not read ATR KMZ/KML.");
    } finally {
      setAtrKmzBusy(false);
    }
  }, [pins, labels, addPin, onRemovePin, onAtrDataProjectChange, atrStudy, projectId]);

  const requestTmcKmzConfirm = useCallback((file) => {
    if (!file) return;
    setKmzStatus("");
    const picked = validateKmzPick(file, projectId, { matchProjectId: false });
    if (picked.error || !picked.file) {
      setKmzStatus(picked.error || "Could not read TMC KMZ.");
      return;
    }
    setPendingOverlayKmz({ variant: "tmc", file: picked.file });
  }, [projectId]);

  const requestAtrKmzConfirm = useCallback((file) => {
    if (!file) return;
    setAtrKmzStatus("");
    const picked = pickAtrKmz(file, projectId, false);
    if (picked.error || !picked.file) {
      setAtrKmzStatus(picked.error || "Could not read ATR KMZ.");
      return;
    }
    setPendingOverlayKmz({ variant: "atr", file: picked.file });
  }, [projectId]);

  const dismissOverlayKmzConfirm = useCallback(() => {
    setPendingOverlayKmz(null);
  }, []);

  const confirmOverlayKmz = useCallback(() => {
    const pending = pendingOverlayKmz;
    setPendingOverlayKmz(null);
    if (!pending?.file) return;
    if (pending.variant === "atr") {
      void handleAtrKmzFile(pending.file);
      return;
    }
    void handleKmzFile(pending.file);
  }, [pendingOverlayKmz, handleAtrKmzFile, handleKmzFile]);

  const showAtrKmzGate = atrStudy
    && projectLocationsChecked
    && !hasAtrPinCoords(projectLocations)
    && !pins.some((pin) => pinIsAtrStation(pin, labels));

  useEffect(() => {
    const pid = String(projectId || "").trim();
    if (!pid || !isLoaded) return undefined;

    const gen = projectLocationsGen.current + 1;
    projectLocationsGen.current = gen;
    let cancelled = false;
    locationCoordsByKeyRef.current = {};
    geocodeCoordsByKeyRef.current = {};
    kmzByCodeRef.current = {};
    pendingAutoPinAllRef.current = false;
    setKmzStatus("");
    setAtrKmzStatus("");
    setPendingOverlayKmz(null);
    const fileIndexes = Array.isArray(fileLocIndexesRef.current) ? fileLocIndexesRef.current : [];

    (async () => {
      try {
        setLocationsError("");
        const payload = await fetchProjectLocationsCached(pid);
        if (cancelled || gen !== projectLocationsGen.current) return;

        const apiLocations = Array.isArray(payload?.locations) ? payload.locations : [];
        const locations = mergeProjectLocations(apiLocations, fileIndexes);
        setProjectLocations(locations);
        setProjectLocationsChecked(true);
        if (!locations.length) {
          locationCoordsByKeyRef.current = {};
          geocodeCoordsByKeyRef.current = {};
          pendingFitCoordsRef.current = null;
          setSelectedLocationKey(PICK_LOCATION_KEY);
          setLocationsError("No project locations found. Upload a KMZ map or Locations List for this project first.");
          return;
        }

        const coordsByKey = {};
        const toGeocode = [];

        for (const loc of locations) {
          const rowKey = locationRowKey(loc);
          if (!rowKey) continue;
          if (loc.lat == null || loc.lng == null || loc.lat === "" || loc.lng === "") {
            toGeocode.push(loc);
            continue;
          }
          const lat = Number(loc.lat);
          const lng = Number(loc.lng);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            const coord = { lat, lng };
            coordsByKey[rowKey] = coord;
            const norm = normalizeLocIndex(loc.loc_index);
            if (norm) coordsByKey[norm] = coord;
          } else {
            toGeocode.push(loc);
          }
        }

        if (toGeocode.length) {
          if (!window.google?.maps?.Geocoder) {
            if (!Object.keys(coordsByKey).length) {
              setLocationsError("Google Maps geocoder is unavailable — cannot auto-locate sites.");
              setSelectedLocationKey(PICK_LOCATION_KEY);
              return;
            }
          } else {
            const geocoder = new window.google.maps.Geocoder();
            await Promise.all(
              toGeocode.map((loc) => new Promise((resolve) => {
                const rowKey = locationRowKey(loc);
                const query = String(buildGeocodeQuery(loc) || loc.geocode_query || loc.address_label || "").trim();
                if (!rowKey || !query) {
                  resolve();
                  return;
                }
                geocoder.geocode({ address: query }, (results, status) => {
                  if (status === "OK" && results?.[0]?.geometry?.location) {
                    const point = results[0].geometry.location;
                    const coord = { lat: point.lat(), lng: point.lng() };
                    coordsByKey[rowKey] = coord;
                    const norm = normalizeLocIndex(loc.loc_index);
                    if (norm) coordsByKey[norm] = coord;
                  }
                  resolve();
                });
              })),
            );
          }
        }

        if (cancelled || gen !== projectLocationsGen.current) return;
        geocodeCoordsByKeyRef.current = coordsByKey;
        const merged = mergeKmzOverridesIntoCoords(
          coordsByKey,
          locations,
          kmzByCodeRef.current,
        );
        locationCoordsByKeyRef.current = merged;
        const scopeCoords = locations
          .map((loc) => merged[locationRowKey(loc)])
          .filter(Boolean);
        // Only skip KMZ/list auto-pin when hydrated pins are actually present.
        const savedPinCoords = (pinsRef.current || [])
          .filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
          .map((p) => ({ lat: p.lat, lng: p.lng }));
        if (!scopeCoords.length) {
          // ATR stations come from the KMZ, not the Locations List. A "Loc 001"
          // placeholder is not an address — do not ask Google, and do not
          // replace plotted KMZ pins with that error.
          if (savedPinCoords.length) {
            setSelectedLocationKey(ALL_LOCATIONS_KEY);
            pendingAutoPinAllRef.current = false;
            pendingFitCoordsRef.current = savedPinCoords;
            fitMapToCoordsRef.current?.(savedPinCoords);
            return;
          }
          if (atrStudy) {
            setSelectedLocationKey(PICK_LOCATION_KEY);
            return;
          }
          setLocationsError("Could not geocode any locations — check street/city data in the Locations List.");
          setSelectedLocationKey(PICK_LOCATION_KEY);
          return;
        }
        const skipAuto = Boolean(skipAutoPinAllRef.current && savedPinCoords.length);
        if (skipAuto) {
          setSelectedLocationKey(ALL_LOCATIONS_KEY);
          pendingAutoPinAllRef.current = false;
          // Queue pending fit in case the GoogleMap instance is not ready yet.
          pendingFitCoordsRef.current = savedPinCoords;
          fitMapToCoordsRef.current?.(savedPinCoords);
        } else {
          // Place pins whenever we have coordinates — including Locations List
          // rows that were just geocoded (loc.lat/lng may still be empty, so
          // hasKmzPinCoords alone is not enough and left the map empty).
          if (hasKmzPinCoords(locations)) {
            setKmzStatus("Saved KMZ pin coordinates loaded for this project.");
          }
          setSelectedLocationKey(ALL_LOCATIONS_KEY);
          pendingAutoPinAllRef.current = true;
          hydratedFitDoneRef.current = false;
          pendingFitCoordsRef.current = scopeCoords;
          fitMapToCoordsRef.current?.(scopeCoords);
        }
      } catch (err) {
        if (!cancelled) {
          locationCoordsByKeyRef.current = {};
          geocodeCoordsByKeyRef.current = {};
          pendingFitCoordsRef.current = null;
          pendingAutoPinAllRef.current = false;
          setProjectLocations([]);
          setProjectLocationsChecked(true);
          setSelectedLocationKey(PICK_LOCATION_KEY);
          const detail = err?.response?.data?.detail || err?.message || "Failed to load project locations.";
          setLocationsError(
            err?.response?.status === 401
              ? "Session expired in this tab — close it and reopen All Flow from Analytics."
              : String(detail),
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // File indexes merge in a separate effect so a later TMC file list cannot
    // re-fetch and wipe pins that a KMZ upload just plotted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, isLoaded]);

  useEffect(() => {
    const fileIndexes = Array.isArray(fileLocIndexes) ? fileLocIndexes : [];
    if (!fileIndexes.length) return;
    setProjectLocations((prev) => {
      if (!prev.length) return prev;
      return mergeProjectLocations(prev, fileIndexes);
    });
  }, [fileLocIndexes.join("|")]);

  useEffect(() => {
    if (!pendingAutoPinAllRef.current) return;
    if (selectedLocationKey !== ALL_LOCATIONS_KEY) return;
    if (!projectLocations.length) return;
    const hasCoords = projectLocations.some((loc) => resolveCoordForKey(locationRowKey(loc)));
    if (!hasCoords) return;

    pendingAutoPinAllRef.current = false;
    window.requestAnimationFrame(() => autoPinAllLocations());
  }, [
    selectedLocationKey,
    projectLocations,
    resolveCoordForKey,
    autoPinAllLocations,
  ]);

  // Hydrated reopen: pins exist off-screen at DEFAULT_MAP_CENTER until fit runs.
  // Retry fit once the map instance is ready (locations fetch may finish first).
  useEffect(() => {
    if (!skipAutoPinAll || !map) return;
    const coords = (pins || [])
      .filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
      .map((p) => ({ lat: p.lat, lng: p.lng }));
    if (!coords.length) {
      // Flag said "hydrated" but no pins — fall back to KMZ auto-pin.
      if (
        selectedLocationKey === ALL_LOCATIONS_KEY
        && projectLocations.length
        && projectLocations.some((loc) => resolveCoordForKey(locationRowKey(loc)))
      ) {
        window.requestAnimationFrame(() => autoPinAllLocations());
      }
      return;
    }
    if (hydratedFitDoneRef.current) return;
    hydratedFitDoneRef.current = true;
    window.requestAnimationFrame(() => fitMapToCoords(coords));
    window.setTimeout(() => fitMapToCoords(coords), 150);
  }, [
    skipAutoPinAll,
    map,
    pins,
    selectedLocationKey,
    projectLocations,
    resolveCoordForKey,
    fitMapToCoords,
    autoPinAllLocations,
  ]);

  useEffect(() => {
    if (!map || !mapContainerRef.current) return undefined;
    const runResize = () => {
      triggerMapResize(map);
      const pending = pendingFitCoordsRef.current;
      if (!pending?.length) return;
      const el = map.getDiv?.() || mapContainerRef.current;
      if (!mapViewportCanFrame(el?.clientWidth, el?.clientHeight, FIT_BOUNDS_PADDING)) return;
      fitMapToCoordsRef.current?.(pending);
    };
    runResize();
    const observer = new ResizeObserver(() => runResize());
    observer.observe(mapContainerRef.current);
    window.setTimeout(runResize, 0);
    window.setTimeout(runResize, 150);
    window.setTimeout(runResize, 400);
    return () => observer.disconnect();
  }, [map, triggerMapResize]);

  useEffect(() => () => {
    cameraLockRef.current += 1;
    cameraLockListenerRef.current?.remove?.();
    cameraLockListenerRef.current = null;
  }, []);

  useEffect(() => {
    const validIds = new Set(pins.map((p) => p.id));
    setOpenPinIds((prev) => {
      let changed = false;
      const next = new Set();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [pins]);

  useEffect(() => {
    if (!map) return undefined;
    const run = () => refreshOverlays(map);
    run();
    const raf = window.requestAnimationFrame(run);
    const t1 = window.setTimeout(run, 50);
    const t2 = window.setTimeout(run, 200);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [map, pins, badgesOverlayKey, cells, nodeSlots, refreshOverlays]);

  // ATR stations have their own Street View. TMC view lists TMC pins only.
  const streetPins = useMemo(
    () => pinsForStreetView(pins, labels, atrView),
    [pins, labels, atrView],
  );

  // Keep Street preview dropdown pointed at a valid pin (prefer last selection).
  useEffect(() => {
    if (!streetPins.length) {
      setPreviewPinId("");
      setStreetPreviewExpanded(false);
      setStreetPreviewPose(null);
      return;
    }
    if (previewPinId && streetPins.some((p) => p.id === previewPinId)) return;
    setPreviewPinId(streetPins[streetPins.length - 1].id);
  }, [streetPins, previewPinId]);

  // Changing the preview pin resets saved pose so we load Street View near that pin.
  const handlePreviewPinChange = useCallback((nextId) => {
    setPreviewPinId(nextId);
    setStreetPreviewPose(null);
  }, []);

  const handleStreetPreviewPoseChange = useCallback((pose) => {
    if (!pose || !Number.isFinite(pose.lat) || !Number.isFinite(pose.lng)) return;
    setStreetPreviewPose(pose);
  }, []);

  const handleExpandStreetPreview = useCallback(() => {
    if (streetViewOpen) return;
    setStreetPreviewExpanded(true);
  }, [streetViewOpen]);

  const handleMinimizeStreetPreview = useCallback(() => {
    setStreetPreviewExpanded(false);
  }, []);

  // Pegman Street View takes over — collapse expanded preview to avoid dual panoramas.
  useEffect(() => {
    if (!streetViewOpen) return;
    setStreetPreviewExpanded(false);
  }, [streetViewOpen]);

  useEffect(() => () => {
    mapListenersRef.current.forEach((l) => l.remove());
    mapListenersRef.current = [];
    mapRef.current = null;
    setStreetViewOpen(false);
    setStreetViewPos(null);
    setStreetPreviewExpanded(false);
  }, []);

  useEffect(() => {
    setGridModalPinId((cur) => {
      if (cur && pins.some((p) => p.id === cur)) return cur;
      trafficFlowOpenRef.current = { ...EMPTY_TRAFFIC_FLOW_OPEN, mode: "trafficFlow" };
      return null;
    });
  }, [pins]);

  const togglePinOpen = useCallback((pinId) => {
    setOpenPinIds((prev) => {
      if (prev.has(pinId)) {
        const next = new Set(prev);
        next.delete(pinId);
        return next;
      }
      return openPinIdsWithoutOverlap(prev, pinId, pins, mapRef.current);
    });
  }, [pins]);

  /** Open info box without toggling closed (Iterate Mode pin click). */
  const ensurePinOpen = useCallback((pinId) => {
    setOpenPinIds((prev) => {
      if (prev.has(pinId)) return prev;
      return openPinIdsWithoutOverlap(prev, pinId, pins, mapRef.current);
    });
  }, [pins]);

  const closePinOpen = useCallback((pinId) => {
    setOpenPinIds((prev) => {
      if (!prev.has(pinId)) return prev;
      const next = new Set(prev);
      next.delete(pinId);
      return next;
    });
  }, []);

  const closeTrafficFlowCard = useCallback(() => {
    trafficFlowOpenRef.current = { ...EMPTY_TRAFFIC_FLOW_OPEN, mode: "trafficFlow" };
    setGridModalPinId(null);
    setGridModalBoundApproach(null);
  }, []);

  const dispatchTrafficFlow = useCallback((action) => {
    const cur = trafficFlowOpenRef.current;
    if (cur.mode === "exactMap" && (action?.type === "hover" || action?.type === "leave")) return;
    const prev = {
      pinId: cur.pinId,
      sticky: Boolean(cur.sticky),
    };
    const next = nextTrafficFlowOpen(prev, action);
    if (next.pinId === prev.pinId && next.sticky === prev.sticky) return;
    trafficFlowOpenRef.current = { ...next, mode: "trafficFlow" };
    setGridModalMode("trafficFlow");
    setGridModalPinId(next.pinId);
    if (next.pinId) {
      setGridModalBoundApproach(null);
      setOpenPinIds(new Set());
    } else {
      setGridModalBoundApproach(null);
    }
  }, []);

  const handleIterateHoverChange = useCallback((pinId, on) => {
    setIterateHoverPinId((prev) => {
      if (on) return pinId;
      return prev === pinId ? null : prev;
    });
  }, []);

  const handleStackHoverEnter = useCallback((pin) => {
    if (stackHoverLeaveTimerRef.current) {
      window.clearTimeout(stackHoverLeaveTimerRef.current);
      stackHoverLeaveTimerRef.current = null;
    }
    const stack = overlappingPinIds(pins, mapRef.current, pin);
    if (stack.length < 2) {
      setHoveredStackIds([]);
      return;
    }
    setHoveredStackIds(stack);
    setStackBounceIndex(0);
  }, [pins]);

  const handleStackHoverLeave = useCallback(() => {
    if (stackHoverLeaveTimerRef.current) {
      window.clearTimeout(stackHoverLeaveTimerRef.current);
    }
    stackHoverLeaveTimerRef.current = window.setTimeout(() => {
      setHoveredStackIds([]);
      stackHoverLeaveTimerRef.current = null;
    }, 120);
  }, []);

  // Alternate which stacked pin bounces while hovering a stack.
  useEffect(() => {
    if (hoveredStackIds.length < 2) return undefined;
    const timer = window.setInterval(() => {
      setStackBounceIndex((prev) => (prev + 1) % hoveredStackIds.length);
    }, PIN_STACK_BOUNCE_MS);
    return () => window.clearInterval(timer);
  }, [hoveredStackIds]);

  useEffect(() => () => {
    if (stackHoverLeaveTimerRef.current) {
      window.clearTimeout(stackHoverLeaveTimerRef.current);
    }
  }, []);

  if (!apiKey) {
    return (
      <p className={`p-4 text-sm ${theme.textSub}`}>
        Google Maps API key is missing. Set VITE_GOOGLE_MAPS_API_KEY in frontend/.env.local.
      </p>
    );
  }
  if (loadError) {
    return (
      <p className={`p-4 text-sm ${d ? "text-red-300" : "text-red-700"}`}>
        Failed to load Google Maps. Enable Maps JavaScript API for your key.
      </p>
    );
  }

  const streetPreviewPin = streetPins.find((p) => p.id === previewPinId) || streetPins[0] || null;
  const iterateStatusLines = mapIterateStatusLines({
    viewMode,
    selectedCount: selectedKeys.length,
    iteratePairs,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-row overflow-hidden">
      <FlowCompareMapSidebar
        theme={pageTheme}
        d={pageD}
        projectId={projectId}
        locationsError={locationsError}
        sidebarFilters={sidebarFilters}
        pins={pins}
        labels={labels}
        pinDisplayNames={pinDisplayNames}
        previewPinId={previewPinId}
        onPreviewPinChange={handlePreviewPinChange}
        streetViewOpen={streetViewOpen}
        streetViewPos={streetViewPos}
        mapsReady={isLoaded}
        streetPreviewExpanded={streetPreviewExpanded}
        streetPreviewPose={streetPreviewPose}
        onStreetPreviewPoseChange={handleStreetPreviewPoseChange}
        onExpandStreetPreview={handleExpandStreetPreview}
        kmzBusy={kmzBusy}
        kmzStatus={kmzStatus}
        onKmzFile={requestTmcKmzConfirm}
        atrKmzBusy={atrKmzBusy}
        atrKmzStatus={atrKmzStatus}
        onAtrKmzFile={requestAtrKmzConfirm}
        atrView={atrView}
        atrStudy={atrStudy}
        onAtrViewChange={onAtrViewChange}
        streetPins={streetPins}
        legsMode={viewMode === "legs"}
        canCloseUndo={closeHistory.canUndo}
        canCloseRedo={closeHistory.canRedo}
        onCloseUndo={() => closeHistoryApiRef.current?.undo?.()}
        onCloseRedo={() => closeHistoryApiRef.current?.redo?.()}
        iterateMode={iterateMode}
        selectedKeys={selectedKeys}
        pinFileMap={pinFileMap}
        fromMin={fromMin}
        toMin={toMin}
        iterateSummaryFocusId={iterateSummaryFocusId}
        onIterateSummaryFocus={setIterateSummaryFocusId}
        onIterateBoundSelect={(pinId, approach) => {
          if (!pinId) return;
          // Second click on the same bound passes approach=null — clear L/R/U reveal.
          setLegsBoundPulse({
            pinId,
            approach: approach || null,
            key: `${approach || "clear"}-${Date.now()}`,
          });
        }}
        onIterateUnselectPin={(pinId) => {
          if (!pinId) return;
          toggleNodeSelection?.(pinId, false);
        }}
        onIterateUnselectAll={() => {
          if (onClearSelectedPins) {
            onClearSelectedPins();
            return;
          }
          (selectedKeys || []).forEach((id) => toggleNodeSelection?.(id, false));
        }}
        northApproachByPinId={northApproachByPinId}
        connectionEditMode={connectionEditMode}
        selectedEndpointCodes={selectedEndpointCodes}
        pendingTargetCode={pendingTargetCode}
        pendingCreateCode={pendingCreateCode}
        pendingFromSide={pendingFromSide}
        occupiedByCode={occupiedSidesByLocCode(corridorPairs, labels)}
        activeByCode={activeSidesByLocCode}
        onConnectionUnselectPin={onConnectionUnselectPin}
        onConnectionListPick={onConnectionListPick}
        onConnectionLegClick={onConnectionLegClick}
      />
      <div
        ref={mapContainerRef}
        data-bt-flow-stage="1"
        className="relative z-0 min-h-0 min-w-0 flex-1"
        style={
          fillViewport
            ? { height: "100%", minHeight: 160 }
            : { minHeight: MAP_MIN_HEIGHT_PX }
        }
      >
        {/* Keep GoogleMap mounted (invisible in legs mode) so tiles stay warm. */}
        {viewMode === "map" && !isLoaded ? (
          <div className={`flex h-full flex-col items-center justify-center gap-3 ${theme.textSub}`}>
            <span
              className={`h-6 w-6 animate-spin rounded-full border-2 border-t-transparent ${
                d ? "border-blue-400/70" : "border-blue-500/70"
              }`}
              aria-hidden
            />
            <span className="text-sm font-medium">Loading map…</span>
          </div>
        ) : isLoaded ? (
          <div
            className={`absolute inset-0 ${
              viewMode === "map" ? "" : "invisible pointer-events-none"
            }`}
            aria-hidden={viewMode !== "map"}
          >
          <GoogleMap
            mapContainerStyle={{ width: "100%", height: "100%" }}
            center={center}
            zoom={zoom}
            options={MAP_OPTIONS}
            onLoad={handleMapLoad}
            onIdle={handleMapIdle}
          >
            {streetPreviewExpanded
              && streetPreviewPose
              && Number.isFinite(streetPreviewPose.lat)
              && Number.isFinite(streetPreviewPose.lng) ? (
              <Marker
                position={{ lat: streetPreviewPose.lat, lng: streetPreviewPose.lng }}
                icon={streetPreviewMarkerIcon()}
                title="Street preview location"
                zIndex={500}
                clickable={false}
              />
            ) : null}

            {pins.map((pin, index) => {
              const inStack = hoveredStackIds.length >= 2 && hoveredStackIds.includes(pin.id);
              const bounceId = inStack ? hoveredStackIds[stackBounceIndex % hoveredStackIds.length] : null;
              const pinCompareKey = (comparisonsByPinId[pin.id] || [])
                .map((g) => `${g.partnerId}:${g.badges.map((b) => `${b.id}:${b.cmp.text}`).join(",")}`)
                .join("|");
              return (
              <Fragment key={pin.id}>
              <PinMarker
                key={`${pin.id}:${pinCompareKey}`}
                map={map}
                pin={pin}
                zIndex={100 + index}
                values={cells[pin.id]}
                visibleSlots={nodeSlots[pin.id] || []}
                file={pinFileMap?.[pin.id] || null}
                fromMin={fromMin}
                toMin={toMin}
                displayName={pinDisplayNames?.[pin.id] ?? ""}
                pinCode={labels[pin.id] ?? ""}
                inScope={pin.inScope !== false}
                checked={Boolean(iterateMode && selectedKeys.includes(pin.id))}
                onCheckedChange={(on) => toggleNodeSelection(pin.id, on)}
                iterateMode={iterateMode}
                isOpen={openPinIds.has(pin.id)}
                onToggleOpen={() => togglePinOpen(pin.id)}
                onEnsureOpen={() => ensurePinOpen(pin.id)}
                onCloseOpen={() => closePinOpen(pin.id)}
                onViewGridMap={() => dispatchTrafficFlow({ type: "sticky", pinId: pin.id })}
                onTrafficFlowSticky={(pinId) => dispatchTrafficFlow({ type: "sticky", pinId })}
                onInteractionStart={handlePinInteractionStart}
                onInteractionEnd={handlePinInteractionEnd}
                comparisonGroups={comparisonsByPinId[pin.id] || []}
                onStackHoverEnter={handleStackHoverEnter}
                onStackHoverLeave={handleStackHoverLeave}
                iterateHovered={iterateHoverPinId === pin.id}
                onIterateHoverChange={handleIterateHoverChange}
                trafficCardOpen={gridModalPinId === pin.id}
                isInStack={inStack}
                isStackBounceActive={Boolean(bounceId && bounceId === pin.id)}
                showStackHint={Boolean(inStack && hoveredStackIds[0] === pin.id)}
                stackCount={inStack ? hoveredStackIds.length : 0}
                northApproach={northApproachByPinId?.[pin.id] || null}
                theme={theme}
                d={d}
              />
              </Fragment>
              );
            })}
          </GoogleMap>
          </div>
        ) : null}

        <div
          className={`absolute inset-0 z-10 ${
            viewMode === "legs" ? "" : "invisible pointer-events-none"
          }`}
          aria-hidden={viewMode !== "legs"}
        >
          <BtFlowLegsView
            pins={pins}
            labels={labels}
            pinDisplayNames={pinDisplayNames}
            pinFileMap={pinFileMap}
            pinGeometryFileMap={pinGeometryFileMap}
            flowTypeSelected={flowTypeSelected}
            atrView={atrView}
            fromMin={fromMin}
            toMin={toMin}
            pinGridArrowsById={pinGridArrowsById}
            setPinGridArrowsById={setPinGridArrowsById}
            gridHeadingOffsetByPinId={gridHeadingOffsetByPinId}
            setGridHeadingOffsetByPinId={setGridHeadingOffsetByPinId}
            confirmedLegsByPinId={confirmedLegsByPinId}
            setConfirmedLegsByPinId={setConfirmedLegsByPinId}
            northApproachByPinId={northApproachByPinId}
            setNorthApproachByPinId={setNorthApproachByPinId}
            selectedKeys={selectedKeys}
            toggleNodeSelection={toggleNodeSelection}
            iterateMode={iterateMode}
            connectionEditMode={connectionEditMode}
            selectedCorridorKey={selectedCorridorKey}
            pendingCreateCode={pendingCreateCode}
            pendingFromSide={pendingFromSide}
            selectedEndpointCodes={selectedEndpointCodes}
            pendingTargetCode={pendingTargetCode}
            onSelectCorridor={onSelectCorridor}
            onRememberCorridorStreet={onRememberCorridorStreet}
            onConnectionPinClick={onConnectionPinClick}
            onConnectionLegClick={onConnectionLegClick}
            corridorPairs={corridorPairs}
            onIterateFocus={(pinId) => {
              if (pinId) setIterateSummaryFocusId(pinId);
            }}
            toolsApiRef={gridMapToolsRef}
            onSlotEdit={onSlotEdit}
            cameraApiRef={gridCameraRef}
            mapSyncRequest={mapSyncRequest}
            gridVisible={viewMode === "legs"}
            onOpenTrafficFlow={(pinId) => {
              trafficFlowOpenRef.current = { pinId, sticky: true, mode: "exactMap" };
              setGridModalMode("exactMap");
              setGridModalPinId(pinId);
              setOpenPinIds(new Set());
            }}
            onSelectedIdsChange={(next) => {
              setSelectedArrowIds(next instanceof Set ? next : new Set(next || []));
            }}
            onBounceIdChange={setBounceArrowId}
            onActivePinChange={(pinId) => {
              selectedArrowPinIdRef.current = pinId;
              setSelectedArrowPinId(pinId);
            }}
            onCloseHistoryChange={setCloseHistory}
            closeHistoryApiRef={closeHistoryApiRef}
            boundPulse={legsBoundPulse}
            comparisonBadges={badges}
            projectLocations={projectLocations}
            roadCorridors={roadCorridors}
            roadNetworkStatus={roadGraphState.status}
            onRetryRoadNetwork={retryRoadNetwork}
            mapsReady={isLoaded}
            onOpenInNewTab={onOpenViewTab ? () => onOpenViewTab("legs") : null}
            theme={theme}
            d={d}
          />
        </div>

        {iterateStatusLines.length ? (
          <div className="pointer-events-none absolute left-1/2 top-3 z-30 w-[min(28rem,calc(100%-1.5rem))] -translate-x-1/2">
            <div
              role="status"
              className={`space-y-1 rounded-lg border px-3 py-2 text-center text-xs font-semibold shadow-lg ${
                d ? "border-amber-500/40 bg-[#0d1a2e]/95 text-amber-200" : "border-amber-300 bg-amber-50/95 text-amber-950"
              }`}
            >
              {iterateStatusLines.map((text) => (
                <p key={text}>{text}</p>
              ))}
            </div>
          </div>
        ) : null}

        {viewMode === "map" && pins.length > 0 ? (
          <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex flex-col items-start gap-2">
            <MapCompass />
            <MapLegend theme={theme} d={d} />
          </div>
        ) : viewMode === "map" ? (
          <div className="pointer-events-none absolute bottom-3 left-3 z-20">
            <MapCompass />
          </div>
        ) : null}

        {viewMode === "map" && onOpenViewTab ? (
          <div className="pointer-events-none absolute right-2.5 top-2.5 z-30">
            <OpenInNewTabButton
              onClick={() => onOpenViewTab("map")}
              iconSize={15}
              className={`pointer-events-auto flex h-8 w-8 items-center justify-center rounded-md border shadow-md ${
                d
                  ? "border-[#1e3052] bg-[#0b1730] text-slate-100 hover:bg-[#122447]"
                  : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
              }`}
            />
          </div>
        ) : null}

        {viewMode === "map" ? (
        <div className="pointer-events-none absolute bottom-3 right-16 z-20">
          <MapIteratePanel
            iteratePairs={iteratePairs}
            selectedCount={selectedKeys.length}
            iterateAdjByPairKey={iterateAdjByPairKey}
            onIterateLocChange={onIterateLocChange}
            onIterateBoundChange={onIterateBoundChange}
            theme={theme}
            d={d}
          />
        </div>
        ) : null}

      {(() => {
        const modalPin = gridModalPinId
          ? pins.find((p) => p.id === gridModalPinId)
          : null;
        if (!modalPin) return null;
        const displayName = pinDisplayNames?.[modalPin.id] ?? "";
        const pinCode = labels[modalPin.id] ?? "";
        return (
          <BtFlowGridMapModal
            open
            onClose={closeTrafficFlowCard}
            comparisonGroups={comparisonsByPinId[modalPin.id] || []}
            title={displayName || pinCode || "Location"}
            pinCode={pinCode}
            pinId={modalPin.id}
            pinLat={modalPin.lat}
            pinLng={modalPin.lng}
            neighborPins={pins}
            file={pinFileMap?.[modalPin.id] || null}
            geometryFile={pinGeometryFileMap?.[modalPin.id] || pinFileMap?.[modalPin.id] || null}
            fromMin={fromMin}
            toMin={toMin}
            onSlotEdit={onSlotEdit}
            savedArrows={pinGridArrowsById?.[modalPin.id] || null}
            savedHeadingOffset={
              gridHeadingOffsetByPinId?.[modalPin.id] != null
                ? Number(gridHeadingOffsetByPinId[modalPin.id])
                : undefined
            }
            confirmedSides={confirmedLegsByPinId?.[modalPin.id] || EMPTY_CONFIRMED_SIDES}
            onToggleSide={setConfirmedLegsByPinId
              ? (side, on) => {
                setConfirmedLegsByPinId((prev) => {
                  const cur = Array.isArray(prev?.[modalPin.id]) ? prev[modalPin.id] : [];
                  const next = on
                    ? [...new Set([...cur, side])]
                    : cur.filter((s) => s !== side);
                  return { ...prev, [modalPin.id]: next };
                });
              }
              : null}
            onArrowsChange={(list) => {
              setPinGridArrowsById?.((prev) => ({
                ...prev,
                [modalPin.id]: list || [],
              }));
            }}
            onHeadingOffsetChange={(off) => {
              setGridHeadingOffsetByPinId?.((prev) => ({
                ...prev,
                [modalPin.id]: Number(off) || 0,
              }));
            }}
            northApproach={northApproachByPinId?.[modalPin.id] || null}
            onSetNorthApproach={setNorthApproachByPinId
              ? (side) => {
                setNorthApproachByPinId((prev) => {
                  const next = { ...prev };
                  if (!side || side === "north") delete next[modalPin.id];
                  else next[modalPin.id] = side;
                  return next;
                });
              }
              : null}
            arrowsEditable={false}
            panelMode={gridModalMode}
            selectApproach={gridModalBoundApproach}
            onFigureBoundSelect={gridModalMode === "exactMap"
              ? (approach) => {
                setLegsBoundPulse({
                  pinId: modalPin.id,
                  approach: approach || null,
                  key: `${approach || "clear"}-${Date.now()}`,
                });
              }
              : null}
            onSelectedIdsChange={(next) => {
              selectedArrowPinIdRef.current = modalPin.id;
              setSelectedArrowPinId(modalPin.id);
              setSelectedArrowIds(next instanceof Set ? next : new Set(next || []));
            }}
            onBounceIdChange={setBounceArrowId}
            theme={theme}
            d={d}
          />
        );
      })()}

      <div
        className={`absolute inset-0 z-20 ${
          viewMode === "global" ? "" : "invisible pointer-events-none"
        }`}
        aria-hidden={viewMode !== "global"}
      >
        <BtFlowGlobalViewModal
          open={viewMode === "global"}
          pins={pins}
          labels={labels}
          pinDisplayNames={pinDisplayNames}
          cells={cells}
          nodeSlots={nodeSlots}
          pinFileMap={pinFileMap}
          pinGeometryFileMap={pinGeometryFileMap}
          boundByPinId={iterateBoundByPinId}
          files={files}
          selectedTypes={selectedTypes}
          atrClassHint={atrClassHint}
          corridorPairs={corridorPairs}
          atrAxisByPinId={{ ...roadCorridors?.atrRoadAxisByPinId, ...atrDataAxisByPinId }}
          corridorOverrides={corridorOverrides}
          onCorridorOverridesChange={onGlobalViewCorridorOverridesChange}
          savedSchematicLayout={globalViewCellPositions}
          onSchematicLayoutChange={onGlobalViewLayoutChange}
          onSlotEdit={onSlotEdit}
          countFromMin={fromMin}
          countToMin={toMin}
          countPeriod={countPeriod}
          countDays={countDays}
          onOpenInNewTab={onOpenViewTab ? () => onOpenViewTab("global") : null}
          theme={pageTheme}
          d={pageD}
        />
      </div>
      </div>

      {pendingOverlayKmz ? (
        <OverlayKmzConfirmModal
          variant={pendingOverlayKmz.variant}
          onConfirm={confirmOverlayKmz}
          onCancel={dismissOverlayKmzConfirm}
          d={d}
          theme={theme}
        />
      ) : null}

      {showAtrKmzGate ? (
        <AtrKmzGateModal
          busy={atrKmzBusy}
          status={atrKmzStatus}
          projectId={projectId}
          onFile={handleAtrKmzFile}
          onPick={() => setAtrKmzStatus("")}
          onSkip={() => skipAtrStudyKmzGate(onSkipAtrKmz)}
          theme={pageTheme}
          d={pageD}
        />
      ) : null}

      {streetPreviewExpanded && streetPreviewPin ? (
        <StreetPreviewExpandOverlay
          open
          lat={streetPreviewPin.lat}
          lng={streetPreviewPin.lng}
          pose={streetPreviewPose}
          onPoseChange={handleStreetPreviewPoseChange}
          onMinimize={handleMinimizeStreetPreview}
          pins={pins}
          labels={labels}
          pinDisplayNames={pinDisplayNames}
          theme={theme}
          d={d}
        />
      ) : null}
    </div>
  );
}
