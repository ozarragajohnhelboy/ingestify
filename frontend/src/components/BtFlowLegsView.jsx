import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ARROW_APPROACHES,
  ARROW_TEMPLATES,
  FACE_ROTATION_DEG,
  computeSldGeometry,
  syncLayoutDirection,
} from "../lib/flowArrowDraw.js";
import {
  APPROACH_OPPOSITE,
  AUTO_PLOT_ARROW_TEMPLATES,
  activeExtraLegs,
  approachesForPin,
  arrowIdsForApproach,
  buildGridMapArrowRow,
  buildGridMapArrowRows,
  cardinalDeviationDeg,
  locationTravelApproaches,
  physicalSidesFromTravel,
} from "../lib/pinDirectionList.js";
import {
  estimateIntersectionApproaches,
  estimateCorridorHeadingDeg,
  bearingDeg,
  findCorridorNeighborPairs,
} from "../lib/flowCompareCore.js";
import { reverseGeocodeStreetName, legStreetSamplePoint } from "../lib/reverseGeocodeStreet.js";
import {
  FlowArrowsCanvas,
  SVG_SIZE,
  defaultGridArrowLayout,
} from "./FlowArrowsCanvas.jsx";
import {
  IntersectionSchematic,
  LEG_TIP,
  rotateAboutCentre,
} from "./IntersectionSchematic.jsx";
import { ApproachSummaryTable } from "./ApproachSummaryTable.jsx";

/** On-canvas size of each intersection schematic (px). */
const NODE_PX = 220;

/**
 * Keep schematics from overlapping: the geographic layout is scaled uniformly
 * until the closest pair of nodes is at least this far apart.
 */
const MIN_NODE_GAP_PX = Math.round(NODE_PX * 1.45);

/** Stable empty array so LegNode memo deps do not churn. */
const EMPTY_SIDES = [];

/**
 * How far canvas-wide guides run past the measured canvas, in world px.
 * The camera can pan and zoom out well beyond the original rect, so guides
 * sized to the canvas alone stop mid-view.
 */
const CANVAS_OVERSCAN_PX = 8000;

/** Zoom factor used by the close-view animation. */
const CLOSE_VIEW_SCALE = 2.6;
const ZOOM_MIN = 0.45;
const ZOOM_MAX = 6;
const ZOOM_STEP = 1.18;
const ARROW_SIZE_DEFAULT = 42;

function cloneLayouts(byId) {
  const out = {};
  for (const [id, row] of Object.entries(byId || {})) {
    if (row) out[id] = { ...row };
  }
  return out;
}

