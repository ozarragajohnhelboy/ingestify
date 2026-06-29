import { describe, expect, it } from "vitest";
import { buildBtDataQualityModel } from "@/lib/btDbValidationModel.js";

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
});
