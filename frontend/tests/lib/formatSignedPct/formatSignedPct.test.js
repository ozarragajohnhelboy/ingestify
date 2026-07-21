import { describe, expect, it } from "vitest";
import { formatSignedPctChange } from "@/lib/formatSignedPct.js";

describe("formatSignedPctChange", () => {
  it("prefixes spikes with +", () => {
    expect(formatSignedPctChange(40, 80)).toBe("+80%");
  });

  it("prefixes drops with - even when pctChange is a positive magnitude", () => {
    expect(formatSignedPctChange(-40, 80)).toBe("-80%");
  });

  it("treats zero change as a drop-style sign", () => {
    expect(formatSignedPctChange(0, 0)).toBe("-0%");
  });
});
