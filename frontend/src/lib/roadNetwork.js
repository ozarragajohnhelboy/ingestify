/**
 * OpenStreetMap road graph. The All Flow grid does not fetch this; corridors
 * come from Google Directions (`googleRoadCorridors.js`). These helpers still
 * turn ways into legs and pairs for tests. Distance/bearing heuristics cannot
 * tell whether two pins are joined by a road, so this pulls OpenStreetMap ways
 * around the pins (Overpass API), snaps every pin to the road nodes at its
 * intersection, then:
 *   - names each schematic leg from the road that actually leaves that side;
 *   - links two pins only when you can drive from one to the other along the
 *     same road without passing a third pinned intersection.
 *
 * Everything below the fetch is pure and unit-tested with synthetic graphs.
 */

import {
  bearingDeg,
  haversineMeters,
  normalizeStreetKey,
  streetNameForPinApproach,
} from "./flowCompareCore.js";
import { cardinalDeviationDeg, normalizeHeadingDeg } from "./pinDirectionList.js";

/** OSM highway classes that carry counted traffic (no service/parking aisles). */
export const ROAD_HIGHWAY_TYPES = [
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "living_street",
  "motorway_link",
  "trunk_link",
  "primary_link",
  "secondary_link",
  "tertiary_link",
];

/** Roads fetched this far around each pin (corridor search stays inside). */
export const ROAD_FETCH_RADIUS_M = 1600;
/** Road nodes this close to a pin belong to that pin's intersection. */
export const PIN_SNAP_RADIUS_M = 45;
/** A pin with no node in snap radius still grabs its nearest node up to here. */
export const PIN_SNAP_FALLBACK_M = 90;
/** Longest drive between two linked pins. */
export const CORRIDOR_MAX_PATH_M = 3000;
/** Drive may be this many times the straight-line gap (loops/ramps). */
export const CORRIDOR_MAX_DETOUR_RATIO = 2.2;
/** Sample a leg's bearing this far from the pin so curb curves do not skew it. */
const LEG_SAMPLE_M = 60;
const LEG_MIN_SAMPLE_M = 12;

export const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const SIDES = ["north", "east", "south", "west"];

export function roundCoord(v) {
  return Math.round(Number(v) * 1e4) / 1e4;
}

export function pinCoordKey(pin) {
  const lat = Number(pin?.lat);
  const lng = Number(pin?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  return `${roundCoord(lat).toFixed(4)},${roundCoord(lng).toFixed(4)}`;
}

function geoPins(pins) {
  return (pins || []).filter(
    (p) => p && p.id != null && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)),
  );
}

/** Stable key for a pin set (order-independent). */
export function roadNetworkCacheKey(pins) {
  return [...new Set(geoPins(pins).map(pinCoordKey))].filter(Boolean).sort().join("|");
}

export function buildOverpassQuery(coordKeys, radiusM = ROAD_FETCH_RADIUS_M) {
  const coords = (coordKeys || []).filter(Boolean).join(",");
  if (!coords) return "";
  const types = ROAD_HIGHWAY_TYPES.join("|");
  return `[out:json][timeout:25];way[highway~"^(${types})$"](around:${radiusM},${coords});out geom;`;
}

function cardinalOf(bearing) {
  const b = ((Number(bearing) % 360) + 360) % 360;
  if (b >= 315 || b < 45) return "north";
  if (b < 135) return "east";
  if (b < 225) return "south";
  return "west";
}

/** Schematic side (with per-pin tilt) that a true bearing leaves through. */
export function sideForBearing(bearing, headingDeg = 0) {
  return cardinalOf(Number(bearing) - (Number(headingDeg) || 0));
}

const STREET_ABBREV = {
  road: "Rd",
  street: "St",
  avenue: "Ave",
  boulevard: "Blvd",
  drive: "Dr",
  lane: "Ln",
  court: "Ct",
  place: "Pl",
  parkway: "Pkwy",
  highway: "Hwy",
  freeway: "Fwy",
  expressway: "Expy",
  circle: "Cir",
  terrace: "Ter",
  trail: "Trl",
  turnpike: "Tpke",
  north: "N",
  south: "S",
  east: "E",
  west: "W",
  northeast: "NE",
  northwest: "NW",
  southeast: "SE",
  southwest: "SW",
};

