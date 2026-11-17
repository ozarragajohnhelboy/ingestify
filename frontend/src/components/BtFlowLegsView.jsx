import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ARROW_APPROACHES,
  ARROW_TEMPLATES,
  FACE_ROTATION_DEG,
  approachFromArrowId,
  syncLayoutDirection,
} from "../lib/flowArrowDraw.js";
import {
  APPROACH_OPPOSITE,
  AUTO_PLOT_ARROW_TEMPLATES,
  BOUND_REVEAL_ARROW_TEMPLATES,
  boundRevealShowsApproach,
  figureRevealApproaches,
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
import {
  estimateIntersectionApproaches,
  estimateCorridorHeadingDeg,
  atrPhysicalSides,
  atrThroughAxisFromFile,
  isAtrLocIndex,
  pinIsAtrStation,
  startSlotValues,
  throughAxisFromHeadingDeg,
  bearingDeg,
  buildLocationStreetLookup,
  badgesForPinPair,
  comparisonBadgeBoundLabel,
  comparisonBadgeTooltip,
  comparisonToneClass,
  geocodeStreetFitsApproach,
  locationRowKey,
  normalizeLocIndex,
  resolvePinLocDisplay,
  sortComparisonBadgesByBound,
  streetNameForApproach,
  streetNameForCorridorPair,
  streetNameForPinApproach,
  streetsMatch,
  corridorPairsForGridView,
} from "../lib/flowCompareCore.js";
import { remapBoundLabel, remapSlotValuesForOrientation } from "../lib/locationOrientation.js";
import { corridorStreetSamplePoint, legStreetSamplePoint, reverseGeocodeStreetBatch } from "../lib/reverseGeocodeStreet.js";
import {
  atrThroughAxisFromPairs,
  locPairKey,
  occupiedSidesByLocCode,
  pinLocCode,
} from "../lib/corridorOverrides.js";
import { flowTypeSelectHint } from "../lib/atrView.js";
import {
  FlowArrowsCanvas,
  SVG_SIZE,
  defaultGridArrowLayout,
  orientedBoundArrowLayout,
  resolveGridArrowLayout,
} from "./FlowArrowsCanvas.jsx";
import {
  IntersectionSchematic,
  LegRotateShadow,
  LEG_TIP,
  rotateAboutCentre,
} from "./IntersectionSchematic.jsx";
import {
  headingFromRotatePointer,
  rotatePreviewMoved,
  rotatePreviewTransform,
  ROTATE_SHADOW_OPACITY,
  setRotatePreviewEls,
} from "../lib/legRotatePreview.js";
import {
  alignViewToScreen,
  cameraTransformCss,
  cameraTransitionCss,
  clampViewToContent,
  consumeWheelZoomDelta,
  DEFAULT_GRID_VIEW,
  fitOverviewToPositions,
  gridViewForMapBounds,
  gridZoomFloor,
  layoutCorridorLink,
  NODE_FRAME_PAD,
  NODE_FRAME_PX,
  NODE_PX,
  projectPinsToMeterXY,
  atrHeadingOnTmcCorridor,
  connectionHeadingTurns,
  screenToWorld,
  wheelDeltaPixels,
  worldOverlayBox,
  worldToScreen,
  ZOOM_ABS_MIN,
  ZOOM_MAX,
  ZOOM_MIN,
} from "../lib/flowViewSync.js";
import { ApproachSummaryTable } from "./ApproachSummaryTable.jsx";

/**
 * Keep schematics from overlapping: the geographic layout is scaled uniformly
 * until the closest pair of nodes is at least this far apart.
 */
const MIN_NODE_GAP_PX = Math.round(NODE_FRAME_PX * 1.35);

/**
 * ATR midblock axis from the report it counted, else the corridor dash, else
 * its own road, else nearest-pin heading. The counted movements are which
 * road it sits on; a dash to a pin on another street must not flip that.
 */
function atrThroughAxisForPin(pin, locCode, corridorPairs, labels, neighbors, roadAxisByPinId = null, file = null) {
  if (!isAtrLocIndex(locCode)) return null;
  return atrThroughAxisFromFile(file)
    || atrThroughAxisFromPairs(locCode, corridorPairs, labels)
    || roadAxisByPinId?.[pin.id]
    || throughAxisFromHeadingDeg(estimateCorridorHeadingDeg(pin, neighbors))
    || "ns";
}

/**
 * Older builds saved a neighbor-lean or a 90° east–west heading as this ATR's
 * tilt just from opening its close view. That is not a manual rotate, and it
 * would keep the ATR's own N/S or E/W arms lying on the wrong axis.
 */
function storedAtrTiltIsAutoGuess(pin, stored, neighbors, labels) {
  if (!pinIsAtrStation(pin, labels)) return false;
  const n = normalizeHeadingDeg(stored);
  if (Math.abs(n) < 1 || Math.abs(Math.abs(n) - 90) < 1) return true;
  const lean = cardinalDeviationDeg(estimateCorridorHeadingDeg(pin, neighbors));
  return Math.abs(n - normalizeHeadingDeg(lean)) < 1;
}

/** Stable empty array so LegNode memo deps do not churn. */
const EMPTY_SIDES = [];

/** Close-view: fill ~70% of the shorter canvas side with one schematic frame. */
const CLOSE_VIEW_FILL = 0.70;
/**
 * Overview camera when entering Grid View: all schematics' bbox fills this
 * fraction of the viewport (lower = more zoomed out on entry).
 */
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

/** Compact vertical action stack — below the blue frame (outside the ring). */
function LegActionStack({ children, uiScale = 1 }) {
  return (
    <div
      className="absolute left-1/2 z-30 flex flex-col items-stretch gap-1"
      style={{
        top: "100%",
        marginTop: "0.45rem",
        transform: `translate(-50%, 0) scale(${uiScale})`,
        transformOrigin: "center top",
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
  /** Grid view: clear the action stack under the blue frame. */
  belowActions = false,
  onBoundSelect = null,
  northApproach = null,
}) {
  if (!open) return null;

  return (
    <div
      className={`absolute z-40 rounded-lg border p-2.5 shadow-xl ${
        large
          ? "right-3 top-[7.5rem] w-[min(20rem,82vw)]"
          : `left-1/2 top-full w-[min(16rem,70vw)] ${belowActions ? "mt-[7.25rem]" : "mt-1"}`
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
        northApproach={northApproach}
      />
    </div>
  );
}

/**
 * Place legged nodes from conformal geographic XY (meter projection).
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
  const pad = NODE_FRAME_PX / 2 + 28;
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

/** Sit the compare tooltip beside a dash (perpendicular), not on the schematic. */
function compareTooltipTransform(outDx, outDy) {
  const absX = Math.abs(outDx);
  const absY = Math.abs(outDy);
  if (absX >= absY) {
    return outDx >= 0
      ? "translate(10px, -50%)"
      : "translate(calc(-100% - 10px), -50%)";
  }
  return outDy >= 0
    ? "translate(-50%, 10px)"
    : "translate(-50%, calc(-100% - 10px))";
}

function dashCompareHoverPlacement(segment, offsetPx = 28) {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const len = Math.hypot(dx, dy) || 1;
  let px = -dy / len;
  let py = dx / len;
  if (px + py < 0) {
    px = -px;
    py = -py;
  }
  return {
    x: (segment.x1 + segment.x2) / 2 + px * offsetPx,
    y: (segment.y1 + segment.y2) / 2 + py * offsetPx,
    transform: compareTooltipTransform(px, py),
  };
}

function GridComparisonTooltip({
  x,
  y,
  title,
  badges,
  labels,
  pinDisplayNames,
  d,
  transform = "translate(-50%, calc(-100% - 8px))",
  northApproachByPinId = {},
}) {
  if (!badges?.length || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const labelFor = (pinId) => resolvePinLocDisplay(pinDisplayNames?.[pinId], labels?.[pinId]) || pinId;
  return (
    <div
      className={`pointer-events-none absolute z-[45] w-max max-w-none rounded-lg border px-2.5 py-2 shadow-xl ring-1 ${
        d ? "border-[#1e3052] bg-[#0a1525]/95 text-slate-100 ring-black/30" : "border-slate-200 bg-white/95 text-slate-900 ring-black/5"
      }`}
      style={{
        left: x,
        top: y,
        transform,
      }}
      role="tooltip"
    >
      {title ? (
        <p className={`mb-1.5 whitespace-nowrap text-[10px] font-bold leading-tight ${d ? "text-slate-300" : "text-slate-600"}`}>
          {title}
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        {sortComparisonBadgesByBound(badges.map((badge) => ({
          ...badge,
          boundLabel: remapBoundLabel(
            comparisonBadgeBoundLabel(badge),
            northApproachByPinId?.[badge.aPinId],
          ),
        }))).map((badge) => {
          const bound = comparisonBadgeBoundLabel(badge);
          return (
            <span
              key={badge.id}
              title={comparisonBadgeTooltip(badge, labelFor)}
              className={`inline-flex w-max shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold leading-none ${comparisonToneClass(badge.cmp.tone, d)}`}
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
              <span className="whitespace-nowrap">{badge.cmp.text}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

function corridorStreetFromLocations(pinLocById, aId, fromSide, bId, toSide) {
  const fromLoc = pinLocById?.[aId];
  const toLoc = pinLocById?.[bId];
  return streetNameForApproach(fromLoc, fromSide) || streetNameForApproach(toLoc, toSide) || "";
}

/**
 * Hover target for corridor dash compare tooltips — kept tight to the visible
 * stroke so percentages don't appear when the cursor is merely near the link.
 */
const CORRIDOR_DASH_HIT_PX = 7;

/**
 * Dashed links between pins that share a corridor (not merely nearest-east).
 * Pairing stays geographic; attach uses the rotated schematic tip that faces
 * the neighbor in layout space so a stretched bbox cannot leave the dash
 * floating off the road. Skip-hops that cut through another node are dropped.
 * Street labels prefer project location street fields; otherwise reverse-geocode
 * the geographic midpoint with Google Geocoder.
 */
function NeighborLegConnectors({
  pins,
  corridorPairs,
  locByIndex,
  mapsReady = false,
  positionsById,
  headingByPinId = {},
  comparisonBadges = [],
  labels = {},
  pinDisplayNames = {},
  onCompareHover = null,
  pinLocById = {},
  connectionEditMode = false,
  selectedCorridorKey = null,
  onSelectCorridor = null,
  onRememberCorridorStreet = null,
  width,
  height,
  viewScale = 1,
}) {
  const segments = useMemo(() => {
    const list = (pins || []).filter(
      (p) => p && positionsById?.[p.id] && Number.isFinite(p.lat) && Number.isFinite(p.lng),
    );
    if (list.length < 2) return [];

    const tipAt = (pinId, side) => {
      const center = positionsById[pinId];
      const tip = LEG_TIP[side];
      if (!center || !tip) return center;
      const angle = normalizeHeadingDeg(Number(headingByPinId?.[pinId]) || 0);
      const at = rotateAboutCentre(tip, angle);
      const scale = NODE_PX / SVG_SIZE;
      return {
        x: center.x + (at.x - 200) * scale,
        y: center.y + (at.y - 200) * scale,
      };
    };

    const pairs = corridorPairsForGridView(corridorPairs || [], labels);
    return pairs.map(({ a, b, key, approachA, approachB, street, manual }) => {
      const layout = layoutCorridorLink(
        a.id,
        b.id,
        positionsById,
        headingByPinId?.[a.id],
        headingByPinId?.[b.id],
      );
      if (!layout && !approachA && !approachB) return null;
      const fromSide = approachA || layout?.fromSide;
      const toSide = approachB || layout?.toSide;
      if (!fromSide || !toSide) return null;
      const p1 = tipAt(a.id, fromSide);
      const p2 = tipAt(b.id, toSide);
      if (!p1 || !p2) return null;
      const sample = corridorStreetSamplePoint(a, b);
      // The leg's locations-list street wins over a drive that stepped onto
      // the cross street. Manual links keep the name the user already set.
      const driven = String(street || "").trim();
      const listed = manual ? "" : streetNameForCorridorPair(a, b, locByIndex, approachA);
      const streetHint = manual
        ? driven
        : ((listed && (!driven || !streetsMatch(driven, listed))) ? listed : (driven || listed));
      return {
        key,
        aId: a.id,
        bId: b.id,
        locA: String(labels?.[a.id] || a.label || "").trim(),
        locB: String(labels?.[b.id] || b.label || "").trim(),
        locKey: locPairKey(pinLocCode(a, labels), pinLocCode(b, labels)),
        fromSide,
        toSide,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        midLat: sample?.lat ?? (Number(a.lat) + Number(b.lat)) / 2,
        midLng: sample?.lng ?? (Number(a.lng) + Number(b.lng)) / 2,
        streetHint,
        manual: Boolean(manual),
      };
    }).filter(Boolean);
  }, [pins, corridorPairs, locByIndex, positionsById, headingByPinId, labels]);

  const labelForLoc = useCallback((pinId, fallback = "") => {
    const code = normalizeLocIndex(labels?.[pinId] || fallback);
    return code ? `Loc ${code}` : resolvePinLocDisplay(pinDisplayNames?.[pinId], labels?.[pinId]) || "Loc";
  }, [labels, pinDisplayNames]);

  const showSegmentCompare = useCallback((segment) => {
    const badges = badgesForPinPair(comparisonBadges, segment.aId, segment.bId);
    if (!badges.length) {
      onCompareHover?.(null);
      return;
    }
    const place = dashCompareHoverPlacement(segment);
    const title = `${labelForLoc(segment.aId, segment.locA)} ↔ ${labelForLoc(segment.bId, segment.locB)}`;
    onCompareHover?.({
      x: place.x,
      y: place.y,
      title,
      badges,
      transform: place.transform,
    });
  }, [comparisonBadges, labelForLoc, onCompareHover]);

  const [streetByKey, setStreetByKey] = useState(() => ({}));

  useEffect(() => {
    const needsGeocode = segments.filter((s) => !s.streetHint && !s.manual);
    if (!needsGeocode.length) {
      setStreetByKey({});
      return undefined;
    }
    let cancelled = false;
    const snapshot = needsGeocode.map((s) => ({
      key: s.key,
      aId: s.aId,
      bId: s.bId,
      fromSide: s.fromSide,
      toSide: s.toSide,
      midLat: s.midLat,
      midLng: s.midLng,
    }));
    const run = async () => {
      const next = {};
      for (const s of snapshot) {
        const known = corridorStreetFromLocations(
          pinLocById,
          s.aId,
          s.fromSide,
          s.bId,
          s.toSide,
        );
        if (known) next[s.key] = known;
      }
      const pending = snapshot.filter((s) => !next[s.key]);
      if (pending.length) {
        const batch = await reverseGeocodeStreetBatch(
          pending.map((s) => ({ key: s.key, lat: s.midLat, lng: s.midLng })),
          { concurrency: 4, googleOnly: true },
        );
        for (const s of pending) {
          const raw = batch[s.key];
          if (!raw) continue;
          const fitted = geocodeStreetFitsApproach(raw, pinLocById[s.aId], s.fromSide)
            || geocodeStreetFitsApproach(raw, pinLocById[s.bId], s.toSide);
          if (fitted) next[s.key] = fitted;
        }
      }
      if (!cancelled) setStreetByKey(next);
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [segments, pinLocById, mapsReady]);

  useEffect(() => {
    if (!onRememberCorridorStreet) return;
    for (const s of segments) {
      const name = String(s.streetHint || streetByKey[s.key] || "").trim();
      if (s.locKey && name) onRememberCorridorStreet(s.locKey, name);
    }
  }, [segments, streetByKey, onRememberCorridorStreet]);

  if (!segments.length || !width || !height) return null;

  const overlay = worldOverlayBox(
    segments.flatMap((s) => [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }]),
    width,
    height,
  );
  const scale = Number.isFinite(viewScale) && viewScale > 0 ? viewScale : 1;

  return (
    <svg
      className="absolute z-[5] overflow-visible"
      style={{
        left: overlay.left,
        top: overlay.top,
        width: overlay.width,
        height: overlay.height,
      }}
      viewBox={`${overlay.left} ${overlay.top} ${overlay.width} ${overlay.height}`}
      preserveAspectRatio="none"
      aria-hidden={!connectionEditMode}
    >
      {segments.map((s) => {
        const street = s.streetHint || streetByKey[s.key] || "";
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
        const showLabel = Boolean(street) && len * scale >= 48;
        const hasCompare = badgesForPinPair(comparisonBadges, s.aId, s.bId).length > 0;
        const selected = Boolean(connectionEditMode && selectedCorridorKey && s.locKey === selectedCorridorKey);
        const hitEnabled = connectionEditMode || hasCompare;
        return (
          <g key={s.key}>
            <line
              x1={s.x1}
              y1={s.y1}
              x2={s.x2}
              y2={s.y2}
              stroke="transparent"
              strokeWidth={connectionEditMode ? 14 : CORRIDOR_DASH_HIT_PX}
              strokeLinecap="round"
              style={{
                pointerEvents: hitEnabled ? "stroke" : "none",
                cursor: connectionEditMode ? "pointer" : hasCompare ? "help" : "default",
              }}
              data-no-pan="1"
              onMouseEnter={hasCompare ? () => showSegmentCompare(s) : undefined}
              onMouseLeave={hasCompare ? () => onCompareHover?.(null) : undefined}
              onClick={connectionEditMode ? (e) => {
                e.stopPropagation();
                onSelectCorridor?.(s.locKey);
              } : undefined}
            />
            <line
              x1={s.x1}
              y1={s.y1}
              x2={s.x2}
              y2={s.y2}
              stroke={selected ? "#22d3ee" : "#d97706"}
              strokeWidth={selected ? 4 : 2.5}
              strokeDasharray="10 8"
              strokeLinecap="round"
              opacity={selected ? 1 : 0.8}
              style={{ pointerEvents: "none" }}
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

/**
 * Street labels on approach tips that have no corridor dashed link.
 * Samples a point along the cardinal from the pin, reverse-geocodes,
 * and draws the same green pill style as corridor mid labels.
 */
function LegApproachStreetLabels({
  pins,
  corridorPairs,
  locByIndex,
  mapsReady = false,
  positionsById,
  headingByPinId = {},
  pinLocById = {},
  legsWithVolumeByPinId = null,
  confirmedLegsByPinId = {},
  roadLegsByPinId = null,
  roadSnappedPinIds = null,
  atrSidesByPinId = null,
  width,
  height,
  viewScale = 1,
}) {
  const labels = useMemo(() => {
    const list = (pins || []).filter(
      (p) => p && positionsById?.[p.id] && Number.isFinite(p.lat) && Number.isFinite(p.lng),
    );
    if (!list.length) return [];

    /** Sides already covered by a corridor midpoint label. */
    const linked = new Set();
    const pairs = corridorPairs || [];
    for (const { a, b, approachA, approachB } of pairs) {
      const layout = layoutCorridorLink(
        a.id,
        b.id,
        positionsById,
        headingByPinId?.[a.id],
        headingByPinId?.[b.id],
      );
      const fromSide = approachA || layout?.fromSide;
      const toSide = approachB || layout?.toSide;
      if (!fromSide || !toSide) continue;
      linked.add(`${a.id}:${fromSide}`);
      linked.add(`${b.id}:${toSide}`);
    }

    const tipAt = (pinId, side) => {
      const center = positionsById[pinId];
      const tip = LEG_TIP[side];
      if (!center || !tip) return null;
      const angleDeg = normalizeHeadingDeg(Number(headingByPinId?.[pinId]) || 0);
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
      const withVolume = legsWithVolumeByPinId?.get(pin.id);
      const confirmed = new Set(confirmedLegsByPinId?.[pin.id] || []);
      const heading = Number(headingByPinId?.[pin.id]) || 0;
      const roadLegs = roadLegsByPinId?.[pin.id] || null;
      const atrSides = atrSidesByPinId?.[pin.id];
      for (const side of ["north", "south", "east", "west"]) {
        if (Array.isArray(atrSides) && !atrSides.includes(side)) continue;
        if (withVolume && !withVolume.has(side) && !confirmed.has(side)) continue;
        const linkKey = `${pin.id}:${side}`;
        if (linked.has(linkKey)) continue;
        const listed = streetNameForPinApproach(pin, side, locByIndex);
        const namedByRoad = String(roadLegs?.[side]?.name || "").trim();
        const streetHint = (listed && (!namedByRoad || !streetsMatch(namedByRoad, listed)))
          ? listed
          : (namedByRoad || listed);
        const sample = legStreetSamplePoint(pin, side, 100, heading);
        const tip = tipAt(pin.id, side);
        if (!sample || !tip) continue;
        out.push({
          key: linkKey,
          pinId: pin.id,
          side,
          x: tip.x,
          y: tip.y,
          cx: tip.cx,
          cy: tip.cy,
          lat: sample.lat,
          lng: sample.lng,
          streetHint,
          // A connected leg already has its road. The other legs still need
          // the street that actually leaves that side.
          allowGeocode: !namedByRoad,
        });
      }
    }
    return out;
  }, [
    pins,
    corridorPairs,
    locByIndex,
    positionsById,
    headingByPinId,
    legsWithVolumeByPinId,
    confirmedLegsByPinId,
    roadLegsByPinId,
    atrSidesByPinId,
  ]);

  const [streetByKey, setStreetByKey] = useState(() => ({}));

  useEffect(() => {
    const needsGeocode = labels.filter((s) => !s.streetHint && s.allowGeocode);
    if (!needsGeocode.length) {
      setStreetByKey({});
      return undefined;
    }
    let cancelled = false;
    const snapshot = needsGeocode.map((s) => ({
      key: s.key,
      pinId: s.pinId,
      side: s.side,
      lat: s.lat,
      lng: s.lng,
    }));
    const run = async () => {
      const next = {};
      for (const s of snapshot) {
        const known = s.streetHint || streetNameForApproach(pinLocById?.[s.pinId], s.side);
        if (known) next[s.key] = known;
      }
      const pending = snapshot.filter((s) => !next[s.key]);
      if (pending.length) {
        const batch = await reverseGeocodeStreetBatch(
          pending.map((s) => ({ key: s.key, lat: s.lat, lng: s.lng })),
          { concurrency: 4, googleOnly: true },
        );
        for (const s of pending) {
          const raw = batch[s.key];
          if (!raw) continue;
          const fitted = geocodeStreetFitsApproach(raw, pinLocById?.[s.pinId], s.side);
          if (fitted) next[s.key] = fitted;
        }
      }
      if (!cancelled) setStreetByKey(next);
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [labels, pinLocById, mapsReady]);

  if (!labels.length || !width || !height) return null;

  const scale = Number.isFinite(viewScale) && viewScale > 0 ? viewScale : 1;
  // 100-pin overview (k near 0.02) turns every tip pill into overlapping specks.
  // Default 30–40 pin overview stays at k ≥ 0.28, so labels remain.
  if (scale < 0.15) return null;

  const overlay = worldOverlayBox(
    labels.flatMap((s) => [{ x: s.x, y: s.y }, { x: s.cx, y: s.cy }]),
    width,
    height,
    NODE_PX + 220,
  );

  return (
    <svg
      className="pointer-events-none absolute z-[6] overflow-visible"
      style={{
        left: overlay.left,
        top: overlay.top,
        width: overlay.width,
        height: overlay.height,
      }}
      viewBox={`${overlay.left} ${overlay.top} ${overlay.width} ${overlay.height}`}
      preserveAspectRatio="none"
      aria-hidden
    >
      {labels.map((s) => {
        const street = s.streetHint || streetByKey[s.key] || "";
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
        // Clear of N/S/E/W tip chips (schematic tip + ~52px) and In/Out cells.
        const pastTip = 132;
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
  labels = {},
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
  /** When set, show U-turn for this approach (Data Summary bound click). */
  revealUturnApproach = null,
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
  iterateMode = false,
  onIterateFocus = null,
  connectionEditMode = false,
  connectionMark = null,
  onConnectionPinClick = null,
  onConnectionLegClick = null,
  occupiedConnectionSides = null,
  selectedConnectionSide = "",
  connectionPickActive = false,
  confirmedSides = [],
  onToggleSide,
  northApproach = null,
  onSetNorthApproach = null,
  savedArrows = null,
  throughAxis = null,
  onSlotEdit = null,
  uiScale = 1,
  left,
  top,
  d,
}) {
  const [hovered, setHovered] = useState(false);
  const rotateDragRef = useRef(null);
  const rotateShadowRef = useRef(null);
  const angleReadoutRef = useRef(null);
  const structureFile = geometryFile || file;

  /** Physical legs from every Flow Type at this loc, not the selected type. */
  const travelDirections = useMemo(
    () => locationTravelApproaches(structureFile),
    [structureFile],
  );

  const slotValues = useMemo(
    () => (disabled || !file || fromMin == null || toMin == null
      ? null
      : startSlotValues(file, fromMin, toMin)),
    [disabled, file, fromMin, toMin],
  );

  const atrAxis = throughAxis === "ew" || throughAxis === "ns" ? throughAxis : null;

  const sides = useMemo(() => {
    if (atrAxis) return atrPhysicalSides(atrAxis);
    const fromTravel = new Set(physicalSidesFromTravel(travelDirections));
    const fromSlots = new Set(physicalSidesFromSlotValues(slotValues));
    const fromShown = new Set(physicalSidesFromSlotValues(
      remapSlotValuesForOrientation(slotValues, northApproach),
    ));
    return ["north", "south", "east", "west"].filter(
      (s) => fromTravel.has(s) || fromSlots.has(s) || fromShown.has(s),
    );
  }, [atrAxis, travelDirections, slotValues, northApproach]);

  const extraLegs = useMemo(
    () => (atrAxis ? [] : activeExtraLegs(structureFile, null, null)),
    [atrAxis, structureFile],
  );

  const geometryTravel = travelDirections;

  /** Stable key so arrow seeding re-runs when the user confirms a leg. */
  const confirmedKey = useMemo(
    () => [...(confirmedSides || [])].sort().join(","),
    [confirmedSides],
  );

  /**
   * Per-pin schematic tilt in free degrees (−180…180]. Manual rotate must not
   * fold through cardinalDeviationDeg (±45 wrap) or the dial snaps at −45→+45.
   */
  const angleDeg = useMemo(() => {
    if (!Number.isFinite(Number(headingOffsetDeg))) return 0;
    return normalizeHeadingDeg(headingOffsetDeg);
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

    const tipKey = Object.entries(slotValues || {})
      .filter(([, v]) => Number(v) > 0)
      .map(([k]) => k)
      .sort()
      .join(",");
    const seedKey = `${pin.id}|${file?.file_name || ""}|${fromMin}|${toMin}|${confirmedKey}|${geometryTravel.join(",")}|${tipKey}`;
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
      slotValues,
    });
    const next = {};
    for (const row of csvRows) {
      const layout = resolveGridArrowLayout(row, savedById[row.id]);
      next[row.id] = syncLayoutDirection(layout, "position");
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
    slotValues,
    publish,
  ]);

  const rows = useMemo(() => {
    if (disabled) return [];
    const list = [];
    const reveal = String(revealUturnApproach || "").toLowerCase();
    for (const layout of Object.values(layoutsById)) {
      if (!layout?.id) continue;
      const template = ARROW_TEMPLATES.includes(layout.template) ? layout.template : "through";
      const fromLayout = ARROW_APPROACHES.includes(layout.approach) ? layout.approach : "north";
      const approach = approachFromArrowId(layout.id, fromLayout) || fromLayout;
      // Default: through only. Bound select reveals L/R/U for that approach.
      // Toolbar / manual placements always stay visible (otherwise they look
      // "unplottable" unless a matching bound happens to be selected).
      if (template !== "through") {
        const isManual = String(layout.id).startsWith("manual-");
        if (!isManual && !boundRevealShowsApproach(reveal, approach)) continue;
      }
      list.push(buildGridMapArrowRow(template, approach, file, fromMin, toMin, layout.id));
    }
    list.sort((a, b) => String(a.code).localeCompare(String(b.code)));
    return list;
  }, [layoutsById, file, fromMin, toMin, disabled, revealUturnApproach]);

  // When Data Summary selects a bound, ensure L/R/U layouts exist for that approach
  // and snap the matching through back to the classic blue-shaft pose.
  useEffect(() => {
    if (disabled || !revealUturnApproach || !file || fromMin == null || toMin == null) return;
    const approaches = figureRevealApproaches(revealUturnApproach);
    if (!approaches.length) return;
    setLayoutsById((prev) => {
      const made = buildGridMapArrowRows(file, fromMin, toMin, {
        templates: BOUND_REVEAL_ARROW_TEMPLATES,
        approaches,
        geometryApproaches: [...geometryTravel, ...approaches],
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
      publish(next);
      return next;
    });
  }, [disabled, revealUturnApproach, file, fromMin, toMin, geometryTravel, publish, northApproach]);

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
  // Action stack: selected leg only (not hover). Rotate dial: close view + hover.
  const showActionButtons = !disabled && active && !focused;
  // Hide hover chrome in Iterate Mode so it does not cover multi-select clicks.
  const showHoverChrome = !disabled && hovered && !iterateMode && !connectionEditMode;

  return (
    <div
      className={`absolute ${active ? "z-20" : connectionEditMode ? "z-[12]" : "z-10"} ${disabled ? "opacity-55" : ""}`}
      style={{
        left: left - NODE_FRAME_PX / 2,
        top: top - NODE_FRAME_PX / 2,
        width: NODE_FRAME_PX,
        height: NODE_FRAME_PX,
        pointerEvents: disabled ? "none" : undefined,
        cursor: connectionEditMode || iterateMode ? "pointer" : onSetHeading ? "default" : undefined,
        overflow: "visible",
        boxShadow: connectionMark === "pending"
          ? "0 0 0 3px #22d3ee"
          : undefined,
        borderRadius: connectionMark ? 12 : undefined,
      }}
      data-leg-node="1"
      data-can-rotate={onSetHeading ? "1" : undefined}
      data-no-pan="1"
      onPointerEnter={() => { if (!disabled) setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={(e) => {
        if (disabled) return;
        if (connectionEditMode) {
          if (e.target?.closest?.("[data-connection-leg-hit]")) return;
          if (!e.target?.closest?.("[data-connection-hub]")) return;
          onConnectionPinClick?.(pin.id);
          return;
        }
        // Iterate Mode: click toggles selection (multi-select / unselect).
        if (iterateMode) {
          onIterateChange?.(!iterateChecked);
          onIterateFocus?.(pin.id);
          return;
        }
        // Buttons / Iterate fire pointerdown on this node first — don't toggle off.
        const fromControl = e.target?.closest?.(
          "button, [role='checkbox'], [role='button'], [data-cardinal-edit], input, select, textarea, a, label",
        );
        if (!fromControl) {
          // Grid: click again to unselect. Close view: keep selected.
          onActivate?.(focused ? undefined : { toggle: true });
        }
        if (fromControl || !onSetHeading || e.button !== 0 || !(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        e.stopPropagation();
        const el = e.currentTarget;
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const startPointerAngle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
        rotateDragRef.current = {
          pointerId: e.pointerId,
          cx,
          cy,
          startPointerAngle,
          startHeading: angleDeg,
          lastHeading: angleDeg,
        };
        setRotatePreviewEls(rotateShadowRef.current, angleDeg);
        try {
          el.setPointerCapture?.(e.pointerId);
        } catch {
          // ignore
        }
      }}
      onPointerMove={(e) => {
        const drag = rotateDragRef.current;
        if (!drag || drag.pointerId !== e.pointerId || !onSetHeading) return;
        e.preventDefault();
        e.stopPropagation();
        const next = headingFromRotatePointer(
          drag.startHeading,
          drag.startPointerAngle,
          e.clientX,
          e.clientY,
          drag.cx,
          drag.cy,
        );
        drag.lastHeading = next;
        if (rotateShadowRef.current) {
          rotateShadowRef.current.style.transform = rotatePreviewTransform(next);
        }
        if (angleReadoutRef.current) {
          angleReadoutRef.current.textContent = `${Math.round(normalizeHeadingDeg(next))}°`;
        }
      }}
      onPointerUp={(e) => {
        const drag = rotateDragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        rotateDragRef.current = null;
        setRotatePreviewEls(rotateShadowRef.current, null);
        try {
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        } catch {
          // ignore
        }
        if (rotatePreviewMoved(drag.startHeading, drag.lastHeading)) {
          onSetHeading(drag.lastHeading, { undoFromHeading: drag.startHeading });
        } else if (angleReadoutRef.current) {
          angleReadoutRef.current.textContent = `${Math.round(angleDeg)}°`;
        }
      }}
      onPointerCancel={(e) => {
        const drag = rotateDragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        rotateDragRef.current = null;
        setRotatePreviewEls(rotateShadowRef.current, null);
        if (angleReadoutRef.current) {
          angleReadoutRef.current.textContent = `${Math.round(angleDeg)}°`;
        }
      }}
      title={onSetHeading ? "Ctrl+drag to preview rotate; release to apply" : undefined}
    >
      <div
        className={`relative h-full w-full overflow-visible rounded-2xl transition-shadow ${
          iterateChecked
            ? "ring-2 ring-amber-400/70"
            : active && !disabled
              ? "ring-2 ring-blue-400/60"
              : ""
        }`}
        aria-label={`Intersection ${locCode || ""}`}
      >
        {/* Inset schematic so pulled-out In/Out chips stay inside the blue ring. */}
        <div
          className="absolute overflow-visible"
          style={{
            left: NODE_FRAME_PAD,
            top: NODE_FRAME_PAD,
            width: NODE_PX,
            height: NODE_PX,
          }}
        >
        <div
          className="absolute inset-0 z-[10] overflow-visible"
        >
        <IntersectionSchematic
          locCode={locCode}
          sides={sides}
          extraLegs={extraLegs}
          angleDeg={angleDeg}
          confirmedSides={confirmedSides}
          onToggleSide={disabled || connectionEditMode || atrAxis ? null : onToggleSide}
          onPickConnectionSide={
            connectionEditMode && onConnectionLegClick
              ? (side) => onConnectionLegClick(pin.id, side)
              : null
          }
          occupiedSides={occupiedConnectionSides}
          selectedConnectionSide={selectedConnectionSide}
          connectionPickActive={connectionPickActive}
          northApproach={northApproach}
          onSetNorthApproach={disabled || connectionEditMode ? null : onSetNorthApproach}
          layer="roads"
          slotValues={slotValues}
          throughAxis={atrAxis}
          d={false}
        />
        {rows.length ? (
          <div
            className="pointer-events-none absolute inset-0 z-[8]"
            style={{
              // Match schematic road tilt so auto-plotted arrows follow the corridor.
              transform: `rotate(${angleDeg}deg)`,
              transformOrigin: "center center",
              overflow: "visible",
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
              showValues={Boolean(revealUturnApproach)}
              valueApproach={revealUturnApproach}
              alwaysAnimate={false}
              editable={!disabled}
              northApproach={northApproach}
              arrowSize={arrowSize}
              className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            />
          </div>
        ) : null}
        {/* In/Out counts above roads; arrows keep a higher z so drag near the
            selection ring / loc box does not vanish underneath chips. */}
        <div className="pointer-events-none absolute inset-0 z-[7]">
          <IntersectionSchematic
            locCode={locCode}
            sides={sides}
            extraLegs={extraLegs}
            angleDeg={angleDeg}
            layer="slots"
            slotValues={slotValues}
            onSlotCommit={onSlotEdit && !connectionEditMode
              ? (slotKey, raw) => onSlotEdit({ pinId: pin.id, slotKey, raw, fromMin, toMin, file })
              : null}
            northApproach={northApproach}
            throughAxis={atrAxis}
            d={false}
          />
        </div>
        </div>
        {onSetHeading ? (
          <div
            ref={rotateShadowRef}
            className="pointer-events-none absolute inset-0 z-[20] overflow-visible"
            style={{
              display: "none",
              opacity: ROTATE_SHADOW_OPACITY,
              transformOrigin: "center center",
            }}
            aria-hidden
          >
            <LegRotateShadow
              sides={sides}
              extraLegs={extraLegs}
              confirmedSides={confirmedSides}
              throughAxis={atrAxis}
            />
          </div>
        ) : null}
        </div>
      </div>

      {/* File name sits on the blue frame, not on the schematic. */}
      {showHoverChrome && !focused ? (
        <div
          className={`pointer-events-none absolute left-1/2 z-30 max-w-[14rem] rounded-md border px-2 py-1 text-center shadow-lg ${
            d
              ? "border-[#1e3052] bg-[#0a1525] text-slate-100"
              : "border-slate-200 bg-white text-slate-800"
          }`}
          style={{
            bottom: "100%",
            marginBottom: "0.35rem",
            transform: `translate(-50%, 0) scale(${uiScale})`,
            transformOrigin: "center bottom",
          }}
        >
          <p className="truncate text-[11px] font-semibold leading-tight">{hoverTitle}</p>
          <p className={`truncate text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>
            Loc {locCode || "—"}
          </p>
        </div>
      ) : null}

      {/* Close view: rotate controls while hovering the focused node */}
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
              ref={angleReadoutRef}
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

      {showActionButtons ? (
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
          belowActions
          onBoundSelect={(approach) => {
            onActivate?.();
            onSelectApproach?.(approach);
          }}
          northApproach={northApproach}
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
  atrView = false,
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
  selectedKeys = [],
  toggleNodeSelection,
  iterateMode = false,
  onIterateFocus = null,
  connectionEditMode = false,
  selectedCorridorKey = null,
  pendingCreateCode = null,
  pendingFromSide = "",
  selectedEndpointCodes = [],
  pendingTargetCode = "",
  onSelectCorridor = null,
  onConnectionPinClick = null,
  onConnectionLegClick = null,
  onRememberCorridorStreet = null,
  corridorPairs: corridorPairsProp = null,
  toolsApiRef = null,
  onSlotEdit = null,
  onOpenTrafficFlow,
  onSelectedIdsChange = null,
  onBounceIdChange = null,
  onActivePinChange = null,
  onCloseHistoryChange = null,
  closeHistoryApiRef = null,
  boundPulse = null,
  comparisonBadges = [],
  projectLocations = [],
  roadCorridors = null,
  roadNetworkStatus = "idle",
  onRetryRoadNetwork = null,
  mapsReady = false,
  mapSyncRequest = null,
  cameraApiRef = null,
  gridVisible = true,
  theme,
  d,
}) {
  const [activePinId, setActivePinId] = useState(null);
  const [focusedPinId, setFocusedPinId] = useState(null);
  const [summaryPinId, setSummaryPinId] = useState(null);
  const [compareHover, setCompareHover] = useState(null);
  const [arrowSize, setArrowSize] = useState(ARROW_SIZE_DEFAULT);
  /** Canvas camera. `animate` is off while dragging so panning feels direct. */
  const [view, setView] = useState(() => ({ ...DEFAULT_GRID_VIEW }));
  const [panning, setPanning] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bounceId, setBounceId] = useState(null);
  const [boundAnimateIds, setBoundAnimateIds] = useState(() => new Set());
  /** U-turn visible only while a Data Summary bound is selected for that pin. */
  const [revealedUturn, setRevealedUturn] = useState(null);
  const [canvasSize, setCanvasSize] = useState({ w: 800, h: 600 });
  const canvasRef = useRef(null);
  const cameraLayerRef = useRef(null);
  const viewRef = useRef({ ...DEFAULT_GRID_VIEW });
  const wheelZoomRef = useRef({ dy: 0, x: 0, y: 0, raf: 0 });
  const viewIdleTimerRef = useRef(0);
  const paintCamera = useCallback((v) => {
    const layer = cameraLayerRef.current;
    if (!layer) return;
    // Write transform before React — CSS transition leftover from Close View
    // / Fit All is what makes rapid scroll zoom smear.
    layer.style.transition = cameraTransitionCss(v);
    layer.style.transform = cameraTransformCss(v);
  }, []);
  const commitView = useCallback((next, opts = {}) => {
    const resolved = typeof next === "function" ? next(viewRef.current) : next;
    if (!resolved) return;
    viewRef.current = resolved;
    paintCamera(resolved);
    if (opts.live) {
      if (viewIdleTimerRef.current) window.clearTimeout(viewIdleTimerRef.current);
      viewIdleTimerRef.current = window.setTimeout(() => {
        viewIdleTimerRef.current = 0;
        setView({ ...viewRef.current });
      }, 80);
      return;
    }
    if (viewIdleTimerRef.current) {
      window.clearTimeout(viewIdleTimerRef.current);
      viewIdleTimerRef.current = 0;
    }
    setView(resolved);
  }, [paintCamera]);
  const arrowSizeRef = useRef(arrowSize);
  arrowSizeRef.current = arrowSize;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const activePinIdRef = useRef(activePinId);
  activePinIdRef.current = activePinId;
  /** When true, keep activePinId null after user click-toggles off a leg. */
  const allowEmptyActiveRef = useRef(false);
  const pinApisRef = useRef({});
  const closeUndoRef = useRef([]);
  const closeRedoRef = useRef([]);
  const headingSnapRef = useRef({});
  const confirmedSnapRef = useRef({});
  const focusedPinIdRef = useRef(null);
  focusedPinIdRef.current = focusedPinId;
  const onCloseHistoryChangeRef = useRef(onCloseHistoryChange);
  onCloseHistoryChangeRef.current = onCloseHistoryChange;
  const captureCloseUndoRef = useRef(null);
  /** Skip auto overview after the user pans/zooms/rotates the camera. */
  const userCameraRef = useRef(false);
  const overviewPinKeyRef = useRef("");
  const appliedMapSyncRef = useRef({ token: null, canvasKey: null });
  /** Camera from before Close View — restored on exit instead of fit-all. */
  const preCloseViewRef = useRef(null);

  const markUserCamera = useCallback(() => {
    userCameraRef.current = true;
    setCompareHover(null);
  }, []);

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

  useLayoutEffect(() => {
    if (!gridVisible) {
      setCompareHover(null);
      return;
    }
    const el = canvasRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const w = Math.max(320, Math.round(r.width));
    const h = Math.max(320, Math.round(r.height));
    setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
  }, [gridVisible]);

  useLayoutEffect(() => {
    paintCamera(viewRef.current);
  }, [canvasSize.w, canvasSize.h, gridVisible, paintCamera]);

  const geoPins = useMemo(
    () => pins
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((p) => {
        const label = String(labels[p.id] || "").trim();
        const base = { ...p, label };
        if (p.locIndex != null || p.loc_index != null || !label) return base;
        return { ...base, locIndex: label };
      }),
    [pins, labels],
  );

  const locByIndex = useMemo(
    () => buildLocationStreetLookup(projectLocations),
    [projectLocations],
  );

  /**
   * Connection-edit / override pairs win when the parent passes them.
   * Otherwise Google road corridors only. Empty while loading or after a failure.
   */
  const roadReady = Boolean(roadCorridors?.ready);
  const corridorPairs = useMemo(() => {
    if (corridorPairsProp != null) return corridorPairsProp;
    return roadCorridors?.pairs || [];
  }, [corridorPairsProp, roadCorridors]);

  const occupiedByCode = useMemo(
    () => occupiedSidesByLocCode(corridorPairs, labels),
    [corridorPairs, labels],
  );

  const atrAxisByPinId = useMemo(() => {
    const out = {};
    for (const pin of geoPins) {
      const code = String(labels[pin.id] || "").trim();
      const axis = atrThroughAxisForPin(
        pin,
        code,
        corridorPairs,
        labels,
        geoPins,
        roadCorridors?.atrRoadAxisByPinId,
        pinGeometryFileMap?.[pin.id] || pinFileMap?.[pin.id],
      );
      if (axis) out[pin.id] = axis;
    }
    return out;
  }, [geoPins, labels, corridorPairs, roadCorridors, pinFileMap, pinGeometryFileMap]);

  const atrSidesByPinId = useMemo(() => {
    const out = {};
    for (const [id, axis] of Object.entries(atrAxisByPinId)) {
      out[id] = atrPhysicalSides(axis);
    }
    return out;
  }, [atrAxisByPinId]);

  useEffect(() => {
    if (connectionEditMode) setFocusedPinId(null);
  }, [connectionEditMode]);

  /** Physical legs with All Flow volume — drives 3-leg street label suppression. */
  const legsWithVolumeByPinId = useMemo(() => {
    if (!flowTypeSelected) return null;
    const map = new Map();
    for (const pin of geoPins) {
      const file = pinFileMap?.[pin.id];
      const geometryFile = pinGeometryFileMap?.[pin.id] || file;
      if (!geometryFile) continue;
      const travel = locationTravelApproaches(geometryFile);
      const fromTravel = new Set(physicalSidesFromTravel(travel));
      const slotValues = file && fromMin != null && toMin != null
        ? startSlotValues(file, fromMin, toMin)
        : null;
      const fromSlots = new Set(physicalSidesFromSlotValues(slotValues));
      map.set(
        pin.id,
        new Set(["north", "south", "east", "west"].filter(
          (side) => fromTravel.has(side) || fromSlots.has(side),
        )),
      );
    }
    return map;
  }, [geoPins, pinFileMap, pinGeometryFileMap, fromMin, toMin, flowTypeSelected]);

  const handleCorridorCompareHover = useCallback((tip) => {
    setCompareHover(tip);
  }, []);

  const pinLocById = useMemo(() => {
    const locByKey = new Map();
    for (const loc of projectLocations || []) {
      const key = locationRowKey(loc);
      if (key) locByKey.set(key, loc);
      const norm = normalizeLocIndex(loc?.loc_index);
      if (norm) locByKey.set(norm, loc);
    }
    const out = {};
    for (const pin of geoPins) {
      const code = String(labels[pin.id] || "").trim();
      if (!code) continue;
      const loc = locByKey.get(code) || locByKey.get(normalizeLocIndex(code));
      if (loc) out[pin.id] = loc;
    }
    return out;
  }, [projectLocations, geoPins, labels]);

  const positionsById = useMemo(() => {
    if (!geoPins.length) return {};
    // Meter XY (not independent lat/lng stretch) so bearings survive a wide
    // 100-pin bbox. Uniform layout scale still keeps nearby pins nearby.
    const raw = projectPinsToMeterXY(geoPins);
    return layoutLegPositions(
      raw,
      geoPins.map((p) => p.id),
      canvasSize.w,
      canvasSize.h,
    );
  }, [geoPins, canvasSize.w, canvasSize.h]);

  useEffect(() => {
    if (!cameraApiRef) return undefined;
    cameraApiRef.current = {
      getCameraState: () => ({
        view: viewRef.current,
        canvasW: canvasSize.w,
        canvasH: canvasSize.h,
        positionsById,
        pins: geoPins,
      }),
    };
    return () => {
      cameraApiRef.current = null;
    };
  }, [cameraApiRef, canvasSize.w, canvasSize.h, positionsById, geoPins]);

  // Map → Grid: frame pins visible in the main map viewport when switching views.
  useLayoutEffect(() => {
    if (!mapSyncRequest?.token || !mapSyncRequest.bounds) return;
    if (canvasSize.w < 1 || canvasSize.h < 1) return;
    if (!Object.keys(positionsById).length) return;
    const canvasKey = `${canvasSize.w}x${canvasSize.h}`;
    if (
      appliedMapSyncRef.current.token === mapSyncRequest.token
      && appliedMapSyncRef.current.canvasKey === canvasKey
    ) {
      return;
    }
    appliedMapSyncRef.current = { token: mapSyncRequest.token, canvasKey };
    setFocusedPinId(null);
    setSummaryPinId(null);
    userCameraRef.current = true;
    commitView(gridViewForMapBounds({
      bounds: mapSyncRequest.bounds,
      pins: geoPins,
      positionsById,
      canvasW: canvasSize.w,
      canvasH: canvasSize.h,
    }));
  }, [
    mapSyncRequest,
    geoPins,
    positionsById,
    canvasSize.w,
    canvasSize.h,
    commitView,
  ]);

  // Entering Grid View (and pin-set changes): start zoomed out to frame all legs.
  useLayoutEffect(() => {
    if (focusedPinId) return;
    const ids = Object.keys(positionsById).sort().join("|");
    if (!ids) return;
    if (overviewPinKeyRef.current !== ids) {
      overviewPinKeyRef.current = ids;
      userCameraRef.current = false;
    }
    if (userCameraRef.current) return;
    commitView(fitOverviewToPositions(positionsById, canvasSize.w, canvasSize.h));
  }, [positionsById, canvasSize.w, canvasSize.h, focusedPinId, commitView]);

  useLayoutEffect(() => {
    if (!gridVisible) return;
    if (!Object.keys(positionsById).length) return;
    const v = viewRef.current;
    const broken = !Number.isFinite(v?.x) || !Number.isFinite(v?.y)
      || !Number.isFinite(v?.k) || v.k < ZOOM_ABS_MIN || v.k > ZOOM_MAX;
    if (!broken) return;
    userCameraRef.current = false;
    commitView(fitOverviewToPositions(positionsById, canvasSize.w, canvasSize.h));
  }, [gridVisible, positionsById, canvasSize.w, canvasSize.h, commitView]);

  useEffect(() => {
    if (!geoPins.length) {
      allowEmptyActiveRef.current = false;
      setActivePinId(null);
      return;
    }
    if (activePinId && !geoPins.some((p) => p.id === activePinId)) {
      allowEmptyActiveRef.current = false;
      setActivePinId(geoPins[0].id);
      return;
    }
    // First load / pin list ready: select first leg unless user cleared selection.
    if (!activePinId && !allowEmptyActiveRef.current) {
      setActivePinId(geoPins[0].id);
    }
  }, [geoPins, activePinId]);

  useEffect(() => {
    onActivePinChange?.(activePinId);
  }, [activePinId, onActivePinChange]);

  const restoreCameraAfterCloseView = useCallback((animate = true) => {
    const saved = preCloseViewRef.current;
    preCloseViewRef.current = null;
    const k = Number(saved?.k);
    if (saved && Number.isFinite(k) && k > 0) {
      userCameraRef.current = true;
      commitView({
        x: Number(saved.x) || 0,
        y: Number(saved.y) || 0,
        k,
        r: Number(saved.r) || 0,
        animate,
      });
      return;
    }
    userCameraRef.current = false;
    commitView(fitOverviewToPositions(positionsById, canvasSize.w, canvasSize.h, { animate }));
  }, [positionsById, canvasSize.w, canvasSize.h, commitView]);

  useEffect(() => {
    if (focusedPinId && !geoPins.some((p) => p.id === focusedPinId)) {
      setFocusedPinId(null);
      restoreCameraAfterCloseView(false);
    }
  }, [geoPins, focusedPinId, restoreCameraAfterCloseView]);

  const exitCloseView = useCallback(() => {
    setFocusedPinId(null);
    setSummaryPinId(null);
    setRevealedUturn(null);
    setBoundAnimateIds(new Set());
    restoreCameraAfterCloseView(true);
  }, [restoreCameraAfterCloseView]);

  const toggleCloseView = useCallback((pinId) => {
    if (focusedPinId === pinId) {
      exitCloseView();
      return;
    }
    const pos = positionsById[pinId];
    if (!pos) return;
    if (!focusedPinId) {
      const cur = viewRef.current || {};
      preCloseViewRef.current = {
        x: Number(cur.x) || 0,
        y: Number(cur.y) || 0,
        k: Number(cur.k) > 0 ? Number(cur.k) : 1,
        r: Number(cur.r) || 0,
        animate: false,
      };
    }
    // Fit one node to a normal on-screen size — ignore current canvas zoom/pan.
    const shortSide = Math.min(canvasSize.w, canvasSize.h) || 640;
    const k = Math.min(
      ZOOM_MAX,
      Math.max(ZOOM_MIN, (shortSide * CLOSE_VIEW_FILL) / NODE_FRAME_PX),
    );
    setFocusedPinId(pinId);
    setSummaryPinId(null);
    setActivePinId(pinId);
    commitView(alignViewToScreen(pos.x, pos.y, canvasSize.w / 2, canvasSize.h / 2, {
      x: 0,
      y: 0,
      k,
      r: 0,
      animate: true,
    }));
  }, [focusedPinId, exitCloseView, positionsById, canvasSize.w, canvasSize.h, commitView]);

  const zoomAt = useCallback((clientX, clientY, factor, opts = {}) => {
    const el = canvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const prev = viewRef.current;
    const zoomFloor = gridZoomFloor(positionsById, canvasSize.w, canvasSize.h);
    const nextK = Math.min(ZOOM_MAX, Math.max(zoomFloor, prev.k * factor));
    if (Math.abs(nextK - prev.k) < 1e-6) return false;
    markUserCamera();
    const world = screenToWorld(mx, my, prev);
    commitView(alignViewToScreen(world.x, world.y, mx, my, {
      ...prev,
      k: nextK,
      animate: false,
    }), { live: Boolean(opts.live) });
    return true;
  }, [markUserCamera, positionsById, canvasSize.w, canvasSize.h, commitView]);

  const zoomByButton = useCallback((dir) => {
    const el = canvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, dir > 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
  }, [zoomAt]);

  const fitAllLocations = useCallback(() => {
    setFocusedPinId(null);
    setSummaryPinId(null);
    setRevealedUturn(null);
    setBoundAnimateIds(new Set());
    preCloseViewRef.current = null;
    userCameraRef.current = false;
    commitView(fitOverviewToPositions(positionsById, canvasSize.w, canvasSize.h, { animate: true }));
  }, [positionsById, canvasSize.w, canvasSize.h, commitView]);

  /** Pan on empty drag; Ctrl/Cmd+drag rotates the whole canvas (leg tilt only in close view). */
  const onCanvasPointerDown = useCallback((e) => {
    if (e.button !== 0) return;
    // Dragging an arrow uses its own pointer handlers.
    if (e.target?.closest?.(".pointer-events-auto")) return;

    e.preventDefault();
    const el = canvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const base = { ...viewRef.current, r: viewRef.current.r || 0 };
    // Close view shows one pin. Clamp pan to that pin so a location on the
    // right of the grid can still move left, not only up and down.
    const focusedId = focusedPinIdRef.current;
    const focusedPos = focusedId ? positionsById?.[focusedId] : null;
    const clampPositions = focusedPos && Number.isFinite(focusedPos.x) && Number.isFinite(focusedPos.y)
      ? { [focusedId]: focusedPos }
      : positionsById;

    // Rotate entire grid camera around viewport center.
    if (e.ctrlKey || e.metaKey) {
      // Close-view leg tilt owns Ctrl+drag on that node.
      if (e.target?.closest?.("[data-can-rotate]")) return;
      if (e.target?.closest?.("button, input, textarea, select, a, label")) return;
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const startAngle = Math.atan2(e.clientY - rect.top - cy, e.clientX - rect.left - cx);
      const pivot = screenToWorld(cx, cy, base);
      let rotated = false;
      setPanning(true);

      const onMove = (ev) => {
        const ang = Math.atan2(ev.clientY - rect.top - cy, ev.clientX - rect.left - cx);
        const deltaDeg = ((ang - startAngle) * 180) / Math.PI;
        if (!rotated && Math.abs(deltaDeg) > 0.4) {
          rotated = true;
          markUserCamera();
          captureCloseUndoRef.current?.(focusedPinIdRef.current, { view: base });
        }
        commitView(clampViewToContent(
          alignViewToScreen(pivot.x, pivot.y, cx, cy, {
            ...base,
            r: base.r + deltaDeg,
            animate: false,
          }),
          clampPositions,
          canvasSize.w,
          canvasSize.h,
        ), { live: true });
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        commitView({ ...viewRef.current });
        setPanning(false);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      return;
    }

    if (e.target?.closest?.("[data-no-pan], button, input, textarea, select, a, label")) return;

    const startX = e.clientX;
    const startY = e.clientY;
    setPanning(true);

    const onMove = (ev) => {
      markUserCamera();
      commitView(clampViewToContent({
        x: base.x + (ev.clientX - startX),
        y: base.y + (ev.clientY - startY),
        k: base.k,
        r: base.r,
        animate: false,
      }, clampPositions, canvasSize.w, canvasSize.h), { live: true });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      commitView({ ...viewRef.current });
      setPanning(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, [markUserCamera, positionsById, canvasSize.w, canvasSize.h, commitView]);

  /**
   * Grid zoom markup strategy:
   * - Zoom ONLY on the canvas root or descendants of [data-grid-zoom-surface]
   *   (paper backdrop / intersection schematics).
   * - Any overlay chrome (close-view controls, data summary, +/- zoom,
   *   rotate tools, action stacks, tooltips) MUST set data-no-pan so
   *   wheel scroll does not zoom and pointer drag does not pan the camera.
   * - Ctrl/Cmd+drag empty grid rotates the whole canvas; Ctrl/Cmd+drag a node
   *   tilts that intersection only.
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
    const w = wheelZoomRef.current;
    w.x = e.clientX;
    w.y = e.clientY;
    w.dy += wheelDeltaPixels(e.deltaY, e.deltaMode);
    if (w.raf) return;
    const tick = () => {
      w.raf = 0;
      const total = w.dy;
      w.dy = 0;
      if (!total) return;
      const { factor, leftover } = consumeWheelZoomDelta(total);
      const moved = zoomAt(w.x, w.y, factor, { live: true });
      if (leftover && moved) {
        w.dy += leftover;
        w.raf = window.requestAnimationFrame(tick);
      }
    };
    w.raf = window.requestAnimationFrame(tick);
  }, [zoomAt]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return undefined;
    // Non-passive so preventDefault blocks page scroll while zooming the grid.
    el.addEventListener("wheel", onCanvasWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onCanvasWheel);
      const w = wheelZoomRef.current;
      if (w.raf) {
        window.cancelAnimationFrame(w.raf);
        w.raf = 0;
        w.dy = 0;
      }
      if (viewIdleTimerRef.current) {
        window.clearTimeout(viewIdleTimerRef.current);
        viewIdleTimerRef.current = 0;
      }
    };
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
    setRevealedUturn(null);
  }, [summaryPinId]);

  const syncCloseHistory = useCallback(() => {
    onCloseHistoryChangeRef.current?.({
      canUndo: closeUndoRef.current.length > 0,
      canRedo: closeRedoRef.current.length > 0,
    });
  }, []);

  const cloneView = (v) => ({
    x: Number(v?.x) || 0,
    y: Number(v?.y) || 0,
    k: Number(v?.k) > 0 ? Number(v.k) : 1,
    r: Number(v?.r) || 0,
    animate: false,
  });

  const snapshotCloseState = useCallback((pinId) => ({
    pinId: pinId || null,
    layouts: pinId ? cloneLayouts(pinApisRef.current[pinId]?.getLayouts?.() || {}) : {},
    heading: pinId ? (Number(headingSnapRef.current[pinId]) || 0) : 0,
    confirmedSides: pinId ? [...(confirmedSnapRef.current?.[pinId] || [])] : [],
    view: cloneView(viewRef.current),
  }), []);

  const applyCloseHistory = useCallback((entry) => {
    if (!entry) return;
    if (entry.view) {
      commitView(cloneView(entry.view));
    }
    if (!entry.pinId) return;
    const api = pinApisRef.current[entry.pinId];
    api?.setLayoutsAndPublish?.(() => cloneLayouts(entry.layouts), { commit: true, skipUndo: true });
    const heading = Number(entry.heading) || 0;
    // Keep snap refs in sync immediately so a following Undo/Redo in the same
    // tick (or before React re-renders) still reads the restored heading.
    headingSnapRef.current = {
      ...headingSnapRef.current,
      [entry.pinId]: heading,
    };
    if (setGridHeadingOffsetByPinId) {
      setGridHeadingOffsetByPinId((prev) => ({ ...prev, [entry.pinId]: heading }));
    }
    if (setConfirmedLegsByPinId) {
      const sides = [...(entry.confirmedSides || [])];
      confirmedSnapRef.current = {
        ...confirmedSnapRef.current,
        [entry.pinId]: sides,
      };
      setConfirmedLegsByPinId((prev) => ({ ...prev, [entry.pinId]: sides }));
    }
  }, [setGridHeadingOffsetByPinId, setConfirmedLegsByPinId, commitView]);

  /**
   * Snapshot layouts / leg tilt / confirmed legs / canvas camera for Undo.
   * @param {string|null} pinId
   * @param {{ layouts?: object, view?: object, heading?: number }} [override]
   */
  const captureCloseUndo = useCallback((pinId, override = null) => {
    const id = pinId || focusedPinIdRef.current || null;
    if (pinId && focusedPinIdRef.current && pinId !== focusedPinIdRef.current) return;
    const layoutSnap = override?.layouts;
    const heading = override?.heading != null
      ? (Number(override.heading) || 0)
      : (id ? (Number(headingSnapRef.current[id]) || 0) : 0);
    closeUndoRef.current.push({
      pinId: id,
      layouts: id
        ? (layoutSnap || cloneLayouts(pinApisRef.current[id]?.getLayouts?.() || {}))
        : {},
      heading,
      confirmedSides: id ? [...(confirmedSnapRef.current?.[id] || [])] : [],
      view: override?.view ? cloneView(override.view) : cloneView(viewRef.current),
    });
    if (closeUndoRef.current.length > 50) closeUndoRef.current.shift();
    closeRedoRef.current = [];
    syncCloseHistory();
  }, [syncCloseHistory]);
  captureCloseUndoRef.current = captureCloseUndo;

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

  const setHeading = useCallback((pinId, deg, opts = {}) => {
    if (!setGridHeadingOffsetByPinId) return;
    const next = Math.round(normalizeHeadingDeg(deg));
    const curRaw = opts.undoFromHeading != null
      ? Number(opts.undoFromHeading)
      : Number(headingSnapRef.current[pinId]);
    const cur = Number.isFinite(curRaw) ? Math.round(normalizeHeadingDeg(curRaw)) : 0;
    if (!opts.skipUndo) {
      // Close-view Ctrl+drag applies once on mouse-up with undoFromHeading.
      if (opts.undoFromHeading != null || cur !== next) {
        captureCloseUndo(
          pinId,
          opts.undoFromHeading != null ? { heading: cur } : null,
        );
      }
    }
    if (cur === next) {
      if (opts.skipUndo || opts.undoFromHeading != null) {
        headingSnapRef.current = { ...headingSnapRef.current, [pinId]: next };
        setGridHeadingOffsetByPinId((prev) => ({ ...prev, [pinId]: next }));
      }
      return;
    }
    headingSnapRef.current = { ...headingSnapRef.current, [pinId]: next };
    setGridHeadingOffsetByPinId((prev) => ({ ...prev, [pinId]: next }));
  }, [setGridHeadingOffsetByPinId, captureCloseUndo]);

  /**
   * Manual override when stored; otherwise the real road axis at the pin
   * (road network), else lean toward the nearest neighbor.
   */
  const { effectiveHeadingByPinId, turnedPinIds } = useMemo(() => {
    const out = {};
    const manual = new Set();
    for (const pin of geoPins) {
      const stored = gridHeadingOffsetByPinId?.[pin.id];
      if (
        stored != null
        && Number.isFinite(Number(stored))
        && !storedAtrTiltIsAutoGuess(pin, stored, geoPins, labels)
      ) {
        // Free schematic tilt from Ctrl+drag / ±5° (not folded to ±45).
        out[pin.id] = normalizeHeadingDeg(stored);
        manual.add(pin.id);
      } else if (pinIsAtrStation(pin, labels)) {
        // An ATR draws its own N/S or E/W arms. A TMC partner on the same
        // through-street can tilt it onto that dash; a dash on the other axis
        // must not lay the counted road on its side.
        out[pin.id] = 0;
      } else if (roadReady && roadCorridors.snappedPinIds?.has(pin.id)) {
        out[pin.id] = Number(roadCorridors.headingByPinId?.[pin.id]) || 0;
      } else {
        out[pin.id] = cardinalDeviationDeg(estimateCorridorHeadingDeg(pin, geoPins));
      }
    }
    const skipAtr = new Set(manual);
    for (const pin of geoPins) {
      if (pinIsAtrStation(pin, labels)) skipAtr.add(pin.id);
    }
    // The road fixes the tilt only up to a quarter turn. The connection legs
    // pick which quarter, so each connected leg points at its neighbor.
    // An ATR's counted through-street is already N/S or E/W; a 90° snap from
    // a dash on the other axis would lay that road on its side.
    const turned = connectionHeadingTurns(corridorPairs, geoPins, out, { skipPinIds: skipAtr });
    const atrOnLine = atrHeadingOnTmcCorridor(corridorPairs, geoPins, labels, {
      skipPinIds: manual,
      atrAxisByPinId,
    });
    return {
      effectiveHeadingByPinId: { ...out, ...turned, ...atrOnLine },
      turnedPinIds: new Set(Object.keys(turned)),
    };
  }, [geoPins, gridHeadingOffsetByPinId, roadReady, roadCorridors, corridorPairs, labels, atrAxisByPinId]);

  // Road legs are keyed by the tilt they were read at, so a turned pin drops
  // them and its free legs geocode their street again.
  const roadLegsForGrid = useMemo(() => {
    if (!roadReady) return null;
    if (!turnedPinIds.size) return roadCorridors.legsByPinId;
    const legs = { ...roadCorridors.legsByPinId };
    for (const id of turnedPinIds) delete legs[id];
    return legs;
  }, [roadReady, roadCorridors, turnedPinIds]);

  headingSnapRef.current = effectiveHeadingByPinId;
  confirmedSnapRef.current = confirmedLegsByPinId || {};

  useEffect(() => {
    closeUndoRef.current = [];
    closeRedoRef.current = [];
    syncCloseHistory();
  }, [focusedPinId, syncCloseHistory]);

  useEffect(() => {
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
      if (!focusedPinId) return;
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

  const setActive = useCallback((pinId, opts = {}) => {
    setActivePinId((prev) => {
      if (prev === pinId) {
        if (opts.toggle) {
          allowEmptyActiveRef.current = true;
          setSelectedIds(new Set());
          setBounceId(null);
          return null;
        }
        return prev;
      }
      allowEmptyActiveRef.current = false;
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
    if (!pinId) return;
    if (!approach) {
      setRevealedUturn(null);
      setBoundAnimateIds(new Set());
      setSelectedIds(new Set());
      setBounceId(null);
      return;
    }
    setActive(pinId);
    setRevealedUturn({ pinId, approach });
    const api = pinApisRef.current[pinId];
    const ids = arrowIdsForApproach(api?.getLayouts?.() || {}, approach);
    for (const a of figureRevealApproaches(approach)) {
      for (const t of BOUND_REVEAL_ARROW_TEMPLATES) {
        const id = `${a}-${t}`;
        if (!ids.includes(id)) ids.push(id);
      }
    }
    setBoundAnimateIds(new Set(ids));
    setSelectedIds(new Set());
    setBounceId(null);
  }, [setActive]);

  const boundPulseKey = boundPulse
    ? `${boundPulse.pinId || ""}|${boundPulse.approach || ""}|${boundPulse.key || ""}`
    : "";
  useEffect(() => {
    if (!boundPulse?.pinId) return;
    // approach may be null when Data Summary toggles the same bound off.
    selectApproachArrows(boundPulse.pinId, boundPulse.approach || null);
  }, [boundPulseKey, boundPulse, selectApproachArrows]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setBounceId(null);
  }, []);

  const placeTemplate = useCallback((template) => {
    const pinId = activePinIdRef.current || focusedPinIdRef.current;
    const api = pinId ? pinApisRef.current[pinId] : null;
    if (!api) return null;
    if (pinId && activePinIdRef.current !== pinId) {
      setActive(pinId);
    }
    const kind = ARROW_TEMPLATES.includes(template) ? template : "through";
    const byId = api.getLayouts();
    // Prefer a free cardinal for the default pose; always use a manual id so the
    // glyph is not gated behind Data Summary bound-reveal filtering.
    const approach = ARROW_APPROACHES.find((a) => !byId[`${a}-${kind}`]) || "north";
    const id = `manual-${kind}-${Date.now()}`;
    const row = buildGridMapArrowRow(kind, approach, api.file, api.fromMin, api.toMin, id);
    const layout = defaultGridArrowLayout(row);
    const n = Object.keys(byId).filter((k) => String(k).includes(kind)).length;
    layout.x += (n % 4) * 10;
    layout.y += Math.floor(n / 4) * 10;
    api.setLayoutsAndPublish((prev) => ({ ...prev, [id]: layout }), { commit: true });
    setSelectedIds(new Set([id]));
    setBounceId(id);
    return id;
  }, [setActive]);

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
      restoreCameraAfterCloseView(true);
    }
  }, [flowTypeSelected, focusedPinId, restoreCameraAfterCloseView]);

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
      title="Drag to pan · Ctrl+drag empty canvas to rotate · Ctrl+drag a node to tilt roads"
    >
      <div
        ref={cameraLayerRef}
        className="absolute inset-0"
        data-grid-zoom-surface="1"
        style={{
          transform: cameraTransformCss(viewRef.current),
          transformOrigin: "0 0",
          transition: cameraTransitionCss(viewRef.current),
        }}
      >
        {/* Close view: hide neighbor links and other pins. */}
        {!focusedPinId ? (
          <>
            <NeighborLegConnectors
              pins={geoPins}
              corridorPairs={corridorPairs}
              locByIndex={locByIndex}
              mapsReady={mapsReady}
              positionsById={positionsById}
              headingByPinId={effectiveHeadingByPinId}
              comparisonBadges={comparisonBadges}
              labels={labels}
              pinDisplayNames={pinDisplayNames}
              onCompareHover={handleCorridorCompareHover}
              pinLocById={pinLocById}
              connectionEditMode={connectionEditMode}
              selectedCorridorKey={selectedCorridorKey}
              onSelectCorridor={onSelectCorridor}
              onRememberCorridorStreet={onRememberCorridorStreet}
              width={canvasSize.w}
              height={canvasSize.h}
              viewScale={view.k}
            />
            <LegApproachStreetLabels
              pins={geoPins}
              corridorPairs={corridorPairs}
              locByIndex={locByIndex}
              mapsReady={mapsReady}
              positionsById={positionsById}
              headingByPinId={effectiveHeadingByPinId}
              pinLocById={pinLocById}
              legsWithVolumeByPinId={legsWithVolumeByPinId}
              confirmedLegsByPinId={confirmedLegsByPinId}
              atrSidesByPinId={atrSidesByPinId}
              roadLegsByPinId={roadLegsForGrid}
              roadSnappedPinIds={roadReady ? roadCorridors.snappedPinIds : null}
              width={canvasSize.w}
              height={canvasSize.h}
              viewScale={view.k}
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
              throughAxis={atrAxisByPinId[pin.id] || null}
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
              revealUturnApproach={
                revealedUturn?.pinId === pin.id ? revealedUturn.approach : null
              }
              onActivate={(opts) => setActive(pin.id, opts)}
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
              onSetHeading={
                focusedPinId === pin.id
                  ? (deg, opts) => setHeading(pin.id, deg, opts)
                  : null
              }
              onCaptureUndo={(snap) => captureCloseUndo(pin.id, snap)}
              arrowSize={arrowSize}
              summaryOpen={summaryPinId === pin.id}
              onToggleSummary={(force) => {
                setActive(pin.id);
                toggleSummary(pin.id, force);
              }}
              onSelectApproach={(approach) => selectApproachArrows(pin.id, approach)}
              iterateChecked={Boolean(iterateMode && selectedKeys.includes(pin.id))}
              onIterateChange={(on) => toggleNodeSelection?.(pin.id, on)}
              iterateMode={iterateMode}
              onIterateFocus={onIterateFocus}
              connectionEditMode={connectionEditMode}
              connectionMark={
                pendingCreateCode && pinLocCode(pin, labels) === pendingCreateCode
                  ? "pending"
                  : pendingTargetCode && pinLocCode(pin, labels) === pendingTargetCode
                    ? "pending"
                    : null
              }
              onConnectionPinClick={onConnectionPinClick}
              onConnectionLegClick={onConnectionLegClick}
              occupiedConnectionSides={occupiedByCode[pinLocCode(pin, labels)] || null}
              selectedConnectionSide={
                pendingCreateCode
                && pinLocCode(pin, labels) === pendingCreateCode
                  ? String(pendingFromSide || "").trim().toLowerCase()
                  : ""
              }
              connectionPickActive={
                Boolean(pendingTargetCode && pinLocCode(pin, labels) === pendingTargetCode)
                || Boolean(
                  pendingCreateCode
                  && !pendingTargetCode
                  && pinLocCode(pin, labels) === pendingCreateCode
                )
              }
              confirmedSides={confirmedLegsByPinId?.[pin.id] || EMPTY_SIDES}
              onToggleSide={setConfirmedLegsByPinId
                ? (side, on) => toggleConfirmedLeg(pin.id, side, on)
                : null}
              northApproach={northApproachByPinId?.[pin.id] || null}
              onSetNorthApproach={setNorthApproachByPinId
                ? (side) => {
                  setNorthApproachByPinId((prev) => {
                    const next = { ...prev };
                    if (!side || side === "north") delete next[pin.id];
                    else next[pin.id] = side;
                    return next;
                  });
                }
                : null}
              savedArrows={pinGridArrowsById?.[pin.id] ?? null}
              onSlotEdit={onSlotEdit}
              labels={labels}
              uiScale={1}
              left={pos.x}
              top={pos.y}
              d={d}
            />
          );
        })}
      </div>

      {compareHover ? (() => {
        const screen = worldToScreen(compareHover.x, compareHover.y, view);
        return (
          <GridComparisonTooltip
            x={screen.x}
            y={screen.y}
            title={compareHover.title}
            badges={compareHover.badges}
            labels={labels}
            pinDisplayNames={pinDisplayNames}
            d={d}
            transform={compareHover.transform}
            northApproachByPinId={northApproachByPinId}
          />
        );
      })() : null}

      {!flowTypeSelected ? (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-slate-100/55 backdrop-blur-[1px]">
          <div
            className="rounded-xl border border-amber-300 bg-amber-50/95 px-5 py-3 text-center text-amber-950 shadow-xl"
          >
            <p className="text-sm font-semibold">Please select a flow type</p>
            <p className="mt-1 text-[11px] text-amber-800/80">
              {flowTypeSelectHint(atrView)}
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
          northApproach={northApproachByPinId?.[focusedPinId] || null}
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
        <button
          type="button"
          onClick={fitAllLocations}
          title="Fit all locations"
          aria-label="Fit all locations"
          className={`flex h-8 w-8 items-center justify-center rounded-md border shadow-md ${
            d
              ? "border-[#1e3052] bg-[#0b1730] text-slate-100 hover:bg-[#122447]"
              : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
          }`}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>

      <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex flex-col items-start gap-1.5">
        <LegsCompass />
        <RoadNetworkStatus
          status={roadNetworkStatus}
          ready={roadReady}
          d={d}
          onRetry={onRetryRoadNetwork}
        />
      </div>
    </div>
  );
}

/** Tiny note while Google Directions is loading or has failed. */
function RoadNetworkStatus({ status, ready, d, onRetry }) {
  let text = "";
  let canRetry = false;
  if (status === "loading" && !ready) text = "Loading Google road routes…";
  else if (status === "error" && !ready) {
    text = onRetry
      ? "Google routes unavailable. Retry"
      : "Google routes unavailable";
    canRetry = Boolean(onRetry);
  }
  if (!text) return null;
  const cls = `rounded-md border px-2 py-0.5 text-[10px] font-semibold shadow-sm ${
    d ? "border-[#1e3052] bg-[#0b1730]/90 text-slate-300" : "border-slate-200 bg-white/90 text-slate-600"
  }`;
  if (!canRetry) return <span className={cls}>{text}</span>;
  return (
    <button type="button" onClick={onRetry} className={`pointer-events-auto ${cls}`}>
      {text}
    </button>
  );
}

export default BtFlowLegsView;
