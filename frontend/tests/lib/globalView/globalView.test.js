import { describe, expect, it } from "vitest";
import {
  assignGlobalViewCode,
  buildGlobalViewLayout,
  buildGlobalViewLinks,
  defaultGlobalViewAssignments,
  formatCollectionDateLabel,
  GLOBAL_VIEW_GRID_SIZE,
  globalViewCellsForPeriod,
  globalViewIntervalRows,
  globalViewStreamLabels,
  globalViewCollectionDates,
  globalViewComparisons,
  globalViewStatusForCmp,
  globalViewSummary,
  layoutGlobalViewCells,
} from "../../../src/lib/globalView.js";

const pinA = { id: "pin-a", lat: 34.07, lng: -118.02 };
const pinB = { id: "pin-b", lat: 34.07, lng: -118.018 };
const pinC = { id: "pin-c", lat: 34.07, lng: -118.016 };
const pinD = { id: "pin-d", lat: 34.066, lng: -118.018 };

/** Shuffled on purpose: rows follow the corridors, not the input order. */
const pins = [pinC, pinD, pinA, pinB];

const labels = {
  "pin-a": "001",
  "pin-b": "002",
  "pin-c": "003",
  "pin-d": "004",
};

const corridorPairs = [
  { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west", street: "Main St" },
  { a: pinB, b: pinC, key: "pin-b|pin-c", approachA: "east", approachB: "west" },
  { a: pinB, b: pinD, key: "pin-b|pin-d", approachA: "south", approachB: "north" },
];

const ALL_SLOTS = ["NL", "NT", "WL", "WT", "EL", "ET", "SL", "ST"];

function slots(overrides) {
  const out = {};
  for (const key of ALL_SLOTS) out[key] = "0";
  return { ...out, ...overrides };
}

const cells = {
  "pin-a": slots({ ET: "100", EL: "200" }),
  "pin-b": slots({ WT: "100", WL: "200", ET: "100", EL: "120", ST: "50", SL: "60" }),
  "pin-c": slots({ WT: "120", WL: "120" }),
  "pin-d": slots({ NT: "80", NL: "60" }),
};

const nodeSlots = {
  "pin-a": ALL_SLOTS,
  "pin-b": ALL_SLOTS,
  "pin-c": ALL_SLOTS,
  "pin-d": ALL_SLOTS,
};

const layout = buildGlobalViewLayout({ pins, labels, corridorPairs });

function boundsOf(list) {
  return list.map((entry) => entry.bound);
}

function cellFor(code) {
  return layout.cells.find((cell) => cell.code === code);
}

describe("globalViewStatusForCmp", () => {
  it("treats ±5% as good and ±6% as review", () => {
    expect(globalViewStatusForCmp({ diff: 0, pctA: 0, pctB: 0 })).toBe("good");
    expect(globalViewStatusForCmp({ diff: 5, pctA: 5, pctB: -5 })).toBe("good");
    expect(globalViewStatusForCmp({ diff: -5, pctA: -5, pctB: 5 })).toBe("good");
    expect(globalViewStatusForCmp({ diff: 6, pctA: 6, pctB: -6 })).toBe("review");
    expect(globalViewStatusForCmp({ diff: -6, pctA: -6, pctB: 6 })).toBe("review");
    expect(globalViewStatusForCmp({ diff: 1, pctA: 5, pctB: 6 })).toBe("review");
  });

  it("flags a comparison with a missing count", () => {
    expect(globalViewStatusForCmp({ diff: null })).toBe("review");
    expect(globalViewStatusForCmp(null)).toBe("review");
  });
});

const horizontal = [
  { west: pinA, east: pinB },
  { west: pinB, east: pinC },
];
const vertical = [
  { north: pinB, south: pinD },
];

describe("layoutGlobalViewCells", () => {
  it("puts an east/west corridor on one row, west on the left", () => {
    const placed = layoutGlobalViewCells(pins, labels, horizontal, vertical);
    const byCode = Object.fromEntries(placed.map((cell) => [cell.code, cell]));
    expect(byCode["001"]).toMatchObject({ row: 0, col: 0 });
    expect(byCode["002"]).toMatchObject({ row: 0, col: 1 });
    expect(byCode["003"]).toMatchObject({ row: 0, col: 2 });
  });

  it("puts the south connection in the column directly under its location", () => {
    const stranger = { id: "pin-stranger", lat: 34.06, lng: -118.02 };
    const placed = layoutGlobalViewCells(
      [...pins, stranger],
      { ...labels, "pin-stranger": "051" },
      horizontal,
      vertical,
    );
    const byCode = Object.fromEntries(placed.map((cell) => [cell.code, cell]));
    expect(byCode["004"]).toMatchObject({
      row: byCode["002"].row + 1,
      col: byCode["002"].col,
    });
    const under002 = placed.filter((cell) => (
      cell.col === byCode["002"].col && cell.row > byCode["002"].row
    ));
    expect(under002.map((cell) => cell.code)).toEqual(["004"]);
    expect(byCode["051"].col).not.toBe(byCode["002"].col);
  });

  it("puts each south connection directly above its partner instead of beside it", () => {
    const loc034 = { id: "p034", lat: 34.071, lng: -118.05 };
    const loc039 = { id: "p039", lat: 34.07, lng: -118.04 };
    const loc021 = { id: "p021", lat: 34.06, lng: -118.03 };
    const loc023 = { id: "p023", lat: 34.06, lng: -118.01 };
    const placed = layoutGlobalViewCells(
      [loc021, loc034, loc023, loc039],
      { p034: "034", p039: "039", p021: "021", p023: "023" },
      [],
      [
        { north: loc034, south: loc021 },
        { north: loc039, south: loc023 },
      ],
    );
    const byCode = Object.fromEntries(placed.map((cell) => [cell.code, cell]));
    expect(byCode["021"]).toMatchObject({
      row: byCode["034"].row + 1,
      col: byCode["034"].col,
    });
    expect(byCode["023"]).toMatchObject({
      row: byCode["039"].row + 1,
      col: byCode["039"].col,
    });
    expect(byCode["034"].row).not.toBe(byCode["021"].row);
    expect(byCode["039"].row).not.toBe(byCode["023"].row);
  });

  it("keeps a long corridor side by side even when the locations are miles apart", () => {
    const farWest = { id: "p1", lat: 34.2, lng: -118.5 };
    const farEast = { id: "p2", lat: 34.2, lng: -118.0 };
    const alone = { id: "p3", lat: 33.8, lng: -118.0 };
    const placed = layoutGlobalViewCells(
      [farEast, alone, farWest],
      {},
      [{ west: farWest, east: farEast }],
    );
    const byId = Object.fromEntries(placed.map((cell) => [cell.pinId, cell]));
    expect(byId.p1).toMatchObject({ row: 0, col: 0 });
    expect(byId.p2).toMatchObject({ row: 0, col: 1 });
    expect(byId.p3).toMatchObject({ row: 0, col: 3 });
  });

  it("packs separate groups into a 30-column sheet with a lane between them", () => {
    const pins = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, lat: 34 - i * 0.01, lng: -118 }));
    const placed = layoutGlobalViewCells(pins, {}, []);
    const maxCol = Math.max(...placed.map((cell) => cell.col));
    expect(maxCol).toBeLessThan(GLOBAL_VIEW_GRID_SIZE);
    const rows = new Set(placed.map((cell) => cell.row));
    expect(rows.size).toBeGreaterThan(1);
    const seen = new Set(placed.map((cell) => `${cell.row}|${cell.col}`));
    expect(seen.size).toBe(pins.length);
    for (const cell of placed) {
      expect(seen.has(`${cell.row}|${cell.col + 1}`)).toBe(false);
      expect(seen.has(`${cell.row + 1}|${cell.col}`)).toBe(false);
    }
  });

  it("puts a location with no corridor beside the others, not underneath them", () => {
    const placed = layoutGlobalViewCells([pinA, { id: "pin-no-geo" }], { "pin-a": "001" }, []);
    const parked = placed.find((cell) => cell.pinId === "pin-no-geo");
    const home = placed.find((cell) => cell.pinId === "pin-a");
    expect(parked.row).toBe(home.row);
    expect(parked.col).not.toBe(home.col);
  });

  it("returns nothing without locations", () => {
    expect(layoutGlobalViewCells()).toEqual([]);
  });
});