/** "Peck Road" → "Peck Rd", "West Valley Boulevard" → "W Valley Blvd" (Google Maps style). */
export function abbreviateStreetName(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words.join(" ");
  return words
    .map((w, i) => {
      const bare = w.replace(/[.,]+$/, "");
      const short = STREET_ABBREV[bare.toLowerCase()];
      if (!short) return w;
      const isSuffix = i === words.length - 1;
      const isDirectional = short.length <= 2;
      // Only shorten a directional at the ends ("West Valley Blvd"), never in
      // the middle of a proper name ("North Star Rd" keeps its middle words).
      if (isDirectional && !(i === 0 || isSuffix)) return w;
      if (!isDirectional && !isSuffix) return w;
      return short;
    })
    .join(" ");
}

const HIGHWAY_RANK = {
  motorway: 8,
  trunk: 7,
  primary: 6,
  secondary: 5,
  tertiary: 4,
  unclassified: 3,
  residential: 2,
  living_street: 1,
};

/* ------------------------------------------------------------------ graph */

/**
 * Undirected graph from Overpass `out geom` way elements.
 * @returns {{ nodes: Map<number, {id:number, lat:number, lng:number, adj: {to:number, way:number, len:number}[]}>, ways: Map<number, {id:number, name:string, key:string, highway:string, isLink:boolean}> }}
 */
export function buildRoadGraph(elements) {
  const nodes = new Map();
  const ways = new Map();
  for (const el of elements || []) {
    if (el?.type !== "way" || !Array.isArray(el.nodes) || !Array.isArray(el.geometry)) continue;
    const tags = el.tags || {};
    const rawName = String(tags.name || tags.ref || "").trim();
    const highway = String(tags.highway || "");
    ways.set(el.id, {
      id: el.id,
      name: abbreviateStreetName(rawName),
      key: normalizeStreetKey(rawName),
      highway,
      rank: HIGHWAY_RANK[highway.replace(/_link$/, "")] || 0,
      isLink: /_link$/.test(highway),
    });
    for (let i = 0; i < el.nodes.length; i += 1) {
      const id = el.nodes[i];
      const g = el.geometry[i];
      if (id == null || !g) continue;
      if (!nodes.has(id)) {
        nodes.set(id, { id, lat: Number(g.lat), lng: Number(g.lon), adj: [] });
      }
    }
    for (let i = 1; i < el.nodes.length; i += 1) {
      const a = nodes.get(el.nodes[i - 1]);
      const b = nodes.get(el.nodes[i]);
      if (!a || !b || a === b) continue;
      const len = haversineMeters(a, b);
      a.adj.push({ to: b.id, way: el.id, len });
      b.adj.push({ to: a.id, way: el.id, len });
    }
  }
  return { nodes, ways };
}

function distinctNeighborCount(node) {
  const seen = new Set();
  for (const e of node.adj) seen.add(e.to);
  return seen.size;
}

/* --------------------------------------------------------------- snapping */

/**
 * Give every road node near a pin to its nearest pin (dual carriageways make
 * one intersection several nodes). Pins with nothing in range grab the single
 * nearest node up to PIN_SNAP_FALLBACK_M.
 * @returns {{ owner: Map<number, string>, clusters: Map<string, Set<number>> }}
 */
export function assignPinNodes(pins, graph, radiusM = PIN_SNAP_RADIUS_M) {
  const list = geoPins(pins);
  const owner = new Map();
  const ownerDist = new Map();
  const clusters = new Map(list.map((p) => [p.id, new Set()]));
  if (!list.length || !graph?.nodes?.size) return { owner, clusters };

  const latPad = (PIN_SNAP_FALLBACK_M / 111320) * 1.05;
  const nearest = new Map();

  for (const node of graph.nodes.values()) {
    const lngPad = latPad / Math.max(0.2, Math.cos((node.lat * Math.PI) / 180));
    for (const pin of list) {
      if (Math.abs(pin.lat - node.lat) > latPad || Math.abs(pin.lng - node.lng) > lngPad) continue;
      const d = haversineMeters(pin, node);
      if (d > PIN_SNAP_FALLBACK_M) continue;
      const best = nearest.get(pin.id);
      if (!best || d < best.d) nearest.set(pin.id, { id: node.id, d });
      if (d > radiusM) continue;
      const cur = ownerDist.get(node.id);
      if (cur == null || d < cur) {
        owner.set(node.id, pin.id);
        ownerDist.set(node.id, d);
      }
    }
  }
  for (const [nodeId, pinId] of owner) clusters.get(pinId)?.add(nodeId);
  for (const pin of list) {
    if (clusters.get(pin.id).size) continue;
    const best = nearest.get(pin.id);
    if (!best || owner.has(best.id)) continue;
    owner.set(best.id, pin.id);
    clusters.get(pin.id).add(best.id);
  }
  return { owner, clusters };
}

