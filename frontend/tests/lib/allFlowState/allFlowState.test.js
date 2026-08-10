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

  it("round-trips pins, arrows, renames, slot values, and cameras", () => {
    const pinId = "pin-a";
    const payload = buildAllFlowStatePayload({
      pins: [{ id: pinId, lat: 29.9, lng: -95.1, inScope: true, locationKey: "001" }],
      labels: { [pinId]: "001" },
      pinDisplayNames: { [pinId]: "26-450017 Cars-001" },
      cells: { [pinId]: { WT: "310", ET: "455" } },
      nodeSlots: { [pinId]: ["WT", "ET"] },
      pinArrowsById: {
        [pinId]: [{
          id: "arrow-1",
          template: "through",
          approach: "east",
          lat: 29.9001,
          lng: -95.1,
          rotation: 90,
          flipX: false,
          flipY: false,
          color: "#2563eb",
          size: 40,
          movementKeys: ["ET", "E2T"],
        }],
      },
      pinCloseMapCameraById: {
        [pinId]: { lat: 29.9, lng: -95.1, zoom: 19, heading: 12 },
      },
      iterateAdjByPairKey: {
        "001|002": { EB: { "420": { a: "5", b: "0" } } },
      },
      ui: { selected_types: ["Cars"], from_min: 360, to_min: 540, active_periods: ["AM"] },
    });

    expect(payload.version).toBe(ALL_FLOW_STATE_VERSION);
    expect(payload.pins).toHaveLength(1);
    expect(payload.pins[0].pin_key).toBe("001");
    expect(payload.pins[0].display_name).toBe("26-450017 Cars-001");
    expect(payload.cells_by_pin_key["001"].WT).toBe("310");
    expect(payload.arrows_by_pin_key["001"]).toHaveLength(1);
    expect(payload.close_map_camera_by_pin_key["001"].heading).toBe(12);
    expect(payload.iterate_adj_by_pair_key["001|002"].EB["420"].a).toBe("5");

    const hydrated = hydrateAllFlowState(payload);
    expect(hydrated).not.toBeNull();
    expect(hydrated.mapPins).toHaveLength(1);
    expect(hydrated.mapPins[0].lat).toBeCloseTo(29.9);
    expect(hydrated.labels[hydrated.mapPins[0].id]).toBe("001");
    expect(hydrated.pinNameEdits[hydrated.mapPins[0].id]).toBe("26-450017 Cars-001");
    expect(hydrated.cells[hydrated.mapPins[0].id].ET).toBe("455");
    expect(hydrated.pinArrowsById[hydrated.mapPins[0].id][0].approach).toBe("east");
    expect(hydrated.pinCloseMapCameraById[hydrated.mapPins[0].id].zoom).toBe(19);
    expect(hydrated.iterateAdjByPairKey["001|002"].EB["420"].a).toBe("5");
    expect(hydrated.ui.selected_types).toEqual(["Cars"]);
  });

  it("returns null when snapshot has no usable pins", () => {
    expect(hydrateAllFlowState(null)).toBeNull();
    expect(hydrateAllFlowState({ pins: [] })).toBeNull();
    expect(hydrateAllFlowState({ pins: [{ pin_key: "001" }] })).toBeNull();
  });
});
