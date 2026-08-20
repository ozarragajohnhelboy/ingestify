import { describe, expect, it } from "vitest";
import {
  splitFhwaClassHeatmapLabel,
  splitStackedHeatmapColumnLabel,
} from "@/lib/analyticsHeatmapLabels.js";

describe("splitStackedHeatmapColumnLabel", () => {
  it("splits day and date onto separate lines", () => {
    expect(splitStackedHeatmapColumnLabel("Mon 12/4")).toEqual({
      primary: "Mon",
      secondary: "12/4",
    });
    expect(splitStackedHeatmapColumnLabel("Wed 03/15/2024")).toEqual({
      primary: "Wed",
      secondary: "03/15/2024",
    });
  });

  it("returns null for single-token labels", () => {
    expect(splitStackedHeatmapColumnLabel("Mon")).toBeNull();
    expect(splitStackedHeatmapColumnLabel("")).toBeNull();
    expect(splitStackedHeatmapColumnLabel(null)).toBeNull();
  });
});

describe("splitFhwaClassHeatmapLabel", () => {
  it("splits FHWA class numbers for stacked headers", () => {
    expect(splitFhwaClassHeatmapLabel("FHWA2")).toEqual({ prefix: "FHWA", number: 2 });
    expect(splitFhwaClassHeatmapLabel("fhwa13")).toEqual({ prefix: "FHWA", number: 13 });
  });

  it("returns null for non-FHWA labels", () => {
    expect(splitFhwaClassHeatmapLabel("Bike")).toBeNull();
    expect(splitFhwaClassHeatmapLabel("")).toBeNull();
  });
});
