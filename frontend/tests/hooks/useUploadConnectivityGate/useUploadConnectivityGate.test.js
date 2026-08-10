import { describe, expect, it } from "vitest";
import { INITIAL_STATE, networkGateReducer } from "@/hooks/useUploadConnectivityGate.js";

describe("networkGateReducer", () => {
  it("mark_interruption atomically blocks upload", () => {
    const next = networkGateReducer(INITIAL_STATE, { type: "mark_interruption" });
    expect(next).toEqual({
      interruptionActive: true,
      connectivityOk: false,
      consecutiveSuccesses: 0,
    });
  });

  it("clear_interruption resets to initial state", () => {
    const interrupted = networkGateReducer(INITIAL_STATE, { type: "mark_interruption" });
    expect(networkGateReducer(interrupted, { type: "clear_interruption" })).toEqual(INITIAL_STATE);
  });

  it("requires two consecutive successes before reconnect is allowed", () => {
    let state = networkGateReducer(INITIAL_STATE, { type: "mark_interruption" });
    state = networkGateReducer(state, { type: "connectivity_result", ok: true });
    expect(state.connectivityOk).toBe(false);
    expect(state.consecutiveSuccesses).toBe(1);
    state = networkGateReducer(state, { type: "connectivity_result", ok: true });
    expect(state.connectivityOk).toBe(true);
    expect(state.consecutiveSuccesses).toBe(2);
  });

  it("failed probe resets consecutive success count", () => {
    let state = networkGateReducer(INITIAL_STATE, { type: "mark_interruption" });
    state = networkGateReducer(state, { type: "connectivity_result", ok: true });
    state = networkGateReducer(state, { type: "connectivity_result", ok: false });
    expect(state.connectivityOk).toBe(false);
    expect(state.consecutiveSuccesses).toBe(0);
  });

  it("ignores connectivity_result when interruption is not active", () => {
    const next = networkGateReducer(INITIAL_STATE, { type: "connectivity_result", ok: false });
    expect(next).toBe(INITIAL_STATE);
  });
});
