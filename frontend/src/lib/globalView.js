/**
 * All Flow Global View (DEV-351).
 *
 * Pure helpers for the two tabs of the Global View modal:
 *  - Schematic: every location as an Excel-style block. Locations that share an
 *    east/west corridor sit side by side in one row (west on the left), with
 *    the comparison percentages between them. North/south corridors stack the
 *    rows. Rows run north to south.
 *  - Data: one comparison table per connection, flagged good or needs review.
 *
 * A block is a slot that holds a location. When the app pairs the wrong
 * locations, the user retypes a loc code on the block; that swaps which
 * location sits in the slot, so the counts and the percentages of every
 * connection touching it follow the correction.
 */

import { parseBtIntervalMs } from "./analyticsIntervalFilter.js";
import {
  H_COMPARE_PAIRS,
  PERIOD_DEFAULTS,
  V_COMPARE_PAIRS,
  comparisonBadgeBoundLabel,
  findCardinalNeighborPairs,
  flowCompare,
  intervalMinutes,
  minutesToHHMM,
  normalizeLocIndex,
  slotVisible,
  snapPeriodToAvailableTimes,
  startSlotValues,
} from "./flowCompareCore.js";
import { pinLocCode } from "./corridorOverrides.js";

export const GLOBAL_VIEW_GOOD = "good";
export const GLOBAL_VIEW_REVIEW = "review";

const BOUND_ORDER = { NB: 0, SB: 1, EB: 2, WB: 3 };

/** The schematic sheet is packed into this many columns (a 30×30 view). */
export const GLOBAL_VIEW_GRID_SIZE = 30;
const GROUP_GAP = 1;

/** Inclusive percentage band that still counts as good. ±6% and beyond is review. */
export const GLOBAL_VIEW_GOOD_PCT = 5;

/**
 * Flags one comparison. Good when both sides' percentages sit inside ±5.
 * ±6 or worse is review, and a missing count cannot be checked at all.
 */
export function globalViewStatusChipClass(status, dark) {
  if (status === GLOBAL_VIEW_GOOD) {
    return dark
      ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
      : "border-emerald-300 bg-emerald-50 text-emerald-800";
  }
  return dark
    ? "border-amber-500/50 bg-amber-500/15 text-amber-200"
    : "border-amber-300 bg-amber-50 text-amber-900";
}

export function globalViewStatusRowClass(status, dark) {
  if (status === GLOBAL_VIEW_GOOD) {
    return dark ? "bg-emerald-500/10 text-emerald-100" : "bg-emerald-50 text-emerald-900";
  }
  return dark ? "bg-amber-500/10 text-amber-100" : "bg-amber-50 text-amber-900";
}

export function globalViewStatusText(status) {
  return status === GLOBAL_VIEW_GOOD ? "Good" : "Review";
}

export function globalViewStatusForCmp(cmp) {
  const diff = cmp?.diff;
  if (diff == null) return GLOBAL_VIEW_REVIEW;
  const n = Number(diff);
  if (!Number.isFinite(n)) return GLOBAL_VIEW_REVIEW;
  const pcts = [cmp?.pctA, cmp?.pctB]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value));
  if (!pcts.length) return n === 0 ? GLOBAL_VIEW_GOOD : GLOBAL_VIEW_REVIEW;
  const worst = Math.max(...pcts.map((value) => Math.abs(value)));
  return worst <= GLOBAL_VIEW_GOOD_PCT ? GLOBAL_VIEW_GOOD : GLOBAL_VIEW_REVIEW;
}

function pinKey(id) {
  return String(id ?? "");
}

function pairKeyOf(aId, bId) {
  return [pinKey(aId), pinKey(bId)].sort().join("|");
}

function finiteOrNull(raw) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function streetsByPairKey(corridorPairs) {
  const out = new Map();
  for (const pair of corridorPairs || []) {
    const street = String(pair?.street || "").trim();
    if (!street || !pair?.a?.id || !pair?.b?.id) continue;
    out.set(pairKeyOf(pair.a.id, pair.b.id), street);
  }
  return out;
}

