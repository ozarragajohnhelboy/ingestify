import { describe, expect, it } from "vitest";
import {
  fitOverviewToPositions,
  fitScaleForPositions,
  gridViewForMapBounds,
  gridZoomFloor,
  mapBoundsForGridView,
  mapCoordsForGridView,
  NODE_FRAME_PX,
  pinCenterInWorldBounds,
  pinInLatLngBounds,
  pinsWithCenterInWorldBounds,
  screenToWorld,
  visibleWorldBounds,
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
