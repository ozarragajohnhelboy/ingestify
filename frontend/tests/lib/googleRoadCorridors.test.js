import { describe, expect, it } from "vitest";
import { haversineMeters } from "../../src/lib/flowCompareCore.js";
import { resolveCorridorPairSides } from "../../src/lib/flowViewSync.js";
import { buildGlobalViewLayout } from "../../src/lib/globalView.js";
import {
  confirmFacingRoutes,
  corridorCandidateWaves,
  corridorLegToward,
  corridorsFromGoogleRoutes,
  googleCorridorCandidates,
  judgeGoogleRoute,
  loadGoogleRoadCorridors,
  pairsFromFacingStreets,
  pathTurnsSharply,
  routeIsSameRoad,
  streetFromDirectionsInstructions,
  streetSharedCorridorCandidates,
} from "../../src/lib/googleRoadCorridors.js";

const A = { id: "a", lat: 34.066, lng: -118.03 };
const B = { id: "b", lat: 34.074, lng: -118.03 };
const C = { id: "c", lat: 34.082, lng: -118.03 };
const EAST = { id: "east", lat: 34.066, lng: -118.02 };

function straightRoute(from, to, { distanceScale = 1, street = "Peck Rd", steps = 8 } = {}) {
  const path = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    path.push({
      lat: from.lat + (to.lat - from.lat) * t,
      lng: from.lng + (to.lng - from.lng) * t,
    });
  }
  return {
    distanceM: haversineMeters(from, to) * distanceScale,
    path,
    street,
  };
}