/**
 * Stitches locations by the corridor each leg actually uses. An east/west
 * connection sits in the next column. A north/south connection sits in the
 * next row, so the block under a location is that south connection. Each leg
 * keeps one partner, matching the grid-view dash lines.
 */
export function layoutGlobalViewCells(pins = [], labels = {}, horizontal = [], vertical = []) {
  const list = (pins || []).filter((pin) => pin?.id != null);
  if (!list.length) return [];

  const byId = new Map(list.map((pin) => [pinKey(pin.id), pin]));
  const codeOf = (pin) => pinLocCode(pin, labels);
  const lngOf = (pin) => finiteOrNull(pin?.lng);
  const latOf = (pin) => finiteOrNull(pin?.lat);

  const eastOf = new Map();
  const westOf = new Map();
  const southOf = new Map();
  const northOf = new Map();
  const link = (map, from, to) => {
    if (!from || !to || from === to || !byId.has(from) || !byId.has(to)) return;
    if (!map.has(from)) map.set(from, to);
  };
  for (const { west, east } of horizontal || []) {
    const w = pinKey(west?.id);
    const e = pinKey(east?.id);
    link(eastOf, w, e);
    link(westOf, e, w);
  }
  for (const { north, south } of vertical || []) {
    const n = pinKey(north?.id);
    const s = pinKey(south?.id);
    link(southOf, n, s);
    link(northOf, s, n);
  }

  const grow = (originId) => {
    const local = new Map();
    const at = new Map();
    const queue = [[originId, 0, 0]];
    local.set(originId, { row: 0, col: 0 });
    at.set("0|0", originId);
    while (queue.length) {
      const [id, row, col] = queue.shift();
      const steps = [
        [southOf.get(id), row + 1, col],
        [northOf.get(id), row - 1, col],
        [eastOf.get(id), row, col + 1],
        [westOf.get(id), row, col - 1],
      ];
      for (const [nextId, nextRow, nextCol] of steps) {
        if (!nextId || local.has(nextId)) continue;
        const key = `${nextRow}|${nextCol}`;
        if (at.has(key)) continue;
        local.set(nextId, { row: nextRow, col: nextCol });
        at.set(key, nextId);
        queue.push([nextId, nextRow, nextCol]);
      }
    }
    return local;
  };

  const unplaced = new Set(list.map((pin) => pinKey(pin.id)));
  const idsBySeed = [...unplaced].sort((a, b) => {
    const pinA = byId.get(a);
    const pinB = byId.get(b);
    const rootA = northOf.has(a) ? 1 : 0;
    const rootB = northOf.has(b) ? 1 : 0;
    if (rootA !== rootB) return rootA - rootB;
    const latA = latOf(pinA);
    const latB = latOf(pinB);
    if (latA !== latB) return (latB ?? -Infinity) - (latA ?? -Infinity);
    const lngA = lngOf(pinA);
    const lngB = lngOf(pinB);
    if (lngA !== lngB) return (lngA ?? Infinity) - (lngB ?? Infinity);
    return codeOf(pinA).localeCompare(codeOf(pinB));
  });

  const groups = [];
  for (const id of idsBySeed) {
    if (!unplaced.has(id)) continue;
    const local = grow(id);
    let minRow = Infinity;
    let minCol = Infinity;
    let maxRow = -Infinity;
    let maxCol = -Infinity;
    for (const pos of local.values()) {
      minRow = Math.min(minRow, pos.row);
      minCol = Math.min(minCol, pos.col);
      maxRow = Math.max(maxRow, pos.row);
      maxCol = Math.max(maxCol, pos.col);
    }
    const cells = new Map();
    for (const [pinId, pos] of local) {
      cells.set(pinId, { row: pos.row - minRow, col: pos.col - minCol });
      unplaced.delete(pinId);
    }
    groups.push({
      order: groups.length,
      cells,
      width: maxCol - minCol + 1,
      height: maxRow - minRow + 1,
    });
  }

  // Shelf-pack the connected groups into a sheet at most 30 columns wide, with
  // an empty lane between groups so unrelated blocks never look connected.
  groups.sort((a, b) => b.height - a.height || b.width - a.width || a.order - b.order);
  const positions = new Map();
  let x = 0;
  let y = 0;
  let shelfHeight = 0;
  for (const group of groups) {
    if (x > 0 && x + group.width > GLOBAL_VIEW_GRID_SIZE) {
      y += shelfHeight + GROUP_GAP;
      x = 0;
      shelfHeight = 0;
    }
    for (const [pinId, pos] of group.cells) {
      positions.set(pinId, { row: y + pos.row, col: x + pos.col });
    }
    x += group.width + GROUP_GAP;
    shelfHeight = Math.max(shelfHeight, group.height);
  }

  return list.map((pin) => {
    const id = pinKey(pin.id);
    const pos = positions.get(id) || { row: 0, col: 0 };
    return {
      key: id,
      pinId: id,
      code: codeOf(pin),
      row: pos.row,
      col: pos.col,
    };
  });
}

