import { describe, expect, it } from "vitest";
import {
  CORRUPT_TRJ_REASON,
  EMPTY_TRJ_REASON,
  inspectTrjBytes,
  normalizeTrjInvalidFiles,
  partitionLocalTrjItems,
  trjInvalidFileKindLabel,
  trjInvalidReasonLabel,
  trjSkipObjectNames,
  trjSkippedObjectLabels,
  trjValidFilesReady,
} from "@/lib/trjInvalidFiles.js";

function validTrjBytes() {
  return Uint8Array.from([0xa1, 0x65, 0x7a, 0x6f, 0x6e, 0x65, 0x73, 0x80]);
}

function fullCorruptBytes() {
  return Uint8Array.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xaa, 0x78, 0x20, 0x54, 0x72, 0x61, 0x51]);
}

function mildCorruptBytes() {
  const valid = validTrjBytes();
  return valid.subarray(0, 4);
}

describe("trjInvalidReasonLabel", () => {
  it("explains empty files", () => {
    expect(trjInvalidReasonLabel("empty TRJ file")).toBe("Empty TRJ file (0 bytes).");
  });

  it("explains corrupted files", () => {
    expect(trjInvalidReasonLabel("corrupted TRJ file")).toBe("Corrupted TRJ file.");
    expect(trjInvalidFileKindLabel("Corrupted TRJ file.")).toBe("corrupted");
    expect(trjInvalidFileKindLabel("empty TRJ file")).toBe("invalid");
  });

  it("falls back when the backend omits a reason", () => {
    expect(trjInvalidReasonLabel("")).toBe("Cannot decode TRJ payload.");
  });
});

describe("inspectTrjBytes", () => {
  it("accepts a structured CBOR TRJ with a zones array", () => {
    expect(inspectTrjBytes(validTrjBytes())).toBeNull();
    expect(inspectTrjBytes(new TextEncoder().encode(JSON.stringify({ zones: [] })))).toBeNull();
  });

  it("flags empty, fully corrupted, and truncated TRJ payloads", () => {
    expect(inspectTrjBytes(new Uint8Array())).toBe(EMPTY_TRJ_REASON);
    expect(inspectTrjBytes(fullCorruptBytes())).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(mildCorruptBytes())).toBe(CORRUPT_TRJ_REASON);
  });
});

describe("normalizeTrjInvalidFiles", () => {
  it("keeps filename, object path, and a readable reason", () => {
    expect(
      normalizeTrjInvalidFiles([
        {
          file_name: "20260801_101057B_mp4.trj",
          object_name: "26-360050/loc-1/20260801_101057B_mp4.trj",
          reason: "empty TRJ file",
        },
      ]),
    ).toEqual([
      {
        file_name: "20260801_101057B_mp4.trj",
        object_name: "26-360050/loc-1/20260801_101057B_mp4.trj",
        reason: "Empty TRJ file (0 bytes).",
      },
    ]);
  });

  it("dedupes the same object path", () => {
    const files = normalizeTrjInvalidFiles([
      { file_name: "a.trj", object_name: "folder/a.trj", reason: "empty TRJ file" },
      { file_name: "a.trj", object_name: "folder/a.trj", reason: "empty TRJ file" },
    ]);
    expect(files).toHaveLength(1);
  });
});

describe("partitionLocalTrjItems", () => {
  it("flags empty local TRJ files and keeps valid ones", async () => {
    const valid = { relativePath: "ok.trj", file: new File([validTrjBytes()], "ok.trj") };
    const empty = { relativePath: "bad.trj", file: new File([], "bad.trj") };
    const result = await partitionLocalTrjItems([valid, empty]);
    expect(result.validItems).toEqual([valid]);
    expect(result.invalidFiles).toEqual([
      {
        file_name: "bad.trj",
        object_name: "bad.trj",
        reason: "Empty TRJ file (0 bytes).",
      },
    ]);
  });

  it("flags fully and mildly corrupted local TRJ files for skip", async () => {
    const valid = { relativePath: "ok.trj", file: new File([validTrjBytes()], "ok.trj") };
    const full = {
      relativePath: "20260122_023450B_mp4_FULL_CORRUPT.trj",
      file: new File([fullCorruptBytes()], "20260122_023450B_mp4_FULL_CORRUPT.trj"),
    };
    const mild = {
      relativePath: "20260122_023450B_mp4_MILD_CORRUPT.trj",
      file: new File([mildCorruptBytes()], "20260122_023450B_mp4_MILD_CORRUPT.trj"),
    };
    const result = await partitionLocalTrjItems([valid, full, mild]);
    expect(result.validItems).toEqual([valid]);
    expect(result.invalidFiles.map((file) => file.file_name)).toEqual([
      "20260122_023450B_mp4_FULL_CORRUPT.trj",
      "20260122_023450B_mp4_MILD_CORRUPT.trj",
    ]);
    expect(result.invalidFiles.every((file) => file.reason === "Corrupted TRJ file.")).toBe(true);
  });
});

describe("trj skip helpers", () => {
  it("collects object names to exclude from process", () => {
    expect(
      trjSkipObjectNames([
        { file_name: "a.trj", object_name: "folder/a.trj", reason: "empty TRJ file" },
      ]),
    ).toEqual(["folder/a.trj"]);
  });

  it("formats skipped labels for ingest results", () => {
    expect(
      trjSkippedObjectLabels([
        { file_name: "a.trj", object_name: "folder/a.trj", reason: "empty TRJ file" },
      ]),
    ).toEqual(["folder/a.trj: Empty TRJ file (0 bytes)."]);
  });
});

describe("trjValidFilesReady", () => {
  it("allows process when valid files remain after invalid exclusions", () => {
    expect(trjValidFilesReady({ validCount: 4, detectionStatus: "ready" })).toBe(true);
    expect(trjValidFilesReady({ validCount: 57, detectionStatus: "invalid" })).toBe(true);
  });

  it("blocks process when every selected file is invalid", () => {
    expect(trjValidFilesReady({ validCount: 0, detectionStatus: "invalid" })).toBe(false);
    expect(trjValidFilesReady({ validCount: 0, detectionStatus: "ready" })).toBe(false);
    expect(trjValidFilesReady({ validCount: 0, detectionStatus: "checking" })).toBe(false);
  });
});
