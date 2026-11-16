import { describe, expect, it } from "vitest";
import {
  applyCorridorOverrides,
  cloneCorridorOverrides,
  corridorOverridesEqual,
  effectiveCorridorNeighborPairs,
  inferApproachSides,
  keepAndReplaceForReassign,
  locPairKey,
  locApproachOnPair,
  locApproachSide,
  atrThroughAxisFromPairs,
  occupiedSidesByLocCode,
  pickFreeConnectionSide,
  freeConnectionSides,
  isConnectionSideBlocked,
  mergeActiveConnectionSides,
  orderPinsByCorridorPairs,
  pinLocCode,
  rememberedStreetForPair,
  sanitizeCorridorOverrides,
  withAddedPair,
  withMovedConnectionSide,
  withReassignedPair,
  withRemovedPair,
} from "../../../src/lib/corridorOverrides.js";

const pin = (id, loc, lat, lng) => ({
  id,
  locIndex: loc,
  lat,
  lng,
});

/** Three E–W consecutive locs, ~120 m apart. */
const loc001 = pin("a", "001", 34.07, -118.02);
const loc040 = pin("b", "040", 34.07, -118.0188);
const loc041 = pin("c", "041", 34.07, -118.0176);

describe("corridorOverrides keys", () => {
  it("sorts loc codes so 040|001 matches 001|040", () => {
    expect(locPairKey("040", "001")).toBe("001|040");
    expect(locPairKey("1", "40")).toBe("001|040");
  });

  it("reads loc codes from labels before pin fields", () => {
    expect(pinLocCode({ id: "x", locIndex: "040" }, { x: "001" })).toBe("001");
    expect(pinLocCode({ id: "x", locIndex: "002" }, {})).toBe("002");
  });
});

describe("sanitizeCorridorOverrides", () => {
  it("drops junk and normalizes loc codes", () => {
    const clean = sanitizeCorridorOverrides({
      removed: ["040|1", "001|040", "", "nope"],
      added: [
        { a: "41", b: "1", fromSide: "EAST", toSide: "west" },
        { a: "001" },
        null,
      ],
    });
    expect(clean.removed).toEqual(["001|040"]);
    expect(clean.added).toEqual([
      { a: "041", b: "001", fromSide: "east", toSide: "west" },
    ]);
    expect(clean.streets).toEqual({});
  });

  it("keeps remembered streets keyed by loc pair", () => {
    const clean = sanitizeCorridorOverrides({
      removed: [],
      added: [{ a: "035", b: "036", street: " Durfee Ave " }],
      streets: { "036|035": "  Durfee Ave  ", "nope": "x" },
    });
    expect(clean.added[0].street).toBe("Durfee Ave");
    expect(clean.streets).toEqual({ "035|036": "Durfee Ave" });
  });
});

