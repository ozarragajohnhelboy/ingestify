import { describe, expect, it } from "vitest";
import {
  analyticsLocationOptions,
  buildTrjAnalyticsRows,
  buildTrjAnalyticsRowsForLocation,
  filterResultsForLocation,
  locationExistsInOptions,
  trjAnalyticsProjectId,
  locationIndexesMatch,
  locationOptionLabel,
  mergeTrjValidationWithAnalytics,
  trjAnalyticsLocationChoices,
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

function locFile(transId, movement, count) {
  return {
    trans_id: transId,
    file_name: `${transId}.trj`,
    rows: [{ interval_start: "2026-10-15T07:00:00", movement, count_value: count }],
  };
}

describe("analytics location filter", () => {
  const source = {
    run_trans_id: "run-locs",
    results: [locFile("all-a", "EL", 10), locFile("all-b", "NT", 4)],
    zone_results: {
      0: [locFile("loc-001", "EL", 10)],
      1: [locFile("loc-002", "NT", 4)],
    },
  };

  const otherSource = {
    run_trans_id: "run-other",
    results: [locFile("all-c", "ET", 8), locFile("all-d", "ST", 3)],
    zone_validations: {
      0: { run_trans_id: "run-other", results: [locFile("loc-004", "ET", 8)] },
      1: { run_trans_id: "run-other", results: [locFile("loc-005", "ST", 3)] },
    },
  };

  it("lists two or more typed IDs, and falls back to IDs saved on the analytics run", () => {
    expect(trjAnalyticsLocationChoices(["001", "002"], source)).toEqual(["001", "002"]);
    expect(trjAnalyticsLocationChoices(["004", "005"], otherSource)).toEqual(["004", "005"]);
    expect(trjAnalyticsLocationChoices(["001"], source)).toEqual([]);
    expect(trjAnalyticsLocationChoices(["001", "002"], { results: source.results })).toEqual(["001", "002"]);
    expect(trjAnalyticsLocationChoices([], { location_ids: ["010", "011"] })).toEqual(["010", "011"]);
  });

  it("keeps All as the combined rows and scopes one location from zone_results", () => {
    const allRows = buildTrjAnalyticsRowsForLocation(source, "all", ["001", "002"]);
    expect(allRows[0].rows.map((row) => row.movement)).toEqual(["EL", "NT"]);

    const loc001 = buildTrjAnalyticsRowsForLocation(source, "001", ["001", "002"]);
    expect(loc001[0].rows).toEqual(source.zone_results[0][0].rows);
    expect(loc001[0].rows.map((row) => row.movement)).toEqual(["EL"]);

    const loc002 = buildTrjAnalyticsRowsForLocation(source, "002", ["001", "002"]);
    expect(loc002[0].rows.map((row) => row.movement)).toEqual(["NT"]);
  });

  it("scopes a second loc set from zone_validations when zone_results is missing", () => {
    const loc004 = buildTrjAnalyticsRowsForLocation(otherSource, "004", ["004", "005"]);
    const loc005 = buildTrjAnalyticsRowsForLocation(otherSource, "005", ["004", "005"]);
    expect(loc004[0].rows.map((row) => row.movement)).toEqual(["ET"]);
    expect(loc005[0].rows.map((row) => row.movement)).toEqual(["ST"]);
  });

  it("does not reuse the combined All rows when a location has no scoped files", () => {
    expect(buildTrjAnalyticsRowsForLocation({ results: source.results }, "001", ["001", "002"])).toEqual([]);
    expect(trjAnalyticsProjectId({ project_code: "26-770145" })).toBe("26-770145");
    expect(trjAnalyticsProjectId({ project_id: "26-430064" })).toBe("26-430064");
  });

  it("scopes per-file rows by loc_index, not by the folder name, on two loc sets", () => {
    const mixed = {
      run_trans_id: "run-tags",
      results: [
        {
          object_name: "26-770145/001/a.trj",
          file_name: "a.trj",
          trans_id: "file-001",
          rows: [{ interval_start: "2026-10-15T07:00:00", movement: "EL", count_value: 10, loc_index: "004" }],
        },
        {
          object_name: "26-770145/002/b.trj",
          file_name: "b.trj",
          trans_id: "file-002",
          rows: [{ interval_start: "2026-10-15T07:00:00", movement: "NT", count_value: 4, loc_index: "005" }],
        },
      ],
    };
    const other = {
      run_trans_id: "run-tags-2",
      results: [
        {
          file_name: "c.trj",
          rows: [{ interval_start: "2026-11-01T08:00:00", movement: "ET", count_value: 8, loc_index: "001" }],
        },
        {
          file_name: "d.trj",
          rows: [{ interval_start: "2026-11-01T08:00:00", movement: "ST", count_value: 3, loc_index: "002" }],
        },
      ],
    };

    const allRows = buildTrjAnalyticsRowsForLocation(mixed, "all", ["004", "005"]);
    expect(allRows[0].rows.map((row) => row.movement)).toEqual(["EL", "NT"]);
    expect(allRows[0].rows.reduce((sum, row) => sum + row.count_value, 0)).toBe(14);

    expect(buildTrjAnalyticsRowsForLocation(mixed, "004", ["004", "005"])[0].rows.map((row) => row.movement)).toEqual(["EL"]);
    expect(buildTrjAnalyticsRowsForLocation(mixed, "005", ["004", "005"])[0].rows.map((row) => row.movement)).toEqual(["NT"]);
    expect(buildTrjAnalyticsRowsForLocation(other, "1", ["001", "002"])[0].rows.map((row) => row.movement)).toEqual(["ET"]);
    expect(buildTrjAnalyticsRowsForLocation(other, "002", ["001", "002"])[0].rows.map((row) => row.movement)).toEqual(["ST"]);
  });

  it("scopes an aggregated All blob by loc_index on more than one loc set", () => {
    const aggregated = {
      run_trans_id: "run-agg",
      analytics_mode: "aggregated",
      results: [{
        file_name: "All TRJ files",
        rows: [
          { interval_start: "2026-10-15T07:00:00", movement: "EL", count_value: 10, loc_index: "001" },
          { interval_start: "2026-10-15T07:00:00", movement: "NT", count_value: 4, loc_index: "002" },
        ],
      }],
    };
    const otherAgg = {
      run_trans_id: "run-agg-2",
      analytics_mode: "aggregated",
      results: [{
        file_name: "All TRJ files",
        rows: [
          { interval_start: "2026-11-01T08:00:00", movement: "ET", count_value: 8, loc_index: "004" },
          { interval_start: "2026-11-01T08:00:00", movement: "ST", count_value: 3, loc_index: "005" },
        ],
      }],
    };

    expect(filterResultsForLocation(aggregated.results, "001")[0].rows).toHaveLength(1);

    const allRows = buildTrjAnalyticsRowsForLocation(aggregated, "all", ["001", "002"]);
    expect(allRows[0].rows.reduce((sum, row) => sum + row.count_value, 0)).toBe(14);
    expect(buildTrjAnalyticsRowsForLocation(aggregated, "001", ["001", "002"])[0].rows.map((row) => row.movement)).toEqual(["EL"]);
    expect(buildTrjAnalyticsRowsForLocation(aggregated, "002", ["001", "002"])[0].rows.map((row) => row.movement)).toEqual(["NT"]);
    expect(buildTrjAnalyticsRowsForLocation(otherAgg, "004", ["004", "005"])[0].rows.map((row) => row.movement)).toEqual(["ET"]);
    expect(buildTrjAnalyticsRowsForLocation(otherAgg, "005", ["004", "005"])[0].rows.map((row) => row.movement)).toEqual(["ST"]);
  });
});
