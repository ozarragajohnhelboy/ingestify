import { afterEach, describe, expect, it, vi } from "vitest";
import { buildLocationStreetLookup } from "../../../src/lib/flowCompareCore.js";
import {
  abbreviateStreetName,
  analyzeRoadCorridors,
  assignPinNodes,
  buildOverpassQuery,
  buildRoadGraph,
  clearRoadNetworkCache,
  defaultHeadingFromExits,
  fetchOverpassElements,
  legsFromExits,
  loadRoadGraphForPins,
  pinExits,
  ROAD_FETCH_BATCH,
  roadNetworkCacheKey,
  sideForBearing,
} from "../../../src/lib/roadNetwork.js";

/** Build Overpass-like way elements; nodes shared by coordinate. */
function makeWays(defs) {
  const nodeIds = new Map();
  let nextNode = 1;
  const nodeFor = (lat, lng) => {
    const k = `${lat.toFixed(6)},${lng.toFixed(6)}`;
    if (!nodeIds.has(k)) nodeIds.set(k, nextNode++);
    return nodeIds.get(k);
  };
  return defs.map((def, i) => ({
    type: "way",
    id: def.id ?? i + 1,
    tags: { highway: def.highway || "residential", ...(def.name ? { name: def.name } : {}) },
    nodes: def.coords.map(([lat, lng]) => nodeFor(lat, lng)),
    geometry: def.coords.map(([lat, lng]) => ({ lat, lon: lng })),
  }));
}

const range = (from, to, step) => {
  const out = [];
  const n = Math.round((to - from) / step);
  for (let i = 0; i <= n; i += 1) out.push(Number((from + i * step).toFixed(6)));
  return out;
};

/**
 * El Monte-like block: Peck Rd (N–S), Stewart St (N–S, parallel),
 * Valley Blvd (E–W), Federal Dr (E–W, T off Peck going east).
 */
function elMonte() {
  return makeWays([
    { name: "Peck Rd", highway: "primary", coords: range(34.06, 34.08, 0.002).map((lat) => [lat, -118.03]) },
    { name: "Stewart St", coords: range(34.06, 34.08, 0.002).map((lat) => [lat, -118.022]) },
    { name: "Valley Blvd", highway: "secondary", coords: range(-118.04, -118.02, 0.002).map((lng) => [34.066, lng]) },
    { name: "Federal Dr", coords: range(-118.03, -118.02, 0.002).map((lng) => [34.074, lng]) },
  ]);
}

const P1 = { id: "p1", lat: 34.066, lng: -118.03 }; // Peck & Valley
const P2 = { id: "p2", lat: 34.074, lng: -118.03 }; // Peck & Federal
const P3 = { id: "p3", lat: 34.08, lng: -118.03 }; // Peck north end
const P4 = { id: "p4", lat: 34.066, lng: -118.022 }; // Stewart & Valley
const P5 = { id: "p5", lat: 34.074, lng: -118.022 }; // Stewart & Federal

const keysOf = (pairs) => pairs.map((p) => p.key).sort();
const pairOf = (pairs, key) => pairs.find((p) => p.key === key);

