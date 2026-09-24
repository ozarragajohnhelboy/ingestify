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
/** Most blank blocks kept between two locations that sit far apart on the map. */
export const GLOBAL_VIEW_MAX_GAP = 2;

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

function medianPositive(values) {
  const list = values.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (!list.length) return 0;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

function unionFind() {
  const parent = new Map();
  const find = (key) => {
    if (!parent.has(key)) parent.set(key, key);
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root);
    let walk = key;
    while (parent.get(walk) !== walk) {
      const next = parent.get(walk);
      parent.set(walk, root);
      walk = next;
    }
    return root;
  };
  return {
    find,
    join: (a, b) => {
      const rootA = find(a);
      const rootB = find(b);
      if (rootA !== rootB) parent.set(rootA, rootB);
    },
  };
}

/**
 * Tilt of the street lattice the locations sit on. A project surveyed along
 * roads that run diagonally is still a grid — it is only rotated — so folding
 * the north/south corridors onto the east/west axis and averaging the doubled
 * angle recovers that tilt. Undoing it is what makes the Global View read like
 * the Grid View sheet turned upright.
 */
function latticeAngle(edges, points) {
  let sumX = 0;
  let sumY = 0;
  for (const edge of edges) {
    const from = points.get(edge.a);
    const to = points.get(edge.b);
    if (!from || !to) continue;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-12) continue;
    const angle = Math.atan2(dy, dx) - (edge.dir === "v" ? Math.PI / 2 : 0);
    sumX += Math.cos(angle * 2) * length;
    sumY += Math.sin(angle * 2) * length;
  }
  if (!sumX && !sumY) return 0;
  return Math.atan2(sumY, sumX) / 2;
}

/** Typical spacing between neighbours, for projects with no corridors at all. */
function nearestNeighborSpan(points) {
  const list = [...points.values()];
  if (list.length < 2) return 0;
  const spans = [];
  for (let i = 0; i < list.length; i += 1) {
    let best = Infinity;
    for (let j = 0; j < list.length; j += 1) {
      if (i === j) continue;
      const distance = Math.hypot(list[j].x - list[i].x, list[j].y - list[i].y);
      if (distance > 0 && distance < best) best = distance;
    }
    if (Number.isFinite(best)) spans.push(best);
  }
  return medianPositive(spans);
}

/**
 * Lattice index per street. Streets keep their order and their spacing, but a
 * long empty run is capped at GLOBAL_VIEW_MAX_GAP blank blocks — far-apart
 * locations still read as connected across the gap without a huge blank sheet.
 * Boundaries listed in `separated` are forced at least one block apart.
 */
function axisIndexByGroup(valueByGroup, cell, separated = null) {
  const ordered = [...valueByGroup.entries()].sort(
    (a, b) => a[1] - b[1] || String(a[0]).localeCompare(String(b[0])),
  );
  const indexByGroup = new Map();
  let index = 0;
  let previous = null;
  for (const [group, value] of ordered) {
    if (previous) {
      const steps = cell > 0 ? Math.round((value - previous.value) / cell) : 1;
      const floor = separated?.has(`${previous.group}|${group}`) ? 1 : 0;
      index += Math.min(GLOBAL_VIEW_MAX_GAP + 1, Math.max(floor, steps));
    }
    indexByGroup.set(group, index);
    previous = { group, value };
  }
  return { indexByGroup, order: ordered.map(([group]) => group) };
}

/** Forces a blank block between two streets, and every street between them. */
function separateGroups(order, separated, groupA, groupB) {
  const from = order.indexOf(groupA);
  const to = order.indexOf(groupB);
  if (from < 0 || to < 0 || from === to) return false;
  let added = false;
  for (let i = Math.min(from, to); i < Math.max(from, to); i += 1) {
    const key = `${order[i]}|${order[i + 1]}`;
    if (separated.has(key)) continue;
    separated.add(key);
    added = true;
  }
  return added;
}

/**
 * Turns the street groups into row and column indices with no two locations on
 * one block. Two streets that sit closer together than one block would collapse
 * onto the same index and drop their locations on top of each other; the earlier
 * fix nudged the loser aside, which silently broke the alignment its connection
 * depends on. Pushing the two streets apart instead keeps every street whole, so
 * a WB/EB pair always shares its row and an NB/SB pair always shares its column.
 */
