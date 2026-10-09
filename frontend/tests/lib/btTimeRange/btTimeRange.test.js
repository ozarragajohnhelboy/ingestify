import { describe, expect, it } from "vitest";
import {
  btFromTimeOptions,
  btRangeAfterFromChange,
  btRangeAfterToChange,
  btToTimeOptions,
  clampBtTimeRange,
  mapSlicedBrushRange,
} from "@/lib/btTimeRange.js";

const options = (count) =>
  Array.from({ length: count }, (_, i) => ({ value: i, label: `t${i}` }));

describe("clampBtTimeRange", () => {
  it("defaults to the full range when nothing is selected", () => {
    expect(clampBtTimeRange(null, null, 16)).toEqual({ start: 0, end: 15 });
  });

  it("keeps a valid selection untouched", () => {
    expect(clampBtTimeRange(4, 9, 16)).toEqual({ start: 4, end: 9 });
  });

  it("repairs an inverted range instead of rendering an empty chart", () => {
    expect(clampBtTimeRange(15, 14, 16)).toEqual({ start: 14, end: 15 });
  });

  it("clamps indexes left over from a longer file", () => {
    expect(clampBtTimeRange(40, 60, 16)).toEqual({ start: 14, end: 15 });
  });

  it("survives a single-interval file", () => {
    expect(clampBtTimeRange(null, null, 1)).toEqual({ start: 0, end: 0 });
  });

  it("survives a file with no intervals yet", () => {
    expect(clampBtTimeRange(null, null, 0)).toEqual({ start: 0, end: 0 });
  });
});

describe("time option lists", () => {
  it("drops the last interval from From", () => {
    expect(btFromTimeOptions(options(4)).map((o) => o.value)).toEqual([0, 1, 2]);
  });

  it("only offers times after From in To", () => {
    expect(btToTimeOptions(options(4), 1).map((o) => o.value)).toEqual([2, 3]);
  });

  it("returns empty lists when there are no options", () => {
    expect(btFromTimeOptions()).toEqual([]);
    expect(btToTimeOptions()).toEqual([]);
  });
});

describe("btRangeAfterFromChange", () => {
  it("keeps a To that is still valid", () => {
    expect(btRangeAfterFromChange(2, 9, 16)).toEqual({ start: 2, end: 9 });
  });

  it("resets To to the first available option when it falls behind From", () => {
    expect(btRangeAfterFromChange(9, 4, 16)).toEqual({ start: 9, end: 10 });
  });

  it("never lets From take the last interval", () => {
    expect(btRangeAfterFromChange(15, null, 16)).toEqual({ start: 14, end: 15 });
  });
});

describe("btRangeAfterToChange", () => {
  it("keeps a From that is still valid", () => {
    expect(btRangeAfterToChange(9, 2, 16)).toEqual({ start: 2, end: 9 });
  });

  it("resets From to the first available option when it passes To", () => {
    expect(btRangeAfterToChange(3, 9, 16)).toEqual({ start: 0, end: 3 });
  });

  it("never lets To take the first interval", () => {
    expect(btRangeAfterToChange(0, null, 16)).toEqual({ start: 0, end: 1 });
  });

  it("stays at zero when there are no intervals", () => {
    expect(btRangeAfterFromChange(3, null, 0)).toEqual({ start: 0, end: 0 });
    expect(btRangeAfterToChange(3, null, 0)).toEqual({ start: 0, end: 0 });
  });
});

describe("mapSlicedBrushRange", () => {
  it("maps a 07:15–08:15 window drag back onto the full series", () => {
    // 15-min bins from 07:00 → 07:15 is index 1 on a morning file.
    expect(mapSlicedBrushRange(1, 0, 4)).toEqual({ start: 1, end: 5 });
  });

  it("keeps a midnight-start From/To window aligned at the sliced edges", () => {
    expect(mapSlicedBrushRange(29, 0, 4)).toEqual({ start: 29, end: 33 });
  });

  it("zooms further when the user drags travellers inward", () => {
    expect(mapSlicedBrushRange(29, 1, 3)).toEqual({ start: 30, end: 32 });
  });

  it("treats missing brush indices as zero", () => {
    expect(mapSlicedBrushRange(undefined, undefined, undefined)).toEqual({ start: 0, end: 0 });
  });
});
