import { describe, expect, it } from "vitest";
import { buildBtPreUploadLocationReport } from "../../../src/lib/btPreUploadValidationModel.js";

describe("buildBtPreUploadLocationReport", () => {
  it("groups misspelled and missing issues under each location", () => {
    const report = buildBtPreUploadLocationReport({
      misspellings: [{
        loc: "001",
        fileName: "26-780068 S Bik-001.csv",
        token: "S Bik",
        expected: "S Bike",
      }],
      gaps: [{
        loc: "001",
        type: "Peds_Peds",
        exampleFileName: "26-780068 Peds_Peds-001.csv",
      }],
    });
    expect(report?.locations).toHaveLength(1);
    expect(report.locations[0]).toMatchObject({
      loc: "001",
      blockingCount: 2,
      reviewCount: 0,
    });
    expect(report.locations[0].issues[0]).toMatchObject({
      kind: "misspelled",
      tag: "FIX FILENAME",
      token: "S Bik",
      expected: "S Bike",
      description:
        "`26-780068 S Bik-001.csv` contains an unknown vehicle class, which may trigger extra missing-file warnings.",
    });
    expect(report.locations[0].issues[1]).toMatchObject({
      kind: "missing",
      tag: "NOT FOUND",
      title: "Missing Class File",
      fileName: "26-780068 Peds_Peds-001.csv",
      description:
        "`26-780068 Peds_Peds-001.csv` is missing from Location 001. Since this file type is included in your other locations, please upload it here to complete the set.",
    });
  });

  it("returns null when there are no issues", () => {
    expect(buildBtPreUploadLocationReport({})).toBeNull();
  });

  it("dedupes repeated data quality issues for the same file", () => {
    const fileName = "26-780068 Peds_Peds-002.csv";
    const report = buildBtPreUploadLocationReport({
      dataQualityCategories: [{
        name: "Empty or missing count values",
        items: [
          `Location 002 · ${fileName} (Empty)`,
          `Location 002 · ${fileName} (Empty)`,
          `Location 002 · ${fileName} (Empty)`,
        ],
      }],
    });
    expect(report?.locations[0].issues).toHaveLength(1);
    expect(report.locations[0].issues[0]).toMatchObject({
      kind: "data_quality",
      fileName,
      title: "Empty or missing count values",
    });
  });
});
