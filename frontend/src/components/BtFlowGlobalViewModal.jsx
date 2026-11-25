import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FlowSlotGrid } from "./FlowSlotGrid.jsx";
import { InlineEditableCount } from "./InlineEditableCount.jsx";
import {
  FLOW_COMPARE_PERIOD_OPTIONS,
  atrThroughSlots,
  coerceFlowTimeWindow,
  flowCompare,
  isAtrLocIndex,
  minutesToHHMM,
  noDirectConnectionNotice,
} from "../lib/flowCompareCore.js";
import {
  ITER_BOUNDS,
  defaultBoundForConnection,
  defaultIterateBoundFromConnection,
  iterateChosenBoundsConnect,
  iterateDisplayedDif,
  iteratePanelSections,
  iterateMacroEnd,
  iterateMixedSlots,
  iterateStreamSlots,
  sanitizeIterateBound,
} from "../lib/iterateDirectionCompare.js";
import {
  cloneCorridorOverrides,
  EMPTY_CORRIDOR_OVERRIDES,
  locApproachOnPair,
  withAddedPair,
  withRemovedPair,
} from "../lib/corridorOverrides.js";
import { BT_FLOW_STATUS_COLUMN_ENABLED } from "../lib/featureFlags.js";
import { ATR_VOLUME_TYPE, keepAtrFilesInPinMap } from "../lib/atrView.js";
import { inspectCountDayScope } from "../lib/uploadDayScope.js";
import {
  GLOBAL_VIEW_GOOD,
  applyGlobalViewCellPositions,
  applyGlobalViewEdits,
  assignGlobalViewCode,
  atrLaneNudge,
  atrSchematicTile,
  atrThroughAxisForSchematicCell,
  globalViewLinkHoverTitle,
  globalViewLinksAreDualCorridorMates,
  buildGlobalViewLayout,
  buildGlobalViewLinks,
  corridorOverrideSpecFromGlobalViewLink,
  globalViewEditsFromSavedLinks,
  seatNewStraightCorridors,
  sanitizeGlobalViewLayout,
  savedSchematicShouldApply,
  snapshotGlobalViewLayout,
  buildGlobalViewPinFileMap,
  defaultGlobalViewAssignments,
  dropGlobalViewCell,
  globalViewAvailableTimes,
  globalViewCellsForPeriod,
  globalViewConnectionPaint,
  globalViewDrawnLinks,
  globalViewGutterX,
  globalViewGutterY,
  globalViewLinkSegments,
  globalViewDropRect,
  shiftSchematicCells,
  globalViewVacantLegDots,
  hitGlobalViewVacantLeg,
  makeGlobalViewLinkFromLegs,
  globalViewLinksShareLegs,
  globalViewIntervalRows,
  globalViewPeriodWindow,
  globalViewStatusChipClass,
  globalViewStatusForCmp,
  globalViewStatusRowClass,
  globalViewStatusText,
  globalViewSummary,
  placeGlobalViewLinkChips,
  globalViewChipStack,
  globalViewChipBoundLabel,
  globalViewComparisonParts,
  globalViewLinkChipShowsTitle,
} from "../lib/globalView.js";
import { sanitizeSignedDigitsInput } from "../lib/textChars.js";
import { OpenInNewTabButton } from "./OpenInNewTabButton.jsx";

const TILE = { width: 172, height: 156 };
/** Fixed pitch so the block under a location is the one in the same column. */
const GUTTER_X = 148;
const GUTTER_Y = 88;
const ZOOM_MAX = 2.5;
/** Fit never blows a small project up past this, so a few blocks still read as blocks. */
const FIT_MAX = 1.6;
const ZOOM_STEP = 1.2;
const HISTORY_LIMIT = 50;
/** Extra empty slots around a live drag so a location can sit far from the cluster. */
const DRAG_DROP_PAD = 8;
const EDGE_PAN_MARGIN = 44;
const EDGE_PAN_STEP = 28;
/** Empty space on each side of the location grid, so a zoomed-in block is never flush to the viewport. */
const SHEET_PAD_X = 72;
/** Empty space above/below the grid so a north/south connection is not tucked under the tools bar. */
const SHEET_PAD_Y = 72;
/** Extra inset kept when the user has zoomed in, so panning cannot glue a location to the side. */
const ZOOM_SIDE_PAD = 48;

/** Keep the sheet from being dragged completely off the viewport. */
function clampPan(next, viewW, viewH, sheetW, sheetH, padX = 0) {
  if (!viewW || !viewH) return next;
  const minX = Math.min(padX, viewW - sheetW - padX);
  const maxX = Math.max(padX, viewW - sheetW - padX);
  const minY = Math.min(0, viewH - sheetH);
  const maxY = Math.max(0, viewH - sheetH);
  const x = Math.min(maxX, Math.max(minX, next.x));
  const y = Math.min(maxY, Math.max(minY, next.y));
  if (next.x === x && next.y === y) return next;
  return { x, y };
}

function statusChipCls(status, d) {
  return globalViewStatusChipClass(status, d);
}

function statusRowCls(status, d) {
  return globalViewStatusRowClass(status, d);
}

function statusLabel(status) {
  return globalViewStatusText(status);
}

function locHeading(code) {
  return code ? `Loc ${code}` : "Loc —";
}

function locMatchesQuery(code, displayName, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return true;
  const loc = String(code || "").toLowerCase();
  const name = String(displayName || "").toLowerCase();
  return loc.includes(q) || name.includes(q) || `loc ${loc}`.includes(q);
}

/** "006", "6", and "Loc 6" all mean location 6. A bare "0" is not a number yet. */
function locationNumberKey(value) {
  return String(value || "").replace(/\D/g, "").replace(/^0+/, "");
}

function locSearchRank(code, displayName, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return 0;
  const loc = String(code || "").toLowerCase();
  const name = String(displayName || "").toLowerCase();
  const queryKey = locationNumberKey(q);
  const locKey = locationNumberKey(loc);
  if (queryKey && locKey && queryKey === locKey) return 3;
  if (loc === q || name === q || `loc ${loc}` === q) return 3;
  if (!locMatchesQuery(code, displayName, q)) return 0;
  return 1;
}

/** Exact number wins. A partial query zooms only when one location matches. */
function schematicSearchTarget(cells, query, resolveCell) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return null;
  let bestRank = 0;
  const top = [];
  for (const cell of cells || []) {
    const { code, displayName } = resolveCell(cell);
    const rank = locSearchRank(code, displayName, q);
    if (rank > bestRank) {
      bestRank = rank;
      top.length = 0;
      top.push(cell);
    } else if (rank === bestRank && rank > 0) {
      top.push(cell);
    }
  }
  if (!top.length) return null;
  if (bestRank >= 3 || top.length === 1) return top[0];
  return null;
}

/** Search zoom: close enough to read the block, still showing the neighbor. */
const SEARCH_FOCUS_MAX = 1.2;

/** User zoom can sit at 100% even when Fit is larger than that. */
function schematicZoomFloor(fitZoom) {
  const fit = Number(fitZoom);
  if (!Number.isFinite(fit) || fit <= 0) return 1;
  return Math.min(fit, 1);
}

function schematicViewZoom(zoom, fitZoom, dragZoom) {
  if (dragZoom != null) return dragZoom;
  if (zoom == null) return fitZoom;
  return Math.min(ZOOM_MAX, Math.max(schematicZoomFloor(fitZoom), zoom));
}

function schematicZoomStep(current, factor, fitZoom) {
  const floor = schematicZoomFloor(fitZoom);
  const now = Number(current);
  if (!Number.isFinite(now) || now <= 0) return null;
  const raw = now * factor;
  if (factor < 1 && now > 1.001 && raw < 1) return 1;
  if (factor > 1 && now < 0.999 && raw > 1) return 1;
  const next = Math.min(ZOOM_MAX, Math.max(floor, raw));
  if (next <= floor + 0.001) return Math.abs(floor - fitZoom) < 0.001 ? null : floor;
  return next;
}

/** Bind wheel zoom when the canvas node exists, including after locations load. */
function bindGlobalViewViewport(el, { zoomRef, fitZoomRef, zoomAnchor, setZoom, setViewportSize }) {
  if (!el) return () => {};
  const measure = () => {
    const width = el.clientWidth;
    const height = el.clientHeight;
    setViewportSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  };
  measure();
  const onWheel = (event) => {
    event.preventDefault();
    const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (!delta) return;
    const rect = el.getBoundingClientRect();
    zoomAnchor.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const factor = delta < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
    const next = schematicZoomStep(zoomRef.current, factor, fitZoomRef.current);
    if (next == null) {
      zoomAnchor.current = null;
      setZoom(null);
      return;
    }
    setZoom(next);
  };
  el.addEventListener("wheel", onWheel, { passive: false });
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
  observer?.observe(el);
  return () => {
    el.removeEventListener("wheel", onWheel);
    observer?.disconnect();
  };
}

function schematicFocusZoom(viewW, viewH, tileW, tileH, fitZoom) {
  if (!viewW || !viewH || !tileW || !tileH) return fitZoom;
  const zoom = Math.min((viewW * 0.18) / tileW, (viewH * 0.22) / tileH);
  return Math.min(SEARCH_FOCUS_MAX, Math.max(fitZoom, zoom));
}

function schematicCellCenterOffset(cell, {
  viewZoom,
  pitchX,
  pitchY,
  tileWidth,
  tileHeight,
  viewW,
  viewH,
  originRow = 0,
  originCol = 0,
}) {
  return {
    left: SHEET_PAD_X * viewZoom + (cell.col - originCol) * pitchX * viewZoom + (tileWidth * viewZoom) / 2 - viewW / 2,
    top: SHEET_PAD_Y * viewZoom + (cell.row - originRow) * pitchY * viewZoom + (tileHeight * viewZoom) / 2 - viewH / 2,
  };
}

function LocationSearchField({ value, onChange, onConfirm, d, className = "" }) {
  return (
    <input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        onConfirm?.();
        event.currentTarget.blur();
      }}
      placeholder="Search location"
      aria-label="Search location"
      className={`w-44 rounded-lg border px-2.5 py-1 text-[11px] outline-none ${
        d
          ? "border-[#1e3052] bg-[#0b1730] text-slate-100 placeholder:text-slate-500"
          : "border-slate-300 bg-white text-slate-800 placeholder:text-slate-400"
      } ${className}`}
    />
  );
}

function signedText(value) {
  if (value == null) return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return n > 0 ? `+${n}` : String(n);
}

function countText(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "—";
  return raw === "null" ? "null" : raw;
}

function globalViewDataCellKey(connectionKey, comparisonId, entryKey) {
  return `${connectionKey}|${comparisonId}|${entryKey}`;
}

/** What onSlotEdit needs for one Data tab cell. An interval row is one clock time, the period row is the whole window. */
function dataTabSlotEdit({ connection, row, entry, side, raw, periodWindow, file }) {
  const minutes = entry.key === "period" ? null : Number(entry.key);
  const single = Number.isFinite(minutes);
  return {
    pinId: side === "a" ? connection.aPinId : connection.bPinId,
    slotKey: side === "a" ? row.slotA : row.slotB,
    raw,
    fromMin: single ? minutes : periodWindow?.from,
    toMin: single ? minutes : periodWindow?.to,
    file,
  };
}

function resolveGlobalViewDataEntry(entry, adjRow, boundA, boundB, endA, inSide) {
  const overrideA = adjRow?.a;
  const overrideB = adjRow?.b;
  const numA = overrideA != null && overrideA !== "" ? Number(overrideA) : Number(entry?.valA);
  const numB = overrideB != null && overrideB !== "" ? Number(overrideB) : Number(entry?.valB);
  const valA = Number.isFinite(numA) ? numA : null;
  const valB = Number.isFinite(numB) ? numB : null;
  const cmp = flowCompare(valA, valB);
  const signed = iterateDisplayedDif(boundA, boundB, valA, valB, endA, inSide);
  return {
    ...entry,
    valA,
    valB,
    diff: signed == null ? cmp.diff : signed,
    status: globalViewStatusForCmp(cmp),
  };
}

/** Period view counts one row per section. Interval view counts each interval row. */
function displayedReviewCount(connection, sections, {
  showIntervals,
  pinFileMap,
  periodWindow,
  dataTabAdjByKey,
}) {
  if (!showIntervals) return sections.filter((row) => row.periodStatus !== GLOBAL_VIEW_GOOD).length;
  let count = 0;
  for (const row of sections) {
    const intervals = globalViewIntervalRows(
      pinFileMap?.[connection.aPinId],
      pinFileMap?.[connection.bPinId],
      row.slotA,
      row.slotB,
      periodWindow?.from,
      periodWindow?.to,
    );
    if (!intervals.length) {
      if (row.periodStatus !== GLOBAL_VIEW_GOOD) count += 1;
      continue;
    }
    for (const entry of intervals) {
      const resolved = resolveGlobalViewDataEntry(
        entry,
        dataTabAdjByKey?.[globalViewDataCellKey(connection.key, row.id, entry.key)],
        row.boundA,
        row.boundB,
        row.endA,
      );
      if (resolved.status !== GLOBAL_VIEW_GOOD) count += 1;
    }
  }
  return count;
}

