import { describe, expect, it } from "vitest";
import {
  normalizeTrjInvalidFiles,
  partitionLocalTrjItems,
  trjInvalidReasonLabel,
  trjSkipObjectNames,
  trjSkippedObjectLabels,
  trjValidFilesReady,
} from "@/lib/trjInvalidFiles.js";

describe("trjInvalidReasonLabel", () => {
  it("explains empty files", () => {
    expect(trjInvalidReasonLabel("empty TRJ file")).toBe("Empty TRJ file (0 bytes).");
  });

  it("falls back when the backend omits a reason", () => {
    expect(trjInvalidReasonLabel("")).toBe("Cannot decode TRJ payload.");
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
  it("flags empty local TRJ files and keeps valid ones", () => {
    const valid = { relativePath: "ok.trj", file: new File(["cbor"], "ok.trj") };
    const empty = { relativePath: "bad.trj", file: new File([], "bad.trj") };
    const result = partitionLocalTrjItems([valid, empty]);
    expect(result.validItems).toEqual([valid]);
    expect(result.invalidFiles).toEqual([
      {
        file_name: "bad.trj",
        object_name: "bad.trj",
        reason: "Empty TRJ file (0 bytes).",
      },
    ]);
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
