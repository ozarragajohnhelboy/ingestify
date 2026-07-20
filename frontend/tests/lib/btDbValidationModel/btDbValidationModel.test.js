import { describe, expect, it } from "vitest";
import {
  buildBtDataQualityModel,
  enrichBtValidationWithPlotFailures,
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
});