function resolveLatticeIndices(members, rowMeans, colMeans, cellY, cellX) {
  const rowSep = new Set();
  const colSep = new Set();
  let rows = axisIndexByGroup(rowMeans, cellY, rowSep);
  let cols = axisIndexByGroup(colMeans, cellX, colSep);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const holder = new Map();
    let pushed = false;
    for (const member of members) {
      const row = rows.indexByGroup.get(member.rowGroup);
      const col = cols.indexByGroup.get(member.colGroup);
      if (row == null || col == null) continue;
      const slot = `${row}|${col}`;
      const rival = holder.get(slot);
      if (!rival) {
        holder.set(slot, member);
        continue;
      }
      if (rival.colGroup !== member.colGroup) {
        pushed = separateGroups(cols.order, colSep, rival.colGroup, member.colGroup) || pushed;
      } else if (rival.rowGroup !== member.rowGroup) {
        pushed = separateGroups(rows.order, rowSep, rival.rowGroup, member.rowGroup) || pushed;
      }
    }
    if (!pushed) break;
    rows = axisIndexByGroup(rowMeans, cellY, rowSep);
    cols = axisIndexByGroup(colMeans, cellX, colSep);
  }
  return { rowIndex: rows.indexByGroup, colIndex: cols.indexByGroup };
}

/**
 * Places every location on the schematic lattice.
 *
 * The corridors already form a grid on the ground, just a rotated one, so the
 * tilt is measured and undone first. Each east/west corridor then becomes one
 * row and each north/south corridor one column, which keeps a WB/EB connection
 * horizontal and an NB/SB connection vertical while the whole sheet still looks
 * like the Grid View network stood upright.
 */
