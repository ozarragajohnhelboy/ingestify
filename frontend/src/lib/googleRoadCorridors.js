/**
 * Corridor pairs from Google driving routes.
 *
 * The Maps JavaScript map only draws tiles. It does not return road centerlines,
 * so two pins cannot be linked from the map itself. Directions does: a driving
 * route between two nearby pins, the road name on that drive, and the bearing
 * of the road as it leaves each pin. A link is kept only when the drive stays
 * short and does not pass another pinned location. If Directions is not enabled
 * on the key, the grid does not switch to another road source.
 *
 * Output matches `analyzeRoadCorridors`: `{ pairs, legsByPinId, headingByPinId,
 * snappedPinIds, ready }`.
 */

import {
  bearingDeg,
  haversineMeters,
  normalizeStreetKey,
  pinIsAtrStation,
  streetNameForPinApproach,
  streetsMatch,
  throughAxisFromHeadingDeg,
  throughAxisFromSide,
} from "./flowCompareCore.js";
import { normalizeHeadingDeg } from "./pinDirectionList.js";
import {
  CORRIDOR_MAX_DETOUR_RATIO,
  CORRIDOR_MAX_PATH_M,
  abbreviateStreetName,
  defaultHeadingFromExits,
  pinCoordKey,
  sideForBearing,
} from "./roadNetwork.js";

/** Straight-line cutoff for the nearest pin in each direction. */
export const GOOGLE_CANDIDATE_MAX_M = 6000;
/** A drive that stays on one street may be longer than a cross-street hop. */
export const GOOGLE_SAME_ROAD_MAX_M = 8000;
/**
 * A third pin this close to the driven path, and between the two ends, sits on
 * that road. A pin on a parallel street is farther than this and must not erase
 * the link.
 */
export const GOOGLE_PASS_M = 80;
/** Same-named road may route the long way around a median or one-way. */
export const GOOGLE_SAME_ROAD_DETOUR_RATIO = 4;
/** Pins sharing an intersection with an endpoint are not "passed through". */
const END_IGNORE_M = 90;
const LEG_SAMPLE_M = 40;
const SIDES = ["north", "east", "south", "west"];
const FATAL_DIRECTIONS = new Set([
  "REQUEST_DENIED",
  "OVER_QUERY_LIMIT",
  "INVALID_REQUEST",
  "UNAVAILABLE",
]);

/** @type {Map<string, object | null>} */
const directionCache = new Map();
let sharedService = null;

export function clearGoogleDirectionsCache() {
  directionCache.clear();
  sharedService = null;
}

export function isFatalDirectionsError(err) {
  return FATAL_DIRECTIONS.has(err?.code);
}

function geoPins(pins) {
  return (pins || []).filter(
    (p) => p && p.id != null && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)),
  );
}

function pairKey(aId, bId) {
  return [String(aId), String(bId)].sort().join("|");
}

function cardinalOf(bearing) {
  const b = ((Number(bearing) % 360) + 360) % 360;
  if (b >= 315 || b < 45) return "north";
  if (b < 135) return "east";
  if (b < 225) return "south";
  return "west";
}

function routeCacheKey(a, b) {
  const ak = pinCoordKey(a);
  const bk = pinCoordKey(b);
  if (!ak || !bk) return "";
  return [ak, bk].sort().join("|");
}

/**
 * Road name out of a Directions step instruction
 * ("Head north on Peck Rd toward Valley Blvd").
 */
