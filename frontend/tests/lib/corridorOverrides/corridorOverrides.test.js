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
  occupiedSidesByLocCode,
  pickFreeConnectionSide,
  freeConnectionSides,
  isConnectionSideBlocked,
  mergeActiveConnectionSides,
  orderPinsByCorridorPairs,
  pinLocCode,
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

  it("does not steal an occupied approach from an existing dash", () => {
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
    expect(result[0].b.id).toBe("b");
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