describe("buildGlobalViewLayout", () => {
  it("links the slots the app paired, tagged east/west or north/south", () => {
    expect(layout.links).toHaveLength(3);
    expect(layout.links.map((link) => `${link.direction}:${link.aCellKey}>${link.bCellKey}`)).toEqual([
      "h:pin-a>pin-b",
      "h:pin-b>pin-c",
      "v:pin-b>pin-d",
    ]);
    expect(layout.links[0].street).toBe("Main St");
  });

  it("indexes the loc codes both ways for the editable blocks", () => {
    expect(layout.codeByPinId["pin-a"]).toBe("001");
    expect(layout.pinIdByCode["004"]).toBe("pin-d");
  });
});

describe("globalViewComparisons", () => {
  it("compares the facing east/west slots of a corridor", () => {
    const list = globalViewComparisons("h", "pin-a", "pin-b", cells, nodeSlots);
    expect(boundsOf(list)).toEqual(["EB", "WB"]);
    expect(list[0]).toMatchObject({
      aSlot: "ET",
      bSlot: "WT",
      valA: "100",
      valB: "100",
      diff: 0,
      status: "good",
    });
  });

  it("compares the facing north/south slots of a corridor", () => {
    const list = globalViewComparisons("v", "pin-b", "pin-d", cells, nodeSlots);
    expect(boundsOf(list)).toEqual(["NB", "SB"]);
    expect(list[0]).toMatchObject({ aSlot: "ST", bSlot: "NT", diff: 30, status: "review" });
  });

  it("skips a leg that carries no counts", () => {
    const list = globalViewComparisons("h", "pin-a", "pin-b", cells, {
      "pin-a": ["NL", "NT"],
      "pin-b": ALL_SLOTS,
    });
    expect(list).toEqual([]);
  });
});

