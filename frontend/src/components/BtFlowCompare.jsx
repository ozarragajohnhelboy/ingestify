import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MANUAL_COUNT_FOLDERS } from "../lib/uploadConstants.js";

/**
 * Flow Comparison — drag-and-drop intersection grid (Excel All Flow layout).
 * 8 slots per location: IN / OUT flow per cardinal direction (macro layout).
 *   Top:    North OUT (NL) · North IN (NT)
 *   Bottom: South IN (SL)  · South OUT (ST)
 *   Left:   West IN (WL)    · West OUT (WT)
 *   Right:  East OUT (EL)   · East IN (ET)
 * Slot labels = Excel grid positions; values = get_in_flow / get_out_flow (not raw columns).
 * SLOT_FLOW maps each grid cell to the correct macro direction + in/out sense.
 */

const FLOW_SLOT_ORDER = ["NL", "NT", "WL", "WT", "EL", "ET", "SL", "ST"];
const GRID_ROWS = 5;
const GRID_COLS = 5;
const GRID_MAX = GRID_ROWS - 1;

/**
 * 5×5 block layout — center = location ID, 8 peripheral cells.
 *
 *    ·  [NL]  ·  [NT]  ·
 *  [WL]  ·   ID   ·  [EL]
 *  [WT]  ·   ID   ·  [ET]
 *    ·    ·   ·    ·   ·
 *    ·  [SL]  ·  [ST]  ·
 */
const SLOT_LAYOUT = {
  NL: { row: 0, col: 1, label: "NL" },
  NT: { row: 0, col: 3, label: "NT" },
  WL: { row: 1, col: 0, label: "WL" },
  WT: { row: 2, col: 0, label: "WT" },
  EL: { row: 1, col: 4, label: "EL" },
  ET: { row: 2, col: 4, label: "ET" },
  SL: { row: 4, col: 1, label: "SL" },
  ST: { row: 4, col: 3, label: "ST" },
};

/** Slots on a node edge — used to pair facing movements when nodes are adjacent. */
function slotsOnEdge(edge) {
  return Object.entries(SLOT_LAYOUT).filter(([, layout]) => {
    if (edge === "right") return layout.col === GRID_MAX;
    if (edge === "left") return layout.col === 0;
    if (edge === "top") return layout.row === 0;
    if (edge === "bottom") return layout.row === GRID_MAX;
    return false;
  });
}

/** Pairs on the shared border between two nodes (matched by row or column). */
function edgeComparePairs(edgeA, edgeB) {
  const aSlots = slotsOnEdge(edgeA);
  const bSlots = slotsOnEdge(edgeB);
  const pairs = [];
  if (edgeA === "right" && edgeB === "left") {
    for (const [aKey, aLayout] of aSlots) {
      const match = bSlots.find(([, bLayout]) => bLayout.row === aLayout.row);
      if (match) pairs.push({ aKey, bKey: match[0], align: aLayout.row / GRID_MAX });
    }
  }
  if (edgeA === "bottom" && edgeB === "top") {
    for (const [aKey, aLayout] of aSlots) {
      const match = bSlots.find(([, bLayout]) => bLayout.col === aLayout.col);
      if (match) pairs.push({ aKey, bKey: match[0], align: aLayout.col / GRID_MAX });
    }
  }
  return pairs;
}

const H_COMPARE_PAIRS = edgeComparePairs("right", "left");
const V_COMPARE_PAIRS = edgeComparePairs("bottom", "top");

const PERIOD_DEFAULTS = {
  AM:   { from: 6  * 60, to: 9  * 60 },
  NOON: { from: 11 * 60, to: 13 * 60 },
  PM:   { from: 16 * 60, to: 18 * 60 },
};

const PEDS_TYPE = "Peds";
const FLOW_TYPE_TOKENS = [...MANUAL_COUNT_FOLDERS]
  .filter((t) => t !== PEDS_TYPE)
  .sort((a, b) => b.length - a.length);
const START_GRID_COLS = 4;
const PEDS_MOVEMENT_RE = /^[NSEW][NSEW]B$/i;

const NODE_W = 275;
const NODE_H = 250;
const MIN_H_GAP = 160;
const MIN_V_GAP = 115;
const PAD = 32;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 0.08;
const ZOOM_BTN_STEP = 0.1;

function clampZoom(value) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

/** Approximate rendered width of a comparison badge (10px mono + padding). */
function estimateBadgeWidth(text) {
  if (!text) return 0;
  return Math.max(44, Math.ceil(text.length * 6.15) + 16);
}

/** Push two badge centers apart when long text would overlap. */
function spreadPairCenters(c1, c2, w1, w2, gap = 10) {
  const need = (w1 + w2) / 2 + gap;
  const have = Math.abs(c2 - c1);
  if (have >= need) return [c1, c2];
  const mid = (c1 + c2) / 2;
  return [mid - need / 2, mid + need / 2];
}

/* ─── helpers ───────────────────────────────────────────────────────── */
function detectFlowType(fileName) {
  const name = String(fileName || "").toLowerCase();
  for (const token of FLOW_TYPE_TOKENS) {
    if (name.includes(token.toLowerCase())) return token;
  }
  return "Other";
}

/** Peds CSV uses NEB/NWB/… columns — excluded from All Flow. */
function isPedsMovementFile(file) {
  const movements = file?.movements || [];
  if (!movements.length) return false;
  return movements.every((m) => PEDS_MOVEMENT_RE.test(String(m || "").trim()));
}

function isPedsFileName(fileName) {
  const name = String(fileName || "").toLowerCase();
  return /\bpeds?\b/.test(name) || name.includes("pedestrian");
}

function isFlowCompareFile(file) {
  if (isPedsMovementFile(file)) return false;
  if (isPedsFileName(file?.file_name)) return false;
  return true;
}

function locationLabel(fileName) {
  return String(fileName || "").replace(/\.[^.]+$/, "").trim() || "—";
}

