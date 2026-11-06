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
});
