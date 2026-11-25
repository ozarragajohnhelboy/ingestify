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
  PERIOD_DEFAULTS,
  comparisonBadgeBoundLabel,
  findCardinalNeighborPairs,
  flowCompare,
  intervalMinutes,
  mergeFlowFiles,
  minutesToHHMM,
  atrPhysicalSides,
  isAtrLocIndex,
  normalizeLocIndex,
  resolveFilesForPin,
  indexFlowCompareFiles,
  flowFilesForPin,
  slotValuesByMinute,
  slotVisible,
  snapPeriodToAvailableTimes,
  startSlotValues,
} from "./flowCompareCore.js";
import { locLegPairKey, locPairKey, pinLocCode } from "./corridorOverrides.js";
import { iterateSlotOrZero, unionMinutesInRange } from "./iterateIntervalAlign.js";
import { filterFilesByCountDays, filterFilesByUploadDays } from "./uploadDayScope.js";
import {
  directedConnectionStreams,
  isTurnConnectionSides,
} from "./iterateDirectionCompare.js";

export const GLOBAL_VIEW_GOOD = "good";
export const GLOBAL_VIEW_REVIEW = "review";

const BOUND_ORDER = { NB: 0, SB: 1, EB: 2, WB: 3 };

function boundSortKey(label) {
  return String(label || "").trim().toUpperCase().split(/\s*→\s*/)[0].trim();
}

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

const APPROACH_SIDES = new Set(["north", "south", "east", "west"]);
const OPPOSITE_SIDE = { north: "south", south: "north", east: "west", west: "east" };
/** In/out slot on the block edge for that approach. */
const APPROACH_EDGE_SLOTS = {
  north: { in: "NL", out: "NT" },
  south: { in: "ST", out: "SL" },
  east: { in: "EL", out: "ET" },
  west: { in: "WT", out: "WL" },
};
const APPROACH_BOUND = { north: "NB", south: "SB", east: "EB", west: "WB" };

function normalizeSide(raw) {
  const side = String(raw || "").trim().toLowerCase();
  return APPROACH_SIDES.has(side) ? side : "";
}

/** approachA/approachB keyed by pin, so an L (south to west) is not stored as north. */
function approachesByPairKey(corridorPairs) {
  const out = new Map();
  for (const pair of corridorPairs || []) {
    if (!pair?.a?.id || !pair?.b?.id) continue;
    const sides = {};
    const sideA = normalizeSide(pair.approachA);
    const sideB = normalizeSide(pair.approachB);
    if (sideA) sides[pinKey(pair.a.id)] = sideA;
    if (sideB) sides[pinKey(pair.b.id)] = sideB;
    out.set(pairKeyOf(pair.a.id, pair.b.id), sides);
  }
  return out;
}

function connectionBends(sideA, sideB) {
  if (!sideA || !sideB) return false;
  return OPPOSITE_SIDE[sideA] !== sideB;
}

function sideIsNorthSouth(side) {
  return side === "north" || side === "south";
}

function sideIsEastWest(side) {
  return side === "east" || side === "west";
}

/**
 * How the percentage group sits on a connection.
 * North–south uses vertical columns, east–west is a row, and a turn parks
 * off the diagonal so the L stays readable.
 */
export function globalViewChipStack(link) {
  const a = String(link?.sideA || "").toLowerCase();
  const b = String(link?.sideB || "").toLowerCase();
  if (a && b && sideIsNorthSouth(a) && sideIsNorthSouth(b)) return "v";
  if (a && b && sideIsEastWest(a) && sideIsEastWest(b)) return "h";
  if (a && b && connectionBends(a, b)) return "park";
  return link?.direction === "h" ? "h" : "v";
}

/** Rest a turn's percentages toward the outside of the corner. */
export function globalViewParkChipNudge(link, px = 20) {
  if (globalViewChipStack(link) !== "park") return { dx: 0, dy: 0 };
  const out = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
  const a = out[String(link?.sideA || "").toLowerCase()] || [0, 0];
  const b = out[String(link?.sideB || "").toLowerCase()] || [0, 0];
  return { dx: (a[0] + b[0]) * px, dy: (a[1] + b[1]) * px };
}

/** User-chosen legs, a turn, or a TMC–TMC that has to go around a packed block. */
function linkRoutesByLegs(link) {
  return Boolean(link?.manual) || Boolean(link?.detour) || connectionBends(link?.sideA, link?.sideB);
}

/** Opposite N/S on one column, or opposite E/W on one row. */
function schematicFacingPairIsOnAxis(a, b, sideA, sideB) {
  if (!a || !b || !sideA || !sideB || connectionBends(sideA, sideB)) return false;
  if (sideA === "north" || sideA === "south") return a.col === b.col;
  if (sideA === "east" || sideA === "west") return a.row === b.row;
  return false;
}

/**
 * Same-column TMC–ATR (and TMC–TMC) stays a straight corridor so the ATR
 * stroke sits on the ATR through-axis. Off-axis manual joins still elbow.
 */
function linkDrawsAsElbow(link, a, b) {
  if (link?.detour || connectionBends(link?.sideA, link?.sideB)) return true;
  if (link?.manual && schematicFacingPairIsOnAxis(a, b, link.sideA, link.sideB)) return false;
  return Boolean(link?.manual);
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

/** Spread duplicate lattice rows so each street group keeps its own index. */
function strictlyIncreasing(values) {
  const sorted = [...values].sort((a, b) => a - b);
  let previous = null;
  return sorted.map((value) => {
    const next = previous == null ? value : Math.max(value, previous + 1);
    previous = next;
    return next;
  });
}

/**
 * A vertical connection follows the map: the northern pin sits above the
 * southern one. A street's average can drag the whole row the other way when
 * one end is far from this crossing — 038 north-tied to a distant block was
 * landing above 033, and 020 was landing between 019 and 035. Order the
 * streets from those north/south pairs. Horizontal partners stay on the row.
 *
 * Row numbers are assigned once, after the streets are ordered. Each group
 * receives a distinct index. The map is never edited while it is being read.
 */
function enforceGeographicNorthSouth(members, rowIndex, edges, located) {
  const groupOf = new Map(members.map((member) => [member.id, member.rowGroup]));
  const groups = [...rowIndex.keys()];
  const directed = new Map();
  for (const edge of edges || []) {
    if (edge.dir !== "v") continue;
    const a = located.get(edge.a);
    const b = located.get(edge.b);
    if (!Number.isFinite(a?.y) || !Number.isFinite(b?.y) || a.y === b.y) continue;
    const northId = a.y < b.y ? edge.a : edge.b;
    const southId = northId === edge.a ? edge.b : edge.a;
    const above = groupOf.get(northId);
    const below = groupOf.get(southId);
    if (!above || !below || above === below) continue;
    const key = `${above}\0${below}`;
    directed.set(key, (directed.get(key) || 0) + Math.abs(a.y - b.y));
  }

  const arcs = [];
  const seen = new Set();
  for (const [key, weight] of directed) {
    const cut = key.indexOf("\0");
    const above = key.slice(0, cut);
    const below = key.slice(cut + 1);
    const rev = `${below}\0${above}`;
    if (seen.has(key) || seen.has(rev)) continue;
    seen.add(key);
    seen.add(rev);
    const back = directed.get(rev) || 0;
    if (weight > back) arcs.push({ above, below, weight });
    else if (back > weight) arcs.push({ above: below, below: above, weight: back });
    else if ((rowIndex.get(above) ?? 0) <= (rowIndex.get(below) ?? 0)) arcs.push({ above, below, weight });
    else arcs.push({ above: below, below: above, weight: back });
  }

  const findCycle = (list) => {
    const next = new Map(groups.map((group) => [group, []]));
    for (const arc of list) {
      if (next.has(arc.above)) next.get(arc.above).push(arc.below);
    }
    const color = new Map();
    const stack = [];
    let cycle = null;
    const visit = (group) => {
      if (cycle) return;
      color.set(group, 1);
      stack.push(group);
      for (const child of next.get(group) || []) {
        const state = color.get(child) || 0;
        if (state === 1) {
          cycle = stack.slice(stack.indexOf(child));
          return;
        }
        if (state === 0) visit(child);
        if (cycle) return;
      }
      stack.pop();
      color.set(group, 2);
    };
    for (const group of groups) {
      if (!color.get(group)) visit(group);
    }
    return cycle;
  };

  const kept = [...arcs];
  let cycle = findCycle(kept);
  while (cycle) {
    const onCycle = new Set();
    for (let i = 0; i < cycle.length; i += 1) {
      onCycle.add(`${cycle[i]}\0${cycle[(i + 1) % cycle.length]}`);
    }
    let dropAt = -1;
    kept.forEach((arc, index) => {
      if (!onCycle.has(`${arc.above}\0${arc.below}`)) return;
      if (dropAt < 0 || arc.weight < kept[dropAt].weight) dropAt = index;
    });
    if (dropAt < 0) break;
    kept.splice(dropAt, 1);
    cycle = findCycle(kept);
  }

  const outgoing = new Map(groups.map((group) => [group, []]));
  const indegree = new Map(groups.map((group) => [group, 0]));
  for (const arc of kept) {
    if (!outgoing.has(arc.above) || !indegree.has(arc.below)) continue;
    outgoing.get(arc.above).push(arc.below);
    indegree.set(arc.below, indegree.get(arc.below) + 1);
  }
  const ready = groups.filter((group) => indegree.get(group) === 0);
  const byOriginal = (a, b) => (rowIndex.get(a) ?? 0) - (rowIndex.get(b) ?? 0) || String(a).localeCompare(String(b));
  ready.sort(byOriginal);
  const order = [];
  while (ready.length) {
    const group = ready.shift();
    order.push(group);
    for (const child of outgoing.get(group) || []) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) {
        ready.push(child);
        ready.sort(byOriginal);
      }
    }
  }
  for (const group of groups) {
    if (!order.includes(group)) order.push(group);
  }

  const assigned = new Map();
  const pool = strictlyIncreasing(order.map((group) => rowIndex.get(group) ?? 0));
  order.forEach((group, i) => assigned.set(group, pool[i]));
  const rows = new Set(assigned.values());
  const unique = rows.size === assigned.size;
  const northAboveSouth = kept.every((arc) => {
    const aboveRow = assigned.get(arc.above);
    const belowRow = assigned.get(arc.below);
    return aboveRow != null && belowRow != null && aboveRow < belowRow;
  });
  if (unique && northAboveSouth) return assigned;
  const fallback = new Map();
  order.forEach((group, i) => fallback.set(group, i));
  return fallback;
}

/**
 * One connected group of locations on its own upright lattice.
 *
 * Each group is measured and de-rotated on its own: a project can cover several
 * towns whose streets do not share a tilt, and a single angle for the whole
 * sheet leaves most of them crooked and interleaves streets from areas that are
 * miles apart. Within a group the corridors still form a rotated grid, so every
 * east/west corridor becomes one row and every north/south corridor one column.
 *
 * @returns {{ positions: Map<string, {row: number, col: number}>, width: number, height: number }}
 */
/**
 * East/west vs north/south from the layout frame (x east, y south).
 * Returns null when neither axis is at least twice the other, so a rotated
 * street stays on the corridor leg.
 */
function locatedSide(a, b) {
  if (![a?.x, a?.y, b?.x, b?.y].every((value) => Number.isFinite(value))) return null;
  const dx = b.x - a.x;
  const dy = a.y - b.y;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (adx >= ady * 2 && adx > 0) return dx > 0 ? "east" : "west";
  if (ady >= adx * 2 && ady > 0) return dy > 0 ? "north" : "south";
  return null;
}

/**
 * A north/south leg whose pins are actually far apart east/west must not share
 * that column. 056 would otherwise land between the close pair 057–058.
 * The corridor approach is still the link axis, so bound labels do not flip.
 */
function verticalButFarEastWest(edge, located) {
  if (edge.dir !== "v") return false;
  const side = locatedSide(located.get(edge.a), located.get(edge.b));
  return side === "east" || side === "west";
}