export function streetFromDirectionsInstructions(html) {
  const text = String(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const match = text.match(/\b(?:onto|on)\s+(.+?)(?:\s+toward\b|\s+to\b|$)/i);
  if (!match) return "";
  const raw = match[1].replace(/[.]+\s*$/, "").trim();
  // "Peck Rd/Peck Rd E" is one Google couplet. The leg name is the first road.
  const primary = raw.split(/\s*\/\s*/).map((part) => part.trim()).find(Boolean) || raw;
  return abbreviateStreetName(primary);
}

export function streetFromRouteSteps(steps) {
  let best = "";
  let bestM = -1;
  for (const step of steps || []) {
    const name = streetFromDirectionsInstructions(step?.html_instructions || step?.instructions || "");
    const meters = Number(step?.distanceM);
    const weight = Number.isFinite(meters) ? meters : 0;
    if (name && weight >= bestM) {
      best = name;
      bestM = weight;
    }
  }
  return best;
}

/**
 * True when the drive stays on one street: the first and last named steps match,
 * or one street is most of the distance. A short jog onto a feeder at the end
 * does not make Rankin Rd a different road.
 */
export function routeIsSameRoad(steps) {
  const named = [];
  let total = 0;
  for (const step of steps || []) {
    const name = streetFromDirectionsInstructions(step?.html_instructions || step?.instructions || "");
    const key = normalizeStreetKey(name);
    const meters = Number(step?.distanceM);
    const weight = Number.isFinite(meters) ? meters : 0;
    if (!key) continue;
    named.push({ key, meters: weight });
    total += weight;
  }
  if (!named.length) return false;
  if (named[0].key === named[named.length - 1].key) return true;
  const byStreet = new Map();
  for (const step of named) byStreet.set(step.key, (byStreet.get(step.key) || 0) + step.meters);
  let best = 0;
  for (const meters of byStreet.values()) best = Math.max(best, meters);
  return total > 0 && best >= total * 0.65;
}

function walkPath(path, fromStart, meters) {
  if (!path || path.length < 2) return null;
  const seq = fromStart ? path : [...path].reverse();
  let remain = Math.max(0, meters);
  for (let i = 0; i < seq.length - 1; i += 1) {
    const seg = haversineMeters(seq[i], seq[i + 1]);
    if (seg >= remain) {
      const t = seg === 0 ? 0 : remain / seg;
      return {
        lat: seq[i].lat + (seq[i + 1].lat - seq[i].lat) * t,
        lng: seq[i].lng + (seq[i + 1].lng - seq[i].lng) * t,
      };
    }
    remain -= seg;
  }
  return seq[seq.length - 1];
}

function bearingAlong(path, fromStart, meters) {
  const origin = fromStart ? path[0] : path[path.length - 1];
  const sample = walkPath(path, fromStart, meters);
  if (!origin || !sample || haversineMeters(origin, sample) < 1) return null;
  return bearingDeg(origin, sample);
}

/**
 * Direction the road leaves the pin. The first meters of a drive often sit on
 * the cross street, a frontage road, or the far side of a median, so the
 * longer sample is used. A curve is settled by the listed streets instead.
 */
function outwardBearing(path, fromStart, sampleM = LEG_SAMPLE_M) {
  return bearingAlong(path, fromStart, sampleM);
}

/** A drive leaving farther than a right angle from the other pin went the wrong way first. */
const BACKWARD_EXIT_DEG = 100;

/**
 * Bearing the road leaves `from` toward `toward`. On a divided road the drive
 * can pass the pin, U-turn, and come back, so it arrives from the far side. That
 * says nothing about which way the road runs, so the straight bearing is used.
 */
function exitBearing(path, fromStart, from, toward) {
  const along = outwardBearing(path, fromStart);
  if (along == null) return null;
  const straight = bearingDeg(from, toward);
  return angleDelta(along, straight) >= BACKWARD_EXIT_DEG ? straight : along;
}

/** Closest point on the path: meters off the road, and meters along it. */
function pathHit(point, path) {
  if (!path || path.length < 2) return { dist: Infinity, along: 0, total: 0 };
  let min = Infinity;
  let bestAlong = 0;
  let walked = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    const seg = haversineMeters(a, b);
    const lat0 = ((a.lat + b.lat + point.lat) / 3) * (Math.PI / 180);
    const kx = 111320 * Math.cos(lat0);
    const ky = 110540;
    const bx = (b.lng - a.lng) * kx;
    const by = (b.lat - a.lat) * ky;
    const px = (point.lng - a.lng) * kx;
    const py = (point.lat - a.lat) * ky;
    const len2 = bx * bx + by * by;
    let t = len2 === 0 ? 0 : (px * bx + py * by) / len2;
    t = Math.max(0, Math.min(1, t));
    const dist = Math.hypot(px - bx * t, py - by * t);
    if (dist < min) {
      min = dist;
      bestAlong = walked + seg * t;
    }
    walked += seg;
  }
  return { dist: min, along: bestAlong, total: walked };
}

/** Points every `stepM` along the path, so a bend is measured over a fixed distance. */
function resamplePath(path, stepM) {
  const out = [path[0]];
  let carried = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const from = path[i];
    const to = path[i + 1];
    const seg = haversineMeters(from, to);
    if (!(seg > 0)) continue;
    let at = stepM - carried;
    while (at <= seg) {
      const t = at / seg;
      out.push({ lat: from.lat + (to.lat - from.lat) * t, lng: from.lng + (to.lng - from.lng) * t });
      at += stepM;
    }
    carried = seg - (at - stepM);
  }
  const last = path[path.length - 1];
  if (haversineMeters(out[out.length - 1], last) >= stepM / 4) out.push(last);
  return out;
}

/** A road bend this sharp inside `ATR_TURN_SPAN_M` is a corner onto another street, not a curve. */
const ATR_TURN_DEG = 65;
const ATR_TURN_STEP_M = 20;
const ATR_TURN_STEPS = 3;
/** Short sample for the road an ATR sits on: a longer one reaches the cross street. */
const ATR_ROAD_SAMPLE_M = 20;

/**
 * True when the drive turns a corner. A gentle curve (Lima St bending into Havana St) turns only a
 * few degrees every 20 m. A corner onto another street turns most of a right angle in 60 m.
 */
export function pathTurnsSharply(path) {
  if (!path || path.length < 2) return false;
  const points = resamplePath(path, ATR_TURN_STEP_M);
  const headings = [];
  for (let i = 0; i < points.length - 1; i += 1) headings.push(bearingDeg(points[i], points[i + 1]));
  for (let i = 0; i + ATR_TURN_STEPS - 1 < headings.length; i += 1) {
    if (angleDelta(headings[i], headings[i + ATR_TURN_STEPS - 1]) >= ATR_TURN_DEG) return true;
  }
  return false;
}

/**
 * Nearest pins in each compass quadrant, closest first.
 * Each wave is one neighbor per side so a rejected nearest can still try the next.
 * @returns {object[][]}
 */
export function googleCorridorCandidates(pins, {
  maxM = GOOGLE_CANDIDATE_MAX_M,
  perSide = 4,
} = {}) {
  const list = geoPins(pins);
  /** @type {Map<string, object>} */
  const byKey = new Map();
  for (const pin of list) {
    /** @type {Record<string, { other: object, dist: number }[]>} */
    const buckets = { north: [], east: [], south: [], west: [] };
    for (const other of list) {
      if (other.id === pin.id) continue;
      const dist = haversineMeters(pin, other);
      if (!(dist > 0) || dist > maxM) continue;
      buckets[cardinalOf(bearingDeg(pin, other))].push({ other, dist });
    }
    for (const side of SIDES) {
      buckets[side].sort((x, y) => x.dist - y.dist);
      buckets[side].slice(0, perSide).forEach((cand, wave) => {
        const key = pairKey(pin.id, cand.other.id);
        const prev = byKey.get(key);
        if (!prev) {
          byKey.set(key, {
            key,
            a: pin,
            b: cand.other,
            sideA: side,
            sideB: cardinalOf(bearingDeg(cand.other, pin)),
            straightM: cand.dist,
            wave,
          });
        } else if (wave < prev.wave) {
          prev.wave = wave;
        }
      });
    }
  }
  const waves = [];
  for (const cand of byKey.values()) {
    if (!waves[cand.wave]) waves[cand.wave] = [];
    waves[cand.wave].push(cand);
  }
  for (const wave of waves) {
    if (wave) wave.sort((x, y) => x.straightM - y.straightM);
  }
  return waves.filter(Boolean);
}