describe("roadNetwork graph + snapping", () => {
  it("abbreviates OSM names the way Google Maps labels them", () => {
    expect(abbreviateStreetName("Peck Road")).toBe("Peck Rd");
    expect(abbreviateStreetName("Valley Boulevard")).toBe("Valley Blvd");
    expect(abbreviateStreetName("West Valley Boulevard")).toBe("W Valley Blvd");
    expect(abbreviateStreetName("North Star Road")).toBe("N Star Rd");
    expect(abbreviateStreetName("Avenue of the Stars")).toBe("Avenue of the Stars");
    expect(abbreviateStreetName("Broadway")).toBe("Broadway");
    expect(abbreviateStreetName("Peck Rd")).toBe("Peck Rd");
    expect(abbreviateStreetName("")).toBe("");
  });

  it("builds shared nodes across ways and names them", () => {
    const graph = buildRoadGraph(elMonte());
    expect(graph.ways.get(1).name).toBe("Peck Rd");
    expect(graph.ways.get(1).key).toBe("peck rd");
    expect(graph.ways.get(1).rank).toBeGreaterThan(graph.ways.get(2).rank);
    const full = buildRoadGraph(makeWays([{ name: "Peck Road", coords: [[34, -118], [34.001, -118]] }]));
    expect(full.ways.get(1).name).toBe("Peck Rd");
    expect(full.ways.get(1).key).toBe("peck rd");
    const junction = [...graph.nodes.values()].find(
      (n) => Math.abs(n.lat - 34.066) < 1e-9 && Math.abs(n.lng + 118.03) < 1e-9,
    );
    expect(junction.adj.length).toBe(4);
    expect(buildRoadGraph(null).nodes.size).toBe(0);
    expect(buildRoadGraph([{ type: "node" }, { type: "way", nodes: [1], geometry: [] }]).nodes.size).toBe(0);
  });

  it("snaps each pin to its own intersection nodes and leaves far pins unsnapped", () => {
    const graph = buildRoadGraph(elMonte());
    const far = { id: "far", lat: 34.1, lng: -118.1 };
    const { owner, clusters } = assignPinNodes([P1, P2, far], graph);
    expect(clusters.get("p1").size).toBeGreaterThan(0);
    expect(clusters.get("p2").size).toBeGreaterThan(0);
    expect(clusters.get("far").size).toBe(0);
    for (const nodeId of clusters.get("p1")) expect(owner.get(nodeId)).toBe("p1");
    expect(assignPinNodes([], graph).clusters.size).toBe(0);
  });

  it("uses the nearest node when nothing is within the snap radius", () => {
    const graph = buildRoadGraph(elMonte());
    // 70 m east of Peck Rd on Valley Blvd between geometry nodes.
    const off = { id: "off", lat: 34.066, lng: -118.0292 };
    const { clusters } = assignPinNodes([off], graph);
    expect(clusters.get("off").size).toBe(1);
  });
});

