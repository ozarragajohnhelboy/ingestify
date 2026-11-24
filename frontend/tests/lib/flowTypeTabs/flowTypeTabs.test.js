import { describe, expect, it, vi } from "vitest";
import {
  activeFlowTypeTabId,
  bikeTabItems,
  flowTypeTabStates,
  hasPedsFlowData,
  pedsTabItems,
  splitTmcFlowTypes,
} from "../../../src/lib/flowTypeTabs.js";
import {
  ATR_COMBINE_LABELS,
  atrBikeClassKeys,
  atrBikesOn,
  atrVehicleClassKeys,
  sanitizeAtrClassGroups,
  withAtrBikes,
} from "../../../src/lib/atrClassGroups.js";

function tmcFile(project, type, loc) {
  return {
    file_name: `${project} ${type}-${loc}.csv`,
    intervals: ["5/5/2026 7:00"],
    movements: ["NT"],
    series: { NT: { values: [1] } },
  };
}

describe("splitTmcFlowTypes", () => {
  it("keeps Bikes on its own tab and every other type on Vehicles", () => {
    expect(splitTmcFlowTypes(["Bikes", "Buses", "Cars", "HT", "Duals"])).toEqual({
      vehicles: ["Buses", "Cars", "HT", "Duals"],
      bikes: ["Bikes"],
    });
    expect(splitTmcFlowTypes(["Bike", "Bobtail"])).toEqual({ vehicles: ["Bobtail"], bikes: ["Bike"] });
    expect(splitTmcFlowTypes(undefined)).toEqual({ vehicles: [], bikes: [] });
  });
});

describe("hasPedsFlowData", () => {
  it("sees Peds counts on more than one project", () => {
    expect(hasPedsFlowData([tmcFile("26-120066", "Cars", "001"), tmcFile("26-120066", "Peds", "001")])).toBe(true);
    expect(hasPedsFlowData([tmcFile("26-430168", "Pids_Peds", "015")])).toBe(true);
    expect(hasPedsFlowData([tmcFile("26-430168", "Cars", "015"), tmcFile("26-430168", "Bikes", "015")])).toBe(false);
    expect(hasPedsFlowData([{ file_name: "26-430168 Peds-015.csv", series: {} }])).toBe(false);
    expect(hasPedsFlowData(null)).toBe(false);
  });
});

describe("flowTypeTabStates", () => {
  const byId = (tabs) => Object.fromEntries(tabs.map((tab) => [tab.id, tab.disabled]));

  it("lists Vehicles, Bikes, Pedestrians and disables a tab with no data", () => {
    const tmc = flowTypeTabStates({ atrView: false, bikeCount: 0, pedsAvailable: false });
    expect(tmc.map((tab) => tab.label)).toEqual(["Vehicles", "Bikes", "Pedestrians"]);
    expect(byId(tmc)).toEqual({ vehicles: false, bikes: true, peds: true });
    expect(byId(flowTypeTabStates({ bikeCount: 1, pedsAvailable: true }))).toEqual({
      vehicles: false, bikes: false, peds: false,
    });
  });

  it("never enables Pedestrians on an ATR study, volume or class", () => {
    expect(byId(flowTypeTabStates({ atrView: true, bikeCount: 0, pedsAvailable: true }))).toEqual({
      vehicles: false, bikes: true, peds: true,
    });
  });

  it("falls back to Vehicles when the wanted tab is disabled", () => {
    const tabs = flowTypeTabStates({ bikeCount: 0, pedsAvailable: true });
    expect(activeFlowTypeTabId(tabs, "bikes")).toBe("vehicles");
    expect(activeFlowTypeTabId(tabs, "peds")).toBe("peds");
    expect(activeFlowTypeTabId(tabs, "nope")).toBe("vehicles");
  });
});

describe("Bikes and Pedestrians rows", () => {
  it("lists the TMC Bikes types and toggles them like any Flow Type", () => {
    const onTypeToggle = vi.fn();
    const items = bikeTabItems({ bikeTypes: ["Bikes"], selectedTypes: ["Bikes", "Cars"], onTypeToggle });
    expect(items.map((item) => [item.label, item.checked])).toEqual([["Bikes", true]]);
    items[0].onChange(false);
    expect(onTypeToggle).toHaveBeenCalledWith("Bikes", false);
  });

  it("gives an ATR one separate Bikes count that waits for the Volume box", () => {
    const onAtrGroupsChange = vi.fn();
    const groups = [{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: true }];
    const [row] = bikeTabItems({
      atrView: true,
      atrBikeKeys: ["BIKE"],
      atrClassGroups: groups,
      atrVolumeOn: false,
      onAtrGroupsChange,
    });
    expect(row).toMatchObject({ label: "Bikes", checked: false, disabled: false });
    row.onChange(true);
    expect(onAtrGroupsChange).toHaveBeenCalledWith([
      { label: "Cars", classes: ["FHWA1", "FHWA2"], on: true },
      { label: "Bikes", classes: ["BIKE"], on: true },
    ]);
    expect(bikeTabItems({ atrView: true, atrBikeKeys: ["BIKE"], atrVolumeOn: true })[0].disabled).toBe(true);
    expect(bikeTabItems({ atrView: true, atrBikeKeys: [] })).toEqual([]);
  });

  it("offers one Peds box on a TMC study only", () => {
    const onPedsChange = vi.fn();
    const [row] = pedsTabItems({ pedsAvailable: true, pedsOn: false, onPedsChange });
    expect(row).toMatchObject({ label: "Peds", checked: false });
    row.onChange(true);
    expect(onPedsChange).toHaveBeenCalledWith(true);
    expect(pedsTabItems({ atrView: true, pedsAvailable: true })).toEqual([]);
    expect(pedsTabItems({ pedsAvailable: false })).toEqual([]);
  });
});

describe("ATR bike class keys", () => {
  it("keeps the bike column off the Vehicles tab and out of the combine dropdown", () => {
    const keys = ["FHWA1", "FHWA2", "FHWA13", "BIKE"];
    expect(atrVehicleClassKeys(keys)).toEqual(["FHWA1", "FHWA2", "FHWA13"]);
    expect(atrBikeClassKeys(keys)).toEqual(["BIKE"]);
    expect(atrBikeClassKeys(["FHWA1"])).toEqual([]);
    expect(ATR_COMBINE_LABELS).toEqual(["Cars", "Buses", "Duals", "HT", "TTST"]);
  });

  it("switches the separate bike count on and off without touching declared groups", () => {
    const cars = [{ label: "Cars", classes: ["FHWA2"], on: true }];
    const on = withAtrBikes(cars, ["BIKE"], true);
    expect(atrBikesOn(on)).toBe(true);
    expect(withAtrBikes(on, ["BIKE"], true)).toEqual(on);
    expect(withAtrBikes(on, ["BIKE"], false)).toEqual(cars);
    expect(atrBikesOn([{ label: "Bikes", classes: ["FHWA1"], on: true }])).toBe(false);
    expect(withAtrBikes(cars, [], true)).toEqual(cars);
  });

  it("saves the bike count with the layout", () => {
    expect(sanitizeAtrClassGroups([
      { label: "Cars", classes: ["FHWA2"], on: true },
      { label: "Bikes", classes: ["BIKE"], on: true },
    ])).toEqual([
      { label: "Cars", classes: ["FHWA2"], on: true },
      { label: "Bikes", classes: ["BIKE"], on: true },
    ]);
  });
});