/**
 * TMC pins pick their neighbors as if no ATR were plotted, so an ATR never
 * takes a TMC's nearest slot on a side. ATR hops to TMCs are asked after.
 * ATR–ATR is not a corridor while a TMC is on the project. An ATR-only project
 * has no TMC to link through, so its stations pair with each other.
 */
export function corridorCandidateWaves(pins, { maxM = GOOGLE_CANDIDATE_MAX_M, perSide = 4 } = {}) {
  const list = geoPins(pins);
  const tmcs = list.filter((pin) => !pinIsAtrStation(pin));
  if (!tmcs.length) return googleCorridorCandidates(list, { maxM, perSide });
  const waves = googleCorridorCandidates(tmcs, { maxM, perSide });
  if (tmcs.length === list.length) return waves;
  const seen = new Set(waves.flat().map((cand) => cand.key));
  const atrHops = googleCorridorCandidates(list, { maxM, perSide })
    .flat()
    .filter((cand) => !seen.has(cand.key) && pinIsAtrStation(cand.a) !== pinIsAtrStation(cand.b))
    .sort((x, y) => x.straightM - y.straightM);
  if (atrHops.length) waves.push(atrHops);
  return waves;
}

/** A drive this close to the straight line is still the same road when the name changes. */
const STRAIGHT_ROAD_RATIO = 1.35;

function listedStreetKeys(pin, locByIndex) {
  return ["north", "east"]
    .map((side) => normalizeStreetKey(streetNameForPinApproach(pin, side, locByIndex)))
    .filter(Boolean);
}

function pinsShareListedStreet(a, b, locByIndex) {
  if (!locByIndex) return false;
  const aKeys = new Set(listedStreetKeys(a, locByIndex));
  if (!aKeys.size) return false;
  return listedStreetKeys(b, locByIndex).some((key) => aKeys.has(key));
}

/**
 * Pins the locations list puts on the same street, even when closer pins in
 * that direction are on other roads. Rankin Rd can run well past the nearest
 * four neighbors.
 */
export function streetSharedCorridorCandidates(pins, locByIndex, maxM = GOOGLE_SAME_ROAD_MAX_M) {
  if (!locByIndex) return [];
  const list = geoPins(pins);
  const out = [];
  const seen = new Set();
  for (let i = 0; i < list.length; i += 1) {
    const a = list[i];
    if (!listedStreetKeys(a, locByIndex).length) continue;
    for (let j = i + 1; j < list.length; j += 1) {
      const b = list[j];
      const dist = haversineMeters(a, b);
      if (!(dist > 0) || dist > maxM) continue;
      if (!pinsShareListedStreet(a, b, locByIndex)) continue;
      const key = pairKey(a.id, b.id);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        a,
        b,
        sideA: cardinalOf(bearingDeg(a, b)),
        sideB: cardinalOf(bearingDeg(b, a)),
        straightM: dist,
        wave: 0,
      });
    }
  }
  out.sort((x, y) => x.straightM - y.straightM);
  return out;
}

/**
 * Accept a driving route as a corridor, or return null when it detours,
 * runs too far, or passes another pin.
 */
export function judgeGoogleRoute(a, b, route, others, {
  maxDetourRatio = CORRIDOR_MAX_DETOUR_RATIO,
  maxPathM = CORRIDOR_MAX_PATH_M,
  sameRoadMaxM = GOOGLE_SAME_ROAD_MAX_M,
  passM = GOOGLE_PASS_M,
  locByIndex = null,
} = {}) {
  const path = route?.path;
  const distanceM = Number(route?.distanceM);
  if (!a || !b || !path || path.length < 2 || !Number.isFinite(distanceM)) return null;
  const straight = haversineMeters(a, b);
  if (!(straight > 0)) return null;
  // E 160th Ave stays one road when Directions renames part of it Highway 7.
  // A turn is longer than the straight line, so it keeps the short cap.
  const straightRoad = distanceM <= straight * STRAIGHT_ROAD_RATIO;
  const listedSame = pinsShareListedStreet(a, b, locByIndex)
    && distanceM <= straight * 1.6;
  const pathCap = (route.sameRoad || straightRoad || listedSame) ? sameRoadMaxM : maxPathM;
  if (distanceM > pathCap) return null;
  const ratioCap = route.sameRoad ? GOOGLE_SAME_ROAD_DETOUR_RATIO : maxDetourRatio;
  if (distanceM > straight * ratioCap) return null;
  // Valley Blvd to a pin south of I-10 is a freeway hop. Rankin Rd can still
  // use a parkway in the middle when the drive stays on Rankin.
  if (routeHopsFreeway(route)) return null;
  // ATR stations sit midblock. A drive that turns onto another street is not a corridor.
  if (pinIsAtrStation(a) && pinIsAtrStation(b) && !(route.sameRoad || straightRoad || listedSame)) {
    return null;
  }

  // An ATR on the road does not cut a TMC–TMC link; both lines are drawn.
  const tmcPair = !pinIsAtrStation(a) && !pinIsAtrStation(b);
  for (const other of others || []) {
    if (!other || other.id === a.id || other.id === b.id) continue;
    if (tmcPair && pinIsAtrStation(other)) continue;
    if (haversineMeters(other, a) < END_IGNORE_M || haversineMeters(other, b) < END_IGNORE_M) continue;
    const hit = pathHit(other, path);
    // Beside the road, or only near an endpoint, is not "between" the two pins.
    if (hit.dist < passM && hit.along > END_IGNORE_M && hit.total - hit.along > END_IGNORE_M) {
      return null;
    }
  }

  // Two ATRs sit on one road only when the drive between them never turns a corner. A corner means
  // each is on its own street, so the drive is kept only to tell which way each road runs.
  const atrCorner = pinIsAtrStation(a) && pinIsAtrStation(b) && pathTurnsSharply(path);
  const leaveBearing = atrCorner
    ? outwardBearing(path, true, ATR_ROAD_SAMPLE_M)
    : exitBearing(path, true, a, b);
  const arriveBearing = atrCorner
    ? outwardBearing(path, false, ATR_ROAD_SAMPLE_M)
    : exitBearing(path, false, b, a);
  if (leaveBearing == null || arriveBearing == null) return null;
  return {
    key: pairKey(a.id, b.id),
    aId: a.id,
    bId: b.id,
    dist: distanceM,
    leaveBearing,
    arriveBearing,
    street: abbreviateStreetName(route.street || ""),
    ...(atrCorner ? { exitOnly: true } : {}),
  };
}

