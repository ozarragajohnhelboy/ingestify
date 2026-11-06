import { describe, expect, it } from "vitest";
import {
  allFlowExportSources,
  atrExportKinds,
  atrExportLocationId,
  atrExportTargets,
} from "../../../src/lib/allFlowExport.js";

describe("allFlowExport", () => {
  it("offers ATR then TMC on an ATR study overlay, and TMC then ATR on a TMC study overlay", () => {
    const tmcFiles = [{ object_name: "Flowed/CSV/26-770145 Cars-001.csv" }];
    const atrFiles = [{ loc_index: "a001" }, { loc_index: "a004" }];
    expect(allFlowExportSources({ atrStudy: true, tmcFiles, atrFiles })).toEqual(["atr", "tmc"]);
    expect(allFlowExportSources({ atrStudy: false, tmcFiles, atrFiles })).toEqual(["tmc", "atr"]);
  });

  it("hides a source that has no files", () => {
    expect(allFlowExportSources({ atrStudy: true, tmcFiles: [], atrFiles: [{ loc_index: "a001" }] })).toEqual(["atr"]);
    expect(allFlowExportSources({
      atrStudy: false,
      tmcFiles: [{ object_name: "Cars-001.csv" }],
      atrFiles: [],
    })).toEqual(["tmc"]);
  });

  it("uses the location ID the user saved, on two loc sets", () => {
    expect(atrExportLocationId({ loc_index: "a001", location_id: "001" })).toBe("001");
    expect(atrExportLocationId({ loc_index: "a004", location_id: "a004" })).toBe("a004");
    expect(atrExportLocationId({ loc_index: "a002" })).toBe("002");

    const targets = atrExportTargets(
      [
        { loc_index: "a001", location_id: "001", trans_id: "run-a" },
        { loc_index: "a005", location_id: "005", trans_id: "run-b" },
      ],
      "26-770145",
    );
    expect(targets).toEqual([
      { projectId: "26-770145", locationId: "001", runTransId: "run-a" },
      { projectId: "26-770145", locationId: "005", runTransId: "run-b" },
    ]);
  });

  it("exports Volume only on a volume ATR study, and Volume plus Class on a class study", () => {
    expect(atrExportKinds([{ loc_index: "a001" }, { loc_index: "a002" }])).toEqual(["volume"]);
    expect(atrExportKinds([
      { loc_index: "a001", class_keys: ["FHWA2"] },
      { loc_index: "a004", class_keys: ["FHWA5"] },
    ])).toEqual(["volume", "class"]);
  });
});
