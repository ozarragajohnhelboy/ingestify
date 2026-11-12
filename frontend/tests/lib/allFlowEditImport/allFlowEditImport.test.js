import { describe, expect, it } from "vitest";
import { applyAllFlowEdits } from "../../../src/lib/allFlowEditApply.js";
import { mergeEdits } from "../../../src/lib/allFlowEditCache.js";
import { atrClassCsv, atrClassWorkbook, atrVolumeCsv, atrVolumeWorkbook, tmcFilesCsv } from "../../../src/lib/allFlowExport.js";
import { editsFromAllFlowCsv, editsFromAllFlowWorkbook } from "../../../src/lib/allFlowEditImport.js";

const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15"];

function tmcFile(loc, values = [3, 3]) {
  return {
    file_name: `26-120066 Cars-${loc}.csv`,
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values } },
  };
}

function atrFile(loc, locationId, volume = [10, 10], fhwa2 = [7, 8]) {
  return {
    loc_index: loc,
    location_id: locationId,
    class_keys: ["FHWA2"],
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values: volume } },
    class_series: { NT: { FHWA2: { values: fhwa2 } } },
  };
}

describe("editsFromAllFlowCsv", () => {
  it("turns a TMC version CSV back into cache edits on two locs", () => {
    const files = [tmcFile("001"), tmcFile("014")];
    const exported = tmcFilesCsv([
      tmcFile("001", [9, 3]),
      tmcFile("014", [3, 12]),
    ]);
    const changes = editsFromAllFlowCsv(exported, { tmcFiles: files });
    expect(changes).toEqual(expect.arrayContaining([
      {
        study: "tmc",
        loc: "001",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "car",
        from: 3,
        to: 9,
      },
      {
        study: "tmc",
        loc: "014",
        interval: INTERVALS[1],
        movement: "NT",
        classKey: "car",
        from: 3,
        to: 12,
      },
    ]));
    expect(changes.every((change) => change.classKey === "car")).toBe(true);
    const edited = applyAllFlowEdits(files, mergeEdits({}, changes));
    expect(edited[0].series.NT.values).toEqual([9, 3]);
    expect(edited[1].series.NT.values).toEqual([3, 12]);
  });

  it("imports ATR volume and class templates without touching unmatched cells", () => {
    const volumeFiles = [atrFile("a003", "003"), atrFile("a004", "004")];
    const volumeCsv = [
      atrVolumeCsv({ ...volumeFiles[0], series: { NT: { values: [40, 10] } } }, "26-770145"),
      atrVolumeCsv(volumeFiles[1], "26-770145"),
    ].join("\n\n");
    const volumeChanges = editsFromAllFlowCsv(volumeCsv, { atrFiles: volumeFiles });
    expect(volumeChanges).toEqual([
      {
        study: "atr",
        loc: "a003",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "",
        from: 10,
        to: 40,
      },
    ]);

    const classFiles = [atrFile("a003", "003"), atrFile("a004", "004")];
    const classCsv = atrClassCsv({
      ...classFiles[0],
      class_series: { NT: { FHWA2: { values: [20, 8] } } },
    }, "26-770145");
    const classChanges = editsFromAllFlowCsv(classCsv, { atrFiles: classFiles });
    expect(classChanges).toEqual(expect.arrayContaining([
      {
        study: "atr",
        loc: "a003",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "FHWA2",
        from: 7,
        to: 20,
      },
    ]));
    expect(classChanges.some((change) => change.loc === "a004")).toBe(false);
  });

  it("matches AM/PM interval labels to the file clock", () => {
    const files = [tmcFile("001")];
    const csv = [
      "Unit Type:,Cars",
      "Location:,001",
      "TIME,NT",
      "5/5/2026 7:00 AM,9",
    ].join("\n");
    expect(editsFromAllFlowCsv(csv, { tmcFiles: files })).toEqual([
      {
        study: "tmc",
        loc: "001",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "car",
        from: 3,
        to: 9,
      },
    ]);
  });

  it("imports ATR Volume and Class xlsx workbooks on two locs", () => {
    const volumeOnly = (loc, id) => {
      const { class_keys: _keys, class_series: _classes, ...volume } = atrFile(loc, id);
      return volume;
    };
    const volumeFiles = [volumeOnly("a003", "003"), volumeOnly("a004", "004")];
    const volumeWb = atrVolumeWorkbook({
      ...volumeFiles[0],
      series: { NT: { values: [40, 10] } },
    }, "26-770145");
    const volumeChanges = editsFromAllFlowWorkbook(volumeWb, { atrFiles: volumeFiles });
    expect(volumeChanges).toEqual([
      {
        study: "atr",
        loc: "a003",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "",
        from: 10,
        to: 40,
      },
    ]);

    const classFiles = [atrFile("a003", "003"), atrFile("a004", "004")];
    const classWb = atrClassWorkbook({
      ...classFiles[0],
      class_series: { NT: { FHWA2: { values: [20, 8] } } },
    }, "26-770145");
    expect(classWb.SheetNames).toEqual(["NT", "Totals"]);
    const classChanges = editsFromAllFlowWorkbook(classWb, { atrFiles: classFiles });
    expect(classChanges).toEqual(expect.arrayContaining([
      {
        study: "atr",
        loc: "a003",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "FHWA2",
        from: 7,
        to: 20,
      },
    ]));
    expect(classChanges.some((change) => change.loc === "a004")).toBe(false);
  });

  it("moves the volume with an imported class edit and skips the computed Totals sheet", () => {
    const classFiles = [atrFile("a003", "003"), atrFile("a004", "004")];
    const classWb = atrClassWorkbook({
      ...classFiles[0],
      class_series: { NT: { FHWA2: { values: [20, 8] } } },
      series: { NT: { values: [99, 99] } },
    }, "26-770145");
    const changes = editsFromAllFlowWorkbook(classWb, { atrFiles: classFiles });
    expect(changes).toEqual([
      {
        study: "atr", loc: "a003", interval: INTERVALS[0], movement: "NT", classKey: "FHWA2", from: 7, to: 20,
      },
      {
        study: "atr", loc: "a003", interval: INTERVALS[0], movement: "NT", classKey: "", from: 10, to: 23,
      },
    ]);
  });
});
