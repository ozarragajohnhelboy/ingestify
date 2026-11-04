import { describe, expect, it } from "vitest";
import {
  analyticsLocationOptions,
  buildTrjAnalyticsRows,
  locationExistsInOptions,
  locationIndexesMatch,
  locationOptionLabel,
  mergeTrjValidationWithAnalytics,
} from "@/lib/trjAnalyticsRows.js";

describe("buildTrjAnalyticsRows", () => {
  it("builds the combined TRJ analytics view plus per-day groups", () => {
    const rows = buildTrjAnalyticsRows({
      run_trans_id: "run-1",
      results: [
        {
          trans_id: "file-1",
          file_name: "20260101_080000.trj",
          rows: [
            { interval_start: "2026-01-01T08:00:00", movement: "NT", count_value: 2, zone_index: 0 },
            { interval_start: "2026-01-01T08:15:00", movement: "ST", count_value: 3, zone_index: 1 },
          ],
        },
        {
          trans_id: "file-2",
          file_name: "20260102_080000.trj",
          rows: [
            { interval_start: "2026-01-02T08:00:00", movement: "ET", count_value: 4 },
          ],
        },
      ],
    });

    expect(rows.map((row) => row.id)).toEqual([
      "trj-all-run-1",
      "trj-day-2026-01-01",
      "trj-day-2026-01-02",
    ]);
    expect(rows[0].fileName).toBe("All TRJ files");
    expect(rows[0].rows).toHaveLength(3);
    expect(rows[0].rows.map((row) => row.zone_index)).toEqual([0, 1, undefined]);
    expect(rows[1].fileName).toBe("1/1 files");
    expect(rows[1].rows).toHaveLength(2);
    expect(rows[2].run_trans_id).toBe("run-1");
  });

  it("omits files without analytics rows", () => {
    expect(buildTrjAnalyticsRows({ results: [{ file_name: "empty.trj", rows: [] }] })).toEqual([]);
    expect(buildTrjAnalyticsRows(null)).toEqual([]);
    expect(buildTrjAnalyticsRows({})).toEqual([]);
  });

  it("falls back to latest-run ids and keeps rows that have no calendar day", () => {
    const rows = buildTrjAnalyticsRows({
      results: [
        {
          rows: [
            { interval_start: "2026-02-03T09:00:00", count_value: 1 },
            { interval_start: "not-a-timestamp", count_value: 2 },
          ],
        },
      ],
    });
    expect(rows[0].id).toBe("trj-all-latest");
    expect(rows[0].fileName).toBe("All TRJ files");
    expect(rows[0].rows).toHaveLength(2);
    expect(rows[1].id).toBe("trj-day-2026-02-03");
    expect(rows[1].fileName).toBe("2/3 files");
    expect(rows[1].rows).toHaveLength(1);
  });

  it("uses aggregated analytics rows for large uploads without flat-mapping every file", () => {
    const rows = buildTrjAnalyticsRows({
      run_trans_id: "run-big",
      files_checked: 2500,
      analytics_mode: "aggregated",
      results: [
        {
          file_name: "All TRJ files",
          trans_id: "run-big",
          rows: [
            { interval_start: "2026-01-01T08:00:00", movement: "NT", count_value: 10 },
            { interval_start: "2026-01-01T08:15:00", movement: "ST", count_value: 12 },
          ],
        },
      ],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("trj-all-run-big");
    expect(rows[0].largeUpload).toBe(true);
    expect(rows[0].fileCount).toBe(2500);
    expect(rows[0].rows).toHaveLength(2);
  });

  it("avoids flat-mapping when many per-file rows are present without aggregated mode", () => {
    const results = Array.from({ length: 1200 }, (_, index) => ({
      trans_id: `file-${index}`,
      file_name: `file-${index}.trj`,
      rows: [{ interval_start: "2026-01-01T08:00:00", movement: "NT", count_value: 1 }],
    }));

    const rows = buildTrjAnalyticsRows({
      run_trans_id: "run-many",
      files_checked: 1200,
      results,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].largeUpload).toBe(true);
    expect(rows[0].rows).toEqual([]);
  });

  it("treats padded and unpadded location IDs as the same index", () => {
    expect(locationIndexesMatch("1", "001")).toBe(true);
    expect(locationIndexesMatch("001", "1")).toBe(true);
    expect(locationExistsInOptions([{ loc_index: "1" }], "001")).toBe(true);
    expect(locationExistsInOptions([{ loc_index: "1" }], "1")).toBe(true);
    expect(locationExistsInOptions([{ loc_index: "1" }], "160208")).toBe(false);
  });

  it("merges skipped validation rows with aggregated explorer analytics", () => {
    const merged = mergeTrjValidationWithAnalytics(
      {
        ok: true,
        run_trans_id: "run-2",
        files_checked: 142,
        analytics_rows_included: false,
        results: [{ file_name: "a.trj", rows: [] }],
      },
      {
        ok: true,
        analytics_mode: "aggregated",
        results: [{ file_name: "All TRJ files", rows: [{ count_value: 4 }] }],
      },
    );
    const rows = buildTrjAnalyticsRows(merged);
    expect(merged.analytics_rows_included).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0].fileName).toBe("All TRJ files");
    expect(rows[0].rows).toEqual([{ count_value: 4 }]);
  });
});

describe("analytics location choices", () => {
  const locations = [
    { loc_index: "001", address_label: "Loc 001" },
    { loc_index: "002", address_label: "Main St & 1st Ave, Austin" },
    { loc_index: "a001", address_label: "Loc a001" },
    { loc_index: "A002", address_label: "Loc A002" },
  ];

  it("lists only the uploaded IDs, not the ATR station codes", () => {
    expect(analyticsLocationOptions(locations).map((loc) => loc.loc_index)).toEqual(["001", "002"]);
    expect(analyticsLocationOptions(null)).toEqual([]);
  });

  it("labels a location 001, and adds the address only when it is a real one", () => {
    expect(locationOptionLabel(locations[0])).toBe("001");
    expect(locationOptionLabel(locations[1])).toBe("002 — Main St & 1st Ave, Austin");
    expect(locationOptionLabel({ loc_index: "003" })).toBe("003");
  });
});
