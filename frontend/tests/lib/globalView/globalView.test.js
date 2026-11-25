import { describe, expect, it } from "vitest";
import { applyCorridorOverrides } from "../../../src/lib/corridorOverrides.js";
import {
  applyGlobalViewCellPositions,
  applyGlobalViewEdits,
  assignGlobalViewCode,
  buildGlobalViewLayout,
  closeSharedAxisGaps,
  buildGlobalViewLinks,
  buildGlobalViewPinFileMap,
  defaultGlobalViewAssignments,
  dropGlobalViewCell,
  dropGlobalViewGroup,
  globalViewDropRect,
  shiftSchematicCells,
  formatCollectionDateLabel,
  GLOBAL_VIEW_GRID_SIZE,
  globalViewAvailableTimes,
  globalViewCellsForPeriod,
  globalViewPeriodWindow,
  globalViewConnectCandidates,
  globalViewConnectCandidatesForKeys,
  globalViewGroupKeys,
  globalViewIntervalRows,
  globalViewStreamLabels,
  globalViewCollectionDates,
  globalViewComparisons,
  globalViewStatusForCmp,
  globalViewSummary,
  layoutGlobalViewCells,
  sanitizeGlobalViewCellPositions,
  sanitizeGlobalViewLayout,
  snapshotGlobalViewCellPositions,
  snapshotGlobalViewLayout,
  globalViewEditsFromSavedLinks,
  seatNewStraightCorridors,
  makeGlobalViewLink,
  makeGlobalViewLinkFromLegs,
  globalViewVacantLegDots,
  hitGlobalViewVacantLeg,
  atrSchematicTile,
  atrThroughAxisForSchematicCell,
  atrSchematicAxisFromOccupiedLegs,
  globalViewLinkConnectionRole,
  globalViewLinkHoverTitle,
  globalViewLinksAreDualCorridorMates,
  globalViewDualCorridorAllowsVacantDot,
  TMC_ATR_LANE_PX,
  corridorOverrideSpecFromGlobalViewLink,
  omitConnectsOnTakenSlots,
  globalViewConnectionPaint,
  globalViewDrawnLinks,
  globalViewFaceLinks,
  ATR_PACK_GUTTER_PX,
  globalViewGutterX,
  globalViewGutterY,
  globalViewLinkChipBox,
  globalViewComparisonChipWidth,
  globalViewComparisonParts,
  globalViewChipBoundLabel,
  globalViewLinkSegments,
  globalViewChipStack,
  globalViewParkChipNudge,
  placeGlobalViewLinkChips,
  shiftGlobalViewGroup,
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
  it("keeps an east/west corridor left-to-right on one row", () => {
    const placed = layoutGlobalViewCells(pins, labels, horizontal, vertical);
    const byCode = Object.fromEntries(placed.map((cell) => [cell.code, cell]));
    expect(byCode["001"].row).toBe(byCode["002"].row);
    expect(byCode["002"].row).toBe(byCode["003"].row);
    expect(byCode["001"].col).toBeLessThan(byCode["002"].col);
    expect(byCode["002"].col).toBeLessThan(byCode["003"].col);
  });

  it("keeps a south connection under its north location even with map spacing", () => {
    const stranger = { id: "pin-stranger", lat: 34.06, lng: -118.02 };
    const placed = layoutGlobalViewCells(
      [...pins, stranger],
      { ...labels, "pin-stranger": "051" },
      horizontal,
      vertical,
    );
    const byCode = Object.fromEntries(placed.map((cell) => [cell.code, cell]));
    expect(byCode["004"].col).toBe(byCode["002"].col);
    expect(byCode["004"].row).toBeGreaterThan(byCode["002"].row);
    expect(byCode["051"].col).not.toBe(byCode["002"].col);
  });

  it("puts the northern pin above its southern neighbor when the street average would not", () => {
    // 019's east/west partner sits well north of 020, so the shared row's
    // average used to land above 020 and leave 020 between 019 and 035.
    // On the map 020 is north of 019, and 035 is south of 019.
    const loc018 = { id: "018", lat: 34.09, lng: -118.06 };
    const loc019 = { id: "019", lat: 34.054, lng: -118.047 };
    const loc020 = { id: "020", lat: 34.061, lng: -118.045 };
    const loc035 = { id: "035", lat: 34.042, lng: -118.046 };
    const loc036 = { id: "036", lat: 34.041, lng: -118.038 };
    const placed = layoutGlobalViewCells(
      [loc018, loc019, loc020, loc035, loc036],
      { "018": "018", "019": "019", "020": "020", "035": "035", "036": "036" },
      [
        { west: loc018, east: loc019 },
        { west: loc035, east: loc036 },
      ],
      [
        { north: loc020, south: loc019 },
        { north: loc019, south: loc035 },
      ],
    );
    const at = (code) => placed.find((cell) => cell.code === code);
    expect(at("020").row).toBeLessThan(at("019").row);
    expect(at("019").row).toBeLessThan(at("035").row);
    expect(at("018").row).toBe(at("019").row);
    expect(at("036").row).toBe(at("035").row);
    expect(at("020").col).toBe(at("019").col);
    expect(at("019").col).toBe(at("035").col);
    expect(at("036").col).toBeGreaterThan(at("035").col);
  });

  it("keeps 033 above 038 above 037 when 038 shares a street with a block far to the north", () => {
    // 038's east/west partner sits well north of 033. The shared row used to
    // jump above 033, and the chain fix then threw 037 to the top.
    const loc033 = { id: "033", lat: 34.036, lng: -118.026 };
    const loc034 = { id: "034", lat: 34.042, lng: -118.018 };
    const loc038 = { id: "038", lat: 34.028, lng: -118.03 };
    const loc037 = { id: "037", lat: 34.008, lng: -118.048 };
    const farNorth = { id: "099", lat: 34.08, lng: -118.01 };
    const placed = layoutGlobalViewCells(
      [loc033, loc034, loc038, loc037, farNorth],
      { "033": "033", "034": "034", "038": "038", "037": "037", "099": "099" },
      [
        { west: loc033, east: loc034 },
        { west: loc038, east: farNorth },
      ],
      [
        { north: loc033, south: loc038 },
        { north: loc038, south: loc037 },
      ],
    );
    const at = (code) => placed.find((cell) => cell.code === code);
    expect(at("033").row).toBeLessThan(at("038").row);
    expect(at("038").row).toBeLessThan(at("037").row);
    expect(at("034").row).toBe(at("033").row);
    expect(at("099").row).toBe(at("038").row);
    expect(at("033").col).toBe(at("038").col);
    expect(at("038").col).toBe(at("037").col);
  });

  it("keeps a far west location off the column of a close north-south pair", () => {
    // 057 and 058 are the close pair. 056 is well to the west, so it must not
    // sit on their column. The corridor leg stays north/south: bound labels
    // are not flipped to east/west. 055 stays under 056.
    const loc057 = { id: "057", lat: 34.078, lng: -118.027 };
    const loc058 = { id: "058", lat: 34.07, lng: -118.025 };
    const loc056 = { id: "056", lat: 34.074, lng: -118.055 };
    const loc055 = { id: "055", lat: 34.06, lng: -118.056 };
    const placed = buildGlobalViewLayout({
      pins: [loc057, loc058, loc056, loc055],
      labels: { "057": "057", "058": "058", "056": "056", "055": "055" },
      corridorPairs: [
        { a: loc057, b: loc056, key: "057|056", approachA: "south", approachB: "north" },
        { a: loc057, b: loc058, key: "057|058", approachA: "south", approachB: "north" },
        { a: loc056, b: loc055, key: "056|055", approachA: "south", approachB: "north" },
      ],
    });
    const at = (code) => placed.cells.find((cell) => cell.code === code);
    expect(at("058").col).toBe(at("057").col);
    expect(at("058").row).toBeGreaterThan(at("057").row);
    expect(at("056").col).toBeLessThan(at("057").col);
    expect(at("056").col).not.toBe(at("058").col);
    expect(at("055").col).toBe(at("056").col);
    expect(at("055").row).toBeGreaterThan(at("056").row);
    const between = placed.links.find((link) => link.key.includes("057") && link.key.includes("056"));
    expect(between?.direction).toBe("v");
  });

  it("keeps each south connection below its north partner", () => {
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
    expect(byCode["021"].row).toBeGreaterThan(byCode["034"].row);
    expect(byCode["023"].row).toBeGreaterThan(byCode["039"].row);
    expect(byCode["034"].row).not.toBe(byCode["021"].row);
    expect(byCode["039"].row).not.toBe(byCode["023"].row);
  });

  it("still orders far east/west locations correctly from left to right", () => {
    const farWest = { id: "p1", lat: 34.2, lng: -118.5 };
    const farEast = { id: "p2", lat: 34.2, lng: -118.0 };
    const alone = { id: "p3", lat: 33.8, lng: -118.0 };
    const placed = layoutGlobalViewCells(
      [farEast, alone, farWest],
      {},
      [{ west: farWest, east: farEast }],
    );
    const byId = Object.fromEntries(placed.map((cell) => [cell.pinId, cell]));
    expect(byId.p1.col).toBeLessThan(byId.p2.col);
    expect(byId.p1.row).toBe(byId.p2.row);
    expect(byId.p3.row).toBeGreaterThanOrEqual(byId.p2.row);
  });

  it("reads separate corridors west to east when a few meters of latitude say otherwise", () => {
    // Two N/S pairs side by side, then two lone ATRs. The eastern pair and the
    // eastern lone ATR each sit a few meters further north than their western
    // neighbor, which used to put them first.
    const build = (west, east) => ({
      pins: [
        { id: "w-top", lat: 40.0, lng: west },
        { id: "w-bot", lat: 39.99, lng: west },
        { id: "e-top", lat: 40.0004, lng: east },
        { id: "e-bot", lat: 39.9904, lng: east },
        { id: "lone-w", lat: 39.9898, lng: east + 0.03 },
        { id: "lone-e", lat: 39.9902, lng: east + 0.05 },
      ],
      labels: {
        "w-top": "a001", "w-bot": "a003", "e-top": "a002", "e-bot": "a004", "lone-w": "a005", "lone-e": "a006",
      },
    });
    for (const [west, east] of [[-104.8, -104.75], [-97.5, -97.4]]) {
      const { pins: list, labels: names } = build(west, east);
      const at = (placed, id) => placed.find((cell) => cell.pinId === id);
      const placed = layoutGlobalViewCells(
        list,
        names,
        [],
        [
          { north: list[0], south: list[1] },
          { north: list[2], south: list[3] },
        ],
      );
      expect(at(placed, "w-top").col).toBeLessThan(at(placed, "e-top").col);
      expect(at(placed, "w-top").row).toBe(at(placed, "e-top").row);
      expect(at(placed, "lone-w").col).toBeLessThan(at(placed, "lone-e").col);
      expect(at(placed, "lone-w").row).toBe(at(placed, "w-bot").row);
      expect(at(placed, "lone-e").row).toBe(at(placed, "e-bot").row);
      expect(at(placed, "lone-w").col).toBeGreaterThan(at(placed, "e-bot").col);
    }
  });

  it("parks unconnected locations on the map-latitude row of the corridor they sit beside", () => {
    const cases = [
      {
        pairWest: { id: "a001", lat: 40.002, lng: -104.82 },
        pairEast: { id: "a003", lat: 39.99, lng: -104.82 },
        beside: { id: "a005", lat: 39.9901, lng: -104.76 },
        farther: { id: "a006", lat: 39.9899, lng: -104.74 },
      },
      {
        pairWest: { id: "t001", lat: 34.072, lng: -118.05 },
        pairEast: { id: "t004", lat: 34.06, lng: -118.05 },
        beside: { id: "t005", lat: 34.0602, lng: -118.03 },
        farther: { id: "t006", lat: 34.0598, lng: -118.01 },
      },
    ];
    for (const { pairWest, pairEast, beside, farther } of cases) {
      const names = {
        [pairWest.id]: pairWest.id,
        [pairEast.id]: pairEast.id,
        [beside.id]: beside.id,
        [farther.id]: farther.id,
      };
      const placed = layoutGlobalViewCells(
        [pairWest, pairEast, beside, farther],
        names,
        [],
        [{ north: pairWest, south: pairEast }],
      );
      const at = (id) => placed.find((cell) => cell.pinId === id);
      expect(at(beside.id).row).toBe(at(pairEast.id).row);
      expect(at(farther.id).row).toBe(at(pairEast.id).row);
      expect(at(beside.id).col).toBeGreaterThan(at(pairEast.id).col);
      expect(at(farther.id).col).toBeGreaterThan(at(beside.id).col);
      expect(at(pairWest.id).row).toBeLessThan(at(pairEast.id).row);
    }
  });

  it("keeps a north–south ATR standing when it is parked on the same row as another ATR", () => {
    const cases = [
      {
        south: { id: "a004", lat: 39.99, lng: -104.82 },
        north: { id: "a002", lat: 40.002, lng: -104.82 },
        lone: { id: "a005", lat: 39.9901, lng: -104.76 },
        axis: { a005: "ns", a004: "ns" },
      },
      {
        south: { id: "a014", lat: 34.06, lng: -118.05 },
        north: { id: "a012", lat: 34.072, lng: -118.05 },
        lone: { id: "a015", lat: 34.0602, lng: -118.03 },
        axis: { a015: "ns", a014: "ns" },
      },
    ];
    for (const { south, north, lone, axis } of cases) {
      const names = { [south.id]: south.id, [north.id]: north.id, [lone.id]: lone.id };
      const built = buildGlobalViewLayout({
        pins: [south, north, lone],
        labels: names,
        corridorPairs: [
          { a: north, b: south, key: `${north.id}|${south.id}`, approachA: "south", approachB: "north" },
        ],
        atrAxisByPinId: axis,
      });
      const at = (id) => built.cells.find((cell) => cell.pinId === id);
      expect(at(lone.id).row).toBe(at(south.id).row);
      expect(at(lone.id).col).toBeGreaterThan(at(south.id).col);
      expect(atrThroughAxisForSchematicCell(at(lone.id), built.links, built.cells)).toBe("ns");
    }
  });

  it("keeps a cluster far to the south after the northern row", () => {
    const north = [
      { id: "n1", lat: 40.0, lng: -100.0 },
      { id: "n2", lat: 40.0001, lng: -99.9 },
    ];
    const south = { id: "s1", lat: 39.5, lng: -99.95 };
    const placed = layoutGlobalViewCells([south, ...north], {}, []);
    const spot = (id) => {
      const cell = placed.find((entry) => entry.pinId === id);
      return cell.row * GLOBAL_VIEW_GRID_SIZE + cell.col;
    };
    expect(spot("n1")).toBeLessThan(spot("n2"));
    expect(spot("n2")).toBeLessThan(spot("s1"));
  });

  it("keeps every slot unique inside the 30-column sheet", () => {
    const pins = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, lat: 34 - i * 0.01, lng: -118 }));
    const placed = layoutGlobalViewCells(pins, {}, []);
    const maxCol = Math.max(...placed.map((cell) => cell.col));
    expect(maxCol).toBeLessThan(GLOBAL_VIEW_GRID_SIZE);
    const rows = new Set(placed.map((cell) => cell.row));
    expect(rows.size).toBeGreaterThan(1);
    const seen = new Set(placed.map((cell) => `${cell.row}|${cell.col}`));
    expect(seen.size).toBe(pins.length);
  });

  it("still places a location even when it has no map coordinates", () => {
    const placed = layoutGlobalViewCells([pinA, { id: "pin-no-geo" }], { "pin-a": "001" }, []);
    const parked = placed.find((cell) => cell.pinId === "pin-no-geo");
    const home = placed.find((cell) => cell.pinId === "pin-a");
    expect(parked).toBeTruthy();
    expect(parked.row === home.row && parked.col === home.col).toBe(false);
  });

  it("returns nothing without locations", () => {
    expect(layoutGlobalViewCells()).toEqual([]);
  });
});

