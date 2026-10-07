import { describe, expect, it } from "vitest";
import { iterateSlotDif } from "../../../src/lib/flowCompareCore.js";
import {
  defaultIterateBound,
  defaultIterateBoundFromConnection,
  iterateBoundForConnectionSide,
  iterateBoundsForApproaches,
  iterateDirectionSections,
  iterateSectionForBounds,
  iterateSectionTitle,
  sanitizeIterateBound,
} from "../../../src/lib/iterateDirectionCompare.js";

describe("iterateDirectionCompare", () => {
  it("lists only bounds that loc has travel for", () => {
    expect(iterateBoundsForApproaches(["north", "south"])).toEqual(["NB", "SB"]);
    expect(iterateBoundsForApproaches(["east"])).toEqual(["EB"]);
    expect(iterateBoundsForApproaches(["north", "east"])).toEqual(["NB", "EB"]);
    expect(iterateBoundsForApproaches([])).toEqual([]);
  });

  it("defaults to the corridor bound when that loc supports it", () => {
    expect(defaultIterateBound(true, ["NB", "SB", "EB", "WB"])).toBe("EB");
    expect(defaultIterateBound(false, ["NB", "SB", "EB", "WB"])).toBe("NB");
    expect(defaultIterateBound(true, ["NB", "SB"])).toBe("NB");
    expect(defaultIterateBound(false, ["EB", "WB"])).toBe("EB");
  });

  it("defaults each loc to the bound of its connected leg", () => {
    expect(iterateBoundForConnectionSide("east")).toBe("EB");
    expect(iterateBoundForConnectionSide("west")).toBe("WB");
    expect(defaultIterateBoundFromConnection("east", ["NB", "SB", "EB", "WB"], true)).toBe("EB");
    expect(defaultIterateBoundFromConnection("west", ["NB", "SB", "EB", "WB"], true)).toBe("WB");
    expect(defaultIterateBoundFromConnection("north", ["NB", "SB", "EB", "WB"], false)).toBe("NB");
    expect(defaultIterateBoundFromConnection("south", ["NB", "SB", "EB", "WB"], false)).toBe("SB");
    expect(defaultIterateBoundFromConnection("", ["NB", "SB", "EB", "WB"], true)).toBe("EB");
  });

  it("rejects a bound the loc does not support", () => {
    expect(sanitizeIterateBound("EB", ["NB", "SB"], "NB")).toBe("NB");
    expect(sanitizeIterateBound("SB", ["NB", "SB"], "NB")).toBe("SB");
    expect(sanitizeIterateBound("nope", ["EB"], "NB")).toBe("EB");
  });

  it("compares the same direction at both locations", () => {
    expect(iterateSectionForBounds("NB", "NB")).toEqual({
      stream: "NB",
      title: "NB",
      boundA: "NB",
      boundB: "NB",
      slotA: "ST",
      slotB: "ST",
    });
    expect(iterateSectionForBounds("EB", "EB")).toMatchObject({
      boundA: "EB",
      boundB: "EB",
      slotA: "WT",
      slotB: "WT",
    });
    expect(iterateDirectionSections("NB", "NB")).toEqual([
      iterateSectionForBounds("NB", "NB"),
    ]);
    expect(iterateDirectionSections("SB", "SB")).toHaveLength(1);
    expect(iterateDirectionSections("WB", "WB")[0]).toMatchObject({
      title: "WB",
      boundA: "WB",
      boundB: "WB",
      slotA: "EL",
      slotB: "EL",
    });
  });

  it("puts the major opposite on top and its reverse below", () => {
    const northSouth = [
      {
        stream: "NB",
        boundA: "NB",
        boundB: "SB",
        title: "NB",
        slotA: "ST",
        slotB: "NL",
      },
      {
        stream: "SB",
        boundA: "SB",
        boundB: "NB",
        title: "SB",
        slotA: "NL",
        slotB: "ST",
      },
    ];
    expect(iterateDirectionSections("NB", "SB")).toEqual(northSouth);
    expect(iterateDirectionSections("SB", "NB")).toEqual(northSouth);
    const eastWest = [
      {
        stream: "EB",
        boundA: "EB",
        boundB: "WB",
        title: "EB",
        slotA: "WT",
        slotB: "EL",
      },
      {
        stream: "WB",
        boundA: "WB",
        boundB: "EB",
        title: "WB",
        slotA: "EL",
        slotB: "WT",
      },
    ];
    expect(iterateDirectionSections("WB", "EB")).toEqual(eastWest);
    expect(iterateDirectionSections("EB", "WB")).toEqual(eastWest);
  });

  it("keeps a mixed pair as the two selected directions", () => {
    expect(iterateDirectionSections("NB", "EB")).toEqual([{
      stream: "NB|EB",
      boundA: "NB",
      boundB: "EB",
      title: "",
      slotA: "ST",
      slotB: "WT",
    }]);
    expect(iterateDirectionSections("SB", "WB")[0]).toMatchObject({
      boundA: "SB",
      boundB: "WB",
      slotA: "NL",
      slotB: "EL",
    });
    expect(iterateSectionForBounds("NB", "EB")).toEqual({
      stream: "NB|EB",
      title: iterateSectionTitle("NB", "EB"),
      boundA: "NB",
      boundB: "EB",
      slotA: "ST",
      slotB: "WT",
    });
  });

  it("recalculates Dif from loc A's bound when directions differ", () => {
    expect(iterateSlotDif("NB", 100, 90)).toBe(10);
    expect(iterateSlotDif("EB", 100, 90)).toBe(-10);
  });
});