describe("buildGlobalViewLinks", () => {
  const links = buildGlobalViewLinks({ layout, cells, nodeSlots });

  it("builds one flagged entry per connection, ordered by loc code", () => {
    expect(links.map((link) => `${link.aCode}-${link.bCode}`)).toEqual([
      "001-002", "002-003", "002-004",
    ]);
    expect(links.map((link) => link.status)).toEqual(["good", "review", "review"]);
    expect(links.map((link) => link.direction)).toEqual(["h", "h", "v"]);
  });

  it("counts only the comparisons whose counts differ as needing review", () => {
    const eastWest = links[1];
    expect(eastWest.reviewCount).toBe(1);
    expect(eastWest.comparisons.find((row) => row.bound === "EB")).toMatchObject({
      valA: "100",
      valB: "120",
      diff: 20,
      status: "review",
    });
    expect(eastWest.comparisons.find((row) => row.bound === "WB").status).toBe("good");
  });

  it("flags a connection that has nothing to compare", () => {
    const bare = buildGlobalViewLinks({ layout, cells: {}, nodeSlots: {} });
    expect(bare.every((link) => link.comparisons.length === 0)).toBe(true);
    expect(bare.every((link) => link.status === "review")).toBe(true);
  });

  it("returns nothing without a layout", () => {
    expect(buildGlobalViewLinks()).toEqual([]);
  });
});

describe("assignGlobalViewCode", () => {
  const base = defaultGlobalViewAssignments(layout);

  it("starts with the location the app put on each block", () => {
    expect(base[cellFor("001").key]).toBe("pin-a");
  });

  it("swaps two blocks so no location drops off the sheet", () => {
    const next = assignGlobalViewCode(base, cellFor("001").key, "003", layout.pinIdByCode);
    expect(next[cellFor("001").key]).toBe("pin-c");
    expect(next[cellFor("003").key]).toBe("pin-a");
  });

  it("keeps the assignments untouched for an unknown or unchanged code", () => {
    expect(assignGlobalViewCode(base, cellFor("001").key, "999", layout.pinIdByCode)).toBe(base);
    expect(assignGlobalViewCode(base, cellFor("001").key, "001", layout.pinIdByCode)).toBe(base);
    expect(assignGlobalViewCode(base, cellFor("001").key, "", layout.pinIdByCode)).toBe(base);
    expect(assignGlobalViewCode(base, "no-such-block", "003", layout.pinIdByCode)).toBe(base);
  });

  it("pads a typed code the way the loc labels are padded", () => {
    const next = assignGlobalViewCode(base, cellFor("001").key, "3", layout.pinIdByCode);
    expect(next[cellFor("001").key]).toBe("pin-c");
  });

  it("moves the counts and the percentages with the corrected block", () => {
    const before = buildGlobalViewLinks({ layout, assignments: base, cells, nodeSlots });
    expect(before.find((link) => link.direction === "v").bCode).toBe("004");

    const corrected = assignGlobalViewCode(base, cellFor("003").key, "004", layout.pinIdByCode);
    const links = buildGlobalViewLinks({ layout, assignments: corrected, cells, nodeSlots });
    const eastWest = links.find((link) => link.aCellKey === "pin-b" && link.direction === "h");
    expect(eastWest.bCode).toBe("004");
    // Loc 004 reports no east/west volume, so the corridor now compares 100 to 0.
    expect(eastWest.comparisons.find((row) => row.bound === "EB")).toMatchObject({
      valA: "100",
      valB: "0",
      diff: -100,
      status: "review",
    });
    const northSouth = links.find((link) => link.direction === "v");
    expect(northSouth.bCode).toBe("003");
  });
});

