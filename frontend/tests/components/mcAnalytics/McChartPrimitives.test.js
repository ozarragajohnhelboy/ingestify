import { describe, expect, it } from "vitest";
import { gapBandProps } from "@/components/mcAnalytics/McChartPrimitives.jsx";

describe("gapBandProps", () => {
  it("uses stripe fill, no stroke, and extendDomain clipping for overlap-safe bands", () => {
    const light = gapBandProps(false, "gapStripe_count");
    expect(light.fill).toBe("url(#gapStripe_count)");
    expect(light.stroke).toBe("none");
    expect(light.ifOverflow).toBe("extendDomain");

    const dark = gapBandProps(true, null);
    expect(dark.fill).toBe("rgba(148,163,184,0.22)");
    expect(dark.stroke).toBe("none");
  });
});