describe("buildGlobalViewLayout", () => {
  it("does not invent geometric neighbors when Google pairs are missing", () => {
    const west = { id: "w", lat: 34.07, lng: -118.02 };
    const east = { id: "e", lat: 34.07, lng: -118.0188 };
    const placed = buildGlobalViewLayout({
      pins: [west, east],
      labels: { w: "001", e: "002" },
    });
    expect(placed.links).toEqual([]);
  });

  it("keeps every WB/EB link horizontal and every NB/SB link vertical", () => {
    for (const link of layout.links) {
      const a = layout.cells.find((cell) => cell.key === link.aCellKey);
      const b = layout.cells.find((cell) => cell.key === link.bCellKey);
      if (link.direction === "h") {
        expect(a.row).toBe(b.row);
      } else {
        expect(a.col).toBe(b.col);
      }
    }
  });

  it("links the slots the app paired, tagged east/west or north/south", () => {
    expect(layout.links).toHaveLength(3);
    expect(layout.links.map((link) => `${link.direction}:${link.aCellKey}>${link.bCellKey}`)).toEqual([
      "h:pin-a>pin-b",
      "h:pin-b>pin-c",
      "v:pin-b>pin-d",
    ]);
    expect(layout.links[0].street).toBe("Main St");
  });

  it("draws TMC–TMC beside ATR on the same corridor, not as an L", () => {
    const north = { id: "001", lat: 34.08, lng: -118.02 };
    const atr = { id: "atr-1", locIndex: "a001", locationKey: "atr:a001", lat: 34.075, lng: -118.02 };
    const south = { id: "002", lat: 34.07, lng: -118.02 };
    const built = buildGlobalViewLayout({
      pins: [north, atr, south],
      labels: { "001": "001", "atr-1": "a001", "002": "002" },
      corridorPairs: [
        { a: north, b: atr, key: "001|atr-1", approachA: "south", approachB: "north" },
        { a: atr, b: south, key: "atr-1|002", approachA: "south", approachB: "north" },
        { a: north, b: south, key: "001|002", approachA: "south", approachB: "north" },
      ],
    });
    const pairCodes = built.links.map((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|")
    )).sort();
    expect(pairCodes).toEqual(["001|002", "001|a001", "002|a001"]);
    const tmcN = built.cells.find((cell) => cell.code === "001");
    const tmcS = built.cells.find((cell) => cell.code === "002");
    const atrCell = built.cells.find((cell) => cell.code === "a001");
    expect(tmcN.col).toBe(tmcS.col);
    expect(atrCell.col).toBe(tmcN.col);
    expect(atrCell.row).toBeGreaterThan(Math.min(tmcN.row, tmcS.row));
    expect(atrCell.row).toBeLessThan(Math.max(tmcN.row, tmcS.row));
    const drawn = globalViewDrawnLinks(built.links);
    expect(drawn.map((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|")
    )).sort()).toEqual(["001|002", "001|a001", "002|a001"]);
    const tmcLink = drawn.find((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|") === "001|002"
    ));
    const atrLink = drawn.find((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|") === "001|a001"
    ));
    expect(globalViewLinkHoverTitle(tmcLink, built.cells, drawn)).toBe("This line is for TMC connection");
    expect(globalViewLinkHoverTitle(atrLink, built.cells, drawn)).toBe("This line is for ATR connection");
    expect(tmcLink.aligned).toBe(true);
    expect(new Set([tmcLink.sideA, tmcLink.sideB])).toEqual(new Set(["north", "south"]));
    const segs = globalViewLinkSegments(built.cells, drawn);
    const tmcSeg = segs.find((seg) => seg.key === tmcLink.key);
    const atrSeg = segs.find((seg) => seg.key === atrLink.key);
    expect(tmcSeg.points).toBeUndefined();
    expect(atrSeg.points).toBeUndefined();
    expect(Math.abs(tmcSeg.x1 - atrSeg.x1)).toBe(TMC_ATR_LANE_PX);
    const axisX = tmcN.col * 320 + 172 / 2;
    expect((tmcSeg.x1 + atrSeg.x1) / 2).toBeCloseTo(axisX, 5);
    const atrBox = atrSchematicTile("ns");
    const boxLeft = axisX - atrBox.width / 2 - TMC_ATR_LANE_PX / 2;
    const boxRight = boxLeft + atrBox.width;
    expect(tmcSeg.x1).toBeGreaterThan(boxRight);
    expect(atrSeg.x1).toBeGreaterThan(boxLeft);
    expect(atrSeg.x1).toBeLessThan(boxRight);
    expect(atrBox).toEqual({ width: 96, height: 156 });
    expect(atrSchematicTile("ew")).toEqual({ width: 172, height: 112 });
  });

  it("keeps ATR orientation on the occupied legs, not another cell's pin id", () => {
    const atr = { key: "atr", pinId: "tmc-pin", code: "a001", row: 1, col: 0, atrAxis: "ns" };
    const north = { key: "n", pinId: "n", code: "015", row: 0, col: 0 };
    const cells = [north, atr];
    const links = [
      {
        key: "h-stolen",
        direction: "h",
        aCellKey: "other",
        bCellKey: "x",
        aPinId: "tmc-pin",
        sideA: "east",
        sideB: "west",
      },
      {
        key: "v-n-atr",
        direction: "v",
        aCellKey: "n",
        bCellKey: "atr",
        sideA: "south",
        sideB: "north",
      },
    ];
    expect(atrSchematicAxisFromOccupiedLegs("atr", links)).toBe("ns");
    expect(atrThroughAxisForSchematicCell(atr, links, cells)).toBe("ns");
  });

  it("labels the TMC stroke and the ATR stroke when an ATR sits between two TMCs", () => {
    const north = { id: "015", lat: 34.08, lng: -118.02 };
    const atr = { id: "atr-15", locIndex: "a003", locationKey: "atr:a003", lat: 34.075, lng: -118.02 };
    const south = { id: "016", lat: 34.07, lng: -118.02 };
    const built = buildGlobalViewLayout({
      pins: [north, atr, south],
      labels: { "015": "015", "atr-15": "a003", "016": "016" },
      corridorPairs: [
        { a: north, b: atr, key: "015|atr-15", approachA: "south", approachB: "north" },
        { a: atr, b: south, key: "atr-15|016", approachA: "south", approachB: "north" },
        { a: north, b: south, key: "015|016", approachA: "south", approachB: "north" },
      ],
    });
    const tmcLink = built.links.find((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|") === "015|016"
    ));
    const atrLink = built.links.find((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|") === "015|a003"
    ));
    const otherAtr = built.links.find((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|") === "016|a003"
    ));
    expect(globalViewLinkConnectionRole(tmcLink, built.cells, built.links)).toBe("tmc");
    expect(globalViewLinkConnectionRole(atrLink, built.cells, built.links)).toBe("atr");
    expect(globalViewLinkHoverTitle(tmcLink, built.cells, built.links)).toBe("This line is for TMC connection");
    expect(globalViewLinkHoverTitle(atrLink, built.cells, built.links)).toBe("This line is for ATR connection");
    expect(globalViewLinksAreDualCorridorMates(tmcLink, atrLink, built.cells, built.links)).toBe(true);
    expect(globalViewLinksAreDualCorridorMates(atrLink, otherAtr, built.cells, built.links)).toBe(false);
    const withoutAtrLink = applyGlobalViewEdits(built, { removedKeys: [atrLink.key] });
    const remaining = globalViewDrawnLinks(withoutAtrLink.links).map((link) => (
      [withoutAtrLink.codeByPinId[link.aCellKey], withoutAtrLink.codeByPinId[link.bCellKey]].sort().join("|")
    )).sort();
    expect(remaining).toEqual(["015|016", "016|a003"]);
    const tmcCell = withoutAtrLink.cells.find((cell) => cell.code === "015");
    expect(globalViewDualCorridorAllowsVacantDot(tmcCell, "south", withoutAtrLink.cells, withoutAtrLink.links)).toBe(true);
  });

  it("keeps TMC vacant dots after the TMC–TMC stroke is unconnected and an ATR remains between them", () => {
    const cases = [
      {
        north: { id: "004", lat: 34.08, lng: -118.02 },
        atr: { id: "atr-1", locIndex: "a001", locationKey: "atr:a001", lat: 34.075, lng: -118.02 },
        south: { id: "015", lat: 34.07, lng: -118.02 },
        labels: { "004": "004", "atr-1": "a001", "015": "015" },
      },
      {
        north: { id: "010", lat: 40.01, lng: -104.8 },
        atr: { id: "atr-2", locIndex: "a012", locationKey: "atr:a012", lat: 40.005, lng: -104.8 },
        south: { id: "011", lat: 40.0, lng: -104.8 },
        labels: { "010": "010", "atr-2": "a012", "011": "011" },
      },
    ];
    for (const { north, atr, south, labels } of cases) {
      const built = buildGlobalViewLayout({
        pins: [north, atr, south],
        labels,
        corridorPairs: [
          { a: north, b: atr, key: `${north.id}|${atr.id}`, approachA: "south", approachB: "north" },
          { a: atr, b: south, key: `${atr.id}|${south.id}`, approachA: "south", approachB: "north" },
          { a: north, b: south, key: `${north.id}|${south.id}`, approachA: "south", approachB: "north" },
        ],
      });
      const pairCodes = (link) => (
        [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|")
      );
      const tmcLink = built.links.find((link) => pairCodes(link) === `${labels[north.id]}|${labels[south.id]}`.split("|").sort().join("|"));
      const atrLink = built.links.find((link) => pairCodes(link).includes(labels[atr.id]) && pairCodes(link).includes(labels[north.id]));
      const withoutTmc = applyGlobalViewEdits(built, { removedKeys: [tmcLink.key] });
      expect(globalViewLinkConnectionRole(atrLink, withoutTmc.cells, withoutTmc.links)).toBe("atr");
      const northCell = withoutTmc.cells.find((cell) => cell.code === labels[north.id]);
      const southCell = withoutTmc.cells.find((cell) => cell.code === labels[south.id]);
      const northSide = atrLink.aCellKey === northCell.key ? atrLink.sideA : atrLink.sideB;
      const southAtr = withoutTmc.links.find((link) => pairCodes(link).includes(labels[atr.id]) && pairCodes(link).includes(labels[south.id]));
      const southSide = southAtr.aCellKey === southCell.key ? southAtr.sideA : southAtr.sideB;
      expect(globalViewDualCorridorAllowsVacantDot(northCell, northSide, withoutTmc.cells, withoutTmc.links)).toBe(true);
      expect(globalViewDualCorridorAllowsVacantDot(southCell, southSide, withoutTmc.cells, withoutTmc.links)).toBe(true);
      const dotSides = (cell) => globalViewVacantLegDots(withoutTmc.cells, withoutTmc.links)
        .filter((dot) => dot.cellKey === cell.key)
        .map((dot) => dot.side);
      expect(dotSides(northCell)).toContain(northSide);
      expect(dotSides(southCell)).toContain(southSide);
    }
  });

  it("does not label a lone TMC–TMC when no ATR sits between them", () => {
    const west = { key: "w", code: "010", row: 0, col: 0 };
    const east = { key: "e", code: "011", row: 0, col: 1 };
    const link = {
      key: "h-w-e",
      direction: "h",
      aCellKey: "w",
      bCellKey: "e",
      sideA: "east",
      sideB: "west",
    };
    expect(globalViewLinkHoverTitle(link, [west, east], [link])).toBe("");
  });

  it("does not draw a T-junction chord from a side-street TMC to an ATR", () => {
    const west = { id: "010", locIndex: "010", lat: 34.070, lng: -118.030 };
    const east = { id: "011", locIndex: "011", lat: 34.070, lng: -118.020 };
    const atr = { id: "atr-5", locIndex: "a005", locationKey: "atr:a005", lat: 34.069, lng: -118.020 };
    const built = buildGlobalViewLayout({
      pins: [west, east, atr],
      labels: { "010": "010", "011": "011", "atr-5": "a005" },
      corridorPairs: [
        { a: west, b: east, key: "010|011", approachA: "east", approachB: "west" },
        { a: east, b: atr, key: "011|atr-5", approachA: "south", approachB: "north" },
        { a: west, b: atr, key: "010|atr-5", approachA: "south", approachB: "west" },
      ],
    });
    const pairCodes = globalViewDrawnLinks(built.links).map((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|")
    )).sort();
    expect(pairCodes).toEqual(["010|011", "011|a005"]);
  });

  it("opens extra gutter when an ATR sits against a TMC", () => {
    const cells = [
      { key: "004", pinId: "004", code: "004", row: 0, col: 0 },
      { key: "atr", pinId: "atr", code: "a001", row: 1, col: 0 },
      { key: "015", pinId: "015", code: "015", row: 2, col: 0 },
    ];
    expect(globalViewGutterY([], { minGap: 88, cells })).toBe(88 + ATR_PACK_GUTTER_PX);
    expect(globalViewGutterY([], { minGap: 88 })).toBe(88);
  });

  it("opens more gutter when a spanning TMC chip would sit in a packed ATR–TMC gap", () => {
    const cells = [
      { key: "016", code: "016", row: 0, col: 0 },
      { key: "a003", code: "a003", row: 1, col: 0 },
      { key: "009", code: "009", row: 2, col: 0 },
    ];
    const spanning = {
      direction: "v",
      aCode: "016",
      bCode: "009",
      sideA: "south",
      sideB: "north",
      aCell: cells[0],
      bCell: cells[2],
      comparisons: [{ bound: "NB", text: "2% | +1 | -2%" }],
    };
    const packed = 88 + ATR_PACK_GUTTER_PX;
    expect(globalViewGutterY([spanning], { minGap: 88, cells })).toBeGreaterThan(packed);
  });

  it("keeps 015–016 on one corridor when an ATR turn would otherwise pull 016 off", () => {
    const loc015 = { id: "015", locIndex: "015", lat: 34.070, lng: -118.040 };
    const loc016 = { id: "016", locIndex: "016", lat: 34.070, lng: -118.030 };
    const loc009 = { id: "009", locIndex: "009", lat: 34.060, lng: -118.030 };
    const a003 = { id: "atr-3", locIndex: "a003", locationKey: "atr:a003", lat: 34.065, lng: -118.032 };
    const pair = (a, b, approachA, approachB) => ({ a, b, key: `${a.id}|${b.id}`, approachA, approachB });
    const built = buildGlobalViewLayout({
      pins: [loc015, loc016, loc009, a003],
      labels: { "015": "015", "016": "016", "009": "009", "atr-3": "a003" },
      corridorPairs: [
        pair(loc015, loc016, "east", "west"),
        pair(loc016, loc009, "south", "north"),
        pair(a003, loc009, "south", "north"),
        pair(a003, loc016, "east", "south"),
      ],
    });
    const at = (code) => built.cells.find((cell) => cell.code === code);
    const drawn = globalViewDrawnLinks(built.links).map((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|")
    ));
    expect(drawn).toContain("015|016");
    expect(at("015").row).toBe(at("016").row);
  });

  it("still draws 015–016 when ATR packing seats a parallel TMC on that row", () => {
    const loc004 = { id: "004", locIndex: "004", lat: 34.080, lng: -118.040 };
    const a001 = { id: "atr-1", locIndex: "a001", locationKey: "atr:a001", lat: 34.075, lng: -118.040 };
    const loc015 = { id: "015", locIndex: "015", lat: 34.070, lng: -118.040 };
    const loc005 = { id: "005", locIndex: "005", lat: 34.080, lng: -118.035 };
    const a002 = { id: "atr-2", locIndex: "a002", locationKey: "atr:a002", lat: 34.075, lng: -118.035 };
    const loc017 = { id: "017", locIndex: "017", lat: 34.070, lng: -118.035 };
    const loc016 = { id: "016", locIndex: "016", lat: 34.070, lng: -118.030 };
    const a003 = { id: "atr-3", locIndex: "a003", locationKey: "atr:a003", lat: 34.065, lng: -118.030 };
    const loc009 = { id: "009", locIndex: "009", lat: 34.060, lng: -118.030 };
    const pair = (a, b, approachA, approachB) => ({ a, b, key: `${a.id}|${b.id}`, approachA, approachB });
    const built = buildGlobalViewLayout({
      pins: [loc004, a001, loc015, loc005, a002, loc017, loc016, a003, loc009],
      labels: {
        "004": "004",
        "015": "015",
        "005": "005",
        "017": "017",
        "016": "016",
        "009": "009",
        "atr-1": "a001",
        "atr-2": "a002",
        "atr-3": "a003",
      },
      corridorPairs: [
        pair(loc004, a001, "south", "north"),
        pair(a001, loc015, "south", "north"),
        pair(loc004, loc015, "south", "north"),
        pair(loc005, a002, "south", "north"),
        pair(a002, loc017, "south", "north"),
        pair(loc005, loc017, "south", "north"),
        pair(loc015, loc016, "east", "west"),
        pair(loc016, loc009, "south", "north"),
        pair(a003, loc009, "south", "north"),
        pair(a003, loc016, "east", "south"),
      ],
    });
    const drawn = globalViewDrawnLinks(built.links).map((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|")
    ));
    expect(drawn).toContain("015|016");
    const pair015016 = globalViewDrawnLinks(built.links).filter((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|") === "015|016"
    ));
    expect(globalViewLinkSegments(built.cells, pair015016)).toHaveLength(1);
  });

  it("keeps a packed TMC–TMC corridor on another loc set, not only 015–016", () => {
    const north = { id: "032", locIndex: "032", lat: 34.080, lng: -118.040 };
    const atr = { id: "atr-9", locIndex: "a009", locationKey: "atr:a009", lat: 34.075, lng: -118.040 };
    const west = { id: "033", locIndex: "033", lat: 34.070, lng: -118.040 };
    const east = { id: "041", locIndex: "041", lat: 34.070, lng: -118.030 };
    const midAtr = { id: "atr-8", locIndex: "a008", locationKey: "atr:a008", lat: 34.065, lng: -118.030 };
    const south = { id: "042", locIndex: "042", lat: 34.060, lng: -118.030 };
    const pair = (a, b, approachA, approachB) => ({ a, b, key: `${a.id}|${b.id}`, approachA, approachB });
    const built = buildGlobalViewLayout({
      pins: [north, atr, west, east, midAtr, south],
      labels: {
        "032": "032",
        "033": "033",
        "041": "041",
        "042": "042",
        "atr-9": "a009",
        "atr-8": "a008",
      },
      corridorPairs: [
        pair(north, atr, "south", "north"),
        pair(atr, west, "south", "north"),
        pair(north, west, "south", "north"),
        pair(west, east, "east", "west"),
        pair(east, south, "south", "north"),
        pair(midAtr, south, "south", "north"),
        pair(midAtr, east, "east", "south"),
      ],
    });
    const drawn = globalViewDrawnLinks(built.links).map((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|")
    ));
    expect(drawn).toContain("033|041");
  });

  it("rebuilds when a saved ATR sheet is missing TMC locs added later", () => {
    const north = { id: "032", locIndex: "032", lat: 34.080, lng: -118.040 };
    const atr = { id: "atr-9", locIndex: "a009", locationKey: "atr:a009", lat: 34.075, lng: -118.040 };
    const west = { id: "033", locIndex: "033", lat: 34.070, lng: -118.040 };
    const east = { id: "041", locIndex: "041", lat: 34.070, lng: -118.030 };
    const midAtr = { id: "atr-8", locIndex: "a008", locationKey: "atr:a008", lat: 34.065, lng: -118.030 };
    const south = { id: "042", locIndex: "042", lat: 34.060, lng: -118.030 };
    const pair = (a, b, approachA, approachB) => ({ a, b, key: `${a.id}|${b.id}`, approachA, approachB });
    const labels = {
      "032": "032",
      "033": "033",
      "041": "041",
      "042": "042",
      "atr-9": "a009",
      "atr-8": "a008",
    };
    const atrOnly = buildGlobalViewLayout({
      pins: [north, atr, west],
      labels,
      corridorPairs: [
        pair(north, atr, "south", "north"),
        pair(atr, west, "south", "north"),
        pair(north, west, "south", "north"),
      ],
    });
    const mixedPairs = [
      pair(north, atr, "south", "north"),
      pair(atr, west, "south", "north"),
      pair(north, west, "south", "north"),
      pair(west, east, "east", "west"),
      pair(east, south, "south", "north"),
      pair(midAtr, south, "south", "north"),
      pair(midAtr, east, "east", "south"),
    ];
    const mixed = buildGlobalViewLayout({
      pins: [north, atr, west, east, midAtr, south],
      labels,
      corridorPairs: mixedPairs,
      cellPositions: snapshotGlobalViewLayout(atrOnly),
    });
    const at = (code) => mixed.cells.find((cell) => cell.code === code);
    const drawn = globalViewDrawnLinks(mixed.links).map((link) => (
      [mixed.codeByPinId[link.aCellKey], mixed.codeByPinId[link.bCellKey]].sort().join("|")
    ));
    expect(drawn).toContain("033|041");
    expect(at("033").row).toBe(at("041").row);
    const edits = globalViewEditsFromSavedLinks(mixed, snapshotGlobalViewLayout(atrOnly).links);
    expect(edits.removedKeys.some((key) => {
      const link = mixed.links.find((item) => item.key === key);
      if (!link) return false;
      return [mixed.codeByPinId[link.aCellKey], mixed.codeByPinId[link.bCellKey]].sort().join("|") === "033|041";
    })).toBe(false);
  });

  it("rebuilds when a saved mixed sheet would hide a TMC–TMC corridor", () => {
    const north = { id: "032", locIndex: "032", lat: 34.080, lng: -118.040 };
    const atr = { id: "atr-9", locIndex: "a009", locationKey: "atr:a009", lat: 34.075, lng: -118.040 };
    const west = { id: "033", locIndex: "033", lat: 34.070, lng: -118.040 };
    const east = { id: "041", locIndex: "041", lat: 34.070, lng: -118.030 };
    const midAtr = { id: "atr-8", locIndex: "a008", locationKey: "atr:a008", lat: 34.065, lng: -118.030 };
    const south = { id: "042", locIndex: "042", lat: 34.060, lng: -118.030 };
    const pair = (a, b, approachA, approachB) => ({ a, b, key: `${a.id}|${b.id}`, approachA, approachB });
    const labels = {
      "032": "032",
      "033": "033",
      "041": "041",
      "042": "042",
      "atr-9": "a009",
      "atr-8": "a008",
    };
    const mixedPairs = [
      pair(north, atr, "south", "north"),
      pair(atr, west, "south", "north"),
      pair(north, west, "south", "north"),
      pair(west, east, "east", "west"),
      pair(east, south, "south", "north"),
      pair(midAtr, south, "south", "north"),
      pair(midAtr, east, "east", "south"),
    ];
    const auto = buildGlobalViewLayout({
      pins: [north, atr, west, east, midAtr, south],
      labels,
      corridorPairs: mixedPairs,
    });
    const snap = snapshotGlobalViewLayout(auto);
    const parked041 = {
      ...(snap.cells["041"] || { row: 0, col: 0 }),
      row: (snap.cells["041"]?.row || 0) + 4,
    };
    const stale = {
      cells: { ...snap.cells, "041": parked041 },
      links: (snap.links || []).filter((row) => [row.a, row.b].sort().join("|") !== "033|041"),
    };
    const rebuilt = buildGlobalViewLayout({
      pins: [north, atr, west, east, midAtr, south],
      labels,
      corridorPairs: mixedPairs,
      cellPositions: stale,
    });
    const drawn = globalViewDrawnLinks(rebuilt.links).map((link) => (
      [rebuilt.codeByPinId[link.aCellKey], rebuilt.codeByPinId[link.bCellKey]].sort().join("|")
    ));
    expect(drawn).toContain("033|041");
    const edits = globalViewEditsFromSavedLinks(rebuilt, stale.links);
    expect(edits.removedKeys.some((key) => {
      const link = rebuilt.links.find((item) => item.key === key);
      if (!link) return false;
      return [rebuilt.codeByPinId[link.aCellKey], rebuilt.codeByPinId[link.bCellKey]].sort().join("|") === "033|041";
    })).toBe(false);
  });

  it("routes 015–016 around the sheet when packing leaves them off-axis", () => {
    const cells = [
      { key: "015", code: "015", row: 2, col: 0 },
      { key: "016", code: "016", row: 0, col: 2 },
      { key: "017", code: "017", row: 2, col: 1 },
    ];
    const links = [{
      key: "h-015-016",
      direction: "h",
      aCellKey: "015",
      bCellKey: "016",
      aCode: "015",
      bCode: "016",
      sideA: "east",
      sideB: "west",
      adjacent: false,
      aligned: false,
      detour: true,
    }];
    expect(globalViewDrawnLinks(links).map((link) => link.key)).toEqual(["h-015-016"]);
    const [line] = globalViewLinkSegments(cells, links);
    expect(line).toBeTruthy();
    expect((line.points || []).length).toBeGreaterThan(2);
  });

  it("does not draw a004–a005 when each ATR belongs to its own TMC", () => {
    const west = { id: "010", locIndex: "010", lat: 34.070, lng: -118.030 };
    const east = { id: "011", locIndex: "011", lat: 34.070, lng: -118.020 };
    const a004 = { id: "atr-4", locIndex: "a004", locationKey: "atr:a004", lat: 34.071, lng: -118.030 };
    const a005 = { id: "atr-5", locIndex: "a005", locationKey: "atr:a005", lat: 34.069, lng: -118.020 };
    const built = buildGlobalViewLayout({
      pins: [west, east, a004, a005],
      labels: { "010": "010", "011": "011", "atr-4": "a004", "atr-5": "a005" },
      corridorPairs: [
        { a: west, b: east, key: "010|011", approachA: "east", approachB: "west" },
        { a: west, b: a004, key: "010|atr-4", approachA: "north", approachB: "south" },
        { a: east, b: a005, key: "011|atr-5", approachA: "south", approachB: "north" },
        { a: a004, b: a005, key: "atr-4|atr-5", approachA: "east", approachB: "west" },
      ],
    });
    const pairCodes = globalViewDrawnLinks(built.links).map((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|")
    )).sort();
    expect(pairCodes).toEqual(["010|011", "010|a004", "011|a005"]);
  });

  it("draws 007–a006 and keeps a006 beside 012", () => {
    const loc007 = { id: "007", locIndex: "007", lat: 40.000383, lng: -104.837322 };
    const loc006 = { id: "006", locIndex: "006", lat: 40.000400, lng: -104.856000 };
    const loc012 = { id: "012", locIndex: "012", lat: 39.986951, lng: -104.837384 };
    const loc011 = { id: "011", locIndex: "011", lat: 39.987241, lng: -104.844851 };
    const a006 = {
      id: "atr-6",
      locIndex: "a006",
      locationKey: "atr:a006",
      lat: 39.987807,
      lng: -104.837376,
    };
    const pair = (a, b, approachA, approachB) => ({ a, b, key: `${a.id}|${b.id}`, approachA, approachB });
    const built = buildGlobalViewLayout({
      pins: [loc007, loc006, loc012, loc011, a006],
      labels: { "007": "007", "006": "006", "012": "012", "011": "011", "atr-6": "a006" },
      corridorPairs: [
        pair(loc007, loc012, "south", "north"),
        pair(loc012, a006, "north", "south"),
        pair(loc006, loc007, "east", "west"),
        pair(loc011, loc012, "east", "west"),
      ],
    });
    const at = (code) => built.cells.find((cell) => cell.code === code);
    const drawn = globalViewDrawnLinks(built.links).map((link) => (
      [built.codeByPinId[link.aCellKey], built.codeByPinId[link.bCellKey]].sort().join("|")
    ));
    expect(drawn).toContain("007|a006");
    expect(drawn).toContain("012|a006");
    expect(at("012").row - at("a006").row).toBe(1);
    expect(at("a006").col).toBe(at("012").col);
    expect(at("007").col).toBe(at("a006").col);
  });

  it("keeps an ATR beside the near TMC instead of the far TMC on its column", () => {
    // a004 is 50 m north of 010 and 1.6 km south of 018. Only 018 links to it,
    // yet it must stay next to 010 rather than slide up under 018.
    const positions = new Map([
      ["018", { row: 0, col: 0 }],
      ["a004", { row: 3, col: 0 }],
      ["010", { row: 5, col: 0 }],
    ]);
    const edges = [{ a: "018", b: "a004", dir: "v" }];
    const located = new Map([
      ["018", { x: 0, y: -34.015 }],
      ["a004", { x: 0, y: -34.0005 }],
      ["010", { x: 0, y: -34.0 }],
    ]);
    located.get("a004").atr = true;
    closeSharedAxisGaps(positions, edges, located);
    expect(positions.get("a004")).toEqual({ row: 4, col: 0 });

    const tmc = new Map([["018", { x: 0, y: -34.015 }], ["x", { x: 0, y: -34.0005 }], ["010", { x: 0, y: -34 }]]);
    const loose = new Map([["018", { row: 0, col: 0 }], ["x", { row: 3, col: 0 }], ["010", { row: 5, col: 0 }]]);
    closeSharedAxisGaps(loose, [{ a: "018", b: "x", dir: "v" }], tmc);
    expect(loose.get("x")).toEqual({ row: 1, col: 0 });
  });

  it("keeps an east TMC on the east-west row at a crossroads ATR", () => {
    const loc009 = { id: "009", lat: 34.071, lng: -118.045 };
    const loc010 = { id: "010", lat: 34.070, lng: -118.030 };
    const loc011 = { id: "011", lat: 34.071, lng: -118.015 };
    const loc018 = { id: "018", lat: 34.082, lng: -118.030 };
    const a004 = { id: "atr-4", locIndex: "a004", locationKey: "atr:a004", lat: 34.071, lng: -118.030 };
    const pair = (a, b, approachA, approachB) => ({
      a, b, key: `${a.id}|${b.id}`, approachA, approachB,
    });
    const built = buildGlobalViewLayout({
      pins: [loc009, loc010, loc011, loc018, a004],
      labels: { "009": "009", "010": "010", "011": "011", "018": "018", "atr-4": "a004" },
      corridorPairs: [
        pair(loc009, loc010, "east", "west"),
        pair(loc010, loc011, "east", "west"),
        pair(loc010, loc018, "north", "south"),
        pair(loc010, a004, "north", "south"),
        pair(loc009, a004, "east", "west"),
        pair(loc011, a004, "west", "east"),
        pair(loc018, a004, "south", "north"),
      ],
    });
    const at = (code) => built.cells.find((cell) => cell.code === code);
    expect(at("011").row).toBe(at("009").row);
    expect(at("011").col).toBeGreaterThan(at("010").col);
    expect(at("018").col).toBe(at("010").col);
    expect(at("018").row).toBeLessThan(at("010").row);
  });

  it("indexes the loc codes both ways for the editable blocks", () => {
    expect(layout.codeByPinId["pin-a"]).toBe("001");
    expect(layout.pinIdByCode["004"]).toBe("pin-d");
    expect(layout.links.every((link) => typeof link.adjacent === "boolean")).toBe(true);
  });

  it("orders a connection by the leg it leaves, not by longitude", () => {
    // 003 sits east of 001 on the map, but the corridor leaves 001 westward,
    // which is the leg the grid view draws once the schematic is rotated.
    const rotated = buildGlobalViewLayout({
      pins: [pinA, pinC],
      labels,
      corridorPairs: [{ a: pinA, b: pinC, key: "pin-a|pin-c", approachA: "west", approachB: "east" }],
    });
    expect(rotated.links).toHaveLength(1);
    expect(rotated.links[0].direction).toBe("h");
    expect(rotated.links[0].aCellKey).toBe("pin-c");
    expect(rotated.links[0].bCellKey).toBe("pin-a");
  });

  it("stands a diagonal street network upright instead of stepping it", () => {
    // Four locations on a grid rotated 45°: two north/south streets crossed by
    // two east/west ones. Upright they must land on two rows and two columns.
    const nw = { id: "nw", lat: 34.000, lng: -118.000 };
    const ne = { id: "ne", lat: 34.010, lng: -117.988 };
    const sw = { id: "sw", lat: 33.990, lng: -117.988 };
    const se = { id: "se", lat: 34.000, lng: -117.976 };
    const placed = buildGlobalViewLayout({
      pins: [nw, ne, sw, se],
      labels: { nw: "001", ne: "002", sw: "003", se: "004" },
      corridorPairs: [
        { a: nw, b: ne, key: "nw|ne", approachA: "east", approachB: "west" },
        { a: sw, b: se, key: "sw|se", approachA: "east", approachB: "west" },
        { a: nw, b: sw, key: "nw|sw", approachA: "south", approachB: "north" },
        { a: ne, b: se, key: "ne|se", approachA: "south", approachB: "north" },
      ],
    });
    const at = (code) => placed.cells.find((cell) => cell.code === code);
    expect(new Set(placed.cells.map((cell) => cell.row)).size).toBe(2);
    expect(new Set(placed.cells.map((cell) => cell.col)).size).toBe(2);
    expect(at("001").row).toBe(at("002").row);
    expect(at("003").row).toBe(at("004").row);
    expect(at("001").col).toBe(at("003").col);
    expect(at("002").col).toBe(at("004").col);
    expect(placed.links.every((link) => link.adjacent)).toBe(true);
  });

  it("straightens each town on its own and packs them, instead of one angle for all", () => {
    // A project spread over two towns whose streets run at different angles,
    // plus locations nobody connects to. One shared tilt left most streets
    // crooked and every lone location claimed a whole row and column, which
    // spread the sheet out and broke connections that were fine on their own.
    const rotate = (lat, lng, deg, aboutLat, aboutLng) => {
      const rad = (deg * Math.PI) / 180;
      const dx = lng - aboutLng;
      const dy = lat - aboutLat;
      return {
        lat: aboutLat + dx * Math.sin(rad) + dy * Math.cos(rad),
        lng: aboutLng + dx * Math.cos(rad) - dy * Math.sin(rad),
      };
    };
    const town = (prefix, aboutLat, aboutLng, deg) => {
      const step = 0.01;
      const corners = [[0, 0], [0, 1], [1, 0], [1, 1]];
      return corners.map(([r, c], i) => ({
        id: `${prefix}${i}`,
        ...rotate(aboutLat - r * step, aboutLng + c * step, deg, aboutLat, aboutLng),
      }));
    };
    // El Monte tilts one way, Los Nietos the other, and they sit far apart.
    const [a0, a1, a2, a3] = town("a", 34.07, -118.03, 20);
    const [b0, b1, b2, b3] = town("b", 33.96, -118.09, -40);
    const lone = [
      { id: "x0", lat: 34.02, lng: -117.9 },
      { id: "x1", lat: 33.99, lng: -118.15 },
      { id: "x2", lat: 34.11, lng: -118.001 },
    ];
    const pins = [a0, a1, a2, a3, b0, b1, b2, b3, ...lone];
    const labels = {};
    pins.forEach((pin, i) => { labels[pin.id] = String(i + 1).padStart(3, "0"); });
    const grid = (p0, p1, p2, p3) => [
      { a: p0, b: p1, key: `${p0.id}|${p1.id}`, approachA: "east", approachB: "west" },
      { a: p2, b: p3, key: `${p2.id}|${p3.id}`, approachA: "east", approachB: "west" },
      { a: p0, b: p2, key: `${p0.id}|${p2.id}`, approachA: "south", approachB: "north" },
      { a: p1, b: p3, key: `${p1.id}|${p3.id}`, approachA: "south", approachB: "north" },
    ];
    const placed = buildGlobalViewLayout({
      pins,
      labels,
      corridorPairs: [...grid(a0, a1, a2, a3), ...grid(b0, b1, b2, b3)],
    });

    // Every connection still reads along its axis, in both towns at once.
    const cellOf = (key) => placed.cells.find((cell) => cell.key === key);
    expect(placed.links).toHaveLength(8);
    for (const link of placed.links) {
      const from = cellOf(link.aCellKey);
      const to = cellOf(link.bCellKey);
      if (link.direction === "h") expect(from.row).toBe(to.row);
      else expect(from.col).toBe(to.col);
      expect(link.adjacent).toBe(true);
    }

    // Eleven locations used to need a lattice of well over a hundred blocks.
    const rows = Math.max(...placed.cells.map((cell) => cell.row)) + 1;
    const cols = Math.max(...placed.cells.map((cell) => cell.col)) + 1;
    expect(rows * cols).toBeLessThanOrEqual(30);
    expect(new Set(placed.cells.map((cell) => `${cell.row}|${cell.col}`)).size).toBe(pins.length);
  });

  it("pushes two close streets apart instead of knocking a location off its line", () => {
    // 004 sits almost directly under 003, so both columns used to collapse onto
    // one index. The loser was then nudged sideways and its WB/EB partner ended
    // up on another row — the connection read as wrong even though it was right.
    const loc001 = { id: "l1", lat: 34.02, lng: -118.0 };
    const loc002 = { id: "l2", lat: 34.02, lng: -117.99 };
    const loc003 = { id: "l3", lat: 34.01, lng: -118.0 };
    const loc004 = { id: "l4", lat: 34.01, lng: -117.99999 };
    const placed = buildGlobalViewLayout({
      pins: [loc001, loc002, loc003, loc004],
      labels: { l1: "001", l2: "002", l3: "003", l4: "004" },
      corridorPairs: [
        { a: loc001, b: loc002, key: "l1|l2", approachA: "east", approachB: "west" },
        { a: loc001, b: loc003, key: "l1|l3", approachA: "south", approachB: "north" },
        { a: loc003, b: loc004, key: "l3|l4", approachA: "east", approachB: "west" },
      ],
    });
    const at = (code) => placed.cells.find((cell) => cell.code === code);
    expect(at("001").row).toBe(at("002").row);
    expect(at("003").row).toBe(at("004").row);
    expect(at("001").col).toBe(at("003").col);
    expect(at("003").col).toBeLessThan(at("004").col);
    const slots = new Set(placed.cells.map((cell) => `${cell.row}|${cell.col}`));
    expect(slots.size).toBe(4);
  });

  it("keeps both connections when one location has two partners on one side", () => {
    const crowded = buildGlobalViewLayout({
      pins: [pinA, pinB, pinC],
      labels,
      corridorPairs: [
        { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west" },
        { a: pinA, b: pinC, key: "pin-a|pin-c", approachA: "east", approachB: "west" },
      ],
    });
    expect(crowded.links.map((link) => link.key)).toEqual(["h-pin-a-pin-b", "h-pin-a-pin-c"]);
    const at = (code) => crowded.cells.find((cell) => cell.code === code);
    // Both partners stay east of 001 and keep distinct slots.
    expect(at("002").row).toBe(at("001").row);
    expect(at("003").row).toBe(at("001").row);
    expect(at("002").col).toBeGreaterThan(at("001").col);
    expect(at("003").col).toBeGreaterThan(at("001").col);
    expect(at("002").col).not.toBe(at("003").col);
    expect(crowded.links.every((link) => typeof link.adjacent === "boolean")).toBe(true);
  });
});

describe("schematic edits", () => {
  const west = { key: "a", pinId: "a", code: "001", row: 0, col: 0 };
  const east = { key: "b", pinId: "b", code: "002", row: 0, col: 1 };
  const south = { key: "c", pinId: "c", code: "003", row: 1, col: 0 };
  const layout = {
    cells: [west, east, south],
    links: [
      { key: "h-a-b", direction: "h", aCellKey: "a", bCellKey: "b", adjacent: true, street: "" },
    ],
    codeByPinId: { a: "001", b: "002", c: "003" },
    pinIdByCode: { "001": "a", "002": "b", "003": "c" },
    rowCount: 2,
    colCount: 2,
  };

  it("unlinks a pair without moving the blocks", () => {
    const next = applyGlobalViewEdits(layout, { removedKeys: ["h-a-b"] });
    expect(next.links).toEqual([]);
    expect(next.cells.map((cell) => `${cell.key}:${cell.row},${cell.col}`))
      .toEqual(["a:0,0", "b:0,1", "c:1,0"]);
  });

  it("moves a block onto an empty slot and swaps when the slot is taken", () => {
    const moved = dropGlobalViewCell(layout.cells, "c", 0, 2);
    expect(moved.find((cell) => cell.key === "c")).toEqual(expect.objectContaining({ row: 0, col: 2 }));
    const swapped = dropGlobalViewCell(layout.cells, "a", 0, 1);
    expect(swapped.find((cell) => cell.key === "a")).toEqual(expect.objectContaining({ row: 0, col: 1 }));
    expect(swapped.find((cell) => cell.key === "b")).toEqual(expect.objectContaining({ row: 0, col: 0 }));
  });

  it("grows the drop window far past the current cluster", () => {
    const tight = globalViewDropRect(layout.cells, 1);
    const wide = globalViewDropRect(layout.cells, 8);
    expect(tight.maxCol - tight.minCol).toBeLessThan(wide.maxCol - wide.minCol);
    expect(tight.maxRow - tight.minRow).toBeLessThan(wide.maxRow - wide.minRow);
    expect(wide.maxCol).toBeGreaterThanOrEqual(layout.cells[1].col + 8);
    expect(wide.minCol).toBeLessThan(0);
    expect(wide.minRow).toBeLessThan(0);
    const shifted = shiftSchematicCells(layout.cells, wide.minRow, wide.minCol);
    expect(Math.min(...shifted.map((cell) => cell.col))).toBe(-wide.minCol);
    expect(Math.min(...shifted.map((cell) => cell.row))).toBe(-wide.minRow);
  });

  it("saves and restores schematic slots by loc code, not pin id", () => {
    expect(sanitizeGlobalViewCellPositions({
      "1": { row: 4, col: 2 },
      bad: { row: 1.5, col: 0 },
      "002": null,
    })).toEqual({ "001": { row: 4, col: 2 } });
    expect(snapshotGlobalViewCellPositions(layout.cells)).toEqual({
      "001": { row: 0, col: 0 },
      "002": { row: 0, col: 1 },
      "003": { row: 1, col: 0 },
    });
    const rebound = applyGlobalViewCellPositions(
      [
        { key: "uuid-a", pinId: "uuid-a", code: "001", row: 0, col: 0 },
        { key: "uuid-b", pinId: "uuid-b", code: "002", row: 0, col: 1 },
      ],
      { "001": { row: 4, col: 2 } },
    );
    expect(rebound.find((cell) => cell.code === "001")).toEqual(expect.objectContaining({
      key: "uuid-a",
      row: 4,
      col: 2,
    }));
    expect(rebound.find((cell) => cell.code === "002")).toEqual(expect.objectContaining({ row: 0, col: 1 }));
  });

  it("saves dash legs so a reopen keeps the L instead of the auto neighbor", () => {
    expect(sanitizeGlobalViewLayout({ "001": { row: 0, col: 0 } })).toEqual({
      cells: { "001": { row: 0, col: 0 } },
      links: [],
    });
    const wrapped = sanitizeGlobalViewLayout({
      cells: {
        "005": { row: 0, col: 0 },
        "006": { row: 1, col: 0 },
        "001": { row: 1, col: 1 },
      },
      links: [
        { a: "005", b: "006", fromSide: "south", toSide: "north" },
        { a: "005", b: "001", fromSide: "north", toSide: "west" },
      ],
    });
    expect(sanitizeGlobalViewCellPositions(wrapped)).toEqual(wrapped.cells);
    expect(wrapped.links).toEqual([
      { a: "005", b: "006", fromSide: "south", toSide: "north" },
      { a: "005", b: "001", fromSide: "north", toSide: "west" },
    ]);
    const loc005 = { id: "p5", lat: 34.072, lng: -118.02 };
    const loc006 = { id: "p6", lat: 34.07, lng: -118.02 };
    const loc001 = { id: "p1", lat: 34.07, lng: -118.018 };
    const names = { p5: "005", p6: "006", p1: "001" };
    const autoLayout = buildGlobalViewLayout({
      pins: [loc005, loc006, loc001],
      labels: names,
      corridorPairs: [
        { a: loc005, b: loc006, key: "p5|p6", approachA: "south", approachB: "north" },
        { a: loc006, b: loc001, key: "p6|p1", approachA: "east", approachB: "west" },
      ],
      cellPositions: wrapped.cells,
    });
    const edits = globalViewEditsFromSavedLinks(autoLayout, wrapped.links);
    const restored = applyGlobalViewEdits(autoLayout, {
      cells: autoLayout.cells,
      removedKeys: edits.removedKeys,
      added: edits.added,
    });
    const pairCodes = (link) => {
      const a = restored.cells.find((cell) => cell.key === link.aCellKey)?.code;
      const b = restored.cells.find((cell) => cell.key === link.bCellKey)?.code;
      return [a, b].sort().join("|");
    };
    const drawn = globalViewDrawnLinks(restored.links);
    expect(drawn.map(pairCodes)).toEqual(expect.arrayContaining(["001|005", "005|006"]));
    expect(drawn.map(pairCodes)).not.toContain("001|006");
    const turn = drawn.find((link) => pairCodes(link) === "001|005");
    expect(new Set([turn.sideA, turn.sideB])).toEqual(new Set(["north", "west"]));
    expect(snapshotGlobalViewLayout(restored).links.some((row) => locPair(row) === "001|005")).toBe(true);
  });

  it("draws a same-road pair the saved sheet never stored", () => {
    const cells = [
      { key: "p9", pinId: "p9", code: "009", row: 4, col: 0 },
      { key: "p10", pinId: "p10", code: "010", row: 2, col: 3 },
      { key: "p11", pinId: "p11", code: "011", row: 2, col: 4 },
    ];
    const layout = {
      cells,
      codeByPinId: { p9: "009", p10: "010", p11: "011" },
      pinIdByCode: { "009": "p9", "010": "p10", "011": "p11" },
      links: [
        {
          key: "h-p9-p10",
          direction: "h",
          aCellKey: "p9",
          bCellKey: "p10",
          sideA: "east",
          sideB: "west",
          aligned: false,
        },
        {
          key: "h-p10-p11",
          direction: "h",
          aCellKey: "p10",
          bCellKey: "p11",
          sideA: "east",
          sideB: "west",
          aligned: true,
        },
      ],
    };
    const saved = [
      { a: "010", b: "011", fromSide: "east", toSide: "west" },
    ];
    const edits = globalViewEditsFromSavedLinks(layout, saved);
    expect(edits.removedKeys).not.toContain("h-p9-p10");
    const restored = applyGlobalViewEdits(layout, {
      cells,
      removedKeys: edits.removedKeys,
      added: edits.added,
    });
    const seated = seatNewStraightCorridors(restored, saved);
    const pairCodes = (link) => {
      const a = seated.cells.find((cell) => cell.key === link.aCellKey)?.code;
      const b = seated.cells.find((cell) => cell.key === link.bCellKey)?.code;
      return [a, b].sort().join("|");
    };
    expect(globalViewDrawnLinks(seated.links).map(pairCodes)).toContain("009|010");
    const loc009 = seated.cells.find((cell) => cell.code === "009");
    const loc010 = seated.cells.find((cell) => cell.code === "010");
    const loc011 = seated.cells.find((cell) => cell.code === "011");
    expect(loc009.row).toBe(loc010.row);
    expect(loc010.row).toBe(loc011.row);
  });

  function locPair(row) {
    return [row.a, row.b].sort().join("|");
  }

  it("connects two aligned blocks or a diagonal turn", () => {
    const bare = { ...layout, links: [] };
    const joined = applyGlobalViewEdits(bare, { added: [{ aCellKey: "a", bCellKey: "c" }] });
    expect(joined.links).toHaveLength(1);
    expect(joined.links[0]).toMatchObject({
      direction: "v",
      aCellKey: "a",
      bCellKey: "c",
      sideA: "south",
      sideB: "north",
      adjacent: true,
    });
    expect(makeGlobalViewLink(layout.cells, "b", "c")).toMatchObject({
      aCellKey: "c",
      bCellKey: "b",
      sideA: "north",
      sideB: "west",
      adjacent: true,
    });
    const turned = applyGlobalViewEdits(bare, { added: [{ aCellKey: "b", bCellKey: "c" }] });
    expect(turned.links[0]).toMatchObject({
      aCellKey: "c",
      bCellKey: "b",
      sideA: "north",
      sideB: "west",
      adjacent: true,
    });
  });

  it("lists unconnected partners on a side or a diagonal", () => {
    const bare = { ...layout, links: [] };
    const open = globalViewConnectCandidates(bare.cells, bare.links, "a", 0, 0);
    expect(open.map((item) => item.partnerKey).sort()).toEqual(["b", "c"]);
    const fromEast = globalViewConnectCandidates(bare.cells, bare.links, "b", 0, 1);
    expect(fromEast.map((item) => item.partnerKey).sort()).toEqual(["a", "c"]);
    const already = globalViewConnectCandidates(layout.cells, layout.links, "a", 0, 0);
    expect(already.map((item) => item.partnerKey)).toEqual(["c"]);
  });

  it("does not offer a diagonal Connect onto a side that already has a dash", () => {
    const open = globalViewConnectCandidates(layout.cells, layout.links, "b", 0, 1);
    expect(open.map((item) => item.partnerKey)).toEqual([]);
  });

  it("names loc codes and N/S/E/W so Grid can store a Global View link", () => {
    const link = makeGlobalViewLink(layout.cells, "b", "c");
    expect(corridorOverrideSpecFromGlobalViewLink(layout, link)).toEqual({
      a: "003",
      b: "002",
      fromSide: "north",
      toSide: "west",
    });
  });

  it("places dots on vacant legs and skips a side that already has a dash", () => {
    const dots = globalViewVacantLegDots(layout.cells, layout.links);
    const keys = dots.map((dot) => `${dot.cellKey}:${dot.side}`).sort();
    expect(keys).toContain("a:south");
    expect(keys).toContain("a:west");
    expect(keys).not.toContain("a:east");
    expect(keys).not.toContain("b:west");
    expect(keys.filter((key) => key.startsWith("c:")).sort()).toEqual([
      "c:east",
      "c:north",
      "c:south",
      "c:west",
    ]);
    expect(hitGlobalViewVacantLeg(dots, dots[0].left, dots[0].top, 4)?.key).toBe(dots[0].key);
    expect(hitGlobalViewVacantLeg(dots, -400, -400, 10)).toBeNull();
  });

  it("keeps ATR vacant dots on the through-street only", () => {
    const atr = { key: "atr", pinId: "atr", code: "a001", row: 1, col: 0 };
    const north = { key: "n", pinId: "n", code: "004", row: 0, col: 0 };
    const cells = [north, atr];
    const links = [{
      key: "v-n-atr",
      direction: "v",
      aCellKey: "n",
      bCellKey: "atr",
      sideA: "south",
      sideB: "north",
    }];
    expect(atrThroughAxisForSchematicCell(atr, links, cells)).toBe("ns");
    const keys = globalViewVacantLegDots(cells, links)
      .filter((dot) => dot.cellKey === "atr")
      .map((dot) => dot.side)
      .sort();
    expect(keys).toEqual(["south"]);
  });

  it("parks ATR connection dots on the ATR through-axis, not the TMC tile center", () => {
    const tileW = 172;
    const cases = [
      { atr: "a001", north: "015", south: "016" },
      { atr: "a005", north: "010", south: "011" },
    ];
    for (const codes of cases) {
      const north = { key: "n", code: codes.north, row: 0, col: 0 };
      const atr = { key: "atr", code: codes.atr, row: 1, col: 0 };
      const south = { key: "s", code: codes.south, row: 2, col: 0 };
      const cells = [north, atr, south];
      const links = [{
        key: "v-n-s",
        direction: "v",
        aCellKey: "n",
        bCellKey: "s",
        sideA: "south",
        sideB: "north",
      }];
      const dots = globalViewVacantLegDots(cells, links, { tileW, tileH: 156, pitchX: 320, pitchY: 244 });
      const atrSouth = dots.find((dot) => dot.cellKey === "atr" && dot.side === "south");
      expect(atrSouth, codes.atr).toBeTruthy();
      expect(atrSouth.left).toBeCloseTo(tileW / 2 - TMC_ATR_LANE_PX / 2, 0);
      expect(atrSouth.left).not.toBeCloseTo(tileW / 2, 0);
    }
  });

  it("draws a same-column TMC–ATR connect on the ATR through-axis", () => {
    const cases = [
      { atr: "a001", tmc: "015" },
      { atr: "a003", tmc: "016" },
    ];
    for (const codes of cases) {
      const tmc = { key: "tmc", pinId: "tmc", code: codes.tmc, row: 0, col: 0 };
      const atr = { key: "atr", pinId: "atr", code: codes.atr, row: 1, col: 0 };
      const far = { key: "far", pinId: "far", code: "009", row: 2, col: 0 };
      const layout = {
        cells: [tmc, atr, far],
        links: [{
          key: "v-tmc-far",
          direction: "v",
          aCellKey: "tmc",
          bCellKey: "far",
          sideA: "south",
          sideB: "north",
        }],
        codeByPinId: { tmc: codes.tmc, atr: codes.atr, far: "009" },
      };
      const next = applyGlobalViewEdits(layout, {
        added: [{ aCellKey: "tmc", bCellKey: "atr", sideA: "south", sideB: "north" }],
      });
      const atrLine = globalViewLinkSegments(next.cells, globalViewDrawnLinks(next.links))
        .find((line) => {
          const link = next.links.find((row) => row.key === line.key);
          const codesOnLine = [link?.aCellKey, link?.bCellKey].sort().join("|");
          return codesOnLine === "atr|tmc";
        });
      expect(atrLine, codes.atr).toBeTruthy();
      expect(atrLine.points).toBeUndefined();
      expect(atrLine.x1).toBeCloseTo(172 / 2 - TMC_ATR_LANE_PX / 2, 0);
      expect(atrLine.x2).toBeCloseTo(atrLine.x1, 0);
    }
  });

  it("keeps the chosen legs when the user joins two vacant dots", () => {
    const bare = { ...layout, links: [] };
    const link = makeGlobalViewLinkFromLegs(layout.cells, "a", "south", "b", "east");
    expect(link).toMatchObject({
      aCellKey: "a",
      bCellKey: "b",
      sideA: "south",
      sideB: "east",
      manual: true,
    });
    const joined = applyGlobalViewEdits(bare, {
      added: [{ aCellKey: "a", bCellKey: "b", sideA: "south", sideB: "east" }],
    });
    expect(joined.links[0]).toMatchObject({
      sideA: "south",
      sideB: "east",
      manual: true,
    });
    expect(globalViewDrawnLinks(joined.links)).toHaveLength(1);
  });

  it("draws a south-to-north connection even when the blocks are not in the same column", () => {
    const cells = [
      { key: "004", pinId: "004", code: "004", row: 0, col: 0 },
      { key: "001", pinId: "001", code: "001", row: 3, col: 1 },
    ];
    const layout = {
      cells,
      links: [],
      codeByPinId: { "004": "004", "001": "001" },
    };
    const next = applyGlobalViewEdits(layout, {
      added: [{ aCellKey: "004", bCellKey: "001", sideA: "south", sideB: "north" }],
    });
    expect(globalViewDrawnLinks(next.links)).toHaveLength(1);
    const [line] = globalViewLinkSegments(next.cells, next.links);
    expect(line.points.length).toBeGreaterThanOrEqual(2);
    const start = line.points[0];
    const end = line.points[line.points.length - 1];
    expect(start.y).toBeCloseTo(156, 0);
    expect(end.y).toBeCloseTo(3 * 244, 0);
    expect(Math.abs(start.x - end.x)).toBeGreaterThan(10);
  });

  it("keeps the line after the auto lattice already has that pair", () => {
    const cells = [
      { key: "004", pinId: "004", code: "004", row: 0, col: 0 },
      { key: "001", pinId: "001", code: "001", row: 3, col: 1 },
    ];
    const layout = {
      cells,
      links: [{
        key: "v-004-001",
        direction: "v",
        aCellKey: "004",
        bCellKey: "001",
        sideA: "south",
        sideB: "north",
        adjacent: false,
        aligned: false,
      }],
      codeByPinId: { "004": "004", "001": "001" },
    };
    const next = applyGlobalViewEdits(layout, {
      added: [{ aCellKey: "004", bCellKey: "001", sideA: "south", sideB: "north" }],
    });
    expect(next.links).toHaveLength(1);
    expect(next.links[0].manual).toBe(true);
    expect(globalViewDrawnLinks(next.links)).toHaveLength(1);
    expect(globalViewLinkSegments(next.cells, next.links)).toHaveLength(1);
  });

  it.each([
    ["a001", "a002"],
    ["001", "014"],
  ])("keeps a vacant-leg dash after %s and %s are already connected", (first, second) => {
    const a = { key: "a", pinId: "a", code: first, row: 0, col: 0 };
    const b = { key: "b", pinId: "b", code: second, row: 1, col: 0 };
    const layout = {
      cells: [a, b],
      links: [{
        key: "v-a-b",
        direction: "v",
        aCellKey: "a",
        bCellKey: "b",
        sideA: "south",
        sideB: "north",
      }],
      codeByPinId: { a: first, b: second },
    };
    const next = applyGlobalViewEdits(layout, {
      added: [{ aCellKey: "a", bCellKey: "b", sideA: "west", sideB: "south" }],
    });
    expect(next.links).toHaveLength(2);
    expect(next.links.map((link) => `${link.sideA}-${link.sideB}`).sort()).toEqual([
      "south-north",
      "west-south",
    ]);
  });

  it.each([
    ["a001", "a002"],
    ["003", "014"],
  ])("keeps one percentage dash per connection on %s and %s", (first, second) => {
    const a = { key: "a", pinId: "a", code: first, row: 0, col: 0 };
    const b = { key: "b", pinId: "b", code: second, row: 1, col: 0 };
    const layout = {
      cells: [a, b],
      links: [
        {
          key: "v-a-b",
          direction: "v",
          aCellKey: "a",
          bCellKey: "b",
          sideA: "south",
          sideB: "north",
        },
        {
          key: "h-a-b",
          direction: "h",
          aCellKey: "a",
          bCellKey: "b",
          sideA: "east",
          sideB: "north",
        },
      ],
      codeByPinId: { a: first, b: second },
    };
    const next = applyGlobalViewEdits(layout, {
      added: [
        { aCellKey: "a", bCellKey: "b", sideA: "east", sideB: "north" },
        { aCellKey: "a", bCellKey: "b", sideA: "west", sideB: "south" },
      ],
    });
    expect(next.links).toHaveLength(2);
    expect(next.links.map((link) => `${link.sideA}-${link.sideB}`).sort()).toEqual([
      "east-north",
      "west-south",
    ]);
    const chips = placeGlobalViewLinkChips(next.cells, next.links);
    expect(chips).toHaveLength(2);
  });

  it.each([
    ["a001", "a002"],
    ["015", "016"],
  ])("collapses duplicate H and V dashes that reuse the same legs on %s and %s", (first, second) => {
    const a = { key: "a", pinId: "a", code: first, row: 0, col: 0 };
    const b = { key: "b", pinId: "b", code: second, row: 1, col: 0 };
    const layout = {
      cells: [a, b],
      links: [
        {
          key: "v-a-b",
          direction: "v",
          aCellKey: "a",
          bCellKey: "b",
          sideA: "east",
          sideB: "north",
        },
        {
          key: "h-a-b",
          direction: "h",
          aCellKey: "a",
          bCellKey: "b",
          sideA: "east",
          sideB: "north",
        },
      ],
      codeByPinId: { a: first, b: second },
    };
    const next = applyGlobalViewEdits(layout, {
      added: [
        { aCellKey: "a", bCellKey: "b", sideA: "east", sideB: "north" },
        { aCellKey: "a", bCellKey: "b", sideA: "west", sideB: "south" },
      ],
    });
    expect(next.links).toHaveLength(2);
    expect(next.links.map((link) => `${link.sideA}-${link.sideB}`).sort()).toEqual([
      "east-north",
      "west-south",
    ]);
  });

  it("does not offer Connect across a neighbor that is already connected", () => {
    const cells = [
      { key: "a", pinId: "a", code: "006", row: 0, col: 0 },
      { key: "b", pinId: "b", code: "005", row: 0, col: 1 },
      { key: "c", pinId: "c", code: "004", row: 0, col: 2 },
    ];
    const links = [{
      key: "h-a-b",
      direction: "h",
      aCellKey: "a",
      bCellKey: "b",
      adjacent: true,
      street: "",
    }];
    expect(globalViewConnectCandidates(cells, links, "a", 0, 0)).toEqual([]);
    expect(globalViewConnectCandidates(cells, links, "b", 0, 1).map((item) => item.partnerKey))
      .toEqual(["c"]);
  });

  it("does not offer Connect when the next location is more than two blank cells away", () => {
    const far = [
      { key: "032", pinId: "032", code: "032", row: 15, col: 2 },
      { key: "059", pinId: "059", code: "059", row: 7, col: 2 },
    ];
    expect(globalViewConnectCandidates(far, [], "032", 15, 2)).toEqual([]);
    const close = [
      { key: "008", pinId: "008", code: "008", row: 1, col: 0 },
      { key: "007", pinId: "007", code: "007", row: 1, col: 2 },
    ];
    expect(globalViewConnectCandidates(close, [], "008", 1, 0).map((item) => item.partnerKey))
      .toEqual(["007"]);
  });

  it("still offers the other side after a middle location connects once", () => {
    const mid = { key: "m", pinId: "m", code: "010", row: 0, col: 1 };
    const left = { key: "l", pinId: "l", code: "008", row: 0, col: 0 };
    const right = { key: "r", pinId: "r", code: "012", row: 0, col: 2 };
    const cells = [left, mid, right];
    const afterLeft = applyGlobalViewEdits({
      cells,
      links: [],
      codeByPinId: { l: "008", m: "010", r: "012" },
    }, { added: [{ aCellKey: "l", bCellKey: "m" }] });
    const open = globalViewConnectCandidatesForKeys(afterLeft.cells, afterLeft.links, ["m"]);
    expect(open.map((item) => item.partnerKey)).toEqual(["r"]);
  });

  it("drags a connected pair together and refuses a landing on a stranger", () => {
    expect(globalViewGroupKeys(layout.cells, layout.links, "a").sort()).toEqual(["a", "b"]);
    const moved = dropGlobalViewGroup(layout.cells, ["a", "b"], "a", 0, 2);
    expect(moved.find((cell) => cell.key === "a")).toEqual(expect.objectContaining({ row: 0, col: 2 }));
    expect(moved.find((cell) => cell.key === "b")).toEqual(expect.objectContaining({ row: 0, col: 3 }));
    expect(moved.find((cell) => cell.key === "c")).toEqual(expect.objectContaining({ row: 1, col: 0 }));
    expect(shiftGlobalViewGroup(layout.cells, ["a", "b"], 1, 0)).toBeNull();
  });
});

describe("placeGlobalViewLinkChips", () => {
  const tile = { tileW: 172, tileH: 156, pitchX: 320, pitchY: 244 };

  const boxOf = (row, col) => ({
    left: col * tile.pitchX,
    top: row * tile.pitchY,
    right: col * tile.pitchX + tile.tileW,
    bottom: row * tile.pitchY + tile.tileH,
  });

  const onTile = (point, cells) => cells.some((cell) => {
    const box = boxOf(cell.row, cell.col);
    return point.left >= box.left && point.left <= box.right
      && point.top >= box.top && point.top <= box.bottom;
  });

  it("moves a TMC–TMC percentage off the ATR–TMC percentage at the same corner", () => {
    const cells = [
      { key: "a003", code: "a003", row: 0, col: 0 },
      { key: "009", code: "009", row: 1, col: 0 },
      { key: "010", code: "010", row: 1, col: 1 },
    ];
    const links = [
      {
        key: "v-a003-009",
        direction: "v",
        aCellKey: "a003",
        bCellKey: "009",
        aCode: "a003",
        bCode: "009",
        sideA: "south",
        sideB: "north",
        adjacent: true,
        comparisons: [{ bound: "NB", text: "+5 | +4 | -2%" }],
      },
      {
        key: "h-009-010",
        direction: "h",
        aCellKey: "009",
        bCellKey: "010",
        aCode: "009",
        bCode: "010",
        sideA: "east",
        sideB: "west",
        adjacent: true,
        comparisons: [
          { bound: "EB", text: "+37 | +4 | -4%" },
          { bound: "WB", text: "-31 | +1 | 2%" },
        ],
      },
    ];
    const placed = placeGlobalViewLinkChips(cells, links, tile);
    const box = (chip) => {
      const size = globalViewLinkChipBox(chip.link);
      return {
        left: chip.left - size.halfW,
        right: chip.left + size.halfW,
        top: chip.top - size.halfH,
        bottom: chip.top + size.halfH,
      };
    };
    const atr = box(placed.find((chip) => chip.key === "v-a003-009"));
    const tmc = box(placed.find((chip) => chip.key === "h-009-010"));
    const overlaps = atr.right + 8 > tmc.left && atr.left < tmc.right + 8
      && atr.bottom + 8 > tmc.top && atr.top < tmc.bottom + 8;
    expect(overlaps).toBe(false);
    const gutter = tile.tileW + (tile.pitchX - tile.tileW) / 2;
    expect(placed.find((chip) => chip.key === "h-009-010").left).toBeGreaterThan(gutter);
  });

  it("keeps the 016–009 percentage out of the packed a003–009 gap", () => {
    const cells = [
      { key: "016", code: "016", row: 0, col: 0 },
      { key: "a003", code: "a003", row: 1, col: 0 },
      { key: "009", code: "009", row: 2, col: 0 },
    ];
    const links = [
      {
        key: "v-016-009",
        direction: "v",
        aCellKey: "016",
        bCellKey: "009",
        aCode: "016",
        bCode: "009",
        sideA: "south",
        sideB: "north",
        adjacent: false,
        aligned: true,
        comparisons: [{ bound: "NB", text: "2% | +1 | -2%" }],
      },
      {
        key: "v-a003-009",
        direction: "v",
        aCellKey: "a003",
        bCellKey: "009",
        aCode: "a003",
        bCode: "009",
        sideA: "south",
        sideB: "north",
        adjacent: true,
        comparisons: [
          { bound: "NB", text: "-67% | -87 | 207%" },
          { bound: "SB", text: "-31% | -25 | 45%" },
        ],
      },
    ];
    const placed = placeGlobalViewLinkChips(cells, links, tile);
    const box = (chip) => {
      const size = globalViewLinkChipBox(chip.link);
      return {
        left: chip.left - size.halfW,
        right: chip.left + size.halfW,
        top: chip.top - size.halfH,
        bottom: chip.top + size.halfH,
      };
    };
    const tmc = box(placed.find((chip) => chip.key === "v-016-009"));
    const atr = box(placed.find((chip) => chip.key === "v-a003-009"));
    const overlaps = tmc.right + 8 > atr.left && tmc.left < atr.right + 8
      && tmc.bottom + 8 > atr.top && tmc.top < atr.bottom + 8;
    expect(overlaps).toBe(false);
  });

  it("puts an adjacent pair in the gutter, not on either block", () => {
    const cells = [
      { key: "a", row: 0, col: 0 },
      { key: "b", row: 0, col: 1 },
    ];
    const placed = placeGlobalViewLinkChips(
      cells,
      [{ key: "h-a-b", direction: "h", aCellKey: "a", bCellKey: "b", adjacent: true }],
      tile,
    );
    expect(placed).toHaveLength(1);
    expect(onTile(placed[0], cells)).toBe(false);
    // Dead centre of the gutter. Only an across connection is nudged aside, so a
    // normal side-by-side pair must keep the plain midpoint between the blocks.
    expect(placed[0].left).toBe(tile.tileW + (tile.pitchX - tile.tileW) / 2);
    expect(placed[0].top).toBe(tile.tileH / 2);
  });

  it("leaves a normal vertical pair in the gutter without lifting it", () => {
    const cells = [
      { key: "a", row: 0, col: 0 },
      { key: "b", row: 1, col: 0 },
    ];
    const placed = placeGlobalViewLinkChips(
      cells,
      [{ key: "v-a-b", direction: "v", aCellKey: "a", bCellKey: "b", adjacent: true }],
      tile,
    );
    expect(placed[0].top).toBe(tile.tileH + (tile.pitchY - tile.tileH) / 2);
    expect(placed[0].left).toBe(tile.tileW / 2);
  });

  it("keeps a straight percentage centered when an elbow shares the gutter slot", () => {
    const cells = [
      { key: "051", row: 0, col: 0 },
      { key: "052", row: 1, col: 0 },
      { key: "056", row: 1, col: 1 },
    ];
    const placed = placeGlobalViewLinkChips(
      cells,
      [
        {
          key: "v-051-052",
          direction: "v",
          aCellKey: "051",
          bCellKey: "052",
          aCode: "051",
          bCode: "052",
          sideA: "south",
          sideB: "north",
          adjacent: true,
          comparisons: [
            { bound: "NB", text: "0% | -8 | 0%" },
            { bound: "SB", text: "-2% | -43 | 2%" },
          ],
        },
        {
          key: "t-056-051",
          direction: "v",
          aCellKey: "056",
          bCellKey: "051",
          aCode: "056",
          bCode: "051",
          sideA: "west",
          sideB: "north",
          adjacent: false,
          comparisons: [
            { bound: "NB → EB", text: "-46% | -1017 | 86%" },
            { bound: "WB → SB", text: "27% | +568 | -21%" },
          ],
        },
      ],
      tile,
    );
    const straight = placed.find((point) => point.key === "v-051-052");
    expect(straight.left).toBe(tile.tileW / 2);
    expect(straight.top).toBe(tile.tileH + (tile.pitchY - tile.tileH) / 2);
  });

  it("keeps a skip-hop chip off the location sitting between the pair", () => {
    // 050 above, 055 in the middle, 054 below — the 050↔054 chip used to land on 055.
    const cells = [
      { key: "050", row: 0, col: 1 },
      { key: "055", row: 1, col: 1 },
      { key: "054", row: 2, col: 1 },
    ];
    const placed = placeGlobalViewLinkChips(
      cells,
      [{ key: "v-050-054", direction: "v", aCellKey: "050", bCellKey: "054", adjacent: false }],
      tile,
    );
    expect(placed).toHaveLength(1);
    expect(onTile(placed[0], cells)).toBe(false);
  });

  it("keeps a turn-link chip off a nearby location the elbow skirts", () => {
    // 054 south → 041 west; the L runs under 057 — chip must not cover 057.
    const cells = [
      { key: "057", row: 0, col: 1 },
      { key: "054", row: 0, col: 2 },
      { key: "041", row: 1, col: 0 },
    ];
    const comparisons = [{ id: "sb-eb" }, { id: "wb-nb" }];
    const placed = placeGlobalViewLinkChips(
      cells,
      [{
        key: "t-054-041",
        direction: "v",
        aCellKey: "054",
        bCellKey: "041",
        sideA: "south",
        sideB: "west",
        adjacent: false,
        aligned: false,
        comparisons,
      }],
      tile,
    );
    expect(placed).toHaveLength(1);
    const chip = placed[0];
    const halfW = 110;
    const halfH = Math.ceil((18 + comparisons.length * 22) / 2) + 4;
    const stranger = cells.find((cell) => cell.key === "057");
    const box = boxOf(stranger.row, stranger.col);
    const overlaps057 = chip.left + halfW >= box.left - 8
      && chip.left - halfW <= box.right + 8
      && chip.top + halfH >= box.top - 8
      && chip.top - halfH <= box.bottom + 8;
    expect(overlaps057).toBe(false);
  });

  it("puts a chip in the empty box between two locations", () => {
    const cells = [
      { key: "004", row: 0, col: 0 },
      { key: "005", row: 2, col: 0 },
    ];
    const placed = placeGlobalViewLinkChips(
      cells,
      [{ key: "v-004-005", direction: "v", aCellKey: "004", bCellKey: "005", adjacent: false }],
      tile,
    );
    expect(placed[0].top).toBe(1 * tile.pitchY + tile.tileH / 2 - 80);
    expect(onTile(placed[0], cells)).toBe(false);
  });

  it("stacks chips that share a gutter so they do not sit on one another", () => {
    const cells = [
      { key: "a", row: 0, col: 0 },
      { key: "b", row: 0, col: 1 },
      { key: "c", row: 0, col: 2 },
    ];
    const placed = placeGlobalViewLinkChips(
      cells,
      [
        { key: "h-a-b", direction: "h", aCellKey: "a", bCellKey: "b", adjacent: true },
        { key: "h-a-c", direction: "h", aCellKey: "a", bCellKey: "c", adjacent: false },
      ],
      tile,
    );
    expect(placed).toHaveLength(2);
    expect(Math.abs(placed[0].top - placed[1].top)).toBeGreaterThanOrEqual(16 + 22);
    expect(placed[0].slotKey).toBe(placed[1].slotKey);
    expect(placed.every((point) => !onTile(point, cells))).toBe(true);
  });

  it("separates a shared gutter by the full comparison block, not a 20px nudge", () => {
    const cells = [
      { key: "a", row: 0, col: 0 },
      { key: "b", row: 0, col: 1 },
    ];
    const comparisons = [{ id: "eb" }, { id: "wb" }, { id: "eb2" }, { id: "wb2" }];
    const placed = placeGlobalViewLinkChips(
      cells,
      [
        { key: "h-a-b", direction: "h", aCellKey: "a", bCellKey: "b", adjacent: true, comparisons },
        { key: "h-a-b-2", direction: "h", aCellKey: "a", bCellKey: "b", adjacent: true, comparisons },
      ],
      tile,
    );
    expect(Math.abs(placed[0].top - placed[1].top)).toBeGreaterThanOrEqual(16 + comparisons.length * 22);
  });

  it("seats 004 on the next cell under 003 so the grid connection is drawn", () => {
    const p2 = { id: "p2", lat: 34.030, lng: -118.010 };
    const p1 = { id: "p1", lat: 34.010, lng: -118.011 };
    const p3 = { id: "p3", lat: 34.029, lng: -118.000 };
    const p4 = { id: "p4", lat: 34.000, lng: -118.001 };
    const placed = buildGlobalViewLayout({
      pins: [p1, p2, p3, p4],
      labels: { p1: "001", p2: "002", p3: "003", p4: "004" },
      corridorPairs: [
        { a: p2, b: p1, key: "p1|p2", approachA: "south", approachB: "north" },
        { a: p2, b: p3, key: "p2|p3", approachA: "east", approachB: "west" },
        { a: p3, b: p4, key: "p3|p4", approachA: "south", approachB: "north" },
      ],
    });
    const at = (code) => placed.cells.find((cell) => cell.code === code);
    const link = placed.links.find((item) => item.key.includes("p3") && item.key.includes("p4"));
    expect(at("002").row).toBe(at("003").row);
    expect(at("002").col).toBe(at("001").col);
    expect(at("003").col).toBe(at("004").col);
    expect(Math.abs(at("003").row - at("004").row)).toBe(1);
    expect(link.adjacent).toBe(true);
    expect(link.aligned).toBe(true);
    expect(globalViewDrawnLinks(placed.links).some((item) => item.key === link.key)).toBe(true);
  });

  it("draws a same-column grid link and still hides a diagonal", () => {
    const links = [
      { key: "h-053-054", adjacent: true },
      { key: "h-052-040", adjacent: false },
      { key: "v-051-052" },
    ];
    expect(globalViewFaceLinks(links).map((link) => link.key)).toEqual(["h-053-054", "v-051-052"]);
    const withGap = [
      { key: "v-003-004", adjacent: false, aligned: true },
      { key: "h-052-040", adjacent: false, aligned: false },
    ];
    expect(globalViewDrawnLinks(withGap).map((link) => link.key)).toEqual(["v-003-004"]);
  });

  it("draws a gap line from the edge of one block to the edge of the other", () => {
    const cells = [
      { key: "032", row: 15, col: 2 },
      { key: "033", row: 15, col: 5 },
    ];
    const [line] = globalViewLinkSegments(
      cells,
      [{ key: "h-032-033", direction: "h", aCellKey: "032", bCellKey: "033", status: "review" }],
      tile,
    );
    expect(line.x1).toBe(2 * tile.pitchX + tile.tileW);
    expect(line.x2).toBe(5 * tile.pitchX);
    expect(line.y1).toBe(15 * tile.pitchY + tile.tileH / 2);
    expect(line.y2).toBe(line.y1);
    expect(line.status).toBe("review");
  });

  it("draws an L from the south leg of one block to the west leg of the other", () => {
    const loc001 = { id: "p1", lat: 34.02, lng: -118.02 };
    const loc003 = { id: "p3", lat: 34.01, lng: -118.02 };
    const placed = buildGlobalViewLayout({
      pins: [loc001, loc003],
      labels: { p1: "001", p3: "003" },
      corridorPairs: [{
        a: loc001,
        b: loc003,
        key: "p1|p3",
        approachA: "south",
        approachB: "west",
      }],
    });
    const link = placed.links[0];
    expect(link.sideA).toBe("south");
    expect(link.sideB).toBe("west");
    const cellA = placed.cells.find((cell) => cell.key === link.aCellKey);
    const cellB = placed.cells.find((cell) => cell.key === link.bCellKey);
    // Boxes sit on a diagonal so the L corner clears both tiles (linear legs).
    expect(cellA.row).not.toBe(cellB.row);
    expect(cellA.col).not.toBe(cellB.col);
    const parked = buildGlobalViewLayout({
      pins: [loc001, loc003],
      labels: { p1: "001", p3: "003" },
      corridorPairs: [{
        a: loc001,
        b: loc003,
        key: "p1|p3",
        approachA: "south",
        approachB: "west",
        manual: true,
      }],
      cellPositions: { "001": { row: 0, col: 0 }, "003": { row: 0, col: 2 } },
    });
    expect(parked.cells.find((cell) => cell.code === "001")).toEqual(expect.objectContaining({ row: 0, col: 0 }));
    expect(parked.cells.find((cell) => cell.code === "003")).toEqual(expect.objectContaining({ row: 0, col: 2 }));
    expect(parked.links[0]).toMatchObject({ sideA: "south", sideB: "west", manual: true });
    expect(globalViewDrawnLinks(parked.links)).toHaveLength(1);
    // Turn links stay drawable even though they no longer share a row/column.
    expect(globalViewDrawnLinks(placed.links).map((row) => row.key)).toContain(link.key);
    const [line] = globalViewLinkSegments(placed.cells, globalViewDrawnLinks(placed.links), tile);
    const start = line.points[0];
    const end = line.points[line.points.length - 1];
    expect(line.points.length).toBe(3);
    expect(start).toEqual({
      x: cellA.col * tile.pitchX + tile.tileW / 2,
      y: cellA.row * tile.pitchY + tile.tileH,
    });
    expect(end).toEqual({
      x: cellB.col * tile.pitchX,
      y: cellB.row * tile.pitchY + tile.tileH / 2,
    });
    const comps = globalViewComparisons("v", "p1", "p3", {
      p1: { SL: "53", ST: "20", NL: "0", NT: "0" },
      p3: { WL: "19", WT: "52", NL: "0", NT: "0" },
    }, {
      p1: ["SL", "ST", "NL", "NT"],
      p3: ["WL", "WT", "NL", "NT"],
    }, { sideA: "south", sideB: "west" });
    // Directed labels + OUT|IN slot order (Iterate DIF = IN − OUT).
    expect(comps.map((row) => `${row.bound}:${row.aSlot}|${row.bSlot}`)).toEqual([
      "SB → EB:SL|WT",
      "WB → NB:WL|ST",
    ]);
    expect(comps[0].diff).toBe(-1); // WT 52 − SL 53
    expect(comps[1].diff).toBe(1); // ST 20 − WL 19 (matches Iterate +1)
    const [chip] = placeGlobalViewLinkChips(placed.cells, [link], tile);
    const distToLine = (px, py) => {
      let best = Infinity;
      for (let i = 1; i < line.points.length; i += 1) {
        const ax = line.points[i - 1].x;
        const ay = line.points[i - 1].y;
        const bx = line.points[i].x;
        const by = line.points[i].y;
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
      }
      return best;
    };
    expect(distToLine(chip.left, chip.top)).toBeGreaterThan(14);
    expect(distToLine(chip.left, chip.top)).toBeLessThan(30);
    const onBlock = placed.cells.some((cell) => {
      const left = cell.col * tile.pitchX;
      const top = cell.row * tile.pitchY;
      return chip.left >= left && chip.left <= left + tile.tileW
        && chip.top >= top && chip.top <= top + tile.tileH;
    });
    expect(onBlock).toBe(false);
  });

  it("reopens a saved L on the parked slots instead of the auto neighbor dash", () => {
    const loc005 = { id: "p5", lat: 34.072, lng: -118.02 };
    const loc006 = { id: "p6", lat: 34.07, lng: -118.02 };
    const loc001 = { id: "p1", lat: 34.07, lng: -118.018 };
    const names = { p5: "005", p6: "006", p1: "001" };
    const auto = [
      { a: loc005, b: loc006, key: "p5|p6", approachA: "south", approachB: "north" },
      { a: loc006, b: loc001, key: "p6|p1", approachA: "east", approachB: "west" },
    ];
    const pairs = applyCorridorOverrides(auto, {
      removed: [],
      added: [{ a: "005", b: "001", fromSide: "north", toSide: "west" }],
    }, [loc005, loc006, loc001], names);
    const layout = buildGlobalViewLayout({
      pins: [loc005, loc006, loc001],
      labels: names,
      corridorPairs: pairs,
      cellPositions: {
        "005": { row: 0, col: 0 },
        "006": { row: 1, col: 0 },
        "001": { row: 1, col: 1 },
      },
    });
    expect(layout.cells.find((cell) => cell.code === "005")).toEqual(expect.objectContaining({ row: 0, col: 0 }));
    expect(layout.cells.find((cell) => cell.code === "006")).toEqual(expect.objectContaining({ row: 1, col: 0 }));
    expect(layout.cells.find((cell) => cell.code === "001")).toEqual(expect.objectContaining({ row: 1, col: 1 }));
    const pairCodes = (link) => {
      const a = layout.cells.find((cell) => cell.key === link.aCellKey)?.code;
      const b = layout.cells.find((cell) => cell.key === link.bCellKey)?.code;
      return [a, b].sort().join("|");
    };
    const drawn = globalViewDrawnLinks(layout.links);
    expect(drawn.map(pairCodes)).toEqual(expect.arrayContaining(["001|005", "005|006"]));
    expect(drawn.map(pairCodes)).not.toContain("001|006");
    const turn = drawn.find((link) => pairCodes(link) === "001|005");
    expect(new Set([turn.sideA, turn.sideB])).toEqual(new Set(["north", "west"]));
    expect(turn.manual).toBe(true);
  });

  it("goes down the south leg before turning into the west leg", () => {
    const cells = [
      { key: "001", row: 0, col: 1 },
      { key: "003", row: 1, col: 1 },
    ];
    const [line] = globalViewLinkSegments(cells, [{
      key: "v-001-003",
      direction: "v",
      aCellKey: "001",
      bCellKey: "003",
      sideA: "south",
      sideB: "west",
      status: "good",
    }], tile);
    const start = line.points[0];
    const turn = line.points[1];
    const lowerTop = cells[1].row * tile.pitchY;
    expect(turn.x).toBe(start.x);
    expect(turn.y).toBeGreaterThan(start.y);
    expect(turn.y).toBeLessThanOrEqual(lowerTop);
    expect(turn.y).toBeGreaterThan(lowerTop - 40);
    expect(line.points[line.points.length - 1]).toEqual({
      x: cells[1].col * tile.pitchX,
      y: cells[1].row * tile.pitchY + tile.tileH / 2,
    });
    const inside = line.points.some((point, index) => {
      if (index === 0 || index === line.points.length - 1) return false;
      return cells.some((cell) => {
        const left = cell.col * tile.pitchX;
        const top = cell.row * tile.pitchY;
        return point.x > left + 1 && point.x < left + tile.tileW - 1
          && point.y > top + 1 && point.y < top + tile.tileH - 1;
      });
    });
    expect(inside).toBe(false);
  });

  it("leaves an east leg before turning up into a north leg", () => {
    const cells = [
      { key: "001", row: 1, col: 0 },
      { key: "004", row: 0, col: 1 },
    ];
    const [line] = globalViewLinkSegments(cells, [{
      key: "h-001-004",
      direction: "h",
      aCellKey: "001",
      bCellKey: "004",
      sideA: "east",
      sideB: "north",
      status: "good",
    }], tile);
    const start = line.points[0];
    const turn = line.points[1];
    expect(turn.y).toBe(start.y);
    expect(turn.x).toBeGreaterThan(start.x);
    expect(line.points[line.points.length - 1]).toEqual({
      x: cells[1].col * tile.pitchX + tile.tileW / 2,
      y: cells[1].row * tile.pitchY,
    });
  });

  it("keeps an elbow away from a location it does not connect", () => {
    const cells = [
      { key: "009", row: 0, col: 1 },
      { key: "054", row: 1, col: 1 },
      { key: "015", row: 2, col: 0 },
    ];
    const link = {
      key: "009-015",
      aCellKey: "015",
      bCellKey: "009",
      aCode: "015",
      bCode: "009",
      sideA: "east",
      sideB: "south",
      comparisons: [
        { bound: "SB → WB", text: "-78% | -1535 | 345%" },
        { bound: "EB → NB", text: "677% | +1983 | -87%" },
      ],
    };
    const [line] = globalViewLinkSegments(cells, [link], tile);
    const stranger = {
      left: 1 * tile.pitchX,
      top: 1 * tile.pitchY,
      right: 1 * tile.pitchX + tile.tileW,
      bottom: 1 * tile.pitchY + tile.tileH,
    };
    const pointDistance = (x, y, rect) => {
      const dx = Math.max(rect.left - x, 0, x - rect.right);
      const dy = Math.max(rect.top - y, 0, y - rect.bottom);
      return Math.hypot(dx, dy);
    };
    let nearest = Infinity;
    for (let i = 1; i < line.points.length; i += 1) {
      const from = line.points[i - 1];
      const to = line.points[i];
      for (let step = 0; step <= 24; step += 1) {
        const t = step / 24;
        nearest = Math.min(nearest, pointDistance(
          from.x + (to.x - from.x) * t,
          from.y + (to.y - from.y) * t,
          stranger,
        ));
      }
    }
    expect(nearest).toBeGreaterThanOrEqual(36);
  });

  it("routes a turn through the open gap instead of along the next location", () => {
    const cells = [
      { key: "051", row: 0, col: 0 },
      { key: "052", row: 1, col: 0 },
      { key: "053", row: 2, col: 0 },
      { key: "056", row: 1, col: 1 },
    ];
    const link = {
      key: "056-051",
      aCellKey: "056",
      bCellKey: "051",
      aCode: "056",
      bCode: "051",
      sideA: "west",
      sideB: "north",
      comparisons: [
        { bound: "NB → EB", text: "-46% | -1017 | 86%" },
        { bound: "WB → SB", text: "27% | +568 | -21%" },
      ],
    };
    const gapX = globalViewGutterX([link], { minGap: 148 });
    const pitch = { tileW: 172, tileH: 156, pitchX: 172 + gapX, pitchY: 244 };
    const [line] = globalViewLinkSegments(cells, [link], pitch);
    const strangerRight = cells[1].col * pitch.pitchX + pitch.tileW;
    let nearest = Infinity;
    for (let i = 1; i < line.points.length; i += 1) {
      const from = line.points[i - 1];
      const to = line.points[i];
      if (Math.abs(from.x - to.x) > 1) continue;
      for (let step = 0; step <= 12; step += 1) {
        const y = from.y + (to.y - from.y) * (step / 12);
        if (y < pitch.pitchY || y > pitch.pitchY + pitch.tileH) continue;
        nearest = Math.min(nearest, Math.abs(from.x - strangerRight));
      }
    }
    expect(nearest).toBeGreaterThanOrEqual(80);
    expect(line.points[0]).toEqual({
      x: cells[3].col * pitch.pitchX,
      y: cells[3].row * pitch.pitchY + pitch.tileH / 2,
    });
    expect(line.points[line.points.length - 1]).toEqual({
      x: cells[0].col * pitch.pitchX + pitch.tileW / 2,
      y: cells[0].row * pitch.pitchY,
    });
  });

  it("keeps a percentage off a line that belongs to another connection", () => {
    const cells = [
      { key: "002", row: 0, col: 0 },
      { key: "057", row: 1, col: 0 },
      { key: "058", row: 1, col: 1 },
      { key: "015", row: 2, col: 1 },
      { key: "009", row: 0, col: 2 },
      { key: "054", row: 1, col: 2 },
      { key: "041", row: 2, col: 0 },
    ];
    const link = (key, a, b, sideA, sideB, direction, comparisons) => ({
      key,
      aCellKey: a,
      bCellKey: b,
      aCode: a,
      bCode: b,
      sideA,
      sideB,
      direction,
      aCell: cells.find((cell) => cell.key === a),
      bCell: cells.find((cell) => cell.key === b),
      comparisons,
    });
    const links = [
      link("002-054", "002", "054", "east", "north", "h", [
        { bound: "NB → WB", text: "-75% | -1508 | 301%" },
        { bound: "EB → SB", text: "270% | +2293 | -73%" },
      ]),
      link("009-015", "009", "015", "south", "east", "v", [
        { bound: "SB → WB", text: "-78% | -1535 | 345%" },
        { bound: "EB → NB", text: "677% | +1983 | -87%" },
      ]),
      link("054-041", "054", "041", "west", "south", "h", [
        { bound: "SB → EB", text: "-100% | -3137 | 100%" },
        { bound: "WB → NB", text: "-7% | -161 | 8%" },
      ]),
    ];
    const gapX = globalViewGutterX(links, { minGap: 148 });
    const gapY = globalViewGutterY(links, { minGap: 88 });
    const pitch = { tileW: 172, tileH: 156, pitchX: 172 + gapX, pitchY: 156 + gapY };
    const lines = globalViewLinkSegments(cells, links, pitch);
    const chips = placeGlobalViewLinkChips(cells, links, pitch);
    const chip = chips.find((item) => item.key === "009-015");
    const other = lines.find((item) => item.key === "054-041");
    const dist = (px, py, from, to) => {
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const len2 = dx * dx + dy * dy;
      const t = Math.max(0, Math.min(1, ((px - from.x) * dx + (py - from.y) * dy) / len2));
      return Math.hypot(px - (from.x + t * dx), py - (from.y + t * dy));
    };
    const points = other.points || [
      { x: other.x1, y: other.y1 },
      { x: other.x2, y: other.y2 },
    ];
    let nearest = Infinity;
    for (let i = 1; i < points.length; i += 1) {
      nearest = Math.min(nearest, dist(chip.left, chip.top, points[i - 1], points[i]));
    }
    expect(nearest).toBeGreaterThan(14);
    const own = lines.find((item) => item.key === "009-015");
    let ownDist = Infinity;
    for (let i = 1; i < own.points.length; i += 1) {
      ownDist = Math.min(ownDist, dist(chip.left, chip.top, own.points[i - 1], own.points[i]));
    }
    expect(ownDist).toBeGreaterThan(14);
    expect(ownDist).toBeLessThan(30);
    expect(ownDist).toBeLessThan(nearest);
  });

  it("does not stack two elbow percentages on the same spot", () => {
    const cells = [
      { key: "002", row: 0, col: 0 },
      { key: "057", row: 1, col: 0 },
      { key: "058", row: 1, col: 1 },
      { key: "015", row: 2, col: 1 },
      { key: "009", row: 0, col: 2 },
      { key: "054", row: 1, col: 2 },
    ];
    const links = [
      {
        key: "002-015",
        aCellKey: "002",
        bCellKey: "015",
        aCode: "002",
        bCode: "015",
        sideA: "east",
        sideB: "north",
        direction: "h",
        comparisons: [
          { bound: "NB → WB", text: "-75% | -900 | 10%" },
          { bound: "EB → SB", text: "270% | +1200 | -40%" },
        ],
      },
      {
        key: "009-015",
        aCellKey: "009",
        bCellKey: "015",
        aCode: "009",
        bCode: "015",
        sideA: "south",
        sideB: "east",
        direction: "v",
        comparisons: [
          { bound: "SB → WB", text: "-78% | -1535 | 345%" },
          { bound: "EB → NB", text: "677% | +1983 | -87%" },
        ],
      },
    ];
    const gapX = globalViewGutterX(links, { minGap: 148 });
    const pitch = { tileW: 172, tileH: 156, pitchX: 172 + gapX, pitchY: 244 };
    const placed = placeGlobalViewLinkChips(cells, links, pitch);
    const box = (chip) => {
      const size = globalViewLinkChipBox(chip.link);
      return {
        left: chip.left - size.halfW,
        right: chip.left + size.halfW,
        top: chip.top - size.halfH,
        bottom: chip.top + size.halfH,
      };
    };
    const [first, second] = placed.map(box);
    const overlaps = first.right > second.left && first.left < second.right
      && first.bottom > second.top && first.top < second.bottom;
    expect(overlaps).toBe(false);
    const grown = globalViewGutterY(links.map((link) => ({
      ...link,
      aCell: cells.find((cell) => cell.key === link.aCellKey),
      bCell: cells.find((cell) => cell.key === link.bCellKey),
    })), { minGap: 88 });
    expect(grown).toBeGreaterThan(88);
    const wide = { ...pitch, pitchY: 156 + grown };
    const separated = globalViewLinkSegments(cells, links, wide);
    const horizontals = separated.flatMap((line) => (line.points || []).slice(1).map((point, index) => {
      const prev = line.points[index];
      return Math.abs(prev.y - point.y) < 1.5 && Math.abs(prev.x - point.x) > 20 ? prev.y : null;
    })).filter((y) => y != null);
    for (let i = 0; i < horizontals.length; i += 1) {
      for (let j = i + 1; j < horizontals.length; j += 1) {
        expect(Math.abs(horizontals[i] - horizontals[j])).toBeGreaterThanOrEqual(70);
      }
    }
    const lines = globalViewLinkSegments(cells, links, pitch);
    for (const line of lines) {
      expect(line.points[0].x).toBeTypeOf("number");
      expect(line.points.length).toBeGreaterThan(2);
    }
  });

  it("does not draw a corridor line through a location seated between its ends", () => {
    const a = { id: "a", lat: 34, lng: -118.03 };
    const b = { id: "b", lat: 34, lng: -118.02 };
    const c = { id: "c", lat: 34, lng: -118.01 };
    const placed = buildGlobalViewLayout({
      pins: [a, b, c],
      labels: { a: "052", b: "053", c: "055" },
      corridorPairs: [
        { a, b, key: "a|b", approachA: "east", approachB: "west" },
        { a: b, b: c, key: "b|c", approachA: "east", approachB: "west" },
        { a, b: c, key: "a|c", approachA: "east", approachB: "west" },
      ],
    });
    const drawn = globalViewDrawnLinks(placed.links).map((link) => link.key);
    expect(drawn.some((key) => key.includes("a") && key.includes("c"))).toBe(false);
    expect(drawn.some((key) => key.includes("a") && key.includes("b"))).toBe(true);
    expect(drawn.some((key) => key.includes("b") && key.includes("c"))).toBe(true);
  });

  it("opens the gap when a side-by-side percentage is wider than the blocks", () => {
    const shortGap = globalViewGutterX([{
      direction: "h",
      aCell: { col: 0 },
      bCell: { col: 1 },
      comparisons: [{ bound: "EB", text: "0% | 0 | 0%" }],
    }], { minGap: 148 });
    const longGap = globalViewGutterX([{
      direction: "h",
      aCell: { col: 0 },
      bCell: { col: 1 },
      comparisons: [{ bound: "WB", text: "125% | +4283 | -56%" }],
    }], { minGap: 148 });
    expect(shortGap).toBe(148);
    expect(longGap).toBeGreaterThan(148);
    expect(longGap).toBeGreaterThan("125% | +4283 | -56%".length * 8);
  });

  it("parks a turn's vertical percentages off the L without covering a block", () => {
    const link = {
      key: "t-045-024",
      direction: "h",
      aCellKey: "045",
      bCellKey: "024",
      aCode: "045",
      bCode: "024",
      sideA: "east",
      sideB: "north",
      adjacent: false,
      aligned: false,
      aCell: { col: 0, row: 0 },
      bCell: { col: 1, row: 1 },
      comparisons: [
        { id: "nb-wb", bound: "NB → WB", text: "419% | +1014 | -81%" },
        { id: "eb-sb", bound: "EB → SB", text: "-90% | -722 | 950%" },
      ],
    };
    const cells = [
      { key: "045", row: 0, col: 0, code: "045" },
      { key: "024", row: 1, col: 1, code: "024" },
    ];
    expect(globalViewChipStack(link)).toBe("park");
    const parked = globalViewLinkChipBox(link);
    expect(parked.width).toBeLessThan(globalViewComparisonChipWidth(link.comparisons[0]));
    const gapX = globalViewGutterX([link], { minGap: 148 });
    const gapY = globalViewGutterY([link], { minGap: 88 });
    expect(gapX).toBeGreaterThanOrEqual(148);
    const pitch = { tileW: 172, tileH: 156, pitchX: 172 + gapX, pitchY: 156 + gapY };
    const [line] = globalViewLinkSegments(cells, [link], pitch);
    const [chip] = placeGlobalViewLinkChips(cells, [link], pitch);
    const box = globalViewLinkChipBox(link);
    const distToLine = (px, py) => {
      let best = Infinity;
      for (let i = 1; i < line.points.length; i += 1) {
        const ax = line.points[i - 1].x;
        const ay = line.points[i - 1].y;
        const bx = line.points[i].x;
        const by = line.points[i].y;
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
      }
      return best;
    };
    expect(distToLine(chip.left, chip.top)).toBeGreaterThan(14);
    expect(distToLine(chip.left, chip.top)).toBeLessThan(30);
    for (const cell of cells) {
      const left = cell.col * pitch.pitchX;
      const top = cell.row * pitch.pitchY;
      const overlaps = chip.left + box.halfW > left
        && chip.left - box.halfW < left + pitch.tileW
        && chip.top + box.halfH > top
        && chip.top - box.halfH < top + pitch.tileH;
      expect(overlaps).toBe(false);
    }
  });

  it("lifts a north-leg percentage off the location when the label is taller than the stub", () => {
    const link = {
      key: "t-059-013",
      direction: "h",
      aCellKey: "059",
      bCellKey: "013",
      aCode: "059",
      bCode: "013",
      sideA: "north",
      sideB: "north",
      adjacent: false,
      aligned: false,
      aCell: { col: 0, row: 0 },
      bCell: { col: 1, row: 1 },
      comparisons: [
        { id: "nb-a", bound: "NB", text: "100% | +343 | -100%" },
        { id: "nb-b", bound: "NB", text: "100% | +685 | -100%" },
      ],
    };
    const cells = [
      { key: "059", row: 0, col: 0, code: "059" },
      { key: "013", row: 1, col: 1, code: "013" },
    ];
    const gapX = globalViewGutterX([link], { minGap: 148 });
    const gapY = globalViewGutterY([link], { minGap: 88 });
    const pitch = { tileW: 172, tileH: 156, pitchX: 172 + gapX, pitchY: 156 + gapY };
    const [line] = globalViewLinkSegments(cells, [link], pitch);
    const [chip] = placeGlobalViewLinkChips(cells, [link], pitch);
    const box = globalViewLinkChipBox(link);
    const source = cells[0];
    const sourceTop = source.row * pitch.pitchY;
    const overlapsSource = chip.left + box.halfW > source.col * pitch.pitchX
      && chip.left - box.halfW < source.col * pitch.pitchX + pitch.tileW
      && chip.top + box.halfH > sourceTop
      && chip.top - box.halfH < sourceTop + pitch.tileH;
    expect(overlapsSource).toBe(false);
    expect(line.points.length).toBeGreaterThanOrEqual(2);
    const distToLine = (px, py) => {
      let best = Infinity;
      for (let i = 1; i < line.points.length; i += 1) {
        const ax = line.points[i - 1].x;
        const ay = line.points[i - 1].y;
        const bx = line.points[i].x;
        const by = line.points[i].y;
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
      }
      return best;
    };
    expect(distToLine(chip.left, chip.top)).toBeLessThan(1);
  });

  it("paints a connection thicker than the old hairline, in both themes", () => {
    const light = globalViewConnectionPaint("good", { dark: false, zoom: 1 });
    const dark = globalViewConnectionPaint("review", { dark: true, zoom: 1 });
    const fitted = globalViewConnectionPaint("good", { dark: true, zoom: 0.25 });
    expect(light.coreWidth).toBeGreaterThan(1.25);
    expect(light.casingWidth).toBeGreaterThan(light.coreWidth);
    expect(light.casingWidth).toBeLessThan(6);
    expect(dark.casing).not.toBe(light.casing);
    expect(dark.core).not.toBe(globalViewConnectionPaint("good", { dark: true, zoom: 1 }).core);
    expect(fitted.coreWidth * 0.25).toBeCloseTo(light.coreWidth, 5);
    expect(fitted.casingWidth * 0.25).toBeCloseTo(light.casingWidth, 5);
  });

  it("drops a Connect that would cover an existing percentage", () => {
    const cells = [
      { key: "a", row: 0, col: 0 },
      { key: "b", row: 0, col: 1 },
      { key: "c", row: 0, col: 2 },
    ];
    const percentages = placeGlobalViewLinkChips(
      cells,
      [{ key: "h-a-b", direction: "h", aCellKey: "a", bCellKey: "b", adjacent: true }],
      tile,
    );
    const connects = placeGlobalViewLinkChips(
      cells,
      [{ key: "h-a-c", direction: "h", aCellKey: "a", bCellKey: "c", adjacent: false }],
      tile,
    );
    expect(connects[0].slotKey).toBe(percentages[0].slotKey);
    expect(omitConnectsOnTakenSlots(percentages, connects)).toEqual([]);
  });

  it("keeps a Connect across a gap when the other percentage only crosses it", () => {
    const cells = [
      { key: "005", row: 0, col: 1 },
      { key: "008", row: 1, col: 0 },
      { key: "007", row: 1, col: 2 },
      { key: "012", row: 2, col: 1 },
    ];
    const percentages = placeGlobalViewLinkChips(
      cells,
      [{ key: "v-005-012", direction: "v", aCellKey: "005", bCellKey: "012", adjacent: false }],
      tile,
    );
    const connects = placeGlobalViewLinkChips(
      cells,
      [{ key: "h-008-007", direction: "h", aCellKey: "008", bCellKey: "007", adjacent: false }],
      tile,
    );
    expect(connects[0].slotKey).toBe(percentages[0].slotKey);
    expect(omitConnectsOnTakenSlots(percentages, connects)).toEqual(connects);
    expect(globalViewConnectCandidates(cells, [], "008", 1, 0).map((item) => item.partnerKey).sort())
      .toEqual(["005", "007", "012"]);
  });
});

describe("globalViewChipStack", () => {
  it("stacks north-south percentages and rows east-west ones", () => {
    expect(globalViewChipStack({ sideA: "north", sideB: "south", direction: "v" })).toBe("v");
    expect(globalViewChipStack({ sideA: "south", sideB: "north", direction: "v" })).toBe("v");
    expect(globalViewChipStack({ sideA: "east", sideB: "west", direction: "h" })).toBe("h");
    expect(globalViewChipStack({ sideA: "west", sideB: "east", direction: "h" })).toBe("h");
  });

  it("parks a turn off the L on more than one loc set", () => {
    const ne = { sideA: "north", sideB: "east", direction: "v" };
    const sw = { sideA: "south", sideB: "west", direction: "h" };
    const nw = { sideA: "north", sideB: "west", direction: "v" };
    const se = { sideA: "south", sideB: "east", direction: "h" };
    expect(globalViewChipStack(ne)).toBe("park");
    expect(globalViewChipStack(sw)).toBe("park");
    expect(globalViewChipStack(nw)).toBe("park");
    expect(globalViewChipStack(se)).toBe("park");
    expect(globalViewParkChipNudge(ne)).toEqual({ dx: 20, dy: -20 });
    expect(globalViewParkChipNudge(sw)).toEqual({ dx: -20, dy: 20 });
    expect(globalViewParkChipNudge({ sideA: "east", sideB: "west" })).toEqual({ dx: 0, dy: 0 });
  });

  it("stacks east-west pills and lays north-south ones as columns", () => {
    const long = "2030% | +203 | -95%";
    const row = globalViewLinkChipBox({
      aCode: "001",
      bCode: "002",
      sideA: "east",
      sideB: "west",
      comparisons: [
        { bound: "EB", text: long },
        { bound: "WB", text: "2843% | +199 | -97%" },
      ],
    });
    const stack = globalViewLinkChipBox({
      aCode: "015",
      bCode: "016",
      sideA: "north",
      sideB: "south",
      comparisons: [
        { bound: "NB", text: long },
        { bound: "SB", text: "2843% | +199 | -97%" },
      ],
    });
    const atr = globalViewLinkChipBox({
      aCode: "001",
      bCode: "a001",
      sideA: "south",
      sideB: "north",
      comparisons: [
        { bound: "NB", text: long },
        { bound: "SB", text: "2843% | +199 | -97%" },
      ],
    });
    expect(row.height).toBe(70);
    expect(stack.width).toBeLessThan(row.width);
    expect(atr.height).toBe(stack.height);
    expect(stack.width).toBeLessThan(globalViewComparisonChipWidth({ bound: "NB", text: long }));
    expect(globalViewComparisonParts({ text: long })).toEqual(["2030%", "+203", "-95%"]);
    expect(globalViewChipBoundLabel("NB → WB")).toBe("NB");
    expect(globalViewChipBoundLabel("EB → SB")).toBe("EB");
    expect(globalViewChipBoundLabel("WB")).toBe("WB");
  });
});

describe("buildGlobalViewPinFileMap", () => {
  const dayFile = (day, loc, et) => ({
    file_name: `26-020098 Cars-${loc}.csv`,
    object_name: `${day}/26-020098 Cars-${loc}.csv`,
    intervals: ["9/12/2024 7:00"],
    movements: ["ET"],
    series: { ET: { values: [et] } },
  });

  it("adds selected day folders together and keeps files in their subfolders", () => {
    const files = [
      dayFile("Day 1 CSV", "001", 100),
      dayFile("Day 2 CSV", "001", 40),
      {
        ...dayFile("Day 1 CSV", "001", 10),
        object_name: "Project/Day 1 CSV/CSV/26-020098 Cars-001.csv",
        file_name: "26-020098 Cars-001.csv",
        series: { ET: { values: [10] } },
      },
    ];
    const both = buildGlobalViewPinFileMap([pinA], labels, files, {
      selectedTypes: ["Cars"],
      selectedDays: ["Day 1 CSV", "Day 2 CSV"],
      showPicker: true,
    });
    expect(both["pin-a"].series.ET.values[0]).toBe(150);

    const dayOne = buildGlobalViewPinFileMap([pinA], labels, files, {
      selectedTypes: ["Cars"],
      selectedDays: ["Day 1 CSV"],
      showPicker: true,
    });
    expect(dayOne["pin-a"].series.ET.values[0]).toBe(110);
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

  it("puts 9:45 in AM, 10:00 and 1:45 in Noon, and 2:00 in PM", () => {
    const file = {
      intervals: ["9/12/2024 9:45", "9/12/2024 10:00", "9/12/2024 13:45", "9/12/2024 14:00"],
      movements: ["ET"],
      series: { ET: { values: [1, 10, 100, 1000] } },
    };
    const map = { "pin-a": file, "pin-b": file };
    expect(globalViewCellsForPeriod(map, "AM")["pin-a"].ET).toBe("1");
    expect(globalViewCellsForPeriod(map, "NOON")["pin-a"].ET).toBe("110");
    expect(globalViewCellsForPeriod(map, "PM")["pin-b"].ET).toBe("1000");
  });

  it("sums a From–To window on more than one loc set", () => {
    const amFile = {
      intervals: ["9/12/2024 7:00", "9/12/2024 7:15", "9/12/2024 8:00"],
      movements: ["ET"],
      series: { ET: { values: [1, 2, 4] } },
    };
    const pmFile = {
      intervals: ["3/1/2025 15:00", "3/1/2025 15:15", "3/1/2025 16:00"],
      movements: ["ET"],
      series: { ET: { values: [10, 20, 40] } },
    };
    expect(globalViewAvailableTimes({ "pin-a": amFile })).toEqual([7 * 60, 7 * 60 + 15, 8 * 60]);
    expect(globalViewAvailableTimes({ "pin-b": pmFile })).toEqual([15 * 60, 15 * 60 + 15, 16 * 60]);
    expect(globalViewPeriodWindow({ "pin-a": amFile }, "AM", { from: 7 * 60, to: 7 * 60 + 15 })).toEqual({
      from: 7 * 60,
      to: 7 * 60 + 15,
    });
    expect(globalViewCellsForPeriod({ "pin-a": amFile }, "AM", { from: 7 * 60, to: 7 * 60 + 15 })["pin-a"].ET).toBe("3");
    expect(globalViewCellsForPeriod({ "pin-b": pmFile }, "PM", { from: 15 * 60, to: 15 * 60 + 15 })["pin-b"].ET).toBe("30");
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

  it("shows a 0 on the study that has no clock, on more than one loc pair", () => {
    const atrA = {
      intervals: ["0:00", "7:00"],
      movements: ["ET"],
      series: { ET: { values: [4, 10] } },
    };
    const tmcA = {
      intervals: ["7:00"],
      movements: ["EL"],
      series: { EL: { values: [10] } },
    };
    const atrB = {
      intervals: ["0:15", "8:00"],
      movements: ["NT"],
      series: { NT: { values: [2, 6] } },
    };
    const tmcB = {
      intervals: ["8:00"],
      movements: ["ST"],
      series: { ST: { values: [6] } },
    };
    const pairA = globalViewIntervalRows(atrA, tmcA, "ET", "WT", 0, 10 * 60);
    const pairB = globalViewIntervalRows(atrB, tmcB, "NT", "NL", 0, 10 * 60);
    expect(pairA.map((row) => row.time)).toEqual(["12:00 am", "7:00 am"]);
    expect(pairA[0]).toMatchObject({ valA: 4, valB: 0 });
    expect(pairA[1]).toMatchObject({ valA: 10, valB: 10 });
    expect(pairB.map((row) => row.time)).toEqual(["12:15 am", "8:00 am"]);
    expect(pairB[0]).toMatchObject({ valA: 2, valB: 0 });
    expect(pairB[1]).toMatchObject({ valA: 6, valB: 6 });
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
