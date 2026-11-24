import { describe, expect, it } from "vitest";
import {
  atrProjectIdFromKmzName,
  ATR_PIN_FILL,
  TMC_PIN_FILL,
  ATR_VOLUME_TYPE,
  applyGlobalViewFlowTypeSelection,
  globalViewAtrClassHint,
  reconcileGlobalViewFlowTypeToggle,
  atrFileForIterate,
  atrFileForPin,
  atrIteratePanelSections,
  mapPinFillColor,
  atrFilesForCountDays,
  allFlowFilterStudy,
  globalViewFlowTypes,
  globalViewSelectedFlowTypes,
  keepAtrFilesInPinMap,
  atrViewToggleLabel,
  atrViewToggleTitle,
  atrViewToggleLabelClass,
  atrViewSideLabelClass,
  atrViewToggleTrackClass,
  flowTypeIsSelected,
  flowTypeSelectHint,
  pinsForStreetView,
  resolveAtrFilesForPin,
  streetPreviewFollowMapPosition,
  streetPreviewLocatorPins,
} from "../../../src/lib/atrView.js";
import { startSlotValues } from "../../../src/lib/flowCompareCore.js";

const atrFile = (locIndex, intervals = ["5/5/2026 7:00", "5/5/2026 7:15"]) => ({
  file_name: `26-770146 Volume-${locIndex}`,
  loc_index: locIndex,
  movements: ["NT", "ST"],
  intervals,
  series: { NT: { values: intervals.map(() => 10) }, ST: { values: intervals.map(() => 20) } },
});

