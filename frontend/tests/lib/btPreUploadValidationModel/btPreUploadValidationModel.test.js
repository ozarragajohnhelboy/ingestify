import { describe, expect, it } from "vitest";
import { buildBtPreUploadLocationReport } from "../../../src/lib/btPreUploadValidationModel.js";

describe("buildBtPreUploadLocationReport", () => {
  it("groups misspelled and missing issues under each location for flat uploads", () => {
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
        exampleGeneratedPath: "001/26-780068 Peds_Peds-001.csv",
      }],
    });
    expect(report?.days).toBeNull();
    expect(report?.locations).toHaveLength(1);
    expect(report.locations[0]).toMatchObject({
      loc: "001",
      blockingCount: 2,
      reviewCount: 0,
    });
    expect(report.locations[0].issues[0]).toMatchObject({
      kind: "misspelled",
      tag: "FIX FILENAME",
      fileName: "26-780068 S Bik-001.csv",
      token: "S Bik",
      expected: "S Bike",
    });
    expect(report.locations[0].issues[1]?.description).toMatch(
      /001\/26-780068 Peds_Peds-001\.csv/,
    );
  });

  it("builds a day → location hierarchy for multi-day uploads", () => {
    const report = buildBtPreUploadLocationReport({
      misspellings: [
        {
          loc: "001",
          fileName: "26-780068 S Bik-001.csv",
          generatedPath: "Day 1 CSV/26-780068 S Bik-001.csv",
          sourceFolder: "Day 1 CSV",
          displayLabel: "Day 1 CSV/26-780068 S Bik-001.csv",
          token: "S Bik",
          expected: "S Bike",
        },
        {
          loc: "002",
          fileName: "26-780068 S Bik-002.csv",
          generatedPath: "Day 2 CSV/26-780068 S Bik-002.csv",
          sourceFolder: "Day 2 CSV",
          displayLabel: "Day 2 CSV/26-780068 S Bik-002.csv",
          token: "S Bik",
          expected: "S Bike",
        },
      ],
      gaps: [{
        loc: "001",
        type: "Peds_Peds",
        exampleFileName: "26-780068 Peds_Peds-001.csv",
        exampleGeneratedPath: "Day 1 CSV/26-780068 Peds_Peds-001.csv",
        sourceFolder: "Day 1 CSV",
      }],
      dataQualityCategories: [{
        name: "Empty or missing count values",
        items: [
          "Location 003 · Day 3 CSV/26-780068 Cars-003.csv (Empty)",
        ],
      }],
      dayFoldersInUpload: ["Day 1 CSV", "Day 2 CSV", "Day 3 CSV"],
    });

    expect(report?.locations).toBeNull();
    expect(report?.days).toHaveLength(3);

    const day1 = report.days.find((day) => day.sourceFolder === "Day 1 CSV");
    const day2 = report.days.find((day) => day.sourceFolder === "Day 2 CSV");
    const day3 = report.days.find((day) => day.sourceFolder === "Day 3 CSV");

    expect(day1).toMatchObject({ label: "Day 1 CSV", blockingCount: 2, reviewCount: 0 });
    expect(day1.locations).toHaveLength(1);
    expect(day1.locations[0].issues[0]).toMatchObject({
      kind: "misspelled",
      fileName: "26-780068 S Bik-001.csv",
      description:
        "`26-780068 S Bik-001.csv` contains an unknown vehicle class, which may trigger extra missing-file warnings.",
    });
    expect(day1.locations[0].issues[1]).toMatchObject({
      kind: "missing",
      fileName: "26-780068 Peds_Peds-001.csv",
      description:
        "`26-780068 Peds_Peds-001.csv` is missing from Location 001. Since this class file is included in your other locations, please upload it here to complete the set.",
    });

    expect(day2).toMatchObject({ label: "Day 2 CSV", blockingCount: 1, reviewCount: 0 });
    expect(day2.locations[0].issues[0]).toMatchObject({
      kind: "misspelled",
      fileName: "26-780068 S Bik-002.csv",
    });

    expect(day3).toMatchObject({ label: "Day 3 CSV", blockingCount: 0, reviewCount: 1 });
    expect(day3.locations[0].issues[0]).toMatchObject({
      kind: "data_quality",
      fileName: "26-780068 Cars-003.csv",
    });
  });

  it("uses location-only layout when a single day folder was uploaded", () => {
    const report = buildBtPreUploadLocationReport({
      misspellings: [{
        loc: "001",
        fileName: "26-780068 S Bik-001.csv",
        generatedPath: "Day 1 CSV/26-780068 S Bik-001.csv",
        sourceFolder: "Day 1 CSV",
        displayLabel: "Day 1 CSV/26-780068 S Bik-001.csv",
        token: "S Bik",
        expected: "S Bike",
      }],
      dayFoldersInUpload: ["Day 1 CSV"],
    });

    expect(report?.days).toBeNull();
    expect(report?.locations).toHaveLength(1);
    expect(report.locations[0].issues[0]).toMatchObject({
      kind: "misspelled",
      fileName: "26-780068 S Bik-001.csv",
    });
  });

  it("shows empty or corrupted csvs inside a valid path under their location", () => {
    const report = buildBtPreUploadLocationReport({
      blockingCategories: [{
        name: "Invalid CSV",
        items: [
          "Location 002 · Flowed/CSV/26-130218 Cars-002.csv (File is empty.)",
          "Location 003 · 26-130218 Cars-003.csv (Corrupted or invalid CSV (binary content detected).)",
        ],
      }],
    });
    expect(report?.locations).toHaveLength(2);
    expect(report.locations[0]).toMatchObject({
      loc: "002",
      blockingCount: 1,
    });
    expect(report.locations[0].issues[0]).toMatchObject({
      kind: "blocking",
      tag: "INVALID CSV",
      title: "Invalid CSV",
      fileName: "Flowed/CSV/26-130218 Cars-002.csv",
      description: "`Flowed/CSV/26-130218 Cars-002.csv` — File is empty.",
    });
    expect(report.locations[1].issues[0].description).toMatch(/binary content detected/);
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

  it("lists every distinct data quality issue for the same file and location", () => {
    const fileName = "26-120066 Bikes-001.csv";
    const report = buildBtPreUploadLocationReport({
      dataQualityCategories: [{
        name: "Empty or missing count values",
        items: [
          `Location 001 · ${fileName} (row 11, column EU: Empty)`,
          `Location 001 · ${fileName} (row 12, column EV: Empty)`,
          `Location 001 · ${fileName} (row 13, column EU: Empty)`,
        ],
      }, {
        name: "Non-numeric count cells",
        items: [`Location 001 · ${fileName} (row 14, column ET: ##)`],
      }],
    });
    expect(report?.locations[0].issues).toHaveLength(4);
    expect(report?.locations[0].reviewCount).toBe(4);
  });
});