function latticeForCluster(ids, edges, located) {
  const axisEdges = edges.filter((edge) => !verticalButFarEastWest(edge, located));
  const alpha = -latticeAngle(axisEdges.length ? axisEdges : edges, located);
  const cosA = Math.cos(alpha);
  const sinA = Math.sin(alpha);
  const upright = new Map();
  for (const id of ids) {
    const point = located.get(id);
    if (!point) continue;
    upright.set(id, {
      x: point.x * cosA - point.y * sinA,
      y: point.x * sinA + point.y * cosA,
    });
  }

  const rowOf = unionFind();
  const colOf = unionFind();
  const linkedAcross = new Set();
  const linkedAlong = new Set();
  for (const id of ids) {
    rowOf.find(id);
    colOf.find(id);
  }
  for (const edge of edges) {
    if (verticalButFarEastWest(edge, located)) continue;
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
    if (verticalButFarEastWest(edge, located)) continue;
    if (edge.dir === "h") acrossSpans.push(Math.abs(to.x - from.x));
    else alongSpans.push(Math.abs(to.y - from.y));
  }
  const fallbackCell = nearestNeighborSpan(upright);
  const cellX = medianPositive(acrossSpans) || medianPositive(alongSpans) || fallbackCell;
  const cellY = medianPositive(alongSpans) || medianPositive(acrossSpans) || fallbackCell;

  const groupMean = (union, pick) => {
    const totals = new Map();
    for (const id of ids) {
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

  const members = ids
    .filter((id) => upright.has(id))
    .map((id) => ({ id, rowGroup: rowOf.find(id), colGroup: colOf.find(id) }));
  const { rowIndex: averagedRows, colIndex } = resolveLatticeIndices(
    members,
    groupMean(rowOf, (point) => point.y),
    groupMean(colOf, (point) => point.x),
    cellY,
    cellX,
  );
  const rowIndex = enforceGeographicNorthSouth(members, averagedRows, edges, located);

  const ordered = [...members].sort((a, b) => {
    const rowA = rowIndex.get(a.rowGroup) ?? Infinity;
    const rowB = rowIndex.get(b.rowGroup) ?? Infinity;
    if (rowA !== rowB) return rowA - rowB;
    const colA = colIndex.get(a.colGroup) ?? Infinity;
    const colB = colIndex.get(b.colGroup) ?? Infinity;
    if (colA !== colB) return colA - colB;
    return String(a.id).localeCompare(String(b.id));
  });

  const positions = new Map();
  const taken = new Set();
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

  for (const member of ordered) {
    const row = rowIndex.get(member.rowGroup);
    const col = colIndex.get(member.colGroup);
    if (row == null || col == null) continue;
    const spot = freeCell(member.id, row, col);
    positions.set(member.id, spot);
    taken.add(`${spot.row}|${spot.col}`);
  }

  closeSharedAxisGaps(positions, edges, located);

  const spots = [...positions.values()];
  if (!spots.length) return { positions, width: 0, height: 0 };
  const minRow = Math.min(...spots.map((spot) => spot.row));
  const minCol = Math.min(...spots.map((spot) => spot.col));
  for (const [id, spot] of positions) {
    positions.set(id, { row: spot.row - minRow, col: spot.col - minCol });
  }
  return {
    positions,
    width: Math.max(...spots.map((spot) => spot.col)) - minCol + 1,
    height: Math.max(...spots.map((spot) => spot.row)) - minRow + 1,
  };
}

/**
 * A corridor partner that landed a few blank blocks away slides into the next
 * free cell on that same row or column. 004 was sitting a blank row under 003,
 * so the grid's connection never shared a side and Global View dropped it.
 */
export function closeSharedAxisGaps(positions, edges, located) {
  const axes = new Map();
  for (const edge of edges || []) {
    for (const id of [edge.a, edge.b]) {
      if (!axes.has(id)) axes.set(id, new Set());
      axes.get(id).add(edge.dir);
    }
  }
  // A location that also sits on the other axis has to stay put, or closing
  // one gap pulls it off the row or column it shares with its other partner.
  const canSlide = (id, dir) => {
    const used = axes.get(id);
    return Boolean(used?.has(dir) && used.size === 1);
  };
  const occupied = () => {
    const at = new Set();
    for (const spot of positions.values()) at.add(`${spot.row}|${spot.col}`);
    return at;
  };
  // An ATR sitting nearer to the location below it than to its partner above
  // belongs with the lower one. It must not jump up the column to a far TMC.
  const closerNeighborBelow = (southId, northId) => {
    const south = positions.get(southId);
    let below = null;
    for (const [id, spot] of positions) {
      if (spot.col !== south.col || spot.row <= south.row) continue;
      if (!below || spot.row < positions.get(below).row) below = id;
    }
    const here = located?.get(southId);
    const near = located?.get(below);
    const far = located?.get(northId);
    if (!here?.atr || !near || !far) return null;
    const closer = Math.hypot(here.x - near.x, here.y - near.y) < Math.hypot(here.x - far.x, here.y - far.y);
    return closer ? positions.get(below) : null;
  };
  for (let guard = 0; guard < 40; guard += 1) {
    const at = occupied();
    let moved = false;
    for (const edge of edges || []) {
      const a = positions.get(edge.a);
      const b = positions.get(edge.b);
      if (!a || !b) continue;
      if (edge.dir === "v" && a.col === b.col && Math.abs(a.row - b.row) > 1) {
        const northId = a.row < b.row ? edge.a : edge.b;
        const southId = northId === edge.a ? edge.b : edge.a;
        if (!canSlide(southId, "v")) continue;
        const north = positions.get(northId);
        const south = positions.get(southId);
        const lower = closerNeighborBelow(southId, northId);
        if (lower) {
          const row = lower.row - 1;
          if (row <= south.row || at.has(`${row}|${south.col}`)) continue;
          positions.set(southId, { row, col: south.col });
          moved = true;
          break;
        }
        const row = north.row + 1;
        if (at.has(`${row}|${south.col}`)) continue;
        positions.set(southId, { row, col: south.col });
        moved = true;
        break;
      }
      if (edge.dir === "h" && a.row === b.row && Math.abs(a.col - b.col) > 1) {
        const westId = a.col < b.col ? edge.a : edge.b;
        const eastId = westId === edge.a ? edge.b : edge.a;
        if (!canSlide(eastId, "h")) continue;
        const west = positions.get(westId);
        const east = positions.get(eastId);
        const col = west.col + 1;
        if (at.has(`${east.row}|${col}`)) continue;
        positions.set(eastId, { row: east.row, col });
        moved = true;
        break;
      }
    }
    if (!moved) return;
  }
}

/**
 * Lays the clusters out on the sheet, in reading order, wrapping onto a new
 * shelf when the row gets wide. Separate clusters share no connection, so the
 * space between them carries no meaning and packing them tightly is what keeps
 * a scattered project from spreading into a mostly blank sheet.
 */
/**
 * Unconnected locations still have a map latitude. Park a one-cell cluster on
 * the schematic row of the already-placed pin it sits next to, east or west
 * from longitude. This is not a second map: only the row is taken from lat/lng,
 * and only when the pin is as close in latitude as typical neighbors. A cluster
 * in another town stays on its own shelf.
 */
function parkLoneClustersOnLatitude(positions, loneBoxes, located) {
  const band = nearestNeighborSpan(located);
  if (!(band > 0) || !positions.size) return;
  const loneIds = new Set(loneBoxes.map((box) => [...box.positions.keys()][0]));
  const parked = new Set();
  const taken = new Set([...positions.values()].map((spot) => `${spot.row}|${spot.col}`));
  const westToEast = [...loneBoxes].sort((a, b) => a.anchorX - b.anchorX);
  for (const box of westToEast) {
    const id = [...box.positions.keys()][0];
    const geo = located.get(id);
    if (!geo) continue;
    let best = null;
    for (const [otherId, spot] of positions) {
      if (otherId === id) continue;
      // Other unconnected pins still sit on the packed shelf. Snap to a
      // corridor pin, or to a lone already moved onto that latitude row.
      if (loneIds.has(otherId) && !parked.has(otherId)) continue;
      const other = located.get(otherId);
      if (!other) continue;
      const dLat = Math.abs(other.y - geo.y);
      if (dLat > band) continue;
      const dist = Math.hypot(other.x - geo.x, other.y - geo.y);
      if (!best || dist < best.dist) best = { spot, geo: other, dist };
    }
    if (!best) continue;
    const prev = positions.get(id);
    if (prev) taken.delete(`${prev.row}|${prev.col}`);
    const row = best.spot.row;
    const east = geo.x >= best.geo.x;
    let col = best.spot.col + (east ? 1 : -1);
    while (taken.has(`${row}|${col}`)) col += east ? 1 : -1;
    positions.set(id, { row, col });
    taken.add(`${row}|${col}`);
    parked.add(id);
  }
}

function dropEmptyLatticeRows(positions) {
  const rows = [...new Set([...positions.values()].map((spot) => spot.row))].sort((a, b) => a - b);
  if (rows.length < 2) return;
  const compact = new Map(rows.map((row, index) => [row, rows[0] + index]));
  if (rows.every((row, index) => compact.get(row) === row)) return;
  for (const spot of positions.values()) spot.row = compact.get(spot.row);
}

function packClusters(boxes, gutter = 1) {
  const widest = Math.max(...boxes.map((box) => box.width));
  const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0);
  const budget = Math.max(widest, Math.ceil(Math.sqrt(area)));
  let shelfRow = 0;
  let shelfHeight = 0;
  let cursor = 0;
  for (const box of boxes) {
    if (cursor > 0 && cursor + box.width > budget) {
      shelfRow += shelfHeight + gutter;
      shelfHeight = 0;
      cursor = 0;
    }
    box.row = shelfRow;
    box.col = cursor;
    cursor += box.width + gutter;
    shelfHeight = Math.max(shelfHeight, box.height);
  }
  return shelfRow + shelfHeight;
}

/**
 * Reading order for the clusters: rows run north to south, and clusters that
 * sit side by side on the map share a row and read west to east. Sorting on
 * latitude alone let a few meters of difference put the eastern cluster first.
 * A row is a run of clusters whose centers are within half the tallest cluster
 * (or the typical gap between clusters) of the row's average latitude.
 */
function clustersInReadingOrder(boxes) {
  if (boxes.length < 2) return boxes;
  const centers = new Map(boxes.map((box, i) => [i, { x: box.anchorX, y: box.anchorY }]));
  const tolerance = Math.max(...boxes.map((box) => box.spanY || 0), nearestNeighborSpan(centers)) / 2;
  const rows = [];
  const northFirst = [...boxes].sort((a, b) => a.anchorY - b.anchorY || a.anchorX - b.anchorX);
  for (const box of northFirst) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(box.anchorY - row.meanY) <= tolerance) {
      row.boxes.push(box);
      row.meanY = row.boxes.reduce((sum, item) => sum + item.anchorY, 0) / row.boxes.length;
    } else {
      rows.push({ boxes: [box], meanY: box.anchorY });
    }
  }
  return rows.flatMap((row) => row.boxes.sort((a, b) => a.anchorX - b.anchorX));
}

/**
 * Places every location on the schematic lattice.
 *
 * Locations joined by corridors are laid out together on one upright lattice
 * per connected group, then the groups are packed onto the sheet. A project
 * covering one town is a single group and reads exactly like the Grid View
 * network stood upright; a project spread over several towns gets one upright
 * lattice per town instead of one compromise angle for all of them.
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
      located.set(pinKey(pin.id), {
        x: Number(pin.lng) * lngScale,
        y: -Number(pin.lat),
        atr: isAtrLocIndex(codeOf(pin)),
      });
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

  // A cluster is everything a corridor can reach, along either axis. No link
  // ever crosses between clusters, so each one can be straightened on its own.
  const clusterOf = unionFind();
  for (const id of located.keys()) clusterOf.find(id);
  for (const edge of edges) {
    if (located.has(edge.a) && located.has(edge.b)) clusterOf.join(edge.a, edge.b);
  }
  const idsByCluster = new Map();
  for (const id of byId.keys()) {
    if (!located.has(id)) continue;
    const root = clusterOf.find(id);
    if (!idsByCluster.has(root)) idsByCluster.set(root, []);
    idsByCluster.get(root).push(id);
  }
  const edgesByCluster = new Map();
  for (const edge of edges) {
    if (!located.has(edge.a) || !located.has(edge.b)) continue;
    const root = clusterOf.find(edge.a);
    if (!edgesByCluster.has(root)) edgesByCluster.set(root, []);
    edgesByCluster.get(root).push(edge);
  }

  const boxes = [...idsByCluster.entries()].map(([root, ids]) => {
    const lattice = latticeForCluster(ids, edgesByCluster.get(root) || [], located);
    const points = ids.map((id) => located.get(id)).filter(Boolean);
    return {
      ...lattice,
      // Clusters keep their geographic reading order, north-west first, so the
      // sheet still resembles the map even though the gaps are squeezed out.
      anchorY: points.reduce((sum, point) => sum + point.y, 0) / (points.length || 1),
      anchorX: points.reduce((sum, point) => sum + point.x, 0) / (points.length || 1),
      spanY: points.length ? Math.max(...points.map((p) => p.y)) - Math.min(...points.map((p) => p.y)) : 0,
    };
  }).filter((box) => box.width > 0);

  const positions = new Map();
  let parkRow = 0;
  if (boxes.length) {
    const ordered = clustersInReadingOrder(boxes);
    parkRow = packClusters(ordered) + 2;
    for (const box of ordered) {
      for (const [id, spot] of box.positions) {
        positions.set(id, { row: box.row + spot.row, col: box.col + spot.col });
      }
    }
    const lones = boxes.filter((box) => box.positions.size === 1);
    parkLoneClustersOnLatitude(positions, lones, located);
    dropEmptyLatticeRows(positions);
  }

  // Locations with no map coordinates park under the sheet instead of stacking.
  const taken = new Set([...positions.values()].map((spot) => `${spot.row}|${spot.col}`));
  let parkCol = 0;
  for (const id of byId.keys()) {
    if (positions.has(id)) continue;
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

/** An ATR with no corridor still sits on a road. Keep that axis on its cell. */
function withAtrRoadAxis(cells, axisByPinId) {
  if (!axisByPinId) return cells;
  return cells.map((cell) => (
    axisByPinId[cell.pinId] ? { ...cell, atrAxis: axisByPinId[cell.pinId] } : cell
  ));
}

/**
 * Blocks packed into corridor rows, plus the corridor links between them.
 * Links follow the Google Directions pairs the grid passed in. Missing pairs
 * stay empty; this does not invent geometric or OSM neighbors.
 */
export function buildGlobalViewLayout({
  pins = [],
  labels = {},
  corridorPairs = null,
  cellPositions = null,
  atrAxisByPinId = null,
} = {}) {
  const list = (pins || []).filter((pin) => pin?.id != null);
  const { horizontal, vertical } = findCardinalNeighborPairs(
    list,
    { pairs: Array.isArray(corridorPairs) ? corridorPairs : [], labels },
  );
  const savedPositions = sanitizeGlobalViewCellPositions(cellPositions);
  const autoCells = withAtrRoadAxis(
    layoutGlobalViewCells(list, labels, horizontal, vertical),
    atrAxisByPinId,
  );
  const cellKeys = new Set(autoCells.map((cell) => cell.key));
  const codeByPinId = {};
  const pinIdByCode = {};
  for (const pin of list) {
    const id = pinKey(pin.id);
    const code = pinLocCode(pin, labels);
    codeByPinId[id] = code;
    if (code) pinIdByCode[code] = id;
  }

  const streets = streetsByPairKey(corridorPairs);
  const approaches = approachesByPairKey(corridorPairs);
  const manualKeys = new Set();
  for (const pair of corridorPairs || []) {
    if (!pair?.manual || pair?.a?.id == null || pair?.b?.id == null) continue;
    manualKeys.add(pairKeyOf(pair.a.id, pair.b.id));
  }
  const cellByKey = new Map(autoCells.map((cell) => [cell.key, cell]));
  const links = [];
  const seen = new Set();
  const addLink = (aPin, bPin, direction) => {
    const a = pinKey(aPin?.id);
    const b = pinKey(bPin?.id);
    if (!cellKeys.has(a) || !cellKeys.has(b) || a === b) return;
    const key = `${direction}-${a}-${b}`;
    const recorded = approaches.get(pairKeyOf(a, b)) || {};
    const sideA = recorded[a] || (direction === "v" ? "south" : "east");
    const sideB = recorded[b] || (direction === "v" ? "north" : "west");
    const legs = schematicLegPairKey(a, sideA, b, sideB);
    // Two corridor pairs between the same locs can land on both H and V. If
    // they share N/S/E/W legs they are the same dash, not a second percentage.
    if (seen.has(key) || (legs && seen.has(legs))) return;
    seen.add(key);
    if (legs) seen.add(legs);
    const cellA = cellByKey.get(a);
    const cellB = cellByKey.get(b);
    links.push({
      key,
      direction,
      aCellKey: a,
      bCellKey: b,
      // The leg the dash actually uses. A straight corridor faces the opposite
      // side; an L keeps the real leg, such as south of one loc and west of the other.
      sideA,
      sideB,
      // False when a blank cell sits between them. Order on the sheet does not
      // matter: a north/south pair can end up with the "north" end lower.
      adjacent: cellsShareSide(direction, cellA, cellB),
      // Same row or same column. A blank gap still follows the grid. A line
      // that would pass through another location does not. ATR is a parallel
      // half-rect on this corridor, not a TMC hop that kills the TMC–TMC line.
      aligned: cellsShareAxis(direction, cellA, cellB)
        && !cellSitsBetween(direction, cellA, cellB, autoCells),
      street: streets.get(pairKeyOf(a, b)) || "",
      ...(manualKeys.has(pairKeyOf(a, b)) ? { manual: true } : {}),
    });
  };
  for (const { west, east } of horizontal) addLink(west, east, "h");
  for (const { north, south } of vertical) addLink(north, south, "v");

  const finish = (cells, nudge) => {
    const nextCells = nudge ? nudgeTurnConnectedCells(cells, links) : cells;
    const byKey = new Map(nextCells.map((cell) => [cell.key, cell]));
    const nextLinks = links.map((link) => {
      const cellA = byKey.get(link.aCellKey);
      const cellB = byKey.get(link.bCellKey);
      return { ...link, ...schematicLinkFit(link, cellA, cellB, nextCells, links) };
    });
    return {
      cells: nextCells,
      links: nextLinks,
      codeByPinId,
      pinIdByCode,
      rowCount: nextCells.length ? Math.max(...nextCells.map((cell) => cell.row)) + 1 : 0,
      colCount: nextCells.length ? Math.max(...nextCells.map((cell) => cell.col)) + 1 : 0,
    };
  };

  const autoLayout = finish(autoCells, true);
  // A save from an ATR-only sheet, or an older mixed sheet that hid a TMC–TMC
  // corridor, must not skip the auto lattice after refresh / re-add.
  if (!savedSchematicShouldApply(cellPositions, autoLayout)) return autoLayout;
  return finish(withAtrRoadAxis(
    applyGlobalViewCellPositions(autoCells, savedPositions),
    atrAxisByPinId,
  ), false);
}

function pairEndsKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Pin/cell pair plus the N/S/E/W legs, so two dashes between the same blocks stay distinct. */
function schematicLegPairKey(aKey, aSide, bKey, bSide) {
  const a = String(aKey || "");
  const b = String(bKey || "");
  const sideA = String(aSide || "").trim().toLowerCase();
  const sideB = String(bSide || "").trim().toLowerCase();
  if (!a || !b || a === b) return "";
  if (!sideA || !sideB) return pairEndsKey(a, b);
  return a < b ? `${a}:${sideA}|${b}:${sideB}` : `${b}:${sideB}|${a}:${sideA}`;
}

export function globalViewLinksShareLegs(links, aKey, aSide, bKey, bSide) {
  const want = schematicLegPairKey(aKey, aSide, bKey, bSide);
  if (!want) return false;
  return (links || []).some((link) => (
    schematicLegPairKey(link.aCellKey, link.sideA, link.bCellKey, link.sideB) === want
  ));
}

function linkMatchesRemovedKey(link, removed) {
  if (!link?.key) return false;
  if (removed.has(link.key)) return true;
  const legacy = `${link.direction}-${link.aCellKey}-${link.bCellKey}`;
  const legacyFlip = `${link.direction}-${link.bCellKey}-${link.aCellKey}`;
  return removed.has(legacy) || removed.has(legacyFlip);
}

function normalizeSchematicCells(cells = []) {
  if (!cells.length) return [];
  const minRow = Math.min(...cells.map((cell) => cell.row));
  const minCol = Math.min(...cells.map((cell) => cell.col));
  return cells.map((cell) => ({
    ...cell,
    row: cell.row - minRow,
    col: cell.col - minCol,
  }));
}

function cellsShareSide(direction, a, b) {
  if (!a || !b) return false;
  if (direction === "h") return a.row === b.row && Math.abs(a.col - b.col) === 1;
  return a.col === b.col && Math.abs(a.row - b.row) === 1;
}

