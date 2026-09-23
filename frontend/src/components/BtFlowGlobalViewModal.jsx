import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FlowSlotGrid } from "./FlowSlotGrid.jsx";
import { InlineEditableCount } from "./InlineEditableCount.jsx";
import { FLOW_COMPARE_PERIOD_OPTIONS, flowCompare } from "../lib/flowCompareCore.js";
import {
  GLOBAL_VIEW_GOOD,
  assignGlobalViewCode,
  buildGlobalViewLayout,
  buildGlobalViewLinks,
  defaultGlobalViewAssignments,
  formatCollectionDateLabel,
  globalViewCellsForPeriod,
  globalViewCollectionDates,
  globalViewIntervalRows,
  globalViewPeriodWindow,
  globalViewStatusChipClass,
  globalViewStatusForCmp,
  globalViewStatusRowClass,
  globalViewStatusText,
  globalViewStreamLabels,
  globalViewSummary,
} from "../lib/globalView.js";
import { sanitizeSignedDigitsInput } from "../lib/textChars.js";

const TILE = { width: 172, height: 156 };
const TILE_EXPANDED = { width: 212, height: 190 };
/** Fixed pitch so the block under a location is the one in the same column. */
const GUTTER_X = 148;
const GUTTER_Y = 88;
const ZOOM_MAX = 2.5;
/** Fit never blows a small project up past this, so a few blocks still read as blocks. */
const FIT_MAX = 1.6;
const ZOOM_STEP = 1.2;

