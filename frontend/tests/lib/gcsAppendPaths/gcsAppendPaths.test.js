import { describe, expect, it } from "vitest";
import {
  applyGcsAppendPaths,
  gcsUploadObjectName,
  resolveGcsAppendPath,
} from "@/lib/gcsAppendPaths.js";

describe("resolveGcsAppendPath", () => {
  it("keeps path when unused", () => {
    const taken = new Set(["other.csv"]);
    expect(resolveGcsAppendPath("Cars/26-99234.csv", taken)).toBe("Cars/26-99234.csv");
  });

  it("appends (1) on first conflict", () => {
    const taken = new Set(["Cars/26-99234.csv"]);
    expect(resolveGcsAppendPath("Cars/26-99234.csv", taken)).toBe("Cars/26-99234(1).csv");
  });

  it("increments until free", () => {
    const taken = new Set(["Cars/26-99234.csv", "Cars/26-99234(1).csv"]);
    expect(resolveGcsAppendPath("Cars/26-99234.csv", taken)).toBe("Cars/26-99234(2).csv");
  });

  it("normalizes backslashes and leading slashes", () => {
    const taken = new Set();
    expect(resolveGcsAppendPath("\\Cars\\26-99234.csv", taken)).toBe("Cars/26-99234.csv");
  });

  it("treats nullish object names as empty paths", () => {
    const taken = new Set();
    expect(resolveGcsAppendPath(null, taken)).toBe("");
    expect(resolveGcsAppendPath(undefined, taken)).toBe("");
  });

  it("handles root-level filenames without extension", () => {
    const taken = new Set(["readme"]);
    expect(resolveGcsAppendPath("readme", taken)).toBe("readme(1)");
  });

  it("increments when stem already has (n) suffix", () => {
    const taken = new Set(["26-99234(1).csv"]);
    expect(resolveGcsAppendPath("26-99234(1).csv", taken)).toBe("26-99234(2).csv");
  });

  it("handles duplicates within one batch", () => {
    const rows = [
      { generatedPath: "Cars/26-99234.csv" },
      { generatedPath: "Cars/26-99234.csv" },
    ];
    const out = applyGcsAppendPaths(rows, ["Cars/26-99234.csv"]);
    expect(out[0].uploadPath).toBe("Cars/26-99234(1).csv");
    expect(out[1].uploadPath).toBe("Cars/26-99234(2).csv");
  });

  it("does not append when the same filename lives in a different day folder", () => {
    const existing = ["Day 1 CSV/26-020098 Cars-001.csv"];
    const rows = [{ generatedPath: "Day 2 CSV/26-020098 Cars-001.csv" }];
    const out = applyGcsAppendPaths(rows, existing);
    expect(out[0].uploadPath).toBe("Day 2 CSV/26-020098 Cars-001.csv");
  });

  it("appends only when the same day folder path is already taken", () => {
    const existing = ["Day 1 CSV/26-020098 Cars-001.csv"];
    const rows = [{ generatedPath: "Day 1 CSV/26-020098 Cars-001.csv" }];
    const out = applyGcsAppendPaths(rows, existing);
    expect(out[0].uploadPath).toBe("Day 1 CSV/26-020098 Cars-001(1).csv");
  });

  it("accepts missing existing path list", () => {
    const rows = [{ generatedPath: "Cars/26-99234.csv" }];
    const out = applyGcsAppendPaths(rows, null);
    expect(out[0].uploadPath).toBe("Cars/26-99234.csv");
  });
});

describe("gcsUploadObjectName", () => {
  it("prefers uploadPath when present", () => {
    expect(
      gcsUploadObjectName({ uploadPath: "Cars/a(1).csv", generatedPath: "Cars/a.csv" })
    ).toBe("Cars/a(1).csv");
  });

  it("falls back to generatedPath", () => {
    expect(gcsUploadObjectName({ generatedPath: "Cars/a.csv" })).toBe("Cars/a.csv");
  });
});