function cellsAreKingNeighbors(a, b) {
  return Math.abs(a.row - b.row) === 1 && Math.abs(a.col - b.col) === 1;
}

function schematicLinkAdjacent(direction, a, b, sideA, sideB) {
  if (cellsShareSide(direction, a, b)) return true;
  return connectionBends(sideA, sideB) && cellsAreKingNeighbors(a, b);
}

/**
 * Preferred B offset from A so a turn (e.g. south→west) gets a clean one-elbow
 * line. Same-row / same-column placement puts the corner on a block and forces
 * a multi-bend detour — move B onto the diagonal instead.
 */
function turnPartnerDelta(sideA, sideB) {
  const leave = { north: [-1, 0], south: [1, 0], east: [0, 1], west: [0, -1] };
  const beyondEntry = { north: [1, 0], south: [-1, 0], east: [0, -1], west: [0, 1] };
  const [dr1, dc1] = leave[sideA] || [0, 0];
  const [dr2, dc2] = beyondEntry[sideB] || [0, 0];
  const dRow = dr1 + dr2;
  const dCol = dc1 + dc2;
  if (!dRow && !dCol) return { dRow: 1, dCol: 1 };
  return { dRow: dRow || (dCol ? 0 : 1), dCol: dCol || (dRow ? 0 : 1) };
}

function findFreeSchematicCell(taken, preferRow, preferCol) {
  const preferred = `${preferRow}|${preferCol}`;
  if (!taken.has(preferred)) return { row: preferRow, col: preferCol };
  for (let step = 1; step <= GLOBAL_VIEW_GRID_SIZE * 2; step += 1) {
    const candidates = [
      { row: preferRow, col: preferCol + step },
      { row: preferRow, col: preferCol - step },
      { row: preferRow + step, col: preferCol },
      { row: preferRow - step, col: preferCol },
      { row: preferRow + step, col: preferCol + step },
      { row: preferRow + step, col: preferCol - step },
      { row: preferRow - step, col: preferCol + step },
      { row: preferRow - step, col: preferCol - step },
    ];
    for (const spot of candidates) {
      if (!taken.has(`${spot.row}|${spot.col}`)) return spot;
    }
  }
  return { row: preferRow, col: preferCol + GLOBAL_VIEW_GRID_SIZE };
}

/** A TMC already on a straight TMC–TMC corridor must not be pulled onto a diagonal. */
function tmcOnStraightTmcCorridor(cell, links, byKey) {
  if (!cell || isAtrLocIndex(cell.code)) return false;
  return (links || []).some((link) => {
    if (connectionBends(link.sideA, link.sideB)) return false;
    if (link.aCellKey !== cell.key && link.bCellKey !== cell.key) return false;
    const other = byKey.get(link.aCellKey === cell.key ? link.bCellKey : link.aCellKey);
    return Boolean(other && !isAtrLocIndex(other.code));
  });
}

/**
 * Slide turn-connected blocks onto a diagonal so the schematic can draw a
 * single L (linear legs) instead of weaving around a same-axis neighbor.
 * Move the ATR. A TMC already on a straight TMC–TMC corridor stays there.
 */
function nudgeTurnConnectedCells(cells, links) {
  if (!cells?.length || !links?.length) return cells || [];
  const list = cells.map((cell) => ({ ...cell }));
  const byKey = new Map(list.map((cell) => [cell.key, cell]));
  const taken = new Set(list.map((cell) => `${cell.row}|${cell.col}`));
  for (const link of links) {
    if (!connectionBends(link.sideA, link.sideB)) continue;
    const a = byKey.get(link.aCellKey);
    const b = byKey.get(link.bCellKey);
    if (!a || !b) continue;
    if (a.row !== b.row && a.col !== b.col) continue;
    const { dRow, dCol } = turnPartnerDelta(link.sideA, link.sideB);
    let moving = b;
    let preferRow = a.row + dRow;
    let preferCol = a.col + dCol;
    if (tmcOnStraightTmcCorridor(b, links, byKey)) {
      if (tmcOnStraightTmcCorridor(a, links, byKey)) continue;
      moving = a;
      preferRow = b.row - dRow;
      preferCol = b.col - dCol;
    }
    taken.delete(`${moving.row}|${moving.col}`);
    const spot = findFreeSchematicCell(taken, preferRow, preferCol);
    moving.row = spot.row;
    moving.col = spot.col;
    taken.add(`${moving.row}|${moving.col}`);
  }
  return normalizeSchematicCells(list);
}

function cellsShareAxis(direction, a, b) {
  if (!a || !b) return false;
  if (direction === "h") return a.row === b.row;
  return a.col === b.col;
}

function cellsOnSpan(direction, a, b, cell) {
  if (!a || !b || !cell || cell.key === a.key || cell.key === b.key) return false;
  if (direction === "h" && a.row === b.row && cell.row === a.row) {
    const lo = Math.min(a.col, b.col);
    const hi = Math.max(a.col, b.col);
    return cell.col > lo && cell.col < hi;
  }
  if (direction === "v" && a.col === b.col && cell.col === a.col) {
    const lo = Math.min(a.row, b.row);
    const hi = Math.max(a.row, b.row);
    return cell.row > lo && cell.row < hi;
  }
  return false;
}

/** True when the in-between TMC is a stop on this same corridor. */
function tmcHopSitsBetween(direction, a, b, cells, links) {
  if (!cellsShareAxis(direction, a, b)) return false;
  return (cells || []).some((cell) => {
    if (isAtrLocIndex(cell.code) || !cellsOnSpan(direction, a, b, cell)) return false;
    return (links || []).some((link) => {
      if (!link || link.direction !== direction) return false;
      if (connectionBends(link.sideA, link.sideB)) return false;
      const ends = [link.aCellKey, link.bCellKey];
      return ends.includes(cell.key) && (ends.includes(a.key) || ends.includes(b.key));
    });
  });
}

/**
 * ATR packing can seat one TMC under its north partner while the other stays
 * on a side street, or park a parallel TMC on that row. Keep the TMC–TMC line
 * and route around. A real hop on the same corridor still stays dropped.
 */
function tmcCorridorNeedsDetour(link, a, b, cells, links) {
  if (!a || !b || isAtrLocIndex(a.code) || isAtrLocIndex(b.code)) return false;
  if (connectionBends(link?.sideA, link?.sideB)) return false;
  if (cellsShareAxis(link.direction, a, b) && !cellSitsBetween(link.direction, a, b, cells)) {
    return false;
  }
  return !tmcHopSitsBetween(link.direction, a, b, cells, links);
}

function schematicLinkFit(link, a, b, cells, links) {
  return {
    adjacent: schematicLinkAdjacent(link.direction, a, b, link.sideA, link.sideB),
    aligned: cellsShareAxis(link.direction, a, b)
      && !cellSitsBetween(link.direction, a, b, cells),
    detour: tmcCorridorNeedsDetour(link, a, b, cells, links),
  };
}

/** Another location already occupies the row or column between these two. */
function cellSitsBetween(direction, a, b, cells) {
  if (!a || !b) return false;
  if (direction === "h" && a.row === b.row) {
    const lo = Math.min(a.col, b.col);
    const hi = Math.max(a.col, b.col);
    return (cells || []).some((cell) => (
      cell.key !== a.key
      && cell.key !== b.key
      && !isAtrLocIndex(cell.code)
      && cell.row === a.row
      && cell.col > lo
      && cell.col < hi
    ));
  }
  if (direction === "v" && a.col === b.col) {
    const lo = Math.min(a.row, b.row);
    const hi = Math.max(a.row, b.row);
    return (cells || []).some((cell) => (
      cell.key !== a.key
      && cell.key !== b.key
      && !isAtrLocIndex(cell.code)
      && cell.col === a.col
      && cell.row > lo
      && cell.row < hi
    ));
  }
  return false;
}

/** ATR midblock fits in and out on each end, and still clears the parallel TMC stroke. */
export function atrSchematicTile(axis) {
  return axis === "ew"
    ? { width: 172, height: 112 }
    : { width: 96, height: 156 };
}

/** Gap between the ATR stroke and the parallel TMC–TMC stroke. */
export const TMC_ATR_LANE_PX = 72;

function atrCellBetween(direction, a, b, cells) {
  if (!a || !b) return null;
  if (direction === "h" && a.row === b.row) {
    const lo = Math.min(a.col, b.col);
    const hi = Math.max(a.col, b.col);
    return (cells || []).find((cell) => (
      isAtrLocIndex(cell.code)
      && cell.key !== a.key
      && cell.key !== b.key
      && cell.row === a.row
      && cell.col > lo
      && cell.col < hi
    )) || null;
  }
  if (direction === "v" && a.col === b.col) {
    const lo = Math.min(a.row, b.row);
    const hi = Math.max(a.row, b.row);
    return (cells || []).find((cell) => (
      isAtrLocIndex(cell.code)
      && cell.key !== a.key
      && cell.key !== b.key
      && cell.col === a.col
      && cell.row > lo
      && cell.row < hi
    )) || null;
  }
  return null;
}

/**
 * Park the ATR half-rect on the ATR stroke so the TMC–TMC stroke misses the box.
 */
export function atrLaneNudge(cell, cells = []) {
  if (!isAtrLocIndex(cell?.code)) return { x: 0, y: 0 };
  const half = TMC_ATR_LANE_PX / 2;
  const tmcsCol = (cells || []).filter((item) => !isAtrLocIndex(item.code) && item.col === cell.col);
  if (tmcsCol.some((item) => item.row < cell.row) && tmcsCol.some((item) => item.row > cell.row)) {
    return { x: -half, y: 0 };
  }
  const tmcsRow = (cells || []).filter((item) => !isAtrLocIndex(item.code) && item.row === cell.row);
  if (tmcsRow.some((item) => item.col < cell.col) && tmcsRow.some((item) => item.col > cell.col)) {
    return { x: 0, y: -half };
  }
  return { x: 0, y: 0 };
}

/**
 * Two parallel strokes share the corridor center: TMC–TMC one side of
 * the axis, TMC–ATR the other, so the pair reads even.
 */
function corridorLaneShift(a, b, cells) {
  const half = TMC_ATR_LANE_PX / 2;
  if (!a || !b) return { dx: 0, dy: 0 };
  const aAtr = isAtrLocIndex(a.code);
  const bAtr = isAtrLocIndex(b.code);
  if (!aAtr && !bAtr) {
    if (a.col === b.col && atrCellBetween("v", a, b, cells)) return { dx: half, dy: 0 };
    if (a.row === b.row && atrCellBetween("h", a, b, cells)) return { dx: 0, dy: half };
    return { dx: 0, dy: 0 };
  }
  if (aAtr === bAtr) return { dx: 0, dy: 0 };
  const atr = aAtr ? a : b;
  const nudge = atrLaneNudge(atr, cells);
  return { dx: nudge.x, dy: nudge.y };
}

function schematicTileBox(cell, tileW, tileH, pitchX, pitchY, links = [], cells = []) {
  const size = isAtrLocIndex(cell?.code)
    ? atrSchematicTile(atrThroughAxisForSchematicCell(cell, links, cells))
    : { width: tileW, height: tileH };
  const nudge = atrLaneNudge(cell, cells);
  const left = cell.col * pitchX + (tileW - size.width) / 2 + nudge.x;
  const top = cell.row * pitchY + (tileH - size.height) / 2 + nudge.y;
  return { left, top, right: left + size.width, bottom: top + size.height };
}

/** N/S/E/W on the drawn block, including the ATR tile size and lane nudge. */
function schematicEdgeAnchor(cell, side, tileW, tileH, pitchX, pitchY, links = [], cells = []) {
  const box = schematicTileBox(cell, tileW, tileH, pitchX, pitchY, links, cells);
  const cx = (box.left + box.right) / 2;
  const cy = (box.top + box.bottom) / 2;
  if (side === "north") return { x: cx, y: box.top };
  if (side === "south") return { x: cx, y: box.bottom };
  if (side === "west") return { x: box.left, y: cy };
  if (side === "east") return { x: box.right, y: cy };
  return { x: cx, y: cy };
}

function refreshLinkAdjacent(cells, links = []) {
  const at = new Map(cells.map((cell) => [cell.key, cell]));
  return (links || []).map((link) => {
    const a = at.get(link.aCellKey);
    const b = at.get(link.bCellKey);
    if (!a || !b) return link;
    const sides = link.sideA && link.sideB
      ? { sideA: link.sideA, sideB: link.sideB }
      : (sidesForSchematicPair(...orderSchematicPair(a, b)) || {});
    const next = {
      ...link,
      sideA: sides.sideA || link.sideA,
      sideB: sides.sideB || link.sideB,
    };
    return { ...next, ...schematicLinkFit(next, a, b, cells, links) };
  });
}

/** Empty-slot window around the current blocks, so a drag can sit beside them. */
export function globalViewDropRect(cells = [], pad = 1, extra = null) {
  const list = [...(cells || [])];
  if (extra && Number.isFinite(Number(extra.row)) && Number.isFinite(Number(extra.col))) {
    list.push({ row: extra.row, col: extra.col });
  }
  if (!list.length) return { minRow: 0, minCol: 0, maxRow: 0, maxCol: 0 };
  const rows = list.map((cell) => Number(cell.row) || 0);
  const cols = list.map((cell) => Number(cell.col) || 0);
  const p = Math.max(0, Number(pad) || 0);
  return {
    minRow: Math.min(...rows) - p,
    minCol: Math.min(...cols) - p,
    maxRow: Math.max(...rows) + p,
    maxCol: Math.max(...cols) + p,
  };
}

/** Shift schematic slots so the drop-rect origin sits at 0,0 for CSS/SVG. */
export function shiftSchematicCells(cells = [], originRow = 0, originCol = 0) {
  if (!originRow && !originCol) return cells;
  return (cells || []).map((cell) => ({
    ...cell,
    row: cell.row - originRow,
    col: cell.col - originCol,
  }));
}

function orderSchematicPair(a, b) {
  if (a.col !== b.col) return a.col < b.col ? [a, b] : [b, a];
  return a.row <= b.row ? [a, b] : [b, a];
}

/**
 * Facing legs for a schematic pair. West then north is end A.
 * A shared row is EB/WB, a shared column is SB/NB, and a diagonal is a turn
 * (leave north/south on A, enter east/west on B) so the sheet can draw an L.
 */
export function sidesForSchematicPair(first, second) {
  if (!first || !second || first.key === second.key) return null;
  const dRow = second.row - first.row;
  const dCol = second.col - first.col;
  if (!dRow && !dCol) return null;
  if (!dRow) return { direction: "h", sideA: "east", sideB: "west" };
  if (!dCol) return { direction: "v", sideA: "south", sideB: "north" };
  return {
    direction: Math.abs(dCol) >= Math.abs(dRow) ? "h" : "v",
    sideA: dRow > 0 ? "south" : "north",
    sideB: dCol > 0 ? "west" : "east",
  };
}

function schematicLinkRecord(first, second, sideA, sideB, extra = {}) {
  const direction = connectionBends(sideA, sideB)
    ? (Math.abs(second.col - first.col) >= Math.abs(second.row - first.row) ? "h" : "v")
    : (sideA === "east" || sideA === "west" ? "h" : "v");
  return {
    key: `${direction}-${first.key}-${second.key}-${sideA}-${sideB}`,
    direction,
    aCellKey: first.key,
    bCellKey: second.key,
    sideA,
    sideB,
    adjacent: schematicLinkAdjacent(direction, first, second, sideA, sideB),
    street: "",
    ...extra,
  };
}

/**
 * A new schematic link on a shared row (WB/EB), a shared column (NB/SB), or a
 * diagonal turn. West/north is always end A so bound labels stay consistent.
 */
export function makeGlobalViewLink(cells = [], aKey, bKey) {
  const at = new Map(cells.map((cell) => [cell.key, cell]));
  const a = at.get(aKey);
  const b = at.get(bKey);
  if (!a || !b || a.key === b.key) return null;
  const [first, second] = orderSchematicPair(a, b);
  const sides = sidesForSchematicPair(first, second);
  if (!sides) return null;
  return schematicLinkRecord(first, second, sides.sideA, sides.sideB);
}

/**
 * A link from two chosen N/S/E/W dots. The user picked the legs, so those
 * sides win over the geometry guess.
 */
