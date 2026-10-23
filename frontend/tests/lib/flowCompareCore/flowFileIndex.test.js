import { describe, expect, it } from "vitest";
import {
  balanceFlowFile,
  flowFilesForPin,
  indexFlowCompareFiles,
  legFlowTotals,
  mergeFlowFiles,
  resolveAllFilesForPin,
} from "@/lib/flowCompareCore.js";

function counted(name, movements, intervals, series) {
  return { file_name: name, object_name: name, movements, intervals, series };
}

describe("flow file index", () => {
  const cars001 = counted("26-020098 Cars-001.csv", ["NL"], ["7:00"], { NL: { values: [1] } });
  const bikes001 = counted("26-020098 Bikes-001.csv", ["NL"], ["7:00"], { NL: { values: [2] } });
  const cars002 = counted("26-020098 Cars-002.csv", ["NL"], ["7:00"], { NL: { values: [3] } });

  it("groups a location's files without scanning the whole catalog", () => {
    const files = [cars001, bikes001, cars002];
    const index = indexFlowCompareFiles(files);
    expect(flowFilesForPin(index, "001", files).map((file) => file.file_name)).toEqual(
      resolveAllFilesForPin("001", files).map((file) => file.file_name),
    );
    expect(flowFilesForPin(index, "002", files).map((file) => file.file_name)).toEqual([
      "26-020098 Cars-002.csv",
    ]);
  });
});

describe("balanceFlowFile", () => {
  it("matches a merged file's whole-file sums, including a null that blanks one timestamp", () => {
    const cars = counted(
      "26-020098 Cars-001.csv",
      ["NL", "SL"],
      ["7:00", "7:15"],
      { NL: { values: [1, null] }, SL: { values: [4, 5] } },
    );
    const bikes = counted(
      "26-020098 Bikes-001.csv",
      ["NL", "SL"],
      ["7:00", "7:15"],
      { NL: { values: [2, 3] }, SL: { values: [6, 7] } },
    );
    const merged = mergeFlowFiles([cars, bikes]);
    const balanced = balanceFlowFile([cars, bikes]);
    expect(merged.series.NL.values).toEqual([3, null]);
    expect(merged.series.SL.values).toEqual([10, 12]);
    expect(legFlowTotals(balanced)).toEqual(legFlowTotals(merged));
  });

  it("sums aligned class files in time order", () => {
    const cars = counted(
      "26-020098 Cars-001.csv",
      ["ET"],
      ["8:00", "7:00"],
      { ET: { values: [5, 1] } },
    );
    const bikes = counted(
      "26-020098 Bikes-001.csv",
      ["ET"],
      ["8:00", "7:00"],
      { ET: { values: [4, 2] } },
    );
    const merged = mergeFlowFiles([cars, bikes]);
    expect(merged.intervals).toEqual(["7:00", "8:00"]);
    expect(merged.series.ET.values).toEqual([3, 9]);
  });
});
