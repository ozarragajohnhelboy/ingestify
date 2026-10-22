import { describe, expect, it } from "vitest";
import {
  BT_ISSUE_SECTIONS,
  buildBtDataQualityModel,
  buildBtDbValidationResult,
  countBtDisplayedIssues,
  displayBtValidationFileLabel,
  enrichBtValidationWithPlotFailures,
  foldNullCountsIntoEmptyCells,
  formatBtIssueCellRef,
} from "@/lib/btDbValidationModel.js";

describe("buildBtDataQualityModel", () => {
  it("aggregates issues across files into breakdown rows", () => {
    const model = buildBtDataQualityModel({
      files_checked: 2,
      total_issues: 3,
      results: [
        {
          ok: false,
          file_name: "a.csv",
          issue_counts: { invalid_time_rows: 1, empty_cells: 1 },
          issues: {
            invalid_time_rows: [{ line: 5, time: "7:00AM" }],
            empty_cells: [{ line: 10, time: "08:00", column: "NL" }],
          },
        },
        {
          ok: false,
          file_name: "b.csv",
          issue_counts: { duplicate_time_rows: 1 },
          issues: {
            duplicate_time_rows: [{ line: 3, time: "09:00", detail: "duplicate" }],
          },
        },
      ],
    });

    expect(model.totalIssues).toBe(3);
    expect(model.filesWithIssues).toBe(2);
    expect(model.validationStatus).toBe("WARNING");
    expect(model.categoriesAffected).toBe(3);
    expect(model.detailRowsByKey.invalid_time_rows).toHaveLength(1);
    expect(model.detailRowsByKey.invalid_time_rows[0].fileName).toBe("a.csv");
    expect(model.issueBreakdown.find((item) => item.key === "duplicate_time_rows")?.count).toBe(1);
  });

  it("includes out-of-order TIME rows in displayed totals", () => {
    const model = buildBtDataQualityModel({
      files_checked: 1,
      total_issues: 1,
      results: [
        {
          ok: false,
          file_name: "bikes.csv",
          issue_counts: { out_of_order_time_rows: 1 },
          issues: {
            out_of_order_time_rows: [
              {
                line: 16,
                time: "12/4/2023 8:15",
                detail: "Out of chronological order (follows 12/5/2023 8:00; plotted to database)",
              },
            ],
          },
        },
      ],
    });

    expect(model.totalIssues).toBe(1);
    expect(model.issueBreakdown.find((item) => item.key === "out_of_order_time_rows")?.count).toBe(1);
    expect(model.detailRowsByKey.out_of_order_time_rows[0].badge.label).toBe("Out of order");
  });

  it("returns PASSED when no issues", () => {
    const model = buildBtDataQualityModel({
      files_checked: 1,
      total_issues: 0,
      results: [{ ok: true, file_name: "clean.csv", issue_counts: {}, issues: {} }],
    });

    expect(model.validationStatus).toBe("PASSED");
    expect(model.qualityScore).toBe(100);
    expect(model.categoriesAffected).toBe(0);
  });

  it("buildBtDbValidationResult uses the data quality model for API totals", () => {
    const summary = buildBtDbValidationResult({
      totalFiles: 3,
      project_code: "26-020098",
      fileResults: [
        {
          ok: false,
          file_name: "26-020098 Cars-001.csv",
          issues: { empty_cells: [{ line: 2, time: "08:00", column: "NL" }] },
        },
        { ok: true, file_name: "26-020098 Bikes-001.csv", skipped: true, issues: {} },
      ],
      classification_issues: {
        misspellings: [{
          loc: "002",
          fileName: "26-020098 Crs-002.csv",
          token: "Crs",
          expected: "Cars",
        }],
        gaps: [],
      },
    });

    expect(summary.files_checked).toBe(1);
    expect(summary.total_issues).toBe(2);
    expect(summary.files_with_issues).toBe(2);
    expect(summary.ok).toBe(false);
    expect(summary.project_code).toBe("26-020098");
    expect(summary.classification_issues.misspellings).toHaveLength(1);
  });

  it("adds missing class file and misspelled classification categories", () => {
    const model = buildBtDataQualityModel({
      files_checked: 2,
      results: [{ ok: true, file_name: "26-020098 Cars-001.csv", issues: {} }],
      classification_issues: {
        misspellings: [{
          loc: "002",
          fileName: "26-020098 Crs-002.csv",
          generatedPath: "day1/26-020098 Crs-002.csv",
          token: "Crs",
          expected: "Cars",
        }],
        gaps: [{
          loc: "003",
          type: "Buses",
          exampleFileName: "26-020098 Buses-003.csv",
          sourceFolder: "day1",
        }],
      },
    });

    expect(model.totalIssues).toBe(2);
    expect(model.categoriesAffected).toBe(2);
    expect(model.issueBreakdown.find((item) => item.key === "misspelled_classifications")?.count).toBe(1);
    expect(model.issueBreakdown.find((item) => item.key === "missing_class_files")?.count).toBe(1);
    expect(model.detailRowsByKey.misspelled_classifications[0].fileName).toBe("day1/26-020098 Crs-002.csv");
    expect(model.detailRowsByKey.missing_class_files[0].fileName).toBe("day1/26-020098 Buses-003.csv");
    expect(model.validationStatus).toBe("WARNING");
  });

  it("ignores hidden backend-only issue buckets in totals", () => {
    const model = buildBtDataQualityModel({
      files_checked: 1,
      total_issues: 99,
      results: [
        {
          ok: false,
          file_name: "a.csv",
          issue_counts: { missing_intervals: 50, db_missing_intervals: 49, empty_cells: 1 },
          issues: {
            missing_intervals: Array.from({ length: 50 }, () => ({ interval: "01/01/2024 08:15" })),
            db_missing_intervals: Array.from({ length: 49 }, () => ({ interval: "01/01/2024 08:30" })),
            empty_cells: [{ line: 10, time: "08:00", column: "NL" }],
          },
        },
      ],
    });

    expect(model.totalIssues).toBe(1);
    expect(model.categoriesAffected).toBe(1);
    expect(model.validationStatus).toBe("WARNING");
  });

  it("merges empty count cells and matching DB-null rows into one category", () => {
    const model = buildBtDataQualityModel({
      files_checked: 1,
      results: [
        {
          ok: false,
          file_name: "cars.csv",
          issues: {
            empty_cells: [
              { line: 10, time: "12/4/2025 08:00", column: "NL" },
              { line: 11, time: "12/4/2025 08:15", column: "NT" },
            ],
            null_count_values: [
              { interval: "12/4/2025 08:00", time: "12/4/2025 08:00", column: "NL" },
              { interval: "12/4/2025 08:15", time: "12/4/2025 08:15", column: "NT" },
            ],
          },
        },
      ],
    });

    expect(model.totalIssues).toBe(2);
    expect(model.categoriesAffected).toBe(1);
    expect(model.issueBreakdown.find((item) => item.key === "empty_cells")?.count).toBe(2);
    expect(model.issueBreakdown.find((item) => item.key === "null_count_values")).toBeUndefined();
  });

  it("keeps uncovered DB-null rows under empty or missing count values", () => {
    const model = buildBtDataQualityModel({
      files_checked: 1,
      results: [
        {
          ok: false,
          file_name: "cars.csv",
          issues: {
            decimal_count_cells: [{ time: "08:00", column: "NL", value: "2.5" }],
            null_count_values: [
              { interval: "08:00", time: "08:00", column: "NL" },
              { interval: "08:15", time: "08:15", column: "ST" },
            ],
          },
        },
      ],
    });

    expect(model.issueBreakdown.find((item) => item.key === "decimal_count_cells")?.count).toBe(1);
    expect(model.issueBreakdown.find((item) => item.key === "empty_cells")?.count).toBe(1);
    expect(model.detailRowsByKey.empty_cells[0].column).toBe("ST");
    expect(model.totalIssues).toBe(2);
  });

  it("surfaces plot settlement failures as not_plotted_to_db issues", () => {
    const enriched = enrichBtValidationWithPlotFailures(
      [
        {
          ok: true,
          skipped: true,
          object_name: "proj/Cars-001(48).csv",
          file_name: "Cars-001(48).csv",
          skip_reason: "No database plot found for this file yet.",
          issues: {},
          issue_counts: {},
        },
      ],
      [
        {
          object_name: "proj/Cars-001(48).csv",
          reason: "Duplicate TIME rows (not plotted to database)",
        },
      ],
    );

    expect(enriched).toHaveLength(1);
    expect(enriched[0].ok).toBe(false);
    expect(enriched[0].issues.not_plotted_to_db[0].detail).toContain("Duplicate TIME");
    expect(buildBtDataQualityModel({ results: enriched }).totalIssues).toBe(1);
  });

  it("synthesizes unmatched plot failures and skips empty object names", () => {
    const enriched = enrichBtValidationWithPlotFailures(
      [{ ok: true, file_name: "clean.csv", issues: {}, issue_counts: {} }],
      [
        { object_name: "", reason: "ignored" },
        { object_name: "orphan.csv", reason: "Duplicate TIME rows" },
        { object_name: "proj/orphan.csv", reason: "Duplicate TIME rows" },
      ],
    );
    expect(enriched.some((file) => file.file_name === "orphan.csv")).toBe(true);
    expect(enriched.filter((file) => file.file_name === "orphan.csv")).toHaveLength(1);
  });

  it("formats every displayed issue category into table rows", () => {
    const issues = {
      empty_cells: [{ line: 10, time: "08:00", column: "NL" }],
      decimal_count_cells: [{ time: "08:15", column: "NT", value: "1.5" }],
      negative_count_cells: [{ time: "08:30", column: "NR", value: "-2" }],
      invalid_numeric_cells: [{ time: "08:45", column: "SL", value: "abc" }],
      invalid_time_rows: [{ line: 4, time: "7:00AM" }],
      unknown_columns: [{ column: "A+B" }],
      duplicate_time_rows: [{ line: 6, time: "09:00" }],
      out_of_order_time_rows: [{ line: 8, time: "09:15" }],
      nonstandard_time_format: [{ line: 9, time: "13/4/2025 7:00" }],
      duplicate_column_headers: [{ column: "NL" }],
      blank_column_headers: [{ column: "" }],
      validation_incomplete: [{ detail: "Could not read CSV" }],
      not_plotted_to_db: [{ detail: "Duplicate TIME" }],
    };
    const model = buildBtDataQualityModel({
      results: [{ ok: false, file_name: "all.csv", issues }],
      classification_issues: {
        misspellings: [{
          loc: "001",
          fileName: "26-020098 Crs-001.csv",
          token: "Crs",
          expected: "Cars",
        }],
        gaps: [{
          loc: "002",
          type: "Bikes",
          exampleFileName: "26-020098 Bikes-002.csv",
        }],
      },
    });
    expect(model.categoriesAffected).toBe(BT_ISSUE_SECTIONS.length);
    expect(model.detailRowsByKey.empty_cells[0].badge.label).toBe("Empty");
    expect(model.detailRowsByKey.decimal_count_cells[0].badge.label).toBe("Decimal");
    expect(model.detailRowsByKey.negative_count_cells[0].badge.label).toBe("-2");
    expect(model.detailRowsByKey.invalid_numeric_cells[0].badge.label).toBe("Non-numeric");
    expect(model.detailRowsByKey.invalid_time_rows[0].badge.label).toBe("Invalid time");
    expect(model.detailRowsByKey.invalid_time_rows[0].detail).toMatch(/Invalid time or date/i);
    expect(model.detailRowsByKey.invalid_time_rows[0].detail).toMatch(/row 4/i);
    expect(model.detailRowsByKey.invalid_time_rows[0].detail).toMatch(/col A/i);
    expect(model.detailRowsByKey.invalid_time_rows[0].detail).not.toBe("Not plotted");
    expect(model.detailRowsByKey.unknown_columns[0].badge.label).toBe("Extra column");
    expect(model.detailRowsByKey.duplicate_time_rows[0].badge.label).toBe("Duplicate");
    expect(model.detailRowsByKey.nonstandard_time_format[0].badge.label).toBe("Format");
    expect(model.detailRowsByKey.nonstandard_time_format[0].detail).toContain("13/4/2025 7:00");
    expect(model.detailRowsByKey.duplicate_column_headers[0].badge.label).toBe("Duplicate header");
    expect(model.detailRowsByKey.blank_column_headers[0].badge.label).toBe("Blank header");
    expect(model.detailRowsByKey.validation_incomplete[0].badge.label).toBe("Incomplete");
    expect(model.detailRowsByKey.not_plotted_to_db[0].badge.label).toBe("Not saved");
    expect(BT_ISSUE_SECTIONS.find((s) => s.key === "invalid_time_rows").detail({ time: "7:00AM" })).toContain("7:00AM");
    expect(BT_ISSUE_SECTIONS.find((s) => s.key === "unknown_columns").detail({})).toContain("Unknown column");
    expect(BT_ISSUE_SECTIONS.find((s) => s.key === "unknown_columns").detail({ column: "A+B" })).toContain("A+B");
    expect(BT_ISSUE_SECTIONS.find((s) => s.key === "blank_column_headers").detail({})).toContain("Blank column header");
    for (const section of BT_ISSUE_SECTIONS) {
      expect(section.detail({
        line: 2,
        time: "08:00",
        interval: "08:00",
        column: "NL",
        value: "1",
        detail: "note",
      })).toEqual(expect.any(String));
    }
  });
});