export function makeGlobalViewLinkFromLegs(cells = [], aKey, aSide, bKey, bSide) {
  const at = new Map(cells.map((cell) => [cell.key, cell]));
  const a = at.get(aKey);
  const b = at.get(bKey);
  const sideFrom = normalizeSide(aSide);
  const sideTo = normalizeSide(bSide);
  if (!a || !b || a.key === b.key || !sideFrom || !sideTo) return null;
  const [first, second] = orderSchematicPair(a, b);
  const sideA = first.key === a.key ? sideFrom : sideTo;
  const sideB = first.key === a.key ? sideTo : sideFrom;
  return schematicLinkRecord(first, second, sideA, sideB, { manual: true });
}

/** Loc codes and N/S/E/W for a Global View link, so Grid and Iterate can store it. */
export function corridorOverrideSpecFromGlobalViewLink(layout, link) {
  const cells = layout?.cells || [];
  const codeByPinId = layout?.codeByPinId || {};
  const at = new Map(cells.map((cell) => [cell.key, cell]));
  const a = at.get(link?.aCellKey);
  const b = at.get(link?.bCellKey);
  const codeA = a?.code || codeByPinId[link?.aCellKey] || "";
  const codeB = b?.code || codeByPinId[link?.bCellKey] || "";
  if (!codeA || !codeB || codeA === codeB) return null;
  const sides = link?.sideA && link?.sideB
    ? { sideA: link.sideA, sideB: link.sideB }
    : sidesForSchematicPair(a, b);
  return {
    a: codeA,
    b: codeB,
    fromSide: sides?.sideA,
    toSide: sides?.sideB,
  };
}

function nearestCell(cells, self) {
  const dist = (item) => Math.abs(item.row - self.row) + Math.abs(item.col - self.col);
  return (cells || []).reduce((best, cell) => {
    if (!best || dist(cell) < dist(best)) return cell;
    return best;
  }, null);
}

/**
 * Connect targets: the nearest block on a side or a diagonal that is not
 * already linked. A partner more than GLOBAL_VIEW_MAX_GAP blank cells away is
 * too far — the button would sit in empty space. A taken N/S/E/W dash also
 * blocks that Connect, so Grid and Iterate keep one occupancy per side.
 */
function withinConnectReach(self, cell) {
  const span = Math.max(Math.abs(cell.row - self.row), Math.abs(cell.col - self.col));
  return span > 0 && span <= GLOBAL_VIEW_MAX_GAP + 1;
}

function occupiedSchematicSides(links = []) {
  const byCell = new Map();
  const add = (cellKey, side) => {
    if (!cellKey || !side) return;
    if (!byCell.has(cellKey)) byCell.set(cellKey, new Set());
    byCell.get(cellKey).add(side);
  };
  for (const link of links || []) {
    add(link.aCellKey, link.sideA || (link.direction === "v" ? "south" : "east"));
    add(link.bCellKey, link.sideB || (link.direction === "v" ? "north" : "west"));
  }
  return byCell;
}

/** Through-street axis from the N/S or E/W dashes already on this block. */
export function atrSchematicAxisFromOccupiedLegs(cellKey, links = []) {
  if (!cellKey) return "";
  const occupied = occupiedSchematicSides(links).get(cellKey);
  if (!occupied?.size) return "";
  const ns = occupied.has("north") || occupied.has("south");
  const ew = occupied.has("east") || occupied.has("west");
  if (ns && !ew) return "ns";
  if (ew && !ns) return "ew";
  return "";
}

function schematicLinkUsesLeg(link, cellKey, side) {
  if (!link || !cellKey || !side) return false;
  return (link.aCellKey === cellKey && link.sideA === side)
    || (link.bCellKey === cellKey && link.sideB === side);
}

function schematicLinkSideKeys(link) {
  if (!link?.aCellKey || !link?.bCellKey) return [];
  const sideA = normalizeSide(link.sideA) || (link.direction === "v" ? "south" : "east");
  const sideB = normalizeSide(link.sideB) || (link.direction === "v" ? "north" : "west");
  return [`${link.aCellKey}:${sideA}`, `${link.bCellKey}:${sideB}`];
}

function schematicLinkSharesOccupiedSide(link, occupied) {
  return schematicLinkSideKeys(link).some((key) => occupied.has(key));
}

function markSchematicLinkSides(link, occupied) {
  for (const key of schematicLinkSideKeys(link)) occupied.add(key);
}

function cellLooksAtr(cell, code) {
  return isAtrLocIndex(cell?.code) || isAtrLocIndex(code);
}

/** Mixed ATR + TMC on the sheet — dual-corridor hover only applies then. */
export function globalViewSheetHasAtrAndTmc(cells = []) {
  let atr = false;
  let tmc = false;
  for (const cell of cells || []) {
    if (isAtrLocIndex(cell?.code)) atr = true;
    else if (cell?.code) tmc = true;
    if (atr && tmc) return true;
  }
  return false;
}

function atrBetweenTmcCells(tmcA, tmcB, cells, links = []) {
  if (!tmcA || !tmcB) return null;
  const onSpan = atrCellBetween("v", tmcA, tmcB, cells) || atrCellBetween("h", tmcA, tmcB, cells);
  if (onSpan) return onSpan;
  return (cells || []).find((cell) => {
    if (!isAtrLocIndex(cell?.code)) return false;
    let hitA = false;
    let hitB = false;
    for (const link of links || []) {
      const ends = [link.aCellKey, link.bCellKey];
      if (!ends.includes(cell.key)) continue;
      if (ends.includes(tmcA.key)) hitA = true;
      if (ends.includes(tmcB.key)) hitB = true;
    }
    return hitA && hitB;
  }) || null;
}

/**
 * When an ATR sits between two TMCs, one stroke is the TMC corridor and the
 * other is the ATR midblock. Empty when that packed pair is not on the sheet.
 */
export function globalViewLinkConnectionRole(link, cells = [], links = []) {
  if (!link || !globalViewSheetHasAtrAndTmc(cells)) return "";
  const byKey = new Map((cells || []).map((cell) => [cell.key, cell]));
  const a = byKey.get(link.aCellKey);
  const b = byKey.get(link.bCellKey);
  if (!a || !b) return "";
  const aAtr = cellLooksAtr(a, link.aCode);
  const bAtr = cellLooksAtr(b, link.bCode);
  if (!aAtr && !bAtr) {
    return atrBetweenTmcCells(a, b, cells, links) ? "tmc" : "";
  }
  if (aAtr === bAtr) return "";
  const atr = aAtr ? a : b;
  const tmc = aAtr ? b : a;
  const spansAtr = (links || []).some((row) => {
    if (!row || row.key === link.key) return false;
    const ra = byKey.get(row.aCellKey);
    const rb = byKey.get(row.bCellKey);
    if (!ra || !rb || cellLooksAtr(ra, row.aCode) || cellLooksAtr(rb, row.bCode)) return false;
    return atrBetweenTmcCells(ra, rb, cells, links)?.key === atr.key;
  });
  if (spansAtr) return "atr";
  // The TMC–TMC stroke may already be gone. The ATR is still between two TMCs,
  // so this remaining dash is still the ATR midblock and the vacant TMC dots
  // must stay so that line can be put back.
  const otherTmc = (cells || []).some((cell) => (
    cell
    && cell.key !== tmc.key
    && !isAtrLocIndex(cell.code)
    && atrBetweenTmcCells(tmc, cell, cells, links)?.key === atr.key
  ));
  return otherTmc ? "atr" : "";
}

export function globalViewLinkHoverTitle(link, cells = [], links = []) {
  const role = globalViewLinkConnectionRole(link, cells, links);
  if (role === "tmc") return "This line is for TMC connection";
  if (role === "atr") return "This line is for ATR connection";
  return "";
}

/** Parallel TMC–TMC and TMC–ATR strokes on the same midblock must both survive edit. */
export function globalViewLinksAreDualCorridorMates(link, other, cells = [], links = []) {
  if (!link || !other || link.key === other.key) return false;
  const role = globalViewLinkConnectionRole(link, cells, links);
  const otherRole = globalViewLinkConnectionRole(other, cells, links);
  if (!role || !otherRole || role === otherRole) return false;
  const ends = new Set([link.aCellKey, link.bCellKey]);
  return ends.has(other.aCellKey) || ends.has(other.bCellKey);
}

/**
 * After one of the two midblock strokes is unconnected, that TMC leg still
 * looks occupied. Keep a vacant dot so the missing TMC or ATR line can return.
 */
export function globalViewDualCorridorAllowsVacantDot(cell, side, cells = [], links = []) {
  if (!cell?.key || !side || isAtrLocIndex(cell.code)) return false;
  const onSide = (links || []).filter((link) => schematicLinkUsesLeg(link, cell.key, side));
  if (!onSide.length) return false;
  const hasTmc = (links || []).some((link) => (
    (link.aCellKey === cell.key || link.bCellKey === cell.key)
    && globalViewLinkConnectionRole(link, cells, links) === "tmc"
  ));
  const hasAtr = (links || []).some((link) => (
    (link.aCellKey === cell.key || link.bCellKey === cell.key)
    && globalViewLinkConnectionRole(link, cells, links) === "atr"
  ));
  const atrOnSide = onSide.some((link) => globalViewLinkConnectionRole(link, cells, links) === "atr");
  const tmcOnSide = onSide.some((link) => globalViewLinkConnectionRole(link, cells, links) === "tmc");
  if (atrOnSide && !hasTmc) return true;
  if (tmcOnSide && !hasAtr) return true;
  return false;
}

const VACANT_LEG_SIDES = ["north", "south", "east", "west"];
const VACANT_LEG_OUTSET = 10;

/**
 * ATR midblock axis on the schematic: follow the occupied legs, else the road
 * it sits on (`cell.atrAxis`), else a dash on this cell. Defaults to north–south.
 * Sharing a packed row with another location is not a corridor — latitude
 * parking can seat two ATRs on one row while each still runs north–south.
 */
export function atrThroughAxisForSchematicCell(cell, links = [], cells = []) {
  if (!cell) return "ns";
  const fromLegs = atrSchematicAxisFromOccupiedLegs(cell.key, links);
  if (fromLegs) return fromLegs;
  if (cell.atrAxis === "ns" || cell.atrAxis === "ew") return cell.atrAxis;
  for (const link of links || []) {
    const hit = link?.aCellKey === cell.key || link?.bCellKey === cell.key;
    if (!hit) continue;
    if (link.direction === "h") return "ew";
    if (link.direction === "v") return "ns";
  }
  return "ns";
}

/**
 * One dot per free N/S/E/W on a location block. Occupied legs stay blank so
 * Edit Mode can drag from a vacant dot to another location's vacant dot.
 */
export function globalViewVacantLegDots(cells = [], links = [], {
  tileW = 172,
  tileH = 156,
  pitchX = 320,
  pitchY = 244,
  outset = VACANT_LEG_OUTSET,
} = {}) {
  const occupied = occupiedSchematicSides(links);
  const out = [];
  for (const cell of cells || []) {
    const taken = occupied.get(cell.key) || new Set();
    const sides = isAtrLocIndex(cell.code)
      ? atrPhysicalSides(atrThroughAxisForSchematicCell(cell, links, cells))
      : VACANT_LEG_SIDES;
    for (const side of sides) {
      if (taken.has(side) && !globalViewDualCorridorAllowsVacantDot(cell, side, cells, links)) continue;
      const point = schematicEdgeAnchor(cell, side, tileW, tileH, pitchX, pitchY, links, cells);
      const n = outwardOf(side);
      out.push({
        key: `${cell.key}:${side}`,
        cellKey: cell.key,
        code: cell.code || "",
        side,
        left: point.x + n.x * outset,
        top: point.y + n.y * outset,
      });
    }
  }
  return out;
}

/** Nearest vacant-leg dot within `radius` sheet pixels, or null. */
export function hitGlobalViewVacantLeg(dots = [], x, y, radius = 28) {
  let best = null;
  let bestDist = radius;
  for (const dot of dots || []) {
    const dist = Math.hypot(dot.left - x, dot.top - y);
    if (dist <= bestDist) {
      best = dot;
      bestDist = dist;
    }
  }
  return best;
}

export function globalViewConnectCandidates(cells = [], links = [], cellKey, row, col) {
  const preview = (cells || []).map((cell) => (
    cell.key === cellKey ? { ...cell, row, col } : cell
  ));
  const self = preview.find((cell) => cell.key === cellKey);
  if (!self) return [];
  const taken = new Set();
  for (const link of links || []) {
    taken.add(pairEndsKey(link.aCellKey, link.bCellKey));
  }
  const occupied = occupiedSchematicSides(links);
  const others = preview.filter((cell) => cell.key !== cellKey);
  const nearest = [
    nearestCell(others.filter((cell) => cell.row === self.row && cell.col > self.col), self),
    nearestCell(others.filter((cell) => cell.row === self.row && cell.col < self.col), self),
    nearestCell(others.filter((cell) => cell.col === self.col && cell.row > self.row), self),
    nearestCell(others.filter((cell) => cell.col === self.col && cell.row < self.row), self),
    nearestCell(others.filter((cell) => cell.row < self.row && cell.col > self.col), self),
    nearestCell(others.filter((cell) => cell.row < self.row && cell.col < self.col), self),
    nearestCell(others.filter((cell) => cell.row > self.row && cell.col > self.col), self),
    nearestCell(others.filter((cell) => cell.row > self.row && cell.col < self.col), self),
  ];
  const out = [];
  for (const cell of nearest) {
    if (!cell || !withinConnectReach(self, cell) || taken.has(pairEndsKey(cellKey, cell.key))) continue;
    const link = makeGlobalViewLink(preview, cellKey, cell.key);
    if (!link) continue;
    if (occupied.get(link.aCellKey)?.has(link.sideA)) continue;
    if (occupied.get(link.bCellKey)?.has(link.sideB)) continue;
    out.push({ ...link, partnerKey: cell.key, partnerCode: cell.code });
  }
  return out;
}

/** Every still-open Connect around these blocks — a middle location can join both sides. */
export function globalViewConnectCandidatesForKeys(cells = [], links = [], keys = []) {
  const seen = new Set();
  const out = [];
  for (const key of keys || []) {
    const cell = (cells || []).find((item) => item.key === key);
    if (!cell) continue;
    for (const item of globalViewConnectCandidates(cells, links, key, cell.row, cell.col)) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      out.push(item);
    }
  }
  return out;
}

/** Every location reachable through current connections, including the start. */
export function globalViewGroupKeys(cells = [], links = [], cellKey) {
  if (!cellKey) return [];
  const members = new Set([cellKey]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const link of links || []) {
      const hasA = members.has(link.aCellKey);
      const hasB = members.has(link.bCellKey);
      if (hasA === hasB) continue;
      members.add(hasA ? link.bCellKey : link.aCellKey);
      grew = true;
    }
  }
  return [...members].filter((key) => (cells || []).some((cell) => cell.key === key));
}

/**
 * Moves a connected group by a row/col delta. Returns null when that would
 * land on a location that is not in the group, so the drag stays valid.
 */
export function shiftGlobalViewGroup(cells = [], keys = [], dRow = 0, dCol = 0) {
  const group = new Set(keys);
  const members = (cells || []).filter((cell) => group.has(cell.key));
  if (!members.length) return cells;
  let rowShift = Number(dRow) || 0;
  let colShift = Number(dCol) || 0;
  const minRow = Math.min(...members.map((cell) => cell.row + rowShift));
  const minCol = Math.min(...members.map((cell) => cell.col + colShift));
  if (minRow < 0) rowShift -= minRow;
  if (minCol < 0) colShift -= minCol;
  const nextByKey = new Map(
    members.map((cell) => [cell.key, { row: cell.row + rowShift, col: cell.col + colShift }]),
  );
  const foreign = new Set(
    (cells || []).filter((cell) => !group.has(cell.key)).map((cell) => `${cell.row}|${cell.col}`),
  );
  for (const spot of nextByKey.values()) {
    if (foreign.has(`${spot.row}|${spot.col}`)) return null;
  }
  return (cells || []).map((cell) => (nextByKey.has(cell.key) ? { ...cell, ...nextByKey.get(cell.key) } : cell));
}

/** Drop onto an empty slot, or swap if another location already sits there. */
export function dropGlobalViewCell(cells = [], cellKey, row, col) {
  const from = (cells || []).find((cell) => cell.key === cellKey);
  if (!from) return cells;
  const occupant = (cells || []).find((cell) => cell.key !== cellKey && cell.row === row && cell.col === col);
  const next = (cells || []).map((cell) => {
    if (cell.key === cellKey) return { ...cell, row, col };
    if (occupant && cell.key === occupant.key) return { ...cell, row: from.row, col: from.col };
    return cell;
  });
  return normalizeSchematicCells(next);
}

