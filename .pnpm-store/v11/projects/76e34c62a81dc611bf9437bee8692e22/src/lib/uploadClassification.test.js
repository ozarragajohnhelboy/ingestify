import { describe, expect, it } from "vitest";
import { isTrjIdInput, sanitizeTrjIdInput } from "./uploadClassification.js";

describe("TRJ ID input helpers", () => {
  it("uppercases letters and keeps only letters, numbers, and hyphens", () => {
    expect(sanitizeTrjIdInput("ab-123_cd / x!")).toBe("AB-123CDX");
  });

  it("accepts unlimited alphanumeric hyphen IDs", () => {
    expect(isTrjIdInput("ABC-123-XYZ-00000000000000000000")).toBe(true);
    expect(isTrjIdInput("ABC_123")).toBe(false);
    expect(isTrjIdInput("ABC 123")).toBe(false);
  });
});