function pushExit(map, pinId, bearing, street) {
  if (!Number.isFinite(bearing)) return;
  let list = map.get(pinId);
  if (!list) {
    list = [];
    map.set(pinId, list);
  }
  const name = street || "";
  list.push({ bearing, name, key: normalizeStreetKey(name), rank: 1 });
}

/**
 * The dash is named for the leg it leaves on. A drive that steps onto the
 * cross street (Peck Rd while the leg is Valley Blvd) must not replace that.
 */
function legStreetForCorridor(driven, pinA, approachA, pinB, approachB, locByIndex) {
  const listedA = streetNameForPinApproach(pinA, approachA, locByIndex);
  const listedB = streetNameForPinApproach(pinB, approachB, locByIndex);
  const routeName = String(driven || "").trim();
  if (listedA && listedB && streetsMatch(listedA, listedB)) return listedA;
  if (listedA && (!routeName || !streetsMatch(routeName, listedA))) return listedA;
  if (listedB && (!routeName || !streetsMatch(routeName, listedB))) return listedB;
  return routeName || listedA || listedB || "";
}

/** The shortest route that touches this pin. */
function nearestRouteAt(pin, routes) {
  let best = null;
  for (const route of routes) {
    if (route.a.id !== pin.id && route.b.id !== pin.id) continue;
    if (!best || route.dist < best.dist) best = route;
  }
  return best;
}

/** Axis of the road an ATR sits on, voted by the bearings of the corner drives that left it. */
function atrRoadAxisFromCorners(pin, cornerRoutes) {
  const votes = { ns: 0, ew: 0 };
  for (const route of cornerRoutes) {
    const bearing = route.a.id === pin.id ? route.leaveBearing : route.b.id === pin.id ? route.arriveBearing : null;
    if (bearing != null && Number.isFinite(Number(bearing))) votes[throughAxisFromHeadingDeg(bearing)] += 1;
  }
  if (!votes.ns && !votes.ew) return "";
  return votes.ew > votes.ns ? "ew" : "ns";
}

/** Both ATRs run along the same axis as the link between them. */
function atrPairOnOwnRoads(route, approachA, approachB, headingByPinId) {
  const axis = throughAxisFromSide(approachA);
  if (!axis || axis !== throughAxisFromSide(approachB)) return false;
  return [route.a, route.b].every((pin) => (
    throughAxisFromHeadingDeg(headingByPinId[pin.id]) === axis
  ));
}

/**
 * Turn accepted Google routes into the corridor object the grid already draws.
 * Every direct drive is kept. One leg carries one dash. A farther pair that
 * wants a leg already used by a closer pin is dropped.
 */
