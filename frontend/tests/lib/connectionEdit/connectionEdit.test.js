import { describe, expect, it } from "vitest";
import {
  clickConnectionCode,
  clickConnectionLeg,
  connectionEditHint,
  emptyConnectionEdit,
  pendingCreateCodeOf,
  prepareConnectionDestination,
  prepareConnectionOrigin,
  selectConnectionDash,
  selectPendingTarget,
  toggleConnectionDash,
  unselectConnectionCode,
} from "../../../src/lib/connectionEdit.js";

describe("connection edit selection", () => {
  it("selects both ends of a dashed connection", () => {
    const next = selectConnectionDash("001|040");
    expect(next.selectedCorridorKey).toBe("001|040");
    expect(next.selectedCodes).toEqual(["001", "040"]);
  });

  it("toggles the same dash off", () => {
    const selected = selectConnectionDash("001|040");
    expect(toggleConnectionDash(selected, "040|001")).toEqual(emptyConnectionEdit());
  });

  it("unselects one end and keeps the dash waiting for a new partner", () => {
    const selected = selectConnectionDash("001|040");
    const next = unselectConnectionCode(selected, "040");
    expect(next.selectedCodes).toEqual(["001"]);
    expect(next.selectedCorridorKey).toBe("001|040");
    expect(pendingCreateCodeOf(next)).toBeNull();
  });

  it("does not reassign while both ends are still selected", () => {
    const selected = selectConnectionDash("001|040");
    const next = clickConnectionCode(selected, "041");
    expect(next.action).toBe("need_unselect");
    expect(next.selectedCodes).toEqual(["001", "040"]);
    expect(next.selectedCorridorKey).toBe("001|040");
  });

  it("reassigns the unselected end after the user picks a new location", () => {
    const waiting = unselectConnectionCode(selectConnectionDash("001|040"), "040");
    const next = clickConnectionCode(waiting, "055");
    expect(next.action).toBe("reassign");
    expect(next.keep).toBe("001");
    expect(next.drop).toBe("040");
    expect(next.next).toBe("055");
    expect(next.selectedCorridorKey).toBe("001|055");
    expect(next.selectedCodes).toEqual(["001", "055"]);
  });

  it("adds a missing connection from two list/grid picks", () => {
    const pending = clickConnectionCode(emptyConnectionEdit(), "001");
    expect(pending.action).toBe("pending");
    expect(pendingCreateCodeOf(pending)).toBe("001");
    const added = clickConnectionCode(pending, "099");
    expect(added.action).toBe("add");
    expect(added.selectedCorridorKey).toBe("001|099");
    expect(added.selectedCodes).toEqual(["001", "099"]);
  });

  it("selects an existing dash when the second pick is already linked", () => {
    const pending = clickConnectionCode(emptyConnectionEdit(), "001");
    const next = clickConnectionCode(pending, "040", { existingKey: "001|040" });
    expect(next.action).toBe("select_existing");
    expect(next.selectedCodes).toEqual(["001", "040"]);
  });

  it("tells the user they can move a selected dash onto a vacant leg", () => {
    expect(connectionEditHint(selectConnectionDash("001|040"))).toMatch(/vacant n \/ s \/ e \/ w/i);
    expect(connectionEditHint(unselectConnectionCode(selectConnectionDash("001|040"), "040")))
      .toMatch(/vacant n \/ s \/ e \/ w/i);
  });

  it("moves an existing dash onto a vacant leg without removing it first", () => {
    const selected = selectConnectionDash("005|006");
    const moved = clickConnectionLeg(selected, "005", "north");
    expect(moved.action).toBe("relocate");
    expect(moved.moveCode).toBe("005");
    expect(moved.toSide).toBe("north");
    expect(moved.selectedCorridorKey).toBe("005|006");
  });

  it("starts a new source loc/leg on a vacant arm instead of sliding a neighbor dash", () => {
    const moved = clickConnectionLeg(emptyConnectionEdit(), "005", "east", { pairKey: "005|006" });
    expect(moved.action).toBe("pick_from_side");
    expect(moved.selectedCodes).toEqual(["005"]);
    expect(moved.pendingFromSide).toBe("east");
    expect(moved.selectedCorridorKey).toBeNull();
  });

  it("starts a source loc and leg when a vacant arm is clicked with nothing selected", () => {
    const next = clickConnectionLeg(emptyConnectionEdit(), "040", "south");
    expect(next.action).toBe("pick_from_side");
    expect(next.selectedCodes).toEqual(["040"]);
    expect(next.pendingFromSide).toBe("south");
    expect(next.needsFromSide).toBe(false);
  });

  it("list card only marks the destination until a free leg is chosen", () => {
    const waiting = unselectConnectionCode(selectConnectionDash("001|040"), "040");
    const targeted = selectPendingTarget(waiting, "055");
    expect(targeted.action).toBe("pending_target");
    expect(targeted.pendingTargetCode).toBe("055");
    expect(targeted.selectedCorridorKey).toBe("001|040");
    const connected = clickConnectionLeg(targeted, "055", "south");
    expect(connected.action).toBe("reassign");
    expect(connected.toSide).toBe("south");
    expect(connected.keep).toBe("001");
    expect(connected.next).toBe("055");
    expect(connected.pendingTargetCode).toBeNull();
  });

  it("manual second loc waits for a free N/S/E/W when more than one arm is open", () => {
    const pending = clickConnectionCode(emptyConnectionEdit(), "001");
    const next = prepareConnectionDestination(pending, "055", { east: true });
    expect(next.action).toBe("pending_target");
    expect(next.pendingTargetCode).toBe("055");
    expect(next.freeSides).toEqual(["north", "south", "west"]);
    expect(next.selectedCorridorKey).toBeNull();
  });

  it("manual second loc auto-connects when exactly one N/S/E/W is free", () => {
    const pending = clickConnectionCode(emptyConnectionEdit(), "001");
    const next = prepareConnectionDestination(pending, "055", {
      north: true,
      east: true,
      west: true,
    });
    expect(next.action).toBe("add");
    expect(next.toSide).toBe("south");
    expect(next.next).toBe("055");
    expect(next.pendingTargetCode).toBeNull();
  });

  it("manual second loc ignores inactive 3-leg arms so one real vacancy auto-connects", () => {
    const pending = clickConnectionCode(emptyConnectionEdit(), "006");
    const next = prepareConnectionDestination(
      pending,
      "011",
      { north: true, east: true },
      { activeForDest: { north: true, east: true, west: true } },
    );
    expect(next.action).toBe("add");
    expect(next.toSide).toBe("west");
    expect(next.next).toBe("011");
  });

  it("manual second loc does not steal an occupied arm when none are free", () => {
    const pending = clickConnectionCode(emptyConnectionEdit(), "001");
    const next = prepareConnectionDestination(pending, "055", {
      north: true,
      south: true,
      east: true,
      west: true,
    });
    expect(next.action).toBe("pending_target");
    expect(next.pendingTargetCode).toBe("055");
    expect(next.freeSides).toEqual([]);
  });

  it("auto-picks the source leg when the first loc has exactly one free arm", () => {
    const next = prepareConnectionOrigin("001", {
      north: true,
      east: true,
      west: true,
    });
    expect(next.action).toBe("pending");
    expect(next.pendingFromSide).toBe("south");
    expect(next.needsFromSide).toBe(false);
    expect(connectionEditHint(next)).toMatch(/source is loc 001 s/i);
  });

  it("waits for a source-leg click when the first loc has several free arms", () => {
    const pending = prepareConnectionOrigin("001", { east: true });
    expect(pending.needsFromSide).toBe(true);
    expect(pending.pendingFromSide).toBeNull();
    expect(connectionEditHint(pending)).toMatch(/source leg/i);
    const destTooSoon = selectPendingTarget(pending, "055");
    expect(destTooSoon.action).toBe("need_from_side");
    expect(destTooSoon.pendingTargetCode).toBeNull();
    const destLegTooSoon = clickConnectionLeg(pending, "055", "west");
    expect(destLegTooSoon.action).toBe("need_from_side");
    const sourced = clickConnectionLeg(pending, "001", "north");
    expect(sourced.action).toBe("pick_from_side");
    expect(sourced.pendingFromSide).toBe("north");
    const targeted = selectPendingTarget(sourced, "055");
    expect(targeted.action).toBe("pending_target");
    const added = clickConnectionLeg(targeted, "055", "west");
    expect(added.action).toBe("add");
    expect(added.fromSide).toBe("north");
    expect(added.toSide).toBe("west");
    expect(added.keep).toBe("001");
    expect(added.next).toBe("055");
  });

  it("does not relocate an existing dash when picking a source leg for a new connection", () => {
    const pending = prepareConnectionOrigin("001", { east: true });
    const sourced = clickConnectionLeg(pending, "001", "north", { pairKey: "001|040" });
    expect(sourced.action).toBe("pick_from_side");
    expect(sourced.pendingFromSide).toBe("north");
    expect(sourced.selectedCorridorKey).toBeNull();
  });

  it("adds onto a vacant dest arm even when those locs already share a dash", () => {
    const pending = prepareConnectionOrigin("017", { west: true });
    const sourced = clickConnectionLeg(pending, "017", "east");
    const added = clickConnectionLeg(sourced, "018", "west", { pairKey: "017|018" });
    expect(added.action).toBe("add");
    expect(added.keep).toBe("017");
    expect(added.next).toBe("018");
    expect(added.fromSide).toBe("east");
    expect(added.toSide).toBe("west");
  });

  it("unselects a sourced loc when the grid clicks that loc again", () => {
    const pending = prepareConnectionOrigin("001", { east: true });
    const sourced = clickConnectionLeg(pending, "001", "north");
    expect(sourced.pendingFromSide).toBe("north");
    const again = prepareConnectionDestination(sourced, "001", { east: true });
    expect(again.action).toBe("unselect");
    expect(again.selectedCodes).toEqual([]);
    expect(again.pendingFromSide).toBeNull();
  });

  it("unselects a chosen source leg when that vacant leg is clicked again", () => {
    const pending = prepareConnectionOrigin("001", { east: true });
    const sourced = clickConnectionLeg(pending, "001", "north");
    expect(sourced.pendingFromSide).toBe("north");
    const cleared = clickConnectionLeg(sourced, "001", "north");
    expect(cleared.action).toBe("clear_from_side");
    expect(cleared.pendingFromSide).toBeNull();
    expect(cleared.selectedCodes).toEqual(["001"]);
    expect(cleared.needsFromSide).toBe(true);
  });

  it("unselects a pending destination loc when it is clicked again", () => {
    const pending = prepareConnectionOrigin("001", { east: true });
    const sourced = clickConnectionLeg(pending, "001", "north");
    const targeted = selectPendingTarget(sourced, "055");
    expect(targeted.pendingTargetCode).toBe("055");
    const cleared = selectPendingTarget(targeted, "055");
    expect(cleared.action).toBe("unselect_target");
    expect(cleared.pendingTargetCode).toBeNull();
    expect(cleared.selectedCodes).toEqual(["001"]);
    expect(cleared.pendingFromSide).toBe("north");
  });
});