describe("applyCorridorOverrides", () => {
  const auto = [
    {
      a: loc001,
      b: loc040,
      key: "a|b",
      approachA: "east",
      approachB: "west",
    },
  ];

  it("removes an auto pair without mutating the source list", () => {
    const result = applyCorridorOverrides(
      auto,
      { removed: ["001|040"], added: [] },
      [loc001, loc040, loc041],
      {},
    );
    expect(result).toEqual([]);
    expect(auto).toHaveLength(1);
  });

  it("adds a missing pair with inferred approaches", () => {
    const result = applyCorridorOverrides(
      [],
      { removed: [], added: [{ a: "001", b: "041" }] },
      [loc001, loc040, loc041],
      {},
    );
    expect(result).toHaveLength(1);
    expect(locPairKey(result[0].a.locIndex, result[0].b.locIndex)).toBe("001|041");
    expect(result[0].approachA).toBe("east");
    expect(result[0].approachB).toBe("west");
  });

  it("reconnect of a removed auto pair keeps the chosen legs, not the original sides", () => {
    const loc005 = pin("p5", "005", 34.07, -118.018);
    const loc006 = pin("p6", "006", 34.07, -118.02);
    const autoEW = [{
      a: loc006,
      b: loc005,
      key: "p6|p5",
      approachA: "east",
      approachB: "west",
    }];
    const afterRemove = withRemovedPair({ removed: [], added: [] }, "006", "005");
    const afterReconnect = withAddedPair(afterRemove, {
      a: "006",
      b: "005",
      fromSide: "east",
      toSide: "north",
    });
    const result = applyCorridorOverrides(
      autoEW,
      afterReconnect,
      [loc005, loc006],
      {},
    );
    expect(result).toHaveLength(1);
    expect(result[0].approachA).toBe("east");
    expect(result[0].approachB).toBe("north");
  });

  it("remove after reconnect does not restore the original auto legs", () => {
    const loc005 = pin("p5", "005", 34.07, -118.018);
    const loc006 = pin("p6", "006", 34.07, -118.02);
    const autoEW = [{
      a: loc006,
      b: loc005,
      key: "p6|p5",
      approachA: "east",
      approachB: "west",
    }];
    const afterRemove = withRemovedPair({ removed: [], added: [] }, "006", "005");
    const afterReconnect = withAddedPair(afterRemove, {
      a: "006",
      b: "005",
      fromSide: "east",
      toSide: "north",
    });
    const afterRemoveAgain = withRemovedPair(afterReconnect, "006", "005");
    expect(afterRemoveAgain.added).toEqual([]);
    expect(afterRemoveAgain.removed).toEqual(["005|006"]);
    expect(applyCorridorOverrides(autoEW, afterRemoveAgain, [loc005, loc006], {})).toEqual([]);
  });

  it("moves one end of a live dash onto a vacant leg", () => {
    const loc005 = pin("p5", "005", 34.07, -118.018);
    const loc006 = pin("p6", "006", 34.07, -118.02);
    const pair = {
      a: loc006,
      b: loc005,
      key: "p6|p5",
      approachA: "east",
      approachB: "west",
    };
    const moved = withMovedConnectionSide(
      { removed: [], added: [] },
      pair,
      {},
      "005",
      "north",
    );
    const result = applyCorridorOverrides([pair], moved, [loc005, loc006], {});
    expect(result).toHaveLength(1);
    expect(result[0].approachA).toBe("east");
    expect(result[0].approachB).toBe("north");
  });

  it("keeps the street when a live dash moves to another leg", () => {
    const loc005 = pin("p5", "005", 34.07, -118.018);
    const loc006 = pin("p6", "006", 34.07, -118.02);
    const pair = {
      a: loc006,
      b: loc005,
      key: "p6|p5",
      approachA: "east",
      approachB: "west",
      street: "Durfee Ave",
    };
    const moved = withMovedConnectionSide(
      { removed: [], added: [] },
      pair,
      {},
      "005",
      "north",
    );
    const result = applyCorridorOverrides([pair], moved, [loc005, loc006], {});
    expect(result).toHaveLength(1);
    expect(result[0].street).toBe("Durfee Ave");
    expect(result[0].approachB).toBe("north");
  });

  it("reassign occupies the same approach and drops the old auto dash", () => {
    const result = applyCorridorOverrides(
      auto,
      {
        removed: ["001|040"],
        added: [{ a: "001", b: "041", fromSide: "east", toSide: "west" }],
      },
      [loc001, loc040, loc041],
      {},
    );
    expect(result).toHaveLength(1);
    expect(result[0].a.id).toBe("a");
    expect(result[0].b.id).toBe("c");
  });

  it("lets a saved Global View connect replace the auto dash on a taken side", () => {
    const result = applyCorridorOverrides(
      auto,
      {
        removed: [],
        added: [{ a: "001", b: "041", fromSide: "east", toSide: "west" }],
      },
      [loc001, loc040, loc041],
      {},
    );
    expect(result).toHaveLength(1);
    expect(result[0].a.id).toBe("a");
    expect(result[0].b.id).toBe("c");
    expect(result[0].approachA).toBe("east");
    expect(result[0].approachB).toBe("west");
    expect(result[0].manual).toBe(true);
  });

  it("keeps a turn connect that would have lost to an auto neighbor", () => {
    const loc005 = pin("e", "005", 34.072, -118.02);
    const loc006 = pin("f", "006", 34.07, -118.02);
    const loc001 = pin("g", "001", 34.07, -118.018);
    const result = applyCorridorOverrides(
      [{
        a: loc006,
        b: loc001,
        key: "f|g",
        approachA: "east",
        approachB: "west",
      }],
      {
        removed: [],
        added: [{ a: "005", b: "001", fromSide: "north", toSide: "west" }],
      },
      [loc005, loc006, loc001],
      {},
    );
    expect(result).toHaveLength(1);
    expect(new Set([result[0].a.locIndex, result[0].b.locIndex])).toEqual(new Set(["005", "001"]));
    expect(result[0].approachA).toBe("north");
    expect(result[0].approachB).toBe("west");
    expect(result[0].manual).toBe(true);
  });

  it("skips added pins that are not on the map", () => {
    const result = applyCorridorOverrides(
      auto,
      { removed: [], added: [{ a: "001", b: "099" }] },
      [loc001, loc040],
      {},
    );
    expect(result).toHaveLength(1);
    expect(result[0].b.id).toBe("b");
  });

  it("keeps two added dashes between the same locs when the legs differ", () => {
    const clean = sanitizeCorridorOverrides({
      added: [
        { a: "a001", b: "a002", fromSide: "east", toSide: "north" },
        { a: "a001", b: "a002", fromSide: "west", toSide: "south" },
        { a: "003", b: "014", fromSide: "east", toSide: "west" },
        { a: "003", b: "014", fromSide: "south", toSide: "north" },
      ],
    });
    expect(clean.added).toHaveLength(4);
  });

  it.each([
    ["a001", "a002"],
    ["003", "014"],
  ])("keeps an auto dash and a vacant-leg add between %s and %s", (first, second) => {
    const pinA = pin("p1", first, 34.07, -118.02);
    const pinB = pin("p2", second, 34.06, -118.02);
    const auto = [{
      a: pinA,
      b: pinB,
      key: "p1|p2",
      approachA: "south",
      approachB: "north",
    }];
    const after = withAddedPair({ removed: [], added: [] }, {
      a: first,
      b: second,
      fromSide: "west",
      toSide: "south",
    });
    const result = applyCorridorOverrides(auto, after, [pinA, pinB], {});
    expect(result).toHaveLength(2);
    expect(result.map((row) => `${row.approachA}-${row.approachB}`).sort()).toEqual([
      "south-north",
      "west-south",
    ]);
  });

  it.each([
    ["a001", "a002"],
    ["003", "014"],
  ])("keeps two vacant-leg dashes on %s–%s and drops the auto dash that shares a side", (first, second) => {
    const pinA = pin("p1", first, 34.07, -118.02);
    const pinB = pin("p2", second, 34.06, -118.02);
    const auto = [{
      a: pinA,
      b: pinB,
      key: "p1|p2",
      approachA: "south",
      approachB: "north",
    }];
    const addedOrders = [
      [
        { a: first, b: second, fromSide: "west", toSide: "south" },
        { a: first, b: second, fromSide: "east", toSide: "north" },
      ],
      [
        { a: first, b: second, fromSide: "east", toSide: "north" },
        { a: first, b: second, fromSide: "west", toSide: "south" },
      ],
    ];
    for (const rows of addedOrders) {
      let overlay = { removed: [], added: [] };
      for (const row of rows) overlay = withAddedPair(overlay, row);
      const result = applyCorridorOverrides(auto, overlay, [pinA, pinB], {});
      expect(result).toHaveLength(2);
      expect(result.map((row) => `${row.approachA}-${row.approachB}`).sort()).toEqual([
        "east-north",
        "west-south",
      ]);
    }
  });
});