/** Translate a connected group, or swap when the dragged location is alone. */
export function dropGlobalViewGroup(cells = [], keys = [], grabbedKey, row, col) {
  const from = (cells || []).find((cell) => cell.key === grabbedKey);
  if (!from) return cells;
  if ((keys || []).length <= 1) return dropGlobalViewCell(cells, grabbedKey, row, col);
  return shiftGlobalViewGroup(cells, keys, row - from.row, col - from.col) || cells;
}

const GLOBAL_VIEW_CELL_POS_MAX = 200;

function globalViewLayoutCellsSource(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const nested = raw.cells;
  if (nested && typeof nested === "object" && !Array.isArray(nested) && nested.row == null && nested.col == null) {
    return nested;
  }
  return raw;
}

/** Loc-code → { row, col } so schematic positions survive close/reopen (pin UUIDs do not). */
export function sanitizeGlobalViewCellPositions(raw) {
  const source = globalViewLayoutCellsSource(raw);
  const out = {};
  for (const [code, pos] of Object.entries(source)) {
    if (code === "cells" || code === "links") continue;
    const loc = normalizeLocIndex(code);
    if (!loc || !pos || typeof pos !== "object" || Array.isArray(pos)) continue;
    const row = Number(pos.row);
    const col = Number(pos.col);
    if (!Number.isInteger(row) || !Number.isInteger(col)) continue;
    if (Math.abs(row) > GLOBAL_VIEW_CELL_POS_MAX || Math.abs(col) > GLOBAL_VIEW_CELL_POS_MAX) continue;
    out[loc] = { row, col };
  }
  return out;
}

/** False when current locs were added after the last save (TMC joined an ATR sheet). */
export function savedSchematicCoversCells(saved, cells = []) {
  const map = sanitizeGlobalViewCellPositions(saved);
  if (!Object.keys(map).length) return false;
  return (cells || []).every((cell) => {
    const code = normalizeLocIndex(cell?.code);
    return !code || Boolean(map[code]);
  });
}

function drawnTmcPairKeys(layout = {}) {
  const codes = layout.codeByPinId || {};
  const byKey = new Map((layout.cells || []).map((cell) => [cell.key, cell]));
  return new Set(
    globalViewDrawnLinks(layout.links).map((link) => {
      const a = normalizeLocIndex(codes[link?.aCellKey] || byKey.get(link?.aCellKey)?.code);
      const b = normalizeLocIndex(codes[link?.bCellKey] || byKey.get(link?.bCellKey)?.code);
      if (!a || !b || isAtrLocIndex(a) || isAtrLocIndex(b)) return "";
      return locPairKey(a, b);
    }).filter(Boolean),
  );
}

/** False when parked slots would hide a TMC–TMC corridor the auto lattice draws. */
export function savedSchematicKeepsAutoTmcCorridors(autoLayout, saved) {
  const autoKeys = drawnTmcPairKeys(autoLayout);
  if (!autoKeys.size) return true;
  const placed = applyGlobalViewCellPositions(autoLayout.cells, saved);
  const byKey = new Map(placed.map((cell) => [cell.key, cell]));
  const links = (autoLayout.links || []).map((link) => ({
    ...link,
    ...schematicLinkFit(
      link,
      byKey.get(link.aCellKey),
      byKey.get(link.bCellKey),
      placed,
      autoLayout.links,
    ),
  }));
  const placedKeys = drawnTmcPairKeys({ ...autoLayout, cells: placed, links });
  for (const key of autoKeys) {
    if (!placedKeys.has(key)) return false;
  }
  return true;
}

/** Apply a save only when it still has every loc and still draws every auto TMC–TMC. */
export function savedSchematicShouldApply(saved, autoLayout) {
  return savedSchematicCoversCells(saved, autoLayout?.cells)
    && savedSchematicKeepsAutoTmcCorridors(autoLayout, saved);
}

/** Saved N/S/E/W dashes, so an L is not rebuilt as the auto neighbor line. */
export function sanitizeGlobalViewLinks(raw) {
  const list = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === "object" && Array.isArray(raw.links) ? raw.links : []);
  const out = [];
  const seen = new Set();
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    const a = normalizeLocIndex(row.a);
    const b = normalizeLocIndex(row.b);
    const fromSide = normalizeSide(row.fromSide);
    const toSide = normalizeSide(row.toSide);
    if (!a || !b || a === b || !fromSide || !toSide) continue;
    const key = locLegPairKey(a, fromSide, b, toSide);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ a, b, fromSide, toSide });
  }
  return out;
}

export function sanitizeGlobalViewLayout(raw) {
  return {
    cells: sanitizeGlobalViewCellPositions(raw),
    links: sanitizeGlobalViewLinks(raw),
  };
}

export function snapshotGlobalViewCellPositions(cells = []) {
  const out = {};
  for (const cell of cells || []) {
    const code = normalizeLocIndex(cell?.code);
    if (!code) continue;
    const row = Number(cell.row);
    const col = Number(cell.col);
    if (!Number.isInteger(row) || !Number.isInteger(col)) continue;
    out[code] = { row, col };
  }
  return out;
}

export function snapshotGlobalViewLinks(layout = {}) {
  const out = [];
  const seen = new Set();
  for (const link of layout.links || []) {
    const spec = corridorOverrideSpecFromGlobalViewLink(layout, link);
    if (!spec?.a || !spec?.b || !spec.fromSide || !spec.toSide) continue;
    const key = locLegPairKey(spec.a, spec.fromSide, spec.b, spec.toSide);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      a: spec.a,
      b: spec.b,
      fromSide: spec.fromSide,
      toSide: spec.toSide,
    });
  }
  return out;
}

export function snapshotGlobalViewLayout(layout = {}) {
  return {
    cells: snapshotGlobalViewCellPositions(layout.cells),
    links: snapshotGlobalViewLinks(layout),
  };
}

function savedLegSet(savedLinks) {
  const legs = new Set();
  for (const row of savedLinks || []) {
    if (row?.a && row.fromSide) legs.add(`${row.a}|${row.fromSide}`);
    if (row?.b && row.toSide) legs.add(`${row.b}|${row.toSide}`);
  }
  return legs;
}

/** The saved sheet already drew this dash, so leaving it out of the save was a choice. */
function savedSheetCouldDraw(layout, link) {
  const cells = layout?.cells || [];
  const a = cells.find((cell) => cell.key === link?.aCellKey);
  const b = cells.find((cell) => cell.key === link?.bCellKey);
  if (!a || !b || !cellsShareAxis(link?.direction, a, b)) return false;
  return !cellSitsBetween(link.direction, a, b, cells);
}

/** A saved dash already leaves this auto link's N/S/E/W, so the user replaced it. */
function savedDashUsesAutoLeg(layout, link, savedLegs) {
  const spec = corridorOverrideSpecFromGlobalViewLink(layout, link);
  if (!spec) return false;
  const a = normalizeLocIndex(spec.a);
  const b = normalizeLocIndex(spec.b);
  const fromSide = normalizeSide(spec.fromSide);
  const toSide = normalizeSide(spec.toSide);
  return (a && fromSide && savedLegs.has(`${a}|${fromSide}`))
    || (b && toSide && savedLegs.has(`${b}|${toSide}`));
}

function linkDegree(links, cellKey) {
  let count = 0;
  for (const link of links || []) {
    if (link?.aCellKey === cellKey || link?.bCellKey === cellKey) count += 1;
  }
  return count;
}

function straightMoveBreaks(mover, nextRow, nextCol, links, cells) {
  const at = new Map((cells || []).map((cell) => [cell.key, cell]));
  for (const link of links || []) {
    if (connectionBends(link?.sideA, link?.sideB)) continue;
    const otherKey = link.aCellKey === mover.key ? link.bCellKey
      : link.bCellKey === mover.key ? link.aCellKey : "";
    if (!otherKey) continue;
    const other = at.get(otherKey);
    if (!other) continue;
    const aligned = link.direction === "h" ? mover.row === other.row : mover.col === other.col;
    if (!aligned) continue;
    const still = link.direction === "h" ? nextRow === other.row : nextCol === other.col;
    if (!still) return true;
  }
  return false;
}

function corridorSpanOpen(cells, direction, row, col, anchor, moverKey) {
  const lo = direction === "h" ? Math.min(col, anchor.col) : Math.min(row, anchor.row);
  const hi = direction === "h" ? Math.max(col, anchor.col) : Math.max(row, anchor.row);
  return !(cells || []).some((cell) => {
    if (cell.key === anchor.key || cell.key === moverKey || isAtrLocIndex(cell.code)) return false;
    if (direction === "h") return cell.row === row && cell.col > lo && cell.col < hi;
    return cell.col === col && cell.row > lo && cell.row < hi;
  });
}

function seatTarget(mover, anchor, direction) {
  return {
    row: direction === "h" ? anchor.row : mover.row,
    col: direction === "v" ? anchor.col : mover.col,
  };
}

function seatOptionWorks(mover, anchor, direction, cells, links) {
  const next = seatTarget(mover, anchor, direction);
  if (next.row === mover.row && next.col === mover.col) return false;
  const occupied = (cells || []).some((cell) => (
    cell.key !== mover.key && cell.row === next.row && cell.col === next.col
  ));
  if (occupied) return false;
  if (straightMoveBreaks(mover, next.row, next.col, links, cells)) return false;
  return corridorSpanOpen(cells, direction, next.row, next.col, anchor, mover.key);
}

function pickSeatMove(a, b, direction, cells, links) {
  const options = [
    { mover: a, anchor: b },
    { mover: b, anchor: a },
  ].filter((option) => seatOptionWorks(option.mover, option.anchor, direction, cells, links));
  options.sort((left, right) => linkDegree(links, left.mover.key) - linkDegree(links, right.mover.key));
  return options[0] || null;
}

/**
 * A same-road pair the last save never stored stays on the sheet. A pair whose
 * leg the save already gave to a different dash stays removed (the L wins).
 * Restore only runs on a save the current loc set can still use.
 */
export function globalViewEditsFromSavedLinks(layout = {}, savedLinks = []) {
  const links = sanitizeGlobalViewLinks(savedLinks);
  if (!links.length) return { added: [], removedKeys: [] };
  const pinIdByCode = layout.pinIdByCode || {};
  const cellByCode = new Map(
    (layout.cells || []).map((cell) => [normalizeLocIndex(cell?.code), cell]),
  );
  const keyFor = (code) => {
    const loc = normalizeLocIndex(code);
    return pinIdByCode[loc] || cellByCode.get(loc)?.key || "";
  };
  const savedEnds = new Set(links.map((row) => locPairKey(row.a, row.b)).filter(Boolean));
  const savedLocs = new Set();
  for (const row of links) {
    if (row?.a) savedLocs.add(row.a);
    if (row?.b) savedLocs.add(row.b);
  }
  const savedLegs = savedLegSet(links);
  const removedKeys = [];
  for (const link of layout.links || []) {
    const spec = corridorOverrideSpecFromGlobalViewLink(layout, link);
    const ends = spec ? locPairKey(spec.a, spec.b) : "";
    if (!ends || savedEnds.has(ends)) continue;
    const a = normalizeLocIndex(spec?.a);
    const b = normalizeLocIndex(spec?.b);
    // A loc the save never had (TMC added after an ATR sheet) is a new corridor, not an unconnect.
    if (!a || !b || !savedLocs.has(a) || !savedLocs.has(b)) continue;
    const replaced = savedDashUsesAutoLeg(layout, link, savedLegs);
    const shown = savedSheetCouldDraw(layout, link);
    if (!replaced && !shown) continue;
    if (link?.key) removedKeys.push(link.key);
  }
  const added = [];
  for (const row of links) {
    const aCellKey = keyFor(row.a);
    const bCellKey = keyFor(row.b);
    if (!aCellKey || !bCellKey || aCellKey === bCellKey) continue;
    added.push({
      aCellKey,
      bCellKey,
      sideA: row.fromSide,
      sideB: row.toSide,
    });
  }
  return { added, removedKeys };
}

/**
 * Slide a straight corridor the save never had onto one row or column so the
 * dash can draw. A block that already shares an axis with another dash stays.
 */
export function seatNewStraightCorridors(layout = {}, savedLinks = []) {
  const saved = sanitizeGlobalViewLinks(savedLinks);
  if (!saved.length || !layout?.links?.length) return layout;
  const savedEnds = new Set(saved.map((row) => locPairKey(row.a, row.b)).filter(Boolean));
  const cells = (layout.cells || []).map((cell) => ({ ...cell }));
  const byKey = new Map(cells.map((cell) => [cell.key, cell]));
  let moved = false;
  for (const link of layout.links) {
    if (connectionBends(link?.sideA, link?.sideB)) continue;
    if (link?.direction !== "h" && link?.direction !== "v") continue;
    const spec = corridorOverrideSpecFromGlobalViewLink({ ...layout, cells }, link);
    const ends = spec ? locPairKey(spec.a, spec.b) : "";
    if (!ends || savedEnds.has(ends)) continue;
    const a = byKey.get(link.aCellKey);
    const b = byKey.get(link.bCellKey);
    if (!a || !b) continue;
    const shares = link.direction === "h" ? a.row === b.row : a.col === b.col;
    if (shares) continue;
    const choice = pickSeatMove(a, b, link.direction, cells, layout.links);
    if (!choice) continue;
    const live = byKey.get(choice.mover.key);
    const next = seatTarget(live, choice.anchor, link.direction);
    live.row = next.row;
    live.col = next.col;
    moved = true;
  }
  if (!moved) return layout;
  const nextCells = normalizeSchematicCells(cells);
  return {
    ...layout,
    cells: nextCells,
    links: refreshLinkAdjacent(nextCells, layout.links),
    rowCount: nextCells.length ? Math.max(...nextCells.map((cell) => cell.row)) + 1 : 0,
    colCount: nextCells.length ? Math.max(...nextCells.map((cell) => cell.col)) + 1 : 0,
  };
}

export function applyGlobalViewCellPositions(cells = [], saved = {}) {
  const map = sanitizeGlobalViewCellPositions(saved);
  if (!Object.keys(map).length) return cells;
  let changed = false;
  const next = (cells || []).map((cell) => {
    const code = normalizeLocIndex(cell?.code);
    const pos = code ? map[code] : null;
    if (!pos) return cell;
    if (cell.row === pos.row && cell.col === pos.col) return cell;
    changed = true;
    return { ...cell, row: pos.row, col: pos.col };
  });
  return changed ? next : cells;
}

/**
 * Applies session edits on top of the auto lattice: moved blocks, unconnected
 * pairs, and pairs the user joined. The auto layout is not run again, so a
 * drag does not reshuffle the rest of the sheet.
 */
export function applyGlobalViewEdits(layout = {}, {
  cells = null,
  removedKeys = [],
  added = [],
} = {}) {
  const nextCells = normalizeSchematicCells(cells || layout.cells || []);
  const removed = new Set(removedKeys || []);
  const allLinks = layout.links || [];
  const occupiedSides = new Set();
  const seen = new Set();
  const accepted = [];
  const take = (link) => {
    const legs = schematicLegPairKey(link.aCellKey, link.sideA, link.bCellKey, link.sideB)
      || pairEndsKey(link.aCellKey, link.bCellKey);
    if (legs && seen.has(legs)) return false;
    if (schematicLinkSharesOccupiedSide(link, occupiedSides)) {
      const roleLinks = [...allLinks, ...accepted, link];
      const mates = accepted.some((row) => (
        globalViewLinksAreDualCorridorMates(link, row, nextCells, roleLinks)
      ));
      if (!mates) return false;
    }
    if (legs) seen.add(legs);
    markSchematicLinkSides(link, occupiedSides);
    accepted.push(link);
    return true;
  };
  // Vacant-leg joins occupy first so they keep the percentage and the auto
  // dash that already used one of those N/S/E/W sides is dropped.
  for (const pair of added || []) {
    const link = pair.sideA && pair.sideB
      ? makeGlobalViewLinkFromLegs(nextCells, pair.aCellKey, pair.sideA, pair.bCellKey, pair.sideB)
      : makeGlobalViewLink(nextCells, pair.aCellKey, pair.bCellKey);
    if (link) take(link);
  }
  for (const link of allLinks) {
    if (linkMatchesRemovedKey(link, removed)) continue;
    const legs = schematicLegPairKey(link.aCellKey, link.sideA, link.bCellKey, link.sideB);
    const matched = legs && added.some((pair) => (
      schematicLegPairKey(pair.aCellKey, pair.sideA, pair.bCellKey, pair.sideB) === legs
    ));
    take(matched ? { ...link, manual: true } : link);
  }
  const links = refreshLinkAdjacent(nextCells, accepted);
  return {
    ...layout,
    cells: nextCells,
    links,
    rowCount: nextCells.length ? Math.max(...nextCells.map((cell) => cell.row)) + 1 : 0,
    colCount: nextCells.length ? Math.max(...nextCells.map((cell) => cell.col)) + 1 : 0,
  };
}