export function corridorsFromGoogleRoutes(pins, routes, {
  headingOverrides = {},
  locByIndex = null,
  legsWithVolumeByPinId = null,
  atrDataAxisByPinId = null,
} = {}) {
  const list = geoPins(pins);
  const empty = {
    pairs: [],
    legsByPinId: {},
    headingByPinId: {},
    snappedPinIds: new Set(),
    ready: true,
    source: "google",
  };
  if (!list.length) return empty;
  const pinById = new Map(list.map((pin) => [pin.id, pin]));
  const usable = [];
  for (const route of routes || []) {
    const a = pinById.get(route?.aId);
    const b = pinById.get(route?.bId);
    if (!a || !b) continue;
    usable.push({ ...route, a, b });
  }

  // A drive that turns a corner between two ATRs is no corridor. It only says which way each road runs.
  const pairRoutes = usable.filter((route) => !route.exitOnly);
  const cornerRoutes = usable.filter((route) => route.exitOnly);
  const exitsByPin = new Map();
  for (const route of pairRoutes) {
    pushExit(exitsByPin, route.a.id, route.leaveBearing, route.street);
    pushExit(exitsByPin, route.b.id, route.arriveBearing, route.street);
  }

  const headingByPinId = {};
  /** ATR with no corridor: the axis of the road it sits on, from the drives that left it. */
  const atrRoadAxisByPinId = {};
  for (const pin of list) {
    const stored = headingOverrides?.[pin.id];
    if (stored != null && Number.isFinite(Number(stored))) {
      headingByPinId[pin.id] = normalizeHeadingDeg(stored);
      continue;
    }
    if (pinIsAtrStation(pin)) {
      // The ATR report says which road it counted. That beats any map guess,
      // so pairing, layout, and drawing all start from the same axis.
      const dataAxis = atrDataAxisByPinId?.[pin.id];
      if (dataAxis === "ns" || dataAxis === "ew") {
        headingByPinId[pin.id] = dataAxis === "ew" ? 90 : 0;
        atrRoadAxisByPinId[pin.id] = dataAxis;
        continue;
      }
      const route = nearestRouteAt(pin, pairRoutes);
      if (route) {
        const other = route.a.id === pin.id ? route.b : route.a;
        const card = cardinalOf(bearingDeg(pin, other));
        headingByPinId[pin.id] = card === "east" || card === "west" ? 90 : 0;
        continue;
      }
      const roadAxis = atrRoadAxisFromCorners(pin, cornerRoutes);
      if (roadAxis) {
        headingByPinId[pin.id] = roadAxis === "ew" ? 90 : 0;
        atrRoadAxisByPinId[pin.id] = roadAxis;
        continue;
      }
    }
    const exits = exitsByPin.get(pin.id) || [];
    const nsKey = locByIndex ? normalizeStreetKey(streetNameForPinApproach(pin, "north", locByIndex)) : "";
    const ewKey = locByIndex ? normalizeStreetKey(streetNameForPinApproach(pin, "east", locByIndex)) : "";
    headingByPinId[pin.id] = exits.length ? defaultHeadingFromExits(exits, { nsKey, ewKey }) : 0;
  }

  const pairs = [];
  const legsByPinId = {};
  const snappedPinIds = new Set();
  // Shorter drives first so the next intersection keeps the facing leg.
  const ranked = [...pairRoutes].sort((x, y) => x.dist - y.dist);
  for (const route of ranked) {
    // An ATR in the way does not cut a TMC link, but it does cut an ATR–ATR one.
    const atrPair = pinIsAtrStation(route.a) && pinIsAtrStation(route.b);
    const skipped = list.some((other) => (
      other.id !== route.a.id
      && other.id !== route.b.id
      && (atrPair || !pinIsAtrStation(other))
      && pinLiesBetween(route.a, route.b, other)
    ));
    if (skipped) continue;
    // ATR midblock: the map bearing is the through street (N/S or E/W). The
    // drive's first meters can sit on a cross street and would rotate the grid.
    const approachA = atrPair
      ? cardinalOf(bearingDeg(route.a, route.b))
      : route.approachA || corridorLegToward(route.a, route.b, {
        heading: headingByPinId[route.a.id],
        routeBearing: route.leaveBearing,
        liveLegs: legsWithVolumeByPinId?.get?.(route.a.id),
        locByIndex,
      });
    const approachB = atrPair
      ? cardinalOf(bearingDeg(route.b, route.a))
      : route.approachB || corridorLegToward(route.b, route.a, {
        heading: headingByPinId[route.b.id],
        routeBearing: route.arriveBearing,
        liveLegs: legsWithVolumeByPinId?.get?.(route.b.id),
        locByIndex,
      });
    // An ATR has one road and two legs. A link along another road is not its corridor.
    if (atrPair && !atrPairOnOwnRoads(route, approachA, approachB, headingByPinId)) continue;
    const street = legStreetForCorridor(route.street, route.a, approachA, route.b, approachB, locByIndex);
    pairs.push({
      key: route.key || pairKey(route.a.id, route.b.id),
      a: route.a,
      b: route.b,
      dist: route.dist,
      approachA,
      approachB,
      street,
    });
    snappedPinIds.add(route.a.id);
    snappedPinIds.add(route.b.id);
    if (!legsByPinId[route.a.id]) legsByPinId[route.a.id] = {};
    if (!legsByPinId[route.b.id]) legsByPinId[route.b.id] = {};
    if (SIDES.includes(approachA) && !legsByPinId[route.a.id][approachA]) {
      legsByPinId[route.a.id][approachA] = { name: street, bearing: route.leaveBearing, count: 1 };
    }
    if (SIDES.includes(approachB) && !legsByPinId[route.b.id][approachB]) {
      legsByPinId[route.b.id][approachB] = { name: street, bearing: route.arriveBearing, count: 1 };
    }
  }

  for (const pin of list) {
    if (atrRoadAxisByPinId[pin.id]) snappedPinIds.add(pin.id);
  }

  return {
    pairs,
    legsByPinId,
    headingByPinId,
    snappedPinIds,
    atrRoadAxisByPinId,
    ready: true,
    source: "google",
  };
}

const SIDE_BEARING = { north: 0, east: 90, south: 180, west: 270 };
const SIDE_AXIS = { north: "ns", south: "ns", east: "ew", west: "ew" };
const FACING_PAIRS = [
  { from: "east", to: "west" },
  { from: "north", to: "south" },
];
/** How far the other pin may sit off the named leg and still count as facing it. */
const FACING_AIM_DEG = 120;
/** Same street on facing legs can span a long arterial, not only a short hop. */
const FACING_MAX_M = 30000;
/** A pin this close to the segment, and between the ends, is the next intersection. */
const FACING_BETWEEN_M = 140;

const DIR_TOKEN = {
  west: "w",
  w: "w",
  east: "e",
  e: "e",
  north: "n",
  n: "n",
  south: "s",
  s: "s",
  northeast: "ne",
  ne: "ne",
  northwest: "nw",
  nw: "nw",
  southeast: "se",
  se: "se",
  southwest: "sw",
  sw: "sw",
};

function angleDelta(a, b) {
  return Math.abs((((Number(a) - Number(b)) + 540) % 360) - 180);
}

const LEADING_DIR = new Set(["n", "s", "e", "w", "ne", "nw", "se", "sw"]);
const SUFFIX_ONLY = new Set(["rd", "st", "ave", "blvd", "dr", "ln", "hwy", "fwy", "pkwy", "ct", "pl", "cir", "trl"]);

/** "West Lake Houston Parkway" and "W Lake Houston Pkwy" are the same leg. */
function facingStreetKey(name) {
  const folded = String(name || "")
    .toLowerCase()
    .replace(/[./]/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => DIR_TOKEN[tok] || tok)
    .join(" ");
  return normalizeStreetKey(folded);
}

/**
 * "W Rankin Rd", "Rankin Road" and "Buena Vista Blvd W" name the same road as
 * their undirected form. "E St" stays "E St".
 */