describe("foldNullCountsIntoEmptyCells", () => {
  it("uses interval when TIME is missing and counts displayed issues", () => {
    const folded = foldNullCountsIntoEmptyCells({
      null_count_values: [{ interval: "08:45", column: "wt" }],
    });
    expect(folded.empty_cells[0].time).toBe("08:45");
    expect(folded.empty_cells[0].column).toBe("wt");
    expect(countBtDisplayedIssues({ issues: folded })).toBe(1);
    expect(countBtDisplayedIssues({})).toBe(0);
  });
});

describe("displayBtValidationFileLabel", () => {
  it("keeps nested folders from the selected root", () => {
    expect(displayBtValidationFileLabel("day2/26-020098 Cars-020.csv", "26-020098 Cars-020.csv")).toBe(
      "day2/26-020098 Cars-020.csv",
    );
  });

  it("shows only the filename for a flat folder of files", () => {
    expect(displayBtValidationFileLabel("26-020098 Cars-020.csv", "26-020098 Cars-020.csv")).toBe(
      "26-020098 Cars-020.csv",
    );
  });

  it("uses nested object_name on Data Quality rows", () => {
    const model = buildBtDataQualityModel({
      results: [
        {
          ok: false,
          object_name: "day2/26-020098 Cars-049.csv",
          file_name: "26-020098 Cars-049.csv",
          issues: {
            invalid_time_rows: [{ line: 12, time: "bad-time" }],
          },
        },
      ],
    });
    expect(model.detailRowsByKey.invalid_time_rows[0].fileName).toBe("day2/26-020098 Cars-049.csv");
    expect(model.detailRowsByKey.invalid_time_rows[0].detail).toMatch(/Invalid time/i);
    expect(model.detailRowsByKey.invalid_time_rows[0].detail).toMatch(/row 12/i);
    expect(model.detailRowsByKey.invalid_time_rows[0].detail).toMatch(/col A/i);
  });
});

describe("formatBtIssueCellRef", () => {
  it("uses row number and TIME column A", () => {
    expect(formatBtIssueCellRef({ line: 40, column: "TIME" })).toBe("row 40, col A");
  });

  it("reads Excel letters from blank-header details", () => {
    expect(formatBtIssueCellRef({
      line: 10,
      detail: "Blank column header at col 33 (AG); count values not plotted to database",
    })).toBe("row 10, col AG");
  });
});
