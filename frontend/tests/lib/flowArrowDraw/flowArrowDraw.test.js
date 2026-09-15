import { describe, expect, it } from "vitest";
import {
  approachFromBearing,
  applyArrowBadgeValue,
  arrowBadgeModel,
  arrowEndpointSlots,
  arrowMovementCode,
  arrowTravelLabels,
  bearingBetween,
  buildCorridorSldArrowLayout,
  buildCorridorSldSvg,
  createFlowArrow,
  movementsForArrow,
  offsetLatLngByApproach,
  slotsForArrowMovements,
  summarizeArrowBinding,
  arrowTemplateSvgBody,
  approachFromArrowId,
  isDecorativeThroughArrow,
  updateFlowArrow,
} from "../../../src/lib/flowArrowDraw.js";
import { slotsAffectedByMovements } from "../../../src/lib/flowCompareCore.js";

describe("flowArrowDraw", () => {
  it("maps through-north to NT-family movements", () => {
    const mvs = movementsForArrow("through", "north");
    expect(mvs).toContain("NT");
    expect(mvs).toContain("N2T");
    expect(mvs).not.toContain("NU");
  });

  it("keeps U-turn movements without inventing N2U from NU alone", () => {
    const mvs = movementsForArrow("uturn", "north");
    expect(mvs).toContain("NU");
    expect(mvs).toContain("NU2");
  });

  it("binds arrow movements to All Flow slots that include them", () => {
    const mvs = movementsForArrow("through", "north");
    const slots = slotsForArrowMovements(mvs);
    // NT feeds south-out (NT slot) and north-in (ST slot)
    expect(slots).toContain("NT");
    expect(slots).toContain("ST");
    expect(slotsAffectedByMovements(mvs)).toEqual(slots);
  });

  it("summarizes slot totals for a selected arrow", () => {
    const arrow = createFlowArrow({
      template: "through",
      approach: "north",
      lat: 26.1,
      lng: -80.15,
    });
    expect(arrow.lat).toBeCloseTo(26.1);
    expect(arrow.lng).toBeCloseTo(-80.15);
    const summary = summarizeArrowBinding({ NT: "5", ST: "12", NL: "3" }, arrow.movementKeys);
    expect(summary.slots).toEqual(expect.arrayContaining(["NT", "ST"]));
    expect(summary.total).toBeGreaterThanOrEqual(5);
    expect(summary.label).not.toBe("null");
  });

  it("builds start/end badges from All Flow pin slots (west through: east→west)", () => {
    expect(arrowMovementCode("right", "west")).toBe("WR");
    const arrow = createFlowArrow({
      template: "through",
      approach: "west",
      lat: 26.1,
      lng: -80.15,
    });
    // Pin grid: EL (east) = 620, WL (west) = 617 — west through travels EL→WL
    const badge = arrowBadgeModel({ EL: "620", WL: "617", WT: "310", ET: "455" }, arrow);
    expect(badge.movementCode).toBe("WT");
    expect(badge.startSlot).toBe("EL");
    expect(badge.endSlot).toBe("WL");
    expect(badge.startValue).toBe("620");
    expect(badge.endValue).toBe("617");
    // Travel labels: west through = East-Out (tail) → West-In (tip)
    expect(badge.startLabel).toBe("East-Out");
    expect(badge.endLabel).toBe("West-In");
    const patch = applyArrowBadgeValue(badge.endSlot, "9");
    expect(patch).toEqual({ WL: "9" });
  });

  it("labels WR / WL by turn destination (not as through)", () => {
    expect(arrowTravelLabels("west", "right")).toEqual({
      startLabel: "East-Out",
      endLabel: "North-In",
    });
    expect(arrowTravelLabels("west", "left")).toEqual({
      startLabel: "East-Out",
      endLabel: "South-In",
    });
  });

  it("labels U-turn as Approach-In / Approach-Out", () => {
    expect(arrowTravelLabels("east", "uturn")).toEqual({
      startLabel: "East-In",
      endLabel: "East-Out",
    });
    expect(arrowTravelLabels("west", "uturn")).toEqual({
      startLabel: "West-In",
      endLabel: "West-Out",
    });
  });

  it("orders north through endpoints south→north on the pin grid", () => {
    const arrow = createFlowArrow({
      template: "through",
      approach: "north",
      lat: 26.1,
      lng: -80.15,
    });
    const ends = arrowEndpointSlots(arrow.approach, arrow.movementKeys);
    expect(ends.startSlot).toBe("ST");
    expect(ends.endSlot).toBe("NT");
  });

  it("reads press-drag direction as a true compass bearing", () => {
    expect(bearingBetween(26.1, -80.15, 26.101, -80.15)).toBeCloseTo(0, 1);
    expect(bearingBetween(26.1, -80.15, 26.1, -80.149)).toBeCloseTo(90, 1);
    expect(bearingBetween(26.1, -80.15, 26.099, -80.15)).toBeCloseTo(180, 1);
  });

  it("keeps the press-drag bearing on the arrow instead of the approach default", () => {
    const arrow = createFlowArrow({
      template: "left",
      approach: "north",
      lat: 26.1,
      lng: -80.15,
      rotation: 435,
    });
    expect(arrow.rotation).toBeCloseTo(75);
    expect(arrow.approach).toBe("north");
  });

  it("infers approach from bearing and keeps edits in sync", () => {
    expect(approachFromBearing(10)).toBe("north");
    expect(approachFromBearing(95)).toBe("east");
    expect(approachFromBearing(200)).toBe("south");
    expect(approachFromBearing(280)).toBe("west");
    const arrow = createFlowArrow({
      template: "through",
      lat: 26.1,
      lng: -80.15,
      rotation: 95,
    });
    expect(arrow.approach).toBe("east");
    const rotated = updateFlowArrow(arrow, { rotation: 200 });
    expect(rotated.approach).toBe("south");
    expect(rotated.movementKeys).toEqual(expect.arrayContaining(["ST", "S2T"]));
    const flipped = updateFlowArrow(arrow, { flipX: true, flipY: true });
    expect(flipped.flipX).toBe(true);
    expect(flipped.flipY).toBe(true);
    expect(flipped.flipped).toBe(true);
  });

  it("offsets lat/lng by approach", () => {
    const north = offsetLatLngByApproach(26.1, -80.15, "north", 20);
    expect(north.lat).toBeGreaterThan(26.1);
    expect(north.lng).toBeCloseTo(-80.15);
  });

  it("builds corridor SLD with red roads and loc-index-only labels (no file names, no pin dots)", () => {
    const svg = buildCorridorSldSvg({
      pins: [
        { id: "p1", lat: 26.1, lng: -80.15, label: "001", name: "Main St" },
        { id: "p2", lat: 26.11, lng: -80.14, label: "002", name: "Side St" },
      ],
      focusPinId: "p1",
    });
    expect(svg).toContain("#cc2200");
    expect(svg).toContain("#1a5c3a");
    expect(svg).toContain("001");
    expect(svg).toContain("002");
    expect(svg).not.toContain("Main St");
    expect(svg).not.toMatch(/<circle\b/);
  });

  it("lays out SLD arrows near the focus pin and flags which ones have data", () => {
    const withData = createFlowArrow({
      template: "through",
      approach: "north",
      lat: 26.1001,
      lng: -80.15,
    });
    const withoutData = createFlowArrow({
      template: "through",
      approach: "south",
      lat: 26.0999,
      lng: -80.15,
    });
    const layout = buildCorridorSldArrowLayout({
      pins: [{ id: "p1", lat: 26.1, lng: -80.15, label: "001" }],
      focusPinId: "p1",
      arrows: [withData, withoutData],
      valuesByPinId: { p1: { NT: "10", ST: "" } },
    });
    expect(layout).toHaveLength(2);
    const dataArrow = layout.find((a) => a.id === withData.id);
    const noDataArrow = layout.find((a) => a.id === withoutData.id);
    expect(dataArrow.hasData).toBe(true);
    expect(dataArrow.badge.movementCode).toBe("NT");
    expect(dataArrow.slots).toContain("NT");
    expect(noDataArrow.hasData).toBe(false);
    expect(Number.isFinite(dataArrow.x)).toBe(true);
    expect(Number.isFinite(dataArrow.y)).toBe(true);
  });

  it("places SLD arrows from their real lat/lng so they match the close map", () => {
    const north = createFlowArrow({
      template: "through",
      approach: "north",
      lat: 26.1004,
      lng: -80.15,
    });
    const south = createFlowArrow({
      template: "through",
      approach: "south",
      lat: 26.0996,
      lng: -80.15,
    });
    const east = createFlowArrow({
      template: "through",
      approach: "east",
      lat: 26.1,
      lng: -80.1496,
    });
    const layout = buildCorridorSldArrowLayout({
      pins: [{ id: "p1", lat: 26.1, lng: -80.15, label: "001" }],
      focusPinId: "p1",
      arrows: [north, south, east],
      valuesByPinId: { p1: {} },
    });
    const [n, s, e] = layout;
    // North of the pin draws higher on screen; south lower; east to the right.
    expect(n.y).toBeLessThan(s.y);
    expect(e.x).toBeGreaterThan(n.x);
    expect(n.x).toBeCloseTo(s.x, 5);
  });

  it("builds a road-sign U-turn (loop on top, tip pointing down)", () => {
    const body = arrowTemplateSvgBody("uturn", 40);
    expect(body).toMatch(/C-?[\d.]+,/);
    expect(body).toMatch(/polygon/i);
    expect(body).not.toMatch(/\sA[\d.]+,[\d.]+ /);
  });

  it("builds svg bodies for all templates", () => {
    for (const t of ["through", "left", "right", "uturn"]) {
      expect(arrowTemplateSvgBody(t, 40)).toMatch(/stroke|polygon|path/i);
    }
  });

  it("keeps classic through shaft for bound reveal and arrows-tool", () => {
    const classic = arrowTemplateSvgBody("through", 40, { decorativeThrough: false });
    expect(classic).toMatch(/<line /);
    expect(classic).toMatch(/polygon/i);
    const decorative = arrowTemplateSvgBody("through", 40, { decorativeThrough: true });
    expect(decorative).not.toMatch(/<line /);
    expect(decorative.match(/<polygon /g)?.length).toBe(2);
  });

  it("treats idle auto through as decorative, bound/manual as classic", () => {
    const idle = { id: "north-through", template: "through", approach: "north" };
    expect(isDecorativeThroughArrow(idle, null)).toBe(true);
    expect(isDecorativeThroughArrow(idle, "north")).toBe(false);
    expect(isDecorativeThroughArrow(idle, "south")).toBe(true);
    expect(isDecorativeThroughArrow(idle, "all")).toBe(false);
    // Approach field drifted — id still wins for the selected bound.
    expect(isDecorativeThroughArrow(
      { id: "north-through", template: "through", approach: "south" },
      "north",
    )).toBe(false);
    expect(isDecorativeThroughArrow(
      { id: "manual-through-1", template: "through", approach: "east" },
      null,
    )).toBe(false);
    expect(approachFromArrowId("north-through")).toBe("north");
    expect(approachFromArrowId("manual-through-9", "west")).toBe("west");
  });
});