/* ------------------------------------------------------------------- legs */

/**
 * Every road leaving a pin's intersection: which cluster node it leaves from,
 * the first outside node, its bearing sampled ~60 m out, and the street name
 * (first named way along the walk — ramps/links pick up the road they join).
 */
export function pinExits(pin, graph, owner, cluster) {
  const exits = [];
  if (!pin || !graph || !cluster) return exits;
  for (const nodeId of cluster) {
    const node = graph.nodes.get(nodeId);
    if (!node) continue;
    for (const edge of node.adj) {
      if (owner.get(edge.to) === pin.id) continue;
      let prev = node;
      let cur = graph.nodes.get(edge.to);
      if (!cur) continue;
      let name = graph.ways.get(edge.way)?.name || "";
      let wayId = edge.way;
      let steps = 0;
      while (cur && haversineMeters(pin, cur) < LEG_SAMPLE_M && steps < 40) {
        steps += 1;
        const options = cur.adj.filter((e) => e.to !== prev.id && e.to !== cur.id);
        let next = null;
        if (options.length === 1) {
          next = options[0];
        } else if (options.length > 1) {
          next = options.find((e) => e.way === wayId) || null;
        }
        if (!next || owner.get(next.to) != null) break;
        if (!name) name = graph.ways.get(next.way)?.name || "";
        wayId = next.way;
        prev = cur;
        cur = graph.nodes.get(next.to);
      }
      if (!cur || haversineMeters(pin, cur) < LEG_MIN_SAMPLE_M) continue;
      exits.push({
        node: nodeId,
        to: edge.to,
        way: edge.way,
        bearing: bearingDeg(pin, cur),
        name,
        key: normalizeStreetKey(name),
        rank: graph.ways.get(edge.way)?.rank || 0,
      });
    }
  }
  return exits;
}

/** Tilt in (−90, 90] that draws a road of this true axis vertically (N–S). */
function headingForVerticalAxis(axisDeg) {
  const a = ((Number(axisDeg) % 180) + 180) % 180;
  return a > 90 ? a - 180 : a;
}

/**
 * Tilt so the pin's main road draws vertical (N–S).
 * Priority: the Locations List NS street (so neighbours on a ~45° road all
 * fold the same way), else its EW street drawn horizontal, else the axis with
 * the most exits / highest road class, folded to ±45 like the manual dial.
 */
export function defaultHeadingFromExits(exits, { nsKey = "", ewKey = "" } = {}) {
  if (!exits?.length) return 0;
  const groups = [];
  for (const ex of exits) {
    const axis = ((ex.bearing % 180) + 180) % 180;
    let hit = null;
    for (const g of groups) {
      let delta = Math.abs(g.axis - axis);
      if (delta > 90) delta = 180 - delta;
      if (delta <= 20) {
        hit = g;
        break;
      }
    }
    if (!hit) {
      hit = { axis, count: 0, named: 0, rank: 0, keys: new Set() };
      groups.push(hit);
    }
    hit.count += 1;
    hit.named += ex.name ? 1 : 0;
    hit.rank = Math.max(hit.rank, ex.rank || 0);
    if (ex.key) hit.keys.add(ex.key);
  }
  if (nsKey) {
    const g = groups.find((grp) => grp.keys.has(nsKey));
    if (g) return headingForVerticalAxis(g.axis);
  }
  if (ewKey) {
    const g = groups.find((grp) => grp.keys.has(ewKey));
    if (g) return headingForVerticalAxis(g.axis + 90);
  }
  groups.sort((a, b) => (b.count - a.count) || (b.named - a.named) || (b.rank - a.rank));
  return cardinalDeviationDeg(groups[0].axis);
}

/**
 * Street per schematic side from exits; majority name wins per side.
 * @returns {{ legs: Record<string, {name:string, bearing:number, count:number}>, sideByExit: Map<string, string> }}
 */
