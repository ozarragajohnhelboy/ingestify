import { beforeEach, describe, expect, it, vi } from "vitest";

const initResumableUpload = vi.fn();
const uploadFileResumable = vi.fn();
const readFileBase64Limited = vi.fn();

vi.mock("@/api/upload.js", () => ({
  initResumableUpload: (...args) => initResumableUpload(...args),
}));

vi.mock("@/lib/gcsResumable.js", async () => {
  const actual = await vi.importActual("@/lib/gcsResumable.js");
  return {
    ...actual,
    uploadFileResumable: (...args) => uploadFileResumable(...args),
  };
});

vi.mock("@/lib/btFolderValidation.js", () => ({
  readFileBase64Limited: (...args) => readFileBase64Limited(...args),
}));

vi.mock("@/lib/connectivityProbe.js", () => ({
  startUploadConnectivityWatch: () => () => {},
}));

import { executeResumableUpload } from "@/lib/executeResumableUpload.js";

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
    uploadFileResumable.mockReset();
    readFileBase64Limited.mockReset();
    initResumableUpload.mockImplementation(async ({ object_name }) => ({
      upload_url: `https://example.test/${object_name}`,
      gcs_uri: `gs://bucket/${object_name}`,
    }));
    uploadFileResumable.mockResolvedValue(undefined);
    readFileBase64Limited.mockResolvedValue("Y3N2");
  });

  it("uploads files and still builds plot payloads after GCS transfer", async () => {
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
      content_b64: "Y3N2",
      gcs_uri: "gs://bucket/Cars/a.csv",
    });
    expect(initResumableUpload).toHaveBeenCalledTimes(2);
    expect(uploadFileResumable).toHaveBeenCalledTimes(2);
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
});
