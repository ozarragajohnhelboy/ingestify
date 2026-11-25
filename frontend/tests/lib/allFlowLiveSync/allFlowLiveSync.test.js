import { afterEach, describe, expect, it, vi } from "vitest";
import {
  allFlowLiveFingerprint,
  allFlowLivePinsFingerprint,
  newAllFlowLiveTabId,
  publishAllFlowLive,
  requestAllFlowLive,
  subscribeAllFlowLive,
} from "../../../src/lib/allFlowLiveSync.js";

describe("allFlowLiveSync", () => {
  const original = globalThis.BroadcastChannel;

  afterEach(() => {
    globalThis.BroadcastChannel = original;
  });

  function installBus() {
    const channels = [];
    class FakeChannel {
      constructor() {
        this.onmessage = null;
        this.closed = false;
        channels.push(this);
      }
      postMessage(data) {
        for (const other of channels) {
          if (other !== this && !other.closed && other.onmessage) other.onmessage({ data });
        }
      }
      close() {
        this.closed = true;
      }
    }
    globalThis.BroadcastChannel = FakeChannel;
    return channels;
  }

  it("delivers pin state to another tab of the same project and ignores other projects", () => {
    installBus();
    const tmc = vi.fn();
    const atr = vi.fn();
    const stopTmc = subscribeAllFlowLive("26-450017", tmc, { senderId: "tab-b" });
    const stopAtr = subscribeAllFlowLive("26-770145", atr, { senderId: "tab-c" });
    publishAllFlowLive("26-450017", { pins: [{ pin_key: "001" }] }, { senderId: "tab-a" });
    publishAllFlowLive("26-770145", { pins: [{ pin_key: "a001" }] }, { senderId: "tab-a" });
    expect(tmc).toHaveBeenCalledTimes(1);
    expect(tmc.mock.calls[0][0].pins[0].pin_key).toBe("001");
    expect(atr).toHaveBeenCalledTimes(1);
    expect(atr.mock.calls[0][0].pins[0].pin_key).toBe("a001");
    stopTmc();
    stopAtr();
  });

  it("does not echo the sender tab", () => {
    installBus();
    const onState = vi.fn();
    const id = newAllFlowLiveTabId();
    const stop = subscribeAllFlowLive("26-450017", onState, { senderId: id });
    publishAllFlowLive("26-450017", { pins: [{ pin_key: "015" }] }, { senderId: id });
    expect(onState).not.toHaveBeenCalled();
    stop();
  });

  it("asks another tab of the same project to republish, and ignores other projects", () => {
    installBus();
    const tmc = vi.fn();
    const atr = vi.fn();
    const stopTmc = subscribeAllFlowLive("26-450017", vi.fn(), { senderId: "host-tmc", onRequest: tmc });
    const stopAtr = subscribeAllFlowLive("26-770145", vi.fn(), { senderId: "host-atr", onRequest: atr });
    requestAllFlowLive("26-450017", { senderId: "view-tmc" });
    requestAllFlowLive("26-770145", { senderId: "view-atr" });
    expect(tmc).toHaveBeenCalledTimes(1);
    expect(atr).toHaveBeenCalledTimes(1);
    stopTmc();
    stopAtr();
  });

  it("fingerprints overlay project ids, tools, and pin keys on more than one loc set", () => {
    const tmc = {
      pins: [
        { pin_key: "015", lat: 29.9, lng: -95.1 },
        { pin_key: "016", lat: 29.91, lng: -95.11 },
      ],
      ui: {
        tmc_data_project_id: "26-450017",
        atr_data_project_id: "26-770145",
        atr_view: true,
        selected_types: ["Cars"],
        from_min: 360,
        to_min: 540,
        active_periods: ["AM"],
      },
    };
    const atr = {
      pins: [
        { pin_key: "a001", lat: 30.1, lng: -95.2 },
        { pin_key: "a002", lat: 30.11, lng: -95.21 },
      ],
      ui: {
        tmc_data_project_id: "26-450099",
        atr_data_project_id: "26-770199",
        atr_view: false,
        selected_types: ["Trucks"],
        from_min: 420,
        to_min: 600,
        active_periods: ["MD"],
      },
    };
    expect(allFlowLiveFingerprint(tmc)).toBe(allFlowLiveFingerprint({ ...tmc, ui: { ...tmc.ui } }));
    expect(allFlowLiveFingerprint(tmc)).not.toBe(allFlowLiveFingerprint(atr));
    expect(allFlowLiveFingerprint(tmc)).not.toBe(
      allFlowLiveFingerprint({ ...tmc, ui: { ...tmc.ui, atr_view: false } }),
    );
    expect(allFlowLiveFingerprint(tmc)).not.toBe(
      allFlowLiveFingerprint({ ...tmc, ui: { ...tmc.ui, selected_pin_keys: ["015", "016"] } }),
    );
    expect(allFlowLiveFingerprint(tmc)).not.toBe(
      allFlowLiveFingerprint({
        ...tmc,
        ui: { ...tmc.ui, corridor_overrides: { removed: ["015|016"] } },
      }),
    );
    expect(allFlowLiveFingerprint(tmc)).not.toBe(
      allFlowLiveFingerprint({
        ...tmc,
        ui: { ...tmc.ui, global_view_layout: { "015": { row: 1, col: 1 } } },
      }),
    );
    expect(allFlowLiveFingerprint(tmc)).not.toBe(
      allFlowLiveFingerprint({
        ...tmc,
        iterate_adj_by_pair_key: { "015|016": { EB: { "420": { a: "1" } } } },
      }),
    );
    expect(allFlowLivePinsFingerprint(tmc.pins)).toBe(allFlowLivePinsFingerprint([...tmc.pins].reverse()));
    expect(allFlowLivePinsFingerprint(tmc.pins)).not.toBe(allFlowLivePinsFingerprint(atr.pins));
    expect(allFlowLivePinsFingerprint(tmc.pins)).not.toBe(
      allFlowLivePinsFingerprint(tmc.pins.map((pin) => ({ ...pin, display_name: "Main St" }))),
    );
    expect(allFlowLiveFingerprint(atr)).not.toBe(
      allFlowLiveFingerprint({ ...atr, ui: { ...atr.ui, selected_pin_keys: ["a001"] } }),
    );
    expect(allFlowLiveFingerprint(tmc)).not.toBe(
      allFlowLiveFingerprint({
        ...tmc,
        ui: {
          ...tmc.ui,
          time_ranges_by_study: { tmc: { periodRangeOverrides: { AM: { from: 420, to: 585 } } } },
        },
      }),
    );
    expect(allFlowLiveFingerprint(atr)).not.toBe(
      allFlowLiveFingerprint({
        ...atr,
        ui: {
          ...atr.ui,
          time_ranges_by_study: { atr: { periodRangeOverrides: { PM: { from: 840, to: 1125 } } } },
        },
      }),
    );
    expect(allFlowLiveFingerprint(tmc)).not.toBe(
      allFlowLiveFingerprint({
        ...tmc,
        ui: { ...tmc.ui, atr_class_groups: [{ label: "Cars", classes: ["FHWA1"], on: false }] },
      }),
    );
    expect(allFlowLiveFingerprint(tmc)).not.toBe(
      allFlowLiveFingerprint({ ...tmc, ui: { ...tmc.ui, peds_on: true } }),
    );
    expect(allFlowLiveFingerprint(tmc)).not.toBe(
      allFlowLiveFingerprint({ ...tmc, ui: { ...tmc.ui, active_periods: ["PM"] } }),
    );
  });
});
