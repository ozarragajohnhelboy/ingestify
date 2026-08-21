import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import BtFlowCompareMap, { FlowCompareHelp } from "./BtFlowCompareMap.jsx";
import { BtFlowMapToolbar } from "./BtFlowMapToolbar.jsx";
import { fetchAllFlowState, saveAllFlowState } from "../api/ops.js";
import { buildAllFlowStatePayload, hydrateAllFlowState, iteratePairAdjKey } from "../lib/allFlowState.js";
import { sanitizeSignedDigitsInput } from "../lib/textChars.js";
import {
  activePeriodsForRange,
  bearingDeg,
  collectFlowCompareTypes,
  detectFlowType,
  expandFlowMovementAllowlist,
  FLOW_COMPARE_PERIOD_OPTIONS,
  isAutoFlowPinLabel,
  isFlowCompareSkipType,
  intervalMinutes,
  iterateAdjDif,
  iterateLocHeader,
  locationLabel,
  mergeFlowFiles,
  minutesToHHMM,
  newMapPinId,
  normalizeLocIndex,
  PERIOD_DEFAULTS,
  recyclePinCode,
  remapSelectedFlowTypes,
  resolveAllFilesForPin,
  resolveFilesForPin,
  snapPeriodToAvailableTimes,
  takeNextPinCode,
  extractLocIndexesFromFiles,
  isPointInScopeRadius,
  movementInFlowAllowlist,
} from "../lib/flowCompareCore.js";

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

const PEDS_MOVEMENT_RE = /^(?:D(?:NE|NW|SE|SW)|[NSEW]\d*)(?:NB|SB|EB|WB)$/i;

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

function parseCount(raw) {
  if (raw === "null" || raw === "" || raw == null) return null;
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
    let hasNull = false;
    const values = file?.series?.[mv]?.values || [];
    intervals.forEach((iv, i) => {
      const mins = intervalMinutes(iv);
      if (mins != null && mins >= fromMin && mins <= toMin) {
        const v = values[i];
        if (v === null) {
          hasNull = true;
          return;
        }
        if (v === undefined) return;
        sum += Number(v);
      }
    });
    totals[key] = hasNull ? null : sum;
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
  const allow = expandFlowMovementAllowlist(movements);
  let sum = 0;
  for (const key of Object.keys(totals || {})) {
    if (!movementInFlowAllowlist(key, allow)) continue;
    const t = totals[key];
    if (t === null) return null;
    sum += t;
  }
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
    const v = flowValueForSlot(totals, slotKey);
    values[slotKey] = v === null ? "null" : String(v);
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
  const present = [...(file?.movements || [])].map((m) => String(m).trim().toUpperCase());
  return FLOW_SLOT_ORDER.filter((k) => {
    const allow = expandFlowMovementAllowlist(movementsForSlot(k));
    return present.some((mv) => allow.has(mv));
  });
}

function emptyCells(slots) {
  const c = {};
  slots.forEach((k) => { c[k] = ""; });
  return c;
}

/* ─── Iterate helpers ───────────────────────────────────────────────── */
/**
 * Shared-edge slot pairs: L-column vs T-column. Titles follow travel
 * direction on the link (same swap as NB/SB — through is the named bound).
 * Horizontal (A west, B east):
 *   EB = ET(A) vs WT(B)
 *   WB = EL(A) vs WL(B)
 * Vertical (A north, B south):
 *   NB = ST(A) vs NT(B)
 *   SB = SL(A) vs NL(B)
 */