function facingStreetCore(name) {
  const key = facingStreetKey(name);
  let parts = key.split(" ").filter(Boolean);
  const strip = (next) => {
    const rest = next.join(" ");
    if (!rest || SUFFIX_ONLY.has(rest)) return false;
    parts = next;
    return true;
  };
  if (parts.length >= 2 && LEADING_DIR.has(parts[0])) strip(parts.slice(1));
  if (parts.length >= 2 && LEADING_DIR.has(parts[parts.length - 1])) strip(parts.slice(0, -1));
  return parts.join(" ");
}

/** "Heritage Ranch Rd / Rancho Vista Blvd" is both of those roads. */
function streetAliases(name) {
  const text = String(name || "").trim();
  if (!text) return [];
  const parts = text.split(/\s*\/\s*/).map((part) => part.trim()).filter(Boolean);
  return parts.length ? parts : [text];
}

function oneStreetMatches(a, b) {
  const ka = facingStreetKey(a);
  const kb = facingStreetKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const ca = facingStreetCore(a);
  const cb = facingStreetCore(b);
  return Boolean(ca) && ca === cb;
}

function facingStreetsMatch(a, b) {
  const left = streetAliases(a);
  const right = streetAliases(b);
  if (!left.length || !right.length) return false;
  return left.some((one) => right.some((two) => oneStreetMatches(one, two)));
}

function sideTrueBearing(heading, side) {
  return ((SIDE_BEARING[side] + (Number(heading) || 0)) % 360 + 360) % 360;
}

function localMeters(origin, point) {
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  const y = (lat - Number(origin.lat)) * 111320;
  const x = (lng - Number(origin.lng)) * 111320 * Math.cos((Number(origin.lat) * Math.PI) / 180);
  return { x, y };
}

function pinBetween(a, b, c, crossM = FACING_BETWEEN_M) {
  const B = localMeters(a, b);
  const C = localMeters(a, c);
  const ab2 = B.x * B.x + B.y * B.y;
  if (ab2 < 1) return false;
  const t = (C.x * B.x + C.y * B.y) / ab2;
  if (t <= 0.12 || t >= 0.88) return false;
  const cross = Math.hypot(C.x - t * B.x, C.y - t * B.y);
  return cross <= crossM;
}

/** Two pins this close share one intersection corner, not a hop between them. */
const SAME_CORNER_M = 40;
/** A pin this close to one end can still be the next location toward the far pin. */
const NEAR_AHEAD_M = 160;
/** How far off the far pin a near pin may sit and still block the longer hop. */
const AHEAD_AIM_DEG = 32;

function isFreewayName(name) {
  const key = normalizeStreetKey(name);
  if (!key) return false;
  if (/\bfwy\b/.test(key) || /\binterstate\b/.test(key)) return true;
  return /\bi \d{1,3}\b/.test(key);
}

/** True when the drive uses a freeway to join two different surface streets. */
function routeHopsFreeway(route) {
  const names = [route?.street, ...(route?.streets || [])].filter(Boolean);
  if (!names.some(isFreewayName)) return false;
  if (isFreewayName(route?.street)) return true;
  return !route?.sameRoad;
}

/**
 * True when another location sits on the way from A to B.
 * A pin within 90m of an end still counts when it lies toward the far pin,
 * so 040 can stop 001 from dashing across the freeway to 055. A pin beside
 * that end, such as 040 off Valley Blvd toward 056, does not.
 */
function pinLiesBetween(a, b, c) {
  const dA = haversineMeters(c, a);
  const dB = haversineMeters(c, b);
  const span = haversineMeters(a, b);
  if (!(span > 8) || dA < SAME_CORNER_M || dB < SAME_CORNER_M) return false;
  if (dA >= END_IGNORE_M && dB >= END_IGNORE_M && pinBetween(a, b, c, 120)) return true;
  if (nearAndAhead(a, b, c, dA, span)) return true;
  if (nearAndAhead(b, a, c, dB, span)) return true;
  return false;
}

function nearAndAhead(origin, far, mid, originDist, span) {
  if (originDist > NEAR_AHEAD_M || originDist > span * 0.55) return false;
  if (originDist + 15 >= span) return false;
  return angleDelta(bearingDeg(origin, far), bearingDeg(origin, mid)) <= AHEAD_AIM_DEG;
}

/**
 * Pairs whose facing legs already show the same street.
 * East of one pin matches west of the next pin along that leg, and north
 * matches south. The nearest facing pin wins. Any other location between
 * them blocks the longer hop, so a shared street name cannot jump 001.
 * `approachA` / `approachB` are the named legs, so a diagonal on the map
 * still leaves the leg the user is looking at.
 */
export function pairsFromFacingStreets(pins, streetsByPinId, headingByPinId = {}, {
  maxM = FACING_MAX_M,
} = {}) {
  const geo = geoPins(pins);
  const routes = [];
  const seen = new Set();
  const legName = (id, side) => String(streetsByPinId?.[id]?.[side] || "").trim();
  const legKey = (id, side) => facingStreetKey(legName(id, side));

  for (const { from, to } of FACING_PAIRS) {
    for (const a of geo) {
      const streetKey = legKey(a.id, from);
      if (!streetKey) continue;
      const aim = sideTrueBearing(headingByPinId?.[a.id], from);
      const candidates = [];
      for (const b of geo) {
        if (b.id === a.id) continue;
        if (!facingStreetsMatch(legName(a.id, from), legName(b.id, to))) continue;
        const bearing = bearingDeg(a, b);
        if (angleDelta(bearing, aim) > FACING_AIM_DEG) continue;
        const backAim = sideTrueBearing(headingByPinId?.[b.id], to);
        if (angleDelta(bearingDeg(b, a), backAim) > FACING_AIM_DEG) continue;
        const dist = haversineMeters(a, b);
        if (!(dist > 8) || dist > maxM) continue;
        candidates.push({ b, dist, bearing });
      }
      candidates.sort((x, y) => x.dist - y.dist);
      const nearest = candidates[0];
      if (!nearest) continue;
      const blocked = geo.some((c) => {
        if (c.id === a.id || c.id === nearest.b.id) return false;
        if (pinIsAtrStation(c)) return false;
        return pinLiesBetween(a, nearest.b, c);
      });
      if (blocked) continue;
      const key = pairKey(a.id, nearest.b.id);
      if (seen.has(key)) continue;
      seen.add(key);
      routes.push({
        key,
        aId: a.id,
        bId: nearest.b.id,
        dist: nearest.dist,
        leaveBearing: nearest.bearing,
        arriveBearing: bearingDeg(nearest.b, a),
        approachA: from,
        approachB: to,
        street: abbreviateStreetName(legName(a.id, from)),
      });
    }
  }
  return routes;
}