describe("roadNetwork legs", () => {
  it("names every schematic side from the road that actually leaves it", () => {
    const graph = buildRoadGraph(elMonte());
    const { owner, clusters } = assignPinNodes([P1, P2], graph);
    const exits1 = pinExits(P1, graph, owner, clusters.get("p1"));
    const { legs } = legsFromExits(exits1, 0);
    expect(legs.north.name).toBe("Peck Rd");
    expect(legs.south.name).toBe("Peck Rd");
    expect(legs.east.name).toBe("Valley Blvd");
    expect(legs.west.name).toBe("Valley Blvd");

    const exits2 = pinExits(P2, graph, owner, clusters.get("p2"));
    const legs2 = legsFromExits(exits2, 0).legs;
    expect(legs2.east.name).toBe("Federal Dr");
    expect(legs2.west).toBeUndefined();
    expect(pinExits(null, graph, owner, null)).toEqual([]);
  });

  it("folds the dominant road axis into a default tilt and maps sides through it", () => {
    expect(defaultHeadingFromExits([])).toBe(0);
    const exits = [
      { bearing: 30, name: "A" },
      { bearing: 210, name: "A" },
      { bearing: 120, name: "B" },
      { bearing: 300, name: "B" },
    ];
    expect(defaultHeadingFromExits(exits)).toBe(30);
    expect(sideForBearing(30, 30)).toBe("north");
    expect(sideForBearing(120, 30)).toBe("east");
    expect(sideForBearing(210, 30)).toBe("south");
    expect(sideForBearing(300, 30)).toBe("west");
    expect(sideForBearing(0, 90)).toBe("west");
  });

  it("folds a ~45° road the same way at every pin when the Locations List names it NS", () => {
    // Peck-like road at 44° / 224°, cross street at 134° / 314°: the fold is ambiguous.
    const exits = [
      { bearing: 44, name: "Peck Rd", key: "peck rd", rank: 5 },
      { bearing: 224, name: "Peck Rd", key: "peck rd", rank: 5 },
      { bearing: 134, name: "Valley Blvd", key: "valley blvd", rank: 5 },
      { bearing: 314, name: "Valley Blvd", key: "valley blvd", rank: 5 },
    ];
    expect(defaultHeadingFromExits(exits, { nsKey: "peck rd" })).toBe(44);
    expect(defaultHeadingFromExits(exits, { nsKey: "valley blvd" })).toBe(-46);
    expect(defaultHeadingFromExits(exits, { ewKey: "valley blvd" })).toBe(44);
    expect(defaultHeadingFromExits(exits, { nsKey: "unknown st" })).toBe(44);
    // Higher road class breaks a count tie without list data.
    const ranked = [
      { bearing: 134, name: "Big Blvd", key: "big blvd", rank: 6 },
      { bearing: 314, name: "Big Blvd", key: "big blvd", rank: 6 },
      { bearing: 44, name: "Small St", key: "small st", rank: 2 },
      { bearing: 224, name: "Small St", key: "small st", rank: 2 },
    ];
    expect(defaultHeadingFromExits(ranked)).toBe(44);
  });

  it("majority-votes names on a side and skips unnamed exits", () => {
    const { legs, sideByExit } = legsFromExits([
      { node: 1, to: 2, bearing: 88, name: "Valley Blvd", key: "valley blvd" },
      { node: 3, to: 4, bearing: 92, name: "Valley Blvd", key: "valley blvd" },
      { node: 5, to: 6, bearing: 95, name: "", key: "" },
      { node: 7, to: 8, bearing: 91, name: "Side Rd", key: "side rd" },
    ], 0);
    expect(legs.east.name).toBe("Valley Blvd");
    expect(legs.east.count).toBe(4);
    expect(sideByExit.get("1|2")).toBe("east");
    expect(legsFromExits(null).legs).toEqual({});
  });
});