/**
 * Blocks packed into corridor rows, plus the corridor links between them.
 * Links are slot to slot, so a corrected slot keeps its connections and only
 * the compared counts change.
 */
export function buildGlobalViewLayout({
  pins = [],
  labels = {},
  corridorPairs = null,
} = {}) {
  const list = (pins || []).filter((pin) => pin?.id != null);
  const { horizontal, vertical } = findCardinalNeighborPairs(
    list,
    Array.isArray(corridorPairs) ? { pairs: corridorPairs } : {},
  );
  const cells = layoutGlobalViewCells(list, labels, horizontal, vertical);
  const cellKeys = new Set(cells.map((cell) => cell.key));
  const codeByPinId = {};
  const pinIdByCode = {};
  for (const pin of list) {
    const id = pinKey(pin.id);
    const code = pinLocCode(pin, labels);
    codeByPinId[id] = code;
    if (code) pinIdByCode[code] = id;
  }

  const streets = streetsByPairKey(corridorPairs);
  const links = [];
  const seen = new Set();
  const addLink = (aPin, bPin, direction) => {
    const a = pinKey(aPin?.id);
    const b = pinKey(bPin?.id);
    if (!cellKeys.has(a) || !cellKeys.has(b) || a === b) return;
    const key = `${direction}-${a}-${b}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({
      key,
      direction,
      aCellKey: a,
      bCellKey: b,
      street: streets.get(pairKeyOf(a, b)) || "",
    });
  };
  for (const { west, east } of horizontal) addLink(west, east, "h");
  for (const { north, south } of vertical) addLink(north, south, "v");

  return {
    cells,
    links,
    codeByPinId,
    pinIdByCode,
    rowCount: cells.length ? Math.max(...cells.map((cell) => cell.row)) + 1 : 0,
    colCount: cells.length ? Math.max(...cells.map((cell) => cell.col)) + 1 : 0,
  };
}

/** Every slot starts out holding the location the app put there. */
export function defaultGlobalViewAssignments(layout) {
  const out = {};
  for (const cell of layout?.cells || []) out[cell.key] = cell.pinId;
  return out;
}

/**
 * Puts the typed loc code on a slot. The location that used to be there moves
 * to wherever the typed one came from, so a single correction fixes both ends
 * of a swapped pair and no location drops off the sheet. Unknown or unchanged
 * codes return the assignments untouched.
 */
export function assignGlobalViewCode(assignments, cellKey, rawCode, pinIdByCode = {}) {
  const current = assignments || {};
  const key = String(cellKey || "");
  if (!key || !(key in current)) return current;
  const code = normalizeLocIndex(rawCode);
  if (!code) return current;
  const targetPinId = pinIdByCode?.[code];
  if (!targetPinId || targetPinId === current[key]) return current;
  const next = { ...current, [key]: targetPinId };
  for (const otherKey of Object.keys(current)) {
    if (otherKey !== key && current[otherKey] === targetPinId) {
      next[otherKey] = current[key];
    }
  }
  return next;
}

function sortByBound(entries) {
  return [...entries].sort((a, b) => (
    (BOUND_ORDER[a.bound] ?? 9) - (BOUND_ORDER[b.bound] ?? 9)
  ) || String(a.id).localeCompare(String(b.id)));
}

/**
 * Facing-slot comparisons for one connection, from the same In/Out values the
 * grid view shows: EB / WB across a corridor, NB / SB along one.
 */
export function globalViewComparisons(direction, aPinId, bPinId, cells = {}, nodeSlots = {}) {
  const a = pinKey(aPinId);
  const b = pinKey(bPinId);
  if (!a || !b || a === b) return [];
  const pairs = direction === "v" ? V_COMPARE_PAIRS : H_COMPARE_PAIRS;
  const slotsA = nodeSlots?.[a] || [];
  const slotsB = nodeSlots?.[b] || [];
  const valsA = cells?.[a] || {};
  const valsB = cells?.[b] || {};
  const out = [];
  for (const { aKey, bKey } of pairs) {
    if (!slotVisible(slotsA, aKey) || !slotVisible(slotsB, bKey)) continue;
    const cmp = flowCompare(valsA[aKey], valsB[bKey]);
    if (!cmp.text) continue;
    out.push({
      id: `${direction}-${a}-${b}-${aKey}-${bKey}`,
      bound: comparisonBadgeBoundLabel({ aSlot: aKey, bSlot: bKey }) || "",
      aSlot: aKey,
      bSlot: bKey,
      valA: valsA[aKey] ?? "",
      valB: valsB[bKey] ?? "",
      text: cmp.text,
      tone: cmp.tone,
      diff: cmp.diff,
      pctA: cmp.pctA,
      pctB: cmp.pctB,
      status: globalViewStatusForCmp(cmp),
    });
  }
  return sortByBound(out);
}

/**
 * Connections with their comparisons, for both the schematic percentages and
 * the data tables. Reads the slot assignments, so a corrected block changes
 * both tabs at once.
 */
export function buildGlobalViewLinks({
  layout = null,
  assignments = null,
  cells = {},
  nodeSlots = {},
} = {}) {
  if (!layout?.links?.length) return [];
  const assign = assignments || defaultGlobalViewAssignments(layout);
  const codeByPinId = layout.codeByPinId || {};
  const cellByKey = new Map((layout.cells || []).map((cell) => [cell.key, cell]));

  const out = layout.links.map((link) => {
    const aPinId = assign[link.aCellKey] || link.aCellKey;
    const bPinId = assign[link.bCellKey] || link.bCellKey;
    const comparisons = globalViewComparisons(link.direction, aPinId, bPinId, cells, nodeSlots);
    const reviewCount = comparisons.filter((c) => c.status === GLOBAL_VIEW_REVIEW).length;
    return {
      ...link,
      aPinId,
      bPinId,
      aCode: codeByPinId[aPinId] || "",
      bCode: codeByPinId[bPinId] || "",
      aCell: cellByKey.get(link.aCellKey) || null,
      bCell: cellByKey.get(link.bCellKey) || null,
      comparisons,
      reviewCount,
      // A connection with nothing to compare is not verified either.
      status: comparisons.length === 0 || reviewCount > 0 ? GLOBAL_VIEW_REVIEW : GLOBAL_VIEW_GOOD,
    };
  });
  out.sort((a, b) => String(a.aCode).localeCompare(String(b.aCode))
    || String(a.bCode).localeCompare(String(b.bCode))
    || a.key.localeCompare(b.key));
  return out;
}

const OPPOSITE_BOUND = { EB: "WB", WB: "EB", NB: "SB", SB: "NB" };

/**
 * Column labels for one stream. Loc A keeps the stream bound and Loc B is the
 * facing bound: EB → WB, WB → EB, NB → SB, SB → NB.
 */
export function globalViewStreamLabels(bound) {
  const boundA = String(bound || "").trim().toUpperCase();
  const boundB = OPPOSITE_BOUND[boundA] || "";
  return {
    boundA,
    boundB,
    title: boundA && boundB ? `${boundA} → ${boundB}` : (boundA || "—"),
  };
}

/** Minutes included by the AM / Noon / PM / Whole day control. */
export function globalViewPeriodWindow(pinFileMap = {}, periodId = "WHOLE_DAY") {
  const times = [];
  for (const file of Object.values(pinFileMap || {})) {
    for (const label of file?.intervals || []) {
      const mins = intervalMinutes(label);
      if (mins != null) times.push(mins);
    }
  }
  const available = [...new Set(times)].sort((a, b) => a - b);
  let from = available[0] ?? 0;
  let to = available[available.length - 1] ?? (24 * 60);
  const preset = PERIOD_DEFAULTS[periodId];
  if (preset && available.length) {
    const snapped = snapPeriodToAvailableTimes(preset.from, preset.to, available);
    from = snapped.from;
    to = snapped.to;
  }
  return { from, to };
}

function fileMinutes(file) {
  const out = new Set();
  for (const label of file?.intervals || []) {
    const mins = intervalMinutes(label);
    if (mins != null) out.add(mins);
  }
  return out;
}

/** One row per shared interval, using the same slots as the period total. */
export function globalViewIntervalRows(fileA, fileB, slotA, slotB, fromMin, toMin) {
  if (!fileA || !fileB || fromMin == null || toMin == null) return [];
  const inB = fileMinutes(fileB);
  const minutes = [...fileMinutes(fileA)]
    .filter((mins) => mins >= fromMin && mins <= toMin && inB.has(mins))
    .sort((a, b) => a - b);
  return minutes.map((mins) => {
    const valA = startSlotValues(fileA, mins, mins)?.[slotA];
    const valB = startSlotValues(fileB, mins, mins)?.[slotB];
    const cmp = flowCompare(valA, valB);
    return {
      key: String(mins),
      time: minutesToHHMM(mins),
      valA: valA ?? "",
      valB: valB ?? "",
      diff: cmp.diff,
      status: globalViewStatusForCmp(cmp),
    };
  });
}

/** Unique collection dates (M/D/YYYY) from the interval labels on the location files. */
export function globalViewCollectionDates(pinFileMap = {}) {
  const stamps = [];
  for (const file of Object.values(pinFileMap || {})) {
    for (const label of file?.intervals || []) {
      const ms = parseBtIntervalMs(label);
      if (!Number.isFinite(ms)) continue;
      const dt = new Date(ms);
      stamps.push(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
    }
  }
  return [...new Set(stamps)].sort((a, b) => a - b).map((ms) => {
    const dt = new Date(ms);
    return `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}/${dt.getUTCFullYear()}`;
  });
}

/** "9/12/2024" or "9/12/2024 – 9/14/2024" when the counts span more than one day. */
export function formatCollectionDateLabel(dates = []) {
  if (!dates.length) return "";
  if (dates.length === 1) return dates[0];
  return `${dates[0]} – ${dates[dates.length - 1]}`;
}

/**
 * In/Out slot totals for one period. Whole day sums every interval; AM, Noon,
 * and PM use the same windows as the All Flow period presets.
 */
export function globalViewCellsForPeriod(pinFileMap = {}, periodId = "WHOLE_DAY") {
  const { from, to } = globalViewPeriodWindow(pinFileMap, periodId);
  const cells = {};
  for (const [pinId, file] of Object.entries(pinFileMap || {})) {
    if (!file) continue;
    cells[pinId] = startSlotValues(file, from, to);
  }
  return cells;
}

/** Header counters for the modal (locations, connections, flagged rows). */
export function globalViewSummary(links = [], locationCount = 0) {
  const list = links || [];
  const review = list.filter((link) => link.status === GLOBAL_VIEW_REVIEW).length;
  const flaggedRows = list.reduce((sum, link) => sum + (link.reviewCount || 0), 0);
  return {
    locations: Number(locationCount) || 0,
    connections: list.length,
    good: list.length - review,
    review,
    flaggedRows,
  };
}