function LocationBoundChoices({ label, boundKey, bound, bounds, onChange, d, unlinked = false }) {
  const list = bounds?.length ? bounds : ITER_BOUNDS;
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className={`truncate text-[11px] font-semibold ${d ? "text-slate-100" : "text-slate-800"}`} title={label}>{label}</span>
      <span className="flex shrink-0 gap-1" role="group" aria-label={`Direction for ${label}`}>
        {list.map((item) => {
          const on = item === bound;
          return (
            <button
              key={item}
              type="button"
              aria-pressed={on}
              disabled={list.length < 2 && on}
              title={unlinked ? `${label} has no direct connection.` : `${label} ${item}`}
              onClick={() => onChange?.(boundKey, item)}
              className={`rounded px-1.5 py-1 text-[11px] font-bold leading-none ${
                on
                  ? (d ? "bg-amber-500/25 text-amber-200" : "bg-amber-100 text-amber-800")
                  : (d
                    ? "bg-[#0b1730] text-slate-400 hover:text-slate-200"
                    : "bg-slate-100 text-slate-500 hover:text-slate-800")
              }`}
            >
              {item}
            </button>
          );
        })}
      </span>
    </div>
  );
}

function globalViewDataTotals(resolvedBody, boundA, boundB, endA, inSide) {
  let sumA = 0;
  let sumB = 0;
  let any = false;
  for (const entry of resolvedBody) {
    if (!Number.isFinite(entry.valA) || !Number.isFinite(entry.valB)) continue;
    sumA += entry.valA;
    sumB += entry.valB;
    any = true;
  }
  const cmp = any ? flowCompare(sumA, sumB) : { diff: null, pctA: null, pctB: null };
  const signed = any ? iterateDisplayedDif(boundA, boundB, sumA, sumB, endA, inSide) : null;
  return {
    valA: any ? sumA : null,
    valB: any ? sumB : null,
    diff: signed == null ? cmp.diff : signed,
    status: any ? globalViewStatusForCmp(cmp) : GLOBAL_VIEW_GOOD,
  };
}

function dataTabBoundKey(connectionKey, pinId) {
  return `${connectionKey}|${pinId}`;
}

function boundsForLocation() {
  // A missing leg does not drop a bound. Another leg can still carry that
  // direction, so a 3-leg loc keeps NB, SB, EB, and WB.
  return ITER_BOUNDS;
}

function connectionEndPins(connection, pinById) {
  const a = pinById?.[connection?.aPinId];
  const b = pinById?.[connection?.bPinId];
  if (Number.isFinite(Number(a?.lat)) && Number.isFinite(Number(a?.lng))
    && Number.isFinite(Number(b?.lat)) && Number.isFinite(Number(b?.lng))) {
    return { pinA: a, pinB: b };
  }
  if (connection?.direction === "v") {
    return {
      pinA: { id: connection?.aPinId, lat: 1, lng: 0 },
      pinB: { id: connection?.bPinId, lat: 0, lng: 0 },
    };
  }
  return {
    pinA: { id: connection?.aPinId, lat: 0, lng: 0 },
    pinB: { id: connection?.bPinId, lat: 0, lng: 1 },
  };
}

function chosenLocationBound(boundKey, pinId, volumeFile, geometryFile, sideSelf, sideOther, direction, boundByCard, boundByPin) {
  const bounds = boundsForLocation(volumeFile, geometryFile);
  const connDefault = defaultBoundForConnection(sideSelf, sideOther, sideSelf);
  const picked = boundByCard?.[boundKey] ?? boundByPin?.[pinId];
  return sanitizeIterateBound(
    picked,
    bounds,
    connDefault || defaultIterateBoundFromConnection(sideSelf, bounds, direction !== "v"),
  );
}

function SchematicMinimap({ scrollBox, layout, tile, zoom, gutterX = GUTTER_X, gutterY = GUTTER_Y, d, onJump, onHold, onRelease }) {
  const mapRef = useRef(null);
  const dragRef = useRef(null);
  const overRef = useRef(false);
  const maxW = Math.min(520, Math.max(260, Math.round(scrollBox.width * 0.36)));
  const maxH = Math.min(300, Math.max(140, Math.round(scrollBox.height * 0.3)));
  const scale = Math.min(
    maxW / Math.max(1, scrollBox.scrollWidth),
    maxH / Math.max(1, scrollBox.scrollHeight),
  );
  const mapW = Math.max(1, scrollBox.scrollWidth * scale);
  const mapH = Math.max(1, scrollBox.scrollHeight * scale);
  const originX = scrollBox.originX || 0;
  const originY = scrollBox.originY || 0;
  const pitchX = (tile.width + gutterX) * zoom;
  const pitchY = (tile.height + gutterY) * zoom;
  const contentPoint = (event) => {
    const rect = mapRef.current?.getBoundingClientRect();
    if (!rect || !scale) return null;
    return {
      x: (event.clientX - rect.left) / scale,
      y: (event.clientY - rect.top) / scale,
    };
  };
  return (
    <div
      aria-label="Schematic overview"
      title="Click the map to jump. Drag the yellow box to move the view."
      className={`absolute bottom-3 right-3 z-10 rounded-md border p-1 shadow-lg ${
        d ? "border-[#1e3052] bg-[#0b1730]" : "border-slate-300 bg-white"
      }`}
      style={{ opacity: 0.4 }}
      onPointerEnter={() => {
        overRef.current = true;
        onHold?.();
      }}
      onPointerLeave={() => {
        overRef.current = false;
        if (!dragRef.current) onRelease?.();
      }}
    >
      <span
        ref={mapRef}
        className="relative block"
        style={{ width: mapW, height: mapH }}
        onPointerDown={(event) => {
          if (event.target?.dataset?.viewport) return;
          const point = contentPoint(event);
          if (!point) return;
          onJump(point.x - scrollBox.width / 2, point.y - scrollBox.height / 2);
        }}
      >
        {layout.cells.map((cell) => (
          <span
            key={cell.key}
            className={`pointer-events-none absolute rounded-[1px] ${d ? "bg-violet-300/90" : "bg-violet-500/80"}`}
            style={{
              left: (originX + cell.col * pitchX) * scale,
              top: (originY + cell.row * pitchY) * scale,
              width: Math.max(2, tile.width * zoom * scale),
              height: Math.max(2, tile.height * zoom * scale),
            }}
          />
        ))}
        <span
          data-viewport="true"
          role="slider"
          aria-label="Drag to move the view"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, scrollBox.scrollWidth - scrollBox.width)}
          aria-valuenow={Math.round(scrollBox.left)}
          title="Drag to move the view"
          className="absolute cursor-grab border-2 border-amber-300 bg-amber-400/40 active:cursor-grabbing"
          style={{
            left: scrollBox.left * scale,
            top: scrollBox.top * scale,
            width: Math.max(10, scrollBox.width * scale),
            height: Math.max(10, scrollBox.height * scale),
          }}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const point = contentPoint(event);
            if (!point) return;
            dragRef.current = {
              offsetX: point.x - scrollBox.left,
              offsetY: point.y - scrollBox.top,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            onHold?.();
          }}
          onPointerMove={(event) => {
            if (!dragRef.current) return;
            const point = contentPoint(event);
            if (!point) return;
            onJump(point.x - dragRef.current.offsetX, point.y - dragRef.current.offsetY);
          }}
          onPointerUp={(event) => {
            dragRef.current = null;
            if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
            if (!overRef.current) onRelease?.();
          }}
        />
      </span>
    </div>
  );
}

function comparisonChipLayoutClass(vertical, grouped) {
  if (!vertical) {
    return "flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 shadow-sm";
  }
  const round = grouped === "last"
    ? "rounded-r-md"
    : grouped === "first"
      ? "rounded-l-md"
      : grouped === "only"
        ? "rounded-md"
        : "";
  const join = grouped === "first" || grouped === "only" ? "" : "border-l-0";
  return `flex min-w-[2.75rem] flex-col items-center gap-0 whitespace-normal border px-2 py-1.5 ${round} ${join}`.trim();
}

function comparisonChipGroup(index, count) {
  if (count <= 1) return "only";
  if (index === 0) return "first";
  if (index === count - 1) return "last";
  return "mid";
}

function comparisonChipTokens(parts, id) {
  return parts.flatMap((part, index) => {
    const token = (
      <span key={`${id}-p-${index}`} className="text-[12px] leading-tight">{part}</span>
    );
    if (index === 0) return [token];
    return [
      <span
        key={`${id}-s-${index}`}
        data-chip-sep="h"
        className="my-0.5 block h-px w-full min-w-[1.5rem] self-stretch bg-current opacity-40"
        aria-hidden
      />,
      token,
    ];
  });
}

const ComparisonChip = memo(function ComparisonChip({
  entry, aCode, bCode, d, vertical = false, grouped = "only",
}) {
  const title = `${entry.bound || "Compare"}: ${entry.aSlot} @ ${locHeading(aCode)} → ${entry.bSlot} @ ${locHeading(bCode)}`
    + `\n${locHeading(aCode)} = ${countText(entry.valA)} · ${locHeading(bCode)} = ${countText(entry.valB)}`
    + `\nDiff = ${locHeading(bCode)} − ${locHeading(aCode)} = ${signedText(entry.diff)}`
    + `\n${entry.status === GLOBAL_VIEW_GOOD ? "Good — within ±5%" : "Needs review — outside ±5%"}`;
  const parts = vertical ? globalViewComparisonParts(entry) : null;
  const boundLabel = globalViewChipBoundLabel(entry.bound);
  return (
    <span
      title={title}
      data-chip-orient={vertical ? "vertical" : "horizontal"}
      className={`${comparisonChipLayoutClass(vertical, grouped)} font-mono font-extrabold leading-tight tabular-nums ${statusChipCls(entry.status, d)}`}
    >
      {boundLabel ? (
        <span className={`whitespace-nowrap font-sans font-extrabold tracking-wide opacity-80 ${vertical ? "text-[10px] leading-none" : "text-[11px]"}`}>
          {boundLabel}
        </span>
      ) : null}
      {vertical ? comparisonChipTokens(parts, entry.id || boundLabel || "cmp") : (
      <span className="text-[13px]">{entry.text}</span>
      )}
    </span>
  );
});

function linkPairLabel(link) {
  return `${locHeading(link.aCode)} ↔ ${locHeading(link.bCode)}`;
}

function linkChipRowClass(stack) {
  return stack === "h"
    ? "flex flex-col items-center gap-0.5"
    : "flex flex-row items-stretch justify-center";
}

function LinkChips({ links, d, onIterate, onRemove, hoverTitle = "" }) {
  return links.map((link) => {
    const stack = globalViewChipStack(link);
    const vertical = stack !== "h";
    const showTitle = globalViewLinkChipShowsTitle(stack);
    const pairLabel = linkPairLabel(link);
    const hint = [hoverTitle, "Left-click to iterate", "Right-click to remove"]
      .filter(Boolean)
      .join(". ");
    return (
    <div
      key={link.key}
      data-link-chips="true"
        data-chip-stack={stack}
        aria-label={pairLabel}
        title={hint}
        className={`flex cursor-pointer flex-col items-center gap-0.5 rounded-md ${
          showTitle ? `px-1 py-0.5 ${d ? "bg-[#0e1829]" : "bg-[#eef2f8]"}` : ""
        }`}
        onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
          onIterate?.(link);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onRemove?.(event, link);
        }}
    >
        {showTitle ? (
      <span
        className={`whitespace-nowrap text-[9px] font-semibold ${d ? "text-slate-300" : "text-slate-600"}`}
        style={{ textShadow: d ? "0 0 4px #0b1220, 0 1px 2px #0b1220" : "0 0 4px #fff, 0 1px 2px #fff" }}
      >
            {pairLabel}
      </span>
        ) : null}
      {link.comparisons.length === 0 ? (
        <span className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>no shared counts</span>
      ) : (
          <span className={`${linkChipRowClass(stack)} ${vertical ? "overflow-hidden rounded-md shadow-sm" : ""}`}>
            {link.comparisons.map((entry, index) => (
          <ComparisonChip
            key={entry.id}
            entry={entry}
            aCode={link.aCode}
            bCode={link.bCode}
            d={d}
                vertical={vertical}
                grouped={vertical ? comparisonChipGroup(index, link.comparisons.length) : "only"}
          />
            ))}
          </span>
      )}
    </div>
    );
  });
}