function polylineLength(points) {
  let total = 0;
  for (let i = 1; i < (points || []).length; i += 1) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return total;
}

function pointAlongPolyline(points, distance) {
  if (!points?.length) return { x: 0, y: 0 };
  if (points.length === 1) return { x: points[0].x, y: points[0].y };
  let remain = distance;
  for (let i = 1; i < points.length; i += 1) {
    const ax = points[i - 1].x;
    const ay = points[i - 1].y;
    const bx = points[i].x;
    const by = points[i].y;
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 0.5) continue;
    if (remain <= len || i === points.length - 1) {
      const t = Math.max(0, Math.min(1, remain / len));
      return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
    }
    remain -= len;
  }
  const last = points[points.length - 1];
  return { x: last.x, y: last.y };
}

/** North–south columns sit on the line; the loc boxes already name the pair. */
export function globalViewLinkChipShowsTitle(stack) {
  return stack !== "v";
}

/** Pixel box of the percentage group (pair title + chips). */
export function globalViewLinkChipBox(link) {
  const pair = `Loc ${link?.aCode || "000"} ↔ Loc ${link?.bCode || "000"}`;
  const pairW = Math.ceil(pair.length * 6.2 + 16);
  const stack = globalViewChipStack(link);
  const showTitle = globalViewLinkChipShowsTitle(stack);
  const comparisons = Array.isArray(link?.comparisons) && link.comparisons.length
    ? link.comparisons
    : [{}];
  const sizes = comparisons.map((entry) => globalViewComparisonChipSize(entry, stack));
  if (stack === "h") {
    let width = pairW;
    for (const size of sizes) width = Math.max(width, size.width);
    const height = 22 + Math.max(1, comparisons.length) * 24;
    return { width, height, halfW: Math.ceil(width / 2), halfH: Math.ceil(height / 2) };
  }
  const colsW = sizes.reduce((sum, size) => sum + size.width + 6, 0);
  const colH = sizes.reduce((max, size) => Math.max(max, size.height), 28);
  const width = showTitle ? Math.max(pairW, colsW) : colsW;
  const height = (showTitle ? 22 : 0) + colH;
  return {
    width,
    height,
    halfW: Math.ceil(width / 2),
    halfH: Math.ceil(height / 2),
  };
}

/** Half-size of a centered percentage chip (title + comparison rows). */
function chipHalfSize(link) {
  const box = globalViewLinkChipBox(link);
  return { halfW: box.halfW, halfH: box.halfH };
}

/** How far a turn must run out of its leg before the chip clears that block. */
function bendLeadFor(link) {
  const box = globalViewLinkChipBox(link);
  const side = link?.sideA;
  const along = side === "north" || side === "south" ? box.height : box.width;
  return along + 20;
}

