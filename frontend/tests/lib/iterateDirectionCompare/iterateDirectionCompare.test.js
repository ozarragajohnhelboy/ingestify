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

  it("keeps same-direction Excel facing slots", () => {
    expect(iterateSectionForBounds("EB", "EB")).toEqual({
      title: "EB",
      boundA: "EB",
      boundB: "EB",
      slotA: "ET",
      slotB: "WT",
    });
    expect(iterateSectionForBounds("NB", "NB")).toEqual({
      title: "NB",
      boundA: "NB",
      boundB: "NB",
      slotA: "ST",
      slotB: "NT",
    });
  });

  it("keeps both directions when a bound is picked", () => {
    expect(iterateDirectionSections("EB", "EB", true).map((section) => section.stream)).toEqual(["EB", "WB"]);
    expect(iterateDirectionSections("WB", "EB", true).map((section) => section.stream)).toEqual(["EB", "WB"]);
    expect(iterateDirectionSections("NB", "NB", false).map((section) => section.stream)).toEqual(["NB", "SB"]);
    expect(iterateDirectionSections("SB", "NB", false).map((section) => section.stream)).toEqual(["NB", "SB"]);
    expect(iterateDirectionSections("NB", "EB", true)).toEqual([{
      stream: "NB\u2192EB",
      boundA: "NB",
      boundB: "EB",
      title: "NB \u2192 EB",
      slotA: "ST",
      slotB: "WT",
    }]);
    expect(iterateDirectionSections("EB", "NB", true)[0]).toMatchObject({
      boundA: "EB",
      boundB: "NB",
      slotA: "ET",
      slotB: "NT",
    });
    expect(iterateDirectionSections("WB", "SB", false)[0]).toMatchObject({
      boundA: "WB",
      boundB: "SB",
      slotA: "EL",
      slotB: "NL",
    });
    expect(iterateDirectionSections("SB", "WB", true)[0]).toMatchObject({
      boundA: "SB",
      boundB: "WB",
    });
  });

  it("pairs NB of loc A with EB of loc B (curved corridor)", () => {
    expect(iterateSectionForBounds("NB", "EB")).toEqual({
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