export function legsFromExits(exits, headingDeg = 0) {
  const votes = new Map();
  const sideByExit = new Map();
  for (const ex of exits || []) {
    const side = sideForBearing(ex.bearing, headingDeg);
    sideByExit.set(`${ex.node}|${ex.to}`, side);
    if (!votes.has(side)) votes.set(side, { names: new Map(), bearings: [], count: 0 });
    const v = votes.get(side);
    v.count += 1;
    v.bearings.push(ex.bearing);
    if (ex.key) {
      const cur = v.names.get(ex.key) || { name: ex.name, n: 0 };
      cur.n += 1;
      v.names.set(ex.key, cur);
    }
  }
  const legs = {};
  for (const [side, v] of votes) {
    let best = null;
    for (const cand of v.names.values()) {
      if (!best || cand.n > best.n) best = cand;
    }
    const sx = v.bearings.reduce((s, b) => s + Math.sin((b * Math.PI) / 180), 0);
    const cx = v.bearings.reduce((s, b) => s + Math.cos((b * Math.PI) / 180), 0);
    const bearing = ((Math.atan2(sx, cx) * 180) / Math.PI + 360) % 360;
    legs[side] = { name: best?.name || "", bearing, count: v.count };
  }
  return { legs, sideByExit };
}

/* -------------------------------------------------------------- corridors */

class MinHeap {
  constructor() {
    this.items = [];
  }

  push(item) {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].dist <= a[i].dist) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }

  pop() {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].dist < a[m].dist) m = l;
        if (r < a.length && a[r].dist < a[m].dist) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }

  get size() {
    return this.items.length;
  }
}

/**
 * From one pin, drive outward along the road network. A path keeps its street
 * name; it may take unnamed links/ramps, and may be renamed only where the
 * road simply continues (no junction). Other pins block and terminate.
 * @returns {Array<{ to: string, dist: number, exitSide: string, entrySide: string, street: string }>}
 */
export function corridorCandidatesFromPin(pin, ctx) {
  const { graph, owner, exitsByPinId, sideByExitByPinId, pinById, headingByPinId } = ctx;
  const exits = exitsByPinId.get(pin.id) || [];
  const sideByExit = sideByExitByPinId.get(pin.id);
  const heap = new MinHeap();
  const best = new Map();
  const found = new Map();

  const consider = (toPinId, dist, exitSide, entrySide, street) => {
    const target = pinById.get(toPinId);
    if (!target) return;
    const straight = haversineMeters(pin, target);
    if (dist > Math.max(250, straight * CORRIDOR_MAX_DETOUR_RATIO)) return;
    const cur = found.get(toPinId);
    if (!cur || dist < cur.dist) {
      found.set(toPinId, { to: toPinId, dist, exitSide, entrySide, street });
    }
  };

  const entrySideFor = (toPinId, viaNode, fromNode) => {
    const map = sideByExitByPinId.get(toPinId);
    const side = map?.get(`${viaNode}|${fromNode}`);
    if (side) return side;
    const target = pinById.get(toPinId);
    const from = graph.nodes.get(fromNode);
    if (!target || !from) return "north";
    return sideForBearing(bearingDeg(target, from), headingByPinId?.[toPinId] || 0);
  };

  for (const ex of exits) {
    const exitSide = sideByExit?.get(`${ex.node}|${ex.to}`) || sideForBearing(ex.bearing, headingByPinId?.[pin.id] || 0);
    const way = graph.ways.get(ex.way);
    const streetKey = way?.key || "";
    const street = way?.name || "";
    const dist = graph.nodes.get(ex.node)?.adj.find((e) => e.to === ex.to && e.way === ex.way)?.len || 0;
    const other = owner.get(ex.to);
    if (other != null && other !== pin.id) {
      consider(other, dist, exitSide, entrySideFor(other, ex.to, ex.node), street);
      continue;
    }
    heap.push({ node: ex.to, dist, streetKey, street, exitSide, from: ex.node });
  }

  while (heap.size) {
    const state = heap.pop();
    const stateKey = `${state.node}|${state.streetKey}`;
    const seen = best.get(stateKey);
    if (seen != null && seen <= state.dist) continue;
    best.set(stateKey, state.dist);

    const node = graph.nodes.get(state.node);
    if (!node) continue;
    const canRename = distinctNeighborCount(node) <= 2;

    for (const edge of node.adj) {
      if (edge.to === state.from) continue;
      const toOwner = owner.get(edge.to);
      if (toOwner === pin.id) continue;
      const way = graph.ways.get(edge.way);
      const wayKey = way?.key || "";
      let nextKey = state.streetKey;
      let nextStreet = state.street;
      if (!wayKey) {
        // unnamed link/ramp: keep the corridor's street
      } else if (!state.streetKey) {
        nextKey = wayKey;
        nextStreet = way.name;
      } else if (wayKey !== state.streetKey) {
        if (!canRename) continue;
        nextKey = wayKey;
        nextStreet = way.name;
      }
      const ndist = state.dist + edge.len;
      if (ndist > CORRIDOR_MAX_PATH_M) continue;
      if (toOwner != null) {
        consider(toOwner, ndist, state.exitSide, entrySideFor(toOwner, edge.to, state.node), nextStreet || state.street);
        continue;
      }
      const nextKeyState = `${edge.to}|${nextKey}`;
      const prevBest = best.get(nextKeyState);
      if (prevBest != null && prevBest <= ndist) continue;
      heap.push({
        node: edge.to,
        dist: ndist,
        streetKey: nextKey,
        street: nextStreet,
        exitSide: state.exitSide,
        from: state.node,
      });
    }
  }

  return [...found.values()];
}

