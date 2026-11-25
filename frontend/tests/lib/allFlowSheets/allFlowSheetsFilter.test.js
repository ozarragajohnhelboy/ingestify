import { describe, expect, it } from "vitest";
import {
  allSheets,
  sheetLocations,
  sheetsForLocation,
} from "../../../src/lib/allFlowSheets.js";

const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15"];

function tmcFile(project, type, loc) {
  return {
    file_name: `${project} ${type}-${loc}.csv`,
    intervals: INTERVALS,
    movements: ["NT", "NL"],
    series: { NT: { values: [3, 4] }, NL: { values: [1, 1] } },
  };
}

function atrClass(project, loc) {
  return {
    loc_index: loc,
    location_id: loc.replace(/^a/, ""),
    file_name: `${project} Class-${loc}`,
    class_keys: ["FHWA2", "FHWA3"],
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values: [10, 12] } },
    class_series: {
      NT: { FHWA2: { values: [7, 8] }, FHWA3: { values: [3, 4] } },
    },
  };
}

function atrVolume(project, loc) {
  return {
    loc_index: loc,
    location_id: loc.replace(/^a/, ""),
    file_name: `${project} Volume-${loc}`,
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values: [10, 12] } },
  };
}

const labels = (sheets) => sheets.map((sheet) => sheet.label);

describe("Edit data sheets follow the checked Flow Types", () => {
  it.each([
    ["26-120066", "001", "014"],
    ["26-430168", "015", "016"],
  ])("TMC %s lists only the checked types, on every loc", (project, locA, locB) => {
    const tmcFiles = [
      tmcFile(project, "Cars", locA),
      tmcFile(project, "Bikes", locA),
      tmcFile(project, "HT", locA),
      tmcFile(project, "Peds", locA),
      tmcFile(project, "Bikes", locB),
    ];
    const args = { atrStudy: false, tmcFiles };
    expect(labels(sheetsForLocation({
      ...args, locKey: locA, flowFilter: { tmcTypes: ["Cars"], pedsOn: false },
    }))).toEqual(["Cars"]);
    expect(labels(sheetsForLocation({
      ...args, locKey: locA, flowFilter: { tmcTypes: ["Cars", "Bikes"], pedsOn: false },
    }))).toEqual(["Bikes", "Cars"]);
    expect(sheetLocations({ ...args, flowFilter: { tmcTypes: ["Cars"], pedsOn: false } }).map((loc) => loc.key))
      .toEqual([locA]);
    expect(sheetLocations({ ...args, flowFilter: { tmcTypes: ["Bikes"], pedsOn: false } }).map((loc) => loc.key))
      .toEqual([locA, locB].sort());
  });

  it("shows nothing when no type is checked and keeps the full list without a filter", () => {
    const tmcFiles = [tmcFile("26-120066", "Cars", "001"), tmcFile("26-120066", "Bikes", "001")];
    expect(sheetLocations({ atrStudy: false, tmcFiles, flowFilter: { tmcTypes: [], pedsOn: false } })).toEqual([]);
    expect(labels(allSheets({ atrStudy: false, tmcFiles }))).toEqual(["Bikes", "Cars"]);
  });

  it.each([
    ["26-120066", "001"],
    ["26-430168", "015"],
  ])("TMC %s adds the Peds sheet only when the Peds box is on", (project, loc) => {
    const tmcFiles = [tmcFile(project, "Cars", loc), tmcFile(project, "Peds", loc)];
    const base = { atrStudy: false, tmcFiles, locKey: loc };
    expect(labels(sheetsForLocation({ ...base, flowFilter: { tmcTypes: ["Cars"], pedsOn: false } })))
      .toEqual(["Cars"]);
    expect(labels(sheetsForLocation({ ...base, flowFilter: { tmcTypes: ["Cars"], pedsOn: true } })))
      .toEqual(["Cars", "Peds"]);
    expect(labels(sheetsForLocation({ ...base, flowFilter: { tmcTypes: [], pedsOn: true } })))
      .toEqual(["Peds"]);
  });

  it.each([
    ["26-770145", "a001"],
    ["26-240035", "a004"],
  ])("ATR %s class study: Volume shows Totals, classes show only the checked columns", (project, loc) => {
    const atrFiles = [atrClass(project, loc)];
    const args = { atrStudy: true, atrFiles, projectId: project, locKey: loc };
    const volume = sheetsForLocation({ ...args, flowFilter: { atrVolumeOn: true, atrClasses: [] } });
    expect(labels(volume)).toEqual(["Totals"]);

    const picked = sheetsForLocation({ ...args, flowFilter: { atrVolumeOn: false, atrClasses: ["FHWA3"] } });
    expect(labels(picked)).toEqual(["NT"]);
    expect(picked[0].columns.map((column) => column.label)).toEqual(["FHWA3"]);

    const none = { atrVolumeOn: false, atrClasses: [] };
    expect(sheetsForLocation({ ...args, flowFilter: none })).toEqual([]);
    expect(sheetLocations({ atrStudy: true, atrFiles, flowFilter: none })).toEqual([]);
  });

  it("ATR volume study lists its Totals sheet only while Volume is checked", () => {
    const atrFiles = [atrVolume("26-770145", "a001")];
    const args = { atrStudy: true, atrFiles, projectId: "26-770145", locKey: "a001" };
    expect(labels(sheetsForLocation({ ...args, flowFilter: { atrVolumeOn: true, atrClasses: [] } })))
      .toEqual(["Totals"]);
    expect(sheetsForLocation({ ...args, flowFilter: { atrVolumeOn: false, atrClasses: [] } })).toEqual([]);
  });
});