function intervalMinutes(label) {
  const m = String(label || "").match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function minutesToHHMM(mins) {
  const h = Math.floor(mins / 60);
  const mm = mins % 60;
  const ampm = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

function parseCount(raw) {
  if (raw === "" || raw == null) return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Macro % leg: 100*delta/base, with 0 base → ±100% when delta≠0 (Excel-style). */
function pctLeg(delta, base) {
  if (base === 0) return delta === 0 ? 0 : delta > 0 ? 100 : -100;
  return Math.round((100 * delta) / base);
}

/** Macro formula: pct(a→b) | |a−b| | pct(b→a) */
function flowCompare(aRaw, bRaw) {
  const a = parseCount(aRaw);
  const b = parseCount(bRaw);
  if (a === null || b === null) return { text: "", tone: "none" };

  const absDiff = Math.abs(a - b);
  const pct1 = pctLeg(b - a, a);
  const pct2 = pctLeg(a - b, b);
  const tone = absDiff === 0 ? "match" : Math.abs(pct1) <= 5 ? "near" : "off";
  return { text: `${pct1}% | ${absDiff} | ${pct2}%`, tone };
}

/** Visual position of each slot (fraction of node size). */
const SLOT_COORDS = {
  NL: { x: 0.34, y: 0.10 },
  NT: { x: 0.66, y: 0.10 },
  WL: { x: 0.13, y: 0.36 },
  WT: { x: 0.13, y: 0.58 },
  EL: { x: 0.87, y: 0.36 },
  ET: { x: 0.87, y: 0.58 },
  SL: { x: 0.34, y: 0.90 },
  ST: { x: 0.66, y: 0.90 },
};

/** Pixel center of a slot inside a node (for badge alignment). */
function slotPixel(mvKey) {
  const c = SLOT_COORDS[mvKey];
  if (!c) return { x: NODE_W / 2, y: NODE_H / 2 };
  return { x: c.x * NODE_W, y: c.y * NODE_H };
}

/** Per-movement totals for one file in the selected time window. */
function movementTotals(file, fromMin, toMin) {
  const totals = {};
  const intervals = file?.intervals || [];
  for (const mv of file?.movements || []) {
    const key = String(mv || "").trim().toUpperCase();
    if (!key) continue;
    let sum = 0;
    const values = file?.series?.[mv]?.values || [];
    intervals.forEach((iv, i) => {
      const mins = intervalMinutes(iv);
      if (mins != null && mins >= fromMin && mins <= toMin) sum += Number(values[i]) || 0;
    });
    totals[key] = sum;
  }
  return totals;
}

/** Macro get_in_flow — all movements entering each approach (L+T+R+U + leg-2). */
const IN_FLOW_MOVEMENTS = {
  north: ["NL", "NT", "NR", "NU", "NL2", "NT2", "NR2", "NU2"],
  south: ["SL", "ST", "SR", "SU", "SL2", "ST2", "SR2", "SU2"],
  east:  ["EL", "ET", "ER", "EU", "EL2", "ET2", "ER2", "EU2"],
  west:  ["WL", "WT", "WR", "WU", "WL2", "WT2", "WR2", "WU2"],
};

/** Macro get_out_flow — cross-leg movements leaving each direction. */
const OUT_FLOW_MOVEMENTS = {
  north: ["WL", "ST", "ER", "NU", "W2L2", "S2T2", "E2R2", "N2U2"],
  south: ["EL", "NT", "WR", "SU", "E2L2", "N2T2", "W2R2", "S2U2"],
  east:  ["NL", "WT", "SR", "EU", "N2L2", "W2T2", "S2R2", "E2U2"],
  west:  ["SL", "ET", "NR", "WU", "S2L2", "E2T2", "N2R2", "W2U2"],
};

/**
 * UI slot key → macro in/out flow for that grid position.
 * Compass is flipped vs raw TMC column compass to match Excel All Flow grid orientation.
 */
const SLOT_FLOW = {
  NL: { dir: "south", kind: "in" },
  NT: { dir: "south", kind: "out" },
  SL: { dir: "north", kind: "out" },
  ST: { dir: "north", kind: "in" },
  WL: { dir: "east",  kind: "out" },
  WT: { dir: "east",  kind: "in" },
  EL: { dir: "west",  kind: "in" },
  ET: { dir: "west",  kind: "out" },
};

function sumMovements(totals, movements) {
  let sum = 0;
  for (const mv of movements) sum += totals[mv] ?? 0;
  return sum;
}

function getInFlow(totals, direction) {
  return sumMovements(totals, IN_FLOW_MOVEMENTS[direction] || []);
}

function getOutFlow(totals, direction) {
  return sumMovements(totals, OUT_FLOW_MOVEMENTS[direction] || []);
}

function flowValueForSlot(totals, slotKey) {
  const spec = SLOT_FLOW[slotKey];
  if (!spec) return 0;
  return spec.kind === "in"
    ? getInFlow(totals, spec.dir)
    : getOutFlow(totals, spec.dir);
}

/** Macro get_data_for_single_single_location — one total per slot for the time window. */
function startSlotValues(file, fromMin, toMin) {
  const totals = movementTotals(file, fromMin, toMin);
  const values = {};
  for (const slotKey of FLOW_SLOT_ORDER) {
    values[slotKey] = String(flowValueForSlot(totals, slotKey));
  }
  return values;
}

function movementsForSlot(slotKey) {
  const spec = SLOT_FLOW[slotKey];
  if (!spec) return [];
  return spec.kind === "in"
    ? IN_FLOW_MOVEMENTS[spec.dir]
    : OUT_FLOW_MOVEMENTS[spec.dir];
}

/** Show a slot when the CSV has any movement that feeds its in/out sum. */
function visibleSlotsForFile(file) {
  const present = new Set((file?.movements || []).map((m) => String(m).trim().toUpperCase()));
  return FLOW_SLOT_ORDER.filter((k) =>
    movementsForSlot(k).some((mv) => present.has(mv))
  );
}

function emptyCells(slots) {
  const c = {};
  slots.forEach((k) => { c[k] = ""; });
  return c;
}

/* ─── Iterate helpers ───────────────────────────────────────────────── */
/**
 * For horizontal pair (A left, B right):
 *   EB = eastbound boundary → EL(A) vs WL(B)
 *   WB = westbound boundary → ET(A) vs WT(B)
 * For vertical pair (A top, B bottom):
 *   NB = northbound boundary → SL(A) vs NL(B)
 *   SB = southbound boundary → ST(A) vs NT(B)
 */
const H_ITER_SECTIONS = [
  { title: "EB", slotA: "EL", slotB: "WL" },
  { title: "WB", slotA: "ET", slotB: "WT" },
];
const V_ITER_SECTIONS = [
  { title: "NB", slotA: "SL", slotB: "NL" },
  { title: "SB", slotA: "ST", slotB: "NT" },
];

function buildIntervalMap(file) {
  const map = {};
  (file?.intervals || []).forEach((iv, i) => {
    const m = intervalMinutes(iv);
    if (m != null) map[m] = { idx: i, label: iv };
  });
  return map;
}

function intervalSlotValues(file, idx) {
  const counts = {};
  for (const mv of file?.movements || []) {
    const key = String(mv).trim().toUpperCase();
    counts[key] = Number(file?.series?.[mv]?.values?.[idx]) || 0;
  }
  const vals = {};
  for (const sk of FLOW_SLOT_ORDER) {
    vals[sk] = flowValueForSlot(counts, sk);
  }
  return vals;
}

function computePairIterateRows(fileA, fileB, fromMin, toMin, slotA, slotB, editedA, editedB) {
  const mapA = buildIntervalMap(fileA);
  const mapB = buildIntervalMap(fileB);
  let rows = Object.keys(mapA)
    .map(Number)
    .filter((m) => m >= fromMin && m <= toMin && m in mapB)
    .sort((a, b) => a - b)
    .map((m) => ({
      label: mapA[m].label,
      aVals: intervalSlotValues(fileA, mapA[m].idx),
      bVals: intervalSlotValues(fileB, mapB[m].idx),
    }));

  if (editedA != null) rows = scaleSlotInRows(rows, slotA, "a", editedA);
  if (editedB != null) rows = scaleSlotInRows(rows, slotB, "b", editedB);
  return rows;
}

/** Scale per-interval values so they sum to the edited grid box total. */
function scaleSlotInRows(rows, slot, side, target) {
  if (!rows.length) return rows;
  const valsKey = side === "a" ? "aVals" : "bVals";
  const next = rows.map((r) => ({
    label: r.label,
    aVals: { ...r.aVals },
    bVals: { ...r.bVals },
  }));
  const sum = next.reduce((s, r) => s + (r[valsKey][slot] ?? 0), 0);
  if (sum === 0) {
    next[next.length - 1][valsKey][slot] = target;
    return next;
  }
  let running = 0;
  next.forEach((r, i) => {
    if (i === next.length - 1) {
      r[valsKey][slot] = target - running;
    } else {
      const v = Math.round((r[valsKey][slot] ?? 0) * target / sum);
      r[valsKey][slot] = v;
      running += v;
    }
  });
  return next;
}

function parseCountOrNull(raw) {
  if (raw === "" || raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function onlyDigits(v) {
  return String(v ?? "").replace(/[^\d]/g, "");
}

function badgeCls(tone, d) {
  if (tone === "match")
    return d ? "bg-emerald-950/80 border-emerald-700/60 text-emerald-300"
             : "bg-emerald-50 border-emerald-300 text-emerald-700";
  if (tone === "near")
    return d ? "bg-amber-950/80 border-amber-700/60 text-amber-300"
             : "bg-amber-50 border-amber-300 text-amber-700";
  return d ? "bg-red-950/80 border-red-700/60 text-red-300"
           : "bg-red-50 border-red-300 text-red-700";
}

function slotVisible(slots, key) {
  return slots.includes(key);
}

/* ─── Iterate table components ──────────────────────────────────────── */
function IterateSection({ title, slotA, slotB, rows, labelA, labelB, theme, d }) {
  if (!rows.length) return null;

  const thCls = `border px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide ${
    d ? "border-[#1e3052] bg-[#0d1a2e] text-slate-300" : "border-slate-200 bg-slate-50 text-slate-600"
  }`;
  const thLeft = `${thCls} text-left whitespace-nowrap`;
  const thLoc = `${thCls} min-w-[7rem] max-w-[10rem] break-words normal-case leading-snug`;
  const tdCls = `border px-4 py-2 text-right font-mono text-sm tabular-nums ${
    d ? "border-[#1e3052] text-slate-200" : "border-slate-200 text-slate-800"
  }`;
  const tdTime = `border px-4 py-2 font-mono text-sm whitespace-nowrap ${
    d ? "border-[#1e3052] text-slate-400" : "border-slate-200 text-slate-600"
  }`;
  const tdTotal = `border px-4 py-2.5 text-right font-mono text-sm font-bold tabular-nums ${
    d ? "border-[#1e3052] bg-[#0d1a2e] text-blue-300" : "border-slate-200 bg-blue-50 text-blue-800"
  }`;

  let totalDif = 0;
  let totalA = 0;
  let totalB = 0;

  return (
    <div className="overflow-x-auto rounded-lg">
      <table className={`w-full min-w-[32rem] border-collapse text-sm ${d ? "border border-[#1e3052]" : "border border-slate-200"}`}>
        <thead>
          <tr>
            <th className={thLeft}>Time</th>
            <th className={`${thCls} whitespace-nowrap`}>{title} Dif</th>
            <th className={`${thCls} whitespace-nowrap`}>Adj Dif</th>
            <th className={thLoc}>{labelA}</th>
            <th className={thLoc}>{labelB}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const a = r.aVals[slotA] ?? 0;
            const b = r.bVals[slotB] ?? 0;
            const dif = b - a;
            totalDif += dif; totalA += a; totalB += b;
            const difCls = dif === 0
              ? (d ? "text-slate-500" : "text-slate-400")
              : dif > 0 ? "text-emerald-500" : "text-red-400";
            return (
              <tr key={r.label} className={d ? "hover:bg-[#0d1a2e]/60" : "hover:bg-slate-50"}>
                <td className={tdTime}>{minutesToHHMM(intervalMinutes(r.label))}</td>
                <td className={`${tdCls} ${difCls}`}>{dif}</td>
                <td className={`${tdCls} ${difCls}`}>{dif}</td>
                <td className={tdCls}>{a}</td>
                <td className={tdCls}>{b}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td className={`${tdTotal} text-left`}></td>
            <td className={`${tdTotal} ${totalDif === 0 ? (d ? "text-slate-500" : "text-slate-400") : totalDif > 0 ? "text-emerald-500" : "text-red-400"}`}>{totalDif}</td>
            <td className={`${tdTotal} ${totalDif === 0 ? (d ? "text-slate-500" : "text-slate-400") : totalDif > 0 ? "text-emerald-500" : "text-red-400"}`}>{totalDif}</td>
            <td className={tdTotal}>{totalA}</td>
            <td className={tdTotal}>{totalB}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function IterateView({ iteratePairs, hasSelection, theme, d }) {
  if (!hasSelection) {
    return (
      <p className={`text-sm ${theme.textSub}`}>
        Check one or more locations on the grid, then click Iterate.
      </p>
    );
  }
  if (!iteratePairs.length) {
    return (
      <p className={`text-sm ${theme.textSub}`}>
        No adjacent pairs among selected locations. Drag selected nodes next to each other on the Start view.
      </p>
    );
  }
  return (
    <div className="space-y-8">
      {iteratePairs.map((pair, i) => (
        <div
          key={i}
          className={`rounded-xl border ${d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-white"}`}
        >
          <div className={`flex flex-wrap items-center gap-2 border-b px-5 py-3.5 ${d ? "border-[#1e3052]" : "border-slate-100"}`}>
            <span className={`text-sm font-bold ${theme.text}`}>{pair.labelA}</span>
            <span className={`text-sm ${d ? "text-slate-500" : "text-slate-400"}`}>↔</span>
            <span className={`text-sm font-bold ${theme.text}`}>{pair.labelB}</span>
            <span className={`ml-2 rounded-full px-3 py-1 text-xs font-semibold ${
              d ? "bg-[#1e3052] text-slate-300" : "bg-slate-100 text-slate-600"
            }`}>
              {pair.sections.map((s) => s.title).join(" · ")}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-6 p-5 xl:grid-cols-2">
            {pair.sections.map((sec) => (
              <div key={sec.title}>
                <p className={`mb-2.5 text-xs font-bold uppercase tracking-wider ${theme.textSub}`}>
                  {sec.title} — {pair.labelA} vs {pair.labelB}
                </p>
                <IterateSection
                  title={sec.title}
                  slotA={sec.slotA}
                  slotB={sec.slotB}
                  rows={sec.rows}
                  labelA={pair.labelA}
                  labelB={pair.labelB}
                  theme={theme}
                  d={d}
                />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ClearConfirmModal({ onConfirm, onCancel, d, theme }) {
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
        aria-labelledby="flow-clear-confirm-title"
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
            <h2 id="flow-clear-confirm-title" className={`text-base font-bold ${theme.text}`}>
              Clear all flow data?
            </h2>
            <p className={`mt-2 text-sm leading-relaxed ${theme.textSub}`}>
              This will empty all values in the grid and reset your Iterate selections. This cannot be undone.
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
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors ${
              d ? "bg-red-600 hover:bg-red-500 text-white" : "bg-red-600 hover:bg-red-700 text-white"
            }`}
          >
            Clear
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── Zoom control (Excel-style − slider +) ─────────────────────────── */
function FlowZoomControl({ zoom, onZoomChange, d }) {
  const pct = Math.round(zoom * 100);
  const border = d ? "border-[#1e3052] bg-[#0d1a2e]/95" : "border-slate-200 bg-white/95";
  const btn = d
    ? "text-slate-300 hover:bg-[#1e3052] disabled:text-slate-600"
    : "text-slate-600 hover:bg-slate-100 disabled:text-slate-300";
  const label = d ? "text-slate-400" : "text-slate-500";

  return (
    <div
      className={`pointer-events-auto flex items-center gap-1 rounded-lg border px-1.5 py-1 shadow-md backdrop-blur-sm ${border}`}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label="Zoom out"
        disabled={zoom <= ZOOM_MIN}
        onClick={() => onZoomChange(clampZoom(zoom - ZOOM_BTN_STEP))}
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-base font-bold leading-none transition-colors disabled:cursor-not-allowed ${btn}`}
      >
        −
      </button>
      <input
        type="range"
        min={ZOOM_MIN * 100}
        max={ZOOM_MAX * 100}
        step={1}
        value={pct}
        onChange={(e) => onZoomChange(clampZoom(Number(e.target.value) / 100))}
        aria-label="Zoom level"
        className={`h-1.5 w-28 cursor-pointer appearance-none rounded-full accent-blue-600 ${
          d ? "bg-[#1e3052]" : "bg-slate-200"
        }`}
      />
      <button
        type="button"
        aria-label="Zoom in"
        disabled={zoom >= ZOOM_MAX}
        onClick={() => onZoomChange(clampZoom(zoom + ZOOM_BTN_STEP))}
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-base font-bold leading-none transition-colors disabled:cursor-not-allowed ${btn}`}
      >
        +
      </button>
      <span className={`w-9 shrink-0 text-right font-mono text-[11px] tabular-nums ${label}`}>
        {pct}%
      </span>
    </div>
  );
}

/* ─── FlowNode ──────────────────────────────────────────────────────── */
function FlowNode({
  label, values, visibleSlots, onLabelChange, onChange, theme, d, isDragging,
  checked, onCheckedChange, onMouseDown,
}) {
  const inputCls = `w-14 rounded border text-center text-[13px] font-mono tabular-nums py-1 focus:outline-none focus:ring-1 ${theme.input} ${theme.inputFocus}`;
  const slotSet = new Set(visibleSlots);
  const labelRef = useRef(null);

  useEffect(() => {
    const el = labelRef.current;
    if (el && document.activeElement !== el) el.textContent = label;
  }, [label]);

  const labelCls = `absolute flex items-center justify-center overflow-hidden rounded-lg border-2 px-1 text-center text-[12px] font-bold leading-tight break-words outline-none focus:ring-2 ${theme.inputFocus} ${
    d
      ? "bg-[#1d1733] border-violet-800/60 text-violet-200"
      : "bg-violet-100 border-violet-300 text-violet-800"
  }`;

  return (
    <div
      data-flow-node
      onMouseDown={onMouseDown}
      style={{
        width: NODE_W,
        height: NODE_H,
        cursor: isDragging ? "grabbing" : "grab",
        userSelect: "none",
        opacity: isDragging ? 0.35 : 1,
      }}
      className={`relative overflow-hidden rounded-xl border shadow-sm transition-shadow ${
        checked
          ? "ring-2 ring-yellow-400/90 shadow-[0_0_0_3px_rgba(250,204,21,0.4),0_4px_16px_rgba(250,204,21,0.3)]"
          : ""
      } ${d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-white"}`}
    >
      <label
        className="absolute right-2 top-2 z-20 flex cursor-pointer items-center justify-center"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        title="Include in Iterate"
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onCheckedChange(e.target.checked)}
          className="h-4 w-4 cursor-pointer rounded border-slate-400 accent-yellow-500"
          aria-label={`Include ${label} in Iterate`}
        />
      </label>

      {/* Center — intersection ID (full-size box, wrapped + centered text) */}
      <div
        ref={labelRef}
        role="textbox"
        contentEditable
        suppressContentEditableWarning
        onInput={(e) => onLabelChange(e.currentTarget.innerText)}
        onMouseDown={(e) => e.stopPropagation()}
        title="Click to edit location name"
        className={labelCls}
        style={{ left: "30%", top: "30%", width: "40%", height: "40%" }}
      />

      {/* 8 fixed slots — absolute positions match Excel 5×5 block */}
      {FLOW_SLOT_ORDER.map((mvKey) => {
        if (!slotSet.has(mvKey)) return null;
        const layout = SLOT_LAYOUT[mvKey];
        const { x, y } = slotPixel(mvKey);
        return (
          <div
            key={mvKey}
            className="absolute"
            style={{ left: x, top: y, transform: "translate(-50%, -50%)" }}
          >
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={values?.[mvKey] ?? ""}
              onChange={(e) => onChange(mvKey, onlyDigits(e.target.value))}
              onMouseDown={(e) => e.stopPropagation()}
              className={inputCls}
              aria-label={`${label} ${layout.label}`}
            />
          </div>
        );
      })}
    </div>
  );
}

/* ─── Modal ─────────────────────────────────────────────────────────── */
export function BtFlowCompareModal({ open, onClose, result, projectId, theme, d }) {
  const files = useMemo(() => result?.files || [], [result]);

  const availableTimes = useMemo(() => {
    const set = new Set();
    for (const f of files)
      for (const iv of f.intervals || []) {
        const m = intervalMinutes(iv);
        if (m != null) set.add(m);
      }
    return [...set].sort((a, b) => a - b);
  }, [files]);

  const types = useMemo(() => {
    const set = new Set();
    for (const f of files) {
      if (!isFlowCompareFile(f)) continue;
      set.add(detectFlowType(f.file_name));
    }
    return [...set].sort();
  }, [files]);

  const [selectedType, setSelectedType] = useState(null);
  const [period, setPeriod] = useState("AM");
  const [fromMin, setFromMin] = useState(null);
  const [toMin, setToMin] = useState(null);
  const [cells, setCells] = useState({});
  const [labels, setLabels] = useState({});
  const [positions, setPositions] = useState({});
  const [nodeSlots, setNodeSlots] = useState({}); // { [key]: string[] }
  const [nodeKeys, setNodeKeys] = useState([]);
  const [populated, setPopulated] = useState(false);

  const dragRef = useRef(null);
  const panRef = useRef(null);
  const layoutRef = useRef({ cellW: NODE_W + MIN_H_GAP, cellH: NODE_H + MIN_V_GAP });
  const scrollRef = useRef(null);
  const zoomRef = useRef(1);
  const [dragState, setDragState] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);
  const [iterateView, setIterateView] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const toggleNodeSelection = useCallback((key, on) => {
    setSelectedKeys((prev) => {
      if (on) return prev.includes(key) ? prev : [...prev, key];
      return prev.filter((k) => k !== key);
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    setSelectedType((p) => (p && types.includes(p) ? p : types[0] ?? null));
    setCells({}); setLabels({}); setPositions({}); setNodeSlots({});
    setNodeKeys([]); setPopulated(false); setIterateView(false); setSelectedKeys([]);
    setShowClearConfirm(false);
    dragRef.current = null; setDragState(null);
    panRef.current = null; setIsPanning(false);
    zoomRef.current = 1;
    setZoom(1);
  }, [open, types]);

  useEffect(() => {
    if (!availableTimes.length) return;
    const want = PERIOD_DEFAULTS[period] || PERIOD_DEFAULTS.AM;
    const nearest = (t) =>
      availableTimes.reduce((b, x) => (Math.abs(x - t) < Math.abs(b - t) ? x : b), availableTimes[0]);
    setFromMin(nearest(want.from));
    setToMin(nearest(want.to));
  }, [period, availableTimes]);

  const nodes = useMemo(() => {
    if (!selectedType) return [];
    return files
      .filter((f) => isFlowCompareFile(f) && detectFlowType(f.file_name) === selectedType)
      .map((f) => ({ key: f.file_name, label: locationLabel(f.file_name), ref: f }));
  }, [files, selectedType]);

  const reloadCellValues = useCallback((from, to) => {
    if (from == null || to == null) return;
    setCells((prev) => {
      const nc = { ...prev };
      nodeKeys.forEach((key) => {
        const file = files.find((f) => f.file_name === key);
        const slots = nodeSlots[key] || [];
        if (!file) return;
        const computed = startSlotValues(file, from, to);
        const cellData = emptyCells(slots);
        slots.forEach((k) => { cellData[k] = computed[k] ?? "0"; });
        nc[key] = cellData;
      });
      return nc;
    });
  }, [nodeKeys, nodeSlots, files]);

  const loadFromCsv = () => {
    if (fromMin == null || toMin == null) return;
    const cols = START_GRID_COLS;
    const nc = {}, nl = {}, np = {}, ns = {};
    nodes.forEach((node, i) => {
      const slots = visibleSlotsForFile(node.ref);
      const computed = startSlotValues(node.ref, fromMin, toMin);
      const cellData = emptyCells(slots);
      slots.forEach((k) => { cellData[k] = computed[k] ?? "0"; });
      nc[node.key] = cellData;
      nl[node.key] = labels[node.key] ?? node.label;
      np[node.key] = { col: i % cols, row: Math.floor(i / cols) };
      ns[node.key] = slots;
    });
    setCells(nc); setLabels(nl); setPositions(np); setNodeSlots(ns);
    setNodeKeys(nodes.map((n) => n.key));
    setPopulated(true);
  };

  useEffect(() => {
    if (!populated || fromMin == null || toMin == null || !nodeKeys.length) return;
    reloadCellValues(fromMin, toMin);
  }, [fromMin, toMin, populated, nodeKeys.length, reloadCellValues]);

  const handleStart = () => {
    if (!populated) loadFromCsv();
    setIterateView(false);
  };

  const handleIterate = () => {
    if (!populated) loadFromCsv();
    setIterateView(true);
  };

  const buildSectionRows = useCallback((fileA, fileB, keyA, keyB, sectionDefs) => {
    return sectionDefs.map((sec) => ({
      ...sec,
      rows: computePairIterateRows(
        fileA,
        fileB,
        fromMin,
        toMin,
        sec.slotA,
        sec.slotB,
        parseCountOrNull(cells[keyA]?.[sec.slotA]),
        parseCountOrNull(cells[keyB]?.[sec.slotB]),
      ),
    }));
  }, [fromMin, toMin, cells]);

  const clearAll = () => {
    setCells((prev) => {
      const next = {};
      nodeKeys.forEach((k) => { next[k] = emptyCells(nodeSlots[k] || []); });
      return next;
    });
    setIterateView(false);
    setSelectedKeys([]);
  };

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  const nodeFileMap = useMemo(() => {
    const m = {};
    nodes.forEach((n) => { m[n.key] = n; });
    return m;
  }, [nodes]);

  const iteratePairs = useMemo(() => {
    if (!populated || fromMin == null || toMin == null || selectedSet.size === 0) return [];
    const posMap = {};
    nodeKeys.forEach((k) => {
      const p = positions[k];
      if (p) posMap[`${p.col}_${p.row}`] = k;
    });
    const pairs = [];
    const seen = new Set();
    nodeKeys.forEach((k) => {
      if (!selectedSet.has(k)) return;
      const p = positions[k];
      if (!p) return;
      const rightKey = posMap[`${p.col + 1}_${p.row}`];
      if (rightKey && selectedSet.has(rightKey) && !seen.has(`h_${k}_${rightKey}`)) {
        seen.add(`h_${k}_${rightKey}`);
        const fileA = nodeFileMap[k]?.ref;
        const fileB = nodeFileMap[rightKey]?.ref;
        if (fileA && fileB) {
          pairs.push({
            labelA: labels[k] ?? k,
            labelB: labels[rightKey] ?? rightKey,
            sections: buildSectionRows(fileA, fileB, k, rightKey, H_ITER_SECTIONS),
          });
        }
      }
      const belowKey = posMap[`${p.col}_${p.row + 1}`];
      if (belowKey && selectedSet.has(belowKey) && !seen.has(`v_${k}_${belowKey}`)) {
        seen.add(`v_${k}_${belowKey}`);
        const fileA = nodeFileMap[k]?.ref;
        const fileB = nodeFileMap[belowKey]?.ref;
        if (fileA && fileB) {
          pairs.push({
            labelA: labels[k] ?? k,
            labelB: labels[belowKey] ?? belowKey,
            sections: buildSectionRows(fileA, fileB, k, belowKey, V_ITER_SECTIONS),
          });
        }
      }
    });
    return pairs;
  }, [populated, nodeKeys, positions, nodeFileMap, labels, fromMin, toMin, buildSectionRows, selectedSet]);

  const updateCell = (k, mv, val) =>
    setCells((p) => ({ ...p, [k]: { ...(p[k] || {}), [mv]: val } }));
  const updateLabel = (k, val) => setLabels((p) => ({ ...p, [k]: val }));

  const applyZoom = useCallback((next, anchor) => {
    const el = scrollRef.current;
    const prev = zoomRef.current;
    const clamped = clampZoom(next);
    if (clamped === prev) return;
    const ratio = clamped / prev;
    zoomRef.current = clamped;
    setZoom(clamped);
    if (!el) return;
    requestAnimationFrame(() => {
      if (anchor?.clientX != null) {
        const rect = el.getBoundingClientRect();
        const cursorX = anchor.clientX - rect.left + el.scrollLeft;
        const cursorY = anchor.clientY - rect.top + el.scrollTop;
        el.scrollLeft = cursorX * ratio - (anchor.clientX - rect.left);
        el.scrollTop = cursorY * ratio - (anchor.clientY - rect.top);
      } else {
        const viewCX = el.scrollLeft + el.clientWidth / 2;
        const viewCY = el.scrollTop + el.clientHeight / 2;
        el.scrollLeft = viewCX * ratio - el.clientWidth / 2;
        el.scrollTop = viewCY * ratio - el.clientHeight / 2;
      }
    });
  }, []);

  const startPan = useCallback((e) => {
    const el = scrollRef.current;
    if (!el) return;
    panRef.current = {
      startMX: e.clientX,
      startMY: e.clientY,
      startScrollL: el.scrollLeft,
      startScrollT: el.scrollTop,
    };
    setIsPanning(true);
  }, []);

  const handlePanMouseDownCapture = useCallback((e) => {
    if (e.button !== 0) return;
    if (e.target.closest("[data-flow-node], input, select, textarea, button, a")) return;

    e.preventDefault();
    e.stopPropagation();
    startPan(e);
  }, [startPan]);

  const handleMouseDown = useCallback((key, e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const { col, row } = positions[key] || { col: 0, row: 0 };
    dragRef.current = { key, startMX: e.clientX, startMY: e.clientY, startCol: col, startRow: row, snapCol: col, snapRow: row };
    setDragState({ key, startCol: col, startRow: row, dx: 0, dy: 0, snapCol: col, snapRow: row });
  }, [positions]);

  useEffect(() => {
    if (!open) return;
    const onMove = (e) => {
      if (panRef.current) {
        const el = scrollRef.current;
        if (!el) return;
        const { startMX, startMY, startScrollL, startScrollT } = panRef.current;
        el.scrollLeft = startScrollL - (e.clientX - startMX);
        el.scrollTop = startScrollT - (e.clientY - startMY);
        return;
      }
      if (!dragRef.current) return;
      const { cellW, cellH } = layoutRef.current;
      const scale = zoomRef.current;
      const { startMX, startMY, startCol, startRow } = dragRef.current;
      const dx = e.clientX - startMX;
      const dy = e.clientY - startMY;
      const snapCol = Math.max(0, startCol + Math.round(dx / scale / cellW));
      const snapRow = Math.max(0, startRow + Math.round(dy / scale / cellH));
      dragRef.current.snapCol = snapCol;
      dragRef.current.snapRow = snapRow;
      setDragState({ key: dragRef.current.key, startCol, startRow, dx, dy, snapCol, snapRow });
    };
    const onUp = () => {
      if (panRef.current) {
        panRef.current = null;
        setIsPanning(false);
        return;
      }
      if (!dragRef.current) { setDragState(null); return; }
      const { key, snapCol, snapRow } = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      setPositions((prev) => {
        const swapKey = Object.keys(prev).find(
          (k) => k !== key && prev[k].col === snapCol && prev[k].row === snapRow
        );
        const next = { ...prev, [key]: { col: snapCol, row: snapRow } };
        if (swapKey) next[swapKey] = { col: prev[key].col, row: prev[key].row };
        return next;
      });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [open]);

  const panCursor = isPanning ? "cursor-grabbing" : "";

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !open) return;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const prev = zoomRef.current;
      const next = clampZoom(prev + (e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP));
      if (next === prev) return;
      applyZoom(next, { clientX: e.clientX, clientY: e.clientY });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [open, applyZoom]);

  const layout = useMemo(() => {
    const draggingKey = dragState?.key;
    const posMap = {};
    nodeKeys.forEach((k) => {
      const p = positions[k];
      if (p) posMap[`${p.col}_${p.row}`] = k;
    });

    const horizontalTexts = [];
    const verticalEdges = [];

    nodeKeys.forEach((k) => {
      if (k === draggingKey) return;
      const p = positions[k];
      if (!p) return;
      const slotsA = nodeSlots[k] || [];
      const valsA = cells[k] || {};

      const rightKey = posMap[`${p.col + 1}_${p.row}`];
      if (rightKey && rightKey !== draggingKey) {
        const slotsB = nodeSlots[rightKey] || [];
        const valsB = cells[rightKey] || {};
        H_COMPARE_PAIRS.forEach(({ aKey, bKey }) => {
          if (!slotVisible(slotsA, aKey) || !slotVisible(slotsB, bKey)) return;
          const cmp = flowCompare(valsA[aKey], valsB[bKey]);
          if (cmp.text) horizontalTexts.push(cmp.text);
        });
      }

      const belowKey = posMap[`${p.col}_${p.row + 1}`];
      if (belowKey && belowKey !== draggingKey) {
        const slotsB = nodeSlots[belowKey] || [];
        const valsB = cells[belowKey] || {};
        const items = [];
        V_COMPARE_PAIRS.forEach(({ aKey, bKey }) => {
          if (!slotVisible(slotsA, aKey) || !slotVisible(slotsB, bKey)) return;
          const cmp = flowCompare(valsA[aKey], valsB[bKey]);
          if (cmp.text) items.push({ aKey, bKey, cmp });
        });
        if (items.length) verticalEdges.push({ nodeKey: k, col: p.col, row: p.row, items });
      }
    });

    let hGap = MIN_H_GAP;
    for (const text of horizontalTexts) {
      hGap = Math.max(hGap, estimateBadgeWidth(text) + 32);
    }

    let vGap = MIN_V_GAP;
    for (const edge of verticalEdges) {
      if (edge.items.length >= 2) {
        const w0 = estimateBadgeWidth(edge.items[0].cmp.text);
        const w1 = estimateBadgeWidth(edge.items[1].cmp.text);
        const x0 = slotPixel(edge.items[0].aKey).x;
        const x1 = slotPixel(edge.items[1].aKey).x;
        const [cx0, cx1] = spreadPairCenters(x0, x1, w0, w1);
        const span = Math.max(cx0 + w0 / 2, cx1 + w1 / 2) - Math.min(cx0 - w0 / 2, cx1 - w1 / 2);
        hGap = Math.max(hGap, span + 24);
      } else if (edge.items.length === 1) {
        const w = estimateBadgeWidth(edge.items[0].cmp.text);
        hGap = Math.max(hGap, w + 24);
      }
    }

    const cellW = NODE_W + hGap;
    const cellH = NODE_H + vGap;
    const badges = [];

    const tryBadge = (id, x, y, cmp) => {
      if (cmp.text) badges.push({ id, x, y, result: cmp });
    };

    nodeKeys.forEach((k) => {
      if (k === draggingKey) return;
      const p = positions[k];
      if (!p) return;
      const slotsA = nodeSlots[k] || [];
      const valsA = cells[k] || {};

      const rightKey = posMap[`${p.col + 1}_${p.row}`];
      if (rightKey && rightKey !== draggingKey) {
        const slotsB = nodeSlots[rightKey] || [];
        const valsB = cells[rightKey] || {};
        H_COMPARE_PAIRS.forEach(({ aKey, bKey }) => {
          if (!slotVisible(slotsA, aKey) || !slotVisible(slotsB, bKey)) return;
          const cmp = flowCompare(valsA[aKey], valsB[bKey]);
          const { y } = slotPixel(aKey);
          tryBadge(
            `h_${k}_${aKey}_${bKey}`,
            p.col * cellW + NODE_W + hGap / 2,
            p.row * cellH + y,
            cmp
          );
        });
      }

      const belowKey = posMap[`${p.col}_${p.row + 1}`];
      if (belowKey && belowKey !== draggingKey) {
        const slotsB = nodeSlots[belowKey] || [];
        const valsB = cells[belowKey] || {};
        const edgeItems = [];
        V_COMPARE_PAIRS.forEach(({ aKey, bKey }) => {
          if (!slotVisible(slotsA, aKey) || !slotVisible(slotsB, bKey)) return;
          const cmp = flowCompare(valsA[aKey], valsB[bKey]);
          if (cmp.text) edgeItems.push({ aKey, bKey, cmp });
        });

        let xCenters = edgeItems.map((item) => slotPixel(item.aKey).x);
        if (edgeItems.length === 2) {
          const w0 = estimateBadgeWidth(edgeItems[0].cmp.text);
          const w1 = estimateBadgeWidth(edgeItems[1].cmp.text);
          xCenters = spreadPairCenters(xCenters[0], xCenters[1], w0, w1);
        }

        edgeItems.forEach((item, i) => {
          const aPos = slotPixel(item.aKey);
          const bPos = slotPixel(item.bKey);
          const yTop = p.row * cellH + aPos.y;
          const yBottom = (p.row + 1) * cellH + bPos.y;
          tryBadge(
            `v_${k}_${item.aKey}_${item.bKey}`,
            p.col * cellW + xCenters[i],
            (yTop + yBottom) / 2,
            item.cmp
          );
        });
      }
    });

    return { badges, cellW, cellH };
  }, [nodeKeys, positions, cells, nodeSlots, dragState?.key]);

  layoutRef.current = { cellW: layout.cellW, cellH: layout.cellH };

  const canvasSize = useMemo(() => {
    let mc = 0, mr = 0;
    nodeKeys.forEach((k) => {
      const p = positions[k];
      if (p) { mc = Math.max(mc, p.col); mr = Math.max(mr, p.row); }
    });
    return {
      w: (mc + 1) * layout.cellW + PAD * 2,
      h: (mr + 1) * layout.cellH + PAD * 2,
    };
  }, [nodeKeys, positions, layout.cellW, layout.cellH]);

  if (!open) return null;

  const selectCls = `rounded-lg border px-2.5 py-1.5 text-sm ${theme.input} ${theme.inputFocus} focus:outline-none focus:ring-2`;
  const btnGhost = d
    ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60"
    : "border-slate-300 text-slate-600 hover:bg-slate-100";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-hidden p-4 sm:p-6"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)" }}
    >
      <div
        className={`flex h-[92vh] w-full max-w-[1600px] flex-col overflow-hidden rounded-2xl border shadow-2xl ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4 ${theme.divider}`}>
          <div>
            <h2 className={`text-base font-bold ${theme.text}`}>Flow Comparison</h2>
            <p className={`mt-0.5 text-xs ${theme.textSub}`}>
              Project: <span className={`font-semibold ${theme.text}`}>{projectId || "—"}</span>
            </p>
          </div>
          <button type="button" onClick={onClose}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${btnGhost}`}>
            Close
          </button>
        </div>

        <div className={`flex flex-wrap items-end gap-3 border-b px-5 py-3 ${theme.divider}`}>
          <div className="flex flex-col gap-1">
            <span className={`text-[11px] font-semibold ${theme.textSub}`}>Period</span>
            <div className={`flex overflow-hidden rounded-lg border ${d ? "border-[#1e3052]" : "border-slate-300"}`}>
              {["AM", "NOON", "PM"].map((p) => (
                <button key={p} type="button" onClick={() => setPeriod(p)}
                  className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                    period === p ? "bg-blue-600 text-white"
                      : d ? "text-slate-300 hover:bg-[#1e3052]/60" : "text-slate-600 hover:bg-slate-100"
                  }`}>
                  {p}
                </button>
              ))}
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className={`text-[11px] font-semibold ${theme.textSub}`}>From</span>
            <select className={selectCls} value={fromMin ?? ""} onChange={(e) => setFromMin(Number(e.target.value))}>
              {availableTimes.map((t) => <option key={t} value={t}>{minutesToHHMM(t)}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className={`text-[11px] font-semibold ${theme.textSub}`}>To</span>
            <select className={selectCls} value={toMin ?? ""} onChange={(e) => setToMin(Number(e.target.value))}>
              {availableTimes.map((t) => <option key={t} value={t}>{minutesToHHMM(t)}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className={`text-[11px] font-semibold ${theme.textSub}`}>Type</span>
            <select className={selectCls} value={selectedType ?? ""}
              onChange={(e) => { setSelectedType(e.target.value); setPopulated(false); setCells({}); }}>
              {types.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>

          <div className="ml-auto flex items-end gap-2">
            <button
              type="button"
              onClick={handleStart}
              disabled={!nodes.length || fromMin == null}
              className={`rounded-lg px-4 py-2 text-sm font-semibold shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                populated && !iterateView ? theme.btn : btnGhost
              }`}
            >
              Start
            </button>
            <button
              type="button"
              onClick={handleIterate}
              disabled={!populated || fromMin == null || selectedKeys.length === 0}
              title={selectedKeys.length === 0 ? "Check at least one location to Iterate" : undefined}
              className={`rounded-lg px-4 py-2 text-sm font-semibold shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                populated && iterateView ? theme.btn : btnGhost
              }`}
            >
              Iterate
            </button>
            <button type="button" onClick={() => setShowClearConfirm(true)} disabled={!nodeKeys.length}
              className={`rounded-lg border px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${btnGhost}`}>
              Clear
            </button>
          </div>
        </div>

        <div className={`flex flex-wrap items-center gap-4 px-5 py-2 text-[11px] ${theme.textSub}`}>
          {iterateView ? (
            <>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500" /> positive
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-red-400" /> negative
              </span>
            </>
          ) : (
            <>
              <span className="flex items-center gap-1.5">
                <span className={`inline-block h-2.5 w-2.5 rounded-sm ${d ? "bg-emerald-700" : "bg-emerald-300"}`} /> match
              </span>
              <span className="flex items-center gap-1.5">
                <span className={`inline-block h-2.5 w-2.5 rounded-sm ${d ? "bg-amber-700" : "bg-amber-300"}`} /> ≤5% off
              </span>
              <span className="flex items-center gap-1.5">
                <span className={`inline-block h-2.5 w-2.5 rounded-sm ${d ? "bg-red-700" : "bg-red-300"}`} /> mismatch
              </span>
            </>
          )}
          {!iterateView && (
            <span className={`ml-auto ${theme.textMuted}`}>
              Left-drag empty area to pan · Ctrl + scroll to zoom
            </span>
          )}
        </div>

        <div className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden">
          <div
            ref={scrollRef}
            onMouseDownCapture={!iterateView ? handlePanMouseDownCapture : undefined}
            className={`min-h-0 flex-1 overflow-auto overscroll-contain px-5 py-5 ${
              !iterateView && populated ? panCursor : ""
            } ${isPanning ? "select-none" : ""}`}
          >
            {!nodes.length ? (
              <p className={`text-sm ${theme.textSub}`}>
                No locations found for the selected type. Upload manual-count CSVs and run DB Check first.
              </p>
            ) : !populated ? (
              <p className={`text-sm ${theme.textSub}`}>
                Press <span className={`font-semibold ${theme.text}`}>Start</span> or{" "}
                <span className={`font-semibold ${theme.text}`}>Iterate</span> to load{" "}
                {nodes.length} location{nodes.length !== 1 ? "s" : ""} for{" "}
                <span className={`font-semibold ${theme.text}`}>{selectedType}</span>{" "}
                between {fromMin != null ? minutesToHHMM(fromMin) : "—"} and{" "}
                {toMin != null ? minutesToHHMM(toMin) : "—"}.
              </p>
            ) : iterateView ? (
              <IterateView
                iteratePairs={iteratePairs}
                hasSelection={selectedKeys.length > 0}
                theme={theme}
                d={d}
              />
            ) : (
              <div
                style={{
                  width: canvasSize.w * zoom,
                  height: canvasSize.h * zoom,
                  minWidth: zoom < 1 ? "100%" : undefined,
                }}
              >
                <div
                  style={{
                    position: "relative",
                    width: canvasSize.w,
                    height: canvasSize.h,
                    transform: `scale(${zoom})`,
                    transformOrigin: "0 0",
                  }}
                >
                  {dragState && (
                    <div
                      style={{
                        position: "absolute",
                        left: PAD + dragState.snapCol * layout.cellW,
                        top: PAD + dragState.snapRow * layout.cellH,
                        width: NODE_W,
                        height: NODE_H,
                        border: `2px dashed ${d ? "#6366f1" : "#818cf8"}`,
                        borderRadius: 12,
                        opacity: 0.55,
                        pointerEvents: "none",
                      }}
                    />
                  )}

                  {nodeKeys.map((key) => {
                    const pos = positions[key] || { col: 0, row: 0 };
                    const isDragging = dragState?.key === key;
                    const left = isDragging
                      ? PAD + dragState.startCol * layout.cellW + dragState.dx / zoom
                      : PAD + pos.col * layout.cellW;
                    const top = isDragging
                      ? PAD + dragState.startRow * layout.cellH + dragState.dy / zoom
                      : PAD + pos.row * layout.cellH;
                    return (
                      <div
                        key={key}
                        style={{
                          position: "absolute", left, top,
                          zIndex: isDragging ? 50 : 1,
                          transition: isDragging ? "none" : "left 0.12s, top 0.12s",
                        }}
                      >
                        <FlowNode
                          label={labels[key] ?? key}
                          values={cells[key] || emptyCells(nodeSlots[key] || [])}
                          visibleSlots={nodeSlots[key] || []}
                          onLabelChange={(v) => updateLabel(key, v)}
                          onChange={(mv, val) => updateCell(key, mv, val)}
                          theme={theme}
                          d={d}
                          isDragging={isDragging}
                          checked={selectedSet.has(key)}
                          onCheckedChange={(on) => toggleNodeSelection(key, on)}
                          onMouseDown={(e) => handleMouseDown(key, e)}
                        />
                      </div>
                    );
                  })}

                  {layout.badges.map((badge) => (
                    <div
                      key={badge.id}
                      style={{
                        position: "absolute",
                        left: PAD + badge.x,
                        top: PAD + badge.y,
                        transform: "translate(-50%, -50%)",
                        zIndex: 10,
                        pointerEvents: "none",
                      }}
                    >
                      <span className={`whitespace-nowrap rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold shadow-sm ${badgeCls(badge.result.tone, d)}`}>
                        {badge.result.text}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {populated && nodes.length > 0 && !iterateView && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-end p-4">
              <FlowZoomControl zoom={zoom} onZoomChange={applyZoom} d={d} />
            </div>
          )}
        </div>
      </div>

      {showClearConfirm && (
        <ClearConfirmModal
          d={d}
          theme={theme}
          onCancel={() => setShowClearConfirm(false)}
          onConfirm={() => {
            setShowClearConfirm(false);
            clearAll();
          }}
        />
      )}
    </div>
  );
}
