import { describe, expect, it } from "vitest";
import {
  ALL_FLOW_STATE_VERSION,
  buildAllFlowStatePayload,
  hydrateAllFlowState,
  iteratePinIdsFromSavedKeys,
  iteratePinKeysForState,
  liveIncomingOmitsOverlayPins,
  liveKmzDataProjects,
  mergeAllFlowTimeRangeOverrides,
  pinPersistenceKey,
  pinsIncludeOverlay,
  remapHydratedPinIds,
  restoreAllFlowTimeRanges,
  savedKmzDataProjects,
  serializeAllFlowTimeRanges,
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

  it("keeps overlay KMZ projects on a live tab for TMC and ATR studies", () => {
    expect(liveKmzDataProjects({
      tmc_data_project_id: "26-450017",
      atr_data_project_id: "26-770145",
    })).toEqual({ tmc: "26-450017", atr: "26-770145" });
    expect(liveKmzDataProjects({
      tmc_data_project_id: "26-450099",
      atr_data_project_id: "26-770199",
    })).toEqual({ tmc: "26-450099", atr: "26-770199" });
    expect(liveKmzDataProjects({})).toEqual({ tmc: "", atr: "" });
  });

  it("persists custom time ranges but always reopens on Whole Collection Hours", () => {
    const configuredRanges = {
      tmc: {
        activePeriods: ["NOON"],
        fromMin: 600,
        toMin: 825,
        periodRangeOverrides: {
          AM: { from: 420, to: 585 },
          NOON: { from: 600, to: 825 },
          PM: { from: 840, to: 1125 },
        },
      },
      atr: {
        activePeriods: ["PM"],
        fromMin: 840,
        toMin: 1125,
        periodRangeOverrides: {
          AM: { from: null, to: null },
          NOON: { from: null, to: null },
          PM: { from: 840, to: 1125 },
        },
      },
    };

    const saved = serializeAllFlowTimeRanges(configuredRanges);

    // The selected radio is deliberately omitted from persisted state.
    expect(saved).toEqual({
      tmc: {
        periodRangeOverrides: {
          AM: { from: 420, to: 585 },
          NOON: { from: 600, to: 825 },
          PM: { from: 840, to: 1125 },
        },
      },
      atr: {
        periodRangeOverrides: {
          AM: { from: null, to: null },
          NOON: { from: null, to: null },
          PM: { from: 840, to: 1125 },
        },
      },
    });

    const restored = restoreAllFlowTimeRanges(saved, {
      tmc: { activePeriods: ["AM"], fromMin: 420, toMin: 585, periodRangeOverrides: {} },
      atr: { activePeriods: ["AM"], fromMin: 420, toMin: 585, periodRangeOverrides: {} },
    });

    expect(restored.tmc).toEqual({
      activePeriods: ["WHOLE_DAY"],
      fromMin: null,
      toMin: null,
      periodRangeOverrides: saved.tmc.periodRangeOverrides,
    });
    expect(restored.atr).toEqual({
      activePeriods: ["WHOLE_DAY"],
      fromMin: null,
      toMin: null,
      periodRangeOverrides: saved.atr.periodRangeOverrides,
    });

    const live = mergeAllFlowTimeRangeOverrides(saved, {
      tmc: { activePeriods: ["NOON"], fromMin: 600, toMin: 825, periodRangeOverrides: {} },
      atr: { activePeriods: ["PM"], fromMin: 840, toMin: 1125, periodRangeOverrides: {} },
    });
    expect(live.tmc.activePeriods).toEqual(["NOON"]);
    expect(live.tmc.fromMin).toBe(600);
    expect(live.tmc.periodRangeOverrides).toEqual(saved.tmc.periodRangeOverrides);
    expect(live.atr.activePeriods).toEqual(["PM"]);
    expect(live.atr.periodRangeOverrides).toEqual(saved.atr.periodRangeOverrides);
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

  it("does not treat a new-tab study snapshot as a reason to drop overlay pins", () => {
    const tmcStudy = [
      { id: "tmc-015", lat: 29.9, lng: -95.1, locationKey: "015" },
      { id: "atr-a001", lat: 29.91, lng: -95.11, locationKey: "atr:a001" },
    ];
    const tmcLabels = { "tmc-015": "015", "atr-a001": "a001" };
    expect(pinsIncludeOverlay(tmcStudy, tmcLabels, false)).toBe(true);
    expect(liveIncomingOmitsOverlayPins(
      tmcStudy,
      tmcLabels,
      [{ pin_key: "015", loc_index: "015", code: "015" }],
      false,
    )).toBe(true);
    expect(liveIncomingOmitsOverlayPins(
      tmcStudy,
      tmcLabels,
      [
        { pin_key: "015", loc_index: "015", code: "015" },
        { pin_key: "a001", loc_index: "a001", code: "a001" },
      ],
      false,
    )).toBe(false);

    const atrStudy = [
      { id: "atr-a003", lat: 30.1, lng: -95.2, locationKey: "atr:a003" },
      { id: "tmc-016", lat: 30.11, lng: -95.21, locationKey: "016" },
    ];
    const atrLabels = { "atr-a003": "a003", "tmc-016": "016" };
    expect(pinsIncludeOverlay(atrStudy, atrLabels, true)).toBe(true);
    expect(liveIncomingOmitsOverlayPins(
      atrStudy,
      atrLabels,
      [{ pin_key: "a003", loc_index: "a003", code: "a003" }],
      true,
    )).toBe(true);
    expect(liveIncomingOmitsOverlayPins(
      atrStudy,
      atrLabels,
      [
        { pin_key: "a003", loc_index: "a003", code: "a003" },
        { pin_key: "016", loc_index: "016", code: "016" },
      ],
      true,
    )).toBe(false);
    expect(liveIncomingOmitsOverlayPins(
      tmcStudy,
      tmcLabels,
      [
        { pin_key: "015" },
        { location_key: "atr:a001" },
      ],
      false,
    )).toBe(false);
    expect(liveIncomingOmitsOverlayPins(
      atrStudy,
      atrLabels,
      [
        { loc_index: "a003" },
        { code: "016" },
      ],
      true,
    )).toBe(false);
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

  it("maps saved Iterate loc codes to pin ids on more than one loc set", () => {
    const tmcLabels = { "pin-001": "001", "pin-014": "014" };
    const tmcPins = [{ id: "pin-001", locationKey: "001" }, { id: "pin-014", locationKey: "014" }];
    expect(iteratePinIdsFromSavedKeys(["001", "014"], tmcPins, tmcLabels)).toEqual(["pin-001", "pin-014"]);
    expect(iteratePinKeysForState(["pin-001", "pin-014"], tmcLabels)).toEqual(["001", "014"]);

    const atrLabels = { "pin-a001": "a001", "pin-a003": "a003" };
    const atrPins = [{ id: "pin-a001", locationKey: "atr:a001" }, { id: "pin-a003", locationKey: "atr:a003" }];
    expect(iteratePinIdsFromSavedKeys(["a001"], atrPins, atrLabels)).toEqual(["pin-a001"]);
    expect(iteratePinKeysForState(["pin-a003"], atrLabels)).toEqual(["a003"]);
    expect(iteratePinIdsFromSavedKeys([], tmcPins, tmcLabels)).toEqual([]);
  });

  it("reuses live pin ids for the same loc keys on TMC and ATR sets", () => {
    const tmcHydrated = {
      mapPins: [{ id: "new-001", lat: 1, lng: 2, locationKey: "001" }],
      labels: { "new-001": "001" },
      pinNameEdits: {},
      cells: { "new-001": { ET: "10" } },
      nodeSlots: { "new-001": ["ET"] },
      pinGridArrowsById: {},
      nodeKeys: ["new-001"],
    };
    const tmc = remapHydratedPinIds(
      tmcHydrated,
      [{ id: "pin-001", locationKey: "001" }],
      { "pin-001": "001" },
    );
    expect(tmc.mapPins[0].id).toBe("pin-001");
    expect(tmc.labels["pin-001"]).toBe("001");
    expect(tmc.cells["pin-001"]).toEqual({ ET: "10" });

    const atrHydrated = {
      mapPins: [{ id: "new-a001", lat: 3, lng: 4, locationKey: "a001" }],
      labels: { "new-a001": "a001" },
      pinNameEdits: {},
      cells: {},
      nodeSlots: {},
      pinGridArrowsById: {},
      nodeKeys: ["new-a001"],
    };
    const atr = remapHydratedPinIds(
      atrHydrated,
      [{ id: "pin-a001", locationKey: "a001" }],
      { "pin-a001": "a001" },
    );
    expect(atr.mapPins[0].id).toBe("pin-a001");
    expect(atr.labels["pin-a001"]).toBe("a001");
  });
});
