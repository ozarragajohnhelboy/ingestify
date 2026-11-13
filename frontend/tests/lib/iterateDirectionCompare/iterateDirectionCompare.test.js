import { describe, expect, it } from "vitest";
import { iterateSlotDif } from "../../../src/lib/flowCompareCore.js";
import {
  connectionAxisLabel,
  defaultBoundForConnection,
  defaultIterateBound,
  defaultIterateBoundFromConnection,
  directedConnectionStreams,
  isTurnConnectionSides,
  iterateBoundForConnectionSide,
  iterateBoundsForApproaches,
  iterateDisplayApproaches,
  iterateDisplaySide,
  dataTabConnectionEndBound,
  iterateChosenBoundsConnect,
  iterateDirectionSections,
  iterateDisplayedDif,
  iteratePanelSections,
  iteratePanelSectionsForPair,
  iterateSectionForBounds,
  iterateSectionTitle,
  iterateMixedSlots,
  iterateStreamSlots,
  sanitizeIterateBound,
} from "../../../src/lib/iterateDirectionCompare.js";

describe("iterateDirectionCompare", () => {
  it("follows a leg direction change and ignores an unrotated compass", () => {
    expect(iterateDisplaySide("east", null)).toBe("east");
    expect(iterateDisplaySide("east", "east")).toBe("north");
    expect(iterateDisplayApproaches(["east", "south"], "east")).toEqual(["north", "east"]);
    expect(iterateBoundsForApproaches(iterateDisplayApproaches(["east", "south"], "east"))).toEqual(["NB", "EB"]);
  });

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
      slotB: "SL",
    });
    expect(iterateSectionForBounds("EB", "EB")).toMatchObject({
      boundA: "EB",
      boundB: "EB",
      slotA: "WL",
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
      slotB: "ET",
    });
    expect(iterateDirectionSections("SB", "SB")[0]).toMatchObject({
      slotA: "NT",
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
        slotA: "NT",
        slotB: "SL",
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
        slotA: "WL",
        slotB: "ET",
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
      slotA: "NT",
      slotB: "ET",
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

  it("defaults a data-tab connection to a fitting same flow", () => {
    expect(dataTabConnectionEndBound("h")).toBe("EB");
    expect(dataTabConnectionEndBound("v")).toBe("NB");
  });

  it("defaults both ends of a connection to a fitting flow from the legs", () => {
    expect(defaultBoundForConnection("east", "west", "east")).toBe("EB");
    expect(defaultBoundForConnection("west", "east", "west")).toBe("EB");
    expect(defaultBoundForConnection("north", "south", "north")).toBe("NB");
    expect(defaultBoundForConnection("south", "west", "south")).toBe("SB");
    expect(defaultBoundForConnection("south", "west", "west")).toBe("EB");
    expect(defaultBoundForConnection("east", "north", "north")).toBe("NB");
    expect(defaultBoundForConnection("east", "north", "east")).toBe("WB");
    expect(defaultBoundForConnection("", "", "")).toBe("");
  });

  it("uses the macro facing slot for the end each location sits on", () => {
    const west = { id: "001", lat: 34.07, lng: -118.03 };
    const east = { id: "003", lat: 34.07, lng: -118.01 };
    expect(iterateStreamSlots("EB", "EB", west, east)).toEqual({ slotA: "WL", slotB: "WT" });
    expect(iterateStreamSlots("WB", "WB", west, east)).toEqual({ slotA: "EL", slotB: "ET" });
    expect(iterateStreamSlots("WB", "WB", east, west)).toEqual({ slotA: "ET", slotB: "EL" });
    expect(iterateStreamSlots("NB", "EB", west, east)).toEqual({ slotA: "ST", slotB: "WT" });
    const north = { id: "001", lat: 34.08, lng: -118.02 };
    const south = { id: "003", lat: 34.06, lng: -118.02 };
    expect(iterateStreamSlots("SB", "EB", north, south)).toEqual({ slotA: "NT", slotB: "WT" });
    expect(iterateStreamSlots("SB", "SB", south, north)).toEqual({ slotA: "NL", slotB: "NT" });
    expect(iterateStreamSlots("NB", "NB", north, south)).toEqual({ slotA: "ST", slotB: "SL" });
  });

  it("treats chosen bounds as a fit only for the same flow on a straight link", () => {
    expect(iterateChosenBoundsConnect("EB", "EB", "east", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("WB", "WB", "west", "east")).toBe(true);
    expect(iterateChosenBoundsConnect("EB", "WB", "east", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("WB", "EB", "east", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "NB", "north", "south")).toBe(true);
    expect(iterateChosenBoundsConnect("SB", "SB", "south", "north")).toBe(true);
    expect(iterateChosenBoundsConnect("NB", "SB", "north", "south")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "WB", "south", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("EB", "SB", "west", "south")).toBe(true);
    expect(iterateChosenBoundsConnect("SB", "EB", "west", "south")).toBe(false);
    expect(iterateChosenBoundsConnect("SB", "WB", "south", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "EB", "south", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "WB", "north", "east")).toBe(true);
    expect(iterateChosenBoundsConnect("WB", "NB", "east", "north")).toBe(true);
    expect(iterateChosenBoundsConnect("NB", "WB", "east", "north")).toBe(false);
    expect(iterateChosenBoundsConnect("EB", "SB", "east", "north")).toBe(true);
    expect(iterateChosenBoundsConnect("SB", "EB", "east", "north")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "EB", "north", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("SB", "WB", "north", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("NB", "WB", "north", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "SB", "east", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("NB", "WB", "east", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("EB", "WB", "", "")).toBe(false);
  });

  it("reads the two connected legs for a straight link, out upstream and in downstream", () => {
    const eb = iteratePanelSections("EB", "EB", true, "east", "west");
    expect(eb).toHaveLength(1);
    expect(eb[0].title).toBe("EB");
    expect(eb[0].slotA).toBe("ET"); // east loc, east-leg OUT
    expect(eb[0].slotB).toBe("WT"); // west loc, west-leg IN
    expect(eb[0].boundA).toBe("EB");
    expect(eb[0].boundB).toBe("EB");

    const wb = iteratePanelSections("WB", "WB", true, "east", "west");
    expect(wb).toHaveLength(1);
    expect(wb[0].slotA).toBe("EL"); // east loc, east-leg IN
    expect(wb[0].slotB).toBe("WL"); // west loc, west-leg OUT

    const nb = iteratePanelSections("NB", "NB", true, "north", "south");
    expect(nb).toHaveLength(1);
    expect(nb[0].slotA).toBe("NT"); // north-leg loc, north-leg OUT
    expect(nb[0].slotB).toBe("ST"); // south-leg loc, south-leg IN

    const sb = iteratePanelSections("SB", "SB", true, "north", "south");
    expect(sb[0].slotA).toBe("NL"); // north-leg loc, north-leg IN
    expect(sb[0].slotB).toBe("SL"); // south-leg loc, south-leg OUT
  });

  it("reads the two connected legs for a turn, out upstream and in downstream", () => {
    const sbEb = iteratePanelSections("SB", "EB", true, "south", "west");
    expect(sbEb).toHaveLength(1);
    expect(sbEb[0].title).toBe("SB → EB");
    expect(sbEb[0].slotA).toBe("SL"); // south-leg OUT
    expect(sbEb[0].slotB).toBe("WT"); // west-leg IN
    expect(sbEb[0].boundBySide).toEqual({ south: "SB", west: "EB" });

    const wbNb = iteratePanelSections("NB", "WB", true, "south", "west");
    expect(wbNb[0].title).toBe("WB → NB");
    expect(wbNb[0].slotA).toBe("ST"); // south-leg IN
    expect(wbNb[0].slotB).toBe("WL"); // west-leg OUT

    const northEast = iteratePanelSections("NB", "WB", true, "north", "east");
    expect(northEast[0].title).toBe("NB → WB");
    expect(northEast[0].slotA).toBe("NT"); // north-leg OUT
    expect(northEast[0].slotB).toBe("EL"); // east-leg IN

    // East leg stays E; the facing west leg is clicked to N.
    const turned = iteratePanelSections("WB", "NB", true, "east", "north");
    expect(turned[0].title).toBe("NB → WB");
    expect(turned[0].slotA).toBe("EL");
    expect(turned[0].slotB).toBe("NT");
    const otherWay = iteratePanelSections("EB", "SB", true, "east", "north");
    expect(otherWay[0].title).toBe("EB → SB");
    const swapped = iteratePanelSections("NB", "WB", false, "east", "north");
    expect(swapped[0].title).toBe("");
  });

  it("keeps a flow when both legs show the same letter", () => {
    expect(iterateChosenBoundsConnect("WB", "EB", "west", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("EB", "WB", "west", "west")).toBe(true);
    expect(iterateChosenBoundsConnect("WB", "WB", "west", "west")).toBe(false);
    expect(iterateChosenBoundsConnect("EB", "EB", "west", "west")).toBe(false);

    const forward = iteratePanelSections("WB", "EB", true, "west", "west");
    expect(forward).toHaveLength(1);
    expect(forward[0].title).toBe("WB → EB");
    expect(forward[0].boundA).toBe("WB");
    expect(forward[0].boundB).toBe("EB");
    expect(forward[0].slotA).toBe("WL");
    expect(forward[0].slotB).toBe("WT");

    const back = iteratePanelSections("EB", "WB", true, "west", "west");
    expect(back[0].title).toBe("EB ← WB");
    expect(back[0].slotA).toBe("WT");
    expect(back[0].slotB).toBe("WL");

    const north = iteratePanelSections("NB", "SB", true, "north", "north");
    expect(north[0].title).toBe("NB → SB");
    expect(north[0].slotA).toBe("NT");
    expect(north[0].slotB).toBe("NL");
  });

  it("exports both directed streams and axis labels for turn connections", () => {
    expect(isTurnConnectionSides("south", "west")).toBe(true);
    expect(isTurnConnectionSides("east", "west")).toBe(false);
    expect(connectionAxisLabel("south", "west")).toBe("S↔W");
    expect(connectionAxisLabel("east", "west")).toBe("W↔E");
    expect(connectionAxisLabel("north", "south")).toBe("N↔S");

    const streams = directedConnectionStreams("south", "west");
    expect(streams.map((s) => s.title)).toEqual(["SB → EB", "WB → NB"]);
    expect(streams[0]).toMatchObject({ slotA: "SL", slotB: "WT" });
    expect(streams[1]).toMatchObject({ slotA: "ST", slotB: "WL" });
  });

  it("reads each chosen bound's leg IN when the pair is not a fit", () => {
    expect(iterateChosenBoundsConnect("EB", "WB", "east", "west")).toBe(false);
    const sections = iteratePanelSections("EB", "WB", false, "east", "west");
    expect(sections).toHaveLength(1);
    expect(sections[0].slotA).toBe("WT"); // EB is the west-leg IN
    expect(sections[0].slotB).toBe("EL"); // WB is the east-leg IN
    expect(sections[0].boundA).toBe("EB");
    expect(sections[0].boundB).toBe("WB");

    const nbSb = iteratePanelSections("NB", "SB", false, "east", "west");
    expect(nbSb[0].slotA).toBe("ST"); // NB is the south-leg IN
    expect(nbSb[0].slotB).toBe("NL"); // SB is the north-leg IN

    const swapped = iteratePanelSections("WB", "EB", false, "east", "west");
    expect(swapped[0].slotA).toBe("EL");
    expect(swapped[0].slotB).toBe("WT");
  });

  it("signs a same-bound Dif like iterate_2025 and keeps mixed bounds as loc B minus loc A", () => {
    expect(iterateDisplayedDif("WB", "WB", 100, 90)).toBe(10);
    expect(iterateDisplayedDif("WB", "WB", 90, 100, "b")).toBe(10);
    expect(iterateDisplayedDif("EB", "EB", 10, 12)).toBe(2);
    expect(iterateDisplayedDif("NB", "WB", 40, 55)).toBe(15);
    expect(iterateDisplayedDif("SB", "SB", null, 1)).toBeNull();
  });

  it("uses TMC–TMC IN/OUT for TMC–ATR on two loc sets, not an ATR empty-side table", () => {
    const tmcAtrNb = iteratePanelSectionsForPair("NB", "NB", false, "south", "", false, true);
    expect(tmcAtrNb).toEqual(iteratePanelSections("NB", "NB", false, "south", "north"));
    expect(tmcAtrNb[0].slotA).toBe("ST");
    expect(tmcAtrNb[0].slotB).toBe("ST");

    const atrTmcNb = iteratePanelSectionsForPair("NB", "NB", false, "", "north", true, false);
    expect(atrTmcNb[0].slotA).toBe("ST");
    expect(atrTmcNb[0].slotB).toBe("ST");

    const tmcAtrEb = iteratePanelSectionsForPair("EB", "EB", false, "east", "", false, true);
    expect(tmcAtrEb).toEqual(iteratePanelSections("EB", "EB", false, "east", "west"));
    expect(tmcAtrEb[0].slotA).toBe("WT");
    expect(tmcAtrEb[0].slotB).toBe("WT");

    const linked = iteratePanelSectionsForPair("NB", "NB", true, "north", "south", false, true);
    expect(linked).toEqual(iteratePanelSections("NB", "NB", true, "north", "south"));
    expect(linked[0].slotA).toBe("NT");
    expect(linked[0].slotB).toBe("ST");
  });
});
