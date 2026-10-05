import { describe, expect, it } from "vitest";
import {
  centerMatches,
  mapViewportIsReady,
  zoomAfterLocationsFit,
} from "../../../src/lib/mapCameraFit.js";

describe("mapCameraFit", () => {
  it("treats a zero-size map container as not ready to fit", () => {
    expect(mapViewportIsReady(0, 0)).toBe(false);
    expect(mapViewportIsReady(1, 400)).toBe(false);
    expect(mapViewportIsReady(800, 600)).toBe(true);
  });

  it("does not zoom out past the all-locations minimum after fit", () => {
    expect(zoomAfterLocationsFit(12, 16)).toBe(16);
    expect(zoomAfterLocationsFit(18, 16)).toBe(18);
    expect(zoomAfterLocationsFit(null, 16)).toBe(16);
  });

  it("leaves zoom alone when no minimum is requested", () => {
    expect(zoomAfterLocationsFit(14, null)).toBe(14);
    expect(zoomAfterLocationsFit(undefined, null)).toBeNull();
  });

  it("matches a center that is already the settled camera", () => {
    expect(centerMatches({ lat: 1, lng: 2 }, 1, 2)).toBe(true);
    expect(centerMatches({ lat: 1, lng: 2 }, 1.01, 2)).toBe(false);
  });
});
