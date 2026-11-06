import { describe, expect, it } from "vitest";
import { trjRowsForSavedAlgReports } from "@/lib/trjAlgModifiedRows.js";

describe("trjRowsForSavedAlgReports", () => {
  it("applies a saved ALG interval even when it has no review decision", () => {
    const rows = [{
      id: "trj-all-run-1",
      rows: [{
        loc_index: "002",
        interval_start: "2026-10-15T06:30:00",
        movement: "NT",
        count_value: 10,
      }],
    }];
    const report = {
      found: true,
      location_id: "002",
      intervals: [{
        interval_start: "2026-10-15T06:30:00",
        movement_counts: { NT: 7 },
        original_trj_movements: { NT: "NT" },
      }],
    };

    const modified = trjRowsForSavedAlgReports(rows, report, "002");

    expect(modified[0].rows).toHaveLength(1);
    expect(modified[0].rows[0]).toMatchObject({
      loc_index: "002",
      movement: "NT",
      count_value: 7,
    });
  });

  it("uses saved ALG class counts for the class pattern while preserving volume rows", () => {
    const rows = [{
      id: "trj-all-run-1",
      rows: [{
        loc_index: "002",
        interval_start: "2026-10-15T06:30:00",
        movement: "NT",
        count_value: 10,
        types: ["FHWA2"],
      }],
    }];
    const report = {
      found: true,
      location_id: "002",
      intervals: [{
        interval_start: "2026-10-15T06:30:00",
        movement_counts: { NT: 10 },
      }],
      class_intervals: [{
        interval_start: "2026-10-15T06:30:00",
        movement: "NT",
        class_counts: { FHWA1: 3, FHWA2: 7 },
        review_decision: "accepted",
      }],
    };

    const modified = trjRowsForSavedAlgReports(rows, report, "002")[0].rows;

    expect(modified).toHaveLength(1);
    expect(modified[0]).toMatchObject({
      movement: "NT",
      count_value: 10,
      __algClassCounts: { FHWA1: 3, FHWA2: 7 },
      __algClassPattern: true,
    });
  });

  it("keeps raw class types when the saved ALG report has no class intervals", () => {
    const rows = [{
      id: "trj-all-run-1",
      rows: [{
        loc_index: "002",
        interval_start: "2026-10-15T06:30:00",
        movement: "NT",
        count_value: 10,
        types: ["FHWA2"],
      }],
    }];
    const report = {
      found: true,
      location_id: "002",
      intervals: [],
      class_intervals: [],
    };

    const modified = trjRowsForSavedAlgReports(rows, report, "002")[0].rows;

    expect(modified).toEqual(rows[0].rows);
  });
});