function pairKey(aId, bId) {
  return [String(aId), String(bId)].sort().join("|");
}

/**
 * Full analysis for a pin set: per-pin legs (street names + default tilt) and
 * corridor pairs shaped like `findCorridorNeighborPairs` output
 * (`{ a, b, key, dist, approachA, approachB, street }`), one dash per leg.
 * `headingOverrides` are the user's stored tilts (Ctrl+drag / ±5°);
 * `locByIndex` (Locations List) only steers the default tilt's NS/EW fold.
 */
export function analyzeRoadCorridors(pins, graph, { headingOverrides = {}, locByIndex = null } = {}) {
  const list = geoPins(pins);
  const empty = { pairs: [], legsByPinId: {}, headingByPinId: {}, snappedPinIds: new Set(), ready: Boolean(graph) };
  if (!graph?.nodes?.size || !list.length) return empty;

  const { owner, clusters } = assignPinNodes(list, graph);
  const pinById = new Map(list.map((p) => [p.id, p]));
  const exitsByPinId = new Map();
  const sideByExitByPinId = new Map();
  const legsByPinId = {};
  const headingByPinId = {};
  const snappedPinIds = new Set();

  for (const pin of list) {
    const cluster = clusters.get(pin.id);
    const exits = pinExits(pin, graph, owner, cluster);
    exitsByPinId.set(pin.id, exits);
    if (cluster?.size) snappedPinIds.add(pin.id);
    const stored = headingOverrides?.[pin.id];
    let heading;
    if (stored != null && Number.isFinite(Number(stored))) {
      heading = normalizeHeadingDeg(stored);
    } else {
      const nsKey = locByIndex ? normalizeStreetKey(streetNameForPinApproach(pin, "north", locByIndex)) : "";
      const ewKey = locByIndex ? normalizeStreetKey(streetNameForPinApproach(pin, "east", locByIndex)) : "";
      heading = defaultHeadingFromExits(exits, { nsKey, ewKey });
    }
    headingByPinId[pin.id] = heading;
    const { legs, sideByExit } = legsFromExits(exits, heading);
    legsByPinId[pin.id] = legs;
    sideByExitByPinId.set(pin.id, sideByExit);
  }

  const ctx = { graph, owner, exitsByPinId, sideByExitByPinId, pinById, headingByPinId };
  const candidates = new Map();
  for (const pin of list) {
    for (const c of corridorCandidatesFromPin(pin, ctx)) {
      const key = pairKey(pin.id, c.to);
      const cur = candidates.get(key);
      if (!cur || c.dist < cur.dist) {
        candidates.set(key, {
          key,
          a: pin,
          b: pinById.get(c.to),
          dist: c.dist,
          approachA: c.exitSide,
          approachB: c.entrySide,
          street: c.street || "",
        });
      }
    }
  }

  const usedLeg = new Set();
  const pairs = [];
  for (const cand of [...candidates.values()].sort((x, y) => x.dist - y.dist)) {
    const legA = `${cand.a.id}:${cand.approachA}`;
    const legB = `${cand.b.id}:${cand.approachB}`;
    if (usedLeg.has(legA) || usedLeg.has(legB)) continue;
    usedLeg.add(legA);
    usedLeg.add(legB);
    pairs.push(cand);
  }

  return { pairs, legsByPinId, headingByPinId, snappedPinIds, ready: true };
}

/* ------------------------------------------------------------------ fetch */

/**
 * Coordinates per Overpass request. One request for every pin in a 29-location
 * project asks for a single huge area and Overpass queues it for a long time;
 * several small requests come back far sooner and run at the same time.
 */