function LinkRemoveMenu({ menu, onRemove, onClose, d }) {
  if (!menu) return null;
  return (
    <div
      className="fixed inset-0 z-[80]"
      onClick={onClose}
      onContextMenu={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div
        role="menu"
        aria-label="Connection"
        className={`absolute min-w-[7.5rem] rounded-md border py-1 text-xs font-semibold shadow-lg ${
          d ? "border-[#1e3052] bg-[#0e1829] text-slate-100" : "border-slate-200 bg-white text-slate-800"
        }`}
        style={{ left: menu.x, top: menu.y }}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          role="menuitem"
          className={`block w-full px-3 py-1.5 text-left ${
            d ? "hover:bg-white/10" : "hover:bg-slate-100"
          }`}
          onClick={() => {
            onRemove(menu.link);
            onClose();
          }}
        >
          Remove
        </button>
      </div>
    </div>
  );
}

function iterateDrawerToggleClass(collapsed, d) {
  const size = collapsed
    ? "h-11 w-8 text-lg opacity-100"
    : "h-9 w-7 text-base opacity-0 group-hover/iterate:opacity-100 group-hover/hit:opacity-100 hover:opacity-100 focus-visible:opacity-100";
  const tone = d
    ? "border-[#1e3052] bg-[#0e1829] text-slate-200"
    : "border-slate-200 bg-white text-slate-700";
  return `flex items-center justify-center rounded-md border font-bold shadow-md transition-opacity ${size} ${tone}`;
}

function GlobalViewIterateDrawer({
  links,
  collapsed,
  onToggle,
  d,
  theme,
  cardProps,
}) {
  if (!links?.length) return null;
  return (
    <aside
      role="region"
      aria-label="Iterate"
      className={`group/iterate relative flex shrink-0 flex-col ${
        collapsed ? "w-10" : `w-[min(26rem,42%)] border-l ${theme.divider}`
      } ${d ? "bg-[#0a1525]" : "bg-white"}`}
    >
      <div className={`absolute inset-y-0 z-30 flex items-center justify-center ${
        collapsed ? "left-0 w-10" : "group/hit left-0 w-5 -translate-x-1/2"
      }`}
      >
        <button
          type="button"
          aria-label={collapsed ? "Expand iterate panel" : "Shrink iterate panel"}
          title={collapsed ? "Expand iterate panel" : "Shrink iterate panel"}
          onClick={onToggle}
          className={iterateDrawerToggleClass(collapsed, d)}
        >
          {collapsed ? "‹" : "›"}
        </button>
      </div>
      {collapsed ? null : (
        <div
          data-testid="global-view-iterate-scroll"
          className="min-h-0 flex-1 space-y-2 overflow-x-hidden overflow-y-auto p-2"
        >
          {links.map((link) => (
            <div key={link.key}>
              <p className={`mb-1 truncate text-[11px] font-semibold ${theme.text}`}>
                {linkPairLabel(link)}
              </p>
              <ConnectionCard connection={link} {...cardProps} showIntervals showStreet={false} />
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}

/**
 * One block: the location code in the middle is editable, so a wrong pairing
 * can be corrected by typing the loc code that really belongs here.
 */
function VacantLegDot({
  dot,
  code,
  d,
  active = false,
  hover = false,
  dragging = false,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onHover,
  onLeave,
}) {
  const label = `Vacant ${dot.side} of ${locHeading(code)}`;
  const size = active || hover ? "h-4 w-4" : "h-3.5 w-3.5";
  const fill = d ? "bg-emerald-400" : "bg-emerald-500";
  return (
    <button
      type="button"
      data-vacant-leg={`${dot.cellKey}:${dot.side}`}
      data-testid="global-view-vacant-leg"
      aria-label={label}
      title={label}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onMouseEnter={onHover}
      onMouseLeave={onLeave}
      className={`pointer-events-auto absolute z-40 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full ${
        dragging ? "cursor-grabbing" : "cursor-grab"
      }`}
      style={{ left: dot.left, top: dot.top }}
    >
      <span className={`block rounded-full ${size} ${fill}`} />
    </button>
  );
}

const LocationBlock = memo(function LocationBlock({
  code,
  displayName,
  values,
  visibleSlots,
  throughAxis = null,
  laneNudge = { x: 0, y: 0 },
  tile,
  draftValue,
  onDraftChange,
  onCommit,
  onCancel,
  pinId = null,
  editFile = null,
  periodWindow = null,
  onSlotEdit = null,
  theme,
  d,
}) {
  const label = locHeading(code);
  const atr = isAtrLocIndex(code);
  const onSlotCommit = onSlotEdit && pinId
    ? (slotKey, raw) => onSlotEdit({
      pinId, slotKey, raw, fromMin: periodWindow?.from, toMin: periodWindow?.to, file: editFile,
    })
    : null;
  const center = (
    <input
      type="text"
      value={draftValue ?? code}
      onChange={(event) => onDraftChange(event.target.value.replace(/\s+/g, "").slice(0, 12))}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
          event.currentTarget.blur();
        }
      }}
      onBlur={onCommit}
      className={`w-full select-text bg-transparent text-center font-bold outline-none ${
        atr ? "text-[8px] leading-none" : "text-[11px]"
      } ${
        d ? "text-[#0b1730]" : "text-white"
      }`}
      aria-label={`Location on this block, ${label}`}
      title={`${displayName || label}\nType the loc code that belongs here and press Enter`}
    />
  );
  const axis = throughAxis === "ew" ? "ew" : "ns";
  const size = atr ? atrSchematicTile(axis) : tile;
  const nudgeX = Number(laneNudge?.x) || 0;
  const nudgeY = Number(laneNudge?.y) || 0;
  return (
    <div style={(nudgeX || nudgeY) ? { transform: `translate(${nudgeX}px, ${nudgeY}px)` } : undefined}>
    <FlowSlotGrid
      values={values}
      visibleSlots={atr ? atrThroughSlots(axis) : visibleSlots}
      centerLabel={center}
      readOnly
      onSlotCommit={onSlotCommit}
      width={size.width}
      height={size.height}
      ariaPrefix={label}
      theme={theme}
      d={d}
      layout={atr ? "atr" : "intersection"}
      throughAxis={atr ? axis : null}
    />
    </div>
  );
});

const ConnectionCard = memo(function ConnectionCard({
  connection,
  pinFileMap,
  pinGeometryFileMap = {},
  pinById = {},
  cells = {},
  boundByCard = {},
  boundByPin = {},
  onBoundChange = null,
  periodWindow,
  periodLabel,
  showIntervals = false,
  showStreet = true,
  dataTabAdjByKey = {},
  onDataTabCellChange = null,
  onSlotEdit = null,
  corridorPairs = null,
  labels = {},
  theme,
  d,
}) {
  const aHead = locHeading(connection.aCode);
  const bHead = locHeading(connection.bCode);
  const fileA = pinFileMap?.[connection.aPinId];
  const fileB = pinFileMap?.[connection.bPinId];
  const geometryA = pinGeometryFileMap?.[connection.aPinId];
  const geometryB = pinGeometryFileMap?.[connection.bPinId];
  const boundsA = boundsForLocation(fileA, geometryA);
  const boundsB = boundsForLocation(fileB, geometryB);
  const boundKeyA = dataTabBoundKey(connection.key, connection.aPinId);
  const boundKeyB = dataTabBoundKey(connection.key, connection.bPinId);
  const sideA = locApproachOnPair(corridorPairs, connection.aCode, connection.bCode, connection.aCode, labels);
  const sideB = locApproachOnPair(corridorPairs, connection.aCode, connection.bCode, connection.bCode, labels);
  const boundA = chosenLocationBound(boundKeyA, connection.aPinId, fileA, geometryA, sideA, sideB, connection.direction, boundByCard, boundByPin);
  const boundB = chosenLocationBound(boundKeyB, connection.bPinId, fileB, geometryB, sideB, sideA, connection.direction, boundByCard, boundByPin);
  const boundsConnect = iterateChosenBoundsConnect(boundA, boundB, sideA, sideB);
  const unlinked = !sideA || !sideB;
  const boundNotice = unlinked || !boundsConnect
    ? noDirectConnectionNotice(aHead, bHead)
    : "";
  const { pinA, pinB } = connectionEndPins(connection, pinById);
  // Columns stay on the bounds the user picked. A mixed pair still computes
  // both in/out tables. Opposite bounds stay on one table here.
  const sections = iteratePanelSections(boundA, boundB, boundsConnect, sideA, sideB).map((stream) => {
    const boundColA = stream.turnPair ? (stream.boundBySide?.[sideA] || stream.boundA) : stream.boundA;
    const boundColB = stream.turnPair ? (stream.boundBySide?.[sideB] || stream.boundB) : stream.boundB;
    const slots = stream.slotA
      ? { slotA: stream.slotA, slotB: stream.slotB }
      : (stream.mixedPair
        ? iterateMixedSlots(stream.boundA, stream.boundB, pinA, pinB, stream.useOppositeSlots)
        : iterateStreamSlots(boundColA, boundColB, pinA, pinB));
    const endA = iterateMacroEnd(boundColA, pinA, pinB);
    const periodA = cells?.[connection.aPinId]?.[slots.slotA];
    const periodB = cells?.[connection.bPinId]?.[slots.slotB];
    const periodCmp = flowCompare(periodA, periodB);
    return {
      ...stream,
      ...slots,
      endA,
      id: stream.stream || `${stream.boundA}|${stream.boundB}`,
      periodA,
      periodB,
      periodStatus: globalViewStatusForCmp(periodCmp),
    };
  });
  const reviewCount = displayedReviewCount(connection, sections, {
    showIntervals,
    pinFileMap,
    periodWindow,
    dataTabAdjByKey,
  });
  // The card follows the period total. Interval rows can still say Review
  // without turning a green total into Needs review.
  const flagged = sections.length === 0
    || sections.some((row) => row.periodStatus !== GLOBAL_VIEW_GOOD);
  const cardStatus = flagged ? "review" : GLOBAL_VIEW_GOOD;
  const thCls = `border px-2 py-1 text-right text-[10px] font-semibold uppercase ${
    d ? "border-[#1e3052]/80 bg-[#0d1a2e]/70 text-slate-400" : "border-slate-200/80 bg-slate-50/70 text-slate-500"
  }`;
  const thTime = `${thCls} text-left`;
  const tdCls = `border px-2 py-0.5 text-right font-mono text-[11px] tabular-nums ${
    d ? "border-[#1e3052]/80" : "border-slate-200/80"
  }`;
  const tdTime = `${tdCls} text-left whitespace-nowrap`;
  const arrow = connection.direction === "v" ? "↕" : "↔";
  return (
    <div className={`flex flex-col overflow-hidden rounded-lg border ${
      d ? "border-[#1e3052]/80 bg-[#0d1a2e]/40" : "border-slate-200/80 bg-white/40"
    }`}
    >
      <div className={`flex flex-wrap items-center justify-between gap-2 border-b px-2.5 py-1.5 ${theme.divider}`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <LocationBoundChoices
              label={aHead}
              boundKey={boundKeyA}
              bound={boundA}
              bounds={boundsA}
              onChange={onBoundChange}
              d={d}
              unlinked={unlinked}
            />
            <span className={`text-[11px] ${theme.textSub}`} aria-hidden>{arrow}</span>
            <LocationBoundChoices
              label={bHead}
              boundKey={boundKeyB}
              bound={boundB}
              bounds={boundsB}
              onChange={onBoundChange}
              d={d}
              unlinked={unlinked}
            />
          </div>
          {showStreet ? (
          <div className={`truncate text-[10px] ${theme.textSub}`}>
            {connection.street || (connection.direction === "v" ? "North / south corridor" : "East / west corridor")}
          </div>
          ) : null}
        </div>
        {BT_FLOW_STATUS_COLUMN_ENABLED ? (
          <span
            className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${statusChipCls(cardStatus, d)}`}
          >
            {flagged
              ? `Needs review${reviewCount ? ` (${reviewCount})` : ""}`
              : "Good"}
          </span>
        ) : null}
      </div>
      {boundNotice ? (
        <p
          role="status"
          className={`border-b px-2.5 py-1.5 text-[11px] font-semibold leading-snug ${
            d ? "border-[#1e3052] bg-amber-500/10 text-amber-200" : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          {boundNotice}
        </p>
      ) : null}
      {sections.length === 0 ? (
        <div className={`px-2.5 py-2 text-[11px] ${d ? "text-amber-200" : "text-amber-900"}`}>
          No shared counts on this connection yet.
        </div>
      ) : (
        <div className="space-y-2 p-2">
          {sections.map((row) => {
            const intervals = showIntervals
              ? globalViewIntervalRows(
                fileA,
                fileB,
                row.slotA,
                row.slotB,
                periodWindow?.from,
                periodWindow?.to,
              )
              : [];
            const body = intervals.length
              ? intervals
              : [{
                key: "period",
                time: periodLabel,
                valA: row.periodA ?? "",
                valB: row.periodB ?? "",
                status: row.periodStatus,
              }];
            const resolvedBody = body.map((entry) => resolveGlobalViewDataEntry(
              entry,
              dataTabAdjByKey[globalViewDataCellKey(connection.key, row.id, entry.key)],
              row.boundA,
              row.boundB,
              row.endA,
              row.inSide,
            ));
            const totals = intervals.length
              ? globalViewDataTotals(resolvedBody, row.boundA, row.boundB, row.endA, row.inSide)
              : null;
            return (
            <div key={row.id}>
              {row.title ? (
                <p className={`mb-1 text-[9px] font-bold uppercase tracking-wide ${theme.textSub}`}>
                  {row.title}
                </p>
              ) : null}
              <table className={`w-full border-collapse ${d ? "border border-[#1e3052] text-slate-100" : "border border-slate-200 text-black"}`}>
                <thead>
                  <tr>
                    <th className={thTime}>Time</th>
                    <th className={thCls}>Dif</th>
                    <th className={thCls} title={`${row.slotA} @ ${aHead}`}>
                      {aHead}
                      {row.boundA ? (
                        <span className="mt-0.5 block font-bold">{row.boundA}</span>
                      ) : null}
                    </th>
                    <th className={thCls} title={`${row.slotB} @ ${bHead}`}>
                      {bHead}
                      {row.boundB ? (
                        <span className="mt-0.5 block font-bold">{row.boundB}</span>
                      ) : null}
                    </th>
                    {BT_FLOW_STATUS_COLUMN_ENABLED ? <th className={thCls}>Status</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {resolvedBody.map((entry) => (
                    <tr key={entry.key} className={BT_FLOW_STATUS_COLUMN_ENABLED ? statusRowCls(entry.status, d) : undefined}>
                      <td className={tdTime}>{entry.time}</td>
                      <td className={`${tdCls} font-bold`}>{signedText(entry.diff)}</td>
                      <td className={tdCls}>
                        <InlineEditableCount
                          text={countText(entry.valA)}
                          editable={Boolean(onSlotEdit || onDataTabCellChange)}
                          onCommit={(raw) => (onSlotEdit
                            ? onSlotEdit(dataTabSlotEdit({ connection, row, entry, side: "a", raw, periodWindow, file: fileA }))
                            : onDataTabCellChange?.(
                              globalViewDataCellKey(connection.key, row.id, entry.key),
                              "a",
                              raw,
                            ))}
                          ariaLabel={`${aHead} ${row.boundA || ""} at ${entry.time}`.trim()}
                        />
                      </td>
                      <td className={tdCls}>
                        <InlineEditableCount
                          text={countText(entry.valB)}
                          editable={Boolean(onSlotEdit || onDataTabCellChange)}
                          onCommit={(raw) => (onSlotEdit
                            ? onSlotEdit(dataTabSlotEdit({ connection, row, entry, side: "b", raw, periodWindow, file: fileB }))
                            : onDataTabCellChange?.(
                              globalViewDataCellKey(connection.key, row.id, entry.key),
                              "b",
                              raw,
                            ))}
                          ariaLabel={`${bHead} ${row.boundB || ""} at ${entry.time}`.trim()}
                        />
                      </td>
                      {BT_FLOW_STATUS_COLUMN_ENABLED ? (
                        <td className={tdCls}>
                          <span className={`inline-block rounded border px-1 py-0.5 text-[9px] font-bold ${statusChipCls(entry.status, d)}`}>
                            {statusLabel(entry.status)}
                          </span>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                  {totals ? (
                    <tr className={BT_FLOW_STATUS_COLUMN_ENABLED ? statusRowCls(totals.status, d) : undefined}>
                      <td className={`${tdTime} font-bold`}>Total</td>
                      <td className={`${tdCls} font-bold`}>{signedText(totals.diff)}</td>
                      <td className={`${tdCls} font-bold`}>{countText(totals.valA)}</td>
                      <td className={`${tdCls} font-bold`}>{countText(totals.valB)}</td>
                      {BT_FLOW_STATUS_COLUMN_ENABLED ? (
                        <td className={tdCls}>
                          <span className={`inline-block rounded border px-1 py-0.5 text-[9px] font-bold ${statusChipCls(totals.status, d)}`}>
                            {statusLabel(totals.status)}
                          </span>
                        </td>
                      ) : null}
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
});

/**
 * All Flow Global View (DEV-351): a Schematic tab with connected locations
 * packed into corridor rows, and a Data tab with one flagged comparison table
 * per connection.
 */
export function BtFlowGlobalViewModal({
  open = false,
  pins = [],
  labels = {},
  pinDisplayNames = {},
  cells = {},
  nodeSlots = {},
  pinFileMap = {},
  pinGeometryFileMap = {},
  boundByPinId = null,
  files = [],
  selectedTypes = [],
  atrClassHint = "",
  corridorPairs = null,
  atrAxisByPinId = null,
  corridorOverrides = null,
  onCorridorOverridesChange = null,
  savedSchematicLayout = null,
  onSchematicLayoutChange = null,
  onSlotEdit = null,
  countFromMin = null,
  countToMin = null,
  countPeriod = null,
  countDays = undefined,
  onOpenInNewTab = null,
  theme,
  d,
}) {
  const [locQuery, setLocQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [tab, setTab] = useState("schematic");
  /** Keep the Data tab mounted after the first visit so toggling back is cheap. */
  const [dataReady, setDataReady] = useState(false);
  const [showIntervals, setShowIntervals] = useState(false);
  const [period, setPeriod] = useState("AM");
  const [fromMin, setFromMin] = useState(null);
  const [toMin, setToMin] = useState(null);
  /** Slot → location corrections typed on the blocks. */
  const [overrides, setOverrides] = useState({});
  /** Dragged schematic positions. null = still the auto lattice. */
  const [schematicCells, setSchematicCells] = useState(null);
  const [removedLinkKeys, setRemovedLinkKeys] = useState([]);
  const [addedPairs, setAddedPairs] = useState([]);
  const [blockDrag, setBlockDrag] = useState(null);
  const blockDragRef = useRef(null);
  const [dragZoom, setDragZoom] = useState(null);
  const originRef = useRef({ row: 0, col: 0 });
  const editing = true;
  const [iterateLinkKeys, setIterateLinkKeys] = useState([]);
  const [iteratePanelMin, setIteratePanelMin] = useState(false);
  const [linkMenu, setLinkMenu] = useState(null);
  const [connectHoverKeys, setConnectHoverKeys] = useState(null);
  const [legDrag, setLegDrag] = useState(null);
  const legDragRef = useRef(null);
  const vacantDotsRef = useRef([]);
  const displayCellsRef = useRef([]);
  const editedLinksRef = useRef([]);
  const previewLineRef = useRef(null);
  const connectPairRef = useRef(() => {});
  const moveLegDragRef = useRef(() => {});
  const endLegDragRef = useRef(() => {});
  const corridorOverridesRef = useRef(corridorOverrides);
  const onSchematicLayoutChangeRef = useRef(onSchematicLayoutChange);
  onSchematicLayoutChangeRef.current = onSchematicLayoutChange;
  const undoStackRef = useRef([]);
  const redoStackRef = useRef([]);
  const undoRef = useRef(() => {});
  const redoRef = useRef(() => {});
  const editingRef = useRef(false);
  editingRef.current = editing;
  const [historyTick, setHistoryTick] = useState(0);
  const [draft, setDraft] = useState(null);
  /** Session-only Loc A/B edits on the Data tab — not saved with All Flow state. */
  const [dataTabAdjByKey, setDataTabAdjByKey] = useState({});
  // Saved or imported edits change the counts underneath. A typed Loc A/B value would hide them.
  useEffect(() => {
    setDataTabAdjByKey((prev) => (Object.keys(prev).length ? {} : prev));
  }, [files]);
  /** One bound per location on each Data tab card. Another card for the same location keeps its own choice. */
  const [dataTabBoundByCard, setDataTabBoundByCard] = useState({});
  const viewportRef = useRef(null);
  const viewportUnbindRef = useRef(null);
  /** null = fit the whole sheet on screen; a number = the user's own zoom. */
  const [zoom, setZoom] = useState(null);
  const zoomRef = useRef(1);
  const fitZoomRef = useRef(1);
  const zoomAnchor = useRef(null);
  /** Cell to center after a search zoom. The layout effect consumes it once. */
  const searchFocusRef = useRef(null);
  const searchFocusedKeyRef = useRef("");
  const hideMinimapTimer = useRef(null);
  const minimapHeld = useRef(false);
  const [minimapOn, setMinimapOn] = useState(false);
  const panRef = useRef({ x: 0, y: 0 });
  const dragRef = useRef(null);
  /** Sheet offset inside the clipped viewport. Drag moves this; there is no scrollbar. */
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const setViewportNode = useCallback((el) => {
    viewportUnbindRef.current?.();
    viewportUnbindRef.current = null;
    viewportRef.current = el;
    if (!el) return;
    viewportUnbindRef.current = bindGlobalViewViewport(el, {
      zoomRef, fitZoomRef, zoomAnchor, setZoom, setViewportSize,
    });
  }, []);

  const handleGlobalViewKey = useCallback((event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (!mod) return;
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable) return;
    const key = String(event.key || "").toLowerCase();
    if (key === "z" && event.shiftKey) {
      event.preventDefault();
      redoRef.current();
      return;
    }
    if (key === "z") {
      event.preventDefault();
      undoRef.current();
      return;
    }
    if (key === "y") {
      event.preventDefault();
      redoRef.current();
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener("keydown", handleGlobalViewKey);
    return () => window.removeEventListener("keydown", handleGlobalViewKey);
  }, [open, handleGlobalViewKey]);

  useEffect(() => {
    if (open) return;
    setTab("schematic");
    setDataReady(false);
    setShowIntervals(false);
    setPeriod("WHOLE_DAY");
    setFromMin(null);
    setToMin(null);
    setLocQuery("");
    setStatusFilter("all");
    setZoom(null);
    setPan({ x: 0, y: 0 });
    setMinimapOn(false);
    setOverrides({});
    setSchematicCells(null);
    setRemovedLinkKeys([]);
    setAddedPairs([]);
    undoStackRef.current = [];
    redoStackRef.current = [];
    setHistoryTick(0);
    setBlockDrag(null);
    setDragZoom(null);
    originRef.current = { row: 0, col: 0 };
    setLinkMenu(null);
    setConnectHoverKeys(null);
    setLegDrag(null);
    legDragRef.current = null;
    setDraft(null);
    setDataTabAdjByKey({});
    setDataTabBoundByCard({});
  }, [open]);

  const handleDataTabBoundChange = useCallback((boundKey, bound) => {
    if (boundKey == null || !bound) return;
    setDataTabBoundByCard((prev) => ({ ...prev, [boundKey]: bound }));
  }, []);

  const handleDataTabCellChange = useCallback((cellKey, side, raw) => {
    const digits = sanitizeSignedDigitsInput(raw);
    setDataTabAdjByKey((prev) => ({
      ...prev,
      [cellKey]: {
        ...(prev[cellKey] || {}),
        [side]: digits,
      },
    }));
  }, []);

  const layout = useMemo(
    () => (open
      ? buildGlobalViewLayout({
        pins,
        labels,
        corridorPairs,
        cellPositions: schematicCells ? null : savedSchematicLayout,
        atrAxisByPinId,
      })
      : { cells: [], links: [], codeByPinId: {}, pinIdByCode: {}, rowCount: 0, colCount: 0 }),
    [open, pins, labels, corridorPairs, schematicCells, savedSchematicLayout, atrAxisByPinId],
  );
  const sessionCells = useMemo(() => {
    if (schematicCells) return schematicCells;
    if (!open) return null;
    if (!savedSchematicShouldApply(savedSchematicLayout, layout)) return null;
    const placed = applyGlobalViewCellPositions(layout.cells, savedSchematicLayout);
    return placed === layout.cells ? null : placed;
  }, [open, schematicCells, layout, savedSchematicLayout]);
  const editedLayout = useMemo(() => {
    const next = applyGlobalViewEdits(layout, {
      cells: sessionCells,
      removedKeys: removedLinkKeys,
      added: addedPairs,
    });
    if (schematicCells) return next;
    const saved = sanitizeGlobalViewLayout(savedSchematicLayout);
    if (!savedSchematicShouldApply(saved, layout)) return next;
    return seatNewStraightCorridors(next, saved.links);
  }, [layout, sessionCells, removedLinkKeys, addedPairs, schematicCells, savedSchematicLayout]);
  const schematicCellsRef = useRef(schematicCells);
  schematicCellsRef.current = schematicCells;
  const addedPairsRef = useRef(addedPairs);
  addedPairsRef.current = addedPairs;
  const removedLinkKeysRef = useRef(removedLinkKeys);
  removedLinkKeysRef.current = removedLinkKeys;
  const editedLayoutRef = useRef(editedLayout);
  editedLayoutRef.current = editedLayout;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const restoredLinksRef = useRef(false);
  useEffect(() => {
    if (!open) {
      restoredLinksRef.current = false;
      return;
    }
    if (restoredLinksRef.current || !layout.cells?.length) return;
    const saved = sanitizeGlobalViewLayout(savedSchematicLayout);
    restoredLinksRef.current = true;
    if (!saved.links.length) return;
    if (!savedSchematicShouldApply(saved, layout)) return;
    const edits = globalViewEditsFromSavedLinks(layout, saved.links);
    setAddedPairs(edits.added);
    setRemovedLinkKeys(edits.removedKeys);
  }, [open, layout, savedSchematicLayout]);
  const assignments = useMemo(() => {
    const base = defaultGlobalViewAssignments(editedLayout);
    for (const key of Object.keys(base)) {
      const override = overrides[key];
      if (override && editedLayout.codeByPinId?.[override] != null) base[key] = override;
    }
    return base;
  }, [editedLayout, overrides]);
  const dayScope = useMemo(() => inspectCountDayScope(files), [files]);
  const dayPick = useMemo(() => {
    if (countDays == null) return dayScope.days;
    const allowed = new Set((dayScope.days || []).map((day) => String(day)));
    const picked = (Array.isArray(countDays) ? countDays : [])
      .map((day) => String(day))
      .filter((day) => allowed.has(day));
    return picked.length ? picked : dayScope.days;
  }, [countDays, dayScope.days]);
  const viewPinFileMap = useMemo(() => {
    if (!dayScope.showPicker || !files.length) return pinFileMap;
    const built = buildGlobalViewPinFileMap(pins, labels, files, {
      selectedTypes: (selectedTypes || []).filter((type) => type !== ATR_VOLUME_TYPE),
      selectedDays: dayPick,
      showPicker: true,
      countDayScope: dayScope,
    });
    return keepAtrFilesInPinMap(built, pins, labels, pinFileMap);
  }, [dayScope, files, pins, labels, selectedTypes, dayPick, pinFileMap]);
  const hasFiles = Object.keys(viewPinFileMap || {}).length > 0;
  const availableTimes = useMemo(
    () => (hasFiles ? globalViewAvailableTimes(viewPinFileMap) : []),
    [hasFiles, viewPinFileMap],
  );
  const rangeFrom = Number.isFinite(countFromMin) ? countFromMin : fromMin;
  const rangeTo = Number.isFinite(countToMin) ? countToMin : toMin;
  const periodId = countPeriod || period;
  const periodWindow = useMemo(() => {
    if (!hasFiles) return { from: 0, to: 24 * 60 };
    const custom = Number.isFinite(rangeFrom) && Number.isFinite(rangeTo) ? { from: rangeFrom, to: rangeTo } : null;
    return globalViewPeriodWindow(viewPinFileMap, periodId, custom);
  }, [hasFiles, viewPinFileMap, periodId, rangeFrom, rangeTo]);
  const viewCells = useMemo(() => {
    if (!hasFiles) return cells;
    const custom = Number.isFinite(rangeFrom) && Number.isFinite(rangeTo) ? { from: rangeFrom, to: rangeTo } : null;
    return globalViewCellsForPeriod(viewPinFileMap, periodId, custom);
  }, [hasFiles, viewPinFileMap, periodId, rangeFrom, rangeTo, cells]);

  useEffect(() => {
    if (!availableTimes.length) return;
    const next = coerceFlowTimeWindow(fromMin, toMin, availableTimes, period);
    if (next.from !== fromMin) setFromMin(next.from);
    if (next.to !== toMin) setToMin(next.to);
  }, [availableTimes, fromMin, toMin, period]);

  const pinById = useMemo(() => {
    const map = {};
    for (const pin of pins || []) {
      if (pin?.id != null) map[pin.id] = pin;
    }
    return map;
  }, [pins]);
  const links = useMemo(
    () => buildGlobalViewLinks({ layout: editedLayout, assignments, cells: viewCells, nodeSlots }),
    [editedLayout, assignments, viewCells, nodeSlots],
  );
  // Same pairs as the grid. A pair on the same row or column is drawn even
  // when a blank block sits between them. A diagonal is not.
  const drawnLinks = useMemo(() => globalViewDrawnLinks(links), [links]);
  const summary = useMemo(
    () => globalViewSummary(links, editedLayout.cells.length),
    [links, editedLayout],
  );
  const tile = TILE;
  const gutterX = useMemo(
    () => globalViewGutterX(drawnLinks, { minGap: GUTTER_X, cells: editedLayout.cells }),
    [drawnLinks, editedLayout.cells],
  );
  const gutterY = useMemo(
    () => globalViewGutterY(drawnLinks, { minGap: GUTTER_Y, cells: editedLayout.cells }),
    [drawnLinks, editedLayout.cells],
  );
  const pitchX = tile.width + gutterX;
  const pitchY = tile.height + gutterY;
  const displayCells = useMemo(() => {
    if (!blockDrag?.live) return editedLayout.cells;
    return editedLayout.cells.map((cell) => (
      cell.key === blockDrag.key
        ? { ...cell, row: blockDrag.row, col: blockDrag.col }
        : cell
    ));
  }, [editedLayout.cells, blockDrag]);
  const dropRect = useMemo(() => {
    const pad = blockDrag?.live ? DRAG_DROP_PAD : (editing ? 1 : 0);
    return globalViewDropRect(displayCells, pad, blockDrag?.live ? blockDrag : null);
  }, [displayCells, blockDrag, editing]);
  const originRow = dropRect.minRow;
  const originCol = dropRect.minCol;
  const renderCells = useMemo(
    () => shiftSchematicCells(displayCells, originRow, originCol),
    [displayCells, originRow, originCol],
  );
  const linkPlacements = useMemo(
    () => placeGlobalViewLinkChips(renderCells, drawnLinks, {
      tileW: tile.width,
      tileH: tile.height,
      pitchX,
      pitchY,
    }),
    [renderCells, drawnLinks, tile.width, tile.height, pitchX, pitchY],
  );
  const linkLines = useMemo(
    () => globalViewLinkSegments(renderCells, drawnLinks, {
      tileW: tile.width,
      tileH: tile.height,
      pitchX,
      pitchY,
    }),
    [renderCells, drawnLinks, tile.width, tile.height, pitchX, pitchY],
  );
  const vacantDots = useMemo(() => globalViewVacantLegDots(renderCells, editedLayout.links, {
      tileW: tile.width,
      tileH: tile.height,
      pitchX,
      pitchY,
  }), [renderCells, editedLayout.links, tile.width, tile.height, pitchX, pitchY]);
  vacantDotsRef.current = vacantDots;
  displayCellsRef.current = displayCells;
  editedLinksRef.current = editedLayout.links;

  useEffect(() => {
    if (!open || tab !== "schematic") return;
    const el = viewportRef.current;
    if (!el) return;
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (!width || !height) return;
    setViewportSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, [open, tab]);

  const colCount = Math.max(1, dropRect.maxCol - dropRect.minCol + 1);
  const rowCount = Math.max(1, dropRect.maxRow - dropRect.minRow + 1);
  const contentWidth = SHEET_PAD_X * 2 + colCount * pitchX;
  const gridHeight = rowCount * pitchY;
  const contentHeight = SHEET_PAD_Y * 2 + gridHeight;
  const fitZoom = viewportSize.width > 0 && viewportSize.height > 0
    ? Math.min(
      FIT_MAX,
      (viewportSize.width - 32) / contentWidth,
      (viewportSize.height - 32) / contentHeight,
    )
    : 1;
  const viewZoom = schematicViewZoom(zoom, fitZoom, dragZoom);
  fitZoomRef.current = fitZoom;
  const sheetW = contentWidth * viewZoom;
  const sheetH = contentHeight * viewZoom;
  const sidePad = zoom == null ? 0 : ZOOM_SIDE_PAD;
  panRef.current = pan;

  useLayoutEffect(() => {
    const viewW = viewportSize.width;
    const viewH = viewportSize.height;
    if (!viewW || !viewH) return;
    const previous = zoomRef.current;
    zoomRef.current = viewZoom;
    const prevOrigin = originRef.current;
    originRef.current = { row: originRow, col: originCol };
    const originShiftX = (prevOrigin.col - originCol) * pitchX * viewZoom;
    const originShiftY = (prevOrigin.row - originRow) * pitchY * viewZoom;
    const place = (next) => clampPan(next, viewW, viewH, sheetW, sheetH, sidePad);
    const focus = searchFocusRef.current;
    if (focus) {
      searchFocusRef.current = null;
      const { left, top } = schematicCellCenterOffset(focus, {
        viewZoom,
        pitchX,
        pitchY,
        tileWidth: tile.width,
        tileHeight: tile.height,
        viewW,
        viewH,
        originRow,
        originCol,
      });
      const centered = place({ x: -left, y: -top });
      setPan((current) => (current.x === centered.x && current.y === centered.y ? current : centered));
      return;
    }
    if (zoom == null && dragZoom == null && !blockDrag?.live) {
      const centered = place({ x: (viewW - sheetW) / 2, y: (viewH - sheetH) / 2 });
      setPan((current) => (current.x === centered.x && current.y === centered.y ? current : centered));
      return;
    }
    const shifted = originShiftX || originShiftY
      ? { x: panRef.current.x - originShiftX, y: panRef.current.y - originShiftY }
      : panRef.current;
    if (previous === viewZoom) {
      const next = place(shifted);
      setPan((current) => (current.x === next.x && current.y === next.y ? current : next));
      return;
    }
    const anchor = zoomAnchor.current || { x: viewW / 2, y: viewH / 2 };
    zoomAnchor.current = null;
    const pointX = (anchor.x - shifted.x) / (previous || 1);
    const pointY = (anchor.y - shifted.y) / (previous || 1);
    setPan(place({
      x: anchor.x - pointX * viewZoom,
      y: anchor.y - pointY * viewZoom,
    }));
  }, [viewZoom, zoom, dragZoom, blockDrag, sheetW, sheetH, sidePad, viewportSize.width, viewportSize.height, originRow, originCol, pitchX, pitchY]);

  const stepZoom = (factor) => {
    zoomAnchor.current = null;
    const next = schematicZoomStep(viewZoom, factor, fitZoom);
    if (next == null) {
      setZoom(null);
      return;
    }
    setZoom(next);
  };

  const revealMinimap = () => {
    window.clearTimeout(hideMinimapTimer.current);
    setMinimapOn(true);
  };

  const scheduleHideMinimap = () => {
    window.clearTimeout(hideMinimapTimer.current);
    hideMinimapTimer.current = window.setTimeout(() => {
      if (!minimapHeld.current && !dragRef.current) setMinimapOn(false);
    }, 700);
  };

  const commitDraft = useCallback(() => {
    if (!draft) return;
    const next = assignGlobalViewCode(assignments, draft.key, draft.value, layout.pinIdByCode);
    setDraft(null);
    if (next !== assignments) setOverrides(next);
  }, [draft, assignments, layout]);

  const jumpTo = (left, top) => {
    setPan(clampPan(
      { x: -left, y: -top },
      viewportSize.width,
      viewportSize.height,
      sheetW,
      sheetH,
      sidePad,
    ));
  };

  const resolveSearchCell = (cell) => {
    const pinId = assignments[cell.key] || cell.pinId;
    return {
      code: editedLayout.codeByPinId?.[pinId] || cell.code,
      displayName: pinDisplayNames?.[pinId],
    };
  };

  // Enter confirms the match: drop the ring and the dimmed blocks, leave the
  // camera where the search already placed it.
  const confirmLocationSearch = () => {
    const query = locQuery.trim().toLowerCase();
    if (!query) return;
    const match = schematicSearchTarget(editedLayout.cells, query, resolveSearchCell);
    if (!match) return;
    const focusKey = `${query}@${match.col},${match.row}`;
    if (searchFocusedKeyRef.current !== focusKey) {
      if (!viewportSize.width || !viewportSize.height) return;
      const nextZoom = schematicFocusZoom(
        viewportSize.width,
        viewportSize.height,
        tile.width,
        tile.height,
        fitZoom,
      );
      const alreadyThere = zoom != null && Math.abs(nextZoom - viewZoom) < 0.01;
      if (alreadyThere) {
        const { left, top } = schematicCellCenterOffset(match, {
          viewZoom,
          pitchX,
          pitchY,
          tileWidth: tile.width,
          tileHeight: tile.height,
          viewW: viewportSize.width,
          viewH: viewportSize.height,
          originRow,
          originCol,
        });
        jumpTo(left, top);
      } else {
        searchFocusRef.current = { col: match.col, row: match.row };
        zoomAnchor.current = null;
        setZoom(nextZoom);
      }
      searchFocusedKeyRef.current = focusKey;
    }
    setLocQuery("");
  };

  useEffect(() => {
    if (!open || tab !== "schematic") return;
    const query = locQuery.trim().toLowerCase();
    if (!query) {
      searchFocusedKeyRef.current = "";
      searchFocusRef.current = null;
      return;
    }
    if (!viewportSize.width || !viewportSize.height) return;
    const match = schematicSearchTarget(editedLayout.cells, query, resolveSearchCell);
    if (!match) return;
    const focusKey = `${query}@${match.col},${match.row}`;
    if (searchFocusedKeyRef.current === focusKey) return;
    searchFocusedKeyRef.current = focusKey;
    const nextZoom = schematicFocusZoom(
      viewportSize.width,
      viewportSize.height,
      tile.width,
      tile.height,
      fitZoom,
    );
    const alreadyThere = zoom != null && Math.abs(nextZoom - viewZoom) < 0.01;
    if (alreadyThere) {
      const { left, top } = schematicCellCenterOffset(match, {
        viewZoom,
        pitchX,
        pitchY,
        tileWidth: tile.width,
        tileHeight: tile.height,
        viewW: viewportSize.width,
        viewH: viewportSize.height,
        originRow,
        originCol,
      });
      jumpTo(left, top);
      return;
    }
    searchFocusRef.current = { col: match.col, row: match.row };
    zoomAnchor.current = null;
    setZoom(nextZoom);
  }, [open, tab, locQuery, editedLayout, assignments, pinDisplayNames, pitchX, pitchY, viewZoom, zoom, fitZoom, tile.width, tile.height, viewportSize.width, viewportSize.height]);

  const clientToSlot = (clientX, clientY) => {
    const el = viewportRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const zoom = zoomRef.current || 1;
    const x = (clientX - rect.left - panRef.current.x) / zoom - SHEET_PAD_X;
    const y = (clientY - rect.top - panRef.current.y) / zoom - SHEET_PAD_Y;
    const col = Math.round(x / pitchX) + originCol;
    const row = Math.round(y / pitchY) + originRow;
    return { row, col };
  };

  const beginBlockDrag = (event, cell) => {
    if (!editing) return;
    if (legDragRef.current) return;
    if (typeof event.button === "number" && event.button > 0) return;
    if (event.target?.closest?.("input, textarea, select, button, a, [data-vacant-leg]")) return;
    event.stopPropagation();
    const next = {
      key: cell.key,
      row: cell.row,
      col: cell.col,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      live: false,
    };
    blockDragRef.current = next;
    setBlockDrag(next);
    setDragZoom((prev) => (prev == null ? zoomRef.current : prev));
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveBlockDrag = (event) => {
    const drag = blockDragRef.current;
    if (!drag) return;
    if (drag.pointerId != null && event.pointerId != null && drag.pointerId !== event.pointerId) return;
    const view = viewportRef.current;
    if (view) {
      const box = view.getBoundingClientRect();
      let dx = 0;
      let dy = 0;
      if (event.clientX > box.right - EDGE_PAN_MARGIN) dx = -EDGE_PAN_STEP;
      else if (event.clientX < box.left + EDGE_PAN_MARGIN) dx = EDGE_PAN_STEP;
      if (event.clientY > box.bottom - EDGE_PAN_MARGIN) dy = -EDGE_PAN_STEP;
      else if (event.clientY < box.top + EDGE_PAN_MARGIN) dy = EDGE_PAN_STEP;
      if (dx || dy) {
        const nextPan = clampPan(
          { x: panRef.current.x + dx, y: panRef.current.y + dy },
          viewportSize.width,
          viewportSize.height,
          sheetW,
          sheetH,
          sidePad,
        );
        panRef.current = nextPan;
        setPan(nextPan);
      }
    }
    const slot = clientToSlot(event.clientX, event.clientY);
    if (!slot) return;
    const live = drag.live || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4;
    const next = { ...drag, row: slot.row, col: slot.col, live };
    blockDragRef.current = next;
    setBlockDrag(next);
  };

  const persistSchematicGraph = (cells, added, removed) => {
    // Write the graph into refs before the parent snapshot. A second
    // connect, unconnect, or undo in the same turn must not persist the
    // render that started the turn.
    if (cells) schematicCellsRef.current = cells;
    if (added) addedPairsRef.current = added;
    if (removed) removedLinkKeysRef.current = removed;
    const next = applyGlobalViewEdits(layoutRef.current, {
      cells: schematicCellsRef.current || editedLayoutRef.current?.cells,
      removedKeys: removedLinkKeysRef.current || [],
      added: addedPairsRef.current || [],
    });
    editedLayoutRef.current = next;
    onSchematicLayoutChangeRef.current?.(snapshotGlobalViewLayout(next));
  };

  const persistCorridorChange = (next) => {
    corridorOverridesRef.current = next;
    onCorridorOverridesChange?.(next);
  };

  const cloneHistoryState = () => ({
    cells: (schematicCellsRef.current || editedLayoutRef.current.cells || []).map((cell) => ({ ...cell })),
    addedPairs: (addedPairsRef.current || []).map((pair) => ({ ...pair })),
    removedLinkKeys: [...(removedLinkKeysRef.current || [])],
    corridorOverrides: cloneCorridorOverrides(corridorOverridesRef.current || EMPTY_CORRIDOR_OVERRIDES),
  });

  const applyHistoryState = (snap) => {
    if (!snap) return;
    const cells = (snap.cells || []).map((cell) => ({ ...cell }));
    setSchematicCells(cells);
    setAddedPairs((snap.addedPairs || []).map((pair) => ({ ...pair })));
    setRemovedLinkKeys([...(snap.removedLinkKeys || [])]);
    persistCorridorChange(cloneCorridorOverrides(snap.corridorOverrides || EMPTY_CORRIDOR_OVERRIDES));
    persistSchematicGraph(cells, snap.addedPairs, snap.removedLinkKeys);
  };

  const pushUndo = () => {
    undoStackRef.current = [...undoStackRef.current.slice(-(HISTORY_LIMIT - 1)), cloneHistoryState()];
    redoStackRef.current = [];
    setHistoryTick((n) => n + 1);
  };

  const undoSchematic = () => {
    if (!editingRef.current) return;
    const prev = undoStackRef.current[undoStackRef.current.length - 1];
    if (!prev) return;
    const current = cloneHistoryState();
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current, current];
    applyHistoryState(prev);
    setHistoryTick((n) => n + 1);
  };

  const redoSchematic = () => {
    if (!editingRef.current) return;
    const next = redoStackRef.current[redoStackRef.current.length - 1];
    if (!next) return;
    const current = cloneHistoryState();
    redoStackRef.current = redoStackRef.current.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current, current];
    applyHistoryState(next);
    setHistoryTick((n) => n + 1);
  };
  undoRef.current = undoSchematic;
  redoRef.current = redoSchematic;

  const endBlockDrag = (event) => {
    const drag = blockDragRef.current;
    if (!drag) return;
    if (drag.pointerId != null && event.pointerId != null && drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    blockDragRef.current = null;
    setBlockDrag(null);
    setDragZoom(null);
    if (!drag.live) return;
    const baseCells = schematicCellsRef.current || editedLayoutRef.current?.cells || [];
    const next = dropGlobalViewCell(
      baseCells,
      drag.key,
      drag.row,
      drag.col,
    );
    const same = next.length === baseCells.length
      && next.every((cell) => {
        const from = baseCells.find((item) => item.key === cell.key);
        return from && from.row === cell.row && from.col === cell.col;
      });
    if (same) return;
    pushUndo();
    setSchematicCells(next);
    persistSchematicGraph(next, addedPairsRef.current, removedLinkKeysRef.current);
  };

  const freezeSchematicCells = () => {
    const cells = schematicCellsRef.current || editedLayoutRef.current?.cells;
    if (!schematicCellsRef.current && cells) schematicCellsRef.current = cells;
    setSchematicCells((prev) => prev || cells);
  };

  const unconnectLink = (link) => {
    pushUndo();
    freezeSchematicCells();
    setIterateLinkKeys((keys) => keys.filter((key) => key !== link.key));
    setLinkMenu(null);
    const layoutNow = editedLayoutRef.current;
    const removedNow = removedLinkKeysRef.current || [];
    const addedNow = addedPairsRef.current || [];
    const cellsNow = schematicCellsRef.current || layoutNow?.cells;
    const nextRemoved = removedNow.includes(link.key)
      ? removedNow
      : [...removedNow, link.key];
    const nextAdded = addedNow.filter((pair) => !globalViewLinksShareLegs(
      [link],
      pair.aCellKey,
      pair.sideA,
      pair.bCellKey,
      pair.sideB,
    ));
    setRemovedLinkKeys(nextRemoved);
    setAddedPairs(nextAdded);
    persistSchematicGraph(cellsNow, nextAdded, nextRemoved);
    const spec = corridorOverrideSpecFromGlobalViewLink(layoutNow, link);
    if (spec) {
      persistCorridorChange(withRemovedPair(
        corridorOverridesRef.current,
        spec.a,
        spec.b,
        link.street,
        { fromSide: spec.fromSide, toSide: spec.toSide },
      ));
    }
  };

  const connectPair = (link) => {
    pushUndo();
    freezeSchematicCells();
    const layoutNow = editedLayoutRef.current;
    const addedNow = addedPairsRef.current || [];
    const removedNow = removedLinkKeysRef.current || [];
    const cellsNow = schematicCellsRef.current || layoutNow?.cells;
    const occupying = (layoutNow?.links || []).filter((row) => {
      if (!row?.aCellKey || !row?.bCellKey) return false;
      if (row.key && link.key && row.key === link.key) return false;
      const legs = [
        [row.aCellKey, row.sideA],
        [row.bCellKey, row.sideB],
      ];
      if (globalViewLinksAreDualCorridorMates(link, row, layoutNow?.cells, layoutNow?.links)) {
        return false;
      }
      return legs.some(([key, side]) => (
        (key === link.aCellKey && side === link.sideA)
        || (key === link.bCellKey && side === link.sideB)
      ));
    });
    const nextAdded = [...addedNow, {
      aCellKey: link.aCellKey,
      bCellKey: link.bCellKey,
      sideA: link.sideA,
      sideB: link.sideB,
    }];
    const nextRemoved = [...new Set([
      ...removedNow.filter((key) => key !== link.key),
      ...occupying.map((row) => row.key).filter(Boolean),
    ])];
    setAddedPairs(nextAdded);
    setRemovedLinkKeys(nextRemoved);
    persistSchematicGraph(cellsNow, nextAdded, nextRemoved);
    let next = corridorOverridesRef.current;
    for (const row of occupying) {
      const occ = corridorOverrideSpecFromGlobalViewLink(layoutNow, row);
      if (occ) {
        next = withRemovedPair(next, occ.a, occ.b, row.street, {
          fromSide: occ.fromSide,
          toSide: occ.toSide,
        });
      }
    }
    const spec = corridorOverrideSpecFromGlobalViewLink(layoutNow, link);
    if (spec) next = withAddedPair(next, spec);
    persistCorridorChange(next);
  };
  connectPairRef.current = connectPair;

  const clientToSheet = (clientX, clientY) => {
    const el = viewportRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const zoom = zoomRef.current || 1;
    return {
      x: (clientX - rect.left - panRef.current.x) / zoom - SHEET_PAD_X,
      y: (clientY - rect.top - panRef.current.y) / zoom - SHEET_PAD_Y,
    };
  };

  const beginLegDrag = (event, dot) => {
    if (!editing) return;
    if (blockDragRef.current) return;
    if (typeof event.button === "number" && event.button > 0) return;
    event.stopPropagation();
    event.preventDefault();
    const next = {
      pointerId: event.pointerId,
      fromCellKey: dot.cellKey,
      fromSide: dot.side,
      fromLeft: dot.left,
      fromTop: dot.top,
      x: dot.left,
      y: dot.top,
      clientX: event.clientX,
      clientY: event.clientY,
      live: false,
      hoverCellKey: "",
      hoverSide: "",
    };
    legDragRef.current = next;
    setLegDrag(next);
    setConnectHoverKeys([dot.cellKey]);
  };

  const moveLegDrag = (event) => {
    const drag = legDragRef.current;
    if (!drag) return;
    if (drag.pointerId != null && event.pointerId != null && drag.pointerId !== event.pointerId) return;
    const sheet = clientToSheet(event.clientX, event.clientY);
    if (!sheet) return;
    const live = drag.live || Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) > 4;
    let hover = hitGlobalViewVacantLeg(vacantDotsRef.current, sheet.x, sheet.y);
    if (
      hover
      && (
        hover.cellKey === drag.fromCellKey
        || globalViewLinksShareLegs(
          editedLinksRef.current,
          drag.fromCellKey,
          drag.fromSide,
          hover.cellKey,
          hover.side,
        )
      )
    ) {
      hover = null;
    }
    const snapX = hover ? hover.left : sheet.x;
    const snapY = hover ? hover.top : sheet.y;
    if (previewLineRef.current) {
      previewLineRef.current.setAttribute("x2", String(snapX));
      previewLineRef.current.setAttribute("y2", String(snapY));
      previewLineRef.current.setAttribute("opacity", live ? "1" : "0");
    }
    const hoverCellKey = hover?.cellKey || "";
    const hoverSide = hover?.side || "";
    const changed = live !== drag.live || hoverCellKey !== drag.hoverCellKey || hoverSide !== drag.hoverSide;
    const next = { ...drag, x: snapX, y: snapY, live, hoverCellKey, hoverSide };
    legDragRef.current = next;
    if (changed) {
      setLegDrag(next);
      setConnectHoverKeys(hoverCellKey ? [drag.fromCellKey, hoverCellKey] : [drag.fromCellKey]);
    }
  };
  moveLegDragRef.current = moveLegDrag;

  const endLegDrag = (event) => {
    const drag = legDragRef.current;
    if (!drag) return;
    if (drag.pointerId != null && event.pointerId != null && drag.pointerId !== event.pointerId) return;
    const attr = event.target?.closest?.("[data-vacant-leg]")?.getAttribute("data-vacant-leg") || "";
    let to = null;
    if (attr) {
      const [cellKey, side] = attr.split(":");
      to = vacantDotsRef.current.find((dot) => dot.cellKey === cellKey && dot.side === side) || null;
    }
    if (!to) {
      const sheet = clientToSheet(event.clientX, event.clientY);
      if (sheet) to = hitGlobalViewVacantLeg(vacantDotsRef.current, sheet.x, sheet.y);
    }
    const droppedOnOther = Boolean(to && to.cellKey !== drag.fromCellKey);
    legDragRef.current = null;
    setLegDrag(null);
    setConnectHoverKeys(null);
    if (!drag.live && !droppedOnOther) return;
    if (!to || to.cellKey === drag.fromCellKey) return;
    if (globalViewLinksShareLegs(
      editedLinksRef.current,
      drag.fromCellKey,
      drag.fromSide,
      to.cellKey,
      to.side,
    )) return;
    const link = makeGlobalViewLinkFromLegs(
      displayCellsRef.current,
      drag.fromCellKey,
      drag.fromSide,
      to.cellKey,
      to.side,
    );
    if (link) connectPairRef.current(link);
  };
  endLegDragRef.current = endLegDrag;

  const beginPan = (event) => {
    if (typeof event.button === "number" && event.button > 0) return;
    if (event.target?.closest?.("input, textarea, select, button, a, [data-link-chips], [data-vacant-leg]")) return;
    if (legDragRef.current) return;
    if (editing && event.target?.closest?.("[data-schematic-block]")) return;
    if (zoom == null) setZoom(viewZoom);
    dragRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const movePan = (event) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.id != null && event.pointerId != null && drag.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 2) revealMinimap();
    setPan(clampPan(
      {
        x: drag.panX + (event.clientX - drag.x),
        y: drag.panY + (event.clientY - drag.y),
      },
      viewportSize.width,
      viewportSize.height,
      sheetW,
      sheetH,
      sidePad,
    ));
  };

  const endPan = (event) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.id != null && event.pointerId != null && drag.id !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    scheduleHideMinimap();
  };

  useEffect(() => {
    if (!legDrag) return undefined;
    const move = (event) => moveLegDragRef.current(event);
    const up = (event) => endLegDragRef.current(event);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [legDrag ? legDrag.pointerId : null]);

  if (!open) return null;

  const canUndo = editing && historyTick >= 0 && undoStackRef.current.length > 0;
  const canRedo = editing && historyTick >= 0 && redoStackRef.current.length > 0;
  const query = locQuery.trim().toLowerCase();
  const shownLinks = links.filter((link) => {
    if (BT_FLOW_STATUS_COLUMN_ENABLED && statusFilter === "good" && link.status !== GLOBAL_VIEW_GOOD) return false;
    if (BT_FLOW_STATUS_COLUMN_ENABLED && statusFilter === "review" && link.status === GLOBAL_VIEW_GOOD) return false;
    if (!query) return true;
    return locMatchesQuery(link.aCode, "", query) || locMatchesQuery(link.bCode, "", query);
  });
  const iterateLinks = iterateLinkKeys
    .map((key) => shownLinks.find((link) => link.key === key))
    .filter(Boolean);
  const iterateCellKeys = new Set();
  const iteratePinIds = new Set();
  for (const link of iterateLinks) {
    if (link.aCellKey) iterateCellKeys.add(link.aCellKey);
    if (link.bCellKey) iterateCellKeys.add(link.bCellKey);
    if (link.aPinId) iteratePinIds.add(link.aPinId);
    if (link.bPinId) iteratePinIds.add(link.bPinId);
  }
  const scrollBox = viewportSize.width > 0 ? {
    left: -pan.x,
    top: -pan.y,
    width: viewportSize.width,
    height: viewportSize.height,
    scrollWidth: sheetW,
    scrollHeight: sheetH,
    originX: SHEET_PAD_X * viewZoom,
    originY: SHEET_PAD_Y * viewZoom,
  } : null;
  const showMinimap = tab === "schematic" && minimapOn && scrollBox
    && (scrollBox.scrollWidth > scrollBox.width + 8 || scrollBox.scrollHeight > scrollBox.height + 8);
  const intervalsBtnCls = (on) => `rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
    d
      ? `border-sky-400/60 text-sky-100 hover:bg-sky-500/35 ${on ? "bg-sky-500/35" : "bg-sky-500/20"}`
      : `border-sky-300 text-sky-800 hover:bg-sky-200 ${on ? "bg-sky-200" : "bg-sky-100"}`
  }`;
  const tabCls = (on) => `rounded-lg border px-3 py-1 text-[11px] font-bold transition-colors ${
    on
      ? (d ? "border-blue-400/60 bg-blue-500/25 text-blue-100" : "border-blue-300 bg-blue-50 text-blue-700")
      : (d ? "border-[#1e3052] bg-[#0b1730] text-slate-300 hover:border-blue-400/50" : "border-slate-300 bg-white text-slate-700 hover:border-blue-400")
  }`;

  return (
    <div
      className={`flex h-full min-h-0 w-full flex-col overflow-hidden ${theme.card}`}
      role="region"
      aria-label="Global View"
    >
        {summary.locations === 0 ? (
          <div className={`flex min-h-0 flex-1 items-center justify-center px-6 text-center text-xs ${theme.textSub}`}>
            No locations yet. Load All Flow locations first.
          </div>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <div
              data-testid="global-view-toolbar"
              className={`relative z-20 shrink-0 border-b ${theme.divider} ${d ? "bg-[#0e1829]" : "bg-[#eef2f8]"}`}
            >
            <div className="flex w-full items-center justify-between gap-3 px-3 py-2 pr-8">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <LocationSearchField value={locQuery} onChange={setLocQuery} onConfirm={confirmLocationSearch} d={d} />
                {atrClassHint ? (
                  <p
                    data-testid="global-view-atr-class-hint"
                    className={`max-w-xl text-[10px] leading-snug ${theme.textSub}`}
                  >
                    {atrClassHint}
                  </p>
                ) : null}
              </div>
              {tab === "schematic" || onOpenInNewTab ? (
              <div className="flex w-fit shrink-0 items-center gap-2">
              {tab === "schematic" ? (
              <>
              <div
                data-testid="global-view-zoom"
                className={`flex w-fit items-center overflow-hidden rounded-lg border text-[11px] font-semibold shadow-sm ${
                  d ? "border-[#1e3052] bg-[#0b1730] text-slate-200" : "border-slate-300 bg-white text-slate-700"
                }`}
              >
                <button
                  type="button"
                  aria-label="Zoom out"
                  title="Zoom out (scroll)"
                  disabled={viewZoom <= schematicZoomFloor(fitZoom) + 0.001}
                  onClick={() => stepZoom(1 / ZOOM_STEP)}
                  className={`px-2.5 py-1 text-sm leading-none disabled:opacity-40 ${d ? "hover:bg-white/10" : "hover:bg-slate-100"}`}
                >
                  −
                </button>
                <span aria-label="Zoom level" className="min-w-[3.25rem] px-1 text-center tabular-nums">
                  {Math.round(viewZoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="Zoom in"
                  title="Zoom in (scroll)"
                  disabled={viewZoom >= ZOOM_MAX - 0.001}
                  onClick={() => stepZoom(ZOOM_STEP)}
                  className={`px-2.5 py-1 text-sm leading-none disabled:opacity-40 ${d ? "hover:bg-white/10" : "hover:bg-slate-100"}`}
                >
                  +
                </button>
                <button
                  type="button"
                  title="Fit the whole view on screen"
                  disabled={zoom == null}
                  onClick={() => setZoom(null)}
                  className={`border-l px-2.5 py-1 disabled:opacity-40 ${
                    d ? "border-[#1e3052] hover:bg-white/10" : "border-slate-300 hover:bg-slate-100"
                  }`}
                >
                  Fit
                </button>
              </div>
              <button
                type="button"
                aria-label="Undo"
                title="Undo (Ctrl+Z)"
                disabled={!canUndo}
                onClick={() => undoRef.current()}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold shadow-sm disabled:opacity-40 ${
                  d ? "border-[#1e3052] bg-[#0b1730] text-slate-200 hover:bg-white/10 disabled:hover:bg-[#0b1730]" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:hover:bg-white"
                }`}
              >
                Undo
              </button>
              <button
                type="button"
                aria-label="Redo"
                title="Redo (Ctrl+Y)"
                disabled={!canRedo}
                onClick={() => redoRef.current()}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold shadow-sm disabled:opacity-40 ${
                  d ? "border-[#1e3052] bg-[#0b1730] text-slate-200 hover:bg-white/10 disabled:hover:bg-[#0b1730]" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:hover:bg-white"
                }`}
              >
                Redo
              </button>
              </>
              ) : null}
              {onOpenInNewTab ? (
                <OpenInNewTabButton
                  onClick={onOpenInNewTab}
                  iconSize={14}
                  className={`rounded-lg border px-2.5 py-1 shadow-sm ${
                    d
                      ? "border-[#1e3052] bg-[#0b1730] text-slate-200 hover:bg-white/10"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                />
              ) : null}
              </div>
              ) : null}
            </div>
              {tab === "schematic" ? (
                <p className={`px-3 pb-1.5 text-[10px] leading-snug ${theme.textSub}`}>
                  Drag one location or a vacant-side dot to connect. Left-click a percentage to iterate that pair. Right-click a percentage or line to remove it.
                </p>
              ) : null}
            </div>
            <div className={`relative flex min-h-0 min-w-0 flex-1 overflow-hidden ${tab === "schematic" ? "" : "hidden"}`}>
              <div
                ref={setViewportNode}
                data-testid="global-view-viewport"
                className="relative min-h-0 min-w-0 flex-1 cursor-grab touch-none select-none overflow-hidden [clip-path:inset(0)] active:cursor-grabbing"
                title="Drag to move. Scroll to zoom."
                onPointerDown={beginPan}
                onPointerMove={movePan}
                onPointerUp={endPan}
                onPointerCancel={endPan}
              >
                <div
                  data-testid="global-view-sheet"
                  className="absolute left-0 top-0 select-none"
                  style={{
                    width: sheetW,
                    height: sheetH,
                    transform: `translate(${pan.x}px, ${pan.y}px)`,
                  }}
                >
                <div
                  style={{
                    width: contentWidth,
                    height: contentHeight,
                    paddingLeft: SHEET_PAD_X,
                    paddingRight: SHEET_PAD_X,
                    paddingTop: SHEET_PAD_Y,
                    paddingBottom: SHEET_PAD_Y,
                    boxSizing: "border-box",
                    transform: `scale(${viewZoom})`,
                    transformOrigin: "0 0",
                  }}
                >
                <div
                  className="relative grid"
                  style={{
                    width: colCount * pitchX,
                    height: gridHeight,
                    gridTemplateColumns: `repeat(${colCount}, ${tile.width + gutterX}px)`,
                    gridAutoRows: `${tile.height + gutterY}px`,
                  }}
                >
                  <svg
                    className="pointer-events-none absolute inset-0 z-0 overflow-visible"
                    width={colCount * pitchX}
                    height={gridHeight}
                    overflow="visible"
                    aria-hidden="true"
                  >
                    {linkLines.map((line) => {
                      const paint = globalViewConnectionPaint(line.status, { dark: d, zoom: viewZoom });
                      const pts = line.points?.length > 1
                        ? line.points.map((point) => `${point.x},${point.y}`).join(" ")
                        : "";
                      const stroke = {
                        fill: "none",
                        strokeLinecap: "round",
                        strokeLinejoin: "round",
                      };
                      const hoverTitle = globalViewLinkHoverTitle(
                        drawnLinks.find((link) => link.key === line.key),
                        displayCells,
                        drawnLinks,
                      );
                      const hit = { pointerEvents: "stroke" };
                      const lineLink = drawnLinks.find((link) => link.key === line.key);
                      return (
                        <g
                          key={line.key}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            if (lineLink) setLinkMenu({ x: event.clientX, y: event.clientY, link: lineLink });
                          }}
                        >
                          {hoverTitle ? <title>{hoverTitle}</title> : null}
                          {pts ? (
                            <polyline
                              points={pts}
                              stroke={paint.casing}
                              strokeWidth={paint.casingWidth}
                              {...stroke}
                              {...hit}
                            />
                          ) : (
                            <line
                              x1={line.x1}
                              y1={line.y1}
                              x2={line.x2}
                              y2={line.y2}
                              stroke={paint.casing}
                              strokeWidth={paint.casingWidth}
                              strokeLinecap="round"
                              {...hit}
                            />
                          )}
                          {pts ? (
                            <polyline
                              points={pts}
                              stroke={paint.core}
                              strokeWidth={paint.coreWidth}
                              {...stroke}
                              {...hit}
                            />
                          ) : (
                            <line
                              x1={line.x1}
                              y1={line.y1}
                              x2={line.x2}
                              y2={line.y2}
                              stroke={paint.core}
                              strokeWidth={paint.coreWidth}
                              strokeLinecap="round"
                              {...hit}
                            />
                          )}
                        </g>
                      );
                    })}
                  </svg>
                  {blockDrag?.live
                    ? Array.from({ length: (dropRect.maxRow - dropRect.minRow + 1) * (dropRect.maxCol - dropRect.minCol + 1) }, (_, i) => {
                      const width = dropRect.maxCol - dropRect.minCol + 1;
                      const row = dropRect.minRow + Math.floor(i / width);
                      const col = dropRect.minCol + (i % width);
                      if (displayCells.some((cell) => cell.row === row && cell.col === col)) return null;
                      return (
                        <div
                          key={`slot-${row}-${col}`}
                          className={`pointer-events-none rounded-xl border border-dashed ${
                            d ? "border-slate-600/70 bg-slate-800/20" : "border-slate-300 bg-slate-100/40"
                          }`}
                          style={{
                            gridRow: row - originRow + 1,
                            gridColumn: col - originCol + 1,
                            width: tile.width,
                            height: tile.height,
                          }}
                        />
                      );
                    })
                    : null}
                  {displayCells.map((cell) => {
                    const pinId = assignments[cell.key] || cell.pinId;
                    const code = editedLayout.codeByPinId?.[pinId] || "";
                    const matched = locMatchesQuery(code, pinDisplayNames?.[pinId], query);
                    const dragging = Boolean(blockDrag?.live && blockDrag.key === cell.key);
                    const connectHover = (legDrag
                      ? [legDrag.fromCellKey, legDrag.hoverCellKey]
                      : (connectHoverKeys || [])
                    ).includes(cell.key);
                    const iterating = iterateCellKeys.has(cell.key) || iteratePinIds.has(pinId);
                    return (
                      <div
                        key={cell.key}
                        data-schematic-block="true"
                        data-loc-code={code}
                        data-row={cell.row}
                        data-col={cell.col}
                        data-loc-match={matched ? "true" : "false"}
                        data-connect-hover={connectHover ? "true" : "false"}
                        data-iterate={iterating ? "true" : "false"}
                        className={`relative flex items-center justify-center ${editing ? "cursor-grab active:cursor-grabbing" : ""} ${query && !matched ? "opacity-25" : ""} ${query && matched ? "z-10 ring-2 ring-amber-400 ring-offset-1" : ""} ${iterating ? "z-10 ring-2 ring-sky-400 ring-offset-1" : ""} ${dragging ? "z-20 opacity-80" : ""} ${connectHover ? "z-10 ring-2 ring-emerald-400" : ""}`}
                        style={{
                          gridRow: cell.row - originRow + 1,
                          gridColumn: cell.col - originCol + 1,
                          width: tile.width,
                          height: tile.height,
                          justifySelf: "start",
                          alignSelf: "start",
                        }}
                        onPointerDown={(event) => beginBlockDrag(event, cell)}
                        onPointerMove={moveBlockDrag}
                        onPointerUp={endBlockDrag}
                        onPointerCancel={endBlockDrag}
                      >
                        <LocationBlock
                          code={code}
                          displayName={pinDisplayNames?.[pinId] || ""}
                          values={viewCells?.[pinId]}
                          visibleSlots={nodeSlots?.[pinId] || []}
                          throughAxis={isAtrLocIndex(code)
                            ? atrThroughAxisForSchematicCell(cell, editedLayout.links, displayCells)
                            : null}
                          laneNudge={isAtrLocIndex(code) ? atrLaneNudge(cell, displayCells) : { x: 0, y: 0 }}
                          tile={tile}
                          draftValue={draft?.key === cell.key ? draft.value : null}
                          onDraftChange={(value) => setDraft({ key: cell.key, value })}
                          onCommit={commitDraft}
                          onCancel={() => setDraft(null)}
                          pinId={pinId}
                          editFile={viewPinFileMap?.[pinId]}
                          periodWindow={periodWindow}
                          onSlotEdit={onSlotEdit}
                          theme={theme}
                          d={d}
                        />
                      </div>
                    );
                  })}
                  <div className="pointer-events-none absolute inset-0 z-30">
                    {linkPlacements.filter((placed) => shownLinks.some((link) => link.key === placed.key)).map((placed) => (
                      <div
                        key={placed.key}
                        className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2"
                        style={{ left: placed.left, top: placed.top }}
                      >
                        <LinkChips
                          links={[placed.link]}
                          d={d}
                          hoverTitle={globalViewLinkHoverTitle(placed.link, displayCells, drawnLinks)}
                          onIterate={(link) => {
                            setIterateLinkKeys((prev) => (
                              prev.includes(link.key)
                                ? prev.filter((key) => key !== link.key)
                                : [...prev, link.key]
                            ));
                            setIteratePanelMin(false);
                          }}
                          onRemove={(event, link) => setLinkMenu({ x: event.clientX, y: event.clientY, link })}
                        />
                      </div>
                    ))}
                    {legDrag ? (
                      <svg className="pointer-events-none absolute inset-0 z-30 overflow-visible" aria-hidden="true">
                        <line
                          ref={previewLineRef}
                          x1={legDrag.fromLeft}
                          y1={legDrag.fromTop}
                          x2={legDrag.x}
                          y2={legDrag.y}
                          stroke={d ? "#6ee7b7" : "#059669"}
                          strokeWidth="2"
                          strokeDasharray="6 4"
                          strokeLinecap="round"
                          opacity={legDrag.live ? 1 : 0}
                        />
                      </svg>
                    ) : null}
                    {vacantDots.map((dot) => {
                      const pinId = assignments[dot.cellKey] || dot.cellKey;
                      const code = editedLayout.codeByPinId?.[pinId] || dot.code;
                      const active = legDrag?.fromCellKey === dot.cellKey && legDrag?.fromSide === dot.side;
                      const hover = legDrag
                        ? (legDrag.hoverCellKey === dot.cellKey && legDrag.hoverSide === dot.side)
                        : Boolean(connectHoverKeys?.includes(dot.cellKey) && !legDrag);
                      return (
                        <VacantLegDot
                          key={dot.key}
                          dot={dot}
                          code={code}
                          d={d}
                          active={active}
                          hover={hover && !active}
                          dragging={Boolean(legDrag)}
                          onPointerDown={(event) => beginLegDrag(event, dot)}
                          onPointerMove={(event) => moveLegDragRef.current(event)}
                          onPointerUp={(event) => endLegDragRef.current(event)}
                          onHover={() => {
                            if (legDragRef.current) return;
                            setConnectHoverKeys([dot.cellKey]);
                          }}
                          onLeave={() => {
                            if (legDragRef.current) return;
                            setConnectHoverKeys(null);
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
                </div>
                </div>
              {showMinimap ? (
                <SchematicMinimap
                  scrollBox={scrollBox}
                  layout={{ ...editedLayout, cells: renderCells }}
                  tile={tile}
                  zoom={viewZoom}
                  gutterX={gutterX}
                  gutterY={gutterY}
                  d={d}
                  onJump={jumpTo}
                  onHold={() => {
                    minimapHeld.current = true;
                    revealMinimap();
                  }}
                  onRelease={() => {
                    minimapHeld.current = false;
                    scheduleHideMinimap();
                  }}
                />
              ) : null}
              </div>
              <GlobalViewIterateDrawer
                links={iterateLinks}
                collapsed={iteratePanelMin}
                onToggle={() => setIteratePanelMin((on) => !on)}
                d={d}
                theme={theme}
                cardProps={{
                  pinFileMap: viewPinFileMap,
                  pinGeometryFileMap: pinGeometryFileMap,
                  pinById,
                  cells: viewCells,
                  boundByCard: dataTabBoundByCard,
                  boundByPin: boundByPinId || {},
                  onBoundChange: handleDataTabBoundChange,
                  periodWindow,
                  periodLabel:
                    Number.isFinite(periodWindow.from) && Number.isFinite(periodWindow.to)
                      ? `${minutesToHHMM(periodWindow.from)} – ${minutesToHHMM(periodWindow.to)}`
                      : FLOW_COMPARE_PERIOD_OPTIONS.find((option) => option.id === periodId)?.label || "Whole day",
                  dataTabAdjByKey,
                  onDataTabCellChange: handleDataTabCellChange,
                  onSlotEdit,
                  corridorPairs,
                  labels,
                  theme,
                  d,
                }}
              />
            </div>
            {dataReady ? (
              <div className={`min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4 ${tab === "data" ? "" : "hidden"}`}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {BT_FLOW_STATUS_COLUMN_ENABLED ? (
                    <select
                      aria-label="Status"
                      value={statusFilter}
                      onChange={(event) => setStatusFilter(event.target.value)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold outline-none ${
                        d ? "border-[#1e3052] bg-[#0b1730] text-slate-100" : "border-slate-300 bg-white text-slate-800"
                      }`}
                    >
                      <option value="all">All statuses</option>
                      <option value="good">Good</option>
                      <option value="review">Needs review</option>
                    </select>
                  ) : null}
                  {hasFiles ? (
                    <button
                      type="button"
                      onClick={() => setShowIntervals((prev) => !prev)}
                      className={intervalsBtnCls(showIntervals)}
                      aria-pressed={showIntervals}
                    >
                      {showIntervals ? "Hide intervals" : "Show intervals"}
                    </button>
                  ) : null}
                </div>
                {shownLinks.length === 0 ? (
                  <div className={`py-6 text-center text-xs ${theme.textSub}`}>
                    {links.length === 0
                      ? "No connected locations yet — connect locations to compare their counts."
                      : "No connections match that search."}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {shownLinks.map((link) => (
                      <ConnectionCard
                        key={link.key}
                        connection={link}
                        pinFileMap={viewPinFileMap}
                        pinGeometryFileMap={pinGeometryFileMap}
                        pinById={pinById}
                        cells={viewCells}
                        boundByCard={dataTabBoundByCard}
                        boundByPin={boundByPinId || {}}
                        onBoundChange={handleDataTabBoundChange}
                        periodWindow={periodWindow}
                        periodLabel={
                          Number.isFinite(periodWindow.from) && Number.isFinite(periodWindow.to)
                            ? `${minutesToHHMM(periodWindow.from)} – ${minutesToHHMM(periodWindow.to)}`
                            : FLOW_COMPARE_PERIOD_OPTIONS.find((option) => option.id === periodId)?.label || "Whole day"
                        }
                        showIntervals={showIntervals}
                        dataTabAdjByKey={dataTabAdjByKey}
                        onDataTabCellChange={handleDataTabCellChange}
                        onSlotEdit={onSlotEdit}
                        corridorPairs={corridorPairs}
                        labels={labels}
                        theme={theme}
                        d={d}
                      />
                    ))}
                  </div>
                )}
              </div>
            ) : null}
            <div className={`flex shrink-0 items-center justify-center border-t px-4 py-2 ${theme.divider}`}>
              <div role="tablist" aria-label="Global View parts" className="flex items-center gap-2">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "schematic"}
                  onClick={() => setTab("schematic")}
                  className={tabCls(tab === "schematic")}
                  title="Connected locations side by side, with the comparison percentages between them"
                >
                  Schematic
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "data"}
                  onClick={() => {
                    setDataReady(true);
                    setTab("data");
                  }}
                  className={tabCls(tab === "data")}
                  title="Comparison table per connection, flagged when the counts do not match"
                >
                  {BT_FLOW_STATUS_COLUMN_ENABLED && summary.review > 0 ? `Data (${summary.review})` : "Data"}
                </button>
              </div>
            </div>
          </div>
        )}
      <LinkRemoveMenu
        menu={linkMenu}
        d={d}
        onClose={() => setLinkMenu(null)}
        onRemove={(link) => unconnectLink(link)}
      />
    </div>
  );
}