describe("atrView", () => {
  it("reads the ATR project ID from the KMZ file name", () => {
    expect(atrProjectIdFromKmzName("26-770145 ATR Google Map.kmz")).toBe("26-770145");
    expect(atrProjectIdFromKmzName("ATR stations.kml")).toBe("");
  });

  it("paints an ATR map pin red only when it has data, yellow when it has none", () => {
    expect(mapPinFillColor({ atr: true, matched: true })).toBe(ATR_PIN_FILL);
    expect(mapPinFillColor({ atr: true, matched: false })).toBe("#eab308");
    expect(mapPinFillColor({ atr: false, matched: true })).toBe(TMC_PIN_FILL);
    expect(mapPinFillColor({ inScope: false, atr: true })).toBe("#9ca3af");
  });

  it("turns a selected ATR pin yellow in iterate mode, same as TMC", () => {
    expect(mapPinFillColor({ atr: true, matched: true, checked: true })).toBe("#d97706");
    expect(mapPinFillColor({ atr: false, matched: true, checked: true })).toBe("#d97706");
  });

  it("prefers the current project when a KMZ name has two project IDs", () => {
    expect(atrProjectIdFromKmzName("26-240035 26-770145 ATR Google Map.kmz", "26-770145")).toBe("26-770145");
    expect(atrProjectIdFromKmzName("26-240035 26-770145 ATR Google Map.kmz")).toBe("26-240035");
  });

  it("names the view switch ATR/ADT or TMC", () => {
    expect(atrViewToggleLabel(true)).toBe("ATR/ADT");
    expect(atrViewToggleLabel(false)).toBe("TMC");
  });

  it("names both hover titles Show, never Back", () => {
    expect(atrViewToggleTitle(false)).toBe("Show the ATR/ADT View");
    expect(atrViewToggleTitle(true)).toBe("Show the TMC View");
  });

  it("paints the ATR/ADT switch red and the TMC switch yellow", () => {
    expect(atrViewToggleTrackClass(true, true)).toMatch(/bg-red-600/);
    expect(atrViewToggleTrackClass(false, true)).toMatch(/bg-yellow-500/);
    expect(atrViewToggleLabelClass(true, true)).toMatch(/text-red/);
    expect(atrViewToggleLabelClass(false, true)).toMatch(/text-yellow/);
  });

  it("colors only the active TMC or ATR/ADT label", () => {
    expect(atrViewSideLabelClass(false, false, true)).toMatch(/text-yellow/);
    expect(atrViewSideLabelClass(true, false, true)).toMatch(/text-slate/);
    expect(atrViewSideLabelClass(true, true, true)).toMatch(/text-red/);
    expect(atrViewSideLabelClass(false, true, true)).toMatch(/text-slate/);
    expect(atrViewSideLabelClass(false, false, false)).toMatch(/text-yellow/);
    expect(atrViewSideLabelClass(true, true, false)).toMatch(/text-red/);
  });

  it("names the one ATR flow type Volume", () => {
    expect(ATR_VOLUME_TYPE).toBe("Volume");
  });

  it("treats ATR Volume or a declared class as a selected flow type, not TMC Bikes/Cars/HT", () => {
    expect(flowTypeIsSelected({ atrView: true, volumeOn: true, selectedTypes: [] })).toBe(true);
    expect(flowTypeIsSelected({ atrView: true, volumeOn: false, classes: ["FHWA1"], selectedTypes: [] })).toBe(true);
    expect(flowTypeIsSelected({ atrView: true, volumeOn: false, classes: [], selectedTypes: [] })).toBe(false);
    expect(flowTypeIsSelected({ atrView: false, volumeOn: true, selectedTypes: [] })).toBe(false);
    expect(flowTypeIsSelected({ atrView: false, selectedTypes: ["Cars"] })).toBe(true);
    expect(flowTypeSelectHint(true)).toMatch(/Volume or a declared class/);
    expect(flowTypeSelectHint(false)).toMatch(/Bikes, Cars, or HT/);
  });

  it("matches an ATR pin to its own TRJ file and nothing else", () => {
    const files = [atrFile("a001"), atrFile("a002")];
    expect(resolveAtrFilesForPin("a001", files).map((f) => f.loc_index)).toEqual(["a001"]);
    expect(resolveAtrFilesForPin("A002", files).map((f) => f.loc_index)).toEqual(["a002"]);
    expect(resolveAtrFilesForPin("001", files)).toEqual([]);
  });

  it("matches a001 to an ATR volume file stored as DB 001", () => {
    const files = [{ ...atrFile("001"), location_id: "001" }];
    expect(resolveAtrFilesForPin("a001", files).map((f) => f.loc_index)).toEqual(["001"]);
  });

  it("gives an ATR volume while Volume is checked, including after switching to TMC tools", () => {
    const files = [atrFile("a001")];
    expect(atrFileForPin("a001", files, { volumeOn: false })).toBeNull();
    expect(atrFileForPin("a001", files, { volumeOn: true })).toBe(files[0]);
    expect(atrFileForPin("a009", files, { volumeOn: true })).toBeNull();
  });

  it("fills the four ATR boxes from through volume in the shared time window", () => {
    const file = atrFileForPin("a001", [atrFile("a001")], { volumeOn: true });
    const values = startSlotValues(file, 7 * 60, 7 * 60 + 15);
    expect(values.NL).toBe("40");
    expect(values.NT).toBe("20");
    expect(values.SL).toBe("40");
    expect(values.ST).toBe("20");
  });

  it("sums ATR iterate rows at the same clock time across selected days, on two loc sets", () => {
    const volume = atrFile("a001", ["5/5/2026 7:00", "5/6/2026 7:00", "5/6/2026 7:15"]);
    volume.series.NT.values = [10, 4, 1];
    volume.series.ST.values = [20, 6, 2];
    const summed = atrFileForIterate(volume);
    expect(summed.intervals).toEqual(["5/5/2026 7:00", "5/6/2026 7:15"]);
    expect(summed.series.NT.values).toEqual([14, 1]);
    expect(summed.series.ST.values).toEqual([26, 2]);

    const classFile = {
      file_name: "26-430064 Volume-a004",
      loc_index: "a004",
      movements: ["ET", "WT"],
      intervals: ["11/1/2026 8:00", "11/2/2026 8:00"],
      series: { ET: { values: [8, 3] }, WT: { values: [5, 2] } },
    };
    const classSummed = atrFileForIterate(classFile);
    expect(classSummed.series.ET.values).toEqual([11]);
    expect(classSummed.series.WT.values).toEqual([7]);
    expect(startSlotValues(classSummed, 8 * 60, 8 * 60).EL).toBe(startSlotValues(classFile, 8 * 60, 8 * 60).EL);
  });

  it("keeps combined class iterate clocks off the Cars-only first stamps, on two loc sets", () => {
    const ns = atrFile("a001", ["5/5/2026 7:00", "5/5/2026 7:15", "5/6/2026 7:00", "5/6/2026 7:15"]);
    ns.class_series = {
      NT: {
        FHWA2: { values: [40, 41, 8, 9] },
        FHWA5: { values: [6, 7, 3, 2] },
      },
      ST: {
        FHWA2: { values: [20, 21, 4, 5] },
        FHWA5: { values: [2, 1, 1, 1] },
      },
    };
    const cars = atrFileForPin("a001", [ns], { volumeOn: false, classes: ["FHWA2"] });
    const all = atrFileForPin("a001", [ns], { volumeOn: false, classes: ["FHWA2", "FHWA5"] });
    const carsIt = atrFileForIterate(cars);
    const allIt = atrFileForIterate(all);
    expect(allIt.series.NT.values[0]).toBe(40 + 8 + 6 + 3);
    expect(allIt.series.NT.values[1]).toBe(41 + 9 + 7 + 2);
    expect(allIt.series.NT.values[0]).not.toBe(carsIt.series.NT.values[0]);
    expect(allIt.series.NT.values[1]).not.toBe(carsIt.series.NT.values[1]);

    const ew = atrFile("a004", ["11/1/2026 8:00", "11/1/2026 8:15"]);
    ew.movements = ["ET", "WT"];
    ew.series = { ET: { values: [0, 0] }, WT: { values: [0, 0] } };
    ew.class_series = {
      ET: { FHWA2: { values: [10, 11] }, FHWA5: { values: [4, 5] } },
      WT: { FHWA2: { values: [3, 2] }, FHWA5: { values: [1, 1] } },
    };
    const ewAll = atrFileForIterate(atrFileForPin("a004", [ew], { volumeOn: false, classes: ["FHWA2", "FHWA5"] }));
    expect(ewAll.series.ET.values).toEqual([14, 16]);
  });

  it("leaves a one-day ATR file unchanged for iterate", () => {
    const oneDay = atrFile("a005", ["11/3/2026 8:00", "11/3/2026 8:15"]);
    expect(atrFileForIterate(oneDay)).toBe(oneDay);
  });

  it("uses each bound's IN when ATR iterate pins are not a fit, on two loc sets", () => {
    const same = atrIteratePanelSections("NB", "NB", false, "", "");
    expect(same).toHaveLength(1);
    expect(same[0].slotA).toBe("ST");
    expect(same[0].slotB).toBe("ST");

    const ns = atrIteratePanelSections("NB", "SB", false, "", "");
    expect(ns[0].slotA).toBe("ST");
    expect(ns[0].slotB).toBe("NL");

    const ew = atrIteratePanelSections("EB", "WB", false, "east", "west");
    expect(ew[0].slotA).toBe("WT");
    expect(ew[0].slotB).toBe("EL");

    const linked = atrIteratePanelSections("NB", "NB", true, "north", "south");
    expect(linked[0].slotA).toBe("NT");
    expect(linked[0].slotB).toBe("ST");
  });

  it("keeps only the count days the ATR picker has selected, on two loc sets", () => {
    const a001 = [atrFile("a001", ["5/5/2026 7:00", "5/6/2026 7:00"])];
    const a004 = [atrFile("a004", ["10/15/2026 7:00", "10/16/2026 7:00"])];
    const nsScope = {
      showPicker: true,
      days: ["5/5/2026", "5/6/2026"],
      keyByDay: { "5/5/2026": "2026-05-05", "5/6/2026": "2026-05-06" },
    };
    const ewScope = {
      showPicker: true,
      days: ["10/15/2026", "10/16/2026"],
      keyByDay: { "10/15/2026": "2026-10-15", "10/16/2026": "2026-10-16" },
    };
    const [keptNs] = atrFilesForCountDays(a001, ["5/6/2026"], nsScope);
    expect(keptNs.intervals).toEqual(["5/6/2026 7:00"]);
    expect(keptNs.series.NT.values).toEqual([10]);
    const [keptEw] = atrFilesForCountDays(a004, ["10/15/2026"], ewScope);
    expect(keptEw.intervals).toEqual(["10/15/2026 7:00"]);
    expect(atrFilesForCountDays(a001, null, { showPicker: false })).toBe(a001);
  });

  it("does not let a TMC overlay steal ATR date and time tools", () => {
    const atrFiles = [atrFile("a001"), atrFile("a002")];
    const tmcFiles = [{ file_name: "Cars-001.csv", intervals: ["3/3/2026 7:00"] }];
    expect(allFlowFilterStudy({ atrView: true, atrFiles, tmcFiles })).toBe("atr");
    expect(allFlowFilterStudy({ atrView: false, atrFiles, tmcFiles })).toBe("tmc");
    expect(allFlowFilterStudy({ atrView: true, atrFiles, tmcFiles: [] })).toBe("atr");
    expect(allFlowFilterStudy({ atrView: false, atrFiles: [], tmcFiles })).toBe("tmc");
    expect(allFlowFilterStudy({ atrView: true, atrFiles, tmcFiles: [{ file_name: "Cars-004.csv" }] })).toBe("atr");
  });

  it("puts ATR volume back after Global View rebuilds TMC files without TMC day slicing", () => {
    const file = atrFile("a001", ["5/5/2026 7:00", "5/6/2026 7:00"]);
    const pins = [{ id: "tmc" }, { id: "atr" }];
    const labels = { tmc: "001", atr: "a001" };
    const kept = keepAtrFilesInPinMap(
      { tmc: { file_name: "Cars-001" } },
      pins,
      labels,
      { atr: file },
    );
    expect(kept.tmc.file_name).toBe("Cars-001");
    expect(kept.atr.intervals).toEqual(["5/5/2026 7:00", "5/6/2026 7:00"]);
  });

  it("lists ATR stations in the ATR/ADT Street View and TMC pins in the TMC one", () => {
    const pins = [
      { id: "p1" },
      { id: "p2" },
      { id: "p3", locationKey: "atr:a001" },
    ];
    const labels = { p1: "001", p2: "002", p3: "a001" };
    expect(pinsForStreetView(pins, labels, false).map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(pinsForStreetView(pins, labels, true).map((p) => p.id)).toEqual(["p3"]);
  });

  it("follows the Street View pose on the map, else the pin, on two loc sets", () => {
    expect(streetPreviewFollowMapPosition(null, 34.07, -118.02)).toEqual({ lat: 34.07, lng: -118.02 });
    expect(streetPreviewFollowMapPosition({ lat: 40.71, lng: -74.01 }, 34.07, -118.02)).toEqual({
      lat: 40.71,
      lng: -74.01,
    });
    expect(streetPreviewFollowMapPosition({ heading: 90 }, null, null)).toBeNull();
  });

  it("keeps study pins on the Street View follow map for two loc sets", () => {
    const tmc = streetPreviewLocatorPins(
      [
        { id: "p1", lat: 34.07, lng: -118.02, inScope: false },
        { id: "p2", lat: 34.08, lng: -118.03 },
        { id: "skip", lat: null, lng: null },
      ],
      { p1: "015", p2: "016" },
      { p1: "Main / First" },
    );
    expect(tmc.map((pin) => pin.id)).toEqual(["p1", "p2"]);
    expect(tmc[0].fill).toBe(TMC_PIN_FILL);
    expect(tmc[1].fill).toBe(TMC_PIN_FILL);
    expect(tmc[0].title).toBe("Main / First");

    const mixed = streetPreviewLocatorPins(
      [
        { id: "a", lat: 40.71, lng: -74.01, locationKey: "atr:a003" },
        { id: "b", lat: 40.72, lng: -74.02 },
      ],
      { a: "a003", b: "001" },
    );
    expect(mixed.find((pin) => pin.id === "a").fill).toBe(ATR_PIN_FILL);
    expect(mixed.find((pin) => pin.id === "b").fill).toBe(TMC_PIN_FILL);
  });

  it("puts Volume in the Global View header for an ATR volume study, and TMC types beside it when both exist", () => {
    expect(globalViewFlowTypes({ atrStudy: true })).toEqual(["Volume"]);
    expect(globalViewFlowTypes({
      atrStudy: true,
      hasTmc: true,
      tmcTypes: ["Bikes", "Cars", "HT"],
    })).toEqual(["Volume", "Bikes", "Cars", "HT"]);
    expect(globalViewFlowTypes({
      hasTmc: true,
      tmcTypes: ["Bikes", "Cars"],
    })).toEqual(["Bikes", "Cars"]);
  });

  it("puts declared class groups in the Global View header, sharing TMC buttons when both exist", () => {
    const groups = [
      { label: "Cars", classes: ["FHWA2"], on: true },
      { label: "Duals", classes: ["FHWA5"], on: false },
    ];
    expect(globalViewFlowTypes({
      atrStudy: true,
      atrClassKeys: ["FHWA2", "FHWA5"],
      atrClassGroups: groups,
    })).toEqual(["Volume", "Cars", "Duals"]);
    expect(globalViewFlowTypes({
      atrStudy: true,
      hasTmc: true,
      tmcTypes: ["Bikes", "Cars", "HT"],
      atrClassKeys: ["FHWA2", "FHWA5"],
      atrClassGroups: groups,
    })).toEqual(["Volume", "Bikes", "Cars", "HT", "Duals"]);
    expect(globalViewFlowTypes({
      hasTmc: true,
      hasAtr: true,
      tmcTypes: ["Bikes", "Cars"],
      atrClassKeys: ["FHWA4", "FHWA9"],
      atrClassGroups: [{ label: "Buses", classes: ["FHWA4"], on: true }],
    })).toEqual(["Volume", "Bikes", "Cars", "Buses"]);
  });

  it("notes that ATR counts stay on Volume until a class combination exists", () => {
    expect(globalViewAtrClassHint({
      atrClassKeys: ["FHWA2", "FHWA5"],
      atrClassGroups: [],
    })).toMatch(/stay on Volume/i);
    expect(globalViewAtrClassHint({
      atrClassKeys: ["FHWA9"],
      atrClassGroups: [{ label: "TTST", classes: ["FHWA9"], on: true }],
      atrVolumeOn: true,
    })).toMatch(/Uncheck Volume to follow TMC/i);
    expect(globalViewAtrClassHint({
      atrClassKeys: ["FHWA9"],
      atrClassGroups: [{ label: "TTST", classes: ["FHWA9"], on: true }],
    })).toBe("");
    expect(globalViewAtrClassHint({ atrClassKeys: [] })).toBe("");
  });

  it("keeps Volume on when a vehicle type is checked, on two loc sets", () => {
    expect(reconcileGlobalViewFlowTypeToggle(
      ["Volume", "Cars"],
      ["Volume", "Cars", "Duals"],
      ["Cars", "Duals"],
    )).toEqual(["Volume", "Cars", "Duals"]);
    expect(reconcileGlobalViewFlowTypeToggle(
      ["Volume", "Bikes"],
      ["Volume", "Bikes", "TTST"],
      ["TTST"],
    )).toEqual(["Volume", "Bikes", "TTST"]);
    expect(reconcileGlobalViewFlowTypeToggle(
      ["Volume", "Cars", "Buses"],
      ["Cars", "Buses"],
      ["Cars", "Buses"],
    )).toEqual(["Cars", "Buses"]);
  });

  it("checks Volume, TMC types, and declared groups independently in the Global View header", () => {
    expect(globalViewSelectedFlowTypes({
      flowTypes: ["Volume", "Bikes", "Cars"],
      tmcSelected: ["Cars"],
      atrVolumeOn: true,
    })).toEqual(["Volume", "Cars"]);
    expect(globalViewSelectedFlowTypes({
      flowTypes: ["Bikes", "Cars", "Duals"],
      tmcSelected: ["Bikes", "Cars"],
      atrClassGroups: [
        { label: "Cars", classes: ["FHWA2"], on: true },
        { label: "Duals", classes: ["FHWA5"], on: false },
      ],
    })).toEqual(["Bikes", "Cars"]);
  });

  it("applies a Global View checkbox change to Volume, TMC types, and declared class groups", () => {
    const groups = [
      { label: "Cars", classes: ["FHWA2"], on: true },
      { label: "Duals", classes: ["FHWA5"], on: false },
    ];
    expect(applyGlobalViewFlowTypeSelection(["Volume", "Cars"], {
      tmcTypes: ["Bikes", "Cars", "HT"],
      atrStudy: true,
    })).toEqual({
      volumeOn: true,
      selectedTypes: ["Cars"],
      groups: undefined,
    });
    expect(applyGlobalViewFlowTypeSelection(["Volume", "Cars", "Duals"], {
      tmcTypes: ["Bikes", "Cars", "HT"],
      atrStudy: true,
      atrClassKeys: ["FHWA2", "FHWA5"],
      atrClassGroups: groups,
    })).toEqual({
      volumeOn: true,
      selectedTypes: ["Cars"],
      groups: [
        { label: "Cars", classes: ["FHWA2"], on: false },
        { label: "Duals", classes: ["FHWA5"], on: false },
      ],
    });
    expect(applyGlobalViewFlowTypeSelection(["Cars", "Duals"], {
      tmcTypes: ["Bikes", "Cars", "HT"],
      atrStudy: true,
      atrClassKeys: ["FHWA2", "FHWA5"],
      atrClassGroups: groups,
    })).toEqual({
      volumeOn: false,
      selectedTypes: ["Cars"],
      groups: [
        { label: "Cars", classes: ["FHWA2"], on: true },
        { label: "Duals", classes: ["FHWA5"], on: true },
      ],
    });
    expect(applyGlobalViewFlowTypeSelection(["Volume", "Cars", "Buses"], {
      tmcTypes: ["Bikes", "Cars"],
      atrClassKeys: ["FHWA4"],
      atrClassGroups: [{ label: "Buses", classes: ["FHWA4"], on: true }],
    })).toEqual({
      volumeOn: true,
      selectedTypes: ["Cars"],
      groups: [{ label: "Buses", classes: ["FHWA4"], on: false }],
    });
    expect(applyGlobalViewFlowTypeSelection(["Cars", "Buses"], {
      tmcTypes: ["Bikes", "Cars"],
      atrClassKeys: ["FHWA4"],
      atrClassGroups: [{ label: "Buses", classes: ["FHWA4"], on: false }],
    })).toEqual({
      volumeOn: false,
      selectedTypes: ["Cars"],
      groups: [{ label: "Buses", classes: ["FHWA4"], on: true }],
    });
  });
});
