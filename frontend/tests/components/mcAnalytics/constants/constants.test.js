import { describe, expect, it } from "vitest";
import { SUDDEN_SHIFT_COLORS } from "@/components/mcAnalytics/constants.js";

describe("SUDDEN_SHIFT_COLORS", () => {
  it("uses the cheddar-orange rise/drop palette", () => {
    expect(SUDDEN_SHIFT_COLORS.rise.solid).toBe("#fb923c");
    expect(SUDDEN_SHIFT_COLORS.rise.gradStart).toBe("#fdba74");
    expect(SUDDEN_SHIFT_COLORS.rise.gradEnd).toBe("#fb923c");
    expect(SUDDEN_SHIFT_COLORS.drop.solid).toBe("#ea580c");
    expect(SUDDEN_SHIFT_COLORS.drop.gradStart).toBe("#f97316");
    expect(SUDDEN_SHIFT_COLORS.drop.gradEnd).toBe("#ea580c");
  });

  it("exposes matching alpha gradient stops", () => {
    expect(SUDDEN_SHIFT_COLORS.rise.gradStartAlpha).toContain("253,186,116");
    expect(SUDDEN_SHIFT_COLORS.rise.gradEndAlpha).toContain("251,146,60");
    expect(SUDDEN_SHIFT_COLORS.drop.gradStartAlpha).toContain("249,115,22");
    expect(SUDDEN_SHIFT_COLORS.drop.gradEndAlpha).toContain("234,88,12");
  });
});
