import { describe, expect, it } from "vitest";

import {
  FLOW_INFO_BOX_H_PX,
  FLOW_INFO_BOX_SIDE_OFFSET_PX,
  FLOW_POPUP_W,
  infoBoxesOverlap,
  infoBoxScreenRect,
  openPinIdsWithoutOverlap,
} from "@/lib/btFlowCompareInfoBox.js";

function mockMap({ width = 800, height = 600, west = -97.1, east = -97.0, south = 32.7, north = 32.8 } = {}) {
  return {
    getBounds: () => ({
      getNorthEast: () => ({ lat: () => north, lng: () => east }),
      getSouthWest: () => ({ lat: () => south, lng: () => west }),
    }),
    getDiv: () => ({ clientWidth: width, clientHeight: height }),
  };
}

describe("infoBoxScreenRect / infoBoxesOverlap", () => {
  it("places the box to the upper-right of the pin tip", () => {
    const rect = infoBoxScreenRect(100, 200);
    expect(rect.left).toBe(100 + FLOW_INFO_BOX_SIDE_OFFSET_PX);
    expect(rect.right - rect.left).toBe(FLOW_POPUP_W);
    expect(rect.bottom - rect.top).toBe(FLOW_INFO_BOX_H_PX);
    expect(rect.bottom).toBeLessThan(200);
  });

  it("detects adjacent pin boxes as overlapping", () => {
    const a = infoBoxScreenRect(100, 200);
    const b = infoBoxScreenRect(140, 210);
    expect(infoBoxesOverlap(a, b)).toBe(true);
  });

  it("allows far-apart pin boxes to stay open together", () => {
    const a = infoBoxScreenRect(100, 200);
    const b = infoBoxScreenRect(500, 500);
    expect(infoBoxesOverlap(a, b)).toBe(false);
  });
});

describe("openPinIdsWithoutOverlap", () => {
  const pins = [
    { id: "001", lat: 32.75, lng: -97.05 },
    { id: "002", lat: 32.7505, lng: -97.0502 },
    { id: "far", lat: 32.79, lng: -97.01 },
  ];

  it("closes an overlapping older box when a new pin opens", () => {
    const map = mockMap();
    const next = openPinIdsWithoutOverlap(new Set(["001"]), "002", pins, map);
    expect([...next]).toEqual(["002"]);
  });

  it("keeps a far-away box open alongside the new one", () => {
    const map = mockMap();
    const next = openPinIdsWithoutOverlap(new Set(["far"]), "001", pins, map);
    expect(next.has("001")).toBe(true);
    expect(next.has("far")).toBe(true);
  });

  it("falls back to a single open box when the map is unavailable", () => {
    const next = openPinIdsWithoutOverlap(new Set(["001", "far"]), "002", pins, null);
    expect([...next]).toEqual(["002"]);
  });
});