describe("google road corridors", () => {
  it("reads the road name from a Directions instruction", () => {
    expect(streetFromDirectionsInstructions(
      "Head <b>north</b> on <b>Peck Road</b> toward Valley Blvd",
    )).toBe("Peck Rd");
    expect(streetFromDirectionsInstructions("Turn left onto Valley Boulevard")).toBe("Valley Blvd");
    expect(streetFromDirectionsInstructions("Head north")).toBe("");
    expect(streetFromDirectionsInstructions(
      "Head southeast on <b>Peck Rd/Peck Rd E</b> toward Valley Blvd",
    )).toBe("Peck Rd");
  });

  it("names a Valley leg from the locations list when the drive stepped onto Peck", () => {
    const center = { id: "001", lat: 34.069, lng: -118.028, locIndex: "001" };
    const east = { id: "041", lat: 34.0675, lng: -118.0265, locIndex: "041" };
    const locByIndex = new Map([
      ["001", { loc_street_ns: "Valley Boulevard", loc_street_ew: "Peck Rd" }],
      ["041", { loc_street_ns: "Valley Blvd", loc_street_ew: "Peck Rd" }],
    ]);
    const corridors = corridorsFromGoogleRoutes([center, east], [
      {
        key: "001|041",
        aId: "001",
        bId: "041",
        dist: 180,
        leaveBearing: 180,
        arriveBearing: 0,
        street: "Peck Rd",
      },
    ], { locByIndex, headingOverrides: { "001": 0, "041": 0 } });
    expect(corridors.pairs[0].approachA).toBe("south");
    expect(corridors.pairs[0].approachB).toBe("north");
    expect(corridors.pairs[0].street).toBe("Valley Boulevard");
  });

  it("does not let ATR report axes rewrite a TMC–TMC corridor", () => {
    const tmcWest = { id: "001", locIndex: "001", lat: 34.07, lng: -118.05 };
    const tmcEast = { id: "002", locIndex: "002", lat: 34.07, lng: -118.03 };
    const route = {
      key: "001|002",
      aId: "001",
      bId: "002",
      dist: 1800,
      leaveBearing: 90,
      arriveBearing: 270,
      street: "Valley Blvd",
    };
    const atrDataAxisByPinId = { "001": "ns", "002": "ns" };
    const unaware = corridorsFromGoogleRoutes([tmcWest, tmcEast], [route]);
    const withNoise = corridorsFromGoogleRoutes([tmcWest, tmcEast], [route], { atrDataAxisByPinId });
    expect(withNoise.pairs).toHaveLength(1);
    expect(withNoise.pairs[0].approachA).toBe(unaware.pairs[0].approachA);
    expect(withNoise.pairs[0].approachB).toBe(unaware.pairs[0].approachB);
    expect(withNoise.headingByPinId["001"]).toBe(unaware.headingByPinId["001"]);
    expect(withNoise.headingByPinId["002"]).toBe(unaware.headingByPinId["002"]);
    expect(withNoise.atrRoadAxisByPinId["001"]).toBeUndefined();
  });

  it("keeps a direct drive and names the departure sides", () => {
    const judged = judgeGoogleRoute(A, B, straightRoute(A, B), [A, B, EAST]);
    expect(judged).toMatchObject({
      key: "a|b",
      aId: "a",
      bId: "b",
      street: "Peck Rd",
    });
    expect(judged.leaveBearing < 15 || judged.leaveBearing > 345).toBe(true);
    expect(judged.arriveBearing).toBeGreaterThan(170);
    expect(judged.arriveBearing).toBeLessThan(190);
  });

  it("drops a drive that passes another pin or takes a long detour", () => {
    expect(judgeGoogleRoute(A, C, straightRoute(A, C), [A, B, C])).toBeNull();
    expect(judgeGoogleRoute(A, B, straightRoute(A, B, { distanceScale: 4 }), [A, B])).toBeNull();
  });

  it("keeps an ATR–ATR drive only when it stays on one road", () => {
    const a1 = { id: "atr-1", locIndex: "a001", locationKey: "atr:a001", lat: A.lat, lng: A.lng };
    const a2 = { id: "atr-2", locIndex: "a002", locationKey: "atr:a002", lat: B.lat, lng: B.lng };
    expect(judgeGoogleRoute(a1, a2, straightRoute(a1, a2), [a1, a2])).not.toBeNull();
    expect(judgeGoogleRoute(a1, a2, straightRoute(a1, a2, { distanceScale: 1.5 }), [a1, a2])).toBeNull();
  });

  it("does not join two ATR stations on different streets, even on a short bent drive", () => {
    const a1 = { id: "atr-1", locIndex: "a001", locationKey: "atr:a001", lat: 34.066, lng: -118.03 };
    const a2 = { id: "atr-2", locIndex: "a002", locationKey: "atr:a002", lat: 34.070, lng: -118.0255 };
    // North along one street, then east along another: a corner, not a midblock link.
    const corner = { lat: 34.070, lng: -118.03 };
    const bent = {
      distanceM: haversineMeters(a1, corner) + haversineMeters(corner, a2),
      path: [a1, corner, a2].map(({ lat, lng }) => ({ lat, lng })),
      street: "Peck Rd",
    };
    expect(judgeGoogleRoute(a1, a2, bent, [a1, a2])).toBeNull();
    expect(judgeGoogleRoute(a1, a2, straightRoute(a1, a2), [a1, a2])).not.toBeNull();
  });

  it("names ATR–ATR approaches from the map, not the drive's first meters", () => {
    const south = { id: "atr-1", locIndex: "a001", locationKey: "atr:a001", lat: 34.066, lng: -118.03 };
    const north = { id: "atr-3", locIndex: "a003", locationKey: "atr:a003", lat: 34.074, lng: -118.03 };
    const corridors = corridorsFromGoogleRoutes([south, north], [{
      key: "atr-1|atr-3",
      aId: "atr-1",
      bId: "atr-3",
      dist: 900,
      leaveBearing: 90,
      arriveBearing: 270,
      street: "Yosemite St",
    }]);
    expect(corridors.pairs[0].approachA).toBe("north");
    expect(corridors.pairs[0].approachB).toBe("south");
  });

  it("keeps a TMC–TMC drive that passes an ATR, but not one that passes a TMC", () => {
    const atr = { id: "atr-1", locIndex: "a001", locationKey: "atr:a001", lat: B.lat, lng: B.lng };
    expect(judgeGoogleRoute(A, C, straightRoute(A, C), [A, atr, C])).not.toBeNull();
    expect(judgeGoogleRoute(A, C, straightRoute(A, C), [A, B, C])).toBeNull();
  });

  it("asks TMC neighbors without an ATR taking the slot, and never ATR to ATR", () => {
    const atrMid = { id: "atr-1", locIndex: "a001", locationKey: "atr:a001", lat: 34.070, lng: -118.03 };
    const atrFar = { id: "atr-2", locIndex: "a002", locationKey: "atr:a002", lat: 34.078, lng: -118.03 };
    const waves = corridorCandidateWaves([A, atrMid, B, atrFar], { perSide: 1 });
    const keys = waves.flat().map((cand) => cand.key);
    expect(waves[0].map((cand) => cand.key)).toEqual(["a|b"]);
    expect(keys).toContain("a|atr-1");
    expect(keys).toContain("atr-1|b");
    expect(keys.some((key) => key.includes("atr-1") && key.includes("atr-2"))).toBe(false);
  });

  describe("an ATR-only project", () => {
    const atr = (id, code, lat, lng) => ({ id, locIndex: code, locationKey: `atr:${code}`, lat, lng });
    const a1 = atr("atr-1", "a001", 34.066, -118.03);
    const a2 = atr("atr-2", "a002", 34.074, -118.03);
    const a3 = atr("atr-3", "a003", 34.082, -118.03);

    it("pairs each ATR with its neighbor, since no TMC can link them", () => {
      const keys = corridorCandidateWaves([a1, a2, a3], { perSide: 1 }).flat().map((cand) => cand.key);
      expect(keys).toEqual(expect.arrayContaining(["atr-1|atr-2", "atr-2|atr-3"]));
    });

    it("keeps the near ATR drives and drops the one that passes another ATR", async () => {
      const routes = await loadGoogleRoadCorridors([a1, a2, a3], {
        routeBetween: async (from, to) => straightRoute(from, to),
      });
      const keys = routes.map((route) => route.key);
      expect(keys).toEqual(expect.arrayContaining(["atr-1|atr-2", "atr-2|atr-3"]));
      expect(keys).not.toContain("atr-1|atr-3");
    });

    it("builds one connected column for the Global View", async () => {
      const routes = await loadGoogleRoadCorridors([a1, a2, a3], {
        routeBetween: async (from, to) => straightRoute(from, to),
      });
      const corridors = corridorsFromGoogleRoutes([a1, a2, a3], routes);
      expect(corridors.pairs).toHaveLength(2);
      const layout = buildGlobalViewLayout({
        pins: [a1, a2, a3],
        labels: { "atr-1": "a001", "atr-2": "a002", "atr-3": "a003" },
        corridorPairs: corridors.pairs,
      });
      expect(layout.links).toHaveLength(2);
      expect(new Set(layout.cells.map((cell) => cell.col)).size).toBe(1);
      expect(layout.rowCount).toBe(3);
    });

    it("keeps each ATR on one road: a C-shape keeps the N/S links and drops the E/W hop", () => {
      const a001 = atr("atr-1", "a001", 39.99, -104.96);
      const a002 = atr("atr-2", "a002", 39.99, -104.94);
      const a003 = atr("atr-3", "a003", 39.98, -104.96);
      const a004 = atr("atr-4", "a004", 39.98, -104.94);
      const corridors = corridorsFromGoogleRoutes([a001, a002, a003, a004], [
        { key: "atr-1|atr-3", aId: "atr-1", bId: "atr-3", dist: 1000, leaveBearing: 90, arriveBearing: 270, street: "Yosemite" },
        { key: "atr-3|atr-4", aId: "atr-3", bId: "atr-4", dist: 1200, leaveBearing: 0, arriveBearing: 180, street: "E 160th" },
        { key: "atr-4|atr-2", aId: "atr-4", bId: "atr-2", dist: 1000, leaveBearing: 90, arriveBearing: 270, street: "Lima" },
      ]);
      const byKey = Object.fromEntries(corridors.pairs.map((pair) => [pair.key, pair]));
      expect(byKey["atr-1|atr-3"].approachA).toBe("south");
      expect(byKey["atr-1|atr-3"].approachB).toBe("north");
      expect(byKey["atr-3|atr-4"]).toBeUndefined();
      expect(corridors.headingByPinId["atr-3"]).toBe(0);
      expect(corridors.headingByPinId["atr-4"]).toBe(0);
      expect(byKey["atr-4|atr-2"].approachA).toBe("north");
      expect(byKey["atr-4|atr-2"].approachB).toBe("south");
      const layout = buildGlobalViewLayout({
        pins: [a001, a002, a003, a004],
        labels: { "atr-1": "a001", "atr-2": "a002", "atr-3": "a003", "atr-4": "a004" },
        corridorPairs: corridors.pairs,
      });
      expect(layout.links).toHaveLength(2);
      expect(layout.links.filter((link) => link.direction === "v")).toHaveLength(2);
    });

    it("keeps a corner drive between two ATRs as the road axis of each, never as a link", () => {
      const south = atr("atr-1", "a001", 34.066, -118.03);
      const east = atr("atr-2", "a002", 34.0732, -118.0285);
      // 800 m north along a001's street, then 130 m east: a corner onto a002's street.
      const corner = { lat: 34.0732, lng: -118.03 };
      const bent = {
        distanceM: haversineMeters(south, corner) + haversineMeters(corner, east),
        path: [south, corner, east].map(({ lat, lng }) => ({ lat, lng })),
        street: "Peck Rd",
      };
      const judged = judgeGoogleRoute(south, east, bent, [south, east]);
      expect(judged.exitOnly).toBe(true);
      const corridors = corridorsFromGoogleRoutes([south, east], [judged]);
      expect(corridors.pairs).toEqual([]);
      // a001 runs north-south. a002 was reached from the west, so its road runs east-west.
      expect(corridors.atrRoadAxisByPinId["atr-1"]).toBe("ns");
      expect(corridors.atrRoadAxisByPinId["atr-2"]).toBe("ew");
      expect(corridors.snappedPinIds.has("atr-1")).toBe(true);
      const layout = buildGlobalViewLayout({
        pins: [south, east],
        labels: { "atr-1": "a001", "atr-2": "a002" },
        corridorPairs: corridors.pairs,
        atrAxisByPinId: corridors.atrRoadAxisByPinId,
      });
      expect(layout.links).toEqual([]);
      const byPin = Object.fromEntries(layout.cells.map((cell) => [cell.pinId, cell.atrAxis]));
      expect(byPin).toEqual({ "atr-1": "ns", "atr-2": "ew" });
    });

    it("trusts the axis the ATR report was written for over a straight drive between them", () => {
      const cases = [
        // Two ATRs side by side along an east–west highway, each counted on a north–south road.
        { from: atr("atr-1", "a004", 34.066, -118.03), to: atr("atr-2", "a005", 34.066, -118.02), dataAxis: "ns", linkAxis: "ew" },
        // Two ATRs one above the other, each counted on an east–west road (another project).
        { from: atr("atr-3", "a010", 40.0, -100.0), to: atr("atr-4", "a011", 40.01, -100.0), dataAxis: "ew", linkAxis: "ns" },
      ];
      for (const { from, to, dataAxis, linkAxis } of cases) {
        const route = judgeGoogleRoute(from, to, straightRoute(from, to), [from, to]);
        const unaware = corridorsFromGoogleRoutes([from, to], [route]);
        expect(unaware.pairs).toHaveLength(1);
        const dataAxisByPinId = { [from.id]: dataAxis, [to.id]: dataAxis };
        const aware = corridorsFromGoogleRoutes([from, to], [route], { atrDataAxisByPinId: dataAxisByPinId });
        expect(aware.pairs).toEqual([]);
        expect(aware.atrRoadAxisByPinId).toEqual(dataAxisByPinId);
        expect(aware.headingByPinId[from.id]).toBe(dataAxis === "ew" ? 90 : 0);
        // The same drive stays a link when the report agrees with it.
        const agreeing = corridorsFromGoogleRoutes([from, to], [route], {
          atrDataAxisByPinId: { [from.id]: linkAxis, [to.id]: linkAxis },
        });
        expect(agreeing.pairs).toHaveLength(1);
      }
    });

    it("lets a gentle curve between two ATRs stay one road", () => {
      const from = atr("atr-1", "a001", 34.066, -118.03);
      const to = atr("atr-2", "a002", 34.074, -118.0292);
      const curve = {
        distanceM: haversineMeters(from, to) * 1.02,
        path: [from, { lat: 34.070, lng: -118.0299 }, to].map(({ lat, lng }) => ({ lat, lng })),
        street: "Lima St",
      };
      expect(pathTurnsSharply(curve.path)).toBe(false);
      expect(judgeGoogleRoute(from, to, curve, [from, to]).exitOnly).toBeUndefined();
    });

    it("still never pairs ATR to ATR once a TMC is on the project", async () => {
      const routes = await loadGoogleRoadCorridors([A, a1, a2], {
        routeBetween: async (from, to) => straightRoute(from, to),
      });
      expect(routes.map((route) => route.key)).not.toContain("atr-1|atr-2");
    });
  });

  it("links 009 to 010 even with ATRs parked on both corners", async () => {
    const loc009 = { id: "009", locIndex: "009", lat: 34.070, lng: -118.050 };
    const a003 = { id: "atr-3", locIndex: "a003", locationKey: "atr:a003", lat: 34.0712, lng: -118.050 };
    const loc010 = { id: "010", locIndex: "010", lat: 34.070, lng: -118.032 };
    const a004 = { id: "atr-4", locIndex: "a004", locationKey: "atr:a004", lat: 34.0705, lng: -118.0322 };
    const routes = await loadGoogleRoadCorridors([loc009, a003, loc010, a004], {
      routeBetween: async (from, to) => straightRoute(from, to),
    });
    expect(routes.map((route) => route.key)).toContain("009|010");
  });

  it("asks for the next neighbor on a side only after the nearest is listed first", () => {
    const waves = googleCorridorCandidates([A, B, C], { perSide: 2 });
    expect(waves[0].map((cand) => cand.key).sort()).toEqual(["a|b", "b|c"]);
    expect(waves[1].map((cand) => cand.key)).toEqual(["a|c"]);
  });

  it("links the next pin on a side when the nearest drive is a detour", async () => {
    const near = { id: "near", lat: 34.07, lng: -118.026 };
    const far = { id: "far", lat: 34.078, lng: -118.03 };
    const routes = await loadGoogleRoadCorridors([A, near, far], {
      routeBetween: async (from, to) => {
        const key = [from.id, to.id].sort().join("|");
        if (key === "a|near" || key === "far|near") return straightRoute(from, to, { distanceScale: 4 });
        return straightRoute(from, to);
      },
    });
    const keys = routes.map((route) => route.key);
    expect(keys).toContain("a|far");
    expect(keys).not.toContain("a|near");
  });

  it("treats a drive as one street when that street is most of the trip", () => {
    expect(routeIsSameRoad([
      { instructions: "Head east on Rankin Rd", distanceM: 2400 },
      { instructions: "Turn right onto Will Clayton Pkwy", distanceM: 200 },
    ])).toBe(true);
    expect(routeIsSameRoad([
      { instructions: "Head east on Rankin Rd", distanceM: 400 },
      { instructions: "Turn right onto Will Clayton Pkwy", distanceM: 400 },
    ])).toBe(false);
  });

  it("keeps a straight same-road drive past 3 km and drops one that turns", () => {
    const far = { id: "far", lat: 34.11, lng: -118.03 };
    expect(judgeGoogleRoute(A, far, straightRoute(A, far), [A, far])).not.toBeNull();
    expect(judgeGoogleRoute(A, far, straightRoute(A, far, { distanceScale: 1.5 }), [A, far])).toBeNull();
  });

  it("keeps 009 to 010 when both locations list E 160th and the drive bends", () => {
    const loc009 = { id: "009", locIndex: "009", lat: 34.07, lng: -118.05 };
    const loc010 = { id: "010", locIndex: "010", lat: 34.075, lng: -118.02 };
    const locByIndex = new Map([
      ["009", { loc_street_ew: "E 160th Ave", loc_street_ns: "Yosemite St" }],
      ["010", { loc_street_ew: "E 160th Avenue", loc_street_ns: "Havana St" }],
    ]);
    const bent = straightRoute(loc009, loc010, { distanceScale: 1.45, street: "State Hwy 7" });
    expect(judgeGoogleRoute(loc009, loc010, bent, [loc009, loc010])).toBeNull();
    expect(judgeGoogleRoute(loc009, loc010, bent, [loc009, loc010], { locByIndex })).not.toBeNull();
  });

  it("ignores a U-turn when naming which way the road leaves the far pin", () => {
    const west = { id: "009", lat: 39.9867, lng: -104.8844 };
    const east = { id: "010", lat: 39.9867, lng: -104.8655 };
    const beyond = { lat: 39.9867, lng: -104.858 };
    const there = [west, { lat: 39.9867, lng: -104.87 }, beyond];
    const back = [{ lat: 39.98675, lng: -104.858 }, { lat: 39.98675, lng: -104.8655 }];
    const route = {
      distanceM: haversineMeters(west, beyond) + haversineMeters(beyond, east),
      path: [...there, ...back],
      street: "E 160th Ave",
      sameRoad: true,
    };
    const judged = judgeGoogleRoute(west, east, route, [west, east]);
    expect(judged).not.toBeNull();
    // The drive came back from the east, but the road at 010 runs toward 009 (west).
    expect(judged.arriveBearing).toBeGreaterThan(255);
    expect(judged.arriveBearing).toBeLessThan(285);
  });

  it("keeps a turn that leaves a right angle off the far pin", () => {
    const from = { id: "a", lat: 34.07, lng: -118.05 };
    const to = { id: "b", lat: 34.07, lng: -118.04 };
    const corner = { lat: 34.0685, lng: -118.05 };
    const route = {
      distanceM: haversineMeters(from, corner) + haversineMeters(corner, to),
      path: [from, corner, to],
      street: "Peck Rd",
    };
    const judged = judgeGoogleRoute(from, to, route, [from, to]);
    expect(judged).not.toBeNull();
    expect(judged.leaveBearing).toBeGreaterThan(170);
    expect(judged.leaveBearing).toBeLessThan(190);
  });

  it("asks about a farther pin that the locations list puts on the same street", () => {
    const near = { id: "near", lat: 34.07, lng: -118.026, locIndex: "002" };
    const far = { id: "far", lat: 34.1, lng: -118.03, locIndex: "003" };
    const locByIndex = new Map([
      ["001", { loc_street_ew: "Rankin Rd", loc_street_ns: "Hawes Rd" }],
      ["003", { loc_street_ew: "Rankin Road", loc_street_ns: "Frontage Rd" }],
      ["002", { loc_street_ew: "Feeder Rd", loc_street_ns: "School St" }],
    ]);
    const shared = streetSharedCorridorCandidates(
      [{ ...A, locIndex: "001" }, near, far],
      locByIndex,
    );
    expect(shared.map((cand) => cand.key)).toEqual(["a|far"]);
  });

  it("keeps a pin beside the road, and a long drive that stays on one street", () => {
    const beside = { id: "side", lat: 34.07, lng: -118.029 };
    expect(judgeGoogleRoute(A, B, straightRoute(A, B), [A, B, beside])).not.toBeNull();
    const longWay = { ...straightRoute(A, B, { distanceScale: 3 }), sameRoad: true };
    expect(judgeGoogleRoute(A, B, longWay, [A, B])).not.toBeNull();
    expect(judgeGoogleRoute(A, B, straightRoute(A, B, { distanceScale: 3 }), [A, B])).toBeNull();
  });

  it("drops a google link that runs straight through another location", () => {
    const top = { id: "054", lat: 34.074, lng: -118.03 };
    const mid = { id: "001", lat: 34.07, lng: -118.0296 };
    const low = { id: "041", lat: 34.066, lng: -118.03 };
    const corridors = corridorsFromGoogleRoutes([top, mid, low], [
      {
        key: "041|054",
        aId: "054",
        bId: "041",
        dist: 900,
        leaveBearing: 180,
        arriveBearing: 0,
        street: "Peck Rd",
      },
      {
        key: "001|054",
        aId: "054",
        bId: "001",
        dist: 450,
        leaveBearing: 180,
        arriveBearing: 0,
        street: "Peck Rd",
      },
    ]);
    expect(corridors.pairs.map((pair) => pair.key)).toEqual(["001|054"]);
  });

  it("drops a freeway hop and keeps a surface street", () => {
    const north = { id: "001", lat: 34.069, lng: -118.028 };
    const south = { id: "055", lat: 34.065, lng: -118.029 };
    expect(judgeGoogleRoute(north, south, {
      ...straightRoute(north, south, { street: "San Bernardino Fwy" }),
      streets: ["Valley Blvd", "San Bernardino Fwy", "Asher St"],
      sameRoad: false,
    }, [north, south])).toBeNull();
    expect(judgeGoogleRoute(north, south, {
      ...straightRoute(north, south, { street: "Valley Blvd" }),
      streets: ["Valley Blvd"],
      sameRoad: true,
    }, [north, south])).not.toBeNull();
    expect(judgeGoogleRoute(north, south, {
      ...straightRoute(north, south, { street: "N Sam Houston Pkwy E" }),
      streets: ["W Rankin Rd", "N Sam Houston Pkwy E", "Rankin Rd"],
      sameRoad: false,
    }, [north, south])).not.toBeNull();
  });

  it("does not dash across the freeway when a closer pin sits toward that side", () => {
    const center = { id: "001", lat: 34.069, lng: -118.028 };
    const mid = { id: "040", lat: 34.0683, lng: -118.0283 };
    const south = { id: "055", lat: 34.0652, lng: -118.0292 };
    const corridors = corridorsFromGoogleRoutes([center, mid, south], [
      {
        key: "001|055",
        aId: "001",
        bId: "055",
        dist: 500,
        leaveBearing: 180,
        arriveBearing: 0,
        street: "Valley Blvd",
      },
      {
        key: "001|040",
        aId: "001",
        bId: "040",
        dist: 80,
        leaveBearing: 190,
        arriveBearing: 10,
        street: "Valley Blvd",
      },
    ]);
    expect(corridors.pairs.map((pair) => pair.key)).toEqual(["001|040"]);
    const facing = pairsFromFacingStreets(
      [center, mid, south],
      {
        "001": { south: "Valley Blvd" },
        "040": {},
        "055": { north: "Valley Blvd" },
      },
      { "001": 0, "040": 0, "055": 0 },
    );
    expect(facing.map((route) => route.key)).not.toContain("001|055");
  });

  it("keeps Valley Blvd when the nearby pin is off to the side", () => {
    const west = { id: "056", lat: 34.07004, lng: -118.02965 };
    const center = { id: "001", lat: 34.06889, lng: -118.02818 };
    const side = { id: "040", lat: 34.06815, lng: -118.02955 };
    const corridors = corridorsFromGoogleRoutes([west, center, side], [
      {
        key: "001|056",
        aId: "056",
        bId: "001",
        dist: 190,
        leaveBearing: 140,
        arriveBearing: 320,
        street: "Valley Blvd",
      },
      {
        key: "001|040",
        aId: "001",
        bId: "040",
        dist: 110,
        leaveBearing: 220,
        arriveBearing: 40,
        street: "Peck Rd",
      },
    ]);
    expect(corridors.pairs.map((pair) => pair.key).sort()).toEqual(["001|040", "001|056"]);
  });

  it("keeps every direct drive, shorter first, so a second neighbor is not deleted", () => {
    const far = { id: "c", lat: 34.07, lng: -118.02 };
    const corridors = corridorsFromGoogleRoutes([A, B, far], [
      {
        key: "a|b",
        aId: "a",
        bId: "b",
        dist: 100,
        leaveBearing: 0,
        arriveBearing: 180,
        street: "Peck Rd",
      },
      {
        key: "a|c",
        aId: "a",
        bId: "c",
        dist: 400,
        leaveBearing: 8,
        arriveBearing: 180,
        street: "Peck Rd",
      },
    ]);
    expect(corridors.pairs.map((pair) => pair.key)).toEqual(["a|b", "a|c"]);
    expect(corridors.pairs[0].approachA).toBe("north");
    expect(corridors.pairs[0].approachB).toBe("south");
    expect(corridors.snappedPinIds.has("a")).toBe(true);
    expect(corridors.snappedPinIds.has("c")).toBe(true);
  });

  it("connects facing legs that show the same street", () => {
    const west = { id: "001", lat: 34.0, lng: -118.02 };
    const east = { id: "004", lat: 34.004, lng: -118.008 };
    const routes = pairsFromFacingStreets(
      [west, east],
      {
        "001": { east: "West Lake Houston Parkway" },
        "004": { west: "W Lake Houston Pkwy" },
      },
      { "001": 0, "004": 0 },
    );
    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({
      key: "001|004",
      aId: "001",
      bId: "004",
      approachA: "east",
      approachB: "west",
      street: "W Lake Houston Pkwy",
    });
    const corridors = corridorsFromGoogleRoutes([west, east], routes, {
      headingOverrides: { "001": 0, "004": 0 },
    });
    expect(corridors.pairs[0].approachA).toBe("east");
    expect(corridors.pairs[0].approachB).toBe("west");
  });

  it("links the next intersection on that street and skips the one beyond it", () => {
    const west = { id: "003", lat: 34.0, lng: -118.03 };
    const mid = { id: "mid", lat: 34.0, lng: -118.02 };
    const east = { id: "002", lat: 34.0, lng: -118.01 };
    const routes = pairsFromFacingStreets(
      [west, mid, east],
      {
        "003": { east: "Rankin Rd" },
        mid: { west: "Rankin Rd", east: "Rankin Rd" },
        "002": { west: "Rankin Rd" },
      },
      { "003": 0, mid: 0, "002": 0 },
    );
    expect(routes.map((route) => route.key).sort()).toEqual(["002|mid", "003|mid"]);
  });

  it("does not connect past a location that sits between them", () => {
    const south = { id: "041", lat: 34.0, lng: -118.02 };
    const mid = { id: "001", lat: 34.008, lng: -118.019 };
    const north = { id: "056", lat: 34.016, lng: -118.02 };
    const routes = pairsFromFacingStreets(
      [south, mid, north],
      {
        "041": { north: "Valley Blvd" },
        "001": {},
        "056": { south: "Valley Blvd" },
      },
      { "041": 0, "001": 0, "056": 0 },
    );
    expect(routes.map((route) => route.key)).not.toContain("041|056");
  });

  it("drops a same-name pair when the drive uses a different road", async () => {
    const a = { id: "001", lat: 34.06, lng: -118.03 };
    const b = { id: "055", lat: 34.05, lng: -118.028 };
    const proposed = pairsFromFacingStreets(
      [a, b],
      {
        "001": { south: "Valley Blvd" },
        "055": { north: "Valley Blvd" },
      },
      { "001": 0, "055": 0 },
    );
    expect(proposed).toHaveLength(1);
    const kept = await confirmFacingRoutes([a, b], proposed, async () => straightRoute(a, b, {
      street: "San Bernardino Fwy",
      sameRoad: true,
    }));
    expect(kept).toEqual([]);
  });

  it("keeps a same-name pair when the drive stays on that street", async () => {
    const a = { id: "003", lat: 34.06, lng: -118.04 };
    const b = { id: "002", lat: 34.06, lng: -118.02 };
    const proposed = pairsFromFacingStreets(
      [a, b],
      {
        "003": { east: "Rankin Rd" },
        "002": { west: "Rankin Rd" },
      },
      { "003": 0, "002": 0 },
    );
    const kept = await confirmFacingRoutes([a, b], proposed, async () => ({
      ...straightRoute(a, b, { street: "Rankin Rd" }),
      sameRoad: true,
    }));
    expect(kept.map((route) => route.key)).toEqual(["002|003"]);
  });

  it("keeps a long facing pair when the drive starts on that street", async () => {
    const a = { id: "003", lat: 30.02, lng: -95.30 };
    const b = { id: "002", lat: 29.97, lng: -95.18 };
    const proposed = pairsFromFacingStreets(
      [a, b],
      { "003": { east: "Rankin Rd" }, "002": { west: "Rankin Rd" } },
      { "003": 40, "002": 40 },
    );
    const kept = await confirmFacingRoutes([a, b], proposed, async () => ({
      ...straightRoute(a, b, { street: "N Sam Houston Pkwy E" }),
      streets: ["W Rankin Rd", "N Sam Houston Pkwy E", "Rankin Rd"],
      sameRoad: false,
    }));
    expect(kept.map((route) => route.key)).toEqual(["002|003"]);
  });

  it("drops a drive that runs through the intersection of another location", () => {
    const top = { id: "054", lat: 34.074, lng: -118.03 };
    const mid = { id: "001", lat: 34.07, lng: -118.0293 };
    const low = { id: "041", lat: 34.066, lng: -118.03 };
    expect(judgeGoogleRoute(top, low, straightRoute(top, low), [top, mid, low])).toBeNull();
  });

  it("does not jump a pin that already sits on that street", () => {
    const west = { id: "a", lat: 34.0, lng: -118.03 };
    const mid = { id: "m", lat: 34.0, lng: -118.02 };
    const east = { id: "b", lat: 34.0, lng: -118.01 };
    const routes = pairsFromFacingStreets(
      [west, mid, east],
      {
        a: { east: "Rankin Rd" },
        m: { east: "Rankin Rd" },
        b: { west: "Rankin Rd" },
      },
      { a: 0, m: 0, b: 0 },
    );
    expect(routes.map((route) => route.key)).not.toContain("a|b");
  });

  it("leaves a same street name unconnected when that pin is behind the leg", () => {
    const origin = { id: "a", lat: 34.0, lng: -118.02 };
    const behind = { id: "n", lat: 34.0, lng: -118.04 };
    const routes = pairsFromFacingStreets(
      [origin, behind],
      {
        a: { east: "Rankin Rd" },
        n: { west: "Rankin Rd" },
      },
      { a: 0, n: 0 },
    );
    expect(routes).toEqual([]);
  });

  it("keeps the opposite legs when those streets already match", () => {
    const northPin = { id: "001", lat: 34.02, lng: -118.02 };
    const southPin = { id: "003", lat: 34.01, lng: -118.02 };
    const routes = pairsFromFacingStreets(
      [northPin, southPin],
      {
        "001": { south: "Heritage Blvd", east: "Cross St" },
        "003": { north: "Heritage Blvd", west: "Other Rd" },
      },
      { "001": 0, "003": 0 },
    );
    expect(routes).toHaveLength(1);
    const sideByPin = { [routes[0].aId]: routes[0].approachA, [routes[0].bId]: routes[0].approachB };
    expect(sideByPin["001"]).toBe("south");
    expect(sideByPin["003"]).toBe("north");
  });

  it("keeps 001 south to 003 west when the road curves into 003's west leg", () => {
    // 26-130218, Wildwood FL. 003 sits almost due south of 001, and 003 has no north leg.
    const p001 = { id: "001", lat: 28.83979436665389, lng: -82.01755091708446, locIndex: "001" };
    const p003 = { id: "003", lat: 28.83846192601943, lng: -82.01726422587247, locIndex: "003" };
    const locByIndex = new Map([
      ["001", { loc_street_ns: "Buena Vista Blvd/Heritage Blvd", loc_street_ew: "SR 44" }],
      ["003", { loc_street_ns: "Heritage Blvd", loc_street_ew: "Buena Vista Blvd W" }],
    ]);
    const legsWithVolumeByPinId = new Map([
      ["001", new Set(["north", "south", "east", "west"])],
      ["003", new Set(["south", "east", "west"])],
    ]);
    const path = [
      p001,
      { lat: p001.lat - 0.0006, lng: p001.lng },
      { lat: p003.lat + 0.0002, lng: p003.lng - 0.0007 },
      { lat: p003.lat, lng: p003.lng - 0.0006 },
      p003,
    ];
    const judged = judgeGoogleRoute(p001, p003, {
      distanceM: 260,
      path,
      street: "Buena Vista Blvd",
      sameRoad: true,
    }, [p001, p003]);
    const corridors = corridorsFromGoogleRoutes([p001, p003], [judged], {
      locByIndex,
      legsWithVolumeByPinId,
      headingOverrides: { "001": 0, "003": 0 },
    });
    expect(corridors.pairs[0].approachA).toBe("south");
    expect(corridors.pairs[0].approachB).toBe("west");
  });

  it("skips a leg when the count set is empty instead of using all four sides", () => {
    const pin = { lat: 34.01, lng: -118.02 };
    const other = { lat: 34.0, lng: -118.02 };
    expect(corridorLegToward(pin, other, {
      heading: 0,
      routeBearing: 180,
      liveLegs: new Set(),
    })).toBeNull();
    expect(corridorLegToward(pin, other, {
      heading: 0,
      routeBearing: 180,
      liveLegs: null,
    })).toBe("south");
  });

  it("does not put the dash on the missing east leg of a 3-leg location", () => {
    const pin = { lat: 34.0, lng: -118.01 };
    const other = { lat: 34.0, lng: -118.0 };
    const side = corridorLegToward(pin, other, {
      heading: 0,
      routeBearing: 90,
      liveLegs: new Set(["north", "south", "west"]),
    });
    expect(side).not.toBe("east");
    expect(["north", "south", "west"]).toContain(side);
  });

  it("keeps the Rankin Rd legs when the drive starts on a frontage road", () => {
    // 26-450017, Houston TX. Rankin Rd runs WNW-ESE across both Eastex Fwy frontage roads.
    const p003 = { id: "003", lat: 29.93, lng: -95.33, locIndex: "003" };
    const p002 = { id: "002", lat: 29.928157, lng: -95.324156, locIndex: "002" };
    const p001 = { id: "001", lat: 29.927696, lng: -95.322695, locIndex: "001" };
    const locByIndex = new Map([
      ["001", { loc_street_ns: "Eastex Freeway Feeder Rd/Eastex Fwy/I 69/US 59 NB Frontage Rd", loc_street_ew: "Rankin Rd" }],
      ["002", { loc_street_ns: "Eastex Freeway Feeder Rd/Eastex Fwy/I 69/US 59 SB Frontage Rd", loc_street_ew: "Rankin Rd" }],
      ["003", { loc_street_ns: "Sam's Truck Tire Service #2 Access W Dwy/The Lighthouse Church & Ministries Dwy", loc_street_ew: "Rankin Rd" }],
    ]);
    const corridors = corridorsFromGoogleRoutes([p001, p002, p003], [
      { key: "001|002", aId: "002", bId: "001", dist: 160, leaveBearing: 20, arriveBearing: 20, street: "Rankin Rd" },
      { key: "002|003", aId: "003", bId: "002", dist: 620, leaveBearing: 110, arriveBearing: 200, street: "Rankin Rd" },
    ], { locByIndex, headingOverrides: { "001": 20, "002": 20, "003": 20 } });
    const sides = Object.fromEntries(corridors.pairs.map((pair) => [
      pair.key,
      { [pair.a.id]: pair.approachA, [pair.b.id]: pair.approachB },
    ]));
    expect(sides["001|002"]).toEqual({ "002": "east", "001": "west" });
    expect(sides["002|003"]).toEqual({ "003": "east", "002": "west" });
  });

  it("keeps a Valley leg that faces the other pin when the drive leaves on Peck", () => {
    const northPin = { id: "001", lat: 34.02, lng: -118.02, locIndex: "001" };
    const southPin = { id: "003", lat: 34.01, lng: -118.02, locIndex: "003" };
    const locByIndex = new Map([
      ["001", { loc_street_ns: "Valley Boulevard", loc_street_ew: "Peck Rd" }],
      ["003", { loc_street_ns: "Valley Blvd", loc_street_ew: "Peck Rd" }],
    ]);
    const corridors = corridorsFromGoogleRoutes([northPin, southPin], [
      { key: "001|003", aId: "001", bId: "003", dist: 1200, leaveBearing: 90, arriveBearing: 270, street: "Peck Rd" },
    ], { locByIndex, headingOverrides: { "001": 0, "003": 0 } });
    expect(corridors.pairs[0].approachA).toBe("south");
    expect(corridors.pairs[0].approachB).toBe("north");
  });

  it("puts every 1st St location in one row even when each drive starts on the cross street", () => {
    // 25-010051, Santa Ana CA. Thirty intersections on one straight street.
    const coords = [
      [-117.8851953417918, 33.74545061484432], [-117.8828229485671, 33.74546290364513],
      [-117.8809323725633, 33.74546868311042], [-117.8785855960969, 33.74546480757471],
      [-117.8776001482798, 33.74546792201345], [-117.8764605315499, 33.74545660657675],
      [-117.8744820487278, 33.74546078194991], [-117.8724142865002, 33.74547201019328],
      [-117.8709480937823, 33.74545020700644], [-117.86974228197, 33.74547086934489],
      [-117.8687088154899, 33.74545345382887], [-117.8676739710805, 33.74545826470263],
      [-117.866504756588, 33.74544100170601], [-117.8645432783754, 33.745471106254],
      [-117.8633368988856, 33.74547437122249], [-117.8622201627537, 33.74547753471128],
      [-117.8609420898082, 33.7454996735902], [-117.8605885943362, 33.74548155567359],
      [-117.8596325642592, 33.74547487577635], [-117.8590292945039, 33.74551860314858],
      [-117.8569933996149, 33.74549421662866], [-117.8518779857899, 33.74547323127813],
      [-117.8502804013451, 33.74547977225287], [-117.8469650035834, 33.74551227061541],
      [-117.8449843969982, 33.74551909149169], [-117.8437556261553, 33.74552960704759],
      [-117.8429016731848, 33.74556944584633], [-117.8406443061675, 33.74561734310665],
      [-117.8382194192708, 33.74563849044383], [-117.8341752048114, 33.74566703727332],
    ];
    const pins = coords.map(([lng, lat], i) => {
      const code = String(i + 1).padStart(3, "0");
      return { id: code, lat, lng, locIndex: code };
    });
    const locByIndex = new Map(pins.map((pin, i) => [pin.id, {
      loc_street_ns: `Cross St ${i + 1}`,
      loc_street_ew: i < 11 ? "W 1st St" : "E 1st St",
    }]));
    // Each drive snaps 25m up the cross street before it turns onto 1st St.
    const jog = 25 / 111320;
    const routes = [];
    for (let i = 0; i < pins.length - 1; i += 1) {
      const a = pins[i];
      const b = pins[i + 1];
      const path = [
        a,
        { lat: a.lat + jog, lng: a.lng },
        { lat: b.lat + jog, lng: b.lng },
        b,
      ];
      const judged = judgeGoogleRoute(a, b, {
        distanceM: haversineMeters(a, b) + 50,
        path,
        street: "1st St",
        sameRoad: true,
      }, pins);
      expect(judged).not.toBeNull();
      routes.push(judged);
    }
    const headings = Object.fromEntries(pins.map((pin) => [pin.id, 0]));
    const corridors = corridorsFromGoogleRoutes(pins, routes, { locByIndex, headingOverrides: headings });
    const pairs = resolveCorridorPairSides(corridors.pairs, pins, headings);
    expect(pairs).toHaveLength(29);
    for (const pair of pairs) {
      const west = Number(pair.a.id) < Number(pair.b.id) ? pair.approachA : pair.approachB;
      const east = Number(pair.a.id) < Number(pair.b.id) ? pair.approachB : pair.approachA;
      expect([pair.key, west, east]).toEqual([pair.key, "east", "west"]);
    }
    const labels = Object.fromEntries(pins.map((pin) => [pin.id, pin.id]));
    const layout = buildGlobalViewLayout({ pins, labels, corridorPairs: pairs });
    expect(layout.links).toHaveLength(29);
    expect(layout.links.every((link) => link.direction === "h")).toBe(true);
    expect(new Set(layout.cells.map((cell) => cell.row)).size).toBe(1);
    const byCol = [...layout.cells].sort((x, y) => x.col - y.col).map((cell) => cell.pinId);
    expect(byCol).toEqual(pins.map((pin) => pin.id));
  });

  it("connects a far diagonal pair when one name has a direction prefix", () => {
    const west = { id: "003", lat: 30.02, lng: -95.30 };
    const east = { id: "002", lat: 29.97, lng: -95.18 };
    const routes = pairsFromFacingStreets(
      [west, east],
      {
        "003": { east: "W Rankin Road" },
        "002": { west: "Rankin Rd" },
      },
      { "003": 40, "002": 40 },
    );
    expect(routes.map((route) => route.key)).toEqual(["002|003"]);
    expect(routes[0].approachA).toBe("east");
    expect(routes[0].approachB).toBe("west");
  });

  it("rejects a fatal Directions error instead of keeping the routes already found", async () => {
    await expect(loadGoogleRoadCorridors([A, B, C], {
      routeBetween: async (from, to) => {
        const key = [from.id, to.id].sort().join("|");
        if (key === "b|c") {
          const err = new Error("Directions OVER_QUERY_LIMIT");
          err.code = "OVER_QUERY_LIMIT";
          throw err;
        }
        return straightRoute(from, to);
      },
    })).rejects.toThrow(/OVER_QUERY_LIMIT/);
  });

  it("stops when Directions is not enabled on the key", async () => {
    await expect(loadGoogleRoadCorridors([A, B], {
      routeBetween: async () => {
        const err = new Error("Directions REQUEST_DENIED");
        err.code = "REQUEST_DENIED";
        throw err;
      },
    })).rejects.toThrow(/REQUEST_DENIED/);
  });
});