describe("globalView collection period", () => {
  const file = {
    intervals: ["9/12/2024 7:00", "9/12/2024 8:00", "9/12/2024 11:00", "9/13/2024 15:00"],
    movements: ["ET"],
    series: { ET: { values: [10, 5, 7, 3] } },
  };

  it("lists the dates the counts were collected", () => {
    const dates = globalViewCollectionDates({ "pin-a": file });
    expect(dates).toEqual(["9/12/2024", "9/13/2024"]);
    expect(formatCollectionDateLabel(dates)).toBe("9/12/2024 – 9/13/2024");
    expect(formatCollectionDateLabel(["9/12/2024"])).toBe("9/12/2024");
    expect(formatCollectionDateLabel([])).toBe("");
  });

  it("sums AM, Noon, PM, and the whole day separately", () => {
    const am = globalViewCellsForPeriod({ "pin-a": file }, "AM");
    const noon = globalViewCellsForPeriod({ "pin-a": file }, "NOON");
    const pm = globalViewCellsForPeriod({ "pin-a": file }, "PM");
    const day = globalViewCellsForPeriod({ "pin-a": file }, "WHOLE_DAY");
    expect(am["pin-a"].ET).toBe("15");
    expect(noon["pin-a"].ET).toBe("7");
    expect(pm["pin-a"].ET).toBe("3");
    expect(day["pin-a"].ET).toBe("25");
  });
});

describe("globalViewSummary", () => {
  it("counts locations, connections, and flagged comparisons", () => {
    const links = buildGlobalViewLinks({ layout, cells, nodeSlots });
    expect(globalViewSummary(links, layout.cells.length)).toEqual({
      locations: 4,
      connections: 3,
      good: 1,
      review: 2,
      flaggedRows: 2,
    });
  });

  it("labels a stream by the facing bounds", () => {
    expect(globalViewStreamLabels("EB")).toEqual({ boundA: "EB", boundB: "WB", title: "EB → WB" });
    expect(globalViewStreamLabels("WB")).toEqual({ boundA: "WB", boundB: "EB", title: "WB → EB" });
    expect(globalViewStreamLabels("NB")).toEqual({ boundA: "NB", boundB: "SB", title: "NB → SB" });
    expect(globalViewStreamLabels("SB")).toEqual({ boundA: "SB", boundB: "NB", title: "SB → NB" });
  });

  it("builds one data row per shared interval", () => {
    const file = (movement, values) => ({
      intervals: ["7:00", "7:15"],
      movements: [movement],
      series: { [movement]: { values } },
    });
    const rows = globalViewIntervalRows(
      file("ET", [10, 20]),
      file("EL", [10, 30]),
      "ET",
      "WT",
      0,
      24 * 60,
    );
    expect(rows.map((row) => row.time)).toEqual(["7:00 am", "7:15 am"]);
    expect(rows[0].diff).toBe(0);
    expect(rows[1].diff).toBe(10);
  });

  it("handles an empty project", () => {
    expect(globalViewSummary()).toEqual({
      locations: 0,
      connections: 0,
      good: 0,
      review: 0,
      flaggedRows: 0,
    });
  });
});