export const ROAD_FETCH_BATCH = 6;
/** Two at a time. Four at once makes Overpass queue the query until we abort it. */
export const ROAD_FETCH_CONCURRENCY = 2;
/**
 * The query itself allows 25s. Aborting the browser request at 15s cancelled
 * a road network that was still being built, and the grid fell back to a guess.
 */
export const ROAD_FETCH_TIMEOUT_MS = 40000;

/** @type {Map<number, object>} way id → Overpass element */
const wayCache = new Map();
/** Coord keys whose ROAD_FETCH_RADIUS_M neighbourhood is already cached. */
const coveredCoords = new Set();
/** @type {Map<string, Promise<void>>} coord key → request that is already fetching it. */
const inFlightByCoord = new Map();
/** Rebuilding the graph is O(all ways), so it is reused until new ways land. */
let graphCache = null;
let graphCacheVersion = -1;
let wayCacheVersion = 0;

function cachedRoadGraph() {
  if (graphCache && graphCacheVersion === wayCacheVersion) return graphCache;
  graphCache = buildRoadGraph([...wayCache.values()]);
  graphCacheVersion = wayCacheVersion;
  return graphCache;
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function fetchOverpassElements(query, {
  fetchImpl,
  endpoints = OVERPASS_ENDPOINTS,
  timeoutMs = ROAD_FETCH_TIMEOUT_MS,
} = {}) {
  const doFetch = fetchImpl || (typeof fetch === "function" ? fetch : null);
  if (!doFetch) throw new Error("fetch unavailable");
  let lastErr = null;
  for (const url of endpoints) {
    // A hung mirror used to leave the promise pending forever, which is what
    // parked the Grid View on "Loading road network…". Abort and try the next.
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller && timeoutMs > 0
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;
    try {
      const res = await doFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller?.signal,
      });
      if (!res.ok) {
        lastErr = new Error(`Overpass ${res.status}`);
        continue;
      }
      const data = await res.json();
      if (!Array.isArray(data?.elements)) {
        lastErr = new Error("Overpass: no elements");
        continue;
      }
      return data.elements;
    } catch (err) {
      lastErr = err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastErr || new Error("Overpass unavailable");
}

/**
 * Roads around every pin, merged into one graph.
 *
 * Only coordinates that are not cached yet are requested, in small batches that
 * run concurrently. A batch that fails leaves its coordinates uncached so the
 * next call retries them, and the ways that did arrive are still returned —
 * partially known roads beat waiting on the whole network.
 *
 * @param {(graph: object) => void} [options.onPartial] Called as batches land.
 */
export function loadRoadGraphForPins(pins, options = {}) {
  const { onPartial = null } = options;
  const keys = [...new Set(geoPins(pins).map(pinCoordKey))].filter(Boolean);

  const fetchBatch = async (batch) => {
    const elements = await fetchOverpassElements(buildOverpassQuery(batch), options);
    let added = false;
    for (const el of elements) {
      if (el?.type === "way" && el.id != null) {
        wayCache.set(el.id, el);
        added = true;
      }
    }
    if (added) wayCacheVersion += 1;
    for (const key of batch) coveredCoords.add(key);
  };

  const run = async () => {
    const pending = keys.filter((key) => !coveredCoords.has(key) && inFlightByCoord.has(key));
    const missing = keys.filter((key) => !coveredCoords.has(key) && !inFlightByCoord.has(key));
    const batches = chunk(missing, ROAD_FETCH_BATCH);
    const errors = [];

    const queue = batches.slice();
    const worker = async () => {
      for (;;) {
        const batch = queue.shift();
        if (!batch) return;
        const job = fetchBatch(batch);
        for (const key of batch) inFlightByCoord.set(key, job);
        try {
          await job;
          if (onPartial) onPartial(cachedRoadGraph());
        } catch (err) {
          errors.push(err);
        } finally {
          for (const key of batch) inFlightByCoord.delete(key);
        }
      }
    };

    await Promise.all([
      ...Array.from({ length: Math.min(ROAD_FETCH_CONCURRENCY, queue.length) }, worker),
      // Coordinates another caller is already loading: wait, never re-request.
      ...pending.map((key) => inFlightByCoord.get(key)?.catch(() => undefined)),
    ]);

    if (errors.length && errors.length === batches.length && !wayCache.size) throw errors[0];
    return cachedRoadGraph();
  };

  return run();
}

/** Test helper. */
export function clearRoadNetworkCache() {
  wayCache.clear();
  coveredCoords.clear();
  inFlightByCoord.clear();
  graphCache = null;
  graphCacheVersion = -1;
  wayCacheVersion = 0;
}
