import { describe, expect, it } from "vitest";
import {
  ALL_FLOW_STATE_VERSION,
  buildAllFlowStatePayload,
  hydrateAllFlowState,
  pinPersistenceKey,
} from "../../../src/lib/allFlowState.js";

describe("allFlowState", () => {
  it("prefers locationKey / loc index for pin persistence keys", () => {
    expect(pinPersistenceKey({ id: "uuid-1", locationKey: "2" }, {}, {})).toBe("002");
    expect(pinPersistenceKey({ id: "uuid-1" }, { "uuid-1": "001" }, {})).toBe("001");
  });

  it("round-trips pins, renames, slot values, and iterate adjusts", () => {
    const pinId = "pin-a";
    const payload = buildAllFlowStatePayload({
      pins: [{ id: pinId, lat: 29.9, lng: -95.1, inScope: true, locationKey: "001" }],
      labels: { [pinId]: "001" },
      pinDisplayNames: { [pinId]: "26-450017 Cars-001" },
      cells: { [pinId]: { WT: "310", ET: "455" } },
      nodeSlots: { [pinId]: ["WT", "ET"] },
      iterateAdjByPairKey: {
        "001|002": { EB: { "420": { a: "5", b: "0" } } },
      },
      ui: {
        selected_types: ["Cars"],
        from_min: 360,
        to_min: 540,
        active_periods: ["AM"],
        corridor_overrides: {
          removed: ["001|040"],
          added: [{ a: "001", b: "041", fromSide: "east", toSide: "west" }],
        },
        global_view_layout: { "001": { row: 2, col: 1 }, "007": { row: 2, col: 2 } },
      },
    });

    expect(payload.version).toBe(ALL_FLOW_STATE_VERSION);
    expect(payload.pins).toHaveLength(1);
    expect(payload.pins[0].pin_key).toBe("001");
    expect(payload.pins[0].display_name).toBe("26-450017 Cars-001");
    expect(payload.cells_by_pin_key["001"].WT).toBe("310");
    expect(payload.arrows_by_pin_key).toEqual({});
    expect(payload.iterate_adj_by_pair_key["001|002"].EB["420"].a).toBe("5");

    const hydrated = hydrateAllFlowState(payload);
    expect(hydrated).not.toBeNull();
    expect(hydrated.mapPins).toHaveLength(1);
    expect(hydrated.mapPins[0].lat).toBeCloseTo(29.9);
    expect(hydrated.labels[hydrated.mapPins[0].id]).toBe("001");
    expect(hydrated.pinNameEdits[hydrated.mapPins[0].id]).toBe("26-450017 Cars-001");
    expect(hydrated.cells[hydrated.mapPins[0].id].ET).toBe("455");
    expect(hydrated.iterateAdjByPairKey["001|002"].EB["420"].a).toBe("5");
    expect(hydrated.ui.selected_types).toEqual(["Cars"]);
    expect(hydrated.ui.corridor_overrides.removed).toEqual(["001|040"]);
    expect(hydrated.ui.global_view_layout).toEqual({ "001": { row: 2, col: 1 }, "007": { row: 2, col: 2 } });
  });

  it("treats saved out-of-scope pins as in-scope after Data Radius removal", () => {
    const hydrated = hydrateAllFlowState({
      version: ALL_FLOW_STATE_VERSION,
      pins: [{
        pin_key: "001",
        loc_index: "001",
        code: "001",
        lat: 29.9,
        lng: -95.1,
        in_scope: false,
      }],
    });

    expect(hydrated).not.toBeNull();
    expect(hydrated.mapPins).toHaveLength(1);
    expect(hydrated.mapPins[0].inScope).toBe(true);

    const payload = buildAllFlowStatePayload({
      pins: [{ id: "pin-b", lat: 29.9, lng: -95.1, inScope: false, locationKey: "001" }],
      labels: { "pin-b": "001" },
      pinDisplayNames: {},
      cells: {},
      nodeSlots: {},
    });
    expect(payload.pins[0].in_scope).toBe(true);
  });

  it("returns null when snapshot has no usable pins", () => {
    expect(hydrateAllFlowState(null)).toBeNull();
    expect(hydrateAllFlowState({ pins: [] })).toBeNull();
    expect(hydrateAllFlowState({ pins: [{ pin_key: "001" }] })).toBeNull();
  });
});
