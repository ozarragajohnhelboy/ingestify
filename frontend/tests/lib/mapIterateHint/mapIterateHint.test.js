import { describe, expect, it } from "vitest";
import {
  MAP_ITERATE_NEED_MORE_PINS,
  mapIterateStatusLines,
} from "@/lib/mapIterateHint.js";

describe("mapIterateStatusLines", () => {
  it("asks for more pins after a single TMC or ATR click on Map View", () => {
    expect(mapIterateStatusLines({ viewMode: "map", selectedCount: 1 })).toEqual([
      MAP_ITERATE_NEED_MORE_PINS,
    ]);
    expect(mapIterateStatusLines({
      viewMode: "map",
      selectedCount: 1,
      iteratePairs: [{ locationNotices: ["Loc 001 and Loc 002 have no direct connection."] }],
    })).toEqual([MAP_ITERATE_NEED_MORE_PINS]);
  });

  it("stays quiet with no pins or once Iterate has two or more pins", () => {
    expect(mapIterateStatusLines({ viewMode: "map", selectedCount: 0 })).toEqual([]);
    expect(mapIterateStatusLines({ viewMode: "map", selectedCount: 2, iteratePairs: [] })).toEqual([]);
    expect(mapIterateStatusLines({ viewMode: "map", selectedCount: 3 })).toEqual([]);
  });

  it("does not show the hint on Global View or Grid view", () => {
    expect(mapIterateStatusLines({ viewMode: "global", selectedCount: 1 })).toEqual([]);
    expect(mapIterateStatusLines({ viewMode: "legs", selectedCount: 1 })).toEqual([]);
  });

  it("keeps unique location notes once two loc sets are iterating", () => {
    const noteA = "Loc 001 and Loc 002 have no direct connection.";
    const noteB = "Loc 015 and Loc 016 have no direct connection.";
    expect(mapIterateStatusLines({
      viewMode: "map",
      selectedCount: 2,
      iteratePairs: [
        { locationNotices: [noteA, noteA] },
        { locationNotices: [noteB] },
      ],
    })).toEqual([noteA, noteB]);
  });
});
