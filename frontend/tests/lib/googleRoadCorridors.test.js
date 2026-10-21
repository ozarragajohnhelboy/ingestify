import { describe, expect, it } from "vitest";
import { haversineMeters } from "../../src/lib/flowCompareCore.js";
import {
  confirmFacingRoutes,
  corridorsFromGoogleRoutes,
  googleCorridorCandidates,
  judgeGoogleRoute,
  loadGoogleRoadCorridors,
  mergeFacingApproaches,
  pairsFromFacingStreets,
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

  it("keeps the leg the road leaves on when that road bends toward the other pin", () => {
    const northPin = { id: "001", lat: 34.02, lng: -118.02 };
    const southPin = { id: "003", lat: 34.01, lng: -118.02 };
    const westOfSouth = { lat: 34.01, lng: -118.02 - 0.00022 };
    const bend = { lat: 34.012, lng: -118.02 - 0.00022 };
    const path = [northPin, bend, westOfSouth, southPin];
    const judged = judgeGoogleRoute(northPin, southPin, {
      distanceM: haversineMeters(northPin, southPin),
      path,
      street: "Heritage Ranch Rd",
    }, [northPin, southPin]);
    expect(judged.leaveBearing).toBeGreaterThan(150);
    expect(judged.leaveBearing).toBeLessThan(210);
    expect(judged.arriveBearing).toBeGreaterThan(250);
    expect(judged.arriveBearing).toBeLessThan(290);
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

  it("keeps a long same-street drive and still drops a long hop between different streets", () => {
    const far = { id: "far", lat: 34.11, lng: -118.03 };
    const same = { ...straightRoute(A, far), sameRoad: true };
    expect(judgeGoogleRoute(A, far, same, [A, far])).not.toBeNull();
    expect(judgeGoogleRoute(A, far, straightRoute(A, far), [A, far])).toBeNull();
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

  it("connects a south leg to a west leg when one name is a couplet of the other", () => {
    const northPin = { id: "001", lat: 34.02, lng: -118.02, locIndex: "001" };
    const southPin = { id: "003", lat: 34.01, lng: -118.02, locIndex: "003" };
    const routes = pairsFromFacingStreets(
      [northPin, southPin],
      {
        "001": { south: "Heritage Ranch Road / Rancho Vista Blvd", east: "Buena Vista Blvd" },
        "003": { north: "Calle Del Sol", west: "Rancho Vista Blvd" },
      },
      { "001": -40, "003": -40 },
    );
    expect(routes).toHaveLength(1);
    const sideByPin = { [routes[0].aId]: routes[0].approachA, [routes[0].bId]: routes[0].approachB };
    expect(sideByPin["001"]).toBe("south");
    expect(sideByPin["003"]).toBe("west");
    const locByIndex = new Map([
      ["001", { loc_street_ns: "Heritage Ranch Road / Rancho Vista Blvd", loc_street_ew: "Buena Vista Blvd" }],
      ["003", { loc_street_ns: "Calle Del Sol", loc_street_ew: "Rancho Vista Blvd" }],
    ]);
    const drive = {
      key: "001|003",
      aId: "001",
      bId: "003",
      dist: 1100,
      leaveBearing: 180,
      arriveBearing: 0,
      street: "Heritage Ranch Rd",
    };
    const [merged] = mergeFacingApproaches([drive], routes, [northPin, southPin], locByIndex, {
      "001": -40,
      "003": -40,
    });
    expect(merged.approachA).toBe("south");
    expect(merged.approachB).toBe("west");
  });

  it("connects a south leg to a west leg when that is the shared street", () => {
    const northPin = { id: "001", lat: 34.02, lng: -118.02 };
    const southPin = { id: "003", lat: 34.01, lng: -118.02 };
    const routes = pairsFromFacingStreets(
      [northPin, southPin],
      {
        "001": { south: "Heritage Blvd", east: "Cross St" },
        "003": { north: "Rancho Vista Blvd", west: "Heritage Blvd" },
      },
      { "001": 0, "003": 0 },
    );
    expect(routes).toHaveLength(1);
    const sideByPin = { [routes[0].aId]: routes[0].approachA, [routes[0].bId]: routes[0].approachB };
    expect(sideByPin["001"]).toBe("south");
    expect(sideByPin["003"]).toBe("west");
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

  it("uses the curved street legs when the compass legs do not share a name", () => {
    const northPin = { id: "001", lat: 34.02, lng: -118.02, locIndex: "001" };
    const southPin = { id: "003", lat: 34.01, lng: -118.02, locIndex: "003" };
    const locByIndex = new Map([
      ["001", { loc_street_ns: "Heritage Blvd", loc_street_ew: "Cross St" }],
      ["003", { loc_street_ns: "Rancho Vista Blvd", loc_street_ew: "Heritage Blvd" }],
    ]);
    const drive = {
      key: "001|003",
      aId: "001",
      bId: "003",
      dist: 900,
      leaveBearing: 180,
      arriveBearing: 0,
      street: "Heritage Blvd",
    };
    const facing = {
      key: "001|003",
      aId: "003",
      bId: "001",
      approachA: "west",
      approachB: "south",
      street: "Heritage Blvd",
    };
    const [merged] = mergeFacingApproaches([drive], [facing], [northPin, southPin], locByIndex, {});
    expect(merged.approachA).toBe("south");
    expect(merged.approachB).toBe("west");
    const corridors = corridorsFromGoogleRoutes([northPin, southPin], [merged], {
      locByIndex,
      headingOverrides: { "001": 0, "003": 0 },
    });
    expect(corridors.pairs[0].approachA).toBe("south");
    expect(corridors.pairs[0].approachB).toBe("west");
  });

  it("does not rewrite a compass pair whose legs already share a street", () => {
    const northPin = { id: "001", lat: 34.02, lng: -118.02, locIndex: "001" };
    const southPin = { id: "003", lat: 34.01, lng: -118.02, locIndex: "003" };
    const locByIndex = new Map([
      ["001", { loc_street_ns: "Valley Boulevard", loc_street_ew: "Peck Rd" }],
      ["003", { loc_street_ns: "Valley Blvd", loc_street_ew: "Peck Rd" }],
    ]);
    const drive = {
      key: "001|003",
      aId: "001",
      bId: "003",
      dist: 400,
      leaveBearing: 180,
      arriveBearing: 0,
      street: "Peck Rd",
    };
    const facing = {
      key: "001|003",
      aId: "001",
      bId: "003",
      approachA: "east",
      approachB: "west",
      street: "Peck Rd",
    };
    const [merged] = mergeFacingApproaches([drive], [facing], [northPin, southPin], locByIndex, {});
    expect(merged.approachA).toBeUndefined();
    expect(merged.approachB).toBeUndefined();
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
