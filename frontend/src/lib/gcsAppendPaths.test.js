import { describe, expect, it } from "vitest";
import { applyGcsAppendPaths, resolveGcsAppendPath } from "./gcsAppendPaths.js";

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

  it("handles duplicates within one batch", () => {
    const rows = [
      { generatedPath: "Cars/26-99234.csv" },
      { generatedPath: "Cars/26-99234.csv" },
    ];
    const out = applyGcsAppendPaths(rows, ["Cars/26-99234.csv"]);
    expect(out[0].uploadPath).toBe("Cars/26-99234(1).csv");
    expect(out[1].uploadPath).toBe("Cars/26-99234(2).csv");
  });
});
