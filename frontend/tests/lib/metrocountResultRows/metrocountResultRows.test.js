import { describe, expect, it } from "vitest";
import {
  buildMetrocountResultRows,
  metrocountValidationSummary,
} from "../../../src/lib/metrocountResultRows.js";
import { metrocountCheckCardLabel } from "../../../src/lib/metrocountValidationDisplay.js";

const CLASS_TXT_VALIDATION_REPORT = {
  status: "error",
  summary: "2 time gaps; 4 errors",
  error_count: 4,
  warning_count: 5,
  checks: {
    column_mapping: "pass",
    timestamps: "error",
    values: "warning",
    source: "pass",
  },
  messages: [
    {
      severity: "error",
      category: "timestamps",
      message: "4 duplicate timestamps: 2025-11-17T04:00:00+00:00, direction=1",
    },
  ],
  issue_groups: [
    {
      key: "duplicate_timestamps",
      label: "Duplicate Timestamps",
      category: "timestamps",
      severity: "error",
      count: 4,
      summary: "4 duplicate timestamps",
      details: ["2025-11-17T04:00:00+00:00, direction=1"],
    },
    {
      key: "negative_values",
      label: "Negative Values",
      category: "values",
      severity: "warning",
      count: 2,
      summary: "2 negative values",
      details: ["2025-11-17 01:00:00, movement=ET, lane=2, type=FHWA2 = -6"],
    },
  ],
};

describe("metrocount File Results for class/volume TXT", () => {
  it("builds issue sections and check labels used by the results cards", () => {
    const summary = metrocountValidationSummary(CLASS_TXT_VALIDATION_REPORT);
    expect(summary.status).toBe("error");
    expect(summary.displaySections.length).toBe(2);
    expect(summary.displaySections[0].items.length).toBeGreaterThan(0);

    const failing = summary.checks.filter((check) => check.status !== "pass");
    expect(failing.map((check) => check.key)).toEqual(["timestamps", "values"]);
    expect(metrocountCheckCardLabel(failing[0], summary.checkIssueCounts)).toBe("4 issues");
    expect(metrocountCheckCardLabel(failing[1], summary.checkIssueCounts)).toBe("2 issues");
  });

  it("keeps saved class TXT rows on the File Results list", () => {
    const rows = buildMetrocountResultRows({
      isMetrocountUpload: true,
      result: {
        dbRows: [
          {
            fileName: "00032333 EB.txt",
            kind: "class",
            db_saved: true,
            validation_report: CLASS_TXT_VALIDATION_REPORT,
            rows: [{ interval_start: "2025-11-17T01:00:00+00:00", types: ["FHWA2"] }],
          },
        ],
      },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].fileName).toBe("00032333 EB.txt");
    expect(rows[0].sourceFormat).toBe("TXT");
    expect(rows[0].validation.displaySections.length).toBeGreaterThan(0);
    expect(rows[0].validation.displaySections.every((section) => Array.isArray(section.items))).toBe(true);
  });
});