describe("roadNetwork corridors", () => {
  it("links only pins joined by the same road with no pinned intersection between", () => {
    const graph = buildRoadGraph(elMonte());
    const { pairs, legsByPinId, snappedPinIds } = analyzeRoadCorridors([P1, P2, P3, P4, P5], graph);
    expect(keysOf(pairs)).toEqual(["p1|p2", "p1|p4", "p2|p3", "p2|p5", "p4|p5"]);
    // P2 sits between P1 and P3 on Peck Rd; P1–P5 would need a turn at a junction.
    expect(pairOf(pairs, "p1|p3")).toBeUndefined();
    expect(pairOf(pairs, "p1|p5")).toBeUndefined();

    const peck = pairOf(pairs, "p1|p2");
    expect(peck.street).toBe("Peck Rd");
    const sideOf = (pair, id) => (pair.a.id === id ? pair.approachA : pair.approachB);
    expect(sideOf(peck, "p1")).toBe("north");
    expect(sideOf(peck, "p2")).toBe("south");
    const valley = pairOf(pairs, "p1|p4");
    expect(valley.street).toBe("Valley Blvd");
    expect(sideOf(valley, "p1")).toBe("east");
    expect(sideOf(valley, "p4")).toBe("west");
    expect(legsByPinId.p4.west.name).toBe("Valley Blvd");
    expect(snappedPinIds.size).toBe(5);
  });

  it("does not link a pin that is not on any road", () => {
    const graph = buildRoadGraph(elMonte());
    const far = { id: "far", lat: 34.066, lng: -118.05 };
    const { pairs, snappedPinIds } = analyzeRoadCorridors([P1, far], graph);
    expect(pairs).toEqual([]);
    expect(snappedPinIds.has("far")).toBe(false);
  });

  it("follows a road that is renamed where it simply continues", () => {
    const ways = makeWays([
      { name: "Valley Blvd", coords: [[34.0, -118.03], [34.0, -118.028], [34.0, -118.026]] },
      { name: "Valley Mall", coords: [[34.0, -118.026], [34.0, -118.024], [34.0, -118.022]] },
      { name: "Peck Rd", coords: [[33.999, -118.03], [34.0, -118.03], [34.001, -118.03]] },
      { name: "Stewart St", coords: [[33.999, -118.022], [34.0, -118.022], [34.001, -118.022]] },
    ]);
    const graph = buildRoadGraph(ways);
    const a = { id: "a", lat: 34.0, lng: -118.03 };
    const b = { id: "b", lat: 34.0, lng: -118.022 };
    const { pairs } = analyzeRoadCorridors([a, b], graph);
    expect(keysOf(pairs)).toEqual(["a|b"]);
  });

  it("does not turn onto a different named road at a junction", () => {
    const ways = makeWays([
      { name: "Main St", coords: [[34.0, -118.03], [34.0, -118.028], [34.0, -118.026]] },
      { name: "Cross Ave", coords: [[34.0, -118.026], [34.001, -118.026], [34.002, -118.026]] },
      // The junction has a third leg so Main→Cross is a real turn.
      { name: "Main St", coords: [[34.0, -118.026], [34.0, -118.024]] },
      { name: "First St", coords: [[33.999, -118.03], [34.0, -118.03], [34.001, -118.03]] },
      { name: "Second St", coords: [[34.002, -118.028], [34.002, -118.026], [34.002, -118.024]] },
    ]);
    const graph = buildRoadGraph(ways);
    const a = { id: "a", lat: 34.0, lng: -118.03 };
    const b = { id: "b", lat: 34.002, lng: -118.026 };
    expect(analyzeRoadCorridors([a, b], graph).pairs).toEqual([]);
  });

  it("carries a corridor across an unnamed link and names it after the road", () => {
    const ways = makeWays([
      { name: "Main St", coords: [[34.0, -118.03], [34.0, -118.028]] },
      { highway: "primary_link", coords: [[34.0, -118.028], [34.0005, -118.027], [34.0, -118.026]] },
      { name: "Main St", coords: [[34.0, -118.026], [34.0, -118.024]] },
      { name: "West Ave", coords: [[33.999, -118.03], [34.0, -118.03], [34.001, -118.03]] },
      { name: "East Ave", coords: [[33.999, -118.024], [34.0, -118.024], [34.001, -118.024]] },
    ]);
    const graph = buildRoadGraph(ways);
    const a = { id: "a", lat: 34.0, lng: -118.03 };
    const b = { id: "b", lat: 34.0, lng: -118.024 };
    const { pairs } = analyzeRoadCorridors([a, b], graph);
    expect(keysOf(pairs)).toEqual(["a|b"]);
    expect(pairs[0].street).toBe("Main St");
  });

  it("rejects a loop drive far longer than the straight-line gap", () => {
    // Two cul-de-sac ends 100 m apart joined only by a ~500 m loop.
    const ways = makeWays([
      {
        name: "Loop Rd",
        coords: [
          [34.0, -118.03], [34.002, -118.03], [34.002, -118.027], [34.0, -118.027],
        ],
      },
      { name: "A St", coords: [[33.999, -118.031], [34.0, -118.03], [34.0, -118.0295]] },
      { name: "B St", coords: [[33.999, -118.0275], [34.0, -118.027], [34.0, -118.0275]] },
    ]);
    const graph = buildRoadGraph(ways);
    const a = { id: "a", lat: 34.0, lng: -118.03 };
    const b = { id: "b", lat: 34.0, lng: -118.027 };
    expect(analyzeRoadCorridors([a, b], graph).pairs).toEqual([]);
  });

  it("treats dual-carriageway intersection nodes as one pin", () => {
    // Valley Blvd as two one-way carriageways 20 m apart crossing Peck Rd.
    const ways = makeWays([
      { name: "Valley Blvd", coords: range(-118.04, -118.02, 0.002).map((lng) => [34.0661, lng]) },
      { name: "Valley Blvd", coords: range(-118.04, -118.02, 0.002).map((lng) => [34.0659, lng]) },
      { name: "Peck Rd", coords: range(34.06, 34.072, 0.0002).map((lat) => [lat, -118.03]) },
      { name: "Stewart St", coords: range(34.06, 34.072, 0.0002).map((lat) => [lat, -118.022]) },
    ]);
    const graph = buildRoadGraph(ways);
    const a = { id: "a", lat: 34.066, lng: -118.03 };
    const b = { id: "b", lat: 34.066, lng: -118.022 };
    const { pairs, legsByPinId } = analyzeRoadCorridors([a, b], graph);
    expect(keysOf(pairs)).toEqual(["a|b"]);
    expect(legsByPinId.a.east.name).toBe("Valley Blvd");
    expect(legsByPinId.a.north.name).toBe("Peck Rd");
  });

  it("respects a stored schematic tilt when naming sides", () => {
    const graph = buildRoadGraph(elMonte());
    const { pairs, headingByPinId } = analyzeRoadCorridors([P1, P2], graph, {
      headingOverrides: { p1: 90 },
    });
    expect(headingByPinId.p1).toBe(90);
    expect(headingByPinId.p2).toBe(0);
    const peck = pairOf(pairs, "p1|p2");
    const sideOf = (pair, id) => (pair.a.id === id ? pair.approachA : pair.approachB);
    // Rotated 90° CW: the leg pointing true north is the schematic's west leg.
    expect(sideOf(peck, "p1")).toBe("west");
    expect(sideOf(peck, "p2")).toBe("south");
  });

  it("uses the Locations List NS street to pick the default fold", () => {
    // Diagonal grid: "Diag Rd" at ~45°, "Cross Rd" at ~135°.
    const ways = makeWays([
      { name: "Diag Rd", coords: [[33.998, -118.0324], [34.0, -118.03], [34.002, -118.0276]] },
      { name: "Cross Rd", coords: [[34.002, -118.0324], [34.0, -118.03], [33.998, -118.0276]] },
    ]);
    const graph = buildRoadGraph(ways);
    const pin = { id: "x", locIndex: "010", lat: 34.0, lng: -118.03 };
    const ns = buildLocationStreetLookup([{ loc_index: "010", loc_street_ns: "Diag Rd", loc_street_ew: "Cross Rd" }]);
    const ew = buildLocationStreetLookup([{ loc_index: "010", loc_street_ns: "Cross Rd", loc_street_ew: "Diag Rd" }]);
    const asNs = analyzeRoadCorridors([pin], graph, { locByIndex: ns });
    const asEw = analyzeRoadCorridors([pin], graph, { locByIndex: ew });
    expect(asNs.legsByPinId.x.north.name).toBe("Diag Rd");
    expect(asNs.legsByPinId.x.east.name).toBe("Cross Rd");
    expect(asEw.legsByPinId.x.north.name).toBe("Cross Rd");
    expect(asEw.legsByPinId.x.east.name).toBe("Diag Rd");
    expect(Math.sign(asNs.headingByPinId.x)).not.toBe(Math.sign(asEw.headingByPinId.x));
  });

  it("returns an empty analysis without a graph or pins", () => {
    expect(analyzeRoadCorridors([P1], null).pairs).toEqual([]);
    expect(analyzeRoadCorridors([], buildRoadGraph(elMonte())).ready).toBe(true);
  });
});