const H_ITER_SECTIONS = [
  { title: "EB", slotA: "ET", slotB: "WT" },
  { title: "WB", slotA: "EL", slotB: "WL" },
];
const V_ITER_SECTIONS = [
  { title: "NB", slotA: "ST", slotB: "NT" },
  { title: "SB", slotA: "SL", slotB: "NL" },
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
    const raw = file?.series?.[mv]?.values?.[idx];
    counts[key] = raw === null ? null : Number(raw ?? 0);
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
  if (raw === "null" || raw === "" || raw == null) return null;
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
function IterateSection({ title, slotA, slotB, rows, labelA, labelB, locCodeA, locCodeB, theme, d }) {
  const [adj, setAdj] = useState({});
  if (!rows.length) return null;

  const headA = iterateLocHeader(locCodeA, labelA);
  const headB = iterateLocHeader(locCodeB, labelB);

  const thCls = `border px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide ${
    d ? "border-[#1e3052] bg-[#0d1a2e] text-slate-300" : "border-slate-200 bg-slate-50 text-slate-600"
  }`;
  const thLeft = `${thCls} text-left whitespace-nowrap`;
  const thLoc = `${thCls} min-w-[5.5rem] whitespace-nowrap`;
  const tdCls = `border px-4 py-2 text-right font-mono text-sm tabular-nums ${
    d ? "border-[#1e3052] text-slate-200" : "border-slate-200 text-slate-800"
  }`;
  const tdTime = `border px-4 py-2 font-mono text-sm whitespace-nowrap ${
    d ? "border-[#1e3052] text-slate-400" : "border-slate-200 text-slate-600"
  }`;
  const tdTotal = `border px-4 py-2.5 text-right font-mono text-sm font-bold tabular-nums ${
    d ? "border-[#1e3052] bg-[#0d1a2e] text-blue-300" : "border-slate-200 bg-blue-50 text-blue-800"
  }`;
  const inputCls = `w-14 rounded border bg-transparent px-1 py-0.5 text-right font-mono text-sm tabular-nums outline-none ${
    d ? "border-[#1e3052] text-slate-100 focus:border-blue-500" : "border-slate-300 text-slate-800 focus:border-blue-500"
  }`;

  const setLoc = (rowKey, side, raw) => {
    setAdj((prev) => ({ ...prev, [`${rowKey}:${side}`]: sanitizeSignedDigitsInput(raw) }));
  };
  const locVal = (rowKey, side) => {
    const raw = adj[`${rowKey}:${side}`];
    if (raw === "" || raw == null) return 0;
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  };

  let totalDif = 0;
  let totalAdj = 0;

  return (
    <div className="overflow-x-auto rounded-lg shadow-sm">
      <table className={`w-full min-w-[32rem] border-collapse text-sm ${d ? "border border-[#1e3052]" : "border border-slate-200"}`}>
        <thead>
          <tr>
            <th className={thLeft}>Time</th>
            <th className={`${thCls} whitespace-nowrap`}>{title} Dif</th>
            <th className={`${thCls} whitespace-nowrap`}>Adj Dif</th>
            <th className={thLoc}>{headA}</th>
            <th className={thLoc}>{headB}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const a = r.aVals[slotA];
            const b = r.bVals[slotB];
            const dif = a == null || b == null ? null : b - a;
            const adjA = locVal(r.label, "a");
            const adjB = locVal(r.label, "b");
            const adjDif = dif == null ? null : iterateAdjDif(title, dif, adjA, adjB);
            if (dif != null) totalDif += dif;
            if (adjDif != null) totalAdj += adjDif;
            const toneCls = (v) => (v == null
              ? (d ? "text-slate-500" : "text-slate-400")
              : v === 0
                ? (d ? "text-slate-500" : "text-slate-400")
                : v > 0 ? "text-emerald-500" : "text-red-400");
            const fmt = (v) => (v == null ? "null" : v);
            return (
              <tr
                key={r.label}
                className={`transition-colors ${
                  d ? "odd:bg-[#0a1525]/40 hover:bg-[#132445]" : "odd:bg-slate-50/70 hover:bg-blue-50/60"
                }`}
              >
                <td className={tdTime}>{minutesToHHMM(intervalMinutes(r.label))}</td>
                <td className={`${tdCls} ${toneCls(dif)}`}>{fmt(dif)}</td>
                <td className={`${tdCls} ${toneCls(adjDif)}`}>{fmt(adjDif)}</td>
                <td className={tdCls}>
                  <input
                    type="text"
                    inputMode="numeric"
                    className={inputCls}
                    value={adj[`${r.label}:a`] ?? "0"}
                    onChange={(e) => setLoc(r.label, "a", e.target.value)}
                    aria-label={`${headA} adjust ${r.label}`}
                    title="Manual adjust (macro Loc column) — starts at 0"
                  />
                </td>
                <td className={tdCls}>
                  <input
                    type="text"
                    inputMode="numeric"
                    className={inputCls}
                    value={adj[`${r.label}:b`] ?? "0"}
                    onChange={(e) => setLoc(r.label, "b", e.target.value)}
                    aria-label={`${headB} adjust ${r.label}`}
                    title="Manual adjust (macro Loc column) — starts at 0"
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td className={`${tdTotal} text-left`}></td>
            <td className={`${tdTotal} ${totalDif === 0 ? (d ? "text-slate-500" : "text-slate-400") : totalDif > 0 ? "text-emerald-500" : "text-red-400"}`}>{totalDif}</td>
            <td className={`${tdTotal} ${totalAdj === 0 ? (d ? "text-slate-500" : "text-slate-400") : totalAdj > 0 ? "text-emerald-500" : "text-red-400"}`}>{totalAdj}</td>
            <td className={tdTotal} />
            <td className={tdTotal} />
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
        Check two or more locations, then open Iterate.
      </p>
    );
  }
  if (!iteratePairs.length) {
    return (
      <p className={`text-sm ${theme.textSub}`}>
        No iterate pairs yet. Check pins that have matching flow data for the selected types.
      </p>
    );
  }
  return (
    <div className="space-y-8">
      {iteratePairs.map((pair, i) => (
        <div
          key={i}
          className={`overflow-hidden rounded-xl border shadow-sm transition-shadow hover:shadow-md ${d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-white"}`}
        >
          <div className={`flex flex-wrap items-center gap-2 border-b px-5 py-3.5 ${d ? "border-[#1e3052] bg-[#0d1a2e]/60" : "border-slate-100 bg-slate-50/70"}`}>
            <span className={`text-sm font-bold ${theme.text}`}>{pair.labelA}</span>
            <span className={`text-sm ${d ? "text-slate-500" : "text-slate-400"}`}>↔</span>
            <span className={`text-sm font-bold ${theme.text}`}>{pair.labelB}</span>
            <span className={`ml-2 rounded-full px-3 py-1 text-xs font-semibold shadow-sm ${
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
                  locCodeA={pair.locCodeA}
                  locCodeB={pair.locCodeB}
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
              Clear all pins?
            </h2>
            <p className={`mt-2 text-sm leading-relaxed ${theme.textSub}`}>
              This removes every pin from the map. Period, type, and time settings stay as they are. You can restore the pins with Undo right after clearing.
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


/* ─── Modal ─────────────────────────────────────────────────────────── */
export function BtFlowCompareModal({ open, onClose, result, projectId, theme, d, variant = "modal" }) {
  const isPage = variant === "page";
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

  const types = useMemo(() => collectFlowCompareTypes(files), [files]);

  /** One or more vehicle Types checked at once — values from checked Types add together. */
  const [selectedTypes, setSelectedTypes] = useState([]);
  const [activePeriods, setActivePeriods] = useState(["AM"]);
  const [fromMin, setFromMin] = useState(null);
  const [toMin, setToMin] = useState(null);
  const [cells, setCells] = useState({});
  const [labels, setLabels] = useState({});
  const [mapPins, setMapPins] = useState([]);
  const [nodeSlots, setNodeSlots] = useState({}); // { [key]: string[] }
  const [nodeKeys, setNodeKeys] = useState([]);
  const [pinNameEdits, setPinNameEdits] = useState({});
  /** Grid-map arrow layouts (SVG x/y/rotation), keyed by pin id — saved as arrows_by_pin_key. */
  const [pinGridArrowsById, setPinGridArrowsById] = useState({});
  /** Map rotation offset per pin for the grid panel. */
  const [gridHeadingOffsetByPinId, setGridHeadingOffsetByPinId] = useState({});
  /**
   * Legs with zero recorded volume that the user confirmed do exist, keyed by
   * pin id: { [pinId]: ["south", "east"] }. Zero volume alone cannot tell a
   * missing leg from an empty one, so the schematic shades it until confirmed.
   */
  const [confirmedLegsByPinId, setConfirmedLegsByPinId] = useState({});
  /** Imperative API from legs view (place / rotate / delete arrows). */
  const gridMapToolsRef = useRef(null);
  /** Main canvas: Google "map" first (pin before legs), or "legs". */
  const [viewMode, setViewMode] = useState("map");
  /** Iterate Loc adjusts: { "001|002": { EB: { "420": { a: "5", b: "0" } } } } */
  const [iterateAdjByPairKey, setIterateAdjByPairKey] = useState({});
  const [saveStatus, setSaveStatus] = useState(""); // "" | "saving" | "saved" | "error"
  const [hydratedFromDb, setHydratedFromDb] = useState(false);
  const [layoutReady, setLayoutReady] = useState(false);
  const skipNextSaveRef = useRef(true);
  const skipApplyPinDataRef = useRef(false);
  /** Allow persisting an empty pin list (explicit Clear) without the open-race wipe. */
  const allowEmptySaveRef = useRef(false);
  const saveTimerRef = useRef(null);
  const releasedPinCodesRef = useRef([]);
  const mapPinsRef = useRef([]);
  const locationScopeRef = useRef(null);

  const [selectedKeys, setSelectedKeys] = useState([]);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [mapSessionKey, setMapSessionKey] = useState(0);
  /** Undo stack: { type: 'clear', ...snapshot } | { type: 'move', pinId, lat, lng, inScope } */
  const undoStackRef = useRef([]);
  const [canUndo, setCanUndo] = useState(false);

  const syncCanUndo = useCallback(() => {
    setCanUndo(undoStackRef.current.length > 0);
  }, []);

  const pushUndo = useCallback((entry) => {
    undoStackRef.current = [...undoStackRef.current, entry];
    syncCanUndo();
  }, [syncCanUndo]);

  const clearUndoStack = useCallback(() => {
    undoStackRef.current = [];
    setCanUndo(false);
  }, []);

  useEffect(() => {
    mapPinsRef.current = mapPins;
  }, [mapPins]);

  // Derived: true as soon as any pin has matched a file (no separate setState needed)
  const populated = nodeKeys.length > 0;

  const fileForPinName = useCallback((name) => {
    const matches = resolveFilesForPin(name, selectedTypes, files);
    return mergeFlowFiles(matches);
  }, [files, selectedTypes]);

  const toggleNodeSelection = useCallback((key, on) => {
    setSelectedKeys((prev) => {
      if (on) return prev.includes(key) ? prev : [...prev, key];
      return prev.filter((k) => k !== key);
    });
  }, []);

  const clearPinFlowData = useCallback((pinId) => {
    setCells((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setNodeSlots((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setNodeKeys((prev) => prev.filter((key) => key !== pinId));
    toggleNodeSelection(pinId, false);
  }, [toggleNodeSelection]);

  const applyPinData = useCallback((pinId, name) => {
    const pin = mapPinsRef.current.find((p) => p.id === pinId);
    if (pin?.inScope === false) {
      clearPinFlowData(pinId);
      return;
    }
    if (fromMin == null || toMin == null) return;
    const file = fileForPinName(name);
    if (!file) {
      setNodeSlots((prev) => {
        const next = { ...prev };
        delete next[pinId];
        return next;
      });
      setCells((prev) => {
        const next = { ...prev };
        delete next[pinId];
        return next;
      });
      setNodeKeys((prev) => prev.filter((key) => key !== pinId));
      return;
    }
    const slots = visibleSlotsForFile(file);
    const computed = startSlotValues(file, fromMin, toMin);
    const cellData = emptyCells(slots);
    slots.forEach((slotKey) => {
      const v = computed[slotKey];
      cellData[slotKey] = v === "null" ? "null" : String(v ?? "0");
    });
    setNodeSlots((prev) => ({ ...prev, [pinId]: slots }));
    setCells((prev) => ({ ...prev, [pinId]: cellData }));
    setNodeKeys((prev) => (prev.includes(pinId) ? prev : [...prev, pinId]));
  }, [clearPinFlowData, fileForPinName, fromMin, toMin]);

  const syncReleasedPinCodes = useCallback((codes) => {
    releasedPinCodesRef.current = codes;
  }, []);

  const handleAddPin = useCallback((lat, lng, {
    inScope = true,
    code: preferredCode,
    locationKey = null,
  } = {}) => {
    const locKey = locationKey ? String(locationKey) : null;
    // Re-selecting the same dropdown location must not spawn another pin.
    if (locKey && mapPinsRef.current.some((pin) => pin.locationKey === locKey)) {
      return;
    }
    // Manual clicks can't stack on an existing pin, but location auto-pins are
    // keyed by location: 001 and 002 geocoded to the same spot each keep a pin.
    if (
      !locKey
      && mapPinsRef.current.some(
        (pin) => Math.abs(pin.lat - lat) < 1e-5 && Math.abs(pin.lng - lng) < 1e-5,
      )
    ) {
      return;
    }
    const id = newMapPinId();
    setLabels((prevLabels) => {
      const preferred = String(preferredCode || "").trim();
      let code;
      let remaining = releasedPinCodesRef.current;
      if (preferred) {
        code = /^\d+$/.test(preferred)
          ? String(parseInt(preferred, 10)).padStart(3, "0")
          : preferred;
        // Manual pin 002 + Location 002 must stay one pin.
        const codeTaken = Object.values(prevLabels).some(
          (existing) => normalizeLocIndex(existing) === normalizeLocIndex(code),
        );
        if (codeTaken) return prevLabels;
        remaining = remaining.filter((c) => c !== code);
        syncReleasedPinCodes(remaining);
      } else {
        const next = takeNextPinCode(prevLabels, releasedPinCodesRef.current);
        code = next.code;
        remaining = next.remaining;
        syncReleasedPinCodes(remaining);
      }
      setMapPins((prev) => [
        ...prev,
        {
          id,
          lat,
          lng,
          inScope: inScope !== false,
          locationKey: locKey,
          locIndex: code,
        },
      ]);
      return { ...prevLabels, [id]: code };
    });
  }, [syncReleasedPinCodes]);

  const handleScopeUpdated = useCallback((scope) => {
    locationScopeRef.current = scope;
    setMapPins((prev) => {
      let changed = false;
      const next = prev.map((pin) => {
        const inScope = !scope
          || isPointInScopeRadius(pin.lat, pin.lng, scope.center, scope.radiusMeters);
        if (pin.inScope !== inScope) changed = true;
        return pin.inScope === inScope ? pin : { ...pin, inScope };
      });
      return changed ? next : prev;
    });
  }, []);

  useEffect(() => {
    mapPins.forEach((pin) => {
      if (pin.inScope === false) clearPinFlowData(pin.id);
    });
  }, [mapPins, clearPinFlowData]);

  const handleRemovePin = useCallback((pinId) => {
    const code = labels[pinId];
    if (code) {
      syncReleasedPinCodes(recyclePinCode(releasedPinCodesRef.current, code));
    }
    setMapPins((prev) => prev.filter((pin) => pin.id !== pinId));
    setCells((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setNodeSlots((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setNodeKeys((prev) => prev.filter((key) => key !== pinId));
    setLabels((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setPinNameEdits((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setPinGridArrowsById((prev) => {
      if (!(pinId in prev)) return prev;
      const next = { ...prev };
      delete next[pinId];
      return next;
    });
    setGridHeadingOffsetByPinId((prev) => {
      if (!(pinId in prev)) return prev;
      const next = { ...prev };
      delete next[pinId];
      return next;
    });
    setConfirmedLegsByPinId((prev) => {
      if (!(pinId in prev)) return prev;
      const next = { ...prev };
      delete next[pinId];
      return next;
    });
    toggleNodeSelection(pinId, false);
  }, [labels, syncReleasedPinCodes, toggleNodeSelection]);

  const handlePinNameChange = useCallback((pinId, name, commit = false) => {
    setPinNameEdits((prev) => ({ ...prev, [pinId]: name }));
    if (commit) applyPinData(pinId, name.trim());
  }, [applyPinData]);

  // Reset only when the All Flow window actually opens — not when `types`
  // arrives later (that was wiping a just-hydrated layout and re-iterating pins).
  const sessionOpenRef = useRef(false);
  useEffect(() => {
    if (!open) {
      sessionOpenRef.current = false;
      return;
    }
    if (sessionOpenRef.current) return;
    sessionOpenRef.current = true;
    setMapSessionKey((k) => k + 1);
    setCells({}); setLabels({}); setMapPins([]);
    setNodeSlots({});
    setNodeKeys([]); setSelectedKeys([]);
    setPinNameEdits({});
    setPinGridArrowsById({});
    setGridHeadingOffsetByPinId({});
    setConfirmedLegsByPinId({});
    setIterateAdjByPairKey({});
    setHydratedFromDb(false);
    setLayoutReady(!projectId);
    setSaveStatus("");
    skipNextSaveRef.current = true;
    skipApplyPinDataRef.current = false;
    allowEmptySaveRef.current = false;
    syncReleasedPinCodes([]);
    locationScopeRef.current = null;
    clearUndoStack();
    setShowClearConfirm(false);
    setActivePeriods(["AM"]);
    setFromMin(null);
    setToMin(null);
    setSelectedTypes([]);
  }, [open, projectId, types, syncReleasedPinCodes, clearUndoStack]);

  // Keep Flow Type checkboxes aligned with uploaded CSV types without resetting layout.
  // Remap by canonical key so hydrated "Car" becomes preferred "Cars".
  useEffect(() => {
    if (!open || !types.length) return;
    setSelectedTypes((prev) => remapSelectedFlowTypes(prev, types));
  }, [open, types]);

  // Load saved All Flow layout once the session opens (project-scoped).
  useEffect(() => {
    if (!open || !projectId) return undefined;
    const ac = new AbortController();
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchAllFlowState(projectId, ac.signal);
        if (cancelled) return;
        const hydrated = hydrateAllFlowState(res?.state);
        if (!hydrated) {
          setHydratedFromDb(false);
          setLayoutReady(true);
          skipNextSaveRef.current = false;
          return;
        }
        skipNextSaveRef.current = true;
        // Keep CSV reload from overwriting saved slot / arrow badge edits.
        skipApplyPinDataRef.current = true;
        setMapPins(
          (hydrated.mapPins || []).map((p) => ({
            ...p,
            locIndex: p.locIndex ?? hydrated.labels?.[p.id] ?? p.locationKey ?? null,
          })),
        );
        setLabels(hydrated.labels);
        setPinNameEdits(hydrated.pinNameEdits);
        setCells(hydrated.cells);
        setNodeSlots(hydrated.nodeSlots);
        setNodeKeys(hydrated.nodeKeys);
        setPinGridArrowsById(hydrated.pinGridArrowsById || {});
        setIterateAdjByPairKey(hydrated.iterateAdjByPairKey || {});
        // Do NOT select every pin — that auto-filled Iterate for the whole corridor.
        const savedSel = Array.isArray(hydrated.ui?.selected_pin_keys)
          ? hydrated.ui.selected_pin_keys.map((k) => String(k || "").trim()).filter(Boolean)
          : [];
        if (savedSel.length) {
          const keyToId = new Map();
          hydrated.mapPins.forEach((p) => {
            const code = normalizeLocIndex(hydrated.labels[p.id] || p.locationKey || "");
            if (code) keyToId.set(code, p.id);
          });
          setSelectedKeys(
            savedSel
              .map((k) => keyToId.get(normalizeLocIndex(k) || String(k || "").trim()))
              .filter(Boolean),
          );
        } else {
          setSelectedKeys([]);
        }
        syncReleasedPinCodes([]);
        if (hydrated.ui?.selected_types && Array.isArray(hydrated.ui.selected_types)) {
          const remapped = remapSelectedFlowTypes(hydrated.ui.selected_types, types);
          if (remapped.length) setSelectedTypes(remapped);
          else if (hydrated.ui.selected_types.length && !types.length) {
            setSelectedTypes(hydrated.ui.selected_types);
          }
        }
        if (Number.isFinite(hydrated.ui?.from_min) && Number.isFinite(hydrated.ui?.to_min)) {
          setFromMin(hydrated.ui.from_min);
          setToMin(hydrated.ui.to_min);
        }
        if (Array.isArray(hydrated.ui?.active_periods) && hydrated.ui.active_periods.length) {
          setActivePeriods(hydrated.ui.active_periods);
        }
        const savedHeadings = hydrated.ui?.grid_heading_offset_by_pin_key;
        if (savedHeadings && typeof savedHeadings === "object") {
          const byId = {};
          hydrated.mapPins.forEach((p) => {
            const code = normalizeLocIndex(hydrated.labels[p.id] || p.locationKey || "");
            if (code && Number.isFinite(Number(savedHeadings[code]))) {
              byId[p.id] = Number(savedHeadings[code]);
            }
          });
          setGridHeadingOffsetByPinId(byId);
        } else {
          setGridHeadingOffsetByPinId({});
        }
        const savedLegs = hydrated.ui?.confirmed_legs_by_pin_key;
        if (savedLegs && typeof savedLegs === "object") {
          const byId = {};
          hydrated.mapPins.forEach((p) => {
            const code = normalizeLocIndex(hydrated.labels[p.id] || p.locationKey || "");
            const sides = code ? savedLegs[code] : null;
            if (Array.isArray(sides) && sides.length) {
              byId[p.id] = sides.map((s) => String(s || "").trim()).filter(Boolean);
            }
          });
          setConfirmedLegsByPinId(byId);
        } else {
          setConfirmedLegsByPinId({});
        }
        if (hydrated.ui?.view_mode === "map" || hydrated.ui?.view_mode === "legs") {
          setViewMode(hydrated.ui.view_mode);
        }
        setHydratedFromDb(true);
        setLayoutReady(true);
        setSaveStatus("saved");
        window.setTimeout(() => {
          skipNextSaveRef.current = false;
        }, 0);
      } catch (err) {
        if (cancelled || err?.name === "CanceledError" || err?.code === "ERR_CANCELED") return;
        setHydratedFromDb(false);
        setLayoutReady(true);
        skipNextSaveRef.current = false;
      }
    })();
    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [open, projectId, syncReleasedPinCodes]);

  const applyPeriodPreset = useCallback((nextPeriod) => {
    skipApplyPinDataRef.current = false;
    setActivePeriods([nextPeriod]);
    if (!availableTimes.length) return;
    if (nextPeriod === "WHOLE_DAY") {
      setFromMin(availableTimes[0]);
      setToMin(availableTimes[availableTimes.length - 1]);
      return;
    }
    const want = PERIOD_DEFAULTS[nextPeriod] || PERIOD_DEFAULTS.AM;
    const snapped = snapPeriodToAvailableTimes(want.from, want.to, availableTimes);
    setFromMin(snapped.from);
    setToMin(snapped.to);
  }, [availableTimes]);

  // Initial time window only — do not clear skipApplyPinDataRef (hydrate may be in flight).
  useEffect(() => {
    if (!availableTimes.length || fromMin != null) return;
    setActivePeriods((prev) => (prev?.length ? prev : ["AM"]));
    const want = PERIOD_DEFAULTS.AM;
    const snapped = snapPeriodToAvailableTimes(want.from, want.to, availableTimes);
    setFromMin(snapped.from);
    setToMin(snapped.to);
  }, [availableTimes, fromMin]);

  const syncActivePeriodsFromRange = useCallback((from, to) => {
    setActivePeriods(activePeriodsForRange(from, to, availableTimes));
  }, [availableTimes]);

  const handleFromMinChange = useCallback((value) => {
    skipApplyPinDataRef.current = false;
    const nextFrom = Number(value);
    let nextTo = toMin;
    if (nextTo == null || nextFrom >= nextTo) {
      nextTo = availableTimes.find((t) => t > nextFrom) ?? nextFrom;
    }
    setFromMin(nextFrom);
    if (nextTo !== toMin) setToMin(nextTo);
    syncActivePeriodsFromRange(nextFrom, nextTo);
  }, [availableTimes, syncActivePeriodsFromRange, toMin]);

  const handleToMinChange = useCallback((value) => {
    skipApplyPinDataRef.current = false;
    const nextTo = Number(value);
    if (fromMin != null && nextTo <= fromMin) return;
    setToMin(nextTo);
    syncActivePeriodsFromRange(fromMin ?? nextTo, nextTo);
  }, [syncActivePeriodsFromRange, fromMin]);

  const hasFlowCompareFiles = useMemo(() => {
    return files.some((f) => {
      if (!isFlowCompareFile(f)) return false;
      const t = detectFlowType(f.file_name);
      return Boolean(t) && !isFlowCompareSkipType(t);
    });
  }, [files]);

  const fileLocIndexes = useMemo(() => extractLocIndexesFromFiles(files), [files]);

  const pinMatchName = useCallback((pinId) => {
    const edited = pinNameEdits[pinId];
    if (edited != null && String(edited).trim() !== "") return String(edited).trim();
    return String(labels[pinId] || "").trim();
  }, [pinNameEdits, labels]);

  const reloadCellValues = useCallback((from, to) => {
    if (from == null || to == null) return;
    setCells((prev) => {
      const nc = { ...prev };
      nodeKeys.forEach((key) => {
        const code = String(labels[key] || "").trim();
        const file = fileForPinName(code || pinMatchName(key));
        const slots = nodeSlots[key] || [];
        if (!file) return;
        const computed = startSlotValues(file, from, to);
        const cellData = emptyCells(slots);
        slots.forEach((slotKey) => {
          const v = computed[slotKey];
          cellData[slotKey] = v === "null" ? "null" : String(v ?? "0");
        });
        nc[key] = cellData;
      });
      return nc;
    });
  }, [nodeKeys, nodeSlots, labels, pinMatchName, fileForPinName]);

  const handleTypeToggle = useCallback((type, on) => {
    skipApplyPinDataRef.current = false;
    setSelectedTypes((prev) => {
      if (on) return prev.includes(type) ? prev : [...prev, type];
      return prev.filter((t) => t !== type);
    });
    // Clear slot values only — keep map pins, codes, and edited names.
    setCells({});
    setNodeSlots({});
    setNodeKeys([]);
  }, []);

  // Load pin values once time window is ready or when pins / codes change
  useEffect(() => {
    if (fromMin == null || toMin == null || !mapPins.length) return;
    if (skipApplyPinDataRef.current) return;
    mapPins.forEach((pin) => {
      if (pin.inScope === false) return;
      const name = (labels[pin.id] || "").trim();
      if (name) applyPinData(pin.id, name);
    });
  }, [fromMin, toMin, mapPins, labels, applyPinData]);

  useEffect(() => {
    if (!mapPins.length) return;
    if (skipApplyPinDataRef.current) return;
    if (!selectedTypes.length) {
      // No Types checked → pins stay on the map, but with empty TMC values.
      setCells({});
      setNodeSlots({});
      setNodeKeys([]);
      return;
    }
    mapPins.forEach((pin) => {
      if (pin.inScope === false) return;
      const name = (labels[pin.id] || "").trim();
      if (name) applyPinData(pin.id, name);
    });
    // Re-apply slot data when checked Types change; pin lat/lng stay fixed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTypes.join("|")]);

  useEffect(() => {
    if (!populated || fromMin == null || toMin == null || !nodeKeys.length) return;
    if (skipApplyPinDataRef.current) return;
    reloadCellValues(fromMin, toMin);
  }, [fromMin, toMin, populated, nodeKeys.length, reloadCellValues]);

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

  const clearPinsOnly = () => {
    if (mapPins.length) {
      pushUndo({
        type: "clear",
        mapPins: mapPins.map((p) => ({ ...p })),
        cells: { ...cells },
        nodeSlots: { ...nodeSlots },
        nodeKeys: [...nodeKeys],
        labels: { ...labels },
        pinNameEdits: { ...pinNameEdits },
        selectedKeys: [...selectedKeys],
        releasedPinCodes: [...releasedPinCodesRef.current],
      });
    }
    allowEmptySaveRef.current = true;
    setHydratedFromDb(false);
    setMapPins([]);
    setCells({});
    setNodeSlots({});
    setNodeKeys([]);
    setLabels({});
    setPinNameEdits({});
    setPinGridArrowsById({});
    setGridHeadingOffsetByPinId({});
    setConfirmedLegsByPinId({});
    setIterateAdjByPairKey({});
    setSelectedKeys([]);
    syncReleasedPinCodes([]);
  };

  const pushPinMoveUndo = useCallback((pinId, from) => {
    if (!from) return;
    pushUndo({
      type: "move",
      pinId,
      lat: from.lat,
      lng: from.lng,
      inScope: from.inScope !== false,
    });
  }, [pushUndo]);

  const undoLast = useCallback(() => {
    const stack = undoStackRef.current;
    if (!stack.length) return;
    const entry = stack[stack.length - 1];
    undoStackRef.current = stack.slice(0, -1);
    syncCanUndo();

    if (entry.type === "clear") {
      setMapPins(entry.mapPins || []);
      setCells(entry.cells || {});
      setNodeSlots(entry.nodeSlots || {});
      setNodeKeys(entry.nodeKeys || []);
      setLabels(entry.labels || {});
      setPinNameEdits(entry.pinNameEdits || {});
      setSelectedKeys(entry.selectedKeys || []);
      syncReleasedPinCodes(entry.releasedPinCodes || []);
      return;
    }

    if (entry.type === "move") {
      setMapPins((prev) => prev.map((pin) => (
        pin.id === entry.pinId
          ? { ...pin, lat: entry.lat, lng: entry.lng, inScope: entry.inScope !== false }
          : pin
      )));
    }
  }, [syncCanUndo, syncReleasedPinCodes]);

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  // Always resolve files by loc code (001), not the display title — otherwise a
  // stale "… HT-001" edit breaks Cars matching and the info box falls back to
  // through-only All Flow slots.
  const pinFileMap = useMemo(() => {
    const map = {};
    mapPins.forEach((pin) => {
      const code = String(labels[pin.id] || "").trim();
      if (!code) return;
      const file = fileForPinName(code);
      if (file) map[pin.id] = file;
    });
    return map;
  }, [mapPins, labels, fileForPinName]);

  // Geometry ignores the Flow Type checkboxes — union of every vehicle CSV for
  // the loc code — so a quiet bike approach cannot collapse a real T-junction.
  const pinGeometryFileMap = useMemo(() => {
    const map = {};
    mapPins.forEach((pin) => {
      const code = String(labels[pin.id] || "").trim();
      if (!code) return;
      const file = mergeFlowFiles(resolveAllFilesForPin(code, files));
      if (file) map[pin.id] = file;
    });
    return map;
  }, [mapPins, labels, files]);

  const pinDisplayNames = useMemo(() => {
    const map = {};
    mapPins.forEach((pin) => {
      const file = pinFileMap[pin.id];
      const autoName = file && !String(file.file_name || "").includes(" + ")
        ? locationLabel(file.file_name)
        : (labels[pin.id] || "");
      const edited = pinNameEdits[pin.id];
      const editedTrim = edited != null ? String(edited).trim() : "";
      // Keep custom titles; refresh auto BT stems from the currently checked Type.
      if (editedTrim && !isAutoFlowPinLabel(editedTrim)) {
        map[pin.id] = editedTrim;
      } else {
        map[pin.id] = autoName;
      }
    });
    return map;
  }, [mapPins, pinFileMap, labels, pinNameEdits]);

  // When Flow Type checkboxes change, rewrite auto pin titles to the new file stem.
  useEffect(() => {
    if (!mapPins.length) return;
    setPinNameEdits((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const pin of mapPins) {
        const code = String(labels[pin.id] || "").trim();
        const file = code ? fileForPinName(code) : null;
        const autoName = file && !String(file.file_name || "").includes(" + ")
          ? locationLabel(file.file_name)
          : "";
        const cur = next[pin.id];
        const curTrim = cur != null ? String(cur).trim() : "";
        if (curTrim && !isAutoFlowPinLabel(curTrim)) continue;
        if (autoName) {
          if (curTrim !== autoName) {
            next[pin.id] = autoName;
            changed = true;
          }
        } else if (curTrim && isAutoFlowPinLabel(curTrim)) {
          delete next[pin.id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTypes.join("|"), mapPins, labels, fileForPinName]);

  // Debounced autosave whenever layout edits change.
  useEffect(() => {
    if (!open || !projectId) return undefined;
    if (skipNextSaveRef.current) return undefined;
    // Opening clears pins before KMZ auto-pin / hydrate finishes — never persist
    // that empty snapshot or reopen loses Exact Location pins.
    if (!mapPins.length && !allowEmptySaveRef.current) return undefined;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(async () => {
      if (!mapPins.length && !allowEmptySaveRef.current) return;
      const payload = buildAllFlowStatePayload({
        pins: mapPins,
        labels,
        pinDisplayNames,
        cells,
        nodeSlots,
        pinGridArrowsById,
        iterateAdjByPairKey,
        ui: {
          selected_types: selectedTypes,
          from_min: fromMin,
          to_min: toMin,
          active_periods: activePeriods,
          view_mode: viewMode === "map" ? "map" : "legs",
          selected_pin_keys: selectedKeys
            .map((id) => normalizeLocIndex(labels[id] || "") || String(labels[id] || "").trim())
            .filter(Boolean),
          grid_heading_offset_by_pin_key: Object.fromEntries(
            Object.entries(gridHeadingOffsetByPinId)
              .map(([id, off]) => {
                const code = normalizeLocIndex(labels[id] || "") || String(labels[id] || "").trim();
                return code && Number.isFinite(Number(off)) ? [code, Number(off)] : null;
              })
              .filter(Boolean),
          ),
          confirmed_legs_by_pin_key: Object.fromEntries(
            Object.entries(confirmedLegsByPinId)
              .map(([id, sides]) => {
                const code = normalizeLocIndex(labels[id] || "") || String(labels[id] || "").trim();
                const list = Array.isArray(sides) ? sides.filter(Boolean) : [];
                return code && list.length ? [code, list] : null;
              })
              .filter(Boolean),
          ),
        },
      });
      setSaveStatus("saving");
      try {
        await saveAllFlowState(projectId, payload);
        allowEmptySaveRef.current = false;
        setSaveStatus("saved");
      } catch {
        setSaveStatus("error");
      }
    }, 900);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [
    open,
    projectId,
    mapPins,
    labels,
    pinDisplayNames,
    cells,
    nodeSlots,
    pinGridArrowsById,
    gridHeadingOffsetByPinId,
    confirmedLegsByPinId,
    iterateAdjByPairKey,
    selectedTypes,
    selectedKeys,
    fromMin,
    toMin,
    activePeriods,
    viewMode,
  ]);

  const handleIterateLocChange = useCallback((pairKey, section, minutesKey, side, raw) => {
    const digits = sanitizeSignedDigitsInput(raw);
    setIterateAdjByPairKey((prev) => {
      const prevPair = prev[pairKey] || {};
      const prevSec = prevPair[section] || {};
      const prevRow = prevSec[minutesKey] || {};
      return {
        ...prev,
        [pairKey]: {
          ...prevPair,
          [section]: {
            ...prevSec,
            [minutesKey]: {
              ...prevRow,
              [side]: digits,
            },
          },
        },
      };
    });
  }, []);

  const iteratePairs = useMemo(() => {
    if (fromMin == null || toMin == null || selectedSet.size < 2) return [];

    const selectedPins = mapPins.filter(
      (pin) => selectedSet.has(pin.id) && pinFileMap[pin.id],
    );
    if (selectedPins.length < 2) return [];

    const pairs = [];
    const seen = new Set();

    // Every checked pair is compared — adjacency is preferred for axis, but not required.
    for (let i = 0; i < selectedPins.length; i++) {
      for (let j = i + 1; j < selectedPins.length; j++) {
        const a = selectedPins[i];
        const b = selectedPins[j];
        const pairKey = [a.id, b.id].sort().join("|");
        if (seen.has(pairKey)) continue;
        seen.add(pairKey);

        const br = bearingDeg(a, b);
        const eastish = br >= 45 && br < 135;
        const westish = br >= 225 && br < 315;
        const southish = br >= 135 && br < 225;
        const horizontal = eastish || westish
          || (!southish && Math.abs(a.lng - b.lng) >= Math.abs(a.lat - b.lat));

        let pinA;
        let pinB;
        let sections;
        if (horizontal) {
          pinA = a.lng <= b.lng ? a : b;
          pinB = a.lng <= b.lng ? b : a;
          sections = buildSectionRows(pinFileMap[pinA.id], pinFileMap[pinB.id], pinA.id, pinB.id, H_ITER_SECTIONS);
        } else {
          pinA = a.lat >= b.lat ? a : b;
          pinB = a.lat >= b.lat ? b : a;
          sections = buildSectionRows(pinFileMap[pinA.id], pinFileMap[pinB.id], pinA.id, pinB.id, V_ITER_SECTIONS);
        }

        const locCodeA = normalizeLocIndex(labels[pinA.id]) || pinMatchName(pinA.id);
        const locCodeB = normalizeLocIndex(labels[pinB.id]) || pinMatchName(pinB.id);
        pairs.push({
          labelA: pinDisplayNames[pinA.id] || pinMatchName(pinA.id) || pinA.id,
          labelB: pinDisplayNames[pinB.id] || pinMatchName(pinB.id) || pinB.id,
          locCodeA,
          locCodeB,
          adjPairKey: iteratePairAdjKey(locCodeA, locCodeB),
          sections,
        });
      }
    }

    return pairs;
  }, [mapPins, pinFileMap, pinDisplayNames, pinMatchName, labels, fromMin, toMin, buildSectionRows, selectedSet]);

  if (!open) return null;

  const selectCls = `w-full rounded-lg border px-2.5 py-1.5 text-xs ${theme.input} ${theme.inputFocus} focus:outline-none focus:ring-2`;
  const btnGhost = d
    ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60"
    : "border-slate-300 text-slate-600 hover:bg-slate-100";

  const labelCls = `text-[10px] font-bold uppercase tracking-wider ${theme.textSub}`;

  const sidebarFilters = (
    <>
      <div className="flex flex-col gap-1.5">
        <span className={labelCls}>Period</span>
        <div className={`flex flex-wrap overflow-hidden rounded-lg border shadow-sm ${d ? "border-[#1e3052]" : "border-slate-300"}`}>
          {FLOW_COMPARE_PERIOD_OPTIONS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPeriodPreset(p.id)}
              className={`flex-1 px-2 py-1.5 text-xs font-semibold transition-all ${
                activePeriods.includes(p.id)
                  ? "bg-blue-600 text-white shadow-inner"
                  : d ? "text-slate-300 hover:bg-[#1e3052]/60" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>From</span>
          <select className={`${selectCls} shadow-sm`} value={fromMin ?? ""} onChange={(e) => handleFromMinChange(e.target.value)}>
            {availableTimes
              .filter((t) => toMin == null || t < toMin)
              .map((t) => <option key={t} value={t}>{minutesToHHMM(t)}</option>)}
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>To</span>
          <select className={`${selectCls} shadow-sm`} value={toMin ?? ""} onChange={(e) => handleToMinChange(e.target.value)}>
            {availableTimes
              .filter((t) => fromMin == null || t > fromMin)
              .map((t) => <option key={t} value={t}>{minutesToHHMM(t)}</option>)}
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className={labelCls}>
          Flow Type{selectedTypes.length > 1 ? "s (added together)" : ""}
        </span>
        <div
          className={`grid grid-cols-2 gap-1.5 ${
            types.length >= 4
              ? `max-h-[6.5rem] overflow-y-auto overscroll-contain pr-1 rounded-lg border p-1.5 ${
                  d ? "border-[#1e3052]/80" : "border-slate-200"
                }`
              : ""
          }`}
        >
          {types.map((t) => {
            const checked = selectedTypes.includes(t);
            return (
              <label
                key={t}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-colors cursor-pointer ${
                  checked
                    ? d ? "border-blue-500/50 bg-blue-500/15 text-blue-200" : "border-blue-300 bg-blue-50 text-blue-700"
                    : d ? "border-[#1e3052] text-slate-400 hover:bg-[#1e3052]/40" : "border-slate-300 text-slate-500 hover:bg-slate-50"
                }`}
              >
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 shrink-0 rounded accent-blue-600"
                  checked={checked}
                  onChange={(e) => handleTypeToggle(t, e.target.checked)}
                />
                <span className="truncate">{t}</span>
              </label>
            );
          })}
          {!types.length ? (
            <span className={`col-span-2 text-xs ${theme.textSub}`}>No vehicle types found in the uploaded CSVs.</span>
          ) : null}
        </div>
      </div>
    </>
  );

  const shell = (
    <>
      <div className={`relative flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 shadow-sm ${theme.divider}`}>
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] rounded-t-2xl"
          style={{
            background: "linear-gradient(90deg, rgba(59,130,246,0.75), rgba(99,102,241,0.4) 45%, transparent 90%)",
          }}
          aria-hidden
        />
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base font-bold shadow-sm ${
              d ? "bg-blue-500/15 text-blue-300 ring-1 ring-inset ring-blue-500/30" : "bg-blue-50 text-blue-600 ring-1 ring-inset ring-blue-200"
            }`}
            aria-hidden
          >
            ⇄
          </span>
          <div className="min-w-0">
            <h2 className={`text-base font-bold tracking-tight ${theme.text}`}>Flow Comparison</h2>
            <p className={`mt-0.5 text-xs ${theme.textSub}`}>
              Project: <span className={`font-semibold ${theme.text}`}>{projectId || "—"}</span>
            </p>
          </div>
        </div>
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-20 flex -translate-y-1/2 justify-center px-40 max-md:static max-md:z-auto max-md:translate-y-0 max-md:justify-start max-md:px-0 max-md:order-3 max-md:w-full">
          <div className="pointer-events-auto">
            <BtFlowMapToolbar
              theme={theme}
              d={d}
              toolsApiRef={gridMapToolsRef}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
            />
          </div>
        </div>
        <div className="relative z-30 flex shrink-0 items-center gap-2">
          {projectId ? (
            <span
              className={`text-[11px] font-medium ${
                saveStatus === "error"
                  ? "text-red-500"
                  : saveStatus === "saving"
                    ? (d ? "text-slate-400" : "text-slate-500")
                    : saveStatus === "saved"
                      ? (d ? "text-emerald-400" : "text-emerald-600")
                      : (d ? "text-slate-500" : "text-slate-400")
              }`}
              title={hydratedFromDb ? "Loaded saved All Flow layout" : "Autosaves pin moves, names, and slot values"}
            >
              {saveStatus === "saving"
                ? "Saving…"
                : saveStatus === "saved"
                  ? "Saved"
                  : saveStatus === "error"
                    ? "Save failed"
                    : ""}
            </span>
          ) : null}
          <FlowCompareHelp theme={theme} d={d} viewMode={viewMode} />
          <button type="button" onClick={onClose}
            className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-all hover:shadow ${btnGhost}`}>
            {isPage ? "Close tab" : "Close"}
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {!hasFlowCompareFiles ? (
          <div className="flex flex-1 items-center justify-center px-5 py-10">
            <div className={`max-w-sm rounded-xl border px-5 py-6 text-center shadow-sm ${d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-slate-50"}`}>
              <p className={`text-sm font-semibold ${theme.text}`}>No locations found for Flow Compare</p>
              <p className={`mt-1 text-xs ${theme.textSub}`}>Upload manual-count CSVs and open Data Quality in Analytics first.</p>
            </div>
          </div>
        ) : !layoutReady ? (
          <div className="flex flex-1 items-center justify-center px-5 py-10">
            <p className={`text-sm ${theme.textSub}`}>Loading saved All Flow layout…</p>
          </div>
        ) : (
          <BtFlowCompareMap
            key={mapSessionKey}
            pins={mapPins}
            setPins={setMapPins}
            cells={cells}
            nodeSlots={nodeSlots}
            labels={labels}
            pinDisplayNames={pinDisplayNames}
            setLabels={setLabels}
            setCells={setCells}
            setNodeSlots={setNodeSlots}
            setNodeKeys={setNodeKeys}
            selectedKeys={selectedKeys}
            toggleNodeSelection={toggleNodeSelection}
            onAddPin={handleAddPin}
            onScopeUpdated={handleScopeUpdated}
            onRemovePin={handleRemovePin}
            onPinNameChange={handlePinNameChange}
            iteratePairs={iteratePairs}
            iterateAdjByPairKey={iterateAdjByPairKey}
            onIterateLocChange={handleIterateLocChange}
            onRequestClear={() => setShowClearConfirm(true)}
            canClear={mapPins.length > 0}
            onRequestUndo={undoLast}
            canUndo={canUndo}
            onPinMoveCommit={pushPinMoveUndo}
            projectId={projectId}
            fileLocIndexes={fileLocIndexes}
            fillViewport={isPage}
            sidebarFilters={sidebarFilters}
            pinFileMap={pinFileMap}
            pinGeometryFileMap={pinGeometryFileMap}
            flowTypeSelected={selectedTypes.length > 0}
            fromMin={fromMin}
            toMin={toMin}
            pinGridArrowsById={pinGridArrowsById}
            setPinGridArrowsById={setPinGridArrowsById}
            gridHeadingOffsetByPinId={gridHeadingOffsetByPinId}
            setGridHeadingOffsetByPinId={setGridHeadingOffsetByPinId}
            confirmedLegsByPinId={confirmedLegsByPinId}
            setConfirmedLegsByPinId={setConfirmedLegsByPinId}
            gridMapToolsRef={gridMapToolsRef}
            viewMode={viewMode}
            skipAutoPinAll={hydratedFromDb}
            theme={theme}
            d={d}
          />
        )}
      </div>

      {showClearConfirm && (
        <ClearConfirmModal
          d={d}
          theme={theme}
          onCancel={() => setShowClearConfirm(false)}
          onConfirm={() => {
            setShowClearConfirm(false);
            clearPinsOnly();
          }}
        />
      )}
    </>
  );

  if (isPage) {
    return (
      <div className={`flex h-screen w-screen flex-col overflow-hidden ${theme.bg}`}>
        {shell}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-hidden p-4 sm:p-6"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)" }}
    >
      <div
        className={`flex h-[92vh] w-full max-w-[1600px] flex-col overflow-hidden rounded-2xl border shadow-2xl ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        {shell}
      </div>
    </div>
  );
}
