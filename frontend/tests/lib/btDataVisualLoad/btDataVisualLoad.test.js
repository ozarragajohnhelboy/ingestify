import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/upload.js", () => ({
  fetchDataVisual: vi.fn(),
}));

import { fetchDataVisual } from "@/api/upload.js";
import {
  buildDataVisualStubFiles,
  dataVisualFileHasSeries,
  mergeDataVisualFileRows,
  objectNamesMissingSeries,
  btDataVisualHasChartData,
  filterBtPlottableDataVisualFiles,
  allFlowFilesCacheHasSeries,
  keepHydratedSeries,
  sameFileRows,
  readBtAllFlowFilesCache,
  readBtProjectLocationsCache,
  stripAllFlowFilesForCache,
  writeBtAllFlowFilesCache,
  writeBtProjectLocationsCache,
} from "@/lib/btDataVisualLoad.js";

describe("btDataVisualLoad", () => {
  beforeEach(() => {
    const makeStorage = () => ({
      store: new Map(),
      getItem(key) {
        return this.store.get(key) ?? null;
      },
      setItem(key, value) {
        this.store.set(key, value);
      },
      removeItem(key) {
        this.store.delete(key);
      },
    });
    vi.stubGlobal("sessionStorage", makeStorage());
    vi.stubGlobal("localStorage", makeStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("builds stub files from uploaded rows", () => {
    const stubs = buildDataVisualStubFiles([{ filename: "proj/loc/Cars-001.csv" }]);
    expect(stubs).toHaveLength(1);
    expect(stubs[0].object_name).toBe("proj/loc/Cars-001.csv");
    expect(stubs[0]._stub).toBe(true);
  });

  it("btDataVisualHasChartData is false for empty or stub-only results", () => {
    expect(btDataVisualHasChartData(null)).toBe(false);
    expect(btDataVisualHasChartData({ files: [] })).toBe(false);
    expect(
      btDataVisualHasChartData({
        files: [{ object_name: "26-120066 Cars-001.csv", _stub: true, series: {} }],
      }),
    ).toBe(false);
    expect(
      btDataVisualHasChartData({
        files: [{ object_name: "26-120066 Cars-001.csv", series: { NB: { values: [1] } } }],
      }),
    ).toBe(true);
  });

  it("keeps File(s) pick basenames for analytics", () => {
    const rows = [
      { object_name: "26-120066 Cars-002.csv", series: { NB: { values: [1] } } },
      { object_name: "26-120066 Bikes-001.csv", series: { NB: { values: [2] } } },
      { object_name: "26-120066Synchro_AM.csv", series: { NB: { values: [3] } } },
    ];
    const kept = filterBtPlottableDataVisualFiles(rows);
    expect(kept.map((f) => f.object_name)).toEqual([
      "26-120066 Cars-002.csv",
      "26-120066 Bikes-001.csv",
    ]);
  });

  it("merge replaces stubs when series arrive", () => {
    const merged = mergeDataVisualFileRows(
      [{ object_name: "a.csv", _stub: true, series: {} }],
      [{ object_name: "a.csv", series: { NB: { values: [1] } } }],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]._stub).toBe(false);
    expect(dataVisualFileHasSeries(merged[0])).toBe(true);
  });

  it("keeps the catalog upload time when a series row has no created_at", () => {
    const merged = mergeDataVisualFileRows(
      [{
        object_name: "Flowed/CSV/26-450017 Cars-001.csv",
        created_at: "2026-07-14T00:00:00.000Z",
        _stub: true,
        series: {},
      }],
      [{
        object_name: "Flowed/CSV/26-450017 Cars-001.csv",
        created_at: null,
        series: { NB: { values: [4] } },
      }],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].created_at).toBe("2026-07-14T00:00:00.000Z");
    expect(merged[0].series.NB.values).toEqual([4]);
  });

  it("does not duplicate stub and trans_id rows for the same path", () => {
    const merged = mergeDataVisualFileRows(
      [{ object_name: "proj/Day 1 CSV/Cars-001.csv", _stub: true }],
      [{
        object_name: "proj/Day 1 CSV/Cars-001.csv",
        trans_id: "abc",
        series: { NB: { values: [1, 2] } },
      }],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].trans_id).toBe("abc");
  });

  it("objectNamesMissingSeries lists only files without chart data", () => {
    const files = [
      { object_name: "a.csv", series: { NB: { values: [1] } } },
      { object_name: "b.csv", _stub: true, series: {} },
    ];
    expect(objectNamesMissingSeries(files, ["a.csv", "b.csv", "c.csv"])).toEqual(["b.csv", "c.csv"]);
  });

  it("keepHydratedSeries keeps loaded series when a stub catalog refresh arrives", () => {
    const loaded = { object_name: "a.csv", trans_id: "t1", series: { NB: { values: [5] } } };
    const current = [loaded, { object_name: "gone.csv", series: { NB: { values: [1] } } }];
    const catalog = [
      { object_name: "a.csv", trans_id: "t1", series: {}, _stub: true },
      { object_name: "new.csv", series: {}, _stub: true },
    ];
    const next = keepHydratedSeries(current, catalog);
    expect(next).toHaveLength(2);
    expect(next[0]).toBe(loaded);
    expect(next[1]).toBe(catalog[1]);
    expect(sameFileRows(keepHydratedSeries([loaded], [catalog[0]]), [loaded])).toBe(true);
  });

  it("keepHydratedSeries keeps catalog count dates across a series batch", () => {
    const current = [{ object_name: "a.csv", trans_id: "t1", series: {}, _stub: true }];
    current.countDates = ["5/13/2026 12:00", "5/14/2026 12:00"];
    const batch = [{ object_name: "a.csv", trans_id: "t1", series: { NB: { values: [5] } } }];
    const next = keepHydratedSeries(current, batch);
    expect(next.countDates).toEqual(["5/13/2026 12:00", "5/14/2026 12:00"]);
  });

  it("keepHydratedSeries drops old series when the file was re-uploaded", () => {
    const current = [{ object_name: "a.csv", trans_id: "t1", series: { NB: { values: [5] } } }];
    const catalog = [{ object_name: "a.csv", trans_id: "t2", series: {}, _stub: true }];
    expect(keepHydratedSeries(current, catalog)[0]).toBe(catalog[0]);
  });

  it("stores metadata-only rows in All Flow cache (no chart series)", () => {
    const heavy = [{
      object_name: "proj/x.csv",
      file_name: "x.csv",
      trans_id: "t1",
      series: { NB: { values: [1, 2, 3] } },
      intervals: ["08:00"],
    }];
    expect(stripAllFlowFilesForCache(heavy)[0].series).toEqual({});
    writeBtAllFlowFilesCache("26-510022", heavy);
    const cached = readBtAllFlowFilesCache("26-510022");
    expect(cached).toHaveLength(1);
    expect(cached[0].object_name).toBe("proj/x.csv");
    expect(cached[0].trans_id).toBe("t1");
    expect(allFlowFilesCacheHasSeries(cached)).toBe(false);
  });

  it("keeps count dates in the All Flow file cache", () => {
    const files = [{
      object_name: "proj/x.csv",
      file_name: "x.csv",
      intervals: ["5/13/2026 7:00"],
      series: { NB: { values: [1] } },
    }];
    files.countDates = ["5/13/2026 12:00", "5/14/2026 12:00"];
    writeBtAllFlowFilesCache("26-010051", files);
    expect(readBtAllFlowFilesCache("26-010051").countDates).toEqual([
      "5/13/2026 12:00",
      "5/14/2026 12:00",
    ]);
  });

  it("round-trips All Flow count dates on the cached file list", () => {
    const files = [{ object_name: "proj/x.csv", file_name: "x.csv", intervals: [], series: {} }];
    files.countDates = ["3/17/2026 12:00", "3/18/2026 12:00"];
    writeBtAllFlowFilesCache("26-020098", files);
    const cached = readBtAllFlowFilesCache("26-020098");
    expect(cached.countDates).toEqual(["3/17/2026 12:00", "3/18/2026 12:00"]);
  });

  it("round-trips project locations cache in localStorage", () => {
    writeBtProjectLocationsCache("26-020098", {
      project_id: "26-020098",
      locations: [{ loc_id: "1", loc_index: "001" }],
    });
    expect(readBtProjectLocationsCache("26-020098")).toEqual({
      project_id: "26-020098",
      locations: [{ loc_id: "1", loc_index: "001" }],
    });
  });

  it("fetchDataVisualInBatches calls fetch per batch", async () => {
    const { fetchDataVisualInBatches } = await import("@/lib/btDataVisualLoad.js");
    fetchDataVisual.mockResolvedValue({ files: [{ object_name: "a.csv", series: { NB: { values: [1] } } }] });
    const genRef = { current: 1 };
    const batches = [];
    await fetchDataVisualInBatches({
      gen: 1,
      dataVisualGenRef: genRef,
      projectCode: "26-510022",
      destinationPrefix: "p",
      objectNames: ["a.csv", "b.csv"],
      requestId: "req",
      batchSize: 1,
      concurrency: 2,
      onBatch: (data) => batches.push(data),
    });
    expect(fetchDataVisual).toHaveBeenCalledTimes(2);
    expect(batches).toHaveLength(2);
  });
});
