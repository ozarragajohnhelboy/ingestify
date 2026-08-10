import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GoogleMap, OverlayView } from "@react-google-maps/api";
import {
  APPROACH_ROTATION_DEG,
  ARROW_TEMPLATE_META,
  ARROW_TEMPLATES,
  ARROW_SIZE_MAX,
  ARROW_SIZE_MIN,
  approachFromBearing,
  applyArrowBadgeValue,
  arrowBadgeModel,
  arrowLabelAnchors,
  arrowMovementCode,
  arrowTemplateAnimPath,
  arrowTemplateSvgMarkup,
  bearingBetween,
  buildCorridorSldArrowLayout,
  buildCorridorSldSvg,
  createFlowArrow,
  updateFlowArrow,
} from "../lib/flowArrowDraw.js";
import { FLOW_SLOT_ORDER, haversineMeters, resolvePinLocDisplay } from "../lib/flowCompareCore.js";
import { FlowSlotGrid } from "./FlowSlotGrid.jsx";

const CLOSE_MAP_HELP_LINES = [
  "Pick Through, Left Turn, Right Turn, or U-Turn.",
  "Press and drag near the pin — arrows only stay inside the pin area.",
  "Tail shows Opposite-Out (e.g. East-Out); tip shows Approach-In (e.g. West-In); movement code sits on the arrow body.",
  "Click a direction button above the map to reveal that arrow's values + flow animation (pick several at once).",
  "Select an arrow: drag corners to resize, tip icon to rotate.",
  "Use Flip → ↑↓←→ to mirror the arrow.",
  "Close map: rotate only (no zoom). Shift+drag rotates; compass shows true north.",
  "Straight Line Diagram unlocks after at least one arrow is plotted.",
];

/** Max distance from the pin where an arrow may be placed / kept (meters). */
const PIN_ARROW_RADIUS_M = 80;

/** Default Straight Line Diagram canvas (overridden by ResizeObserver when maximized). */
const SLD_DEFAULT_W = 1100;
const SLD_DEFAULT_H = 720;
const SLD_INFO_BOX_W = 224;
const SLD_INFO_BOX_H = 232;

const ARROW_FLOW_STYLE_ID = "bt-flow-arrow-preview-style";

function ensureArrowFlowStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById(ARROW_FLOW_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = ARROW_FLOW_STYLE_ID;
  style.textContent = `
@keyframes bt-flow-arrow-dash {
  to { stroke-dashoffset: -32; }
}
`;
  document.head.appendChild(style);
}

const CLOSE_MAP_OPTIONS_BASE = {
  disableDefaultUI: false,
  zoomControl: false,
  streetViewControl: false,
  mapTypeControl: true,
  fullscreenControl: false,
  rotateControl: true,
  clickableIcons: false,
  gestureHandling: "greedy",
  scrollwheel: false,
  disableDoubleClickZoom: true,
  keyboardShortcuts: false,
  heading: 0,
  tilt: 0,
  // Shift+drag / rotate control need vector + heading interaction (raster alone is not enough).
  headingInteractionEnabled: true,
  tiltInteractionEnabled: false,
};

/**
 * Stable close-map options. `renderingType` is init-only — cache once so React
 * does not re-pass it via setOptions (that throws / can blank the map).
 */
let cachedCloseMapOptions = null;
function getCloseMapOptions() {
  if (cachedCloseMapOptions) return cachedCloseMapOptions;
  const opts = { ...CLOSE_MAP_OPTIONS_BASE };
  const gmaps = typeof window !== "undefined" ? window.google?.maps : null;
  // Prefer renderingType VECTOR (no DEMO_MAP_ID — that combo blanked maps before).
  const RT = gmaps?.RenderingType;
  if (RT?.VECTOR) opts.renderingType = RT.VECTOR;
  if (gmaps) cachedCloseMapOptions = opts;
  return opts;
}

/**
 * Absolute-direction compass. Red N always points to true north vs map heading.
 */
function CloseMapCompass({ heading = 0 }) {
  const norm = (((Number(heading) || 0) % 360) + 360) % 360;
  // Screen angle of each true direction once the map is rotated by `heading`.
  const arms = [
    { label: "N", base: 0, accent: true },
    { label: "E", base: 90, accent: false },
    { label: "S", base: 180, accent: false },
    { label: "W", base: 270, accent: false },
  ].map((arm) => {
    const rad = ((arm.base - norm) * Math.PI) / 180;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);
    return {
      ...arm,
      x1: sin * 7,
      y1: -cos * 7,
      x2: sin * (arm.accent ? 21 : 17),
      y2: -cos * (arm.accent ? 21 : 17),
      tx: sin * 27,
      ty: -cos * 27,
    };
  });

  return (
    <div
      className="pointer-events-none absolute right-3 top-3 z-10 rounded-full bg-white/95 p-1 shadow-md ring-1 ring-black/10"
      title={`Map heading ${Math.round(norm)}° · red arm points to true north`}
    >
      <svg width="72" height="72" viewBox="-36 -36 72 72" aria-label="Compass">
        <circle cx="0" cy="0" r="33" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1" />
        {arms.map((arm) => (
          <g key={arm.label}>
            <line
              x1={arm.x1}
              y1={arm.y1}
              x2={arm.x2}
              y2={arm.y2}
              stroke={arm.accent ? "#dc2626" : "#94a3b8"}
              strokeWidth={arm.accent ? 2.6 : 1.4}
              strokeLinecap="round"
            />
            <text
              x={arm.tx}
              y={arm.ty + 3.5}
              textAnchor="middle"
              fontSize="10"
              fontWeight="700"
              fill={arm.accent ? "#dc2626" : "#475569"}
            >
              {arm.label}
            </text>
          </g>
        ))}
        <circle cx="0" cy="0" r="3" fill="#334155" />
      </svg>
    </div>
  );
}

