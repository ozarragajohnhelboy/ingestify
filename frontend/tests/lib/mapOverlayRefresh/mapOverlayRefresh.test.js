import { describe, expect, it, vi } from "vitest";
import {
  mapGestureBlocksOverlayRefresh,
  refreshGoogleMapOverlays,
} from "../../../src/lib/mapOverlayRefresh.js";

describe("mapOverlayRefresh", () => {
  it("blocks overlay refresh while the user is panning or zooming", () => {
    expect(mapGestureBlocksOverlayRefresh(true)).toBe(true);
    expect(mapGestureBlocksOverlayRefresh(false)).toBe(false);
    expect(mapGestureBlocksOverlayRefresh(undefined)).toBe(false);
  });

  it("does not resize or panTo during a map gesture", () => {
    const panTo = vi.fn();
    const trigger = vi.fn();
    const map = { getCenter: () => ({ lat: () => 1, lng: () => 2 }), panTo };
    expect(refreshGoogleMapOverlays(map, { gestureActive: true, mapsEvent: { trigger } })).toBe(false);
    expect(trigger).not.toHaveBeenCalled();
    expect(panTo).not.toHaveBeenCalled();
  });

  it("resizes and recenters when the map is idle", () => {
    const center = { lat: () => -33.8, lng: () => 151.2 };
    const panTo = vi.fn();
    const trigger = vi.fn();
    const map = { getCenter: () => center, panTo };
    expect(refreshGoogleMapOverlays(map, { gestureActive: false, mapsEvent: { trigger } })).toBe(true);
    expect(trigger).toHaveBeenCalledWith(map, "resize");
    expect(panTo).toHaveBeenCalledWith(center);
  });

  it("resizes without panTo while a fit owns the camera", () => {
    const panTo = vi.fn();
    const trigger = vi.fn();
    const map = { getCenter: () => ({ lat: () => 1, lng: () => 2 }), panTo };
    expect(refreshGoogleMapOverlays(map, { skipPan: true, mapsEvent: { trigger } })).toBe(true);
    expect(trigger).toHaveBeenCalledWith(map, "resize");
    expect(panTo).not.toHaveBeenCalled();
  });

  it("no-ops without a map instance", () => {
    const trigger = vi.fn();
    expect(refreshGoogleMapOverlays(null, { mapsEvent: { trigger } })).toBe(false);
    expect(trigger).not.toHaveBeenCalled();
  });
});
