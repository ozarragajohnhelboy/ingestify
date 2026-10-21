import { describe, expect, it } from "vitest";
import { mergeFlowFiles, startSlotValues } from "../../../src/lib/flowCompareCore.js";
import { iterateBoundsForApproaches } from "../../../src/lib/iterateDirectionCompare.js";
import {
  AUTO_PLOT_ARROW_TEMPLATES,
  approachMovementSummary,
  boundFigureLegend,
  buildGridMapArrowRows,
  isEphemeralBoundRevealLayout,
  liveTravelApproaches,
  locationTravelApproaches,
  travelApproachesIncludingTurns,
  nextFigureBoundApproach,
  figureRevealApproaches,
  boundRevealShowsApproach,
  physicalSidesFromTravel,
  physicalSidesFromSlotValues,
  connectionVolumeSides,
} from "../../../src/lib/pinDirectionList.js";

const FROM = 7 * 60;
const TO = 7 * 60;

function mockFile(seriesByMv) {
  const movements = Object.keys(seriesByMv);
  return {
    file_name: "Bikes-004.csv",
    movements,
    intervals: ["01/01/2024 07:00"],
    series: Object.fromEntries(
      movements.map((mv) => [mv, { values: [seriesByMv[mv]] }]),
    ),
  };
}

describe("bike flow arrows", () => {
  it("auto-plots through only by default", () => {
    const file = mockFile({
      NT: 12, NL: 4, NR: 3, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    const rows = buildGridMapArrowRows(file, FROM, TO, {
      templates: AUTO_PLOT_ARROW_TEMPLATES,
      approaches: ["north"],
    });
    expect(rows.map((r) => r.code).sort()).toEqual(["NT"]);
    expect(AUTO_PLOT_ARROW_TEMPLATES).toEqual(["through"]);
  });

  it("auto-plots through on a tip that shows In/Out even when that bound T is 0", () => {
    // North tip shows south-out (NT slot) from northbound traffic. Southbound T
    // is 0, but the north tip still has counts → ST through must still seed.
    const file = mockFile({
      NT: 100, NL: 0, NR: 0, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 40, EL: 0, ER: 0, EU: 0,
      WT: 40, WL: 0, WR: 0, WU: 0,
    });
    const slotValues = startSlotValues(file, FROM, TO);
    const rows = buildGridMapArrowRows(file, FROM, TO, {
      templates: AUTO_PLOT_ARROW_TEMPLATES,
      approaches: ["north", "east", "west"],
      slotValues,
    });
    const codes = rows.map((r) => r.code).sort();
    expect(codes).toContain("NT");
    expect(codes).toContain("ST");
  });

  it("plots L/R/U when bound-reveal templates are requested", () => {
    const file = mockFile({
      NT: 12, NL: 4, NR: 3, NU: 5,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    const rows = buildGridMapArrowRows(file, FROM, TO, {
      templates: ["through", "left", "right", "uturn"],
      approaches: ["north"],
    });
    expect(rows.map((r) => r.code).sort()).toEqual(["NL", "NR", "NT", "NU"]);
  });

  it("does not auto-plot U-turn with default templates", () => {
    const file = mockFile({
      NT: 12, NL: 4, NR: 3, NU: 5,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    const rows = buildGridMapArrowRows(file, FROM, TO, {
      templates: AUTO_PLOT_ARROW_TEMPLATES,
      approaches: ["north"],
    });
    expect(rows.map((r) => r.code).sort()).toEqual(["NT"]);
    expect(AUTO_PLOT_ARROW_TEMPLATES).not.toContain("uturn");
  });

  it("toggles the same bound off and switches to a new bound", () => {
    expect(nextFigureBoundApproach(null, "north")).toBe("north");
    expect(nextFigureBoundApproach("north", "north")).toBeNull();
    expect(nextFigureBoundApproach("north", null)).toBeNull();
    expect(nextFigureBoundApproach("north", "south")).toBe("south");
    expect(nextFigureBoundApproach("NORTH", "North")).toBeNull();
    expect(nextFigureBoundApproach(null, "all")).toBe("all");
    expect(nextFigureBoundApproach("all", "all")).toBeNull();
    expect(nextFigureBoundApproach("north", "all")).toBe("all");
    expect(nextFigureBoundApproach("all", "south")).toBe("south");
  });

  it("reveals every approach for All and one approach otherwise", () => {
    expect(figureRevealApproaches("all")).toEqual(["north", "south", "east", "west"]);
    expect(figureRevealApproaches("north")).toEqual(["north"]);
    expect(figureRevealApproaches(null)).toEqual([]);
    expect(boundRevealShowsApproach("all", "west")).toBe(true);
    expect(boundRevealShowsApproach("north", "west")).toBe(false);
    expect(boundRevealShowsApproach("north", "north")).toBe(true);
    expect(boundRevealShowsApproach(null, "north")).toBe(false);
  });

  it("treats auto L/R/U as ephemeral and keeps manual placements", () => {
    expect(isEphemeralBoundRevealLayout({ id: "north-left", template: "left" })).toBe(true);
    expect(isEphemeralBoundRevealLayout({ id: "north-through", template: "through" })).toBe(false);
    expect(isEphemeralBoundRevealLayout({ id: "manual-left-1", template: "left" })).toBe(false);
  });

  it("does not plot arrows when every bike movement is zero", () => {
    const file = mockFile({
      NT: 0, NL: 0, NR: 0, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    const rows = buildGridMapArrowRows(file, FROM, TO, {
      templates: AUTO_PLOT_ARROW_TEMPLATES,
      approaches: ["north", "south", "east", "west"],
      geometryApproaches: ["north", "east", "west"],
    });
    expect(rows).toEqual([]);
  });

  it("data summary still lists every bound even when values are 0", () => {
    const file = mockFile({
      NT: 0, NL: 0, NR: 0, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 2, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    const summary = approachMovementSummary(file, FROM, TO);
    expect(summary.map((s) => s.bound)).toEqual(["NB", "SB", "EB", "WB"]);
    expect(summary.find((s) => s.bound === "EB").turns.find((t) => t.code === "ET")?.value).toBe(2);
    expect(summary.find((s) => s.bound === "NB").turns.find((t) => t.code === "NT")?.value).toBe(0);
  });

  it("all-zero file by itself is not a leg — column names do not invent arms", () => {
    const empty = mockFile({
      NT: 0, NL: 0, NR: 0, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    expect(locationTravelApproaches(empty)).toEqual([]);
    expect(physicalSidesFromTravel(locationTravelApproaches(empty))).toEqual([]);
  });

  it("loc legs use every flow type at the loc, not the selected type", () => {
    const bikes = mockFile({
      NT: 0, NL: 0, NR: 0, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    bikes.file_name = "Bikes-001.csv";
    const cars = mockFile({
      NT: 10, NL: 1, NR: 1, NU: 0,
      ST: 8, SL: 1, SR: 1, SU: 0,
      ET: 6, EL: 1, ER: 1, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    cars.file_name = "Cars-001.csv";
    const loc = mergeFlowFiles([bikes, cars]);
    expect(locationTravelApproaches(loc)).toEqual(["north", "south", "east"]);
    expect(physicalSidesFromTravel(locationTravelApproaches(loc)))
      .toEqual(["north", "south", "west"]);
    expect(buildGridMapArrowRows(bikes, FROM, TO, {
      templates: AUTO_PLOT_ARROW_TEMPLATES,
      approaches: ["north", "south", "east", "west"],
    })).toEqual([]);
  });

  it("a bound that is 0 in every flow type at the loc is not a leg", () => {
    const bikes = mockFile({
      NT: 0, NL: 0, NR: 0, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    const trucks = mockFile({
      NT: 0, NL: 0, NR: 0, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    expect(locationTravelApproaches(mergeFlowFiles([bikes, trucks]))).toEqual([]);
  });

  it("ignores peds 3-letter directions so they never plot as All Flow arrows", () => {
    const file = mockFile({
      NEB: 8, NWB: 6, SEB: 4, SWB: 3, ENB: 2, ESB: 1, WNB: 5, WSB: 7,
    });
    const rows = buildGridMapArrowRows(file, FROM, TO, {
      templates: AUTO_PLOT_ARROW_TEMPLATES,
      approaches: ["north", "south", "east", "west"],
    });
    expect(rows).toEqual([]);
    expect(liveTravelApproaches(file, FROM, TO)).toEqual([]);
    expect(approachMovementSummary(file, FROM, TO)).toEqual([]);
  });

  it("leaves only the zero bound's own arm unlit", () => {
    // SB is the quiet bound, so the north arm it enters through stays shaded.
    const file = mockFile({ NT: 4, ST: 0, ET: 3, WT: 2 });
    expect(physicalSidesFromTravel(liveTravelApproaches(file, FROM, TO)))
      .toEqual(["south", "east", "west"]);
  });

  it("lights the east/west tips from In/Out chips sitting on those arms", () => {
    expect(physicalSidesFromSlotValues({
      EL: "1258",
      ET: "339",
      WL: "1558",
      WT: "366",
      NL: "0",
      NT: "0",
      SL: "0",
      ST: "0",
    })).toEqual(["east", "west"]);
  });

  it("keeps a counted east/west arm active for Edit Connections", () => {
    const file017 = mockFile({
      NL: 10, NT: 10, NR: 0, NU: 0,
      SL: 10, ST: 10, SR: 0, SU: 0,
      EL: 0, ET: 0, ER: 0, EU: 0,
      WL: 20, WT: 20, WR: 0, WU: 0,
    });
    const sides = connectionVolumeSides(file017, file017, FROM, TO, "north");
    expect(sides).toContain("east");
    expect(sides).toContain("west");
  });

  it("maps a Data Summary bound to the arrows shown on the figure", () => {
    const legend = boundFigureLegend("WB");
    expect(legend.bound).toBe("WB");
    expect(legend.approach).toBe("west");
    expect(legend.entrySide).toBe("east");
    expect(legend.entryLetter).toBe("E");
    expect(legend.turns.map((t) => t.code)).toEqual(["WL", "WT", "WR", "WU"]);
    expect(legend.turns.find((t) => t.turn === "T")?.color).toBe("#2563eb");
    expect(boundFigureLegend("north").bound).toBe("NB");
    const remapped = boundFigureLegend("NB", "east");
    expect(remapped.bound).toBe("NB");
    expect(remapped.approach).toBe("north");
    expect(remapped.travelName).toBe("northbound");
    expect(remapped.entrySide).toBe("west");
    expect(remapped.entryLetter).toBe("S");
    expect(remapped.turns.map((t) => t.code)).toEqual(["NL", "NT", "NR", "NU"]);
  });

  it("keeps EB available when the west leg is missing but a turn still goes east", () => {
    const file = mockFile({
      NL: 0, NT: 8, NR: 4, NU: 0,
      SL: 3, ST: 6, SR: 0, SU: 0,
      EL: 0, ET: 0, ER: 0, EU: 0,
      WL: 5, WT: 5, WR: 0, WU: 0,
    });
    expect(locationTravelApproaches(file)).not.toContain("east");
    expect(physicalSidesFromTravel(locationTravelApproaches(file))).not.toContain("west");
    expect(travelApproachesIncludingTurns(file)).toEqual(["north", "south", "east", "west"]);
    expect(iterateBoundsForApproaches(travelApproachesIncludingTurns(file))).toEqual(["NB", "SB", "EB", "WB"]);

    const quiet = mockFile({
      NL: 0, NT: 8, NR: 0, NU: 0,
      SL: 0, ST: 6, SR: 0, SU: 0,
      EL: 0, ET: 0, ER: 0, EU: 0,
      WL: 5, WT: 5, WR: 0, WU: 0,
    });
    expect(travelApproachesIncludingTurns(quiet)).not.toContain("east");
    expect(iterateBoundsForApproaches(travelApproachesIncludingTurns(quiet))).toEqual(["NB", "SB", "WB"]);
  });
});