function finiteBearing(bearing) {
  return bearing != null && Number.isFinite(Number(bearing));
}

function legFacing(heading, side, bearing) {
  if (!finiteBearing(bearing)) return 0;
  return Math.cos((angleDelta(sideTrueBearing(heading, side), bearing) * Math.PI) / 180);
}

/** Axes ("ns" / "ew") whose listed street at `pin` is also a listed street at `other`. */
function sharedListedAxes(pin, other, locByIndex) {
  if (!locByIndex) return [];
  const names = {
    ns: streetNameForPinApproach(pin, "north", locByIndex),
    ew: streetNameForPinApproach(pin, "east", locByIndex),
  };
  const theirs = [
    streetNameForPinApproach(other, "north", locByIndex),
    streetNameForPinApproach(other, "east", locByIndex),
  ].filter(Boolean);
  return ["ns", "ew"].filter((axis) => (
    names[axis] && theirs.some((name) => facingStreetsMatch(names[axis], name))
  ));
}

/** A leg this well lined up with the other pin needs no help from the drive. */
const STRAIGHT_CLEAR_FACING = 0.85;

function bestFacingLeg(sides, score) {
  let best = null;
  let bestScore = 0;
  for (const side of sides) {
    const value = score(side);
    if (value > bestScore + 1e-9) {
      best = side;
      bestScore = value;
    }
  }
  return { side: best, score: bestScore };
}

/**
 * Leg of `pin` that a connection to `other` uses.
 *
 * The locations list names one street per axis, so a street both locations
 * list says whether the dash sits on the north/south or the east/west legs.
 * A leg with no traffic in the counts is not a real leg. An empty count set
 * means every leg was counted and none had traffic, so no side is chosen.
 * Missing count data (`liveLegs == null`) still uses all four sides. Inside
 * the live set, the leg that clearly faces the other pin wins. When none does
 * (a curve, or a diagonal), the drive's bearing decides too, but only among
 * legs that have counts. The first meters of a drive can sit on the cross
 * street or a frontage road, so the drive alone never overrides a leg that
 * already faces the other pin.
 */
export function corridorLegToward(pin, other, {
  heading = 0,
  routeBearing = null,
  liveLegs = null,
  locByIndex = null,
} = {}) {
  const straight = bearingDeg(pin, other);
  const facing = (side) => legFacing(heading, side, straight);
  const combined = (side) => facing(side) + legFacing(heading, side, routeBearing);
  const live = liveLegs == null ? SIDES : SIDES.filter((side) => liveLegs.has(side));
  if (!live.length) return null;
  const axes = sharedListedAxes(pin, other, locByIndex);
  const sets = [];
  if (axes.length) sets.push(live.filter((side) => axes.includes(SIDE_AXIS[side])));
  sets.push(live);
  for (const set of sets) {
    const clear = bestFacingLeg(set, facing);
    if (clear.side && clear.score >= STRAIGHT_CLEAR_FACING) return clear.side;
    const mixed = bestFacingLeg(set, combined);
    if (mixed.side) return mixed.side;
  }
  const fallback = sideForBearing(finiteBearing(routeBearing) ? routeBearing : straight, heading);
  return live.includes(fallback) ? fallback : null;
}

/**
 * A same-name pair is kept only when the drive uses that street and does not
 * pass another pin. A drive that never touches the shared name, such as a
 * freeway hop, is dropped. Facing pairs may be farther apart than a cross
 * street hop, so they get the long same-street cap.
 */
