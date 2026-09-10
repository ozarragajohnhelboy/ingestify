import { describe, expect, it } from "vitest";
import {
  fitOverviewToPositions,
  fitScaleForPositions,
  gridViewForMapBounds,
  gridZoomFloor,
  layoutApproachSides,
  layoutCorridorCrossesOtherNode,
  layoutCorridorLink,
  mapBoundsForGridView,
  mapCoordsForGridView,
  NODE_FRAME_PX,
  pinCenterInWorldBounds,
  pinInLatLngBounds,
  pinsWithCenterInWorldBounds,
  projectPinsToMeterXY,
  schematicSideToward,
  screenToWorld,
  visibleWorldBounds,
  worldOverlayBox,
  worldToScreen,
  ZOOM_MIN,
} from "../../../src/lib/flowViewSync.js";

describe("flowViewSync", () => {
  const pins = [
    { id: "a", lat: -33.87, lng: 151.21 },
    { id: "b", lat: -33.871, lng: 151.212 },
    { id: "c", lat: -33.90, lng: 151.25 },
  ];

  const positionsById = {
    a: { x: 200, y: 200 },
    b: { x: 320, y: 240 },
    c: { x: 2000, y: 2000 },
  };

  it("pinInLatLngBounds respects plain bounds", () => {
    const bounds = { north: -33.869, south: -33.872, east: 151.215, west: 151.208 };
    expect(pinInLatLngBounds(pins[0], bounds)).toBe(true);
    expect(pinInLatLngBounds(pins[2], bounds)).toBe(false);
  });

  it("gridViewForMapBounds frames only pins inside map bounds", () => {
    const bounds = { north: -33.869, south: -33.872, east: 151.215, west: 151.208 };
    const view = gridViewForMapBounds({
      bounds,
      pins,
      positionsById,
      canvasW: 800,
      canvasH: 600,
    });
    expect(view.k).toBeGreaterThan(0.28);
    const worldA = screenToWorld(400, 300, view);
    const worldB = screenToWorld(400, 300, view);
    expect(Math.hypot(worldA.x - 200, worldA.y - 200)).toBeLessThan(200);
    expect(Math.hypot(worldB.x - 320, worldB.y - 240)).toBeLessThan(200);
  });

  it("mapCoordsForGridView returns pins visible in the grid camera", () => {
    const view = { x: -100, y: -50, k: 1.5, r: 0 };
    const coords = mapCoordsForGridView({
      view,
      canvasW: 800,
      canvasH: 600,
      pins,
      positionsById,
    });
    expect(coords).toHaveLength(2);
    const ids = new Set(coords.map((c) => `${c.lat},${c.lng}`));
    expect(ids.has("-33.87,151.21")).toBe(true);
    expect(ids.has("-33.871,151.212")).toBe(true);
  });

  it("mapBoundsForGridView wraps visible pin centers with padding", () => {
    const view = { x: -100, y: -50, k: 1.5, r: 0 };
    const bounds = mapBoundsForGridView({
      view,
      canvasW: 800,
      canvasH: 600,
      pins,
      positionsById,
    });
    expect(bounds.north).toBeGreaterThan(-33.87);
    expect(bounds.south).toBeLessThan(-33.871);
    expect(bounds.east).toBeGreaterThan(151.212);
    expect(bounds.west).toBeLessThan(151.21);
  });

  it("visibleWorldBounds and pin center checks agree on coverage", () => {
    const view = { x: 0, y: 0, k: 1, r: 0 };
    const bounds = visibleWorldBounds(view, 400, 300);
    const visible = pinsWithCenterInWorldBounds(
      pins.map((p) => ({ ...p })),
      positionsById,
      bounds,
    );
    expect(visible.map((p) => p.id).sort()).toEqual(["a", "b"]);
  });

  it("worldToScreen inverts screenToWorld", () => {
    const view = { x: 40, y: -20, k: 1.4, r: 25 };
    const world = { x: 210, y: 175 };
    const screen = worldToScreen(world.x, world.y, view);
    const roundTrip = screenToWorld(screen.x, screen.y, view);
    expect(roundTrip.x).toBeCloseTo(world.x, 8);
    expect(roundTrip.y).toBeCloseTo(world.y, 8);
  });

  it("fits a wide pin set below the comfort zoom floor so every schematic is on screen", () => {
    const wide = {
      a: { x: 0, y: 400 },
      b: { x: 9000, y: 400 },
    };
    const view = fitOverviewToPositions(wide, 800, 600);
    expect(view.k).toBeLessThan(ZOOM_MIN);
    const world = visibleWorldBounds(view, 800, 600);
    const half = NODE_FRAME_PX / 2;
    expect(pinCenterInWorldBounds("a", wide, world)).toBe(true);
    expect(pinCenterInWorldBounds("b", wide, world)).toBe(true);
    expect(world.minX).toBeLessThanOrEqual(0 - half);
    expect(world.maxX).toBeGreaterThanOrEqual(9000 + half);
  });

  it("stops wheel zoom-out at the scale that frames every pin", () => {
    const clustered = {
      a: { x: 200, y: 200 },
      b: { x: 320, y: 240 },
    };
    const kFit = fitScaleForPositions(clustered, 800, 600);
    const floor = gridZoomFloor(clustered, 800, 600);
    expect(floor).toBeCloseTo(kFit, 8);
    expect(floor).toBeGreaterThan(ZOOM_MIN);
  });

  it("lowers the wheel zoom floor when pins cannot fit at 0.28", () => {
    const wide = {
      a: { x: 0, y: 400 },
      b: { x: 9000, y: 400 },
    };
    const floor = gridZoomFloor(wide, 800, 600);
    expect(floor).toBeLessThan(ZOOM_MIN);
    expect(floor).toBeGreaterThan(0);
    expect(floor).toBeCloseTo(fitScaleForPositions(wide, 800, 600), 8);
  });
});

