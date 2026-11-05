import { describe, expect, it } from "vitest";
import { additiveClassFiles, legFlowTotals, mergeFlowFiles } from "@/lib/flowCompareCore.js";
import {
  alignViewToScreen,
  cameraTransformCss,
  cameraTransitionCss,
  clampViewToContent,
  consumeWheelZoomDelta,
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
  VIEW_CLAMP_PAD,
  pinCenterInWorldBounds,
  pinInLatLngBounds,
  pinsWithCenterInWorldBounds,
  projectPinsToMeterXY,
  corridorPairsForIterate,
  atrHeadingOnTmcCorridor,
  connectionHeadingTurns,
  resolveCorridorPairSides,
  resolveSchematicHeadings,
  schematicSideToward,
  schematicSidesToward,
  screenToWorld,
  visibleWorldBounds,
  wheelDeltaPixels,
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

  it("keeps zoomed-out legs on screen without recentering a small pan", () => {
    const clustered = {
      a: { x: 200, y: 200 },
      b: { x: 320, y: 240 },
    };
    const overview = fitOverviewToPositions(clustered, 800, 600);
    const nudged = clampViewToContent(
      { ...overview, x: overview.x + 8, y: overview.y, animate: false },
      clustered,
      800,
      600,
    );
    expect(nudged.x).toBeCloseTo(overview.x + 8, 5);
    expect(nudged.k).toBeCloseTo(overview.k, 8);

    const dragged = clampViewToContent(
      { ...overview, x: overview.x + 4000, y: overview.y - 2500, animate: false },
      clustered,
      800,
      600,
    );
    const half = NODE_FRAME_PX / 2;
    const corners = [
      worldToScreen(200 - half, 200 - half, dragged),
      worldToScreen(320 + half, 200 - half, dragged),
      worldToScreen(320 + half, 240 + half, dragged),
      worldToScreen(200 - half, 240 + half, dragged),
    ];
    const minSX = Math.min(...corners.map((c) => c.x));
    const maxSX = Math.max(...corners.map((c) => c.x));
    const minSY = Math.min(...corners.map((c) => c.y));
    const maxSY = Math.max(...corners.map((c) => c.y));
    expect(minSX).toBeGreaterThanOrEqual(-0.5);
    expect(maxSX).toBeLessThanOrEqual(800.5);
    expect(minSY).toBeGreaterThanOrEqual(-0.5);
    expect(maxSY).toBeLessThanOrEqual(600.5);
  });

  it("stops zoomed-in pan at the content edge so legs cannot leave the frame", () => {
    const clustered = {
      a: { x: 200, y: 200 },
      b: { x: 320, y: 240 },
    };
    const far = clampViewToContent(
      { x: 20000, y: -15000, k: 4, r: 0, animate: false },
      clustered,
      800,
      600,
    );
    const half = NODE_FRAME_PX / 2 + VIEW_CLAMP_PAD;
    const corners = [
      worldToScreen(200 - half, 200 - half, far),
      worldToScreen(320 + half, 200 - half, far),
      worldToScreen(320 + half, 240 + half, far),
      worldToScreen(200 - half, 240 + half, far),
    ];
    const minSX = Math.min(...corners.map((c) => c.x));
    const maxSX = Math.max(...corners.map((c) => c.x));
    const minSY = Math.min(...corners.map((c) => c.y));
    const maxSY = Math.max(...corners.map((c) => c.y));
    expect(minSX).toBeLessThanOrEqual(0.5);
    expect(maxSX).toBeGreaterThanOrEqual(799.5);
    expect(minSY).toBeLessThanOrEqual(0.5);
    expect(maxSY).toBeGreaterThanOrEqual(599.5);
  });

  it("keeps a close-view pin centered when the rest of the grid sits to its left", () => {
    const pins = {
      left: { x: 0, y: 0 },
      right: { x: 2000, y: 0 },
    };
    const canvasW = 1400;
    const canvasH = 800;
    const centered = alignViewToScreen(2000, 0, canvasW / 2, canvasH / 2, {
      x: 0,
      y: 0,
      k: 0.97,
      r: 0,
      animate: false,
    });
    const stuckOnCluster = clampViewToContent(centered, pins, canvasW, canvasH);
    const closeView = clampViewToContent(centered, { right: pins.right }, canvasW, canvasH);
    expect(worldToScreen(2000, 0, stuckOnCluster).x).toBeGreaterThan(canvasW / 2 + 50);
    expect(worldToScreen(2000, 0, closeView).x).toBeCloseTo(canvasW / 2, 1);

    const pannedLeft = clampViewToContent(
      { ...closeView, x: closeView.x - 120, animate: false },
      { right: pins.right },
      canvasW,
      canvasH,
    );
    expect(worldToScreen(2000, 0, pannedLeft).x).toBeCloseTo(canvasW / 2 - 120, 1);
  });

  it("leaves a little zoomed-in pan slack so tip letters are not flush with the canvas", () => {
    const clustered = {
      a: { x: 200, y: 200 },
      b: { x: 320, y: 240 },
    };
    const fromTop = clampViewToContent(
      { x: 0, y: 20000, k: 4, r: 0, animate: false },
      clustered,
      800,
      600,
    );
    const frameHalf = NODE_FRAME_PX / 2;
    const frameTop = Math.min(
      worldToScreen(200, 200 - frameHalf, fromTop).y,
      worldToScreen(320, 240 - frameHalf, fromTop).y,
    );
    expect(frameTop).toBeGreaterThan(1);
    expect(frameTop).toBeCloseTo(VIEW_CLAMP_PAD * 4, 5);
  });

  it("keeps the cursor world point stable after zoom in then out", () => {
    let v = { x: 12, y: -8, k: 1, r: 15, animate: false };
    const sx = 410;
    const sy = 290;
    for (let i = 0; i < 40; i += 1) {
      const factor = i % 2 === 0 ? 1.12 : 1 / 1.12;
      const world = screenToWorld(sx, sy, v);
      v = alignViewToScreen(world.x, world.y, sx, sy, { ...v, k: v.k * factor });
    }
    expect(v.x).toBeCloseTo(12, 5);
    expect(v.y).toBeCloseTo(-8, 5);
    expect(v.k).toBeCloseTo(1, 5);
  });

  it("caps a burst of wheel notches so one frame cannot explode scale", () => {
    expect(wheelDeltaPixels(3, 1)).toBe(48);
    const burst = consumeWheelZoomDelta(2400);
    expect(burst.leftover).toBe(2220);
    expect(burst.factor).toBeCloseTo(Math.exp(-180 * 0.00175), 8);
    expect(burst.factor).toBeGreaterThan(0.7);
  });

  it("builds a CSS camera string without animating by default", () => {
    expect(cameraTransformCss({ x: 10, y: 20, k: 2, r: 90 }))
      .toBe("translate(10px, 20px) scale(2) rotate(90deg)");
    expect(cameraTransitionCss({ animate: false })).toBe("none");
    expect(cameraTransitionCss({ animate: true })).toContain("transform");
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

describe("resolveCorridorPairSides", () => {
  // Y sits north-north-east of X, so raw bearing calls the pair north/south.
  const locX = { id: "x", lat: 34.07, lng: -118.02 };
  const locY = { id: "y", lat: 34.0714, lng: -118.019 };
  const pair = { a: locX, b: locY, key: "x|y" };

  it("reads the sides off the tilted schematic, not the raw bearing", () => {
    const upright = resolveCorridorPairSides([pair], [locX, locY], { x: 0, y: 0 });
    expect(upright[0].approachA).toBe("north");

    // Rotating the schematic turns the same corridor into an east/west one,
    // which is what the grid view draws and the Global View has to agree with.
    const tilted = resolveCorridorPairSides([pair], [locX, locY], { x: -60, y: -60 });
    expect(tilted[0].approachA).toBe("east");
    expect(tilted[0].approachB).toBe("west");
  });

  it("keeps Iterate legs when the drawing is rotated, and keeps a manual leg", () => {
    const upright = resolveCorridorPairSides([pair], [locX, locY], { x: 0, y: 0 });
    const rotatedDrawing = [{ ...upright[0], approachA: "east", approachB: "west" }];
    const again = corridorPairsForIterate(rotatedDrawing, [locX, locY], { x: 0, y: 0 });
    expect(again[0].approachA).toBe(upright[0].approachA);
    expect(again[0].approachB).toBe(upright[0].approachB);

    const manual = [{ ...pair, approachA: "west", approachB: "east", manual: true }];
    expect(corridorPairsForIterate(manual, [locX, locY], { x: 0, y: 0 })[0].approachA).toBe("west");
  });

  it("keeps an authored side and never re-derives it", () => {
    const authored = [{ ...pair, approachA: "west", approachB: "east" }];
    expect(resolveCorridorPairSides(authored, [locX, locY], {})[0]).toBe(authored[0]);
  });

  it("drops a second neighbor once that leg is already connected", () => {
    const mid = { id: "m", lat: 34.07, lng: -118.02 };
    const upper = { id: "p", lat: 34.0705, lng: -118.018 };
    const lower = { id: "q", lat: 34.0695, lng: -118.018 };
    const resolved = resolveCorridorPairSides(
      [
        { a: mid, b: upper, key: "m|p", dist: 100 },
        { a: mid, b: lower, key: "m|q", dist: 140 },
      ],
      [mid, upper, lower],
      {},
    );
    expect(resolved.map((pair) => pair.key)).toEqual(["m|p"]);
    expect(resolved[0].approachA).toBe("east");
  });

  it("keeps the TMC through-road when an ATR already holds that leg", () => {
    const loc012 = { id: "012", lat: 34.070, lng: -118.02 };
    const loc007 = { id: "007", lat: 34.085, lng: -118.02 };
    const atr = { id: "atr-6", locIndex: "a006", locationKey: "atr:a006", lat: 34.071, lng: -118.02 };
    const kept = resolveCorridorPairSides(
      [
        { a: loc012, b: atr, dist: 120, approachA: "north", approachB: "south" },
        { a: loc012, b: loc007, dist: 1600, approachA: "north", approachB: "south" },
      ],
      [loc012, loc007, atr],
      {},
    );
    expect(kept.map((pair) => [pair.a.id, pair.b.id].sort().join("|")).sort()).toEqual([
      "007|012",
      "012|atr-6",
    ]);
  });

  it("does not keep a turning TMC pair on the leg an ATR holds", () => {
    const loc012 = { id: "012", lat: 34.070, lng: -118.02 };
    const loc011 = { id: "011", lat: 34.072, lng: -118.035 };
    const atr = { id: "atr-6", locIndex: "a006", locationKey: "atr:a006", lat: 34.071, lng: -118.02 };
    const kept = resolveCorridorPairSides(
      [
        { a: loc012, b: atr, dist: 120, approachA: "north", approachB: "south" },
        { a: loc012, b: loc011, dist: 900, approachA: "north", approachB: "east" },
      ],
      [loc012, loc011, atr],
      {},
    );
    expect(kept.map((pair) => [pair.a.id, pair.b.id].sort().join("|"))).toEqual(["012|atr-6"]);
  });

  it("drops a second pair whose leg is already taken", () => {
    const mid = { id: "m", lat: 34.07, lng: -118.02 };
    const east = { id: "e", lat: 34.07, lng: -118.019 };
    const east2 = { id: "e2", lat: 34.0702, lng: -118.019 };
    const first = { a: mid, b: east, key: "m|e", approachA: "east", approachB: "west", dist: 90 };
    const resolved = resolveCorridorPairSides(
      [first, { a: mid, b: east2, key: "m|e2", approachA: "east", approachB: "west", dist: 160 }],
      [mid, east, east2],
      {},
    );
    expect(resolved).toEqual([first]);
  });

  it("gives the shared leg to the nearer location", () => {
    const mid = { id: "m", lat: 34.07, lng: -118.02 };
    const near = { id: "e", lat: 34.07, lng: -118.019 };
    const far = { id: "e2", lat: 34.07, lng: -118.016 };
    const resolved = resolveCorridorPairSides(
      [
        { a: mid, b: far, key: "e2|m", approachA: "east", approachB: "west", dist: 400 },
        { a: mid, b: near, key: "e|m", approachA: "east", approachB: "west", dist: 90 },
      ],
      [mid, near, far],
      {},
    );
    expect(resolved.map((pair) => pair.key)).toEqual(["e|m"]);
    expect(resolved[0].approachA).toBe("east");
  });

  it("leaves a neighbor unconnected once all four legs are taken", () => {
    const mid = { id: "m", lat: 34.07, lng: -118.02 };
    const pins = [
      mid,
      { id: "n", lat: 34.071, lng: -118.02 },
      { id: "e", lat: 34.07, lng: -118.019 },
      { id: "s", lat: 34.069, lng: -118.02 },
      { id: "w", lat: 34.07, lng: -118.021 },
      { id: "ne", lat: 34.0706, lng: -118.0194 },
    ];
    const preset = {
      n: ["north", "south"],
      e: ["east", "west"],
      s: ["south", "north"],
      w: ["west", "east"],
      ne: ["east", "west"],
    };
    const pairs = ["n", "e", "s", "w", "ne"].map((id) => ({
      a: mid,
      b: pins.find((pin) => pin.id === id),
      key: `m|${id}`,
      approachA: preset[id][0],
      approachB: preset[id][1],
    }));
    const resolved = resolveCorridorPairSides(pairs, pins, {});
    expect(resolved.map((pair) => pair.key)).toEqual(["m|n", "m|e", "m|s", "m|w"]);
    expect(new Set(resolved.map((pair) => pair.approachA)).size).toBe(4);
  });

  it("ranks all four legs and leaves unplottable pairs alone", () => {
    expect(schematicSidesToward(10, 0, 0)).toEqual(["east", "south", "north", "west"]);
    expect(schematicSidesToward(0, -10, 0)).toEqual(["north", "east", "west", "south"]);
    expect(resolveCorridorPairSides([], [])).toEqual([]);
    const noCoords = [{ a: { id: "a" }, b: { id: "b" }, key: "a|b" }];
    expect(resolveCorridorPairSides(noCoords, [])[0]).toBe(noCoords[0]);
  });

  it("moves a dash off a leg with no traffic onto the nearest leg that has it", () => {
    const p001 = { id: "p1", lat: 34.002, lng: -117.0005 };
    const p003 = { id: "p3", lat: 34.0, lng: -117.0 };
    const pair = { a: p001, b: p003, key: "p1|p3", approachA: "south", approachB: "north", dist: 220 };
    const legsWithVolumeByPinId = new Map([
      ["p1", new Set(["north", "south", "east"])],
      ["p3", new Set(["south", "east", "west"])],
    ]);
    const [moved] = resolveCorridorPairSides([pair], [p001, p003], {}, { legsWithVolumeByPinId });
    expect(moved.approachA).toBe("south");
    expect(moved.approachB).toBe("west");

    const [kept] = resolveCorridorPairSides([{ ...pair, manual: true }], [p001, p003], {}, {
      legsWithVolumeByPinId,
    });
    expect(kept.approachB).toBe("north");

    const [noCounts] = resolveCorridorPairSides([pair], [p001, p003], {});
    expect(noCounts.approachB).toBe("north");
  });

  it("moves a curved-road dash onto the leg whose counts balance", () => {
    // 26-130218: geometry joined 001 S to 003 E, but 001 S out 53 / in 20
    // matches 003 W in 52 / out 19, not 003 E in 26 / out 20.
    const p001 = { id: "p1", lat: 28.8398, lng: -82.0176 };
    const p003 = { id: "p3", lat: 28.8385, lng: -82.0173 };
    const pair = { a: p001, b: p003, key: "p1|p3", approachA: "south", approachB: "east", dist: 260 };
    const legFlowByPinId = new Map([
      ["p1", {
        north: { in: 61, out: 40 },
        east: { in: 158, out: 116 },
        south: { in: 20, out: 53 },
        west: { in: 105, out: 135 },
      }],
      ["p3", {
        north: { in: 0, out: 0 },
        east: { in: 26, out: 20 },
        south: { in: 4, out: 43 },
        west: { in: 52, out: 19 },
      }],
    ]);
    const [moved] = resolveCorridorPairSides([pair], [p001, p003], {}, { legFlowByPinId });
    expect(moved.approachA).toBe("south");
    expect(moved.approachB).toBe("west");

    const [manual] = resolveCorridorPairSides([{ ...pair, manual: true }], [p001, p003], {}, {
      legFlowByPinId,
    });
    expect(manual.approachB).toBe("east");
  });

  it("joins 26-130218 001 S to 003 W from the real counts and turns 003 to face 001", () => {
    const csv = (name, totals) => ({
      file_name: `26-130218 ${name}.csv`,
      movements: Object.keys(totals),
      intervals: ["07:00"],
      series: Object.fromEntries(Object.entries(totals).map(([mv, v]) => [mv, { values: [v] }])),
    });
    const loc001 = mergeFlowFiles(additiveClassFiles([
      csv("Cars-001", { EL: 96, ER: 19, ET: 871, EU: 18, NL: 18, NR: 39, NT: 110, SL: 183, SR: 95, ST: 147, SU: 2, WL: 45, WR: 139, WT: 970 }),
      csv("HT-001", { EL: 2, ET: 29, NR: 1, NT: 2, SR: 1, ST: 2, WT: 32 }),
      csv("Bikes-001", { ET: 2, NT: 2, WT: 1 }),
      csv("RTOR-001", { ER: 4, NR: 32, SR: 74, WR: 57 }),
    ]));
    const loc003 = mergeFlowFiles(additiveClassFiles([
      csv("Cars-003", { ER: 87, ET: 123, EU: 1, NL: 7, NR: 75, WL: 22, WT: 158 }),
      csv("HT-003", { ER: 2, NR: 3, WT: 3 }),
      csv("Bikes-003", { NL: 2, NT: 1 }),
    ]));
    const p001 = { id: "p1", lat: 28.83979436665389, lng: -82.01755091708446 };
    const p003 = { id: "p3", lat: 28.83846192601943, lng: -82.01726422587247 };
    const legFlowByPinId = new Map([["p1", legFlowTotals(loc001)], ["p3", legFlowTotals(loc003)]]);
    const pair = { a: p001, b: p003, key: "p1|p3", approachA: "south", approachB: "east", dist: 150 };
    const [joined] = resolveCorridorPairSides([pair], [p001, p003], {}, { legFlowByPinId });
    expect(joined.approachA).toBe("south");
    expect(joined.approachB).toBe("west");
    expect(joined.flowMatched).toBe(true);

    // The diagonal road fit 003 at -45°, which points its empty north leg at 001.
    const turned = connectionHeadingTurns([joined], [p001, p003], { p1: 0, p3: -45 });
    expect(turned.p3).toBe(45);
    expect(turned.p1).toBeUndefined();
    expect(connectionHeadingTurns([joined], [p001, p003], { p3: -45 }, { skipPinIds: new Set(["p3"]) }))
      .toEqual({});
  });

  it("turns a T-junction a quarter turn when its street-picked leg faces away (26-480110)", () => {
    // 001 has CR 427 on E/W and CR 334 on S. The road fit -20°, which put the
    // empty N leg on CR 427 north and the E leg pointing at no road.
    const p001 = { id: "p1", lat: 29.30991731173324, lng: -97.96506204139916 };
    const p002 = { id: "p2", lat: 29.30782857354342, lng: -97.96360496893766 };
    const pair = { a: p001, b: p002, key: "p1|p2", approachA: "east", approachB: "west", dist: 270 };
    const turned = connectionHeadingTurns([pair], [p001, p002], { p1: -20, p2: 0 });
    expect(turned.p1).toBe(70);
    expect(turned.p2).toBeUndefined();
  });

  it("still turns the TMC on a mixed sheet when the ATR is skipped", () => {
    const tmcA = { id: "tmc-a", lat: 29.31, lng: -97.965 };
    const tmcB = { id: "tmc-b", lat: 29.308, lng: -97.964 };
    const atr = { id: "atr-a", lat: 34.07, lng: -118.03 };
    const tmcC = { id: "tmc-c", lat: 34.07, lng: -118.02 };
    const skipAtr = new Set(["atr-a"]);
    const tmcPair = { a: tmcA, b: tmcB, approachA: "east", approachB: "west" };
    const mixedPair = { a: atr, b: tmcC, approachA: "east", approachB: "west" };
    const turned = connectionHeadingTurns(
      [tmcPair, mixedPair],
      [tmcA, tmcB, atr, tmcC],
      { "tmc-a": -20, "tmc-b": 0, "atr-a": 0, "tmc-c": 0 },
      { skipPinIds: skipAtr },
    );
    expect(turned["tmc-a"]).toBe(70);
    expect(turned["atr-a"]).toBeUndefined();
    expect(turned["tmc-c"]).toBeUndefined();
  });

  it("does not turn a leg that cannot face its neighbor after a quarter turn", () => {
    const pA = { id: "pa", lat: 34.0, lng: -117.002 };
    const pB = { id: "pb", lat: 34.0, lng: -117.0 };
    const backwards = { a: pA, b: pB, key: "pa|pb", approachA: "west", approachB: "east", dist: 180 };
    expect(connectionHeadingTurns([backwards], [pA, pB], {})).toEqual({});
  });

  it("tilts an ATR so its through-street lies on the line to the TMC it connects to", () => {
    const labels = { atr1: "a001", tmc1: "001", atr2: "a002", tmc2: "002", atr3: "a003" };
    // North–south road: the ATR sits a few meters west of the TMC's axis.
    const tmcN = { id: "tmc1", lat: 34.0, lng: -117.0 };
    const atrS = { id: "atr1", lat: 33.99, lng: -117.0005 };
    const north = atrHeadingOnTmcCorridor(
      [{ a: tmcN, b: atrS, approachA: "south", approachB: "north" }],
      [tmcN, atrS],
      labels,
    );
    expect(north.atr1).toBeGreaterThan(0);
    expect(north.atr1).toBeLessThan(5);
    expect(north.tmc1).toBeUndefined();

    // East–west road on another project: the TMC sits a few meters north of the ATR's axis.
    const tmcW = { id: "tmc2", lat: 40.0005, lng: -100.02 };
    const atrE = { id: "atr2", lat: 40.0, lng: -100.0 };
    const west = atrHeadingOnTmcCorridor(
      [{ a: atrE, b: tmcW, approachA: "west", approachB: "east" }],
      [tmcW, atrE],
      labels,
    );
    expect(west.atr2).toBeGreaterThan(0);
    expect(west.atr2).toBeLessThan(5);
  });

  it("leaves ATR–ATR links, TMC–TMC links, and manually tilted ATRs alone", () => {
    const labels = { atr1: "a001", atr3: "a003", tmc1: "001", tmc2: "002" };
    const atr1 = { id: "atr1", lat: 34.0, lng: -117.0 };
    const atr3 = { id: "atr3", lat: 33.99, lng: -117.0005 };
    const tmc1 = { id: "tmc1", lat: 34.0, lng: -117.01 };
    const tmc2 = { id: "tmc2", lat: 33.99, lng: -117.0105 };
    expect(atrHeadingOnTmcCorridor(
      [
        { a: atr1, b: atr3, approachA: "south", approachB: "north" },
        { a: tmc1, b: tmc2, approachA: "south", approachB: "north" },
      ],
      [atr1, atr3, tmc1, tmc2],
      labels,
    )).toEqual({});
    expect(atrHeadingOnTmcCorridor(
      [{ a: tmc1, b: atr3, approachA: "south", approachB: "north" }],
      [tmc1, atr3],
      labels,
      { skipPinIds: new Set(["atr3"]) },
    )).toEqual({});
  });

  it("does not lay a north–south ATR on its side to face an east–west dash", () => {
    const labels = { atr1: "a005", tmc1: "001", atr2: "a010", tmc2: "002" };
    const atrNs = { id: "atr1", lat: 40.0, lng: -104.8 };
    const tmcE = { id: "tmc1", lat: 40.0, lng: -104.79 };
    expect(atrHeadingOnTmcCorridor(
      [{ a: atrNs, b: tmcE, approachA: "east", approachB: "west" }],
      [atrNs, tmcE],
      labels,
      { atrAxisByPinId: { atr1: "ns" } },
    )).toEqual({});

    const atrEw = { id: "atr2", lat: 34.07, lng: -118.03 };
    const tmcS = { id: "tmc2", lat: 34.06, lng: -118.03 };
    expect(atrHeadingOnTmcCorridor(
      [{ a: atrEw, b: tmcS, approachA: "south", approachB: "north" }],
      [atrEw, tmcS],
      labels,
      { atrAxisByPinId: { atr2: "ew" } },
    )).toEqual({});
  });

  it("leaves RTOR and Totals out of the leg balance", () => {
    const named = (name) => ({ file_name: `26-130218 ${name}-001.csv` });
    expect(additiveClassFiles([named("Cars"), named("RTOR"), named("Totals")]).map((f) => f.file_name))
      .toEqual(["26-130218 Cars-001.csv"]);
    expect(additiveClassFiles([named("Totals"), named("RTOR")]).map((f) => f.file_name))
      .toEqual(["26-130218 Totals-001.csv"]);
  });

  it("totals each physical leg the way the schematic chips read it", () => {
    const file = {
      movements: ["NT", "WL"],
      intervals: ["07:00", "07:15"],
      series: { NT: { values: [4, 6] }, WL: { values: [2, null] } },
    };
    const flows = legFlowTotals(file);
    // NB through enters on the south leg and leaves on the north leg.
    expect(flows.south.in).toBe(10);
    expect(flows.north.out).toBe(10);
    // WB left enters on the east leg and leaves on the south leg.
    expect(flows.east.in).toBe(2);
    expect(flows.south.out).toBe(2);
    expect(legFlowTotals(null)).toBeNull();
  });

  it("keeps the geometry legs when counts already balance or do not pick one leg", () => {
    const pA = { id: "pa", lat: 34.0, lng: -117.002 };
    const pB = { id: "pb", lat: 34.0, lng: -117.0 };
    const pair = { a: pA, b: pB, key: "pa|pb", approachA: "east", approachB: "west", dist: 180 };
    const balanced = new Map([
      ["pa", { north: { in: 30, out: 30 }, east: { in: 40, out: 50 }, south: { in: 0, out: 0 }, west: { in: 45, out: 41 } }],
      ["pb", { north: { in: 50, out: 40 }, east: { in: 44, out: 38 }, south: { in: 0, out: 0 }, west: { in: 48, out: 42 } }],
    ]);
    const [kept] = resolveCorridorPairSides([pair], [pA, pB], {}, { legFlowByPinId: balanced });
    expect(kept.approachB).toBe("west");

    const thin = new Map([
      ["pa", { north: { in: 0, out: 0 }, east: { in: 1, out: 5 }, south: { in: 0, out: 0 }, west: { in: 0, out: 0 } }],
      ["pb", { north: { in: 5, out: 1 }, east: { in: 0, out: 0 }, south: { in: 0, out: 0 }, west: { in: 0, out: 3 } }],
    ]);
    const [thinKept] = resolveCorridorPairSides([pair], [pA, pB], {}, { legFlowByPinId: thin });
    expect(thinKept.approachB).toBe("west");
  });

  it("puts a straight east-west road back on the east and west legs", () => {
    const west = { id: "w", lat: 33.75, lng: -117.87 };
    const east = { id: "e", lat: 33.75005, lng: -117.868 };
    const pair = {
      a: west,
      b: east,
      key: "w|e",
      approachA: "north",
      approachB: "south",
      dist: 180,
    };
    const legFlowByPinId = new Map([
      ["w", {
        north: { in: 80, out: 80 },
        east: { in: 40, out: 50 },
        south: { in: 10, out: 10 },
        west: { in: 5, out: 5 },
      }],
      ["e", {
        north: { in: 10, out: 10 },
        east: { in: 5, out: 5 },
        south: { in: 78, out: 82 },
        west: { in: 48, out: 42 },
      }],
    ]);
    const [fixed] = resolveCorridorPairSides([pair], [west, east], {}, { legFlowByPinId });
    expect(fixed.approachA).toBe("east");
    expect(fixed.approachB).toBe("west");
  });

  it("straightens an L at the end of an east-west road back to east and west", () => {
    const prev = { id: "p29", lat: 33.75, lng: -117.87 };
    const end = { id: "p30", lat: 33.75004, lng: -117.868 };
    const pair = {
      a: prev,
      b: end,
      key: "p29|p30",
      approachA: "east",
      approachB: "north",
      dist: 180,
    };
    const legFlowByPinId = new Map([
      ["p29", {
        north: { in: 40, out: 40 },
        east: { in: 80, out: 70 },
        south: { in: 10, out: 10 },
        west: { in: 30, out: 30 },
      }],
      ["p30", {
        north: { in: 70, out: 80 },
        east: { in: 5, out: 5 },
        south: { in: 4, out: 4 },
        west: { in: 15, out: 10 },
      }],
    ]);
    const [fixed] = resolveCorridorPairSides([pair], [prev, end], {}, { legFlowByPinId });
    expect(fixed.approachA).toBe("east");
    expect(fixed.approachB).toBe("west");
    expect(fixed.flowMatched).toBeUndefined();
  });

  it("keeps the end of a straight chain east-west when that leg has no traffic", () => {
    const p28 = { id: "p28", lat: 33.75, lng: -117.872 };
    const p29 = { id: "p29", lat: 33.75, lng: -117.87 };
    const p30 = { id: "p30", lat: 33.75004, lng: -117.868 };
    const leg = {
      north: { in: 10, out: 10 },
      east: { in: 40, out: 40 },
      south: { in: 10, out: 10 },
      west: { in: 40, out: 40 },
    };
    const pairs = [
      { a: p28, b: p29, key: "p28|p29", approachA: "east", approachB: "west", dist: 180 },
      { a: p29, b: p30, key: "p29|p30", approachA: "east", approachB: "north", dist: 180 },
    ];
    const legFlowByPinId = new Map([
      ["p28", leg],
      ["p29", leg],
      ["p30", {
        north: { in: 80, out: 70 },
        east: { in: 0, out: 0 },
        south: { in: 0, out: 0 },
        west: { in: 0, out: 0 },
      }],
    ]);
    const resolved = resolveCorridorPairSides(pairs, [p28, p29, p30], {}, { legFlowByPinId });
    const end = resolved.find((pair) => pair.key === "p29|p30");
    expect(end.approachA).toBe("east");
    expect(end.approachB).toBe("west");
  });

  it("keeps an empty leg when the live leg is already another location's connection", () => {
    const p029 = { id: "p29", lat: 34.002, lng: -117.0006 };
    const p030 = { id: "p30", lat: 34.0, lng: -117.0 };
    const p031 = { id: "p31", lat: 34.0, lng: -117.002 };
    const legsWithVolumeByPinId = new Map([
      ["p29", new Set(["north", "south", "east"])],
      ["p30", new Set(["south", "east", "west"])],
      ["p31", new Set(["north", "south", "east"])],
    ]);
    const resolved = resolveCorridorPairSides(
      [
        { a: p029, b: p030, key: "p29|p30", approachA: "south", approachB: "north", dist: 220 },
        { a: p031, b: p030, key: "p30|p31", approachA: "east", approachB: "west", dist: 180 },
      ],
      [p029, p030, p031],
      {},
      { legsWithVolumeByPinId },
    );
    const up = resolved.find((pair) => pair.key === "p29|p30");
    const side = resolved.find((pair) => pair.key === "p30|p31");
    expect(resolved).toHaveLength(2);
    expect(up.approachA).toBe("south");
    expect(up.approachB).toBe("north");
    expect(side.approachA).toBe("east");
    expect(side.approachB).toBe("west");
  });
});

describe("resolveSchematicHeadings", () => {
  const pins = [
    { id: "a", lat: 34.07, lng: -118.02 },
    { id: "b", lat: 34.07, lng: -118.018 },
    { id: "skip", lat: null, lng: null },
  ];

  it("prefers a stored rotation, then the snapped road axis, then the corridor lean", () => {
    const headings = resolveSchematicHeadings(pins, {
      gridHeadingOffsetByPinId: { a: 400 },
      roadCorridors: { ready: true, snappedPinIds: new Set(["b"]), headingByPinId: { b: 12 } },
    });
    expect(headings.a).toBe(40);
    expect(headings.b).toBe(12);
    expect(headings.skip).toBeUndefined();
  });

  it("falls back to the nearest-neighbor lean when nothing is stored or snapped", () => {
    const headings = resolveSchematicHeadings(pins, {});
    expect(Number.isFinite(headings.a)).toBe(true);
    expect(Math.abs(headings.a)).toBeLessThanOrEqual(45);
  });
});