export async function confirmFacingRoutes(pins, routes, routeBetween) {
  const list = geoPins(pins);
  const pinById = new Map(list.map((pin) => [pin.id, pin]));
  const queue = Array.isArray(routes) ? routes : [];
  const kept = [];
  let cursor = 0;
  let fatal = null;
  const worker = async () => {
    while (!fatal && cursor < queue.length) {
      const route = queue[cursor];
      cursor += 1;
      const a = pinById.get(route?.aId);
      const b = pinById.get(route?.bId);
      if (!a || !b) continue;
      let driven = null;
      try {
        driven = await routeBetween(a, b);
      } catch (err) {
        if (isFatalDirectionsError(err)) {
          fatal = err;
          return;
        }
        continue;
      }
      if (!driven) continue;
      const usedNames = [driven.street, ...(driven.streets || [])].filter(Boolean);
      if (!usedNames.some((name) => facingStreetsMatch(route.street, name))) continue;
      const judged = judgeGoogleRoute(a, b, { ...driven, sameRoad: true }, list, {
        sameRoadMaxM: FACING_MAX_M,
      });
      if (!judged) continue;
      kept.push({
        ...route,
        dist: judged.dist,
        street: abbreviateStreetName(route.street || judged.street || ""),
      });
    }
  };
  const workers = Math.min(4, queue.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  if (fatal) throw fatal;
  return kept;
}

/**
 * Ask Google for a driving route between two pins.
 * Resolves null when no route exists. Throws with `code` when the key cannot
 * call Directions, so the caller can fall back.
 */
export function routeWithGoogleDirections(a, b, { timeoutMs = 12000 } = {}) {
  const cacheKey = routeCacheKey(a, b);
  if (cacheKey && directionCache.has(cacheKey)) {
    return Promise.resolve(directionCache.get(cacheKey));
  }
  const googleRef = typeof window !== "undefined" ? window.google : undefined;
  const Service = googleRef?.maps?.DirectionsService;
  if (!Service) {
    const err = new Error("Directions unavailable");
    err.code = "UNAVAILABLE";
    return Promise.reject(err);
  }
  if (!sharedService) sharedService = new Service();
  const travelMode = googleRef.maps.TravelMode?.DRIVING || "DRIVING";

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };
    const timer = timeoutMs > 0
      ? setTimeout(() => {
        const err = new Error("Directions timeout");
        err.code = "TIMEOUT";
        finish(reject, err);
      }, timeoutMs)
      : null;

    sharedService.route({
      origin: { lat: Number(a.lat), lng: Number(a.lng) },
      destination: { lat: Number(b.lat), lng: Number(b.lng) },
      travelMode,
    }, (result, status) => {
      const ok = status === "OK" || status === googleRef.maps.DirectionsStatus?.OK;
      if (!ok) {
        if (status === "ZERO_RESULTS" || status === "NOT_FOUND") {
          if (cacheKey) directionCache.set(cacheKey, null);
          finish(resolve, null);
          return;
        }
        const err = new Error(`Directions ${status || "ERROR"}`);
        err.code = status || "ERROR";
        finish(reject, err);
        return;
      }
      const leg = result?.routes?.[0]?.legs?.[0];
      const steps = leg?.steps || [];
      const path = [];
      for (const step of steps) {
        for (const pt of step?.path || []) {
          const lat = typeof pt?.lat === "function" ? pt.lat() : pt?.lat;
          const lng = typeof pt?.lng === "function" ? pt.lng() : pt?.lng;
          if (Number.isFinite(lat) && Number.isFinite(lng)) path.push({ lat, lng });
        }
      }
      if (path.length < 2) {
        for (const pt of result?.routes?.[0]?.overview_path || []) {
          const lat = typeof pt?.lat === "function" ? pt.lat() : pt?.lat;
          const lng = typeof pt?.lng === "function" ? pt.lng() : pt?.lng;
          if (Number.isFinite(lat) && Number.isFinite(lng)) path.push({ lat, lng });
        }
      }
      const distanceM = Number(leg?.distance?.value);
      if (!Number.isFinite(distanceM) || path.length < 2) {
        if (cacheKey) directionCache.set(cacheKey, null);
        finish(resolve, null);
        return;
      }
      const namedSteps = steps.map((step) => ({
        instructions: step?.instructions,
        distanceM: step?.distance?.value,
      }));
      const route = {
        distanceM,
        path,
        street: streetFromRouteSteps(namedSteps),
        streets: namedSteps
          .map((step) => streetFromDirectionsInstructions(step.instructions || ""))
          .filter(Boolean),
        sameRoad: routeIsSameRoad(namedSteps),
      };
      if (cacheKey) directionCache.set(cacheKey, route);
      finish(resolve, route);
    });
  });
}

/**
 * Driving corridors for a pin set.
 * @param {(a: object, b: object) => Promise<object | null>} [options.routeBetween]
 * @param {(routes: object[]) => void} [options.onPartial]
 */
export async function loadGoogleRoadCorridors(pins, options = {}) {
  const {
    routeBetween = routeWithGoogleDirections,
    onPartial = null,
    locByIndex = null,
    maxM = GOOGLE_CANDIDATE_MAX_M,
    perSide = 4,
    concurrency = 4,
  } = options;
  const list = geoPins(pins);
  const waves = corridorCandidateWaves(list, { maxM, perSide });
  const seen = new Set(waves.flat().map((cand) => cand.key));
  const atrOnly = !list.some((pin) => !pinIsAtrStation(pin));
  const shared = streetSharedCorridorCandidates(list, locByIndex).filter((cand) => (
    !seen.has(cand.key) && (atrOnly || !(pinIsAtrStation(cand.a) && pinIsAtrStation(cand.b)))
  ));
  if (shared.length) waves.push(shared);
  const found = [];
  const errors = [];
  let fatal = null;
  let attempts = 0;

  const runQueue = async (queue) => {
    let cursor = 0;
    const worker = async () => {
      while (!fatal && cursor < queue.length) {
        const cand = queue[cursor];
        cursor += 1;
        attempts += 1;
        let raw = null;
        try {
          try {
            raw = await routeBetween(cand.a, cand.b);
          } catch (err) {
            // One slow pair should not drop that connection.
            if (err?.code !== "TIMEOUT") throw err;
            raw = await routeBetween(cand.a, cand.b);
          }
          const judged = raw ? judgeGoogleRoute(cand.a, cand.b, raw, list, { locByIndex }) : null;
          if (judged) {
            found.push(judged);
            if (onPartial) onPartial(found.slice());
          }
        } catch (err) {
          if (isFatalDirectionsError(err)) {
            fatal = err;
            return;
          }
          errors.push(err);
        }
      }
    };
    const workers = Math.min(Math.max(concurrency, 1), queue.length);
    if (workers > 0) await Promise.all(Array.from({ length: workers }, () => worker()));
  };

  for (const wave of waves) {
    if (fatal) break;
    await runQueue(wave);
  }
  // A denied key or quota failure is not a usable corridor set, even when
  // some pairs already came back. Drop those cached drives so Retry asks again.
  if (fatal) {
    clearGoogleDirectionsCache();
    throw fatal;
  }
  if (!found.length && errors.length && attempts > 0) throw errors[0];
  return found;
}
