import { describe, expect, it } from "vitest";
import {
  ATR_CLASS_GROUP_LABELS,
  activeAtrClasses,
  atrClassKeysForFiles,
  atrFileForClasses,
  declareAtrClassGroup,
  removeAtrClassGroup,
  toggleAtrClassGroup,
  undeclaredAtrClassKeys,
  sanitizeAtrClassGroups,
  defaultAtrClassGroups,
  atrClassGroupsOrDefault,
} from "../../../src/lib/atrClassGroups.js";
import { atrFileForIterate, atrFileForPin } from "../../../src/lib/atrView.js";
import { filterFilesByCountDays, inspectCountDayScope } from "../../../src/lib/uploadDayScope.js";

const FILE = {
  file_name: "a001",
  loc_index: "a001",
  intervals: ["3/17/2026 6:00", "3/17/2026 6:15"],
  movements: ["NT"],
  series: { NT: { values: [10, 12] } },
  class_keys: ["FHWA2", "FHWA1"],
  class_series: {
    NT: {
      FHWA1: { values: [1, 2] },
      FHWA2: { values: [4, null] },
      FHWA3: { values: [5, 10] },
    },
  },
};

describe("ATR class groups", () => {
  it("offers Buses with the other vehicle labels", () => {
    expect(ATR_CLASS_GROUP_LABELS).toEqual(["Bikes", "Cars", "Buses", "Duals", "HT", "TTST"]);
  });

  it("keeps a declared Buses group on save", () => {
    expect(sanitizeAtrClassGroups([
      { label: "Buses", classes: ["FHWA4"], on: true },
      { label: "Cars", classes: ["FHWA2"], on: true },
    ])).toEqual([
      { label: "Buses", classes: ["FHWA4"], on: true },
      { label: "Cars", classes: ["FHWA2"], on: true },
    ]);
  });

  it("lists the classes found in the files in order", () => {
    expect(atrClassKeysForFiles([FILE, { class_keys: ["FHWA13", "FHWA1"] }, {}])).toEqual(["FHWA1", "FHWA2", "FHWA13"]);
  });

  it("declares a group and moves a class out of another group", () => {
    const cars = declareAtrClassGroup([], "Cars", ["FHWA2", "FHWA1"]);
    expect(cars).toEqual([{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: true }]);
    const next = declareAtrClassGroup(cars, "Bikes", ["FHWA1"]);
    expect(next).toEqual([
      { label: "Cars", classes: ["FHWA2"], on: true },
      { label: "Bikes", classes: ["FHWA1"], on: true },
    ]);
    expect(declareAtrClassGroup(next, "Cars", ["FHWA3"])[0].classes).toEqual(["FHWA2", "FHWA3"]);
    expect(declareAtrClassGroup(next, "", ["FHWA3"])).toBe(next);
    expect(declareAtrClassGroup(next, "HT", [])).toBe(next);
  });

  it("drops a group that loses all its classes", () => {
    const groups = declareAtrClassGroup(declareAtrClassGroup([], "Cars", ["FHWA1"]), "Bikes", ["FHWA1"]);
    expect(groups.map((group) => group.label)).toEqual(["Bikes"]);
  });

  it("removes and toggles groups, and only switched-on groups count", () => {
    let groups = declareAtrClassGroup([], "Cars", ["FHWA1"]);
    groups = declareAtrClassGroup(groups, "HT", ["FHWA5"]);
    expect(activeAtrClasses(groups)).toEqual(["FHWA1", "FHWA5"]);
    groups = toggleAtrClassGroup(groups, "HT", false);
    expect(activeAtrClasses(groups)).toEqual(["FHWA1"]);
    expect(removeAtrClassGroup(groups, "Cars").map((group) => group.label)).toEqual(["HT"]);
  });

  it("adds the chosen classes together for each movement and interval", () => {
    const file = atrFileForClasses(FILE, ["FHWA1", "FHWA2"]);
    expect(file.series.NT.values).toEqual([5, 2]);
    expect(file.movements).toEqual(["NT"]);
    expect(atrFileForClasses(FILE, ["FHWA9"]).series.NT.values).toEqual([null, null]);
  });

  it("has no class file without class data or classes", () => {
    expect(atrFileForClasses({ ...FILE, class_series: undefined }, ["FHWA1"])).toBeNull();
    expect(atrFileForClasses(FILE, [])).toBeNull();
  });

  it("keeps only real declared groups for All Flow save", () => {
    expect(sanitizeAtrClassGroups([
      { label: "Cars", classes: ["FHWA1", "FHWA2", "FHWA1", "nope"], on: false },
      { label: "Cars", classes: ["FHWA9"], on: true },
      { label: "Nope", classes: ["FHWA3"], on: true },
      { label: "HT", classes: ["FHWA1", "FHWA5"], on: true },
    ])).toEqual([
      { label: "Cars", classes: ["FHWA1", "FHWA2"], on: false },
      { label: "HT", classes: ["FHWA5"], on: true },
    ]);
    expect(sanitizeAtrClassGroups(null)).toEqual([]);
  });

  it("declares default Cars / Buses / Duals / TTST from the classes in two loc sets", () => {
    const full = defaultAtrClassGroups([
      "FHWA1", "FHWA2", "FHWA3", "FHWA4", "FHWA5", "FHWA6", "FHWA7",
      "FHWA8", "FHWA9", "FHWA10", "FHWA11", "FHWA12", "FHWA13",
    ]);
    expect(full).toEqual([
      { label: "Cars", classes: ["FHWA1", "FHWA2", "FHWA3"], on: true },
      { label: "Buses", classes: ["FHWA4"], on: true },
      { label: "Duals", classes: ["FHWA5", "FHWA6", "FHWA7"], on: true },
      { label: "TTST", classes: ["FHWA8", "FHWA9", "FHWA10", "FHWA11", "FHWA12", "FHWA13"], on: true },
    ]);

    const partial = defaultAtrClassGroups(["FHWA2", "FHWA4", "FHWA9"]);
    expect(partial).toEqual([
      { label: "Cars", classes: ["FHWA2"], on: true },
      { label: "Buses", classes: ["FHWA4"], on: true },
      { label: "TTST", classes: ["FHWA9"], on: true },
    ]);
    expect(defaultAtrClassGroups([])).toEqual([]);
    const kept = [{ label: "HT", classes: ["FHWA5"], on: true }];
    expect(atrClassGroupsOrDefault(kept, ["FHWA1", "FHWA5"])).toBe(kept);
    expect(atrClassGroupsOrDefault([], ["FHWA1"])).toEqual([
      { label: "Cars", classes: ["FHWA1"], on: true },
    ]);
  });

  it("leaves declared classes out of the next declare", () => {
    const groups = [{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: true }];
    expect(undeclaredAtrClassKeys(["FHWA1", "FHWA2", "FHWA5", "FHWA13"], groups)).toEqual(["FHWA5", "FHWA13"]);
    expect(undeclaredAtrClassKeys(["FHWA1", "FHWA2"], groups)).toEqual([]);
  });

  it("uses the finished volume, or the class sum when Volume is off", () => {
    expect(atrFileForPin("a001", [FILE], { volumeOn: true }).series.NT.values).toEqual([10, 12]);
    expect(atrFileForPin("a001", [FILE], { volumeOn: true, classes: ["FHWA3"] }).series.NT.values).toEqual([10, 12]);
    expect(atrFileForPin("a001", [FILE], { volumeOn: false, classes: ["FHWA3"] }).series.NT.values).toEqual([5, 10]);
    expect(atrFileForPin("a001", [{ ...FILE, class_series: undefined }], { volumeOn: false, classes: ["FHWA3"] })).toBeNull();
    expect(atrFileForPin("a001", [FILE], { volumeOn: false })).toBeNull();
  });

  it("adds every selected classification at the first clocks and later ones, on two loc sets", () => {
    const groups = [
      { label: "Cars", classes: ["FHWA2"], on: true },
      { label: "Duals", classes: ["FHWA5"], on: true },
      { label: "TTST", classes: ["FHWA9"], on: true },
    ];
    const ns = {
      file_name: "26-770146 Volume-a001",
      loc_index: "a001",
      intervals: ["4/2/2026 7:00", "4/2/2026 7:15", "4/3/2026 7:00", "4/3/2026 7:15"],
      movements: ["NT"],
      series: { NT: { values: [0, 0, 0, 0] } },
      class_keys: ["FHWA2", "FHWA5", "FHWA9"],
      class_series: {
        NT: {
          FHWA2: { values: [40, 41, 10, 11] },
          FHWA5: { values: [7, 8, 9, 6] },
          FHWA9: { values: [3, 2, 4, 1] },
        },
      },
    };
    const ew = {
      file_name: "26-430064 Volume-a004",
      loc_index: "a004",
      intervals: ["11/1/2026 8:00", "11/1/2026 8:15"],
      movements: ["ET"],
      series: { ET: { values: [0, 0] } },
      class_keys: ["FHWA2", "FHWA5", "FHWA9"],
      class_series: {
        ET: {
          FHWA2: { values: [20, 21] },
          FHWA5: { values: [5, 4] },
          FHWA9: { values: [2, 1] },
        },
      },
    };
    const keys = activeAtrClasses(groups);
    const nsCars = atrFileForClasses(ns, ["FHWA2"]);
    const nsAll = atrFileForClasses(ns, keys);
    expect(nsAll.series.NT.values[0]).toBe(50);
    expect(nsAll.series.NT.values[1]).toBe(51);
    expect(nsAll.series.NT.values[0]).not.toBe(nsCars.series.NT.values[0]);
    const nsIterate = atrFileForIterate(nsAll);
    expect(nsIterate.series.NT.values[0]).toBe(50 + 23);
    expect(nsIterate.series.NT.values[1]).toBe(51 + 18);
    expect(nsIterate.series.NT.values[0]).not.toBe(atrFileForIterate(nsCars).series.NT.values[0]);

    const ewAll = atrFileForPin("a004", [ew], { volumeOn: false, classes: keys });
    expect(ewAll.series.ET.values).toEqual([27, 26]);
    expect(ewAll.series.ET.values[0]).not.toBe(20);
  });

  it("slices class_series with the count days", () => {
    const file = {
      ...FILE,
      intervals: ["3/17/2026 6:00", "3/18/2026 6:00"],
    };
    const scope = inspectCountDayScope([file]);
    const [sliced] = filterFilesByCountDays([file], [scope.days[1]], scope);
    expect(sliced.class_series.NT.FHWA3.values).toEqual([10]);
    expect(sliced.series.NT.values).toEqual([12]);
  });
});