describe("draft mutators", () => {
  it("remove of an auto pair records removed; remove of an added pair also stays removed", () => {
    const afterAdd = withAddedPair({ removed: [], added: [] }, { a: "001", b: "041" });
    expect(afterAdd.added).toHaveLength(1);
    const afterRemoveAdd = withRemovedPair(afterAdd, "041", "001");
    expect(afterRemoveAdd.added).toEqual([]);
    expect(afterRemoveAdd.removed).toEqual(["001|041"]);

    const afterRemoveAuto = withRemovedPair({ removed: [], added: [] }, "001", "040");
    expect(afterRemoveAuto.removed).toEqual(["001|040"]);
  });

  it("reassign removes the old loc pair and adds the new one", () => {
    const next = withReassignedPair(
      { removed: [], added: [] },
      "001",
      "040",
      "001",
      "041",
      { fromSide: "east", toSide: "west" },
    );
    expect(next.removed).toEqual(["001|040"]);
    expect(next.added).toEqual([
      { a: "001", b: "041", fromSide: "east", toSide: "west" },
    ]);
  });

  it("keeps the farther endpoint when reassigning toward a nearby pin", () => {
    const { keep, replace } = keepAndReplaceForReassign(loc001, loc040, loc041);
    expect(keep.id).toBe("a");
    expect(replace.id).toBe("b");
  });
});