function CloseMapHowToUse({ theme, d }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
          d
            ? "border-[#1e3052] text-slate-300 hover:bg-[#122447]"
            : "border-slate-200 text-slate-600 hover:bg-slate-50"
        }`}
        aria-label="How to use close map"
      >
        <span
          className={`flex h-3.5 w-3.5 items-center justify-center rounded-full text-[9px] font-bold ${
            d ? "bg-blue-500/20 text-blue-300" : "bg-blue-100 text-blue-700"
          }`}
          aria-hidden
        >
          ?
        </span>
        How to use
      </button>
      {open ? (
        <div
          className={`absolute right-0 top-full z-20 mt-1.5 w-72 rounded-xl border p-3 text-left shadow-2xl ${
            d ? "border-[#1e3052] bg-[#0a1525] text-slate-200" : "border-slate-200 bg-white text-slate-700"
          }`}
        >
          <p className={`mb-2 text-xs font-bold ${theme.text}`}>How to use</p>
          <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-snug">
            {CLOSE_MAP_HELP_LINES.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Hover-only info box for a Straight Line Diagram arrow — the same slot-grid
 * card used by the All Flow pin info box. Only slots belonging to plotted
 * arrows carry a value (the rest stay blank), and the hovered arrow's own
 * slots are highlighted so the number always matches the arrow under the cursor.
 */
function SldArrowInfoBox({ item, values, centerLabel, title, canvasW, canvasH, theme, d }) {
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
            {item.badge.movementCode || "—"}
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
 * Close-map modal for one All Flow pin: draw arrows on the map + Straight Line Diagram.
 */
export function BtFlowPinGridModal({
  open,
  onClose,
  title = "",
  pinCode = "",
  pinLat,
  pinLng,
  corridorPins = [],
  values = {},
  onSlotValuesChange,
  arrows = [],
  onArrowsChange,
  savedCamera = null,
  onCameraChange,
  theme,
  d,
}) {
  /** Close Map / Straight Line Diagram tabs — map stays mounted so arrow positions stick. */
  const [tab, setTab] = useState("map");
  const [template, setTemplate] = useState("through");
  const [selectedId, setSelectedId] = useState(null);
  const [placing, setPlacing] = useState(false);
  /** Live press-drag placement preview (tail + bearing); null when not drawing. */
  const [placePreview, setPlacePreview] = useState(null);
  const [editingBadgeId, setEditingBadgeId] = useState(null);
  const [badgeDraft, setBadgeDraft] = useState("");
  /**
   * Arrows whose value badges + flow animation are toggled on via the
   * direction buttons above the map (multi-select — no more hover-to-reveal).
   */
  const [visibleValueIds, setVisibleValueIds] = useState(() => new Set());
  const toggleArrowVisible = useCallback((id) => {
    setVisibleValueIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  /** In-app alert (replaces window.alert) for off-pin arrow placement. */
  const [pinAlert, setPinAlert] = useState(null);
  /** Arrow id whose SLD info box is showing (hover-only, data arrows only). */
  const [hoveredSldArrowId, setHoveredSldArrowId] = useState(null);

  useEffect(() => {
    ensureArrowFlowStyles();
  }, []);
  const badgeInputRef = useRef(null);
  /** Wait for first idle after load so OverlayViews get a real projection. */
  const [mapReady, setMapReady] = useState(false);
  const [overlayEpoch, setOverlayEpoch] = useState(0);
  const [closeMap, setCloseMap] = useState(null);
  const [mapHeading, setMapHeading] = useState(() => Number(savedCamera?.heading) || 0);
  const [rotatingId, setRotatingId] = useState(null);
  const [resizingId, setResizingId] = useState(null);
  const [flipMenuOpen, setFlipMenuOpen] = useState(false);
  const dragRef = useRef(null);
  const rotateRef = useRef(null);
  const sizeRef = useRef(null);
  /** In-progress press-drag arrow placement on the close map. */
  const placeDragRef = useRef(null);
  const mapGestureBackupRef = useRef(null);
  const closeMapRef = useRef(null);
  const sldHostRef = useRef(null);
  const [sldSize, setSldSize] = useState({ w: SLD_DEFAULT_W, h: SLD_DEFAULT_H });
  const onCameraChangeRef = useRef(onCameraChange);
  onCameraChangeRef.current = onCameraChange;
  const templateRef = useRef(template);
  templateRef.current = template;
  const arrowsRef = useRef(arrows);
  arrowsRef.current = arrows;
  const onArrowsChangeRef = useRef(onArrowsChange);
  onArrowsChangeRef.current = onArrowsChange;
  const pinLatRef = useRef(pinLat);
  pinLatRef.current = pinLat;
  const pinLngRef = useRef(pinLng);
  pinLngRef.current = pinLng;

  const isNearPin = useCallback((lat, lng) => {
    const plat = pinLatRef.current;
    const plng = pinLngRef.current;
    if (!Number.isFinite(plat) || !Number.isFinite(plng)) return true;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    return haversineMeters({ lat, lng }, { lat: plat, lng: plng }) <= PIN_ARROW_RADIUS_M;
  }, []);

  const rejectOffPin = useCallback((message) => {
    setPinAlert(message || "Arrow must stay near the pin location.");
  }, []);

  const hasArrows = (arrows || []).length > 0;
  const locLabel = resolvePinLocDisplay(title, pinCode);
  // Freeze the GoogleMap center/zoom props for this modal mount. Updating them
  // on every idle (via controlled props) makes OverlayViews reproject and the
  // arrows appear to "jump" after tab switches or reopen.
  const [initialCenter] = useState(() => {
    if (savedCamera && Number.isFinite(savedCamera.lat) && Number.isFinite(savedCamera.lng)) {
      return { lat: savedCamera.lat, lng: savedCamera.lng };
    }
    if (Number.isFinite(pinLat) && Number.isFinite(pinLng)) {
      return { lat: pinLat, lng: pinLng };
    }
    return { lat: 26.1, lng: -80.15 };
  });
  const [initialZoom] = useState(() =>
    (savedCamera && Number.isFinite(savedCamera.zoom) ? savedCamera.zoom : 19),
  );
  const cameraRef = useRef({
    lat: initialCenter.lat,
    lng: initialCenter.lng,
    zoom: initialZoom,
    heading: Number(savedCamera?.heading) || 0,
  });

  const focusPinId = useMemo(() => {
    const byId = corridorPins.find((p) => Number.isFinite(p.lat) && p.id);
    const match = corridorPins.find(
      (p) =>
        p.label === locLabel
        || p.label === pinCode
        || p.name === title
        || (Number.isFinite(pinLat) && Math.abs(p.lat - pinLat) < 1e-7 && Math.abs(p.lng - pinLng) < 1e-7),
    );
    return match?.id || byId?.id || "focus";
  }, [corridorPins, locLabel, pinCode, title, pinLat, pinLng]);

  const restoreMapGestures = useCallback(() => {
    if (!closeMap || !mapGestureBackupRef.current) return;
    closeMap.setOptions(mapGestureBackupRef.current);
    mapGestureBackupRef.current = null;
  }, [closeMap]);

  const lockMapGestures = useCallback(() => {
    if (!closeMap || mapGestureBackupRef.current) return;
    mapGestureBackupRef.current = {
      draggable: true,
      gestureHandling: "greedy",
    };
    closeMap.setOptions({ draggable: false, gestureHandling: "none" });
  }, [closeMap]);

  // Press-drag arrow placement: hold at tail, drag for direction, release to plot.
  useEffect(() => {
    if (!open || !closeMap || !placing || tab !== "map" || !window.google?.maps) return undefined;

    const onDown = (e) => {
      if (!e.latLng) return;
      if (dragRef.current || rotateRef.current || sizeRef.current) return;
      const dom = e.domEvent;
      if (dom && typeof dom.button === "number" && dom.button !== 0) return;
      dom?.preventDefault?.();
      lockMapGestures();
      const lat = e.latLng.lat();
      const lng = e.latLng.lng();
      placeDragRef.current = {
        lat,
        lng,
        startX: dom?.clientX ?? 0,
        startY: dom?.clientY ?? 0,
        moved: false,
        rotation: 0,
      };
      setPlacePreview({ lat, lng, rotation: 0, active: false });
    };

    const onMove = (e) => {
      const session = placeDragRef.current;
      if (!session || !e.latLng) return;
      const endLat = e.latLng.lat();
      const endLng = e.latLng.lng();
      const dom = e.domEvent;
      if (!session.moved) {
        if (dom) {
          const dx = dom.clientX - session.startX;
          const dy = dom.clientY - session.startY;
          if (Math.hypot(dx, dy) < 6) return;
        }
        session.moved = true;
      }
      const rotation = bearingBetween(session.lat, session.lng, endLat, endLng);
      session.rotation = rotation;
      setPlacePreview({ lat: session.lat, lng: session.lng, rotation, active: true });
    };

    const finish = () => {
      const session = placeDragRef.current;
      if (!session) return;
      placeDragRef.current = null;
      restoreMapGestures();
      if (session.moved && Number.isFinite(session.rotation)) {
        if (!isNearPin(session.lat, session.lng)) {
          setPlacePreview(null);
          rejectOffPin("Arrow removed — place it near the pin area only.");
          return;
        }
        const next = createFlowArrow({
          template: templateRef.current,
          approach: approachFromBearing(session.rotation),
          lat: session.lat,
          lng: session.lng,
          rotation: session.rotation,
        });
        onArrowsChangeRef.current?.([...(arrowsRef.current || []), next]);
        setSelectedId(next.id);
        setPlacing(false);
      }
      setPlacePreview(null);
    };

    const downL = closeMap.addListener("mousedown", onDown);
    const moveL = closeMap.addListener("mousemove", onMove);
    const upL = closeMap.addListener("mouseup", finish);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.google.maps.event.removeListener(downL);
      window.google.maps.event.removeListener(moveL);
      window.google.maps.event.removeListener(upL);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      if (placeDragRef.current) {
        placeDragRef.current = null;
        setPlacePreview(null);
        restoreMapGestures();
      }
    };
  }, [open, closeMap, placing, tab, lockMapGestures, restoreMapGestures, isNearPin, rejectOffPin]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        // Escape first cancels an in-progress arrow, then closes the modal.
        if (pinAlert) {
          setPinAlert(null);
          return;
        }
        if (editingBadgeId) {
          setEditingBadgeId(null);
          setBadgeDraft("");
          return;
        }
        if (placePreview || placeDragRef.current || placing) {
          placeDragRef.current = null;
          setPlacePreview(null);
          setPlacing(false);
          restoreMapGestures();
          return;
        }
        if (flipMenuOpen) {
          setFlipMenuOpen(false);
          return;
        }
        if (closeMap) {
          const c = closeMap.getCenter?.();
          if (c) {
            onCameraChangeRef.current?.({
              lat: c.lat(),
              lng: c.lng(),
              zoom: closeMap.getZoom?.() ?? 19,
              heading: Number(closeMap.getHeading?.()) || 0,
            });
          }
        }
        onClose?.();
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedId && tab === "map") {
        const tag = e.target?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        e.preventDefault();
        onArrowsChange?.((arrows || []).filter((a) => a.id !== selectedId));
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, selectedId, tab, arrows, onArrowsChange, placePreview, placing, flipMenuOpen, closeMap, restoreMapGestures, editingBadgeId, pinAlert]);

  useEffect(() => {
    if (!open) {
      setSelectedId(null);
      setPlacing(false);
      setPlacePreview(null);
      placeDragRef.current = null;
      setEditingBadgeId(null);
      setBadgeDraft("");
      setPinAlert(null);
      setVisibleValueIds(new Set());
      setHoveredSldArrowId(null);
      setMapReady(false);
      setOverlayEpoch(0);
      setTab("map");
      setCloseMap(null);
      closeMapRef.current = null;
      setMapHeading(0);
      setRotatingId(null);
      setResizingId(null);
      setFlipMenuOpen(false);
      dragRef.current = null;
      rotateRef.current = null;
      sizeRef.current = null;
      mapGestureBackupRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!editingBadgeId) return undefined;
    const t = window.setTimeout(() => badgeInputRef.current?.focus?.(), 0);
    return () => window.clearTimeout(t);
  }, [editingBadgeId]);

  useEffect(() => {
    if (!hasArrows && tab === "sld") setTab("map");
  }, [hasArrows, tab]);

  useEffect(() => {
    if (tab !== "sld") setHoveredSldArrowId(null);
  }, [tab]);

  // Maximize the SLD canvas to the modal body.
  useEffect(() => {
    if (tab !== "sld") return undefined;
    const host = sldHostRef.current;
    if (!host || typeof ResizeObserver === "undefined") return undefined;
    const apply = () => {
      const w = Math.max(320, Math.floor(host.clientWidth));
      const h = Math.max(240, Math.floor(host.clientHeight));
      setSldSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(host);
    return () => ro.disconnect();
  }, [tab]);

  // Keep arrow screen rotation in sync with map heading
  useEffect(() => {
    if (!closeMap || !window.google?.maps) return undefined;
    const syncHeading = () => setMapHeading(Number(closeMap.getHeading?.()) || 0);
    syncHeading();
    const listeners = [
      closeMap.addListener("heading_changed", syncHeading),
      closeMap.addListener("idle", syncHeading),
    ];
    return () => {
      listeners.forEach((l) => window.google.maps.event.removeListener(l));
    };
  }, [closeMap]);

  // Window-level drag / rotate / resize so map pan does not steal the gesture
  useEffect(() => {
    if (!open) return undefined;

    const screenAngle = (cx, cy, x, y) => {
      // Degrees clockwise from screen-up (same convention as map heading / arrow rotation)
      return (Math.atan2(x - cx, cy - y) * 180) / Math.PI;
    };

    const onMove = (e) => {
      const rotate = rotateRef.current;
      if (rotate) {
        const ang = screenAngle(rotate.cx, rotate.cy, e.clientX, e.clientY);
        const delta = ang - rotate.startAngle;
        const nextRot = rotate.origRotation + delta;
        onArrowsChange?.(
          (arrows || []).map((a) =>
            (a.id === rotate.id ? updateFlowArrow(a, { rotation: nextRot }) : a),
          ),
        );
        return;
      }

      const sizing = sizeRef.current;
      if (sizing) {
        // Corner drag: scale by distance from arrow tail (bottom-center).
        const dist = Math.hypot(e.clientX - sizing.cx, e.clientY - sizing.cy);
        const ratio = sizing.startDist > 4 ? dist / sizing.startDist : 1;
        const nextSize = Math.min(
          ARROW_SIZE_MAX,
          Math.max(ARROW_SIZE_MIN, sizing.origSize * ratio),
        );
        onArrowsChange?.(
          (arrows || []).map((a) =>
            (a.id === sizing.id ? updateFlowArrow(a, { size: nextSize }) : a),
          ),
        );
        return;
      }

      const session = dragRef.current;
      if (!session || !closeMap) return;
      const dx = e.clientX - session.startX;
      const dy = e.clientY - session.startY;
      // Ignore tiny jitter so a plain click does not rewrite lat/lng.
      if (!session.moved) {
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        session.moved = true;
      }
      const proj = closeMap.getProjection?.();
      if (!proj || !window.google?.maps) return;
      const scale = 2 ** closeMap.getZoom();
      const headingRad = ((closeMap.getHeading?.() || 0) * Math.PI) / 180;
      const cos = Math.cos(headingRad);
      const sin = Math.sin(headingRad);
      // Screen delta → mercator (east/south) accounting for map heading
      const mercDx = (dx * cos - dy * sin) / scale;
      const mercDy = (dx * sin + dy * cos) / scale;
      const world = proj.fromLatLngToPoint(
        new window.google.maps.LatLng(session.origLat, session.origLng),
      );
      if (!world) return;
      const nextLatLng = proj.fromPointToLatLng(
        new window.google.maps.Point(world.x + mercDx, world.y + mercDy),
      );
      if (!nextLatLng) return;
      const lat = nextLatLng.lat();
      const lng = nextLatLng.lng();
      onArrowsChange?.(
        (arrows || []).map((a) => (a.id === session.id ? { ...a, lat, lng } : a)),
      );
    };

    const onUp = () => {
      const drag = dragRef.current;
      if (!drag && !rotateRef.current && !sizeRef.current) return;
      if (drag?.moved) {
        const arrow = (arrows || []).find((a) => a.id === drag.id);
        if (arrow && !isNearPin(arrow.lat, arrow.lng)) {
          onArrowsChange?.((arrows || []).filter((a) => a.id !== drag.id));
          setSelectedId(null);
          rejectOffPin("Arrow removed — it must stay near the pin area.");
        }
      }
      dragRef.current = null;
      rotateRef.current = null;
      sizeRef.current = null;
      setRotatingId(null);
      setResizingId(null);
      restoreMapGestures();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [open, closeMap, arrows, onArrowsChange, restoreMapGestures, isNearPin, rejectOffPin]);

  const selected = useMemo(
    () => (arrows || []).find((a) => a.id === selectedId) || null,
    [arrows, selectedId],
  );

  const onMapBackgroundClick = () => {
    // Deselect so rotate/resize handles hide until another arrow is chosen.
    if (placeDragRef.current) return;
    if (editingBadgeId) {
      setEditingBadgeId(null);
      setBadgeDraft("");
    }
    setSelectedId(null);
    setFlipMenuOpen(false);
  };

  const beginBadgeEdit = (arrow, which, valueLabel) => {
    setSelectedId(arrow.id);
    setPlacing(false);
    setFlipMenuOpen(false);
    setEditingBadgeId(`${arrow.id}:${which}`);
    setBadgeDraft(valueLabel === "—" ? "" : String(valueLabel));
  };

  const commitBadgeEdit = (arrow, which) => {
    if (!arrow || editingBadgeId !== `${arrow.id}:${which}`) return;
    const badge = arrowBadgeModel(values, arrow);
    const slotKey = which === "start" ? badge.startSlot : badge.endSlot;
    const patch = applyArrowBadgeValue(slotKey, badgeDraft);
    setEditingBadgeId(null);
    setBadgeDraft("");
    if (patch && onSlotValuesChange) onSlotValuesChange(patch);
  };

  const cancelBadgeEdit = () => {
    setEditingBadgeId(null);
    setBadgeDraft("");
  };

  const patchSelected = (patch) => {
    if (!selectedId) return;
    onArrowsChange?.(
      (arrows || []).map((a) => (a.id === selectedId ? updateFlowArrow(a, patch) : a)),
    );
  };

  const onArrowPointerDown = (e, arrow) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(arrow.id);
    setPlacing(false);
    setPlacePreview(null);
    placeDragRef.current = null;
    setFlipMenuOpen(false);
    if (!closeMap) return;
    lockMapGestures();
    dragRef.current = {
      id: arrow.id,
      startX: e.clientX,
      startY: e.clientY,
      origLat: arrow.lat,
      origLng: arrow.lng,
      moved: false,
    };
  };

  const onRotatePointerDown = (e, arrow) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(arrow.id);
    setPlacing(false);
    lockMapGestures();
    // Pivot = arrow tail (bottom-center of the overlay box)
    const host = e.currentTarget.closest("[data-arrow-host]");
    const rect = host?.getBoundingClientRect?.();
    const cx = rect ? rect.left + rect.width / 2 : e.clientX;
    const cy = rect ? rect.bottom : e.clientY;
    const startAngle = (Math.atan2(e.clientX - cx, cy - e.clientY) * 180) / Math.PI;
    rotateRef.current = {
      id: arrow.id,
      cx,
      cy,
      startAngle,
      origRotation: arrow.rotation ?? (APPROACH_ROTATION_DEG[arrow.approach] || 0),
    };
    setRotatingId(arrow.id);
  };

  const onSizePointerDown = (e, arrow) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(arrow.id);
    setPlacing(false);
    setFlipMenuOpen(false);
    lockMapGestures();
    const host = e.currentTarget.closest("[data-arrow-host]");
    const rect = host?.getBoundingClientRect?.();
    // Pivot at arrow tail (bottom-center)
    const cx = rect ? rect.left + rect.width / 2 : e.clientX;
    const cy = rect ? rect.bottom : e.clientY;
    const startDist = Math.hypot(e.clientX - cx, e.clientY - cy) || 1;
    sizeRef.current = {
      id: arrow.id,
      cx,
      cy,
      startDist,
      origSize: arrow.size || 40,
    };
    setResizingId(arrow.id);
  };

  const applyFlip = (dir) => {
    if (!selected) return;
    if (dir === "left" || dir === "right") {
      patchSelected({ flipX: !(selected.flipX ?? selected.flipped) });
    } else {
      patchSelected({ flipY: !selected.flipY });
    }
    setFlipMenuOpen(false);
  };

  const publishCamera = useCallback((map) => {
    if (!map) return;
    const c = map.getCenter?.();
    if (!c) return;
    const lat = c.lat();
    const lng = c.lng();
    const zoom = map.getZoom?.() ?? cameraRef.current.zoom ?? 19;
    const heading = Number(map.getHeading?.()) || 0;
    cameraRef.current = { lat, lng, zoom, heading };
    setMapHeading((prev) => (prev === heading ? prev : heading));
    onCameraChangeRef.current?.({ lat, lng, zoom, heading });
  }, []);

  const applyCameraToMap = useCallback((map, cam) => {
    if (!map || !cam) return;
    if (Number.isFinite(cam.lat) && Number.isFinite(cam.lng)) {
      map.setCenter({ lat: cam.lat, lng: cam.lng });
    }
    if (Number.isFinite(cam.zoom)) map.setZoom(cam.zoom);
    if (Number.isFinite(cam.heading) && typeof map.setHeading === "function") {
      try {
        map.setHeading(cam.heading);
      } catch {
        // ignore if raster map rejects heading
      }
    }
    setMapHeading(Number(cam.heading) || 0);
  }, []);

  const onCloseMapLoad = (map) => {
    closeMapRef.current = map;
    setCloseMap(map);
    setMapReady(false);
    // Resize after layout — grey empty canvas is common if the map inits at 0×0.
    try {
      window.google?.maps?.event?.trigger?.(map, "resize");
    } catch {
      // ignore
    }
    const cam = cameraRef.current;
    applyCameraToMap(map, cam);
    // Lock zoom: close map is for drawing/rotating only, not zooming.
    const lockedZoom = map.getZoom?.() ?? (Number.isFinite(cam?.zoom) ? cam.zoom : 19);
    map.setOptions({
      minZoom: lockedZoom,
      maxZoom: lockedZoom,
      scrollwheel: false,
      disableDoubleClickZoom: true,
      zoomControl: false,
      rotateControl: true,
      headingInteractionEnabled: true,
      tiltInteractionEnabled: false,
    });
    if (map.__btZoomGuard) {
      try {
        window.google.maps.event.removeListener(map.__btZoomGuard);
      } catch {
        // ignore
      }
    }
    const zoomGuard = map.addListener("zoom_changed", () => {
      if (map.getZoom?.() !== lockedZoom) map.setZoom(lockedZoom);
    });
    map.__btZoomGuard = zoomGuard;
    // Re-apply camera after resize — vector maps can drop heading on first layout.
    // Only then fire idle so OverlayViews mount against the final projection.
    requestAnimationFrame(() => {
      try {
        window.google?.maps?.event?.trigger?.(map, "resize");
      } catch {
        // ignore
      }
      applyCameraToMap(map, cam);
      requestAnimationFrame(() => {
        applyCameraToMap(map, cam);
        try {
          window.google?.maps?.event?.trigger?.(map, "idle");
        } catch {
          // ignore
        }
      });
    });
  };

  const onCloseMapIdle = () => {
    const map = closeMapRef.current;
    if (!mapReady) {
      // Mount overlays only after projection/camera are settled — otherwise they
      // paint at the wrong pixel offset until the next interaction.
      setMapReady(true);
      setOverlayEpoch((n) => n + 1);
    }
    if (map) publishCamera(map);
  };

  const handleClose = () => {
    if (closeMapRef.current) publishCamera(closeMapRef.current);
    onClose?.();
  };

  // Keep the Google Map alive across tabs — only hide it. Do NOT remount
  // OverlayViews here (overlayEpoch); remounting right after resize is what made
  // arrows appear to jump. Just resize + re-apply the last camera, then wait for idle.
  useEffect(() => {
    if (tab !== "map") return undefined;
    const map = closeMapRef.current;
    if (!map || !window.google?.maps) return undefined;
    const cam = cameraRef.current;
    let idleL = null;
    const t = window.setTimeout(() => {
      try {
        window.google.maps.event.trigger(map, "resize");
      } catch {
        // ignore
      }
      applyCameraToMap(map, cam);
      idleL = map.addListener("idle", () => {
        if (idleL) {
          window.google.maps.event.removeListener(idleL);
          idleL = null;
        }
        publishCamera(map);
        setMapHeading(Number(map.getHeading?.()) || 0);
      });
      try {
        window.google.maps.event.trigger(map, "idle");
      } catch {
        // ignore
      }
    }, 0);
    return () => {
      window.clearTimeout(t);
      if (idleL) {
        try {
          window.google.maps.event.removeListener(idleL);
        } catch {
          // ignore
        }
      }
    };
  }, [tab, applyCameraToMap, publishCamera]);

  const sldPins = useMemo(() => {
    if (corridorPins.length) return corridorPins;
    const lat = Number.isFinite(pinLat) ? pinLat : initialCenter.lat;
    const lng = Number.isFinite(pinLng) ? pinLng : initialCenter.lng;
    return [{ id: focusPinId, lat, lng, label: locLabel || pinCode || "Pin" }];
  }, [corridorPins, focusPinId, pinLat, pinLng, initialCenter, locLabel, pinCode]);

  const sldSvg = useMemo(() => {
    if (!hasArrows) return "";
    return buildCorridorSldSvg({
      pins: sldPins,
      focusPinId,
      width: sldSize.w,
      height: sldSize.h,
    });
  }, [hasArrows, sldPins, focusPinId, sldSize]);

  const sldArrows = useMemo(() => {
    if (!hasArrows) return [];
    return buildCorridorSldArrowLayout({
      pins: sldPins,
      focusPinId,
      arrows,
      valuesByPinId: { [focusPinId]: values },
      width: sldSize.w,
      height: sldSize.h,
    });
  }, [hasArrows, sldPins, focusPinId, arrows, values, sldSize]);

  const hoveredSldArrow = useMemo(
    () => sldArrows.find((a) => a.id === hoveredSldArrowId) || null,
    [sldArrows, hoveredSldArrowId],
  );

  // Only slots covered by a plotted arrow carry a value in the SLD info box —
  // everything else stays blank so the box mirrors what was actually drawn.
  const sldGridValues = useMemo(() => {
    const plotted = new Set(sldArrows.flatMap((a) => a.slots || []));
    const out = {};
    for (const slot of FLOW_SLOT_ORDER) {
      const raw = values?.[slot];
      out[slot] = plotted.has(slot) && raw !== undefined && raw !== null ? String(raw) : "";
    }
    return out;
  }, [sldArrows, values]);

  const placePreviewDraw = useMemo(() => {
    if (!placePreview) return null;
    const arrowSize = 40;
    const box = Math.max(56, arrowSize * 2 + 8);
    const svg = arrowTemplateSvgMarkup(template, {
      color: "#64748b",
      size: arrowSize,
    });
    return {
      box,
      svg,
      rot: (placePreview.rotation || 0) - mapHeading,
      opacity: placePreview.active ? 0.42 : 0.22,
      lat: placePreview.lat,
      lng: placePreview.lng,
    };
  }, [placePreview, template, mapHeading]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center px-2 py-2 sm:px-3 sm:py-3"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(4px)" }}
      onClick={handleClose}
      role="presentation"
    >
      <div
        className={`flex h-[min(96vh,1100px)] w-full max-w-[min(98vw,1500px)] flex-col overflow-hidden rounded-2xl border shadow-2xl ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bt-flow-close-map-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`flex shrink-0 items-start justify-between gap-3 border-b px-4 py-3 ${
            d ? "border-[#1e3052]" : "border-slate-200"
          }`}
        >
          <div className="min-w-0">
            <h2
              id="bt-flow-close-map-title"
              className={`truncate text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}
            >
              {title || pinCode || "Location"}
            </h2>
            {locLabel ? (
              <p className={`mt-0.5 text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
                Loc {locLabel} · close map
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={handleClose}
            className={`shrink-0 rounded-lg px-2 py-1 text-sm font-semibold ${
              d ? "text-slate-300 hover:bg-[#122447]" : "text-slate-600 hover:bg-slate-100"
            }`}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div
          className={`flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 ${
            d ? "border-[#1e3052]" : "border-slate-200"
          }`}
        >
          <button
            type="button"
            onClick={() => setTab("map")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === "map"
                ? "bg-blue-600 text-white"
                : d
                  ? "text-slate-300 hover:bg-[#122447]"
                  : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Close Map
          </button>
          <button
            type="button"
            disabled={!hasArrows}
            title={hasArrows ? undefined : "Plot at least one arrow on the close map first"}
            onClick={() => {
              if (!hasArrows) return;
              // Snapshot camera before leaving the map so reopen/restore stays exact.
              if (closeMapRef.current) publishCamera(closeMapRef.current);
              setPlacing(false);
              setPlacePreview(null);
              placeDragRef.current = null;
              setSelectedId(null);
              setFlipMenuOpen(false);
              setTab("sld");
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              tab === "sld"
                ? "bg-blue-600 text-white"
                : d
                  ? "text-slate-300 hover:bg-[#122447]"
                  : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            Straight Line Diagram
          </button>
        </div>

        <div className="relative min-h-0 flex-1 overflow-hidden">
          {/* Map stays mounted across tabs (hidden, not unmounted) so arrow lat/lng stick. */}
          <div
            className={`absolute inset-0 flex min-h-0 flex-col ${
              tab === "map" ? "z-10 opacity-100" : "z-0 opacity-0 pointer-events-none"
            }`}
            aria-hidden={tab !== "map"}
          >
            <div className="flex h-full min-h-0 flex-col">
              <div
                className={`flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 ${
                  d ? "border-[#1e3052]" : "border-slate-200"
                }`}
              >
                {ARROW_TEMPLATES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setTemplate(t);
                      setPlacing(true);
                      setPlacePreview(null);
                      placeDragRef.current = null;
                      setSelectedId(null);
                      setFlipMenuOpen(false);
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                      template === t && placing
                        ? "border-blue-500 bg-blue-600 text-white"
                        : d
                          ? "border-[#1e3052] text-slate-200 hover:bg-[#122447]"
                          : "border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {ARROW_TEMPLATE_META[t].label}
                  </button>
                ))}
                {selected ? (
                  <>
                    <div className="relative">
                      <button
                        type="button"
                        title="Flip direction"
                        onClick={() => setFlipMenuOpen((v) => !v)}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                          flipMenuOpen || selected.flipX || selected.flipY || selected.flipped
                            ? "border-blue-500 bg-blue-600 text-white"
                            : d
                              ? "border-[#1e3052] text-slate-200 hover:bg-[#122447]"
                              : "border-slate-200 text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        Flip
                      </button>
                      {flipMenuOpen ? (
                        <div
                          className={`absolute left-0 top-full z-30 mt-1.5 flex flex-col items-center gap-0.5 rounded-xl border p-2 shadow-xl ${
                            d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-white"
                          }`}
                        >
                          <button
                            type="button"
                            title="Flip vertical"
                            onClick={() => applyFlip("up")}
                            className={`flex h-8 w-8 items-center justify-center rounded-lg text-base font-bold ${
                              d ? "text-slate-100 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            ↑
                          </button>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              title="Flip horizontal"
                              onClick={() => applyFlip("left")}
                              className={`flex h-8 w-8 items-center justify-center rounded-lg text-base font-bold ${
                                d ? "text-slate-100 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
                              }`}
                            >
                              ←
                            </button>
                            <button
                              type="button"
                              title="Reset flip"
                              onClick={() => {
                                patchSelected({ flipX: false, flipY: false, flipped: false });
                                setFlipMenuOpen(false);
                              }}
                              className={`flex h-8 w-8 items-center justify-center rounded-lg text-[10px] font-semibold ${
                                d ? "text-slate-400 hover:bg-[#122447]" : "text-slate-500 hover:bg-slate-100"
                              }`}
                            >
                              ✕
                            </button>
                            <button
                              type="button"
                              title="Flip horizontal"
                              onClick={() => applyFlip("right")}
                              className={`flex h-8 w-8 items-center justify-center rounded-lg text-base font-bold ${
                                d ? "text-slate-100 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
                              }`}
                            >
                              →
                            </button>
                          </div>
                          <button
                            type="button"
                            title="Flip vertical"
                            onClick={() => applyFlip("down")}
                            className={`flex h-8 w-8 items-center justify-center rounded-lg text-base font-bold ${
                              d ? "text-slate-100 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            ↓
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onArrowsChange?.((arrows || []).filter((a) => a.id !== selectedId));
                        setVisibleValueIds((prev) => {
                          if (!prev.has(selectedId)) return prev;
                          const next = new Set(prev);
                          next.delete(selectedId);
                          return next;
                        });
                        setSelectedId(null);
                        setFlipMenuOpen(false);
                      }}
                      className="rounded-lg border border-red-400/50 px-2.5 py-1.5 text-[11px] font-semibold text-red-500"
                    >
                      Delete
                    </button>
                  </>
                ) : null}
                {placing ? (
                  <span className={`text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
                    {placePreview?.active
                      ? "Release to plot the arrow (Esc to cancel)."
                      : `Press and drag for ${ARROW_TEMPLATE_META[template]?.label || template}.`}
                  </span>
                ) : null}
                <div className="ml-auto shrink-0">
                  <CloseMapHowToUse theme={theme} d={d} />
                </div>
              </div>

              {hasArrows ? (
                <div
                  className={`flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 py-2 ${
                    d ? "border-[#1e3052] bg-[#0a1525]/60" : "border-slate-200 bg-slate-50"
                  }`}
                >
                  <span className={`text-[10px] font-semibold uppercase tracking-wide ${d ? "text-slate-500" : "text-slate-400"}`}>
                    Show values:
                  </span>
                  {arrows.map((arrow) => {
                    const code = arrowMovementCode(arrow.template, arrow.approach) || "?";
                    const isActive = visibleValueIds.has(arrow.id);
                    return (
                      <button
                        key={arrow.id}
                        type="button"
                        onClick={() => toggleArrowVisible(arrow.id)}
                        title={`${ARROW_TEMPLATE_META[arrow.template]?.label || arrow.template} · click to toggle value + animation`}
                        aria-pressed={isActive}
                        className="rounded-md border px-2 py-1 text-[11px] font-bold tabular-nums transition-colors"
                        style={
                          isActive
                            ? { borderColor: arrow.color || "#2563eb", background: arrow.color || "#2563eb", color: "#ffffff" }
                            : {
                                borderColor: arrow.color || (d ? "#1e3052" : "#cbd5e1"),
                                color: arrow.color || (d ? "#cbd5e1" : "#334155"),
                                background: "transparent",
                              }
                        }
                      >
                        {code}
                      </button>
                    );
                  })}
                  {visibleValueIds.size > 0 ? (
                    <button
                      type="button"
                      onClick={() => setVisibleValueIds(new Set())}
                      className={`ml-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                        d ? "text-slate-400 hover:bg-[#122447]" : "text-slate-500 hover:bg-slate-100"
                      }`}
                    >
                      Hide all
                    </button>
                  ) : arrows.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => setVisibleValueIds(new Set(arrows.map((a) => a.id)))}
                      className={`ml-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                        d ? "text-slate-400 hover:bg-[#122447]" : "text-slate-500 hover:bg-slate-100"
                      }`}
                    >
                      Show all
                    </button>
                  ) : null}
                </div>
              ) : null}

              <div className={`relative min-h-0 flex-1 ${placing ? "cursor-crosshair" : ""}`}>
                {typeof window !== "undefined" && window.google?.maps ? (
                  <GoogleMap
                    mapContainerStyle={{ width: "100%", height: "100%", position: "absolute", inset: 0 }}
                    center={initialCenter}
                    zoom={initialZoom}
                    options={getCloseMapOptions()}
                    onLoad={onCloseMapLoad}
                    onIdle={onCloseMapIdle}
                    onClick={onMapBackgroundClick}
                  >
                    {mapReady && placePreviewDraw ? (
                      <OverlayView
                        position={{ lat: placePreviewDraw.lat, lng: placePreviewDraw.lng }}
                        mapPaneName={OverlayView.OVERLAY_MOUSE_TARGET}
                        getPixelPositionOffset={() => ({
                          x: -placePreviewDraw.box / 2,
                          y: -placePreviewDraw.box,
                        })}
                      >
                        <div
                          className="pointer-events-none"
                          style={{
                            width: placePreviewDraw.box,
                            height: placePreviewDraw.box,
                            opacity: placePreviewDraw.opacity,
                            transform: `rotate(${placePreviewDraw.rot}deg)`,
                            transformOrigin: "bottom center",
                          }}
                          aria-hidden
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            width={placePreviewDraw.box}
                            height={placePreviewDraw.box}
                            viewBox={placePreviewDraw.svg.viewBox}
                            dangerouslySetInnerHTML={{ __html: placePreviewDraw.svg.body }}
                          />
                        </div>
                      </OverlayView>
                    ) : null}

                    {mapReady
                      ? (arrows || []).map((arrow) => {
                      if (!Number.isFinite(arrow.lat) || !Number.isFinite(arrow.lng)) return null;
                      const arrowSize = arrow.size || 40;
                      const box = Math.max(56, arrowSize * 2 + 8);
                      const svg = arrowTemplateSvgMarkup(arrow.template, {
                        color: arrow.color,
                        size: arrowSize,
                      });
                      const baseRot = arrow.rotation ?? (APPROACH_ROTATION_DEG[arrow.approach] || 0);
                      // Keep geographic direction when the map heading changes
                      const rot = baseRot - mapHeading;
                      const isSel = arrow.id === selectedId;
                      // Values + flow animation are toggled via the direction buttons above the
                      // map (multi-select), not hover — so several arrows can be shown at once.
                      const isActive = visibleValueIds.has(arrow.id);
                      const isRotating = rotatingId === arrow.id;
                      const flipX = (arrow.flipX ?? arrow.flipped) ? -1 : 1;
                      const flipY = arrow.flipY ? -1 : 1;
                      const badge = arrowBadgeModel(values, arrow);
                      const anchors = arrowLabelAnchors(arrow.template, box);
                      const animPath = arrowTemplateAnimPath(arrow.template, arrowSize);
                      const captionStyle = {
                        color: "#ffffff",
                        textShadow:
                          "0 0 2px rgba(0,0,0,0.85), 0 0 4px rgba(0,0,0,0.65), 0 1px 2px rgba(0,0,0,0.9)",
                      };
                      // Labels live inside the rotated glyph, then counter-rotate so text stays upright
                      // and tip/tail stick to left/right arms (not a fake through axis).
                      const labelStyle = (pt) => ({
                        left: pt.x,
                        top: pt.y,
                        transform: `translate(-50%, -50%) rotate(${-rot}deg) scaleX(${flipX < 0 ? -1 : 1}) scaleY(${flipY < 0 ? -1 : 1})`,
                      });
                      const renderEndpointBadge = (which, pt) => {
                        const value = which === "start" ? badge.startValue : badge.endValue;
                        const caption = which === "start" ? badge.startCaption : badge.endCaption;
                        const editKey = `${arrow.id}:${which}`;
                        const title = which === "start"
                          ? `${caption} (tail) · click to edit`
                          : `${caption} (tip) · click to edit`;
                        return (
                          <div
                            className="absolute z-20 flex flex-col items-center leading-none"
                            style={labelStyle(pt)}
                            onClick={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                          >
                            {editingBadgeId === editKey ? (
                              <input
                                ref={badgeInputRef}
                                type="text"
                                inputMode="decimal"
                                value={badgeDraft}
                                onChange={(e) => setBadgeDraft(e.target.value)}
                                onBlur={() => commitBadgeEdit(arrow, which)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    commitBadgeEdit(arrow, which);
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    cancelBadgeEdit();
                                  }
                                }}
                                className="w-14 rounded-md border border-amber-400 bg-white px-1 py-0.5 text-center text-[11px] font-bold tabular-nums text-slate-900 shadow-md outline-none"
                                aria-label={`Edit ${title}`}
                              />
                            ) : (
                              <button
                                type="button"
                                className="flex cursor-text flex-col items-center border-0 bg-transparent p-0 leading-none"
                                title={title}
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  beginBadgeEdit(arrow, which, value);
                                }}
                              >
                                {caption ? (
                                  <span
                                    className="whitespace-nowrap text-[9px] font-bold uppercase tracking-wide"
                                    style={captionStyle}
                                  >
                                    {caption}
                                  </span>
                                ) : null}
                                <span
                                  className="text-[13px] font-extrabold tabular-nums"
                                  style={captionStyle}
                                >
                                  {value}
                                </span>
                              </button>
                            )}
                          </div>
                        );
                      };
                      const corners = [
                        { key: "tl", style: { left: -5, top: -5, cursor: "nwse-resize" } },
                        { key: "tr", style: { right: -5, top: -5, cursor: "nesw-resize" } },
                        { key: "bl", style: { left: -5, bottom: -5, cursor: "nesw-resize" } },
                        { key: "br", style: { right: -5, bottom: -5, cursor: "nwse-resize" } },
                      ];
                      return (
                        <OverlayView
                          key={`${arrow.id}-${overlayEpoch}`}
                          position={{ lat: arrow.lat, lng: arrow.lng }}
                          mapPaneName={OverlayView.OVERLAY_MOUSE_TARGET}
                          // Anchor the tail (bottom center) on the first click point.
                          getPixelPositionOffset={() => ({ x: -box / 2, y: -box })}
                        >
                          <div
                            data-arrow-host
                            className="relative"
                            style={{
                              width: box,
                              height: box,
                            }}
                          >
                            <div
                              style={{
                                width: box,
                                height: box,
                                position: "relative",
                                transform: `rotate(${rot}deg) scaleX(${flipX}) scaleY(${flipY})`,
                                transformOrigin: "bottom center",
                                cursor: dragRef.current?.id === arrow.id ? "grabbing" : "grab",
                                touchAction: "none",
                                userSelect: "none",
                              }}
                              onPointerDown={(e) => onArrowPointerDown(e, arrow)}
                              onClick={(e) => e.stopPropagation()}
                              role="button"
                              tabIndex={0}
                              aria-label={`${ARROW_TEMPLATE_META[arrow.template]?.label} ${arrow.approach} ${badge.startValue}→${badge.endValue}`}
                            >
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                width={box}
                                height={box}
                                viewBox={svg.viewBox}
                                style={
                                  isActive
                                    ? { filter: "drop-shadow(0 0 3px rgba(255,255,255,0.85))" }
                                    : undefined
                                }
                              >
                                <g dangerouslySetInnerHTML={{ __html: svg.body }} />
                                {isActive ? (
                                  <path
                                    d={animPath}
                                    fill="none"
                                    stroke="#ffffff"
                                    strokeWidth={Math.max(2.2, arrowSize / 14)}
                                    strokeLinecap="round"
                                    strokeDasharray="7 11"
                                    style={{ animation: "bt-flow-arrow-dash 0.55s linear infinite" }}
                                    opacity={0.95}
                                  />
                                ) : null}
                              </svg>
                              {/* Endpoint values shown only when toggled on via the direction buttons
                                  above the map (or while editing); the mid movement code always shows. */}
                              {isActive || editingBadgeId?.startsWith(`${arrow.id}:`)
                                ? renderEndpointBadge("start", anchors.tail)
                                : null}
                              {badge.movementCode ? (
                                <div
                                  className="pointer-events-none absolute z-20"
                                  style={labelStyle(anchors.mid)}
                                  aria-hidden
                                >
                                  <span
                                    className="text-[12px] font-extrabold tracking-wide"
                                    style={captionStyle}
                                  >
                                    {badge.movementCode}
                                  </span>
                                </div>
                              ) : null}
                              {isActive || editingBadgeId?.startsWith(`${arrow.id}:`)
                                ? renderEndpointBadge("end", anchors.tip)
                                : null}
                              {isSel ? (
                                <>
                                  <button
                                    type="button"
                                    title="Drag to rotate"
                                    aria-label="Drag to rotate arrow"
                                    className="absolute left-1/2 top-0 z-10 flex h-7 w-7 items-center justify-center rounded-full border border-amber-400 bg-white text-amber-700 shadow opacity-100"
                                    style={{
                                      cursor: isRotating ? "grabbing" : "grab",
                                      touchAction: "none",
                                      transform: `translate(-50%, -120%) scaleX(${flipX}) scaleY(${flipY})`,
                                    }}
                                    onPointerDown={(e) => onRotatePointerDown(e, arrow)}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                                      <path
                                        d="M20 12a8 8 0 1 1-2.2-5.5"
                                        stroke="currentColor"
                                        strokeWidth="2.2"
                                        strokeLinecap="round"
                                      />
                                      <path
                                        d="M20 5v5h-5"
                                        stroke="currentColor"
                                        strokeWidth="2.2"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      />
                                    </svg>
                                  </button>
                                  {corners.map((c) => (
                                    <button
                                      key={c.key}
                                      type="button"
                                      title="Drag corner to resize"
                                      aria-label="Drag corner to resize"
                                      className="absolute z-10 h-3 w-3 rounded-sm border-2 border-amber-500 bg-white shadow opacity-100"
                                      style={{
                                        ...c.style,
                                        touchAction: "none",
                                        transform: `scaleX(${flipX}) scaleY(${flipY})`,
                                      }}
                                      onPointerDown={(e) => onSizePointerDown(e, arrow)}
                                      onClick={(e) => e.stopPropagation()}
                                    />
                                  ))}
                                </>
                              ) : null}
                            </div>
                          </div>
                        </OverlayView>
                      );
                    })
                      : null}
                  </GoogleMap>
                ) : (
                  <div
                    className={`flex h-full min-h-[480px] items-center justify-center text-sm ${
                      d ? "text-slate-400" : "text-slate-500"
                    }`}
                  >
                    Map is still loading…
                  </div>
                )}

                {typeof window !== "undefined" && window.google?.maps ? (
                  <CloseMapCompass heading={mapHeading} />
                ) : null}
              </div>
            </div>
          </div>

          {tab === "sld" && hasArrows ? (
            <div className="absolute inset-0 z-20 flex min-h-0 flex-col">
              <div className={`flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2 ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
                <div className="min-w-0">
                  <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                    Straight Line Diagram
                  </p>
                  <p className={`text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
                    Corridor schematic with your plotted arrows · hover an arrow for values · view only
                  </p>
                </div>
              </div>
              <div ref={sldHostRef} className="min-h-0 flex-1 p-3">
                <div
                  className="relative h-full w-full overflow-hidden rounded-xl border border-slate-300 bg-[#f0f0f0]"
                  onMouseLeave={() => setHoveredSldArrowId(null)}
                >
                  <div
                    className="pointer-events-none absolute inset-0"
                    dangerouslySetInnerHTML={{ __html: sldSvg }}
                  />
                  {sldArrows.map((item) => {
                    const box = Math.max(40, item.size * 2 + 8);
                    const svg = arrowTemplateSvgMarkup(item.template, { color: item.color, size: item.size });
                    const isHovered = item.id === hoveredSldArrowId;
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
                          if (item.hasData) setHoveredSldArrowId(item.id);
                        }}
                        onMouseLeave={() =>
                          setHoveredSldArrowId((id) => (id === item.id ? null : id))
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
                    item={hoveredSldArrow}
                    values={sldGridValues}
                    centerLabel={locLabel || pinCode || "—"}
                    title={title}
                    canvasW={sldSize.w}
                    canvasH={sldSize.h}
                    theme={theme}
                    d={d}
                  />
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {pinAlert ? (
        <div
          className="absolute inset-0 z-[130] flex items-center justify-center px-4"
          style={{ background: "rgba(2,8,23,0.55)", backdropFilter: "blur(3px)" }}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="bt-close-map-alert-title"
          onClick={() => setPinAlert(null)}
        >
          <div
            className={`w-full max-w-sm rounded-2xl border px-5 py-4 shadow-2xl ${
              d
                ? "border-[#1e3052] bg-[#0a1525] text-slate-100"
                : "border-slate-200 bg-white text-slate-900"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start gap-3">
              <span
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                  d ? "bg-amber-500/20 text-amber-300" : "bg-amber-100 text-amber-700"
                }`}
                aria-hidden
              >
                !
              </span>
              <div className="min-w-0">
                <p id="bt-close-map-alert-title" className="text-sm font-bold">
                  Outside pin area
                </p>
                <p className={`mt-1 text-[12px] leading-relaxed ${d ? "text-slate-300" : "text-slate-600"}`}>
                  {pinAlert}
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPinAlert(null)}
                className="rounded-lg bg-blue-600 px-4 py-1.5 text-[12px] font-semibold text-white hover:bg-blue-500"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default BtFlowPinGridModal;
