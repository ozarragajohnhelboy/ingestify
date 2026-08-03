import { describe, expect, it } from "vitest";

import {
  FLOW_INFO_BOX_H_PX,
  FLOW_INFO_BOX_SIDE_OFFSET_PX,
  FLOW_POPUP_W,
  infoBoxesOverlap,
  infoBoxScreenRect,
  nextStackFocusIndex,
  openPinIdsWithoutOverlap,
  overlappingPinIds,
  overlappingPinsAt,
  pinStackKey,
  PIN_STACK_RADIUS_PX,
  pinsNearPixel,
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

describe("overlapping pin stacks", () => {
  const stacked = [
    { id: "a", lat: 32.75, lng: -97.05 },
    { id: "b", lat: 32.75001, lng: -97.05001 },
    { id: "far", lat: 32.79, lng: -97.01 },
  ];

  it("groups pins within the stack radius around an anchor", () => {
    const map = mockMap();
    const ids = overlappingPinIds(stacked, map, stacked[0], PIN_STACK_RADIUS_PX);
    expect(ids).toContain("a");
    expect(ids).toContain("b");
    expect(ids).not.toContain("far");
  });

  it("pinsNearPixel returns the same stack when querying the shared pixel", () => {
    const map = mockMap();
    const px = { x: ((-97.05 - (-97.1)) / 0.1) * 800, y: ((32.8 - 32.75) / 0.1) * 600 };
    const near = pinsNearPixel(stacked, map, px.x, px.y, PIN_STACK_RADIUS_PX);
    expect(near.map((p) => p.id).sort()).toEqual(["a", "b"]);
  });

  it("falls back to exact lat/lng match when map projection is missing", () => {
    const sameSpot = [
      { id: "a", lat: 1, lng: 2 },
      { id: "b", lat: 1, lng: 2 },
      { id: "c", lat: 1, lng: 2.0001 },
    ];
    expect(overlappingPinsAt(sameSpot, null, sameSpot[0]).map((p) => p.id)).toEqual(["a", "b"]);
  });

  it("builds a stable stack key and wraps focus index", () => {
    expect(pinStackKey(["b", "a"])).toBe("a|b");
    expect(pinStackKey(["a", "b"])).toBe("a|b");
    expect(nextStackFocusIndex(["a", "b"], 0)).toBe(1);
    expect(nextStackFocusIndex(["a", "b"], 1)).toBe(0);
  });
});