/** Keep the sheet from being dragged completely off the viewport. */
function clampPan(next, viewW, viewH, sheetW, sheetH) {
  if (!viewW || !viewH) return next;
  const minX = Math.min(0, viewW - sheetW);
  const maxX = Math.max(0, viewW - sheetW);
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

function resolveGlobalViewDataEntry(entry, adjRow) {
  const overrideA = adjRow?.a;
  const overrideB = adjRow?.b;
  const numA = overrideA != null && overrideA !== "" ? Number(overrideA) : Number(entry?.valA);
  const numB = overrideB != null && overrideB !== "" ? Number(overrideB) : Number(entry?.valB);
  const valA = Number.isFinite(numA) ? numA : null;
  const valB = Number.isFinite(numB) ? numB : null;
  const cmp = flowCompare(valA, valB);
  return {
    ...entry,
    valA,
    valB,
    diff: cmp.diff,
    status: globalViewStatusForCmp(cmp),
  };
}

function globalViewDataTotals(resolvedBody) {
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
  return {
    valA: any ? sumA : null,
    valB: any ? sumB : null,
    diff: cmp.diff,
    status: any ? globalViewStatusForCmp(cmp) : GLOBAL_VIEW_GOOD,
  };
}

function pctText(value) {
  return value == null ? "—" : `${value}%`;
}

function ComparisonChip({ entry, aCode, bCode, d }) {
  const title = `${entry.bound || "Compare"}: ${entry.aSlot} @ ${locHeading(aCode)} → ${entry.bSlot} @ ${locHeading(bCode)}`
    + `\n${locHeading(aCode)} = ${countText(entry.valA)} · ${locHeading(bCode)} = ${countText(entry.valB)}`
    + `\nDiff = ${locHeading(bCode)} − ${locHeading(aCode)} = ${signedText(entry.diff)}`
    + `\n${entry.status === GLOBAL_VIEW_GOOD ? "Good — within ±5%" : "Needs review — outside ±5%"}`;
  return (
    <span
      title={title}
      className={`flex max-w-full flex-wrap items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-mono font-semibold leading-tight tabular-nums shadow-sm break-words ${statusChipCls(entry.status, d)}`}
    >
      {entry.bound ? (
        <span className="font-sans text-[9px] font-bold opacity-80">{entry.bound}</span>
      ) : null}
      <span>{entry.text}</span>
    </span>
  );
}

function SchematicMinimap({ scrollBox, layout, tile, zoom, d, onJump, onHold, onRelease }) {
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
  const pitchX = (tile.width + GUTTER_X) * zoom;
  const pitchY = (tile.height + GUTTER_Y) * zoom;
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

function LinkChips({ links, arrow, d }) {
  return links.map((link) => (
    <div key={link.key} className="flex flex-col items-center gap-0.5">
      {arrow ? (
        <span className={`whitespace-nowrap text-[9px] font-semibold ${d ? "text-slate-400" : "text-slate-500"}`}>
          {`${arrow} ${locHeading(link.bCode)}`}
        </span>
      ) : null}
      {link.comparisons.length === 0 ? (
        <span className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>no shared counts</span>
      ) : (
        link.comparisons.map((entry) => (
          <ComparisonChip
            key={entry.id}
            entry={entry}
            aCode={link.aCode}
            bCode={link.bCode}
            d={d}
          />
        ))
      )}
    </div>
  ));
}

/**
 * One block: the location code in the middle is editable, so a wrong pairing
 * can be corrected by typing the loc code that really belongs here.
 */
function LocationBlock({
  code,
  displayName,
  values,
  visibleSlots,
  tile,
  draftValue,
  onDraftChange,
  onCommit,
  onCancel,
  theme,
  d,
}) {
  const label = locHeading(code);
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
      className={`w-full select-text bg-transparent text-center text-[11px] font-bold outline-none ${
        d ? "text-violet-200" : "text-violet-800"
      }`}
      aria-label={`Location on this block, ${label}`}
      title={`${displayName || label}\nType the loc code that belongs here and press Enter`}
    />
  );
  return (
    <FlowSlotGrid
      values={values}
      visibleSlots={visibleSlots}
      centerLabel={center}
      readOnly
      width={tile.width}
      height={tile.height}
      ariaPrefix={label}
      theme={theme}
      d={d}
    />
  );
}

function ConnectionCard({
  connection,
  pinFileMap,
  period,
  periodLabel,
  dataTabAdjByKey = {},
  onDataTabCellChange = null,
  theme,
  d,
}) {
  const aHead = locHeading(connection.aCode);
  const bHead = locHeading(connection.bCode);
  const flagged = connection.status !== GLOBAL_VIEW_GOOD;
  const periodWindow = useMemo(
    () => globalViewPeriodWindow(pinFileMap, period),
    [pinFileMap, period],
  );
  const thCls = `border px-2 py-1 text-right text-[10px] font-semibold uppercase ${
    d ? "border-[#1e3052]/80 bg-[#0d1a2e]/70 text-slate-400" : "border-slate-200/80 bg-slate-50/70 text-slate-500"
  }`;
  const thTime = `${thCls} text-left`;
  const tdCls = `border px-2 py-0.5 text-right font-mono text-[11px] tabular-nums ${
    d ? "border-[#1e3052]/80" : "border-slate-200/80"
  }`;
  const tdTime = `${tdCls} text-left whitespace-nowrap`;
  return (
    <div className={`flex flex-col overflow-hidden rounded-lg border ${
      d ? "border-[#1e3052]/80 bg-[#0d1a2e]/40" : "border-slate-200/80 bg-white/40"
    }`}
    >
      <div className={`flex flex-wrap items-center justify-between gap-2 border-b px-2.5 py-1.5 ${theme.divider}`}>
        <div className="min-w-0">
          <div className={`truncate text-[11px] font-semibold ${theme.text}`}>
            {`${aHead} ${connection.direction === "v" ? "↕" : "↔"} ${bHead}`}
          </div>
          <div className={`truncate text-[10px] ${theme.textSub}`}>
            {connection.street || (connection.direction === "v" ? "North / south corridor" : "East / west corridor")}
          </div>
        </div>
        <span
          className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${statusChipCls(connection.status, d)}`}
        >
          {flagged
            ? `Needs review${connection.reviewCount ? ` (${connection.reviewCount})` : ""}`
            : "Good"}
        </span>
      </div>
      {connection.comparisons.length === 0 ? (
        <div className={`px-2.5 py-2 text-[11px] ${d ? "text-amber-200" : "text-amber-900"}`}>
          No shared counts on this connection yet.
        </div>
      ) : (
        <div className="space-y-2 p-2">
          {connection.comparisons.map((row) => {
            const ends = globalViewStreamLabels(row.bound);
            const intervals = globalViewIntervalRows(
              pinFileMap?.[connection.aPinId],
              pinFileMap?.[connection.bPinId],
              row.aSlot,
              row.bSlot,
              periodWindow.from,
              periodWindow.to,
            );
            const body = intervals.length
              ? intervals
              : [{
                key: "period",
                time: periodLabel,
                valA: row.valA,
                valB: row.valB,
                diff: row.diff,
                status: row.status,
              }];
            const resolvedBody = body.map((entry) => resolveGlobalViewDataEntry(
              entry,
              dataTabAdjByKey[globalViewDataCellKey(connection.key, row.id, entry.key)],
            ));
            const totals = intervals.length ? globalViewDataTotals(resolvedBody) : null;
            return (
            <div key={row.id}>
              <p className={`mb-1 text-[9px] font-bold uppercase tracking-wide ${theme.textSub}`}>
                {ends.title}
              </p>
              <table className={`w-full border-collapse ${d ? "border border-[#1e3052]" : "border border-slate-200"}`}>
                <thead>
                  <tr>
                    <th className={thTime}>Time</th>
                    <th className={thCls}>Dif</th>
                    <th className={thCls} title={`${row.aSlot} @ ${aHead}`}>
                      {aHead}
                      {ends.boundA ? (
                        <span className="mt-0.5 block font-bold">{ends.boundA}</span>
                      ) : null}
                    </th>
                    <th className={thCls} title={`${row.bSlot} @ ${bHead}`}>
                      {bHead}
                      {ends.boundB ? (
                        <span className="mt-0.5 block font-bold">{ends.boundB}</span>
                      ) : null}
                    </th>
                    <th className={thCls}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {resolvedBody.map((entry) => (
                    <tr key={entry.key} className={statusRowCls(entry.status, d)}>
                      <td className={tdTime}>{entry.time}</td>
                      <td className={`${tdCls} font-bold`}>{signedText(entry.diff)}</td>
                      <td className={tdCls}>
                        <InlineEditableCount
                          text={countText(entry.valA)}
                          editable={Boolean(onDataTabCellChange)}
                          onCommit={(raw) => onDataTabCellChange?.(
                            globalViewDataCellKey(connection.key, row.id, entry.key),
                            "a",
                            raw,
                          )}
                          ariaLabel={`${aHead} ${ends.boundA || ""} at ${entry.time}`.trim()}
                        />
                      </td>
                      <td className={tdCls}>
                        <InlineEditableCount
                          text={countText(entry.valB)}
                          editable={Boolean(onDataTabCellChange)}
                          onCommit={(raw) => onDataTabCellChange?.(
                            globalViewDataCellKey(connection.key, row.id, entry.key),
                            "b",
                            raw,
                          )}
                          ariaLabel={`${bHead} ${ends.boundB || ""} at ${entry.time}`.trim()}
                        />
                      </td>
                      <td className={tdCls}>
                        <span className={`inline-block rounded border px-1 py-0.5 text-[9px] font-bold ${statusChipCls(entry.status, d)}`}>
                          {statusLabel(entry.status)}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {totals ? (
                    <tr className={statusRowCls(totals.status, d)}>
                      <td className={`${tdTime} font-bold`}>Total</td>
                      <td className={`${tdCls} font-bold`}>{signedText(totals.diff)}</td>
                      <td className={`${tdCls} font-bold`}>{countText(totals.valA)}</td>
                      <td className={`${tdCls} font-bold`}>{countText(totals.valB)}</td>
                      <td className={tdCls}>
                        <span className={`inline-block rounded border px-1 py-0.5 text-[9px] font-bold ${statusChipCls(totals.status, d)}`}>
                          {statusLabel(totals.status)}
                        </span>
                      </td>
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
}

/**
 * All Flow Global View (DEV-351): a Schematic tab with connected locations
 * packed into corridor rows, and a Data tab with one flagged comparison table
 * per connection.
 */
export function BtFlowGlobalViewModal({
  open = false,
  onClose = null,
  pins = [],
  labels = {},
  pinDisplayNames = {},
  cells = {},
  nodeSlots = {},
  pinFileMap = {},
  corridorPairs = null,
  projectId = "",
  theme,
  d,
}) {
  const [expanded, setExpanded] = useState(false);
  const [locQuery, setLocQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [tab, setTab] = useState("schematic");
  const [period, setPeriod] = useState("WHOLE_DAY");
  /** Slot → location corrections typed on the blocks. */
  const [overrides, setOverrides] = useState({});
  const [draft, setDraft] = useState(null);
  /** Session-only Loc A/B edits on the Data tab — not saved with All Flow state. */
  const [dataTabAdjByKey, setDataTabAdjByKey] = useState({});
  const viewportRef = useRef(null);
  /** null = fit the whole sheet on screen; a number = the user's own zoom. */
  const [zoom, setZoom] = useState(null);
  const zoomRef = useRef(1);
  const fitZoomRef = useRef(1);
  const zoomAnchor = useRef(null);
  const hideMinimapTimer = useRef(null);
  const minimapHeld = useRef(false);
  const [minimapOn, setMinimapOn] = useState(false);
  const panRef = useRef({ x: 0, y: 0 });
  const dragRef = useRef(null);
  /** Sheet offset inside the clipped viewport. Drag moves this; there is no scrollbar. */
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });

  const handleEscape = useCallback((event) => {
    if (event.key !== "Escape") return;
    if (expanded) {
      setExpanded(false);
      return;
    }
    onClose?.();
  }, [expanded, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [open, handleEscape]);

  useEffect(() => {
    if (open) return;
    setExpanded(false);
    setTab("schematic");
    setPeriod("WHOLE_DAY");
    setLocQuery("");
    setStatusFilter("all");
    setZoom(null);
    setPan({ x: 0, y: 0 });
    setMinimapOn(false);
    setOverrides({});
    setDraft(null);
    setDataTabAdjByKey({});
  }, [open]);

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
      ? buildGlobalViewLayout({ pins, labels, corridorPairs })
      : { cells: [], links: [], codeByPinId: {}, pinIdByCode: {}, rowCount: 0, colCount: 0 }),
    [open, pins, labels, corridorPairs],
  );
  const assignments = useMemo(() => {
    const base = defaultGlobalViewAssignments(layout);
    for (const key of Object.keys(base)) {
      const override = overrides[key];
      if (override && layout.codeByPinId?.[override] != null) base[key] = override;
    }
    return base;
  }, [layout, overrides]);
  const hasFiles = Object.keys(pinFileMap || {}).length > 0;
  const viewCells = useMemo(
    () => (hasFiles ? globalViewCellsForPeriod(pinFileMap, period) : cells),
    [hasFiles, pinFileMap, period, cells],
  );
  const collectionLabel = useMemo(
    () => formatCollectionDateLabel(globalViewCollectionDates(pinFileMap)),
    [pinFileMap],
  );
  const links = useMemo(
    () => buildGlobalViewLinks({ layout, assignments, cells: viewCells, nodeSlots }),
    [layout, assignments, viewCells, nodeSlots],
  );
  const summary = useMemo(
    () => globalViewSummary(links, layout.cells.length),
    [links, layout],
  );
  const cellAt = useMemo(() => {
    const out = new Map();
    for (const cell of layout.cells) out.set(`${cell.row}|${cell.col}`, cell);
    return out;
  }, [layout]);

  useEffect(() => {
    if (!open || tab !== "schematic") return undefined;
    const el = viewportRef.current;
    if (!el) return undefined;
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
      const floor = fitZoomRef.current;
      const next = Math.min(ZOOM_MAX, Math.max(floor, zoomRef.current * factor));
      if (next <= floor + 0.001) {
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
  }, [open, tab, expanded, layout]);

  const tile = expanded ? TILE_EXPANDED : TILE;
  const contentWidth = Math.max(1, layout.colCount) * (tile.width + GUTTER_X);
  const contentHeight = Math.max(1, layout.rowCount) * (tile.height + GUTTER_Y);
  const fitZoom = viewportSize.width > 0 && viewportSize.height > 0
    ? Math.min(
      FIT_MAX,
      (viewportSize.width - 32) / contentWidth,
      (viewportSize.height - 32) / contentHeight,
    )
    : 1;
  const viewZoom = zoom == null ? fitZoom : Math.max(fitZoom, zoom);
  fitZoomRef.current = fitZoom;
  const sheetW = contentWidth * viewZoom;
  const sheetH = contentHeight * viewZoom;
  panRef.current = pan;

  useLayoutEffect(() => {
    const viewW = viewportSize.width;
    const viewH = viewportSize.height;
    if (!viewW || !viewH) return;
    const previous = zoomRef.current;
    zoomRef.current = viewZoom;
    const place = (next) => clampPan(next, viewW, viewH, sheetW, sheetH);
    if (zoom == null) {
      const centered = place({ x: (viewW - sheetW) / 2, y: (viewH - sheetH) / 2 });
      setPan((current) => (current.x === centered.x && current.y === centered.y ? current : centered));
      return;
    }
    if (previous === viewZoom) {
      setPan((current) => place(current));
      return;
    }
    const anchor = zoomAnchor.current || { x: viewW / 2, y: viewH / 2 };
    zoomAnchor.current = null;
    const current = panRef.current;
    const pointX = (anchor.x - current.x) / (previous || 1);
    const pointY = (anchor.y - current.y) / (previous || 1);
    setPan(place({
      x: anchor.x - pointX * viewZoom,
      y: anchor.y - pointY * viewZoom,
    }));
  }, [viewZoom, zoom, sheetW, sheetH, viewportSize.width, viewportSize.height]);

  const stepZoom = (factor) => {
    zoomAnchor.current = null;
    const next = Math.min(ZOOM_MAX, Math.max(fitZoom, viewZoom * factor));
    if (next <= fitZoom + 0.001) {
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
    ));
  };

  const beginPan = (event) => {
    if (typeof event.button === "number" && event.button > 0) return;
    if (event.target?.closest?.("input, textarea, select, button, a")) return;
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

  if (!open) return null;

  const query = locQuery.trim().toLowerCase();
  const shownLinks = links.filter((link) => {
    if (statusFilter === "good" && link.status !== GLOBAL_VIEW_GOOD) return false;
    if (statusFilter === "review" && link.status === GLOBAL_VIEW_GOOD) return false;
    if (!query) return true;
    const a = String(link.aCode || "").toLowerCase();
    const b = String(link.bCode || "").toLowerCase();
    return a.includes(query) || b.includes(query);
  });
  const scrollBox = viewportSize.width > 0 ? {
    left: -pan.x,
    top: -pan.y,
    width: viewportSize.width,
    height: viewportSize.height,
    scrollWidth: sheetW,
    scrollHeight: sheetH,
    originX: 0,
    originY: 0,
  } : null;
  const showMinimap = tab === "schematic" && minimapOn && scrollBox
    && (scrollBox.scrollWidth > scrollBox.width + 8 || scrollBox.scrollHeight > scrollBox.height + 8);
  const toggleCls = (on) => `rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
    on
      ? (d ? "border-amber-400/60 bg-amber-500/20 text-amber-100" : "border-amber-400 bg-amber-50 text-amber-800")
      : (d ? "border-[#1e3052] bg-[#0b1730] text-slate-300 hover:border-blue-400/50" : "border-slate-300 bg-white text-slate-700 hover:border-blue-400")
  }`;
  const tabCls = (on) => `rounded-lg border px-3 py-1 text-[11px] font-bold transition-colors ${
    on
      ? (d ? "border-blue-400/60 bg-blue-500/25 text-blue-100" : "border-blue-300 bg-blue-50 text-blue-700")
      : (d ? "border-[#1e3052] bg-[#0b1730] text-slate-300 hover:border-blue-400/50" : "border-slate-300 bg-white text-slate-700 hover:border-blue-400")
  }`;

  return createPortal(
    <div
      className={`fixed inset-0 z-[1300] flex ${expanded ? "" : "items-center justify-center p-3 sm:p-6"}`}
      style={{ background: "rgba(0,0,0,0.68)", backdropFilter: "blur(3px)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="bt-flow-global-view-title"
    >
      <div
        className={`flex min-h-0 min-w-0 max-w-full flex-col overflow-hidden border shadow-2xl ${theme.card} ${
          expanded ? "h-full w-full rounded-none" : "h-full max-h-full w-full max-w-[1700px] rounded-2xl"
        }`}
      >
        <div className={`flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 ${theme.divider}`}>
          <div className="min-w-0">
            <h2 id="bt-flow-global-view-title" className={`text-sm font-bold tracking-tight ${theme.text}`}>
              Global View
            </h2>
            <p className={`mt-0.5 text-[11px] ${theme.textSub}`}>
              {projectId ? `Project ${projectId} · ` : ""}
              {collectionLabel ? `Date of collection: ${collectionLabel} · ` : ""}
              {`${summary.locations} location${summary.locations === 1 ? "" : "s"} · `}
              {`${summary.connections} connection${summary.connections === 1 ? "" : "s"} · `}
              {`${summary.review} needing review`}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <div className="flex items-center gap-1" role="group" aria-label="Count period">
              {FLOW_COMPARE_PERIOD_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setPeriod(option.id)}
                  className={tabCls(period === option.id)}
                  aria-pressed={period === option.id}
                  title={option.id === "WHOLE_DAY"
                    ? "Sum every interval from the collection"
                    : `Show ${option.label} counts`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className={toggleCls(expanded)}
              aria-pressed={expanded}
              title={expanded ? "Back to the windowed size" : "Fill the screen for a bigger visualization"}
            >
              {expanded ? "Minimize" : "Expand"}
            </button>
            <button
              type="button"
              onClick={() => onClose?.()}
              className={`flex h-7 w-7 items-center justify-center rounded-md text-sm font-bold transition-colors ${
                d ? "text-slate-300 hover:bg-[#122447] hover:text-slate-100" : "text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              }`}
              aria-label="Close Global View"
              title="Close"
            >
              ✕
            </button>
          </div>
        </div>

        {summary.locations === 0 ? (
          <div className={`flex min-h-0 flex-1 items-center justify-center px-6 text-center text-xs ${theme.textSub}`}>
            No locations yet. Load All Flow locations first, then open Global View.
          </div>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {tab === "schematic" ? (
              <div className="relative min-h-0 min-w-0 flex-1">
              <div
                ref={viewportRef}
                data-testid="global-view-viewport"
                className="relative h-full min-h-0 min-w-0 cursor-grab touch-none select-none overflow-hidden active:cursor-grabbing"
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
                  className="grid"
                  style={{
                    width: contentWidth,
                    height: contentHeight,
                    gridTemplateColumns: `repeat(${Math.max(1, layout.colCount)}, ${tile.width + GUTTER_X}px)`,
                    gridAutoRows: `${tile.height + GUTTER_Y}px`,
                    transform: `scale(${viewZoom})`,
                    transformOrigin: "0 0",
                  }}
                >
                  {layout.cells.map((cell) => {
                    const pinId = assignments[cell.key] || cell.pinId;
                    const code = layout.codeByPinId?.[pinId] || "";
                    const eastCell = cellAt.get(`${cell.row}|${cell.col + 1}`);
                    const belowCell = cellAt.get(`${cell.row + 1}|${cell.col}`);
                    const between = eastCell
                      ? links.filter((link) => (
                        link.direction === "h" && link.aCellKey === cell.key && link.bCellKey === eastCell.key
                      ))
                      : [];
                    const southLinks = belowCell
                      ? links.filter((link) => (
                        link.direction === "v" && link.aCellKey === cell.key && link.bCellKey === belowCell.key
                      ))
                      : [];
                    return (
                      <div
                        key={cell.key}
                        className="relative"
                        style={{
                          gridRow: cell.row + 1,
                          gridColumn: cell.col + 1,
                          width: tile.width,
                          height: tile.height,
                          justifySelf: "start",
                          alignSelf: "start",
                        }}
                      >
                        <LocationBlock
                          code={code}
                          displayName={pinDisplayNames?.[pinId] || ""}
                          values={viewCells?.[pinId]}
                          visibleSlots={nodeSlots?.[pinId] || []}
                          tile={tile}
                          draftValue={draft?.key === cell.key ? draft.value : null}
                          onDraftChange={(value) => setDraft({ key: cell.key, value })}
                          onCommit={commitDraft}
                          onCancel={() => setDraft(null)}
                          theme={theme}
                          d={d}
                        />
                        {between.length ? (
                          <div
                            className="absolute flex flex-col justify-center gap-1 overflow-hidden"
                            style={{ left: tile.width + 4, top: 0, height: tile.height, width: GUTTER_X - 8 }}
                          >
                            <LinkChips links={between} d={d} />
                          </div>
                        ) : null}
                        {southLinks.length ? (
                          <div
                            className="absolute flex flex-col items-center gap-0.5 overflow-hidden"
                            style={{ top: tile.height + 4, left: 0, width: tile.width, maxHeight: GUTTER_Y - 8 }}
                          >
                            <LinkChips links={southLinks} arrow="↓" d={d} />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                </div>
              </div>
              <div
                className={`absolute left-3 top-3 z-10 flex items-center overflow-hidden rounded-lg border text-[11px] font-semibold shadow-md ${
                  d ? "border-[#1e3052] bg-[#0b1730]/95 text-slate-200" : "border-slate-300 bg-white/95 text-slate-700"
                }`}
              >
                <button
                  type="button"
                  aria-label="Zoom out"
                  title="Zoom out (scroll)"
                  disabled={viewZoom <= fitZoom + 0.001}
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
              {showMinimap ? (
                <SchematicMinimap
                  scrollBox={scrollBox}
                  layout={layout}
                  tile={tile}
                  zoom={viewZoom}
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
            ) : (
              <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={locQuery}
                    onChange={(event) => setLocQuery(event.target.value)}
                    placeholder="Search location"
                    aria-label="Search location"
                    className={`w-44 rounded-lg border px-2.5 py-1 text-[11px] outline-none ${
                      d
                        ? "border-[#1e3052] bg-[#0b1730] text-slate-100 placeholder:text-slate-500"
                        : "border-slate-300 bg-white text-slate-800 placeholder:text-slate-400"
                    }`}
                  />
                  <select
                    aria-label="Status"
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold outline-none ${
                      d
                        ? "border-[#1e3052] bg-[#0b1730] text-slate-100"
                        : "border-slate-300 bg-white text-slate-800"
                    }`}
                  >
                    <option value="all">All statuses</option>
                    <option value="good">Good</option>
                    <option value="review">Needs review</option>
                  </select>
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
                        pinFileMap={pinFileMap}
                        period={period}
                        periodLabel={FLOW_COMPARE_PERIOD_OPTIONS.find((option) => option.id === period)?.label || "Whole day"}
                        dataTabAdjByKey={dataTabAdjByKey}
                        onDataTabCellChange={handleDataTabCellChange}
                        theme={theme}
                        d={d}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className={`relative flex shrink-0 items-center justify-center border-t px-4 py-2 ${theme.divider}`}>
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
                  onClick={() => setTab("data")}
                  className={tabCls(tab === "data")}
                  title="Comparison table per connection, flagged when the counts do not match"
                >
                  {summary.review > 0 ? `Data (${summary.review})` : "Data"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
