import { describe, expect, it } from "vitest";
import {
  applyOrientationToLegend,
  applyOrientationToSummary,
  boundDrawApproach,
  displayCardinalForPhysical,
  displayLetterForPhysical,
  northApproachFromBadge,
  physicalCardinalForDisplay,
  remapBoundLabel,
  remapMovementCode,
  remapSlotValuesForOrientation,
  sanitizeNorthApproach,
  sanitizeNorthApproachMap,
  underlyingSlotForDisplay,
} from "../../../src/lib/locationOrientation.js";

describe("locationOrientation", () => {
  it("treats blank / north as identity", () => {
    expect(sanitizeNorthApproach(null)).toBeNull();
    expect(sanitizeNorthApproach("north")).toBe("north");
    expect(sanitizeNorthApproach("N")).toBe("north");
    expect(sanitizeNorthApproach("EB")).toBe("east");
    expect(sanitizeNorthApproachMap({ "015": "east", "016": "north", "": "west" }))
      .toEqual({ "015": "east" });
  });

  it("rotates the whole letter ring when one badge is set to N", () => {
    // Physical east becomes North → others follow clockwise.
    expect(northApproachFromBadge("east", "N")).toBe("east");
    expect(displayLetterForPhysical("east", "east")).toBe("N");
    expect(displayLetterForPhysical("south", "east")).toBe("E");
    expect(displayLetterForPhysical("west", "east")).toBe("S");
    expect(displayLetterForPhysical("north", "east")).toBe("W");
  });

  it("rotates the ring when a badge is set to S, E, or W", () => {
    expect(northApproachFromBadge("east", "S")).toBe("west");
    expect(displayCardinalForPhysical("east", "west")).toBe("south");
    expect(displayLetterForPhysical("north", "west")).toBe("E");
    expect(northApproachFromBadge("north", "E")).toBe("west");
    expect(northApproachFromBadge("south", "W")).toBe("west");
  });

  it("restores auto north when the physical north badge is labeled N", () => {
    expect(northApproachFromBadge("north", "N")).toBe("north");
    expect(displayLetterForPhysical("east", "north")).toBe("E");
  });

  it("remaps NB/SB/EB/WB and movement codes for display only", () => {
    expect(remapBoundLabel("EB", "east")).toBe("NB");
    expect(remapBoundLabel("NB", "east")).toBe("WB");
    expect(remapBoundLabel("WB", "east")).toBe("SB");
    expect(remapBoundLabel("SB", "east")).toBe("EB");
    expect(remapMovementCode("EL", "east")).toBe("NL");
    expect(remapMovementCode("NT", "east")).toBe("WT");
    expect(remapMovementCode("E2T2", "east")).toBe("N2T2");
  });

  it("relabels summary tabs but keeps the physical approach for arrows", () => {
    const summary = [
      { approach: "east", bound: "EB", turns: [{ code: "EL", turn: "L", value: 10 }] },
      { approach: "north", bound: "NB", turns: [{ code: "NT", turn: "T", value: 4 }] },
    ];
    const remapped = applyOrientationToSummary(summary, "east");
    expect(remapped[0]).toMatchObject({ approach: "east", bound: "NB", turns: [{ code: "NL", value: 10 }] });
    expect(remapped[1]).toMatchObject({ approach: "north", bound: "WB", turns: [{ code: "WT", value: 4 }] });
    expect(applyOrientationToSummary(summary, "north")).toBe(summary);
  });

  it("moves in/out chip values with the compass letters", () => {
    const slots = {
      NL: "798", NT: "401",
      EL: "572", ET: "557",
      ST: "430", SL: "435",
      WT: "539", WL: "946",
    };
    // East arm labeled N → that arm shows the original north in/out.
    const remapped = remapSlotValuesForOrientation(slots, "east");
    expect(remapped.EL).toBe("798");
    expect(remapped.ET).toBe("401");
    expect(remapped.ST).toBe("572");
    expect(remapped.SL).toBe("557");
    expect(remapped.WT).toBe("430");
    expect(remapped.WL).toBe("435");
    expect(remapped.NL).toBe("539");
    expect(remapped.NT).toBe("946");
    expect(remapSlotValuesForOrientation(slots, "north")).toBe(slots);
  });

  it.each(["north", "east", "south", "west"])(
    "maps a chip drawn after North is %s back to the slot that holds its count",
    (north) => {
      const slotKeys = ["NL", "NT", "EL", "ET", "SL", "ST", "WL", "WT"];
      const marked = Object.fromEntries(slotKeys.map((key) => [key, `count-${key}`]));
      const shown = remapSlotValuesForOrientation(marked, north);
      for (const displayKey of slotKeys) {
        const underlying = underlyingSlotForDisplay(displayKey, north);
        expect(shown[displayKey]).toBe(`count-${underlying}`);
      }
    },
  );

  it("poses NB arrows on the physical road that is now North", () => {
    expect(physicalCardinalForDisplay("north", "east")).toBe("east");
    expect(boundDrawApproach("north", "east")).toBe("east");
    expect(boundDrawApproach("south", "east")).toBe("west");
    expect(boundDrawApproach("north", "north")).toBe("north");
  });

  it("moves the legend entry letter to the arm opposite the new North", () => {
    const legend = {
      bound: "NB",
      approach: "north",
      travelName: "northbound",
      entrySide: "south",
      entryLetter: "S",
      turns: [{ code: "NL", turn: "L", color: "#f59e0b" }],
    };
    const remapped = applyOrientationToLegend(legend, "east");
    expect(remapped.bound).toBe("NB");
    expect(remapped.approach).toBe("north");
    expect(remapped.travelName).toBe("northbound");
    expect(remapped.entrySide).toBe("west");
    expect(remapped.entryLetter).toBe("S");
    expect(remapped.turns[0].code).toBe("NL");
  });
});