describe("clone / equality", () => {
  it("treats cloned empty overlays as equal", () => {
    const a = cloneCorridorOverrides(null);
    const b = cloneCorridorOverrides({ removed: [], added: [] });
    expect(corridorOverridesEqual(a, b)).toBe(true);
    expect(corridorOverridesEqual(a, withRemovedPair(a, "001", "040"))).toBe(false);
  });
});

describe("effectiveCorridorNeighborPairs", () => {
  it("applies overrides on top of auto pairing", () => {
    const pairs = effectiveCorridorNeighborPairs([loc001, loc040, loc041], {
      corridorOverrides: {
        removed: ["001|040"],
        added: [{ a: "001", b: "041", fromSide: "east", toSide: "north" }],
      },
    });
    const keys = pairs.map((p) => locPairKey(p.a.locIndex, p.b.locIndex)).sort();
    expect(keys).toContain("001|041");
    expect(keys).not.toContain("001|040");
  });

  it("uses provided auto pairs instead of recomputing", () => {
    const auto = [{ a: loc001, b: loc041, approachA: "east", approachB: "west" }];
    const pairs = effectiveCorridorNeighborPairs([loc001, loc040, loc041], {
      pairs: auto,
    });
    const keys = pairs.map((p) => locPairKey(p.a.locIndex, p.b.locIndex)).sort();
    expect(keys).toEqual(["001|041"]);
  });

  it("does not fill geometric neighbors when Google pairs are empty", () => {
    const pairs = effectiveCorridorNeighborPairs([loc001, loc040, loc041], {
      pairs: [],
    });
    expect(pairs).toEqual([]);
  });
});

describe("orderPinsByCorridorPairs", () => {
  it("walks a corrected path instead of leftover geo neighbors", () => {
    const ordered = orderPinsByCorridorPairs(
      [loc001, loc040, loc041],
      [{ a: loc001, b: loc041 }],
    );
    expect(ordered.map((p) => p.id)).toEqual(["a", "c", "b"]);
  });

  it("returns null when no corridor edges remain among the pins", () => {
    expect(orderPinsByCorridorPairs([loc001, loc040], [])).toBeNull();
  });
});

describe("inferApproachSides", () => {
  it("uses geographic bearing for an east-west pair", () => {
    expect(inferApproachSides(loc001, loc041)).toEqual({
      fromSide: "east",
      toSide: "west",
    });
  });
});

