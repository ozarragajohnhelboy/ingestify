import { describe, expect, it } from "vitest";
import {
  ALL_FLOW_STATE_VERSION,
  buildAllFlowStatePayload,
  hydrateAllFlowState,
  pinPersistenceKey,
  savedKmzDataProjects,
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
        atr_volume_on: false,
        atr_class_groups: [{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: true }],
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
    expect(hydrated.ui.atr_volume_on).toBe(false);
    expect(hydrated.ui.atr_class_groups).toEqual([{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: true }]);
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

  it("does not freeze ATR volume into the saved layout", () => {
    const payload = buildAllFlowStatePayload({
      pins: [
        { id: "tmc", lat: 29.9, lng: -95.1, locationKey: "001" },
        { id: "atr", lat: 29.91, lng: -95.1, locationKey: "atr:a001" },
      ],
      labels: { tmc: "001", atr: "a001" },
      cells: { tmc: { NT: "5" }, atr: { NT: "9" } },
      nodeSlots: { tmc: ["NT"], atr: ["NT"] },
    });
    expect(payload.pins).toHaveLength(2);
    expect(payload.cells_by_pin_key["001"]).toEqual({ NT: "5" });
    expect(payload.cells_by_pin_key.a001).toBeUndefined();
    expect(payload.node_slots_by_pin_key.a001).toBeUndefined();
  });

  it("restores only the ATR study's own project, never the overlay KMZ's project", () => {
    const ui = { tmc_data_project_id: "26-450017", atr_data_project_id: "26-770145" };
    expect(savedKmzDataProjects(ui, true)).toEqual({ tmc: "", atr: "26-770145" });
    expect(savedKmzDataProjects(ui, false)).toEqual({ tmc: "", atr: "" });
    expect(savedKmzDataProjects(null, true)).toEqual({ tmc: "", atr: "" });
  });

  const mixedPins = [
    { id: "tmc", lat: 29.9, lng: -95.1, locationKey: "001" },
    { id: "atr", lat: 29.91, lng: -95.1, locationKey: "atr:a001" },
  ];
  const mixedLabels = { tmc: "001", atr: "a001" };

  it("does not save the TMC overlay pins and data in an ATR study", () => {
    const payload = buildAllFlowStatePayload({
      pins: mixedPins,
      labels: mixedLabels,
      cells: { tmc: { NT: "5" } },
      nodeSlots: { tmc: ["NT"] },
      atrStudy: true,
    });
    expect(payload.pins.map((p) => p.code)).toEqual(["a001"]);
    expect(payload.cells_by_pin_key).toEqual({});
    expect(payload.node_slots_by_pin_key).toEqual({});
  });

  it("does not save the ATR overlay pins in a TMC study", () => {
    const payload = buildAllFlowStatePayload({
      pins: mixedPins,
      labels: mixedLabels,
      cells: { tmc: { NT: "5" } },
      nodeSlots: { tmc: ["NT"] },
      atrStudy: false,
    });
    expect(payload.pins.map((p) => p.code)).toEqual(["001"]);
    expect(payload.cells_by_pin_key["001"]).toEqual({ NT: "5" });
  });

  it("drops overlay pins that an older save already stored", () => {
    const saved = buildAllFlowStatePayload({ pins: mixedPins, labels: mixedLabels });
    expect(saved.pins).toHaveLength(2);
    expect(hydrateAllFlowState(saved, true).mapPins).toHaveLength(1);
    expect(hydrateAllFlowState(saved, false).mapPins).toHaveLength(1);
    expect(hydrateAllFlowState(saved).mapPins).toHaveLength(2);
    const atrOnly = hydrateAllFlowState(saved, true);
    expect(atrOnly.labels[atrOnly.mapPins[0].id]).toBe("a001");
  });

  it("returns null when snapshot has no usable pins", () => {
    expect(hydrateAllFlowState(null)).toBeNull();
    expect(hydrateAllFlowState({ pins: [] })).toBeNull();
    expect(hydrateAllFlowState({ pins: [{ pin_key: "001" }] })).toBeNull();
  });
});
