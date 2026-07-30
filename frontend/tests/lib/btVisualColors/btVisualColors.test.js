import { describe, expect, it } from "vitest";

import {
  BT_DIRECTION_LINE_COLORS,
  directionLineColor,
} from "@/lib/btVisualColors.js";

const PEDS_MOVEMENTS = ["ENB", "ESB", "NEB", "NWB", "SEB", "SWB", "WNB", "WSB"];
const TMC_MOVEMENTS = [
  "NL", "NT", "NR", "NU",
  "SL", "ST", "SR", "SU",
  "EL", "ET", "ER", "EU",
  "WL", "WT", "WR", "WU",
];

describe("directionLineColor", () => {
  it("gives every peds/OD direction its own colour", () => {
    const colors = PEDS_MOVEMENTS.map((key, index) => directionLineColor(key, index));
    expect(new Set(colors).size).toBe(PEDS_MOVEMENTS.length);
  });

  it("gives every TMC movement its own colour", () => {
    const colors = TMC_MOVEMENTS.map((key, index) => directionLineColor(key, index));
    expect(new Set(colors).size).toBe(TMC_MOVEMENTS.length);
  });

  it("keeps a direction on the same colour across renders", () => {
    expect(directionLineColor("NWB", 3)).toBe(directionLineColor("NWB", 3));
    expect(directionLineColor("NWB", 3)).toBe(BT_DIRECTION_LINE_COLORS[3]);
  });

  it("wraps past the end of the palette instead of returning undefined", () => {
    const beyond = directionLineColor("XX", BT_DIRECTION_LINE_COLORS.length + 2);
    expect(BT_DIRECTION_LINE_COLORS).toContain(beyond);
  });

  it("falls back to the first colour for a missing index", () => {
    expect(directionLineColor("NB")).toBe(BT_DIRECTION_LINE_COLORS[0]);
    expect(directionLineColor("NB", -1)).toBe(BT_DIRECTION_LINE_COLORS[0]);
  });
});