describe("roadNetwork fetch", () => {
  afterEach(() => {
    clearRoadNetworkCache();
  });

  it("builds an Overpass around-query and a stable cache key", () => {
    const q = buildOverpassQuery(["34.0660,-118.0300", "34.0740,-118.0300"], 1600);
    expect(q).toContain("around:1600,34.0660,-118.0300,34.0740,-118.0300");
    expect(q).toContain("out geom");
    expect(q).toContain("residential");
    expect(buildOverpassQuery([])).toBe("");
    expect(roadNetworkCacheKey([P2, P1])).toBe(roadNetworkCacheKey([P1, P2]));
    expect(roadNetworkCacheKey([{ id: "x", lat: "nope", lng: 1 }])).toBe("");
  });

  it("fetches missing pins once and reuses cached ways", async () => {
    const elements = elMonte();
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ elements }) }));
    const g1 = await loadRoadGraphForPins([P1], { fetchImpl });
    expect(g1.nodes.size).toBeGreaterThan(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const bodyOf = (call) => decodeURIComponent(call[1].body);
    expect(bodyOf(fetchImpl.mock.calls[0])).toContain("34.0660,-118.0300");

    await loadRoadGraphForPins([P1], { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await loadRoadGraphForPins([P1, P2], { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(bodyOf(fetchImpl.mock.calls[1])).toContain("34.0740,-118.0300");
    expect(bodyOf(fetchImpl.mock.calls[1])).not.toContain("34.0660");
  });

  it("falls back to the next Overpass mirror and surfaces total failure", async () => {
    const elements = elMonte();
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ elements }) });
    const out = await fetchOverpassElements("q", { fetchImpl, endpoints: ["a", "b"] });
    expect(out).toBe(elements);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const bad = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    await expect(fetchOverpassElements("q", { fetchImpl: bad, endpoints: ["a", "b"] }))
      .rejects.toThrow(/no elements/);
    await expect(fetchOverpassElements("q", { fetchImpl: null, endpoints: [] }))
      .rejects.toThrow();
  });

  it("splits many pins into concurrent batches instead of one huge request", async () => {
    const elements = elMonte();
    let peak = 0;
    let live = 0;
    const fetchImpl = vi.fn(async () => {
      live += 1;
      peak = Math.max(peak, live);
      await Promise.resolve();
      live -= 1;
      return { ok: true, json: async () => ({ elements }) };
    });
    const many = range(34.06, 34.075, 0.001).map((lat, i) => ({ id: `m${i}`, lat, lng: -118.03 }));
    await loadRoadGraphForPins(many, { fetchImpl });
    expect(many.length).toBeGreaterThan(ROAD_FETCH_BATCH);
    expect(fetchImpl).toHaveBeenCalledTimes(Math.ceil(many.length / ROAD_FETCH_BATCH));
    expect(peak).toBeGreaterThan(1);
    const coordsPerCall = decodeURIComponent(fetchImpl.mock.calls[0][1].body).match(/34\.0/g) || [];
    expect(coordsPerCall.length).toBeLessThanOrEqual(ROAD_FETCH_BATCH);
  });

  it("keeps the roads that arrived when one batch fails, and retries that batch", async () => {
    const elements = elMonte();
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 2) throw new Error("mirror down");
      return { ok: true, json: async () => ({ elements }) };
    });
    const many = range(34.06, 34.075, 0.001).map((lat, i) => ({ id: `m${i}`, lat, lng: -118.03 }));
    const graph = await loadRoadGraphForPins(many, { fetchImpl, endpoints: ["a"] });
    expect(graph.nodes.size).toBeGreaterThan(0);
    const before = fetchImpl.mock.calls.length;
    await loadRoadGraphForPins(many, { fetchImpl, endpoints: ["a"] });
    expect(fetchImpl.mock.calls.length).toBe(before + 1);
  });

  it("gives up on a mirror that never answers rather than loading forever", async () => {
    const fetchImpl = vi.fn((url, init) => new Promise((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    await expect(
      fetchOverpassElements("q", { fetchImpl, endpoints: ["a"], timeoutMs: 5 }),
    ).rejects.toThrow(/abort/i);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reuses the built graph until new roads arrive", async () => {
    const elements = elMonte();
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ elements }) }));
    const g1 = await loadRoadGraphForPins([P1], { fetchImpl });
    const g2 = await loadRoadGraphForPins([P1], { fetchImpl });
    expect(g2).toBe(g1);
  });
});