describe("occupiedSidesByLocCode", () => {
  it("marks connected N/S/E/W as occupied so the list can disable them", () => {
    const pairs = [{
      a: loc001,
      b: loc041,
      approachA: "east",
      approachB: "south",
    }];
    const occ = occupiedSidesByLocCode(pairs, {});
    expect(occ["001"].east).toBe(true);
    expect(occ["001"].south).toBeUndefined();
    expect(occ["041"].south).toBe(true);
    expect(occ["041"].west).toBeUndefined();
    expect(locApproachSide(pairs, "001", {})).toBe("east");
    expect(locApproachSide(pairs, "041", {})).toBe("south");
    expect(locApproachOnPair(pairs, "001", "041", "001", {})).toBe("east");
    expect(freeConnectionSides(occ["001"])).toEqual(["north", "south", "west"]);
    expect(pickFreeConnectionSide(occ["001"], "east")).toBe("north");
    expect(pickFreeConnectionSide(occ["001"], "south")).toBe("south");
    expect(freeConnectionSides(occ["001"], { north: true, east: true, west: true }))
      .toEqual(["north", "west"]);
    expect(isConnectionSideBlocked("south", occ["001"], { north: true, east: true, west: true })).toBe(true);
    expect(isConnectionSideBlocked("east", undefined)).toBe(false);
    expect(mergeActiveConnectionSides(["north", "east", "west"], [])).toEqual({
      north: true,
      east: true,
      west: true,
    });
  });
});

describe("remembered corridor streets", () => {
  it("restores the removed street when the same locs reconnect on other legs", () => {
    const afterRemove = withRemovedPair(
      { removed: [], added: [] },
      "035",
      "036",
      "Durfee Ave",
    );
    expect(rememberedStreetForPair(afterRemove, "036", "035")).toBe("Durfee Ave");
    const afterReconnect = withAddedPair(afterRemove, {
      a: "035",
      b: "036",
      fromSide: "south",
      toSide: "west",
    });
    const loc035 = pin("p35", "035", 34.07, -118.02);
    const loc036 = pin("p36", "036", 34.069, -118.018);
    const result = applyCorridorOverrides(
      [],
      afterReconnect,
      [loc035, loc036],
      {},
    );
    expect(result).toHaveLength(1);
    expect(result[0].street).toBe("Durfee Ave");
    expect(result[0].manual).toBe(true);
    expect(result[0].approachA).toBe("south");
    expect(result[0].approachB).toBe("west");
  });

  it("does not invent a street for a new loc pair that was never connected", () => {
    const afterAdd = withAddedPair({ removed: [], added: [] }, {
      a: "001",
      b: "041",
      fromSide: "east",
      toSide: "west",
    });
    expect(rememberedStreetForPair(afterAdd, "001", "041")).toBe("");
    const result = applyCorridorOverrides(
      [],
      afterAdd,
      [loc001, loc040, loc041],
      {},
    );
    expect(result).toHaveLength(1);
    expect(result[0].street).toBeUndefined();
    expect(result[0].manual).toBe(true);
  });

  it("does not copy the old street onto a different loc pair", () => {
    const afterRemove = withRemovedPair(
      { removed: [], added: [] },
      "001",
      "040",
      "Valley Blvd",
    );
    const next = withReassignedPair(
      afterRemove,
      "001",
      "040",
      "001",
      "041",
      { fromSide: "east", toSide: "west" },
    );
    expect(rememberedStreetForPair(next, "001", "040")).toBe("Valley Blvd");
    expect(rememberedStreetForPair(next, "001", "041")).toBe("");
    const result = applyCorridorOverrides(
      [],
      next,
      [loc001, loc040, loc041],
      {},
    );
    expect(result).toHaveLength(1);
    expect(locPairKey(result[0].a.locIndex, result[0].b.locIndex)).toBe("001|041");
    expect(result[0].street).toBeUndefined();
    expect(result[0].manual).toBe(true);
  });
});

describe("atrThroughAxisFromPairs", () => {
  it("reads NS vs EW from the dash that already touches the ATR pin", () => {
    const atr = pin("atr", "a001", 34.071, -118.02);
    const south = pin("tmc", "015", 34.07, -118.02);
    const east = pin("tmc-e", "005", 34.071, -118.0188);
    expect(atrThroughAxisFromPairs("a001", [{
      a: atr,
      b: south,
      approachA: "south",
      approachB: "north",
    }], {})).toBe("ns");
    expect(atrThroughAxisFromPairs("a001", [{
      a: atr,
      b: east,
      approachA: "east",
      approachB: "west",
    }], {})).toBe("ew");
    expect(atrThroughAxisFromPairs("001", [{
      a: loc001,
      b: loc040,
      approachA: "east",
      approachB: "west",
    }], {})).toBe("");
  });
});