function LegsCompass() {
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

function layoutsToList(byId) {
  return Object.values(byId || {}).map((a) => ({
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
}

/** Compact vertical action stack under a leg node (overview mode). */
function LegActionStack({ children, uiScale = 1 }) {
  return (
    <div
      className="absolute bottom-0 left-1/2 z-30 flex flex-col items-stretch gap-1"
      style={{
        transform: `translate(-50%, 0) scale(${uiScale})`,
        transformOrigin: "center bottom",
        width: "9.5rem",
      }}
      data-no-pan="1"
    >
      {children}
    </div>
  );
}

function legBtnClass(d, tone = "blue") {
  if (tone === "amber") {
    return d
      ? "border-amber-400/60 bg-[#2a1c05] text-amber-100 hover:bg-[#3a2707]"
      : "border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100";
  }
  if (tone === "active") {
    return d
      ? "border-amber-400/60 bg-[#2a1c05] text-amber-100"
      : "border-amber-400 bg-amber-50 text-amber-900";
  }
  return d
    ? "border-blue-400/50 bg-[#0b1730] text-blue-100 hover:bg-[#122447]"
    : "border-blue-300 bg-white text-blue-800 hover:bg-blue-50";
}

/** NB / SB / EB / WB tabs + movement table (NL NT NR …). */
function LegsSummaryPanel({
  file,
  fromMin,
  toMin,
  open,
  onClose,
  d,
  uiScale = 1,
  large = false,
  onBoundSelect = null,
}) {
  if (!open) return null;

  return (
    <div
      className={`absolute z-40 rounded-lg border p-2.5 shadow-xl ${
        large
          ? "right-3 top-[7.5rem] w-[min(20rem,82vw)]"
          : "left-1/2 top-full mt-1 w-[min(16rem,70vw)]"
      } ${
        d ? "border-[#1e3052] bg-[#0b1730] text-slate-100" : "border-slate-200 bg-white text-slate-800"
      }`}
      style={large ? undefined : {
        transform: `translate(-50%, 0) scale(${uiScale})`,
        transformOrigin: "center top",
      }}
      data-no-pan="1"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className={`text-[10px] font-bold uppercase tracking-wide ${d ? "text-slate-400" : "text-slate-500"}`}>
          Data summary
        </p>
        <button
          type="button"
          onClick={onClose}
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
            d ? "text-slate-300 hover:bg-[#122447]" : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          ✕
        </button>
      </div>
      <ApproachSummaryTable
        file={file}
        fromMin={fromMin}
        toMin={toMin}
        d={d}
        compact={!large}
        onBoundSelect={onBoundSelect}
        showFigureLegend={large}
      />
    </div>
  );
}

function CorridorRoads({ geo, d }) {
  if (!geo) return null;
  const { nsLines, ewLines, toXY, focus } = geo;
  const stroke = d ? "#7f1d1d" : "#f87171";
  // Run the corridor lines far past the canvas (overflow-visible) so they never
  // stop mid-air when the user pans or zooms out.
  const over = CANVAS_OVERSCAN_PX;
  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      viewBox={`0 0 ${geo.W} ${geo.H}`}
      preserveAspectRatio="none"
      aria-hidden
    >
      {nsLines.map((line, i) => {
        const { x } = toXY(focus.lat, line.lng);
        return (
          <line
            key={`ns-${i}`}
            x1={x}
            y1={-over}
            x2={x}
            y2={geo.H + over}
            stroke={stroke}
            strokeWidth="1.25"
            opacity="0.55"
          />
        );
      })}
      {ewLines.map((line, i) => {
        const { y } = toXY(line.lat, focus.lng);
        return (
          <line
            key={`ew-${i}`}
            x1={-over}
            y1={y}
            x2={geo.W + over}
            y2={y}
            stroke={stroke}
            strokeWidth="1.25"
            opacity="0.55"
          />
        );
      })}
    </svg>
  );
}

/**
 * Place legged nodes from geographic XY (same relative layout as the main map).
 * Uniform scale only — never push individual pairs apart — so pins that are
 * close on the map stay close here (and far stay far). Scale up so the
 * closest pair clears MIN_NODE_GAP when possible, then fit/center on canvas.
 */
function layoutLegPositions(rawById, pinIds, canvasW, canvasH) {
  const ids = (pinIds || []).filter((id) => rawById?.[id]);
  if (!ids.length) return {};
  if (ids.length === 1) {
    const p = rawById[ids[0]];
    return {
      [ids[0]]: {
        x: Number.isFinite(p?.x) ? p.x : canvasW / 2,
        y: Number.isFinite(p?.y) ? p.y : canvasH / 2,
      },
    };
  }

  const pts = ids.map((id, i) => {
    let x = Number(rawById[id].x) || 0;
    let y = Number(rawById[id].y) || 0;
    return { id, x, y, i };
  });

  // Only break exact overlaps (same pixel) with a tiny deterministic nudge —
  // do not reshape the geographic neighborhood.
  for (let i = 0; i < pts.length; i += 1) {
    for (let j = i + 1; j < pts.length; j += 1) {
      const dx = pts[j].x - pts[i].x;
      const dy = pts[j].y - pts[i].y;
      if (Math.hypot(dx, dy) >= 0.5) continue;
      const ang = ((i * 17 + j * 31) % 360) * (Math.PI / 180);
      pts[j].x += Math.cos(ang) * 0.75;
      pts[j].y += Math.sin(ang) * 0.75;
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minPair = Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    minX = Math.min(minX, pts[i].x);
    maxX = Math.max(maxX, pts[i].x);
    minY = Math.min(minY, pts[i].y);
    maxY = Math.max(maxY, pts[i].y);
    for (let j = i + 1; j < pts.length; j += 1) {
      const d = Math.hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y);
      if (d > 0 && d < minPair) minPair = d;
    }
  }
  if (!Number.isFinite(minPair) || minPair <= 0) minPair = 1;

  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const pad = NODE_PX / 2 + 28;
  const availW = Math.max(canvasW - 2 * pad, MIN_NODE_GAP_PX);
  const availH = Math.max(canvasH - 2 * pad, MIN_NODE_GAP_PX);

  // Uniform scale only: grow for min gap and/or to fill the canvas.
  // Never shrink below gapScale (layout may extend past the viewport — pan/zoom).
  const gapScale = MIN_NODE_GAP_PX / minPair;
  const fitScale = Math.min(availW / spanX, availH / spanY);
  const scale = Math.max(
    gapScale,
    Number.isFinite(fitScale) ? fitScale : 1,
  );

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const out = {};
  for (const p of pts) {
    out[p.id] = {
      x: canvasW / 2 + (p.x - cx) * scale,
      y: canvasH / 2 + (p.y - cy) * scale,
    };
  }
  return out;
}

/**
 * Dashed links between pins that share a corridor (not merely nearest-east).
 * Endpoints sit on rotated leg tips so lines follow the road tilt.
 * Street labels come from reverse-geocoding the geographic midpoint
 * (Google Geocoder when available, else OSM Nominatim).
 */
function NeighborLegConnectors({
  pins,
  positionsById,
  headingByPinId = {},
  width,
  height,
}) {
  const segments = useMemo(() => {
    const list = (pins || []).filter(
      (p) => p && positionsById?.[p.id] && Number.isFinite(p.lat) && Number.isFinite(p.lng),
    );
    if (list.length < 2) return [];

    const cardinalOf = (br) => {
      const b = ((Number(br) % 360) + 360) % 360;
      if (b >= 315 || b < 45) return "north";
      if (b < 135) return "east";
      if (b < 225) return "south";
      return "west";
    };

    const tipAt = (pinId, side) => {
      const center = positionsById[pinId];
      const tip = LEG_TIP[side];
      if (!center || !tip) return center;
      const angleDeg = cardinalDeviationDeg(Number(headingByPinId?.[pinId]) || 0);
      const rotated = rotateAboutCentre(tip, angleDeg);
      const scale = NODE_PX / SVG_SIZE;
      return {
        x: center.x + (rotated.x - 200) * scale,
        y: center.y + (rotated.y - 200) * scale,
      };
    };

    return findCorridorNeighborPairs(list).map(({ a, b, key }) => {
      const fromSide = cardinalOf(bearingDeg(a, b));
      const toSide = cardinalOf(bearingDeg(b, a));
      const p1 = tipAt(a.id, fromSide);
      const p2 = tipAt(b.id, toSide);
      if (!p1 || !p2) return null;
      return {
        key,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        midLat: (Number(a.lat) + Number(b.lat)) / 2,
        midLng: (Number(a.lng) + Number(b.lng)) / 2,
      };
    }).filter(Boolean);
  }, [pins, positionsById, headingByPinId]);

  const [streetByKey, setStreetByKey] = useState(() => ({}));

  useEffect(() => {
    if (!segments.length) {
      setStreetByKey({});
      return undefined;
    }
    let cancelled = false;
    const snapshot = segments.map((s) => ({
      key: s.key,
      midLat: s.midLat,
      midLng: s.midLng,
    }));
    const run = async () => {
      const next = {};
      await Promise.all(
        snapshot.map(async (s) => {
          const name = await reverseGeocodeStreetName(s.midLat, s.midLng);
          if (name) next[s.key] = name;
        }),
      );
      if (!cancelled) setStreetByKey(next);
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [segments]);

  if (!segments.length || !width || !height) return null;

  return (
    <svg
      className="pointer-events-none absolute inset-0 z-[5] h-full w-full overflow-visible"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden
    >
      {segments.map((s) => {
        const street = streetByKey[s.key] || "";
        const mx = (s.x1 + s.x2) / 2;
        const my = (s.y1 + s.y2) / 2;
        const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
        let angle = (Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180) / Math.PI;
        // Keep label upright (readable left-to-right).
        if (angle > 90 || angle < -90) angle += 180;
        // Shrink type when tips are close so the dashed link stays visible.
        const fit = Math.max(0, Math.min(1, (len - 36) / 140));
        const fontSize = 6.5 + fit * 4.5; // ~6.5 … 11
        const labelH = fontSize + 7;
        const maxLabelW = Math.max(24, len * 0.7);
        const charW = fontSize * 0.62;
        const maxChars = Math.max(3, Math.floor((maxLabelW - 8) / charW));
        let label = street;
        if (label.length > maxChars) {
          label = `${label.slice(0, Math.max(2, maxChars - 1))}…`;
        }
        const labelW = Math.min(
          maxLabelW,
          Math.max(fontSize * 2.8, label.length * charW + 10),
        );
        // Sit just off the dash so the orange link is not covered.
        const offset = Math.max(7, Math.min(13, fontSize + 2));
        const showLabel = Boolean(street) && len >= 32;
        return (
          <g key={s.key}>
            <line
              x1={s.x1}
              y1={s.y1}
              x2={s.x2}
              y2={s.y2}
              stroke="#d97706"
              strokeWidth="2.5"
              strokeDasharray="10 8"
              strokeLinecap="round"
              opacity="0.8"
            />
            {showLabel ? (
              <g transform={`translate(${mx}, ${my}) rotate(${angle}) translate(0, ${-offset})`}>
                <rect
                  x={-labelW / 2}
                  y={-labelH / 2}
                  width={labelW}
                  height={labelH}
                  rx={3}
                  fill="#1a5c3a"
                  opacity="0.92"
                />
                <text
                  x={0}
                  y={fontSize * 0.35}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize={fontSize}
                  fontWeight="700"
                  fontFamily="Barlow, Arial, sans-serif"
                >
                  {label}
                </text>
              </g>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

const CARDINAL_OF_BEARING = (br) => {
  const b = ((Number(br) % 360) + 360) % 360;
  if (b >= 315 || b < 45) return "north";
  if (b < 135) return "east";
  if (b < 225) return "south";
  return "west";
};

/**
 * Street labels on approach tips that have no corridor dashed link.
 * Samples a point ~45 m along the cardinal from the pin, reverse-geocodes,
 * and draws the same green pill style as corridor mid labels.
 */
function LegApproachStreetLabels({
  pins,
  positionsById,
  headingByPinId = {},
  width,
  height,
}) {
  const labels = useMemo(() => {
    const list = (pins || []).filter(
      (p) => p && positionsById?.[p.id] && Number.isFinite(p.lat) && Number.isFinite(p.lng),
    );
    if (!list.length) return [];

    /** Sides already covered by a corridor midpoint label. */
    const linked = new Set();
    for (const { a, b } of findCorridorNeighborPairs(list)) {
      linked.add(`${a.id}:${CARDINAL_OF_BEARING(bearingDeg(a, b))}`);
      linked.add(`${b.id}:${CARDINAL_OF_BEARING(bearingDeg(b, a))}`);
    }

    const tipAt = (pinId, side) => {
      const center = positionsById[pinId];
      const tip = LEG_TIP[side];
      if (!center || !tip) return null;
      const angleDeg = cardinalDeviationDeg(Number(headingByPinId?.[pinId]) || 0);
      const rotated = rotateAboutCentre(tip, angleDeg);
      const scale = NODE_PX / SVG_SIZE;
      return {
        x: center.x + (rotated.x - 200) * scale,
        y: center.y + (rotated.y - 200) * scale,
        cx: center.x,
        cy: center.y,
      };
    };

    const out = [];
    for (const pin of list) {
      // Dangling labels are NOT driven by CSV / confirmed legs — every
      // cardinal without a corridor dash gets a reverse-geocoded name.
      for (const side of ["north", "south", "east", "west"]) {
        const linkKey = `${pin.id}:${side}`;
        if (linked.has(linkKey)) continue;
        const sample = legStreetSamplePoint(pin, side, 60);
        const tip = tipAt(pin.id, side);
        if (!sample || !tip) continue;
        out.push({
          key: linkKey,
          side,
          x: tip.x,
          y: tip.y,
          cx: tip.cx,
          cy: tip.cy,
          lat: sample.lat,
          lng: sample.lng,
        });
      }
    }
    return out;
  }, [
    pins,
    positionsById,
    headingByPinId,
  ]);

  const [streetByKey, setStreetByKey] = useState(() => ({}));

  useEffect(() => {
    if (!labels.length) {
      setStreetByKey({});
      return undefined;
    }
    let cancelled = false;
    const snapshot = labels.map((s) => ({
      key: s.key,
      lat: s.lat,
      lng: s.lng,
    }));
    const run = async () => {
      const next = {};
      await Promise.all(
        snapshot.map(async (s) => {
          const name = await reverseGeocodeStreetName(s.lat, s.lng);
          if (name) next[s.key] = name;
        }),
      );
      if (!cancelled) setStreetByKey(next);
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [labels]);

  if (!labels.length || !width || !height) return null;

  return (
    <svg
      className="pointer-events-none absolute inset-0 z-[6] h-full w-full overflow-visible"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden
    >
      {labels.map((s) => {
        const street = streetByKey[s.key] || "";
        if (!street) return null;
        let angle = (Math.atan2(s.y - s.cy, s.x - s.cx) * 180) / Math.PI;
        if (angle > 90 || angle < -90) angle += 180;
        const fontSize = 8;
        const labelH = fontSize + 6;
        const charW = fontSize * 0.62;
        const maxChars = 18;
        let label = street;
        if (label.length > maxChars) {
          label = `${label.slice(0, maxChars - 1)}…`;
        }
        const labelW = Math.max(fontSize * 2.8, label.length * charW + 10);
        // Push past the tip in world space (always away from the node), then
        // rotate text only — avoids flipping inward when the label is uprighted.
        const dx = s.x - s.cx;
        const dy = s.y - s.cy;
        const len = Math.hypot(dx, dy) || 1;
        const pastTip = 80;
        const lx = s.x + (dx / len) * pastTip;
        const ly = s.y + (dy / len) * pastTip;
        return (
          <g key={s.key} transform={`translate(${lx}, ${ly}) rotate(${angle})`}>
            <rect
              x={-labelW / 2}
              y={-labelH / 2}
              width={labelW}
              height={labelH}
              rx={3}
              fill="#1a5c3a"
              opacity="0.92"
            />
            <text
              x={0}
              y={fontSize * 0.35}
              textAnchor="middle"
              fill="#ffffff"
              fontSize={fontSize}
              fontWeight="700"
              fontFamily="Barlow, Arial, sans-serif"
            >
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function LegNode({
  pin,
  locCode,
  displayName,
  file,
  geometryFile = null,
  fromMin,
  toMin,
  neighborPins,
  active,
  focused,
  disabled = false,
  selectedIds,
  bounceId,
  animateIds = null,
  onActivate,
  onOpenExactMap,
  onCloseView,
  onArrowsChange,
  onPickRow,
  registerPinApi,
  headingOffsetDeg = 0,
  onSetHeading,
  onCaptureUndo = null,
  arrowSize = ARROW_SIZE_DEFAULT,
  summaryOpen = false,
  onToggleSummary,
  onSelectApproach,
  iterateChecked = false,
  onIterateChange,
  confirmedSides = [],
  onToggleSide,
  savedArrows = null,
  uiScale = 1,
  left,
  top,
  d,
}) {
  const [hovered, setHovered] = useState(false);
  const structureFile = geometryFile || file;

  /** Physical legs from every Flow Type at this loc, not the selected type. */
  const travelDirections = useMemo(
    () => locationTravelApproaches(structureFile),
    [structureFile],
  );

  const sides = useMemo(
    () => physicalSidesFromTravel(travelDirections),
    [travelDirections],
  );

  const extraLegs = useMemo(
    () => activeExtraLegs(structureFile, null, null),
    [structureFile],
  );

  const geometryTravel = travelDirections;

  /** Stable key so arrow seeding re-runs when the user confirms a leg. */
  const confirmedKey = useMemo(
    () => [...(confirmedSides || [])].sort().join(","),
    [confirmedSides],
  );

  /**
   * Per-pin tilt only. Do NOT auto-copy the corridor bearing from a neighbor —
   * that made every pin on the same road look identical. Default is true-north
   * (0°); each pin stores its own nudge via rotate.
   */
  const angleDeg = useMemo(() => {
    if (!Number.isFinite(Number(headingOffsetDeg))) return 0;
    return cardinalDeviationDeg(headingOffsetDeg);
  }, [headingOffsetDeg]);

  const lastCommittedRef = useRef({});
  const [layoutsById, setLayoutsById] = useState({});
  const layoutsByIdRef = useRef(layoutsById);
  layoutsByIdRef.current = layoutsById;
  const seedKeyRef = useRef(null);
  const editedRef = useRef(false);
  const savedArrowsRef = useRef(savedArrows);
  savedArrowsRef.current = savedArrows;

  const publish = useCallback((byId) => {
    onArrowsChange?.(layoutsToList(byId));
  }, [onArrowsChange]);

  /**
   * Auto-plot from the CSV, re-running when the file or period changes so a
   * pin whose data arrives late still gets its arrows — and Flow Type switches
   * rebuild the set. Matching saved positions are kept when the movement id
   * still exists in the new CSV.
   */
  useEffect(() => {
    if (disabled) {
      setLayoutsById({});
      seedKeyRef.current = null;
      return;
    }

    const hasCsv = Boolean(file) && fromMin != null && toMin != null;
    if (!hasCsv) return;

    const seedKey = `${pin.id}|${file?.file_name || ""}|${fromMin}|${toMin}|${confirmedKey}|${geometryTravel.join(",")}`;
    if (seedKeyRef.current === seedKey) return;
    seedKeyRef.current = seedKey;
    editedRef.current = false;

    const savedList = Array.isArray(savedArrowsRef.current) ? savedArrowsRef.current : [];
    const savedById = {};
    for (const s of savedList) {
      if (s?.id) savedById[s.id] = s;
    }

    // A user-confirmed zero-volume leg is a real approach, so turns into it
    // stop being filtered out as impossible.
    const approaches = [...new Set([
      ...approachesForPin(
        file,
        { id: pin.id, lat: pin.lat, lng: pin.lng },
        neighborPins,
        estimateIntersectionApproaches,
        fromMin,
        toMin,
      ),
      ...(confirmedKey ? confirmedKey.split(",") : []).map(
        (side) => APPROACH_OPPOSITE[side] || side,
      ),
    ])];
    const csvRows = buildGridMapArrowRows(file, fromMin, toMin, {
      templates: AUTO_PLOT_ARROW_TEMPLATES,
      approaches,
      geometryApproaches: [
        ...geometryTravel,
        ...(confirmedKey ? confirmedKey.split(",") : []).map(
          (side) => APPROACH_OPPOSITE[side] || side,
        ),
      ],
    });
    const next = {};
    for (const row of csvRows) {
      const def = defaultGridArrowLayout(row);
      const s = savedById[row.id];
      if (s && Number.isFinite(s.x) && Number.isFinite(s.y)) {
        next[row.id] = syncLayoutDirection({
          ...def,
          x: s.x,
          y: s.y,
          rotation: Number.isFinite(s.rotation) ? s.rotation : def.rotation,
          flipX: Boolean(s.flipX ?? s.flipped),
          flipY: Boolean(s.flipY),
        });
      } else {
        next[row.id] = def;
      }
    }
    setLayoutsById(next);
    lastCommittedRef.current = cloneLayouts(next);
    publish(next);
  }, [
    disabled,
    file,
    fromMin,
    toMin,
    pin.id,
    pin.lat,
    pin.lng,
    neighborPins,
    confirmedKey,
    geometryTravel,
    publish,
  ]);

  const rows = useMemo(() => {
    if (disabled) return [];
    const list = [];
    for (const layout of Object.values(layoutsById)) {
      if (!layout?.id) continue;
      const template = ARROW_TEMPLATES.includes(layout.template) ? layout.template : "through";
      const approach = ARROW_APPROACHES.includes(layout.approach) ? layout.approach : "north";
      list.push(buildGridMapArrowRow(template, approach, file, fromMin, toMin, layout.id));
    }
    list.sort((a, b) => String(a.code).localeCompare(String(b.code)));
    return list;
  }, [layoutsById, file, fromMin, toMin, disabled]);

  const handleLayoutChange = useCallback((id, pos, commit) => {
    onActivate?.();
    editedRef.current = true;
    const prevCommitted = lastCommittedRef.current;
    setLayoutsById((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      const next = {
        ...prev,
        [id]: syncLayoutDirection({ ...cur, x: pos.x, y: pos.y }, "position"),
      };
      layoutsByIdRef.current = next;
      return next;
    });
    if (commit) {
      onCaptureUndo?.({ layouts: cloneLayouts(prevCommitted) });
      lastCommittedRef.current = cloneLayouts(layoutsByIdRef.current);
      publish(layoutsByIdRef.current);
    }
  }, [onActivate, publish, onCaptureUndo]);

  const handlePickRow = useCallback((id) => {
    onActivate?.();
    onPickRow?.(id);
  }, [onActivate, onPickRow]);

  useEffect(() => {
    if (!registerPinApi) return undefined;
    const api = {
      pinId: pin.id,
      getLayouts: () => layoutsByIdRef.current,
      setLayoutsAndPublish: (updater, { commit = true, skipUndo = false } = {}) => {
        editedRef.current = true;
        const prevCommitted = lastCommittedRef.current;
        setLayoutsById((prev) => {
          const next = typeof updater === "function" ? updater(prev) : updater;
          layoutsByIdRef.current = next;
          return next;
        });
        if (commit) {
          if (!skipUndo) onCaptureUndo?.({ layouts: cloneLayouts(prevCommitted) });
          lastCommittedRef.current = cloneLayouts(layoutsByIdRef.current);
          publish(layoutsByIdRef.current);
        }
      },
      publish: () => publish(layoutsByIdRef.current),
      file,
      fromMin,
      toMin,
    };
    registerPinApi(pin.id, api);
    return () => registerPinApi(pin.id, null);
  }, [pin.id, registerPinApi, publish, file, fromMin, toMin, onCaptureUndo]);

  const hoverTitle = displayName || locCode || "Location";
  // Hover-only chrome so action buttons do not cover plotted arrows.
  const showHoverChrome = !disabled && hovered;
  // Keep Iterate visible when checked so it can be unchecked without re-hover.
  const showIterateCheck = !disabled && (hovered || iterateChecked || focused);

  return (
    <div
      className={`absolute ${active ? "z-20" : "z-10"} ${disabled ? "opacity-55" : ""}`}
      style={{
        left: left - NODE_PX / 2,
        top: top - NODE_PX / 2,
        width: NODE_PX,
        height: NODE_PX,
        pointerEvents: disabled ? "none" : undefined,
      }}
      data-leg-node="1"
      onPointerEnter={() => { if (!disabled) setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={() => { if (!disabled) onActivate?.(); }}
    >
      <div
        className={`relative h-full w-full rounded-2xl transition-shadow ${
          iterateChecked
            ? "ring-2 ring-amber-400/70"
            : active && !disabled
              ? "ring-2 ring-blue-400/60"
              : ""
        }`}
        aria-label={`Intersection ${locCode || ""}`}
      >
        <IntersectionSchematic
          locCode={locCode}
          sides={sides}
          extraLegs={extraLegs}
          angleDeg={angleDeg}
          confirmedSides={confirmedSides}
          onToggleSide={disabled ? null : onToggleSide}
          d={false}
        />
        {rows.length ? (
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              // Match schematic road tilt so auto-plotted arrows follow the corridor.
              transform: `rotate(${angleDeg}deg)`,
              transformOrigin: "center center",
            }}
          >
            <FlowArrowsCanvas
              rows={rows}
              layoutsById={layoutsById}
              selectedIds={active ? selectedIds : null}
              bounceId={active ? bounceId : null}
              animateIds={active ? animateIds : null}
              onPickRow={handlePickRow}
              onLayoutChange={handleLayoutChange}
              showValues={false}
              alwaysAnimate={false}
              editable={!disabled}
              arrowSize={arrowSize}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
          </div>
        ) : null}
      </div>

      {/* Iterate checkbox — top-right inside the legged node (main-map style) */}
      {showIterateCheck ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onActivate?.();
            onIterateChange?.(!iterateChecked);
          }}
          title="Include in Iterate"
          aria-pressed={iterateChecked}
          className={`absolute right-1.5 top-1.5 z-40 flex items-center gap-1 rounded px-1 py-0.5 text-[10px] font-semibold transition-colors ${
            iterateChecked
              ? "text-yellow-700"
              : "text-slate-600 hover:text-slate-800"
          }`}
          style={{
            transform: `scale(${uiScale})`,
            transformOrigin: "top right",
          }}
          data-no-pan="1"
        >
          <span
            role="checkbox"
            aria-checked={iterateChecked}
            aria-label="Include in Iterate"
            className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border-2 text-[9px] font-bold leading-none ${
              iterateChecked
                ? "border-yellow-500 bg-yellow-500 text-white"
                : "border-slate-400 bg-white text-transparent"
            }`}
          >
            {iterateChecked ? "✓" : ""}
          </span>
          Iterate
        </button>
      ) : null}

      {/* File name on hover — never in close view */}
      {showHoverChrome && !focused ? (
        <div
          className={`pointer-events-none absolute left-1/2 top-0 z-30 max-w-[14rem] rounded-md border px-2 py-1 text-center shadow-lg ${
            d
              ? "border-[#1e3052] bg-[#0a1525] text-slate-100"
              : "border-slate-200 bg-white text-slate-800"
          }`}
          style={{
            transform: `translate(-50%, calc(-100% - 6px)) scale(${uiScale})`,
            transformOrigin: "center bottom",
          }}
        >
          <p className="truncate text-[11px] font-semibold leading-tight">{hoverTitle}</p>
          <p className={`truncate text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>
            Loc {locCode || "—"}
          </p>
        </div>
      ) : null}

      {/* Close view: rotate only while hovering the node */}
      {showHoverChrome && focused && onSetHeading ? (
        <div
          className="absolute bottom-0 left-1/2 z-30 flex items-center gap-1"
          style={{
            transform: `translate(-50%, 0) scale(${uiScale})`,
            transformOrigin: "center bottom",
          }}
          data-no-pan="1"
        >
          <div
            className={`flex items-center overflow-hidden rounded-md border shadow-md ${
              d ? "border-[#1e3052] bg-[#0b1730]" : "border-slate-300 bg-white"
            }`}
          >
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onSetHeading(angleDeg - 5); }}
              title="Rotate roads counter-clockwise"
              className={`px-1.5 py-0.5 text-[10px] font-semibold ${
                d ? "text-slate-200 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              ⟲
            </button>
            <span
              className={`px-1 font-mono text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}
              title="Road angle for this pin only"
            >
              {Math.round(angleDeg)}°
            </span>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onSetHeading(angleDeg + 5); }}
              title="Rotate roads clockwise"
              className={`px-1.5 py-0.5 text-[10px] font-semibold ${
                d ? "text-slate-200 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              ⟳
            </button>
          </div>
        </div>
      ) : null}

      {showHoverChrome && !focused ? (
        <LegActionStack uiScale={uiScale}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivate?.();
              onCloseView?.();
            }}
            title="Zoom in to this intersection"
            className={`w-full whitespace-nowrap rounded-md border px-2.5 py-1 text-[10px] font-semibold shadow-md ${legBtnClass(d)}`}
          >
            close view
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivate?.();
              onOpenExactMap?.();
            }}
            className={`w-full whitespace-nowrap rounded-md border px-2.5 py-1 text-[10px] font-semibold shadow-md ${legBtnClass(d)}`}
          >
            view exact map
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivate?.();
              onToggleSummary?.();
            }}
            className={`w-full whitespace-nowrap rounded-md border px-2.5 py-1 text-[10px] font-semibold shadow-md ${legBtnClass(d, summaryOpen ? "active" : "blue")}`}
          >
            view data summary
          </button>
        </LegActionStack>
      ) : null}

      {!focused ? (
        <LegsSummaryPanel
          file={file}
          fromMin={fromMin}
          toMin={toMin}
          open={summaryOpen && !disabled}
          onClose={() => onToggleSummary?.(false)}
          d={d}
          uiScale={uiScale}
          onBoundSelect={(approach) => {
            onActivate?.();
            onSelectApproach?.(approach);
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Map-like legs canvas: intersections plotted by lat/lng (corridor snap),
 * not a card gallery. Owns header arrow tools via toolsApiRef.
 */
export function BtFlowLegsView({
  pins = [],
  labels = {},
  pinDisplayNames = {},
  pinFileMap = {},
  pinGeometryFileMap = {},
  flowTypeSelected = true,
  fromMin = null,
  toMin = null,
  pinGridArrowsById = {},
  setPinGridArrowsById,
  gridHeadingOffsetByPinId = {},
  setGridHeadingOffsetByPinId,
  confirmedLegsByPinId = {},
  setConfirmedLegsByPinId,
  selectedKeys = [],
  toggleNodeSelection,
  toolsApiRef = null,
  onOpenTrafficFlow,
  onSelectedIdsChange = null,
  onBounceIdChange = null,
  onActivePinChange = null,
  onCloseHistoryChange = null,
  closeHistoryApiRef = null,
  boundPulse = null,
  theme,
  d,
}) {
  const [activePinId, setActivePinId] = useState(null);
  const [focusedPinId, setFocusedPinId] = useState(null);
  const [summaryPinId, setSummaryPinId] = useState(null);
  const [arrowSize, setArrowSize] = useState(ARROW_SIZE_DEFAULT);
  /** Canvas camera. `animate` is off while dragging so panning feels direct. */
  const [view, setView] = useState({ x: 0, y: 0, k: 1, animate: false });
  const [panning, setPanning] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bounceId, setBounceId] = useState(null);
  const [boundAnimateIds, setBoundAnimateIds] = useState(() => new Set());
  const [canvasSize, setCanvasSize] = useState({ w: 800, h: 600 });
  const canvasRef = useRef(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const arrowSizeRef = useRef(arrowSize);
  arrowSizeRef.current = arrowSize;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const activePinIdRef = useRef(activePinId);
  activePinIdRef.current = activePinId;
  const pinApisRef = useRef({});
  const closeUndoRef = useRef([]);
  const closeRedoRef = useRef([]);
  const headingSnapRef = useRef({});
  const confirmedSnapRef = useRef({});
  const focusedPinIdRef = useRef(null);
  focusedPinIdRef.current = focusedPinId;
  const onCloseHistoryChangeRef = useRef(onCloseHistoryChange);
  onCloseHistoryChangeRef.current = onCloseHistoryChange;

  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el) return undefined;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const w = Math.max(320, Math.round(r.width));
      const h = Math.max(320, Math.round(r.height));
      setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [pins.length]);

  const geoPins = useMemo(
    () => pins
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((p) => ({
        ...p,
        label: String(labels[p.id] || "").trim(),
      })),
    [pins, labels],
  );

  const geo = useMemo(() => {
    if (!geoPins.length) return null;
    return computeSldGeometry({
      pins: geoPins,
      focusPinId: activePinId || geoPins[0]?.id,
      width: canvasSize.w,
      height: canvasSize.h,
    });
  }, [geoPins, activePinId, canvasSize.w, canvasSize.h]);

  const positionsById = useMemo(() => {
    if (!geo) return {};
    // Geographic XY (not corridor-snap) so nearby pins keep distinct slots —
    // snap was collapsing several locs onto one intersection pixel.
    const raw = {};
    for (const p of geo.pins) {
      raw[p.id] = geo.toXY(p.lat, p.lng);
    }
    return layoutLegPositions(
      raw,
      geo.pins.map((p) => p.id),
      canvasSize.w,
      canvasSize.h,
    );
  }, [geo, canvasSize.w, canvasSize.h]);

  useEffect(() => {
    if (!geoPins.length) {
      setActivePinId(null);
      return;
    }
    if (!activePinId || !geoPins.some((p) => p.id === activePinId)) {
      setActivePinId(geoPins[0].id);
    }
  }, [geoPins, activePinId]);

  useEffect(() => {
    onActivePinChange?.(activePinId);
  }, [activePinId, onActivePinChange]);

  useEffect(() => {
    if (focusedPinId && !geoPins.some((p) => p.id === focusedPinId)) {
      setFocusedPinId(null);
      setView({ x: 0, y: 0, k: 1, animate: false });
    }
  }, [geoPins, focusedPinId]);

  const exitCloseView = useCallback(() => {
    setFocusedPinId(null);
    setSummaryPinId(null);
    setView({ x: 0, y: 0, k: 1, animate: true });
  }, []);

  const toggleCloseView = useCallback((pinId) => {
    if (focusedPinId === pinId) {
      exitCloseView();
      return;
    }
    const pos = positionsById[pinId];
    if (!pos) return;
    const k = CLOSE_VIEW_SCALE;
    setFocusedPinId(pinId);
    setSummaryPinId(null);
    setActivePinId(pinId);
    setView({
      x: canvasSize.w / 2 - pos.x * k,
      y: canvasSize.h / 2 - pos.y * k,
      k,
      animate: true,
    });
  }, [focusedPinId, exitCloseView, positionsById, canvasSize.w, canvasSize.h]);

  const zoomAt = useCallback((clientX, clientY, factor) => {
    const el = canvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    setView((prev) => {
      const nextK = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, prev.k * factor));
      if (nextK === prev.k) return prev;
      // Keep the point under the cursor stable while scaling.
      const x = mx - ((mx - prev.x) * nextK) / prev.k;
      const y = my - ((my - prev.y) * nextK) / prev.k;
      return { x, y, k: nextK, animate: false };
    });
  }, []);

  const zoomByButton = useCallback((dir) => {
    const el = canvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, dir > 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
  }, [zoomAt]);

  /** Pan anywhere except chrome / buttons / arrows — works in close view too. */
  const onCanvasPointerDown = useCallback((e) => {
    if (e.button !== 0) return;
    if (e.target?.closest?.("[data-no-pan], button, input, textarea, select, a, label")) return;
    // Dragging an arrow uses its own pointer handlers.
    if (e.target?.closest?.(".pointer-events-auto")) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const base = viewRef.current;
    setPanning(true);

    const onMove = (ev) => {
      setView({
        x: base.x + (ev.clientX - startX),
        y: base.y + (ev.clientY - startY),
        k: base.k,
        animate: false,
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setPanning(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, []);

  /**
   * Grid zoom markup strategy:
   * - Zoom ONLY on the canvas root or descendants of [data-grid-zoom-surface]
   *   (paper backdrop / intersection schematics).
   * - Any overlay chrome (close-view controls, data summary, +/- zoom, Iterate
   *   checkbox, rotate tools, action stacks, tooltips) MUST set data-no-pan so
   *   wheel scroll does not zoom and pointer drag does not pan the camera.
   * - Left sidebar + top toolbar live outside this canvas, so they never hit
   *   this handler. Ctrl/Cmd+scroll is intentionally ignored (plain scroll only).
   */
  const onCanvasWheel = useCallback((e) => {
    // Plain scroll only — Ctrl/Cmd+scroll must not zoom the grid.
    if (e.ctrlKey || e.metaKey) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    // Overlay chrome / interactive controls — never zoom.
    if (e.target?.closest?.("[data-no-pan], button, input, textarea, select, a, label")) return;

    // Zoom only on the grid backdrop or intersection schematics — not overlay chrome.
    const onGridSurface =
      e.target === canvas
      || Boolean(e.target?.closest?.("[data-grid-zoom-surface]"));
    if (!onGridSurface) return;

    e.preventDefault();
    const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
    zoomAt(e.clientX, e.clientY, factor);
  }, [zoomAt]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return undefined;
    // Non-passive so preventDefault blocks page scroll while zooming the grid.
    el.addEventListener("wheel", onCanvasWheel, { passive: false });
    return () => el.removeEventListener("wheel", onCanvasWheel);
  }, [onCanvasWheel]);

  const toggleSummary = useCallback((pinId, force) => {
    setSummaryPinId((prev) => {
      if (force === false) return prev === pinId ? null : prev;
      if (force === true) return pinId;
      return prev === pinId ? null : pinId;
    });
  }, []);

  useEffect(() => {
    if (summaryPinId) return;
    setSelectedIds(new Set());
    setBounceId(null);
    setBoundAnimateIds(new Set());
  }, [summaryPinId]);

  const syncCloseHistory = useCallback(() => {
    onCloseHistoryChangeRef.current?.({
      canUndo: closeUndoRef.current.length > 0,
      canRedo: closeRedoRef.current.length > 0,
    });
  }, []);

  const snapshotCloseState = useCallback((pinId) => ({
    pinId,
    layouts: cloneLayouts(pinApisRef.current[pinId]?.getLayouts?.() || {}),
    heading: Number(headingSnapRef.current[pinId]) || 0,
    confirmedSides: [...(confirmedSnapRef.current?.[pinId] || [])],
  }), []);

  const applyCloseHistory = useCallback((entry) => {
    if (!entry?.pinId) return;
    const api = pinApisRef.current[entry.pinId];
    api?.setLayoutsAndPublish?.(() => cloneLayouts(entry.layouts), { commit: true, skipUndo: true });
    if (setGridHeadingOffsetByPinId) {
      setGridHeadingOffsetByPinId((prev) => ({ ...prev, [entry.pinId]: entry.heading }));
    }
    if (setConfirmedLegsByPinId) {
      setConfirmedLegsByPinId((prev) => ({ ...prev, [entry.pinId]: [...(entry.confirmedSides || [])] }));
    }
  }, [setGridHeadingOffsetByPinId, setConfirmedLegsByPinId]);

  const captureCloseUndo = useCallback((pinId, layoutSnap) => {
    if (!pinId || pinId !== focusedPinIdRef.current) return;
    const layouts = layoutSnap?.layouts
      ?? cloneLayouts(pinApisRef.current[pinId]?.getLayouts?.() || {});
    closeUndoRef.current.push({
      pinId,
      layouts,
      heading: Number(headingSnapRef.current[pinId]) || 0,
      confirmedSides: [...(confirmedSnapRef.current?.[pinId] || [])],
    });
    if (closeUndoRef.current.length > 50) closeUndoRef.current.shift();
    closeRedoRef.current = [];
    syncCloseHistory();
  }, [syncCloseHistory]);

  const undoCloseView = useCallback(() => {
    const entry = closeUndoRef.current.pop();
    if (!entry) return;
    closeRedoRef.current.push(snapshotCloseState(entry.pinId));
    if (closeRedoRef.current.length > 50) closeRedoRef.current.shift();
    applyCloseHistory(entry);
    syncCloseHistory();
  }, [applyCloseHistory, snapshotCloseState, syncCloseHistory]);

  const redoCloseView = useCallback(() => {
    const entry = closeRedoRef.current.pop();
    if (!entry) return;
    closeUndoRef.current.push(snapshotCloseState(entry.pinId));
    if (closeUndoRef.current.length > 50) closeUndoRef.current.shift();
    applyCloseHistory(entry);
    syncCloseHistory();
  }, [applyCloseHistory, snapshotCloseState, syncCloseHistory]);

  /** User verdict on a zero-volume leg: keep it drawn solid (real) or shaded. */
  const toggleConfirmedLeg = useCallback((pinId, side, on) => {
    if (!setConfirmedLegsByPinId) return;
    const cur = Array.isArray(confirmedSnapRef.current?.[pinId])
      ? confirmedSnapRef.current[pinId]
      : [];
    const next = on ? [...new Set([...cur, side])] : cur.filter((s) => s !== side);
    if (next.length === cur.length && next.every((s, i) => s === cur[i])) return;
    captureCloseUndo(pinId);
    setConfirmedLegsByPinId((prev) => ({ ...prev, [pinId]: next }));
  }, [setConfirmedLegsByPinId, captureCloseUndo]);

  const setHeading = useCallback((pinId, deg) => {
    if (!setGridHeadingOffsetByPinId) return;
    const next = Math.max(-45, Math.min(45, Math.round(Number(deg) || 0)));
    const cur = Number(headingSnapRef.current[pinId]) || 0;
    if (cur === next) return;
    captureCloseUndo(pinId);
    setGridHeadingOffsetByPinId((prev) => ({ ...prev, [pinId]: next }));
  }, [setGridHeadingOffsetByPinId, captureCloseUndo]);

  /** Manual override when stored; otherwise lean of the corridor toward the nearest neighbor. */
  const effectiveHeadingByPinId = useMemo(() => {
    const out = {};
    for (const pin of geoPins) {
      const stored = gridHeadingOffsetByPinId?.[pin.id];
      if (stored != null && Number.isFinite(Number(stored))) {
        out[pin.id] = Number(stored);
      } else {
        out[pin.id] = estimateCorridorHeadingDeg(pin, geoPins);
      }
    }
    return out;
  }, [geoPins, gridHeadingOffsetByPinId]);

  headingSnapRef.current = effectiveHeadingByPinId;
  confirmedSnapRef.current = confirmedLegsByPinId || {};

  useEffect(() => {
    closeUndoRef.current = [];
    closeRedoRef.current = [];
    syncCloseHistory();
  }, [focusedPinId, syncCloseHistory]);

  useEffect(() => {
    if (!focusedPinId) return undefined;
    const onKey = (e) => {
      const tag = String(e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        undoCloseView();
        return;
      }
      if (
        (e.ctrlKey || e.metaKey)
        && (String(e.key).toLowerCase() === "y" || (e.shiftKey && String(e.key).toLowerCase() === "z"))
      ) {
        e.preventDefault();
        e.stopPropagation();
        redoCloseView();
        return;
      }
      if (e.key !== "Escape") return;
      if (selectedIdsRef.current.size) return;
      exitCloseView();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusedPinId, exitCloseView, undoCloseView, redoCloseView]);

  useEffect(() => {
    if (!closeHistoryApiRef) return undefined;
    closeHistoryApiRef.current = { undo: undoCloseView, redo: redoCloseView };
    return () => {
      closeHistoryApiRef.current = null;
    };
  }, [closeHistoryApiRef, undoCloseView, redoCloseView]);

  useEffect(() => () => {
    onCloseHistoryChangeRef.current?.({ canUndo: false, canRedo: false });
  }, []);

  useEffect(() => {
    onSelectedIdsChange?.(selectedIds);
  }, [selectedIds, onSelectedIdsChange]);

  useEffect(() => {
    onBounceIdChange?.(bounceId);
  }, [bounceId, onBounceIdChange]);

  useEffect(() => {
    if (!bounceId) return undefined;
    const t = window.setTimeout(() => setBounceId(null), 1500);
    return () => window.clearTimeout(t);
  }, [bounceId]);

  const registerPinApi = useCallback((pinId, api) => {
    if (!api) {
      delete pinApisRef.current[pinId];
      return;
    }
    pinApisRef.current[pinId] = api;
  }, []);

  const setActive = useCallback((pinId) => {
    setActivePinId((prev) => {
      if (prev === pinId) return prev;
      setSelectedIds(new Set());
      setBounceId(null);
      return pinId;
    });
  }, []);

  const onPickRow = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setBounceId(id);
  }, []);

  const selectApproachArrows = useCallback((pinId, approach) => {
    if (!pinId || !approach) return;
    setActive(pinId);
    const api = pinApisRef.current[pinId];
    const ids = arrowIdsForApproach(api?.getLayouts?.() || {}, approach);
    setBoundAnimateIds(new Set(ids));
    setSelectedIds(new Set());
    setBounceId(null);
  }, [setActive]);

  const boundPulseKey = boundPulse
    ? `${boundPulse.pinId || ""}|${boundPulse.approach || ""}|${boundPulse.key || ""}`
    : "";
  useEffect(() => {
    if (!boundPulse?.pinId || !boundPulse?.approach) return;
    selectApproachArrows(boundPulse.pinId, boundPulse.approach);
  }, [boundPulseKey, boundPulse, selectApproachArrows]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setBounceId(null);
  }, []);

  const placeTemplate = useCallback((template) => {
    const pinId = activePinIdRef.current;
    const api = pinId ? pinApisRef.current[pinId] : null;
    if (!api) return null;
    const kind = ARROW_TEMPLATES.includes(template) ? template : "through";
    const byId = api.getLayouts();
    let approach = ARROW_APPROACHES.find((a) => !byId[`${a}-${kind}`]) || null;
    let id;
    if (approach) {
      id = `${approach}-${kind}`;
    } else {
      approach = "north";
      id = `manual-${kind}-${Date.now()}`;
    }
    const row = buildGridMapArrowRow(kind, approach, api.file, api.fromMin, api.toMin, id);
    const layout = defaultGridArrowLayout(row);
    if (String(id).startsWith("manual-")) {
      const n = Object.keys(byId).filter((k) => k.includes(kind)).length;
      layout.x += (n % 4) * 10;
      layout.y += Math.floor(n / 4) * 10;
    }
    api.setLayoutsAndPublish((prev) => ({ ...prev, [id]: layout }), { commit: true });
    setSelectedIds(new Set([id]));
    setBounceId(id);
    return id;
  }, []);

  const rotateSelected = useCallback((action, opts = {}) => {
    const pinId = activePinIdRef.current;
    const api = pinId ? pinApisRef.current[pinId] : null;
    if (!api) return false;
    const ids = [...selectedIdsRef.current];
    if (!ids.length) return false;
    const commit = opts.commit !== false;
    const faceRot = FACE_ROTATION_DEG[action];
    const delta = action === "left" ? -5 : action === "right" ? 5 : 0;
    if (faceRot == null && !delta) return false;
    api.setLayoutsAndPublish((prev) => {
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
      return changed ? next : prev;
    }, { commit });
    if (opts.bounce !== false) setBounceId(ids[ids.length - 1]);
    return true;
  }, []);

  const flipSelected = useCallback((axis) => {
    const pinId = activePinIdRef.current;
    const api = pinId ? pinApisRef.current[pinId] : null;
    if (!api) return false;
    const ids = [...selectedIdsRef.current];
    if (!ids.length) return false;
    const key = axis === "y" ? "flipY" : "flipX";
    api.setLayoutsAndPublish((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of ids) {
        const cur = next[id];
        if (!cur) continue;
        next[id] = {
          ...cur,
          [key]: !Boolean(cur[key] ?? (key === "flipX" ? cur.flipped : false)),
          ...(key === "flipX" ? { flipped: !Boolean(cur.flipX ?? cur.flipped) } : null),
        };
        changed = true;
      }
      return changed ? next : prev;
    }, { commit: true });
    setBounceId(ids[ids.length - 1]);
    return true;
  }, []);

  const commitLayouts = useCallback(() => {
    const pinId = activePinIdRef.current;
    const api = pinId ? pinApisRef.current[pinId] : null;
    // Live rotate uses commit:false; this snapshots the pre-gesture layouts for Undo.
    api?.setLayoutsAndPublish?.((prev) => prev, { commit: true });
  }, []);

  const deleteSelected = useCallback(() => {
    const pinId = activePinIdRef.current;
    const api = pinId ? pinApisRef.current[pinId] : null;
    if (!api) return false;
    const ids = [...selectedIdsRef.current];
    if (!ids.length) return false;
    api.setLayoutsAndPublish((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const id of ids) {
        if (!next[id]) continue;
        delete next[id];
        changed = true;
      }
      return changed ? next : prev;
    }, { commit: true });
    setSelectedIds(new Set());
    setBounceId(null);
    return true;
  }, []);

  useEffect(() => {
    if (!flowTypeSelected && focusedPinId) {
      setFocusedPinId(null);
      setSummaryPinId(null);
      setView({ x: 0, y: 0, k: 1, animate: true });
    }
  }, [flowTypeSelected, focusedPinId]);

  useEffect(() => {
    if (!toolsApiRef) return undefined;
    if (!flowTypeSelected) {
      toolsApiRef.current = null;
      return () => {
        toolsApiRef.current = null;
      };
    }
    toolsApiRef.current = {
      placeTemplate,
      rotateSelected,
      flipSelected,
      commitLayouts,
      deleteSelected,
      hasSelection: () => selectedIdsRef.current.size > 0,
      setArrowSize: (n) => {
        const size = Math.max(16, Math.min(72, Number(n) || ARROW_SIZE_DEFAULT));
        setArrowSize(size);
      },
      getArrowSize: () => arrowSizeRef.current,
    };
    return () => {
      toolsApiRef.current = null;
    };
  }, [toolsApiRef, placeTemplate, rotateSelected, flipSelected, commitLayouts, deleteSelected, flowTypeSelected]);

  useEffect(() => {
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
  }, [clearSelection, deleteSelected]);

  if (!pins.length) {
    return (
      <div className="relative flex h-full w-full flex-col bg-slate-100">
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-sm font-semibold text-slate-800">No locations pinned yet</p>
          <p className="max-w-sm text-xs text-slate-500">
            Open View Whole Map to place pins, then return here to arrange direction legs.
          </p>
        </div>
        <div className="pointer-events-none absolute bottom-3 left-3 z-20">
          <LegsCompass />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={canvasRef}
      className="relative h-full w-full overflow-hidden bg-slate-100"
      style={{ cursor: panning ? "grabbing" : "grab", touchAction: "none" }}
      onPointerDown={onCanvasPointerDown}
    >
      {/* Grid paper follows the camera so panning reads as movement — always light */}
      <div
        className="pointer-events-none absolute inset-0 opacity-50"
        style={{
          backgroundImage:
            "linear-gradient(#cbd5e1 1px, transparent 1px), linear-gradient(90deg, #cbd5e1 1px, transparent 1px)",
          backgroundSize: `${24 * view.k}px ${24 * view.k}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
          transition: view.animate
            ? "background-size 520ms cubic-bezier(0.22, 0.61, 0.36, 1), background-position 520ms cubic-bezier(0.22, 0.61, 0.36, 1)"
            : "none",
        }}
        aria-hidden
      />

      <div
        className="absolute inset-0"
        data-grid-zoom-surface="1"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
          transformOrigin: "0 0",
          transition: view.animate
            ? "transform 520ms cubic-bezier(0.22, 0.61, 0.36, 1)"
            : "none",
          willChange: "transform",
        }}
      >
        {/* Close view: hide corridor guides, neighbor links, and other pins. */}
        {!focusedPinId ? (
          <>
            <CorridorRoads geo={geo} d={false} />
            <NeighborLegConnectors
              pins={geoPins}
              positionsById={positionsById}
              headingByPinId={effectiveHeadingByPinId}
              width={canvasSize.w}
              height={canvasSize.h}
            />
            <LegApproachStreetLabels
              pins={geoPins}
              positionsById={positionsById}
              headingByPinId={effectiveHeadingByPinId}
              width={canvasSize.w}
              height={canvasSize.h}
            />
          </>
        ) : null}

        {geoPins.map((pin) => {
          if (focusedPinId && pin.id !== focusedPinId) return null;
          const pos = positionsById[pin.id];
          if (!pos) return null;
          return (
            <LegNode
              key={pin.id}
              pin={pin}
              locCode={String(labels[pin.id] || "").trim()}
              displayName={pinDisplayNames?.[pin.id] ?? ""}
              file={pinFileMap?.[pin.id] || null}
              geometryFile={pinGeometryFileMap?.[pin.id] || pinFileMap?.[pin.id] || null}
              fromMin={fromMin}
              toMin={toMin}
              neighborPins={pins}
              active={activePinId === pin.id}
              focused={focusedPinId === pin.id}
              disabled={!flowTypeSelected}
              selectedIds={selectedIds}
              bounceId={bounceId}
              animateIds={boundAnimateIds}
              onActivate={() => setActive(pin.id)}
              onOpenExactMap={() => onOpenTrafficFlow?.(pin.id)}
              onCloseView={() => toggleCloseView(pin.id)}
              onArrowsChange={(list) => {
                setPinGridArrowsById?.((prev) => ({
                  ...prev,
                  [pin.id]: list || [],
                }));
              }}
              onPickRow={onPickRow}
              registerPinApi={registerPinApi}
              headingOffsetDeg={Number(effectiveHeadingByPinId[pin.id]) || 0}
              onSetHeading={(deg) => setHeading(pin.id, deg)}
              onCaptureUndo={(snap) => captureCloseUndo(pin.id, snap)}
              arrowSize={arrowSize}
              summaryOpen={summaryPinId === pin.id}
              onToggleSummary={(force) => {
                setActive(pin.id);
                toggleSummary(pin.id, force);
              }}
              onSelectApproach={(approach) => selectApproachArrows(pin.id, approach)}
              iterateChecked={selectedKeys.includes(pin.id)}
              onIterateChange={(on) => toggleNodeSelection?.(pin.id, on)}
              confirmedSides={confirmedLegsByPinId?.[pin.id] || EMPTY_SIDES}
              onToggleSide={setConfirmedLegsByPinId
                ? (side, on) => toggleConfirmedLeg(pin.id, side, on)
                : null}
              savedArrows={pinGridArrowsById?.[pin.id] ?? null}
              uiScale={1}
              left={pos.x}
              top={pos.y}
              d={d}
            />
          );
        })}
      </div>

      {!flowTypeSelected ? (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-slate-100/55 backdrop-blur-[1px]">
          <div
            className="rounded-xl border border-amber-300 bg-amber-50/95 px-5 py-3 text-center text-amber-950 shadow-xl"
          >
            <p className="text-sm font-semibold">Please select a flow type</p>
            <p className="mt-1 text-[11px] text-amber-800/80">
              Legs stay visible — check Bikes, Cars, or HT in Filters to enable volumes and tools.
            </p>
          </div>
        </div>
      ) : null}

      {focusedPinId && flowTypeSelected ? (
        <div
          className="absolute right-3 top-3 z-30 flex w-[10.5rem] flex-col items-stretch gap-1.5"
          data-no-pan="1"
        >
          <button
            type="button"
            onClick={exitCloseView}
            className={`w-full rounded-md border px-2.5 py-1.5 text-[11px] font-semibold shadow-md ${legBtnClass(d, "amber")}`}
          >
            Exit close view (Esc)
          </button>
          <button
            type="button"
            onClick={() => onOpenTrafficFlow?.(focusedPinId)}
            className={`w-full rounded-md border px-2.5 py-1.5 text-[11px] font-semibold shadow-md ${legBtnClass(d)}`}
          >
            view exact map
          </button>
          <button
            type="button"
            onClick={() => toggleSummary(focusedPinId)}
            className={`w-full rounded-md border px-2.5 py-1.5 text-[11px] font-semibold shadow-md ${legBtnClass(d, summaryPinId === focusedPinId ? "active" : "blue")}`}
          >
            view data summary
          </button>
        </div>
      ) : null}

      {focusedPinId && summaryPinId === focusedPinId && flowTypeSelected ? (
        <LegsSummaryPanel
          file={pinFileMap?.[focusedPinId] || null}
          fromMin={fromMin}
          toMin={toMin}
          open
          onClose={() => setSummaryPinId(null)}
          d={d}
          large
          onBoundSelect={(approach) => selectApproachArrows(focusedPinId, approach)}
        />
      ) : null}

      <div
        className="absolute bottom-3 right-3 z-30 flex flex-col gap-1"
        data-no-pan="1"
      >
        <button
          type="button"
          onClick={() => zoomByButton(1)}
          title="Zoom in (scroll)"
          className={`flex h-8 w-8 items-center justify-center rounded-md border text-lg font-bold shadow-md ${
            d
              ? "border-[#1e3052] bg-[#0b1730] text-slate-100 hover:bg-[#122447]"
              : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
          }`}
        >
          +
        </button>
        <button
          type="button"
          onClick={() => zoomByButton(-1)}
          title="Zoom out (scroll)"
          className={`flex h-8 w-8 items-center justify-center rounded-md border text-lg font-bold shadow-md ${
            d
              ? "border-[#1e3052] bg-[#0b1730] text-slate-100 hover:bg-[#122447]"
              : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
          }`}
        >
          −
        </button>
      </div>

      <div className="pointer-events-none absolute bottom-3 left-3 z-20">
        <LegsCompass />
      </div>
    </div>
  );
}

export default BtFlowLegsView;