export function layoutGlobalViewCells(pins = [], labels = {}, horizontal = [], vertical = []) {
  const list = (pins || []).filter((pin) => pin?.id != null);
  if (!list.length) return [];

  const byId = new Map(list.map((pin) => [pinKey(pin.id), pin]));
  const codeOf = (pin) => pinLocCode(pin, labels);

  // Metric frame: x grows east, y grows south, so rows read north to south.
  const located = new Map();
  const geo = list.filter((pin) => finiteOrNull(pin.lat) != null && finiteOrNull(pin.lng) != null);
  if (geo.length) {
    const midLat = (geo.reduce((sum, pin) => sum + Number(pin.lat), 0) / geo.length) * (Math.PI / 180);
    const lngScale = Math.max(0.01, Math.cos(midLat));
    for (const pin of geo) {
      located.set(pinKey(pin.id), { x: Number(pin.lng) * lngScale, y: -Number(pin.lat) });
    }
  }

  const edges = [];
  const addEdge = (from, to, dir) => {
    const a = pinKey(from?.id);
    const b = pinKey(to?.id);
    if (!a || !b || a === b || !byId.has(a) || !byId.has(b)) return;
    edges.push({ a, b, dir });
  };
  for (const pair of horizontal || []) addEdge(pair?.west, pair?.east, "h");
  for (const pair of vertical || []) addEdge(pair?.north, pair?.south, "v");

  const alpha = -latticeAngle(edges, located);
  const cosA = Math.cos(alpha);
  const sinA = Math.sin(alpha);
  const upright = new Map();
  for (const [id, point] of located) {
    upright.set(id, {
      x: point.x * cosA - point.y * sinA,
      y: point.x * sinA + point.y * cosA,
    });
  }

  const rowOf = unionFind();
  const colOf = unionFind();
  const linkedAcross = new Set();
  const linkedAlong = new Set();
  for (const id of byId.keys()) {
    rowOf.find(id);
    colOf.find(id);
  }
  for (const edge of edges) {
    if (edge.dir === "h") {
      rowOf.join(edge.a, edge.b);
      linkedAcross.add(edge.a);
      linkedAcross.add(edge.b);
    } else {
      colOf.join(edge.a, edge.b);
      linkedAlong.add(edge.a);
      linkedAlong.add(edge.b);
    }
  }

  const acrossSpans = [];
  const alongSpans = [];
  for (const edge of edges) {
    const from = upright.get(edge.a);
    const to = upright.get(edge.b);
    if (!from || !to) continue;
    if (edge.dir === "h") acrossSpans.push(Math.abs(to.x - from.x));
    else alongSpans.push(Math.abs(to.y - from.y));
  }
  const fallbackCell = nearestNeighborSpan(upright);
  const cellX = medianPositive(acrossSpans) || medianPositive(alongSpans) || fallbackCell;
  const cellY = medianPositive(alongSpans) || medianPositive(acrossSpans) || fallbackCell;

  const groupMean = (union, pick) => {
    const totals = new Map();
    for (const id of byId.keys()) {
      const point = upright.get(id);
      if (!point) continue;
      const group = union.find(id);
      const entry = totals.get(group) || { sum: 0, count: 0 };
      entry.sum += pick(point);
      entry.count += 1;
      totals.set(group, entry);
    }
    const out = new Map();
    for (const [group, entry] of totals) out.set(group, entry.sum / entry.count);
    return out;
  };

  const members = [...byId.keys()]
    .filter((id) => upright.has(id))
    .map((id) => ({ id, rowGroup: rowOf.find(id), colGroup: colOf.find(id) }));
  const { rowIndex, colIndex } = resolveLatticeIndices(
    members,
    groupMean(rowOf, (point) => point.y),
    groupMean(colOf, (point) => point.x),
    cellY,
    cellX,
  );

  const ordered = [...byId.keys()].sort((a, b) => {
    const rowA = rowIndex.get(rowOf.find(a)) ?? Infinity;
    const rowB = rowIndex.get(rowOf.find(b)) ?? Infinity;
    if (rowA !== rowB) return rowA - rowB;
    const colA = colIndex.get(colOf.find(a)) ?? Infinity;
    const colB = colIndex.get(colOf.find(b)) ?? Infinity;
    if (colA !== colB) return colA - colB;
    return String(a).localeCompare(String(b));
  });

  const positions = new Map();
  const taken = new Set();
  const waiting = [];
  // Last resort. The street indices already keep separate streets on separate
  // lines, so this only fires when two locations share both a row street and a
  // column street — they sit on one intersection and one has to give.
  const freeCell = (id, row, col) => {
    if (!taken.has(`${row}|${col}`)) return { row, col };
    const moveRow = linkedAlong.has(id) && !linkedAcross.has(id);
    for (let step = 1; step <= GLOBAL_VIEW_GRID_SIZE * 2; step += 1) {
      for (const sign of [1, -1]) {
        const nextRow = moveRow ? row + step * sign : row;
        const nextCol = moveRow ? col : col + step * sign;
        if (!taken.has(`${nextRow}|${nextCol}`)) return { row: nextRow, col: nextCol };
      }
    }
    return { row, col };
  };

  for (const id of ordered) {
    const row = rowIndex.get(rowOf.find(id));
    const col = colIndex.get(colOf.find(id));
    if (row == null || col == null) {
      waiting.push(id);
      continue;
    }
    const spot = freeCell(id, row, col);
    positions.set(id, spot);
    taken.add(`${spot.row}|${spot.col}`);
  }

  // Locations with no map coordinates park under the sheet instead of stacking.
  let parkRow = positions.size
    ? Math.max(...[...positions.values()].map((spot) => spot.row)) + 2
    : 0;
  let parkCol = 0;
  for (const id of waiting) {
    while (taken.has(`${parkRow}|${parkCol}`)) {
      parkCol += 1;
      if (parkCol >= GLOBAL_VIEW_GRID_SIZE) {
        parkCol = 0;
        parkRow += 1;
      }
    }
    positions.set(id, { row: parkRow, col: parkCol });
    taken.add(`${parkRow}|${parkCol}`);
    parkCol += 1;
  }

  const spots = [...positions.values()];
  const minRow = spots.length ? Math.min(...spots.map((spot) => spot.row)) : 0;
  const minCol = spots.length ? Math.min(...spots.map((spot) => spot.col)) : 0;

  return list.map((pin) => {
    const id = pinKey(pin.id);
    const spot = positions.get(id) || { row: minRow, col: minCol };
    return {
      key: id,
      pinId: id,
      code: codeOf(pin),
      row: spot.row - minRow,
      col: spot.col - minCol,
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
  const cellByKey = new Map(cells.map((cell) => [cell.key, cell]));
  const links = [];
  const seen = new Set();
  const addLink = (aPin, bPin, direction) => {
    const a = pinKey(aPin?.id);
    const b = pinKey(bPin?.id);
    if (!cellKeys.has(a) || !cellKeys.has(b) || a === b) return;
    const key = `${direction}-${a}-${b}`;
    if (seen.has(key)) return;
    seen.add(key);
    const cellA = cellByKey.get(a);
    const cellB = cellByKey.get(b);
    links.push({
      key,
      direction,
      aCellKey: a,
      bCellKey: b,
      // False when the pair could not be seated side by side, so the schematic
      // can name the partner instead of pointing at whichever block is next to it.
      adjacent: direction === "h"
        ? cellA.row === cellB.row && cellB.col === cellA.col + 1
        : cellA.col === cellB.col && cellB.row === cellA.row + 1,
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

/**
 * Pixel placement for connection chips. Never uses the geometric midpoint —
 * that lands on a third location when one sits between the pair (050↔054
 * with 055 in the middle). Chips go in the gutter on the connection axis, or
 * in an empty box in the gap, then stack if several share the same slot.
 */
export function placeGlobalViewLinkChips(cells = [], links = [], {
  tileW = 172,
  tileH = 156,
  pitchX = 320,
  pitchY = 244,
} = {}) {
  const occupied = new Set((cells || []).map((cell) => `${cell.row}|${cell.col}`));
  const at = new Map((cells || []).map((cell) => [cell.key, cell]));
  const tileBox = (row, col) => ({
    left: col * pitchX,
    top: row * pitchY,
    right: col * pitchX + tileW,
    bottom: row * pitchY + tileH,
  });
  const hitsTile = (x, y) => {
    for (const cell of cells || []) {
      const box = tileBox(cell.row, cell.col);
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return true;
    }
    return false;
  };

  const slotFor = (link, a, b) => {
    if (link.direction === "v") {
      const col = a.col === b.col ? a.col : Math.min(a.col, b.col);
      const lo = Math.min(a.row, b.row);
      const hi = Math.max(a.row, b.row);
      if (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (mid !== lo && mid !== hi && !occupied.has(`${mid}|${col}`)) {
          return { kind: "empty", row: mid, col };
        }
        for (let row = lo + 1; row < hi; row += 1) {
          if (!occupied.has(`${row}|${col}`)) return { kind: "empty", row, col };
        }
      }
      return { kind: "vgutter", row: lo, col };
    }
    const row = a.row === b.row ? a.row : Math.min(a.row, b.row);
    const lo = Math.min(a.col, b.col);
    const hi = Math.max(a.col, b.col);
    if (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (mid !== lo && mid !== hi && !occupied.has(`${row}|${mid}`)) {
        return { kind: "empty", row, col: mid };
      }
      for (let col = lo + 1; col < hi; col += 1) {
        if (!occupied.has(`${row}|${col}`)) return { kind: "empty", row, col };
      }
    }
    return { kind: "hgutter", row, col: lo };
  };

  const pixelFor = (slot) => {
    if (slot.kind === "hgutter") {
      return {
        left: slot.col * pitchX + tileW + (pitchX - tileW) / 2,
        top: slot.row * pitchY + tileH / 2,
      };
    }
    if (slot.kind === "vgutter") {
      return {
        left: slot.col * pitchX + tileW / 2,
        top: slot.row * pitchY + tileH + (pitchY - tileH) / 2,
      };
    }
    return {
      left: slot.col * pitchX + tileW / 2,
      top: slot.row * pitchY + tileH / 2,
    };
  };

  const raw = [];
  for (const link of links || []) {
    const a = at.get(link.aCellKey);
    const b = at.get(link.bCellKey);
    if (!a || !b) continue;
    raw.push({
      link,
      slot: slotFor(link, a, b),
      arrow: link.direction === "v" ? "↕" : "↔",
    });
  }

  const groups = new Map();
  for (const item of raw) {
    const key = `${item.slot.kind}|${item.slot.row}|${item.slot.col}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const out = [];
  for (const group of groups.values()) {
    group.sort((left, right) => String(left.link.key).localeCompare(String(right.link.key)));
    const mid = (group.length - 1) / 2;
    for (let i = 0; i < group.length; i += 1) {
      const item = group[i];
      const pixel = pixelFor(item.slot);
      const stack = i - mid;
      const verticalLink = item.link.direction === "v";
      let left = verticalLink ? pixel.left + stack * 22 : pixel.left;
      let top = verticalLink ? pixel.top : pixel.top + stack * 20;
      if (hitsTile(left, top)) {
        // Last-resort nudge into the nearest gutter so a stack never covers a block.
        if (verticalLink) top = item.slot.row * pitchY + tileH + (pitchY - tileH) / 2;
        else left = item.slot.col * pitchX + tileW + (pitchX - tileW) / 2;
      }
      // An across connection names its partner, so the chip is much taller than
      // the gap it sits in and covers the block it points at. NB/SB moves up,
      // WB/EB moves left, but never onto a location block.
      if (item.link.adjacent === false) {
        const nudge = 80;
        const nextLeft = verticalLink ? left : left - nudge;
        const nextTop = verticalLink ? top - nudge : top;
        if (!hitsTile(nextLeft, nextTop)) {
          left = nextLeft;
          top = nextTop;
        }
      }
      out.push({
        key: item.link.key,
        left,
        top,
        arrow: item.arrow,
        link: item.link,
      });
    }
  }
  return out;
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
