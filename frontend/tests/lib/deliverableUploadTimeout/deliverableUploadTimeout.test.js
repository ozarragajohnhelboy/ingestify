import { describe, expect, it } from "vitest";
import { computeDeliverableUploadTimeoutMs } from "@/api/deliverable.js";

describe("computeDeliverableUploadTimeoutMs", () => {
  it("includes per-file headroom for a single small file", () => {
    expect(computeDeliverableUploadTimeoutMs([{ size: 1024 }])).toBe(300_020);
  });

  it("matches the prior five-file budget before size scaling", () => {
    const files = Array.from({ length: 5 }, () => ({ size: 0 }));
    expect(computeDeliverableUploadTimeoutMs(files)).toBe(780_000);
  });

  it("adds time for large workbook payloads", () => {
    const files = [{ size: 40 * 1024 * 1024 }];
    expect(computeDeliverableUploadTimeoutMs(files)).toBe(1_100_000);
  });
});
