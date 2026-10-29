import { beforeEach, describe, expect, it, vi } from "vitest";

const initResumableUpload = vi.fn();
const uploadFileResumable = vi.fn();
const initResumableUploadBulk = vi.fn();

vi.mock("@/api/upload.js", () => ({
  initResumableUpload: (...args) => initResumableUpload(...args),
  initResumableUploadBulk: (...args) => initResumableUploadBulk(...args),
}));

vi.mock("@/lib/gcsResumable.js", async () => {
  const actual = await vi.importActual("@/lib/gcsResumable.js");
  return {
    ...actual,
    uploadFileResumable: (...args) => uploadFileResumable(...args),
  };
});

vi.mock("@/lib/connectivityProbe.js", () => ({
  startUploadConnectivityWatch: ({ onLost }) => {
    connectivityWatchOnLost = onLost;
    return () => {
      connectivityWatchOnLost = null;
    };
  },
}));

let connectivityWatchOnLost = null;

import { executeResumableUpload, newRequestId, plotJobSortKey } from "@/lib/executeResumableUpload.js";

function csvRow(name) {
  return {
    generatedPath: name,
    relativePath: name,
    file: new File(["TIME\n08:00,1"], name, { type: "text/csv" }),
  };
}

describe("executeResumableUpload", () => {
  beforeEach(() => {
    initResumableUpload.mockReset();
    initResumableUploadBulk.mockReset();
    uploadFileResumable.mockReset();
    initResumableUploadBulk.mockResolvedValue({ sessions: [] });
    initResumableUpload.mockImplementation(async ({ object_name }) => ({
      upload_url: `https://example.test/${object_name}`,
      gcs_uri: `gs://bucket/${object_name}`,
    }));
    uploadFileResumable.mockResolvedValue(undefined);
  });

  it("uploads files and builds GCS-backed plot payloads after transfer", async () => {
    const rows = [csvRow("Cars/a.csv"), csvRow("notes.txt")];
    const { uploaded, errorItems, plotItems } = await executeResumableUpload(
      rows,
      { max_concurrent_resumable: 4 },
      "req-1",
      "dest",
      () => {},
      null,
      {
        plotTypeFn: (path) => (path.endsWith(".csv") ? "csv" : null),
        isLocationsListFn: () => false,
      },
    );

    expect(errorItems).toEqual([]);
    expect(uploaded).toHaveLength(2);
    expect(plotItems).toHaveLength(1);
    expect(plotItems[0]).toMatchObject({
      object_name: "Cars/a.csv",
      gcs_uri: "gs://bucket/Cars/a.csv",
    });
    expect(plotItems[0].content_b64).toBeUndefined();
    expect(initResumableUpload).toHaveBeenCalledTimes(2);
    expect(uploadFileResumable).toHaveBeenCalledTimes(2);
  });

  it("merges plotItemExtra onto KMZ plot payloads", async () => {
    const rows = [csvRow("maps/26-450017 ATR Google Map.kmz")];
    const { plotItems } = await executeResumableUpload(
      rows,
      { max_concurrent_resumable: 1 },
      "req-1",
      "dest",
      () => {},
      "26-450017",
      {
        plotTypeFn: () => "kmz",
        isLocationsListFn: () => true,
        plotItemExtra: { kmz_study: "ATR" },
      },
    );
    expect(plotItems[0]).toMatchObject({
      object_name: "maps/26-450017 ATR Google Map.kmz",
      kmz_study: "ATR",
      plot_project_code: "26-450017",
    });
  });

  it("keeps GCS successes when a file hits a 429 that is not recovered", async () => {
    initResumableUpload.mockImplementation(async ({ object_name }) => {
      if (object_name.includes("fail")) {
        const err = new Error("Request failed with status code 429");
        err.response = { status: 429 };
        throw err;
      }
      return {
        upload_url: `https://example.test/${object_name}`,
        gcs_uri: `gs://bucket/${object_name}`,
      };
    });

    const { uploaded, errorItems } = await executeResumableUpload(
      [csvRow("ok.bin"), csvRow("fail.zip")],
      { max_concurrent_resumable: 2 },
      "req-1",
      "dest",
      () => {},
      null,
      { plotTypeFn: () => null, isLocationsListFn: () => false },
    );

    expect(uploaded).toHaveLength(1);
    expect(errorItems).toHaveLength(1);
    expect(errorItems[0].summary).toMatch(/too many requests/i);
  });

  it("returns empty collections when there is nothing to upload", async () => {
    const onProgress = vi.fn();
    const result = await executeResumableUpload([], { max_concurrent_resumable: 2 }, "req-1", "dest", onProgress);
    expect(result).toEqual({ uploaded: [], errorItems: [], failedRows: [], plotItems: [] });
    expect(onProgress).not.toHaveBeenCalled();
  });

  it("adds plot_project_code for locations-list plot rows", async () => {
    const rows = [{
      generatedPath: "Locations List/26-430064 Locations List-001.xlsx",
      relativePath: "Locations List/26-430064 Locations List-001.xlsx",
      file: new File(["TIME\n08:00,1"], "26-430064 Locations List-001.xlsx", { type: "application/vnd.ms-excel" }),
    }];
    const { plotItems } = await executeResumableUpload(
      rows,
      { max_concurrent_resumable: 1 },
      "req-1",
      "dest",
      () => {},
      "26-430064",
      {
        plotTypeFn: () => "excel",
        isLocationsListFn: (path) => path.includes("Locations List"),
      },
    );
    expect(plotItems[0]).toMatchObject({
      plot_project_code: "26-430064",
      object_name: "Locations List/26-430064 Locations List-001.xlsx",
    });
  });

  it("stops the batch when connectivity watch reports a lost network", async () => {
    initResumableUpload.mockImplementation(async () => {
      connectivityWatchOnLost?.();
      return {
        upload_url: "https://example.test/slow",
        gcs_uri: "gs://bucket/slow.bin",
      };
    });

    await expect(
      executeResumableUpload(
        [csvRow("slow.bin")],
        { max_concurrent_resumable: 1 },
        "req-1",
        "dest",
        () => {},
        null,
        { plotTypeFn: () => null, isLocationsListFn: () => false },
      ),
    ).rejects.toMatchObject({ code: "NETWORK_INTERRUPTED" });
  });

  it("aborts in-flight uploads when a parent session signal is cancelled", async () => {
    initResumableUpload.mockImplementation(async (_payload, _requestId, options) => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      if (options?.signal?.aborted) {
        const err = new DOMException("Aborted", "AbortError");
        throw err;
      }
      return {
        upload_url: "https://example.test/slow",
        gcs_uri: "gs://bucket/slow.bin",
      };
    });

    const controller = new AbortController();
    const promise = executeResumableUpload(
      [csvRow("slow.bin")],
      { max_concurrent_resumable: 1 },
      "req-1",
      "dest",
      () => {},
      null,
      {
        plotTypeFn: () => null,
        isLocationsListFn: () => false,
        signal: controller.signal,
      },
    );

    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("reports upload progress while chunks are transferred", async () => {
    uploadFileResumable.mockImplementation(async (_url, _file, options) => {
      options?.onProgress?.(4, 8);
    });

    const onProgress = vi.fn();
    await executeResumableUpload(
      [csvRow("Cars/a.csv")],
      { max_concurrent_resumable: 1 },
      "req-1",
      "dest",
      onProgress,
      null,
      { plotTypeFn: () => null, isLocationsListFn: () => false },
    );

    expect(onProgress).toHaveBeenLastCalledWith({ done: 4, total: 12 });
  });

  it("calls onPlottableGcsUploaded when skipPlotItems is set", async () => {
    const onPlottableGcsUploaded = vi.fn();
    await executeResumableUpload(
      [csvRow("Cars/a.csv")],
      { max_concurrent_resumable: 1 },
      "req-1",
      "dest",
      () => {},
      null,
      {
        plotTypeFn: () => "csv",
        isLocationsListFn: () => false,
        skipPlotItems: true,
        onPlottableGcsUploaded,
      },
    );
    expect(onPlottableGcsUploaded).toHaveBeenCalledWith({
      gcs_uri: "gs://bucket/Cars/a.csv",
      object_name: "Cars/a.csv",
    });
  });

  it("uses the upload path when it differs from the generated path", async () => {
    const row = {
      generatedPath: "Cars/original.csv",
      relativePath: "Cars/original.csv",
      uploadPath: "Cars/renamed.csv",
      file: new File(["TIME\n08:00,1"], "original.csv", { type: "text/csv" }),
    };
    const { uploaded } = await executeResumableUpload(
      [row],
      { max_concurrent_resumable: 1 },
      "req-1",
      "dest",
      () => {},
      null,
      { plotTypeFn: () => null, isLocationsListFn: () => false },
    );
    expect(initResumableUpload).toHaveBeenCalledWith(
      expect.objectContaining({ object_name: "Cars/renamed.csv" }),
      "req-1",
      expect.any(Object),
    );
    expect(uploaded[0]).toMatchObject({
      filename: "Cars/renamed.csv",
      relativePath: "Cars/original.csv",
    });
  });
});

describe("plotJobSortKey", () => {
  it("prioritises locations list, then csv, then other files", () => {
    expect(plotJobSortKey("Locations List/a.xlsx", () => true)).toBe(0);
    expect(plotJobSortKey("Cars/a.csv")).toBe(1);
    expect(plotJobSortKey("notes.txt")).toBe(2);
  });
});

describe("newRequestId", () => {
  it("uses crypto.randomUUID when available", () => {
    vi.stubGlobal("crypto", { randomUUID: () => "uuid-test" });
    expect(newRequestId()).toBe("uuid-test");
    vi.unstubAllGlobals();
  });

  it("falls back to a timestamped id when crypto is unavailable", () => {
    vi.stubGlobal("crypto", undefined);
    expect(newRequestId()).toMatch(/^cid-\d+-[0-9a-f]+$/);
    vi.unstubAllGlobals();
  });
});
