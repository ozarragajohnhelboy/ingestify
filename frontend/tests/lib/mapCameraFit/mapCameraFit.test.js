import { describe, expect, it } from "vitest";
import {
  centerMatches,
  coordFocusPlan,
  fittedZoom,
  frameLocationsZoom,
  mapBoundsContain,
  mapFramesLocations,
  mapViewportCanFrame,
  mapViewportIsReady,
  zoomAfterLocationsFit,
} from "../../../src/lib/mapCameraFit.js";

describe("mapCameraFit", () => {
  it("treats a zero-size map container as not ready to fit", () => {
    expect(mapViewportIsReady(0, 0)).toBe(false);
    expect(mapViewportIsReady(0, 400)).toBe(false);
    expect(mapViewportIsReady(1, 400)).toBe(false);
    expect(mapViewportIsReady(800, 600)).toBe(true);
  });

  it("matches a center that is already the settled camera", () => {
    expect(centerMatches({ lat: 1, lng: 2 }, 1, 2)).toBe(true);
    expect(centerMatches({ lat: 1, lng: 2 }, 1.01, 2)).toBe(false);
  });

  it("places one site directly instead of flying fitBounds", () => {
    const plan = coordFocusPlan([{ lat: 25.70130229602486, lng: -80.2932904844638 }]);
    expect(plan.direct).toBe(true);
    expect(plan.lat).toBeCloseTo(25.70130229602486, 6);
    expect(plan.lng).toBeCloseTo(-80.2932904844638, 6);
  });

  it("places a tight cluster directly so every pin stays in frame", () => {
    const plan = coordFocusPlan([
      { lat: 29.33258091587559, lng: -81.12654757535005 },
      { lat: 29.33330462208462, lng: -81.12588219497405 },
      { lat: 29.3326327250222, lng: -81.12496621642302 },
      { lat: 29.33198575557241, lng: -81.12562811264469 },
    ]);
    expect(plan.direct).toBe(true);
    expect(plan.lat).toBeGreaterThan(29.33);
    expect(plan.lat).toBeLessThan(29.334);
    expect(plan.lng).toBeLessThan(-81.12);
  });

  it("fits a wide project from its center instead of a direct zoom", () => {
    const plan = coordFocusPlan([
      { lat: 25.76, lng: -80.19 },
      { lat: 29.76, lng: -95.36 },
    ]);
    expect(plan.direct).toBe(false);
    expect(plan.lat).toBeCloseTo(27.76, 2);
  });

  it("raises a fit that landed further out than the minimum and leaves a closer fit", () => {
    expect(zoomAfterLocationsFit(12, 16)).toBe(16);
    expect(zoomAfterLocationsFit(18, 16)).toBe(18);
    expect(zoomAfterLocationsFit(14, null)).toBe(14);
    expect(zoomAfterLocationsFit(Number.NaN, 16)).toBe(16);
  });

  it("does not zoom in past the frame that still shows every pin", () => {
    expect(frameLocationsZoom(12, 16)).toBe(12);
    expect(frameLocationsZoom(18, 16)).toBe(18);
    expect(frameLocationsZoom(14, null)).toBe(14);
  });

  it("does not invent a close zoom when the map size is unknown", () => {
    expect(frameLocationsZoom(null, 16)).toBeNull();
    expect(frameLocationsZoom(Number.NaN, 16)).toBeNull();
  });

  it("waits until the map is large enough to frame pins", () => {
    expect(mapViewportCanFrame(0, 0)).toBe(false);
    expect(mapViewportCanFrame(40, 400)).toBe(false);
    expect(mapViewportCanFrame(800, 600)).toBe(true);
  });

  it("does not treat a world view that contains the pins as a frame", () => {
    const plan = coordFocusPlan([
      { lat: 40.71, lng: -74.0 },
      { lat: 40.75, lng: -73.98 },
    ]);
    const world = {
      contains: () => true,
      getCenter: () => ({ lat: () => 0, lng: () => 0 }),
      getNorthEast: () => ({ lat: () => 85, lng: () => 180 }),
      getSouthWest: () => ({ lat: () => -85, lng: () => -180 }),
    };
    const framed = {
      contains: () => true,
      getCenter: () => ({ lat: () => plan.lat, lng: () => plan.lng }),
      getNorthEast: () => ({ lat: () => plan.lat + 0.03, lng: () => plan.lng + 0.03 }),
      getSouthWest: () => ({ lat: () => plan.lat - 0.03, lng: () => plan.lng - 0.03 }),
    };
    expect(mapFramesLocations(world, plan)).toBe(false);
    expect(mapFramesLocations(framed, plan)).toBe(true);
    expect(mapFramesLocations(null, plan)).toBe(false);
  });

  it("frames a wide project further out than the all-locations minimum", () => {
    const zoom = fittedZoom({
      latSpan: 4,
      lngSpan: 15,
      centerLat: 27.76,
      width: 800,
      height: 600,
      padding: 24,
    });
    expect(zoom).toBeLessThan(16);
    expect(frameLocationsZoom(zoom, 16)).toBe(zoom);
  });

  it("frames a short city span without a second zoom in to the minimum", () => {
    const zoom = fittedZoom({
      latSpan: 0.05,
      lngSpan: 0.05,
      centerLat: 25.76,
      width: 1000,
      height: 700,
      padding: 24,
    });
    expect(zoom).toBeGreaterThan(10);
    expect(zoom).toBeLessThan(16);
    expect(frameLocationsZoom(zoom, 16)).toBe(zoom);
  });

  it("returns no zoom until the map has a real viewport", () => {
    expect(fittedZoom({
      latSpan: 0.05,
      lngSpan: 0.05,
      centerLat: 25.76,
      width: 0,
      height: 600,
      padding: 24,
    })).toBeNull();
  });

  it("requires every pin inside the bounds", () => {
    const points = [{ lat: 29.33, lng: -81.12 }, { lat: 29.34, lng: -81.13 }];
    const bounds = {
      contains: (point) => point.lat > 29 && point.lat < 30 && point.lng < -81 && point.lng > -82,
    };
    expect(mapBoundsContain(bounds, points)).toBe(true);
    expect(mapBoundsContain(bounds, [...points, { lat: 40, lng: -81.12 }])).toBe(false);
    expect(mapBoundsContain(null, points)).toBe(false);
  });
});
