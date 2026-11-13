import { describe, expect, it } from "vitest";
import {
  iterateIntervalLabel,
  iterateSlotOrZero,
  unionMinutesInRange,
} from "../../../src/lib/iterateIntervalAlign.js";

function clockMap(entries) {
  const map = {};
  for (const [minute, label] of entries) map[minute] = { idx: minute, label };
  return map;
}

describe("unionMinutesInRange", () => {
  it("keeps ATR-only clocks in the AM window and TMC-only clocks later", () => {
    const atr = clockMap([[0, "12:00"], [15, "0:15"], [7 * 60, "7:00"]]);
    const tmc = clockMap([[7 * 60, "7:00"], [7 * 60 + 15, "7:15"]]);
    expect(unionMinutesInRange([atr, tmc], 0, 10 * 60)).toEqual([
      0,
      15,
      7 * 60,
      7 * 60 + 15,
    ]);
  });

  it("uses the same union on another loc pair", () => {
    const atr = clockMap([[0, "12:00"], [8 * 60, "8:00"]]);
    const tmc = clockMap([[8 * 60, "8:00"]]);
    expect(unionMinutesInRange([atr, tmc], 0, 10 * 60)).toEqual([0, 8 * 60]);
  });

  it("stays inside From–To so a 7:00 pick does not invent midnight rows", () => {
    const atr = clockMap([[0, "12:00"], [7 * 60, "7:00"]]);
    const tmc = clockMap([[7 * 60, "7:00"]]);
    expect(unionMinutesInRange([atr, tmc], 7 * 60, 9 * 60)).toEqual([7 * 60]);
  });

  it("reads Map sources the Global View data tab uses", () => {
    const atr = new Map([[0, { ST: 4 }], [7 * 60, { ST: 10 }]]);
    const tmc = new Map([[7 * 60, { SL: 8 }]]);
    expect(unionMinutesInRange([atr, tmc], 0, 10 * 60)).toEqual([0, 7 * 60]);
  });
});

describe("iterateSlotOrZero", () => {
  it("is 0 when that study has no interval", () => {
    expect(iterateSlotOrZero(null, "ST")).toBe(0);
    expect(iterateSlotOrZero(undefined, "SL")).toBe(0);
  });

  it("keeps the real slot total when the clock exists", () => {
    expect(iterateSlotOrZero({ ST: 12, SL: 3 }, "ST")).toBe(12);
    expect(iterateSlotOrZero({ ST: 0 }, "ST")).toBe(0);
  });
});

describe("iterateIntervalLabel", () => {
  it("prefers the study that actually has the clock", () => {
    const atr = clockMap([[0, "12:00"]]);
    const tmc = clockMap([[7 * 60, "7:00"]]);
    expect(iterateIntervalLabel([tmc, atr], 0)).toBe("12:00");
    expect(iterateIntervalLabel([tmc, atr], 7 * 60)).toBe("7:00");
  });
});
