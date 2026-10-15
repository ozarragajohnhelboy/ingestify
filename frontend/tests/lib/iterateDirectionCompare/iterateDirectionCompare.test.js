import { describe, expect, it } from "vitest";
import { iterateSlotDif } from "../../../src/lib/flowCompareCore.js";
import {
  defaultIterateBound,
  defaultIterateBoundFromConnection,
  iterateBoundForConnectionSide,
  iterateBoundsForApproaches,
  dataTabConnectionEndBound,
  iterateChosenBoundsConnect,
  iterateDirectionSections,
  iterateDisplayedDif,
  iteratePanelSections,
  iterateSectionForBounds,
  iterateSectionTitle,
  iterateMixedSlots,
  iterateStreamSlots,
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
      slotB: "NT",
    });
    expect(iterateSectionForBounds("EB", "EB")).toMatchObject({
      boundA: "EB",
      boundB: "EB",
      slotA: "ET",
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
      slotB: "WL",
    });
    expect(iterateDirectionSections("SB", "SB")[0]).toMatchObject({
      slotA: "SL",
      slotB: "NL",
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
        slotA: "SL",
        slotB: "NT",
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
        slotA: "ET",
        slotB: "WL",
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
      slotA: "SL",
      slotB: "WL",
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

  it("defaults each end of a data-tab connection to the bound facing the other location", () => {
    expect(dataTabConnectionEndBound("h", "a")).toBe("EB");
    expect(dataTabConnectionEndBound("h", "b")).toBe("WB");
    expect(dataTabConnectionEndBound("v", "a")).toBe("SB");
    expect(dataTabConnectionEndBound("v", "b")).toBe("NB");
  });

  it("uses the macro facing slot for the end each location sits on", () => {
    const west = { id: "001", lat: 34.07, lng: -118.03 };
    const east = { id: "003", lat: 34.07, lng: -118.01 };
    expect(iterateStreamSlots("WB", "WB", west, east)).toEqual({ slotA: "EL", slotB: "WL" });
    expect(iterateStreamSlots("WB", "WB", east, west)).toEqual({ slotA: "WL", slotB: "EL" });
    expect(iterateStreamSlots("NB", "EB", west, east)).toEqual({ slotA: "ST", slotB: "WT" });
    const north = { id: "001", lat: 34.08, lng: -118.02 };
    const south = { id: "003", lat: 34.06, lng: -118.02 };
    expect(iterateStreamSlots("SB", "EB", north, south)).toEqual({ slotA: "SL", slotB: "WT" });
    expect(iterateStreamSlots("SB", "SB", south, north)).toEqual({ slotA: "NL", slotB: "SL" });
  });

  it("treats chosen bounds as connected only when they are the linked approaches", () => {
    expect(iterateChosenBoundsConnect("EB", "WB", "east", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("WB", "EB", "east", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("NB", "SB", "north", "south")).toBe(true);
    expect(iterateChosenBoundsConnect("NB", "WB", "south", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("SB", "EB", "west", "south")).toBe(true);
    expect(iterateChosenBoundsConnect("SB", "WB", "south", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "EB", "south", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "WB", "north", "east")).toBe(true);
    expect(iterateChosenBoundsConnect("EB", "SB", "east", "north")).toBe(true);
    expect(iterateChosenBoundsConnect("NB", "EB", "north", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("SB", "WB", "north", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("NB", "WB", "north", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "SB", "east", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "WB", "east", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("EB", "WB", "", "")).toBe(false);
  });

  it("shows two iterate tables when the chosen bounds connect and one when they do not", () => {
    expect(iteratePanelSections("EB", "WB", true)).toEqual(iterateDirectionSections("EB", "WB"));
    expect(iteratePanelSections("NB", "SB", true)).toEqual(iterateDirectionSections("NB", "SB"));
    expect(iteratePanelSections("EB", "WB", false)).toHaveLength(1);
    expect(iteratePanelSections("NB", "NB", true)).toHaveLength(1);
    const turn = iteratePanelSections("SB", "EB", true, "south", "west");
    expect(turn.map((section) => section.title)).toEqual(["SB → EB", "WB → NB"]);
    expect(turn[0].boundBySide).toEqual({ south: "SB", west: "EB" });
    expect(turn[1].boundBySide).toEqual({ south: "NB", west: "WB" });
    expect(iteratePanelSections("NB", "WB", true, "west", "south")).toEqual(turn);
    const northEast = iteratePanelSections("NB", "WB", true, "north", "east");
    expect(northEast.map((section) => section.title)).toEqual(["NB → WB", "EB → SB"]);
    expect(northEast[0].boundBySide).toEqual({ north: "NB", east: "WB" });
    expect(northEast[1].boundBySide).toEqual({ north: "SB", east: "EB" });
    expect(iteratePanelSections("EB", "SB", true, "east", "north")).toEqual(northEast);
    expect(iteratePanelSections("EB", "WB", true, "east", "west")).toEqual(iterateDirectionSections("EB", "WB"));
  });

  it("uses each chosen bound's geographic formula even when the approaches do not connect", () => {
    const sections = iteratePanelSections("NB", "WB", false);
    expect(iteratePanelSections("NB", "WB", true)).toEqual(sections);
    expect(sections.map((section) => `${section.title}:${section.boundA}${section.boundB}:${section.useOppositeSlots}`)).toEqual([
      "NB:NBWB:false",
      "WB:NBWB:true",
    ]);
    const north = { id: "001", lat: 34.08, lng: -118.03 };
    const southEast = { id: "003", lat: 34.06, lng: -118.01 };
    expect(iterateMixedSlots("NB", "WB", north, southEast, false)).toEqual({
      slotA: "ST",
      slotB: "WL",
    });
    expect(iterateMixedSlots("NB", "WB", north, southEast, true)).toEqual({
      slotA: "SL",
      slotB: "WT",
    });
    const south = { id: "001", lat: 34.06, lng: -118.03 };
    const northWest = { id: "003", lat: 34.08, lng: -118.05 };
    expect(iterateMixedSlots("NB", "EB", south, northWest, false)).toEqual({
      slotA: "NT",
      slotB: "ET",
    });
    expect(iterateMixedSlots("WB", "SB", north, southEast, false)).toEqual({
      slotA: "EL",
      slotB: "NL",
    });
  });

  it("signs a same-bound Dif like iterate_2025 and keeps mixed bounds as loc B minus loc A", () => {
    expect(iterateDisplayedDif("WB", "WB", 100, 90)).toBe(10);
    expect(iterateDisplayedDif("WB", "WB", 90, 100, "b")).toBe(10);
    expect(iterateDisplayedDif("EB", "EB", 10, 12)).toBe(2);
    expect(iterateDisplayedDif("NB", "WB", 40, 55)).toBe(15);
    expect(iterateDisplayedDif("SB", "SB", null, 1)).toBeNull();
  });
});