/** True when a centered chip rectangle covers a location block. */
function chipOverlapsTiles(cx, cy, halfW, halfH, cells, tileBoxFn, pad = 4, ignoreKeys = null) {
  const left = cx - halfW;
  const right = cx + halfW;
  const top = cy - halfH;
  const bottom = cy + halfH;
  for (const cell of cells || []) {
    if (ignoreKeys?.has?.(cell.key)) continue;
    const box = tileBoxFn(cell.row, cell.col);
    if (
      right >= box.left - pad
      && left <= box.right + pad
      && bottom >= box.top - pad
      && top <= box.bottom + pad
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Pick a point near the drawn path where the full chip clears every stranger
 * block. Tries the path first, then small gutter offsets, so a line that
 * skirts another location does not cover that box with percentages.
 */
function placeChipClearOfTiles(points, cells, tileBoxFn, halfW, halfH, ignoreKeys = null, pointOnTileFn = null, extraBlock = null) {
  const total = polylineLength(points);
  if (total < 1) {
    const fallback = points?.[0] || { x: 0, y: 0 };
    return fallback;
  }
  const clear = (x, y) => {
    if (pointOnTileFn?.(x, y)) return false;
    if (extraBlock?.(x, y)) return false;
    return !chipOverlapsTiles(x, y, halfW, halfH, cells, tileBoxFn, 4, ignoreKeys);
  };
  const segments = [];
  for (let i = 1; i < points.length; i += 1) {
    const len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    if (len < 1) continue;
    segments.push({ i, len });
  }
  segments.sort((a, b) => b.len - a.len);
  const samples = [];
  for (let t = 0.5; t >= 0.15; t -= 0.05) samples.push(Number(t.toFixed(2)));
  for (let t = 0.55; t <= 0.85; t += 0.05) samples.push(Number(t.toFixed(2)));
  for (const seg of segments) {
    const from = points[seg.i - 1];
    const to = points[seg.i];
    for (const t of samples) {
      const x = from.x + (to.x - from.x) * t;
      const y = from.y + (to.y - from.y) * t;
      if (clear(x, y)) return { x, y };
    }
  }
  const along = [];
  for (let t = 0.35; t <= 0.65; t += 0.05) {
    along.push(pointAlongPolyline(points, total * t));
  }
  const offsets = [
    [0, 0],
    [0, 36], [0, -36], [36, 0], [-36, 0],
    [0, 56], [0, -56], [56, 0], [-56, 0],
    [28, 28], [28, -28], [-28, 28], [-28, -28],
    [0, 80], [0, -80], [80, 0], [-80, 0],
  ];
  for (const point of along) {
    for (const [dx, dy] of offsets) {
      const x = point.x + dx;
      const y = point.y + dy;
      if (clear(x, y)) return { x, y };
    }
  }
  return pointAlongPolyline(points, total / 2);
}

/**
 * Pixel placement for connection chips. A straight link sits in the gutter
 * on that line. An elbow sits on the drawn path itself, so the percentages
 * stay with the line whatever shape it takes. A chip never covers a
 * location block — including one the line only passes near.
 */
function chipBoxesOverlap(a, b, pad = 8) {
  const boxA = chipHalfSize(a.link);
  const boxB = chipHalfSize(b.link);
  return Math.abs(a.left - b.left) < boxA.halfW + boxB.halfW + pad
    && Math.abs(a.top - b.top) < boxA.halfH + boxB.halfH + pad;
}

function chipEndIsAtr(chip, end, at) {
  const code = end === "a" ? chip.link?.aCode : chip.link?.bCode;
  if (isAtrLocIndex(code)) return true;
  const key = end === "a" ? chip.link?.aCellKey : chip.link?.bCellKey;
  return isAtrLocIndex(at.get(key)?.code);
}

function atrTmcChip(chip, at) {
  return chipEndIsAtr(chip, "a", at) !== chipEndIsAtr(chip, "b", at);
}

function slideClearsChip(chip, left, top, clearChip, pointOnTile) {
  const { halfW, halfH } = chipHalfSize(chip.link);
  return !pointOnTile(left, top) && clearChip(left, top, halfW, halfH, null);
}

/**
 * An ATR–TMC percentage sits in the gap above a TMC that also has a TMC–TMC
 * percentage beside it. Slide the TMC–TMC chip along its own link until the
 * two chips no longer share that corner.
 */
function separateAtrJunctionChips(chips, at, clearChip, pointOnTile) {
  for (let guard = 0; guard < 12; guard += 1) {
    let moved = false;
    for (const atr of chips) {
      if (!atrTmcChip(atr, at)) continue;
      const ends = new Set([atr.link.aCellKey, atr.link.bCellKey]);
      for (const tmc of chips) {
        if (tmc === atr || atrTmcChip(tmc, at)) continue;
        if (isAtrLocIndex(tmc.link?.aCode) || isAtrLocIndex(tmc.link?.bCode)) continue;
        const shared = [tmc.link.aCellKey, tmc.link.bCellKey].find((key) => ends.has(key));
        if (!shared || !chipBoxesOverlap(atr, tmc, 36)) continue;
        const otherKey = tmc.link.aCellKey === shared ? tmc.link.bCellKey : tmc.link.aCellKey;
        const sharedCell = at.get(shared);
        const otherCell = at.get(otherKey);
        if (!sharedCell || !otherCell) continue;
        const along = tmc.link.direction === "v";
        const atrBox = chipHalfSize(atr.link);
        const tmcBox = chipHalfSize(tmc.link);
        const stepAlong = (along ? atrBox.halfH + tmcBox.halfH : atrBox.halfW + tmcBox.halfW) + 16;
        const dx = along ? 0 : (otherCell.col >= sharedCell.col ? stepAlong : -stepAlong);
        const dy = along ? (otherCell.row >= sharedCell.row ? stepAlong : -stepAlong) : 0;
        let nextLeft = tmc.left + dx;
        let nextTop = tmc.top + dy;
        if (!slideClearsChip(tmc, nextLeft, nextTop, clearChip, pointOnTile)) {
          const side = along ? TMC_ATR_LANE_PX : 0;
          const down = along ? 0 : TMC_ATR_LANE_PX;
          nextLeft = tmc.left + (dx || side);
          nextTop = tmc.top + (dy || down);
          if (!slideClearsChip(tmc, nextLeft, nextTop, clearChip, pointOnTile)) continue;
        }
        tmc.left = nextLeft;
        tmc.top = nextTop;
        moved = true;
      }
    }
    if (!moved) return;
  }
}

export function placeGlobalViewLinkChips(cells = [], links = [], {
  tileW = 172,
  tileH = 156,
  pitchX = 320,
  pitchY = 244,
} = {}) {
  const occupied = new Set((cells || []).map((cell) => `${cell.row}|${cell.col}`));
  const at = new Map((cells || []).map((cell) => [cell.key, cell]));
  const tileBox = (row, col) => {
    const cell = (cells || []).find((item) => item.row === row && item.col === col);
    if (cell) return schematicTileBox(cell, tileW, tileH, pitchX, pitchY, links, cells);
    return {
      left: col * pitchX,
      top: row * pitchY,
      right: col * pitchX + tileW,
      bottom: row * pitchY + tileH,
    };
  };
  const pointOnTile = (x, y) => {
    for (const cell of cells || []) {
      const box = schematicTileBox(cell, tileW, tileH, pitchX, pitchY, links, cells);
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return true;
    }
    return false;
  };

  const slotFor = (link, a, b) => {
    // TMC–TMC that runs past an ATR keeps the far-TMC gutter. Parking the
    // chip on the ATR cell drops it into the packed ATR–TMC gap (a003–009).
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
    if (slot.kind === "lane") {
      return {
        left: slot.col * pitchX + tileW / 2,
        top: slot.row * pitchY + tileH / 2,
      };
    }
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

  const clearChip = (x, y, halfW, halfH, ignoreKeys) => (
    !chipOverlapsTiles(x, y, halfW, halfH, cells, tileBox, 4, ignoreKeys)
  );
  const hitsPlacedChip = (x, y, halfW, halfH) => out.some((chip) => {
    const box = chipHalfSize(chip.link);
    return Math.abs(x - chip.left) < halfW + box.halfW + 8
      && Math.abs(y - chip.top) < halfH + box.halfH + 8;
  });
  const segmentList = (link) => {
    if (linkDrawsAsElbow(link, at.get(link.aCellKey), at.get(link.bCellKey))) return elbows.get(link.key) || [];
    const ends = straightLinkEnds(at.get(link.aCellKey), at.get(link.bCellKey), tileW, tileH, pitchX, pitchY, cells);
    return ends ? [{ x: ends.x1, y: ends.y1 }, { x: ends.x2, y: ends.y2 }] : [];
  };
  // A percentage that sits on another connection's stroke reads as that pair.
  const onForeignLine = (ownKey, x, y) => {
    for (const other of raw) {
      if (other.link.key === ownKey) continue;
      const points = segmentList(other.link);
      for (let i = 1; i < points.length; i += 1) {
        if (pointSegmentDistance(x, y, points[i - 1], points[i]) < 14) return true;
      }
    }
    return false;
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
      cellA: a,
      cellB: b,
    });
  }

  const groups = new Map();
  const bends = [];
  for (const item of raw) {
    // An elbow is drawn on its own path, so it must not shove the straight
    // percentage off the middle of the line it actually belongs to.
    if (linkDrawsAsElbow(item.link, item.cellA, item.cellB)) {
      bends.push(item);
      continue;
    }
    const key = `${item.slot.kind}|${item.slot.row}|${item.slot.col}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const elbows = plannedElbowPoints(cells, links, tileW, tileH, pitchX, pitchY);
  const out = [];
  for (const group of [...groups.values(), ...bends.map((item) => [item])]) {
    group.sort((left, right) => String(left.link.key).localeCompare(String(right.link.key)));
    const mid = (group.length - 1) / 2;
    for (let i = 0; i < group.length; i += 1) {
      const item = group[i];
      const pixel = pixelFor(item.slot);
      const stack = i - mid;
      const verticalLink = item.link.direction === "v";
      // One step has to clear the whole chip. A bound row is ~22px under a
      // 16px pair label; a sideways stack has to clear the pair label width.
      const rows = Math.max(1, Array.isArray(item.link.comparisons) ? item.link.comparisons.length : 1);
      const step = verticalLink ? 136 : 16 + rows * 22;
      const { halfW, halfH } = chipHalfSize(item.link);
      let left = verticalLink ? pixel.left + stack * step : pixel.left;
      let top = verticalLink ? pixel.top : pixel.top + stack * step;
      // An elbow's gutter is not on the drawn path. Sit on the path so the
      // percentages stay with the line when it turns, and keep the whole chip
      // off every location block — including the two ends of this link.
      if (linkDrawsAsElbow(item.link, item.cellA, item.cellB)) {
        const points = elbows.get(item.link.key) || pointsForLegLink(
          item.cellA,
          item.cellB,
          item.link.sideA,
          item.link.sideB,
          tileW,
          tileH,
          pitchX,
          pitchY,
          cells,
          bendLeadFor(item.link),
          [],
        );
        const onLine = placeChipClearOfTiles(
          points, cells, tileBox, halfW, halfH, null, pointOnTile,
          (x, y) => hitsPlacedChip(x, y, halfW, halfH) || onForeignLine(item.link.key, x, y),
        );
        left = onLine.x;
        top = onLine.y;
      } else {
        const shift = corridorLaneShift(item.cellA, item.cellB, cells);
        left += shift.dx;
        top += shift.dy;
        if (pointOnTile(left, top) || !clearChip(left, top, halfW, halfH, null)) {
          // Last-resort nudge into the nearest gutter so a stack never covers a block.
          if (verticalLink) top = item.slot.row * pitchY + tileH + (pitchY - tileH) / 2;
          else left = item.slot.col * pitchX + tileW + (pitchX - tileW) / 2;
        }
        // An across connection names its partner, so the chip is much taller than
        // the gap it sits in and covers the block it points at. NB/SB moves up,
        // WB/EB moves left, but never onto any location block (center) or a
        // stranger box (full chip).
        if (item.link.adjacent === false) {
          const nudge = 80;
          const nextLeft = verticalLink ? left : left - nudge;
          const nextTop = verticalLink ? top - nudge : top;
          if (
            !pointOnTile(nextLeft, nextTop)
            && clearChip(nextLeft, nextTop, halfW, halfH, null)
          ) {
            left = nextLeft;
            top = nextTop;
          }
        }
        if (pointOnTile(left, top) || !clearChip(left, top, halfW, halfH, null)) {
          const fallback = placeChipClearOfTiles(
            [{ x: left, y: top }, { x: left + (verticalLink ? 0 : 40), y: top + (verticalLink ? 40 : 0) }],
            cells,
            tileBox,
            halfW,
            halfH,
            null,
            pointOnTile,
          );
          left = fallback.x;
          top = fallback.y;
        }
      }
      const park = globalViewParkChipNudge(item.link);
      out.push({
        key: item.link.key,
        left: left + park.dx,
        top: top + park.dy,
        arrow: item.arrow,
        link: item.link,
        slotKey: `${item.slot.kind}|${item.slot.row}|${item.slot.col}`,
      });
    }
  }
  separateAtrJunctionChips(out, at, clearChip, pointOnTile);
  return out;
}

/**
 * Links the sheet should draw. A pair on the same row or column follows the
 * grid even when a blank block sits between them. A plain diagonal chord
 * (opposite legs, no shared axis) is skipped because it cuts across other
 * locations. A turn (south→west, …) is kept: those sit on a diagonal on
 * purpose so the L can leave each connected leg.
 */
export function globalViewDrawnLinks(links = []) {
  return (links || []).filter((link) => {
    if (linkRoutesByLegs(link)) return true;
    if (link?.aligned === true) return true;
    if (link?.aligned === false) return false;
    return link?.adjacent !== false;
  });
}

/**
 * Links whose blocks share a side. A pair the lattice could not seat together
 * is still in the data, but a straight line between those blocks cuts across
 * other locations. The grid never draws that chord.
 */
export function globalViewFaceLinks(links = []) {
  return (links || []).filter((link) => link?.adjacent !== false);
}

function edgeAnchor(cell, side, tileW, tileH, pitchX, pitchY) {
  const left = cell.col * pitchX;
  const top = cell.row * pitchY;
  const cx = left + tileW / 2;
  const cy = top + tileH / 2;
  if (side === "north") return { x: cx, y: top };
  if (side === "south") return { x: cx, y: top + tileH };
  if (side === "west") return { x: left, y: cy };
  if (side === "east") return { x: left + tileW, y: cy };
  return { x: cx, y: cy };
}

function nudgeOut(side, point, gap) {
  if (side === "north") return { x: point.x, y: point.y - gap };
  if (side === "south") return { x: point.x, y: point.y + gap };
  if (side === "west") return { x: point.x - gap, y: point.y };
  if (side === "east") return { x: point.x + gap, y: point.y };
  return point;
}

function dedupePoints(points) {
  const out = [];
  for (const point of points) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.x - point.x) < 0.5 && Math.abs(prev.y - point.y) < 0.5) continue;
    out.push(point);
  }
  return out;
}

function outwardOf(side) {
  if (side === "north") return { x: 0, y: -1 };
  if (side === "south") return { x: 0, y: 1 };
  if (side === "west") return { x: -1, y: 0 };
  if (side === "east") return { x: 1, y: 0 };
  return { x: 0, y: 0 };
}

function tileRect(cell, tileW, tileH, pitchX, pitchY) {
  const left = cell.col * pitchX;
  const top = cell.row * pitchY;
  return { left, top, right: left + tileW, bottom: top + tileH };
}

/** Gap kept between a line and any location it does not actually connect. */
const ROUTE_GAP = 40;

function inflateRect(rect, pad) {
  return {
    left: rect.left - pad,
    top: rect.top - pad,
    right: rect.right + pad,
    bottom: rect.bottom + pad,
  };
}

/** True when the open segment crosses the inside of a location block. */
function segmentHitsRect(p, q, rect) {
  const minX = rect.left + 1;
  const maxX = rect.right - 1;
  const minY = rect.top + 1;
  const maxY = rect.bottom - 1;
  if (maxX <= minX || maxY <= minY) return false;
  let u1 = 0;
  let u2 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const edges = [
    [-dx, p.x - minX],
    [dx, maxX - p.x],
    [-dy, p.y - minY],
    [dy, maxY - p.y],
  ];
  for (const [pi, qi] of edges) {
    if (Math.abs(pi) < 1e-9) {
      if (qi < 0) return false;
    } else {
      const t = qi / pi;
      if (pi < 0) {
        if (t > u2) return false;
        if (t > u1) u1 = t;
      } else {
        if (t < u1) return false;
        if (t < u2) u2 = t;
      }
    }
  }
  return u1 < u2 && u2 > 0 && u1 < 1;
}

function segmentsClear(points, rects) {
  for (let i = 1; i < points.length; i += 1) {
    if (rects.some((rect) => segmentHitsRect(points[i - 1], points[i], rect))) return false;
  }
  return true;
}

function movesOut(side, from, to) {
  const dir = outwardOf(side);
  const vx = to.x - from.x;
  const vy = to.y - from.y;
  if (Math.hypot(vx, vy) < 1) return true;
  return vx * dir.x + vy * dir.y > 0.5;
}

function movesIn(side, from, to) {
  const dir = outwardOf(side);
  const vx = to.x - from.x;
  const vy = to.y - from.y;
  if (Math.hypot(vx, vy) < 1) return true;
  return vx * dir.x + vy * dir.y < -0.5;
}

/**
 * One elbow. The line leaves the first leg and stays on that heading until
 * it can turn once into the other leg. When that L would cross a block, it
 * still runs out of the first leg first and turns in the gutter beside the
 * second leg. A long percentage must not push that gutter run onto a
 * location the link does not connect.
 */
function bendLinkPoints(cellA, cellB, sideA, sideB, tileW, tileH, pitchX, pitchY, cells = [], lead = 16, busy = []) {
  const chipLead = Math.max(16, lead);
  const a = edgeAnchor(cellA, sideA, tileW, tileH, pitchX, pitchY);
  const b = edgeAnchor(cellB, sideB, tileW, tileH, pitchX, pitchY);
  const placed = (cells && cells.length ? cells : [cellA, cellB])
    .filter((cell) => Number.isFinite(cell?.col) && Number.isFinite(cell?.row));
  const blocks = placed.map((cell) => tileRect(cell, tileW, tileH, pitchX, pitchY));
  const strangers = placed
    .filter((cell) => cell !== cellA && cell !== cellB && cell.key !== cellA?.key && cell.key !== cellB?.key)
    .map((cell) => inflateRect(tileRect(cell, tileW, tileH, pitchX, pitchY), ROUTE_GAP));
  const lanes = Array.isArray(busy) ? busy : [];
  const routeClear = (points) => (
    segmentsClear(points, blocks)
    && segmentsClear(points, strangers)
    && segmentsClear(points, lanes)
  );
  const dir = outwardOf(sideA);
  const vertical = dir.y !== 0;
  const corner = vertical ? { x: a.x, y: b.y } : { x: b.x, y: a.y };
  const pure = dedupePoints([a, corner, b]);
  if (movesOut(sideA, a, corner) && movesIn(sideB, corner, b) && routeClear(pure)) {
    return pure;
  }

  // Approach the destination by a small gap. The chip width is not used here:
  // a wide label used to park the long leg on the next location's edge.
  const bOut = nudgeOut(sideB, b, ROUTE_GAP);
  const origin = vertical ? a.y : a.x;
  const port = vertical ? b.y : b.x;
  const sign = vertical ? dir.y : dir.x;
  const want = Math.max(ROUTE_GAP, (port - origin) * sign);
  const at = (dist) => (vertical
    ? { x: a.x, y: a.y + dir.y * dist }
    : { x: a.x + dir.x * dist, y: a.y });
  const pathFor = (dist) => {
    const turn = at(dist);
    const via = vertical ? { x: bOut.x, y: turn.y } : { x: turn.x, y: bOut.y };
    return dedupePoints([a, turn, via, bOut, b]);
  };
  let maxClear = Math.min(chipLead, Math.max(0, want));
  const ideal = maxClear;
  if (maxClear > 0 && !routeClear(pathFor(maxClear))) {
    let lo = 0;
    let hi = maxClear;
    let clear = 0;
    for (let i = 0; i < 16; i += 1) {
      const mid = (lo + hi) / 2;
      if (routeClear(pathFor(mid))) {
        clear = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    maxClear = clear;
  }
  // Stopping at the last legal pixel parks the long leg on the next location,
  // and that location's own percentage then covers the line. Sit in the middle
  // of the open gap instead.
  let travel = maxClear;
  if (maxClear + 8 < ideal) {
    const preferred = Math.max(ROUTE_GAP, maxClear * 0.5);
    if (routeClear(pathFor(preferred))) {
      travel = preferred;
    } else {
      let lo = preferred;
      let hi = maxClear;
      let best = maxClear;
      for (let i = 0; i < 12; i += 1) {
        const mid = (lo + hi) / 2;
        if (routeClear(pathFor(mid))) {
          best = mid;
          hi = mid;
        } else {
          lo = mid;
        }
      }
      travel = best;
    }
  }
  const chosen = pathFor(travel);
  // A lane that only exists by collapsing onto the leg is worse than crossing.
  // Keep the open route when every separated lane is blocked.
  if (lanes.length && (travel < 8 || !segmentsClear(chosen, lanes))) {
    return bendLinkPoints(cellA, cellB, sideA, sideB, tileW, tileH, pitchX, pitchY, cells, lead, []);
  }
  return chosen;
}

function pathConnectsEnds(points, start, end, slop = 3) {
  if (!points || points.length < 2 || !start || !end) return false;
  const first = points[0];
  const last = points[points.length - 1];
  return Math.hypot(first.x - start.x, first.y - start.y) < slop
    && Math.hypot(last.x - end.x, last.y - end.y) < slop;
}

/**
 * Always a complete orthogonal path from one chosen leg to the other.
 * Used when the tight L would miss the far block or run off the sheet.
 */
function routeBetweenLegs(cellA, cellB, sideA, sideB, tileW, tileH, pitchX, pitchY) {
  const a = edgeAnchor(cellA, sideA, tileW, tileH, pitchX, pitchY);
  const b = edgeAnchor(cellB, sideB, tileW, tileH, pitchX, pitchY);
  const lead = 28;
  const aOut = nudgeOut(sideA, a, lead);
  const bOut = nudgeOut(sideB, b, lead);
  const midX = (aOut.x + bOut.x) / 2;
  const midY = (aOut.y + bOut.y) / 2;
  const candidates = [
    dedupePoints([a, aOut, { x: aOut.x, y: bOut.y }, bOut, b]),
    dedupePoints([a, aOut, { x: bOut.x, y: aOut.y }, bOut, b]),
    dedupePoints([a, aOut, { x: aOut.x, y: midY }, { x: bOut.x, y: midY }, bOut, b]),
    dedupePoints([a, aOut, { x: midX, y: aOut.y }, { x: midX, y: bOut.y }, bOut, b]),
  ];
  const score = (points) => {
    let len = 0;
    for (let i = 1; i < points.length; i += 1) {
      len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    const minX = Math.min(...points.map((point) => point.x));
    const minY = Math.min(...points.map((point) => point.y));
    const outside = (minX < 0 ? -minX : 0) + (minY < 0 ? -minY : 0);
    return outside * 10000 + len;
  };
  let best = candidates[0];
  let bestScore = Infinity;
  for (const points of candidates) {
    if (points.length < 2) continue;
    const next = score(points);
    if (next < bestScore) {
      best = points;
      bestScore = next;
    }
  }
  return best;
}

function pointsForLegLink(cellA, cellB, sideA, sideB, tileW, tileH, pitchX, pitchY, cells, lead, busy) {
  const start = edgeAnchor(cellA, sideA, tileW, tileH, pitchX, pitchY);
  const end = edgeAnchor(cellB, sideB, tileW, tileH, pitchX, pitchY);
  const routed = bendLinkPoints(
    cellA, cellB, sideA, sideB, tileW, tileH, pitchX, pitchY, cells, lead, busy,
  );
  if (pathConnectsEnds(routed, start, end)) return routed;
  return routeBetweenLegs(cellA, cellB, sideA, sideB, tileW, tileH, pitchX, pitchY);
}

/** Keep the next elbow off a line that already belongs to another connection. */
const LANE_PAD = 22;

function laneRect(p, q) {
  return {
    left: Math.min(p.x, q.x) - LANE_PAD,
    right: Math.max(p.x, q.x) + LANE_PAD,
    top: Math.min(p.y, q.y) - LANE_PAD,
    bottom: Math.max(p.y, q.y) + LANE_PAD,
  };
}

/** Parallel runs closer than this look like one line and share one percentage. */
const LINE_SPREAD = 84;

function pointSegmentDistance(px, py, from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1) return Math.hypot(px - from.x, py - from.y);
  const t = Math.max(0, Math.min(1, ((px - from.x) * dx + (py - from.y) * dy) / len2));
  return Math.hypot(px - (from.x + t * dx), py - (from.y + t * dy));
}

function pushSegment(busySegs, from, to) {
  if (Math.hypot(to.x - from.x, to.y - from.y) < 12) return;
  busySegs.push({ x1: from.x, y1: from.y, x2: to.x, y2: to.y });
}

/**
 * Slide a run that sits on another connection until the two lines are far
 * enough apart for each percentage to belong to only one of them.
 */
function spreadFromBusy(points, busySegs, blockers) {
  if (!busySegs.length || points.length < 3) return points;
  const next = points.map((point) => ({ x: point.x, y: point.y }));
  let moved = false;
  for (let i = 1; i < next.length; i += 1) {
    const from = next[i - 1];
    const to = next[i];
    const horizontal = Math.abs(from.y - to.y) < 1.5 && Math.abs(from.x - to.x) > 20;
    const vertical = Math.abs(from.x - to.x) < 1.5 && Math.abs(from.y - to.y) > 20;
    if (!horizontal && !vertical) continue;
    for (const seg of busySegs) {
      if (horizontal && Math.abs(seg.y1 - seg.y2) < 1.5) {
        const overlaps = Math.min(from.x, to.x) < Math.max(seg.x1, seg.x2) - 4
          && Math.max(from.x, to.x) > Math.min(seg.x1, seg.x2) + 4;
        if (!overlaps || Math.abs(from.y - seg.y1) >= LINE_SPREAD) continue;
        const target = from.y < seg.y1 ? seg.y1 - LINE_SPREAD : seg.y1 + LINE_SPREAD;
        if (i - 1 > 0) from.y = target;
        if (i < next.length - 1) to.y = target;
        moved = true;
      }
      if (vertical && Math.abs(seg.x1 - seg.x2) < 1.5) {
        const overlaps = Math.min(from.y, to.y) < Math.max(seg.y1, seg.y2) - 4
          && Math.max(from.y, to.y) > Math.min(seg.y1, seg.y2) + 4;
        if (!overlaps || Math.abs(from.x - seg.x1) >= LINE_SPREAD) continue;
        const target = from.x < seg.x1 ? seg.x1 - LINE_SPREAD : seg.x1 + LINE_SPREAD;
        if (i - 1 > 0) from.x = target;
        if (i < next.length - 1) to.x = target;
        moved = true;
      }
    }
  }
  if (!moved || !segmentsClear(next, blockers)) return points;
  return next;
}

function rememberLane(busy, points) {
  const list = points?.points || points;
  if (Array.isArray(list)) {
    for (let i = 1; i < list.length; i += 1) {
      if (Math.hypot(list[i].x - list[i - 1].x, list[i].y - list[i - 1].y) < 12) continue;
      busy.push(laneRect(list[i - 1], list[i]));
    }
    return;
  }
  if (points && Number.isFinite(points.x1) && Number.isFinite(points.x2)) {
    busy.push(laneRect({ x: points.x1, y: points.y1 }, { x: points.x2, y: points.y2 }));
  }
}

function straightLinkEnds(a, b, tileW, tileH, pitchX, pitchY, cells = []) {
  const shift = corridorLaneShift(a, b, cells);
  const x1 = a.col * pitchX + tileW / 2 + shift.dx;
  const y1 = a.row * pitchY + tileH / 2 + shift.dy;
  const x2 = b.col * pitchX + tileW / 2 + shift.dx;
  const y2 = b.row * pitchY + tileH / 2 + shift.dy;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const ux = dx / len;
  const uy = dy / len;
  const inset = Math.abs(ux) >= Math.abs(uy)
    ? (tileW / 2) / Math.max(Math.abs(ux), 1e-6)
    : (tileH / 2) / Math.max(Math.abs(uy), 1e-6);
  if (inset * 2 >= len - 1) return null;
  return {
    x1: x1 + ux * inset,
    y1: y1 + uy * inset,
    x2: x2 - ux * inset,
    y2: y2 - uy * inset,
  };
}

/**
 * Elbow polylines for every turning link. Straight connections reserve their
 * gutter first, then each elbow takes a free lane so two percentages are not
 * drawn on the same stroke.
 */
function plannedElbowPoints(cells, links, tileW, tileH, pitchX, pitchY) {
  const at = new Map((cells || []).map((cell) => [cell.key, cell]));
  const busy = [];
  const busySegs = [];
  const blockers = (cells || [])
    .filter((cell) => Number.isFinite(cell?.col) && Number.isFinite(cell?.row))
    .map((cell) => schematicTileBox(cell, tileW, tileH, pitchX, pitchY, links, cells));
  const bends = [];
  for (const link of links || []) {
    const a = at.get(link.aCellKey);
    const b = at.get(link.bCellKey);
    if (!a || !b) continue;
    if (linkDrawsAsElbow(link, a, b)) {
      bends.push(link);
      continue;
    }
    const ends = straightLinkEnds(a, b, tileW, tileH, pitchX, pitchY, cells);
    if (!ends) continue;
    rememberLane(busy, ends);
    pushSegment(busySegs, { x: ends.x1, y: ends.y1 }, { x: ends.x2, y: ends.y2 });
  }
  const paths = new Map();
  for (const link of bends) {
    const routed = pointsForLegLink(
      at.get(link.aCellKey),
      at.get(link.bCellKey),
      link.sideA,
      link.sideB,
      tileW,
      tileH,
      pitchX,
      pitchY,
      cells,
      bendLeadFor(link),
      busy,
    );
    const points = spreadFromBusy(routed, busySegs, blockers);
    paths.set(link.key, points);
    rememberLane(busy, points);
    for (let i = 1; i < points.length; i += 1) pushSegment(busySegs, points[i - 1], points[i]);
  }
  return paths;
}

/**
 * A segment between two connected blocks. Opposite legs stay a straight line.
 * An L, such as south of one location and west of the other, leaves each
 * block on that leg and turns in the gutter.
 */
export function globalViewLinkSegments(cells = [], links = [], {
  tileW = 172,
  tileH = 156,
  pitchX = 320,
  pitchY = 244,
} = {}) {
  const at = new Map((cells || []).map((cell) => [cell.key, cell]));
  const elbows = plannedElbowPoints(cells, links, tileW, tileH, pitchX, pitchY);
  const out = [];
  for (const link of links || []) {
    const a = at.get(link.aCellKey);
    const b = at.get(link.bCellKey);
    if (!a || !b) continue;
    if (linkDrawsAsElbow(link, a, b)) {
      const points = elbows.get(link.key) || [];
      if (points.length < 2) continue;
      const first = points[0];
      const last = points[points.length - 1];
      out.push({
        key: link.key,
        x1: first.x,
        y1: first.y,
        x2: last.x,
        y2: last.y,
        points,
        status: link.status || "",
      });
      continue;
    }
    const ends = straightLinkEnds(a, b, tileW, tileH, pitchX, pitchY, cells);
    if (!ends) continue;
    out.push({
      key: link.key,
      x1: ends.x1,
      y1: ends.y1,
      x2: ends.x2,
      y2: ends.y2,
      status: link.status || "",
    });
  }
  return out;
}

/**
 * Width of one percentage chip. A long count, such as 125% | +4283 | -56%,
 * is wider than the default gap and would cover the location blocks.
 */
export function globalViewComparisonChipWidth(entry) {
  const text = String(entry?.text || "");
  const bound = String(entry?.bound || "");
  const textPx = text.length * 8;
  const boundPx = bound ? bound.length * 7 + 4 : 0;
  return Math.ceil(textPx + boundPx + 24);
}

/** Tokens inside one percentage chip (`2030% | +203 | -95%`). */
export function globalViewComparisonParts(entry) {
  return String(entry?.text || "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Chip bound only: `NB → WB` shows as `NB`, same as an east-west pill. */
export function globalViewChipBoundLabel(bound) {
  const raw = String(bound || "").trim();
  if (!raw) return "";
  return raw.split(/\s*→\s*/)[0].trim().split(/\s+/)[0] || raw;
}

/** Pixel size of one comparison chip. Vertical columns for N/S and parked turns. */
export function globalViewComparisonChipSize(entry, stack) {
  if (stack === "h") {
    return { width: globalViewComparisonChipWidth(entry), height: 28 };
  }
  const parts = globalViewComparisonParts(entry);
  const bound = globalViewChipBoundLabel(entry?.bound);
  const longest = Math.max(bound.length, ...parts.map((part) => part.length), 4);
  const seps = Math.max(0, parts.length - 1);
  const width = Math.ceil(longest * 7.4 + 18);
  const height = 14 + Math.max(1, parts.length) * 14 + seps * 8 + 6;
  return { width, height };
}

/**
 * Horizontal gap between location blocks. Stays at the minimum until a
 * side-by-side percentage is wider than that gap, then opens up so the chip
 * sits between the blocks instead of covering them.
 */
function atrPackedAgainstTmc(cells = [], axis) {
  for (const atr of cells || []) {
    if (!isAtrLocIndex(atr.code)) continue;
    for (const tmc of cells || []) {
      if (isAtrLocIndex(tmc.code) || tmc.key === atr.key) continue;
      if (axis === "v" && tmc.col === atr.col && Math.abs(tmc.row - atr.row) === 1) return true;
      if (axis === "h" && tmc.row === atr.row && Math.abs(tmc.col - atr.col) === 1) return true;
    }
  }
  return false;
}

/** Extra schematic gap so ATR percentages do not sit on the TMC box. */
export const ATR_PACK_GUTTER_PX = 80;

/** Room for a TMC–TMC chip that would otherwise sit in the packed ATR–TMC gap. */
function spanningTmcChipNeed(links, axis) {
  let need = 0;
  for (const link of links || []) {
    if (isAtrLocIndex(link?.aCode) || isAtrLocIndex(link?.bCode)) continue;
    if (linkChipAxis(link) !== axis) continue;
    const a = axis === "v" ? link?.aCell?.row : link?.aCell?.col;
    const b = axis === "v" ? link?.bCell?.row : link?.bCell?.col;
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1) continue;
    need = Math.max(need, globalViewLinkChipBox(link).height + 20);
  }
  return need;
}

export function globalViewGutterX(links = [], { minGap = 148, tileW = 172, cells = [] } = {}) {
  let gap = minGap;
  if (atrPackedAgainstTmc(cells, "h")) {
    gap = Math.max(gap, minGap + ATR_PACK_GUTTER_PX + spanningTmcChipNeed(links, "h"));
  }
  for (const link of links || []) {
    const box = globalViewLinkChipBox(link);
    if (linkChipAxis(link) === "h") {
      const aCol = link?.aCell?.col;
      const bCol = link?.bCell?.col;
      if (Number.isFinite(aCol) && Number.isFinite(bCol) && Math.abs(aCol - bCol) > 1) continue;
      const need = box.width + 20;
      if (box.width > minGap && need > gap) gap = need;
      continue;
    }
    const sideRoom = Math.ceil((box.width - tileW) / 2) + 12;
    if (box.width > tileW && sideRoom > gap) gap = sideRoom;
  }
  return gap;
}

/**
 * Vertical gap between location blocks. Opens when a percentage stacked on a
 * north/south leg is taller than the default gap.
 */
export function globalViewGutterY(links = [], { minGap = 88, cells = [] } = {}) {
  let gap = minGap;
  if (atrPackedAgainstTmc(cells, "v")) {
    gap = Math.max(gap, minGap + ATR_PACK_GUTTER_PX + spanningTmcChipNeed(links, "v"));
  }
  for (const link of links || []) {
    if (linkChipAxis(link) !== "v") continue;
    const aRow = link?.aCell?.row;
    const bRow = link?.bCell?.row;
    if (Number.isFinite(aRow) && Number.isFinite(bRow) && Math.abs(aRow - bRow) > 1) continue;
    const box = globalViewLinkChipBox(link);
    const need = box.height + 20;
    if (box.height > minGap && need > gap) gap = need;
  }
  // Two turns often share one horizontal band. One chip is ~70px, so the
  // band has to fit both or the lines sit on top of each other.
  const bends = (links || []).filter((link) => connectionBends(link?.sideA, link?.sideB));
  if (bends.length >= 2) {
    const tall = bends.reduce((max, link) => Math.max(max, globalViewLinkChipBox(link).height), 0);
    const need = tall * 2 + 48;
    if (need > gap) gap = need;
  }
  return gap;
}

function linkChipAxis(link) {
  const side = link?.sideA;
  if (side === "east" || side === "west") return "h";
  if (side === "north" || side === "south") return "v";
  if (connectionBends(link?.sideA, link?.sideB)) return link?.direction === "v" ? "v" : "h";
  return link?.direction === "v" ? "v" : "h";
}

/** Screen pixels. Slim enough that a percentage chip stays readable on top. */
const CONNECTION_CORE_PX = 2.5;
const CONNECTION_CASING_PX = 3.75;

/**
 * Road-style paint for one connection. The casing is the contrast edge and
 * the core keeps the good/review color. Endpoints are not part of this.
 */
export function globalViewConnectionPaint(status, { dark = false, zoom = 1 } = {}) {
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const good = status === GLOBAL_VIEW_GOOD;
  return {
    casing: dark ? "#f8fafc" : "#0f172a",
    core: good
      ? (dark ? "#34d399" : "#047857")
      : (dark ? "#fbbf24" : "#b45309"),
    casingWidth: CONNECTION_CASING_PX / scale,
    coreWidth: CONNECTION_CORE_PX / scale,
  };
}

/**
 * Hide a Connect that would cover a percentage on the same axis.
 * A crossing percentage can share the empty box, so that Connect stays.
 */
export function omitConnectsOnTakenSlots(linkPlacements = [], connectPlacements = []) {
  const usedDirections = new Map();
  for (const item of linkPlacements || []) {
    if (!item?.slotKey) continue;
    if (!usedDirections.has(item.slotKey)) usedDirections.set(item.slotKey, new Set());
    if (item.link?.direction) usedDirections.get(item.slotKey).add(item.link.direction);
  }
  return (connectPlacements || []).filter((item) => {
    const directions = usedDirections.get(item.slotKey);
    return !directions?.has(item.link?.direction);
  });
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
    (BOUND_ORDER[boundSortKey(a.bound)] ?? 9) - (BOUND_ORDER[boundSortKey(b.bound)] ?? 9)
  ) || String(a.id).localeCompare(String(b.id)));
}

/**
 * Facing-slot comparisons for one connection, from the same In/Out values the
 * grid view shows. A straight corridor compares the opposite edges (EB/WB or
 * NB/SB). An L uses Iterate directed streams ("SB → EB", "WB → NB", …).
 */
export function globalViewComparisons(direction, aPinId, bPinId, cells = {}, nodeSlots = {}, sides = null) {
  const a = pinKey(aPinId);
  const b = pinKey(bPinId);
  if (!a || !b || a === b) return [];
  const sideA = normalizeSide(sides?.sideA) || (direction === "v" ? "south" : "east");
  const sideB = normalizeSide(sides?.sideB) || (direction === "v" ? "north" : "west");
  const slotsA = nodeSlots?.[a] || [];
  const slotsB = nodeSlots?.[b] || [];
  const valsA = cells?.[a] || {};
  const valsB = cells?.[b] || {};

  const out = [];
  if (isTurnConnectionSides(sideA, sideB)) {
    // Same as map badges / Iterate: DIF = IN − OUT (flowCompare OUT then IN).
    for (const stream of directedConnectionStreams(sideA, sideB)) {
      const inOnA = stream.inSide === "a";
      const outSlot = inOnA ? stream.slotB : stream.slotA;
      const inSlot = inOnA ? stream.slotA : stream.slotB;
      const outVals = inOnA ? valsB : valsA;
      const inVals = inOnA ? valsA : valsB;
      const outSlots = inOnA ? slotsB : slotsA;
      const inSlots = inOnA ? slotsA : slotsB;
      if (!outSlot || !inSlot) continue;
      if (!slotVisible(outSlots, outSlot) || !slotVisible(inSlots, inSlot)) continue;
      const cmp = flowCompare(outVals[outSlot], inVals[inSlot]);
      if (!cmp.text) continue;
      out.push({
        id: `${direction}-${a}-${b}-${outSlot}-${inSlot}`,
        bound: stream.title || null,
        aSlot: outSlot,
        bSlot: inSlot,
        valA: outVals[outSlot] ?? "",
        valB: inVals[inSlot] ?? "",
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

  const edgeA = APPROACH_EDGE_SLOTS[sideA];
  const edgeB = APPROACH_EDGE_SLOTS[sideB];
  const pairs = [
    { aKey: edgeA.out, bKey: edgeB.in, bound: APPROACH_BOUND[sideA] },
    { aKey: edgeA.in, bKey: edgeB.out, bound: APPROACH_BOUND[sideB] },
  ];
  for (const { aKey, bKey, bound } of pairs) {
    if (!aKey || !bKey) continue;
    if (!slotVisible(slotsA, aKey) || !slotVisible(slotsB, bKey)) continue;
    const cmp = flowCompare(valsA[aKey], valsB[bKey]);
    if (!cmp.text) continue;
    out.push({
      id: `${direction}-${a}-${b}-${aKey}-${bKey}`,
      bound: bound || comparisonBadgeBoundLabel({ aSlot: aKey, bSlot: bKey }) || null,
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
    const comparisons = globalViewComparisons(link.direction, aPinId, bPinId, cells, nodeSlots, {
      sideA: link.sideA,
      sideB: link.sideB,
    });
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

/** Interval-start minutes present in the Global View files. */
export function globalViewAvailableTimes(pinFileMap = {}) {
  const times = [];
  for (const file of Object.values(pinFileMap || {})) {
    for (const label of file?.intervals || []) {
      const mins = intervalMinutes(label);
      if (mins != null) times.push(mins);
    }
  }
  return [...new Set(times)].sort((a, b) => a - b);
}

/** Minutes included by the AM / Noon / PM / Whole day control, or a From–To pick. */
export function globalViewPeriodWindow(pinFileMap = {}, periodId = "WHOLE_DAY", custom = null) {
  const available = globalViewAvailableTimes(pinFileMap);
  const customFrom = custom?.from;
  const customTo = custom?.to;
  if (customFrom != null && customTo != null && Number.isFinite(Number(customFrom)) && Number.isFinite(Number(customTo))) {
    const from = Number(customFrom);
    const to = Number(customTo);
    if (!available.length) return { from, to };
    const snapped = snapPeriodToAvailableTimes(from, to, available);
    return { from: snapped.from, to: snapped.to };
  }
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

/**
 * Per-file interval work, kept across calls.
 *
 * Every location shows up in several connections and every connection compares
 * two bounds, so the same file used to be re-scanned once per interval per row.
 * Each file's slot values per interval are computed once here and reused, which
 * is what makes Show intervals open quickly on a big project.
 *
 * @type {WeakMap<object, Map<number, object>>}
 */
const slotsByFile = new WeakMap();

function intervalSlots(file) {
  let slots = slotsByFile.get(file);
  if (!slots) {
    slots = slotValuesByMinute(file);
    slotsByFile.set(file, slots);
  }
  return slots;
}

/** One row per aligned interval, using the same slots as the period total. */
export function globalViewIntervalRows(fileA, fileB, slotA, slotB, fromMin, toMin) {
  if (!fileA || !fileB || fromMin == null || toMin == null) return [];
  const slotsA = intervalSlots(fileA);
  const slotsB = intervalSlots(fileB);
  const minutes = unionMinutesInRange([slotsA, slotsB], fromMin, toMin);
  return minutes.map((mins) => {
    const valA = iterateSlotOrZero(slotsA.get(mins), slotA);
    const valB = iterateSlotOrZero(slotsB.get(mins), slotB);
    const cmp = flowCompare(valA, valB);
    return {
      key: String(mins),
      time: minutesToHHMM(mins),
      valA,
      valB,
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
 * Counts for the Global View day picker. Selected days add together.
 * Vehicle types are the same Flow Type checkboxes as All Flow. None checked
 * means no class counts.
 */
export function buildGlobalViewPinFileMap(pins = [], labels = {}, files = [], {
  selectedTypes = [],
  selectedDays = [],
  showPicker = false,
  countDayScope = null,
} = {}) {
  const scoped = countDayScope
    ? filterFilesByCountDays(files, selectedDays, countDayScope)
    : filterFilesByUploadDays(files, selectedDays, { showPicker: Boolean(showPicker) });
  const filesByLoc = indexFlowCompareFiles(scoped);
  const map = {};
  for (const pin of pins || []) {
    if (pin?.id == null) continue;
    const code = pinLocCode(pin, labels);
    if (!code) continue;
    const pool = flowFilesForPin(filesByLoc, code, scoped);
    const matches = selectedTypes?.length
      ? resolveFilesForPin(code, selectedTypes, pool)
      : [];
    const file = mergeFlowFiles(matches);
    if (file) map[pin.id] = file;
  }
  return map;
}

/**
 * In/Out slot totals for one period. Whole day sums every interval; AM, Noon,
 * and PM use the same windows as the All Flow period presets.
 */
export function globalViewCellsForPeriod(pinFileMap = {}, periodId = "WHOLE_DAY", custom = null) {
  const { from, to } = globalViewPeriodWindow(pinFileMap, periodId, custom);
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
