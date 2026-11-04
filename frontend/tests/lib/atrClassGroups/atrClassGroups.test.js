import { describe, expect, it } from "vitest";
import {
  activeAtrClasses,
  atrClassKeysForFiles,
  atrFileForClasses,
  declareAtrClassGroup,
  removeAtrClassGroup,
  toggleAtrClassGroup,
  undeclaredAtrClassKeys,
  sanitizeAtrClassGroups,
} from "../../../src/lib/atrClassGroups.js";
import { atrFileForPin } from "../../../src/lib/atrView.js";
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