describe("grid corridor layout (DEV-319)", () => {
  it("keeps a long N-S corridor north-facing when lng span is tiny", () => {
    const pins = [];
    for (let i = 0; i < 100; i += 1) {
      pins.push({
        id: `p${i}`,
        lat: 34 + i * 0.001,
        lng: -118 + (i % 2) * 0.00005,
      });
    }
    const xy = projectPinsToMeterXY(pins);
    const dx = xy.p1.x - xy.p0.x;
    const dy = xy.p1.y - xy.p0.y;
    expect(Math.abs(dy)).toBeGreaterThan(Math.abs(dx) * 8);
    expect(schematicSideToward(dx, dy, 0)).toBe("north");

    const minLat = Math.min(...pins.map((p) => p.lat));
    const maxLat = Math.max(...pins.map((p) => p.lat));
    const minLng = Math.min(...pins.map((p) => p.lng));
    const maxLng = Math.max(...pins.map((p) => p.lng));
    const stretched = {
      x: ((pins[1].lng - minLng) / (maxLng - minLng || 1)) * 800,
      y: ((maxLat - pins[1].lat) / (maxLat - minLat || 1)) * 600,
    };
    const origin = {
      x: ((pins[0].lng - minLng) / (maxLng - minLng || 1)) * 800,
      y: ((maxLat - pins[0].lat) / (maxLat - minLat || 1)) * 600,
    };
    expect(
      schematicSideToward(stretched.x - origin.x, stretched.y - origin.y, 0),
    ).toBe("east");
  });

  it("attaches the dash to the rotated tip that faces the neighbor", () => {
    expect(schematicSideToward(100, 0, 0)).toBe("east");
    expect(schematicSideToward(0, 100, 0)).toBe("south");
    expect(schematicSideToward(-40, -10, 0)).toBe("west");
    // 90° CW: north tip now points east.
    expect(schematicSideToward(100, 0, 90)).toBe("north");
    expect(schematicSideToward(0, 100, 90)).toBe("east");
    const sides = layoutApproachSides({ x: 0, y: 0 }, { x: 200, y: 20 }, 0, 0);
    expect(sides.fromSide).toBe("east");
    expect(sides.toSide).toBe("west");
  });

  it("drops a layout skip-hop that would cut through another pin", () => {
    const positionsById = {
      a: { x: 0, y: 0 },
      b: { x: 1000, y: 0 },
      c: { x: 2000, y: 0 },
    };
    expect(
      layoutCorridorCrossesOtherNode(0, 0, 2000, 0, positionsById, "a", "c"),
    ).toBe(true);
    expect(
      layoutCorridorCrossesOtherNode(0, 0, 1000, 0, positionsById, "a", "b"),
    ).toBe(false);
    expect(layoutCorridorLink("a", "c", positionsById)).toEqual({
      fromSide: "east",
      toSide: "west",
    });
    expect(layoutCorridorLink("a", "b", positionsById)).toEqual({
      fromSide: "east",
      toSide: "west",
    });
  });

  it("sizes the corridor overlay to world tips, not only the canvas", () => {
    const box = worldOverlayBox(
      [{ x: -400, y: 100 }, { x: 2400, y: 900 }],
      800,
      600,
      10,
    );
    expect(box.left).toBe(-410);
    expect(box.top).toBe(-10);
    expect(box.width).toBeGreaterThan(2800);
    expect(box.height).toBeGreaterThan(900);
  });

  it("guards empty pins, missing positions, and degenerate segments", () => {
    expect(projectPinsToMeterXY([])).toEqual({});
    expect(layoutApproachSides({ x: 0, y: 0 }, { x: Number.NaN, y: 1 })).toBeNull();
    expect(layoutCorridorLink("a", "b", { a: { x: 0, y: 0 } })).toBeNull();
    expect(
      layoutCorridorCrossesOtherNode(5, 5, 5, 5, { c: { x: 5, y: 5 } }, "a", "b"),
    ).toBe(false);
    expect(
      layoutCorridorCrossesOtherNode(
        0,
        0,
        1000,
        0,
        { skip: { x: Number.NaN, y: 0 }, near: { x: 10, y: 0 } },
        "a",
        "b",
      ),
    ).toBe(false);
    const padBox = worldOverlayBox([{ x: "nope" }, { x: 20, y: 20 }], 10, 10, Number.NaN);
    expect(padBox.width).toBeGreaterThan(1);
    expect(padBox.height).toBeGreaterThan(1);
  });
});
