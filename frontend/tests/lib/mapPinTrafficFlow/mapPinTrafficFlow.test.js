import { describe, expect, it } from "vitest";
import {
  EMPTY_TRAFFIC_FLOW_OPEN,
  nextTrafficFlowOpen,
} from "@/lib/mapPinTrafficFlow.js";

describe("nextTrafficFlowOpen", () => {
  it("opens a hover preview on more than one loc pin and closes when that pin is left", () => {
    const a = nextTrafficFlowOpen(EMPTY_TRAFFIC_FLOW_OPEN, { type: "hover", pinId: "pin-001" });
    expect(a).toEqual({ pinId: "pin-001", sticky: false });
    const b = nextTrafficFlowOpen(a, { type: "hover", pinId: "pin-014" });
    expect(b).toEqual({ pinId: "pin-014", sticky: false });
    expect(nextTrafficFlowOpen(b, { type: "leave", pinId: "pin-014" })).toEqual(EMPTY_TRAFFIC_FLOW_OPEN);
    expect(nextTrafficFlowOpen(a, { type: "leave", pinId: "pin-014" })).toEqual(a);
  });

  it("keeps a right-clicked pin open until Close, including ATR stations", () => {
    const open = nextTrafficFlowOpen(EMPTY_TRAFFIC_FLOW_OPEN, { type: "sticky", pinId: "pin-a001" });
    expect(open).toEqual({ pinId: "pin-a001", sticky: true });
    expect(nextTrafficFlowOpen(open, { type: "leave", pinId: "pin-a001" })).toEqual(open);
    expect(nextTrafficFlowOpen(open, { type: "hover", pinId: "pin-a003" })).toEqual(open);
    expect(nextTrafficFlowOpen(open, { type: "close" })).toEqual(EMPTY_TRAFFIC_FLOW_OPEN);
  });

  it("lets a later right-click replace a sticky TMC card", () => {
    const first = nextTrafficFlowOpen(EMPTY_TRAFFIC_FLOW_OPEN, { type: "sticky", pinId: "pin-003" });
    expect(nextTrafficFlowOpen(first, { type: "sticky", pinId: "pin-007" })).toEqual({
      pinId: "pin-007",
      sticky: true,
    });
  });
});
