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

function hex(text) {
  return Uint8Array.from(text.match(/../g).map((pair) => Number.parseInt(pair, 16)));
}

function validTrjBytes() {
  return hex("a1657a6f6e657380");
}

function fullCorruptBytes() {
  return Uint8Array.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xaa, 0x78, 0x20, 0x54, 0x72, 0x61, 0x51]);
}

function mildCorruptBytes() {
  return validTrjBytes().subarray(0, 4);
}

describe("trjInvalidReasonLabel", () => {
  it("explains empty files", () => {
    expect(trjInvalidReasonLabel("empty TRJ file")).toBe("Empty TRJ file (0 bytes).");
    expect(trjInvalidReasonLabel("Empty TRJ file (0 bytes).")).toBe("Empty TRJ file (0 bytes).");
  });

  it("explains corrupted files", () => {
    expect(trjInvalidReasonLabel("corrupted TRJ file")).toBe("Corrupted TRJ file.");
    expect(trjInvalidReasonLabel("Corrupted TRJ file.")).toBe("Corrupted TRJ file.");
    expect(trjInvalidFileKindLabel("Corrupted TRJ file.")).toBe("corrupted");
    expect(trjInvalidFileKindLabel("empty TRJ file")).toBe("invalid");
  });

  it("falls back when the backend omits a reason", () => {
    expect(trjInvalidReasonLabel("")).toBe("Cannot decode TRJ payload.");
    expect(trjInvalidReasonLabel("cannot decode TRJ payload")).toBe("cannot decode TRJ payload");
  });
});

describe("inspectTrjBytes", () => {
  it("accepts a structured CBOR TRJ with a zones array", () => {
    expect(inspectTrjBytes(validTrjBytes())).toBeNull();
    expect(inspectTrjBytes(validTrjBytes().buffer)).toBeNull();
    expect(inspectTrjBytes([0xa1, 0x65, 0x7a, 0x6f, 0x6e, 0x65, 0x73, 0x80])).toBeNull();
    expect(inspectTrjBytes(new TextEncoder().encode(` \n${JSON.stringify({ zones: [] })}`))).toBeNull();
  });

  it("accepts nested CBOR types used in real TRJ payloads", () => {
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a265747970657381654648574132657370656564fb4029000000000000"))).toBeNull();
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a565747970657380616e216166f46174f5617af6"))).toBeNull();
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a26574797065738064626c6f6243616263"))).toBeNull();
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a265747970657380616e1818"))).toBeNull();
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a265747970657380616e190100"))).toBeNull();
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a265747970657380616e1a00011170"))).toBeNull();
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a265747970657380616e1b0000000100000000"))).toBeNull();
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a265747970657380616e39012b"))).toBeNull();
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a265747970657380657370656564c001"))).toBeNull();
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a265747970657380657370656564fa41400000"))).toBeNull();
  });

  it("flags empty, fully corrupted, and truncated TRJ payloads", () => {
    expect(inspectTrjBytes(new Uint8Array())).toBe(EMPTY_TRJ_REASON);
    expect(inspectTrjBytes(null)).toBe(EMPTY_TRJ_REASON);
    expect(inspectTrjBytes(fullCorruptBytes())).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(mildCorruptBytes())).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(new Uint8Array([0x20, 0x0a]))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(new TextEncoder().encode("[]"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1666865616465726178"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e65738101"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e657381a0"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f726965738101"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e657381a16c7472616a6563746f7269657381a1657479706573654648574132"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("18"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e657318"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e657319"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e65731a"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e65731b"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e6573fa"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e6573fb"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e657343"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(hex("a1657a6f6e6573f7"))).toBe(CORRUPT_TRJ_REASON);
    expect(inspectTrjBytes(new TextEncoder().encode("{"))).toBe(CORRUPT_TRJ_REASON);
  });

  it("accepts marker-encoded TRJ bytes that are not structured CBOR", () => {
    expect(inspectTrjBytes(new TextEncoder().encode("xxeconfsyy"))).toBeNull();
    expect(inspectTrjBytes(new Uint8Array([0x01, 0x02, 0x03]))).toBe(CORRUPT_TRJ_REASON);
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

  it("fills missing names and ignores non-arrays", () => {
    expect(normalizeTrjInvalidFiles(null)).toEqual([]);
    expect(normalizeTrjInvalidFiles([{ reason: "empty TRJ file" }])[0].file_name).toBe("unknown.trj");
    expect(normalizeTrjInvalidFiles([{ object_name: "folder/only.trj" }])[0].file_name).toBe("only.trj");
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

  it("treats missing files and unreadable bytes as invalid", async () => {
    const unnamed = { file: new File([validTrjBytes()], "from-name.trj") };
    const missing = { relativePath: "gone.trj" };
    const unreadable = { relativePath: "boom.trj", file: new File([validTrjBytes()], "boom.trj") };
    unreadable.file.arrayBuffer = () => Promise.reject(new Error("read failed"));
    const result = await partitionLocalTrjItems([unnamed, missing, unreadable, null]);
    expect(result.validItems).toEqual([unnamed]);
    expect(result.invalidFiles.map((file) => file.file_name)).toEqual(["gone.trj", "boom.trj", "unknown.trj"]);
    expect(await partitionLocalTrjItems()).toEqual({ validItems: [], invalidFiles: [] });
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
    expect(trjValidFilesReady()).toBe(false);
    expect(trjValidFilesReady({ validCount: 0, detectionStatus: "checking" })).toBe(false);
  });
});
