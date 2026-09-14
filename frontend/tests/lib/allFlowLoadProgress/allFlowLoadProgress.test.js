import { describe, expect, it } from "vitest";
import {
  ALL_FLOW_LOAD_STAGES,
  allFlowLoadStageMeta,
  clampAllFlowLoadPercent,
  nextAllFlowLoadStage,
  tickAllFlowLoadPercent,
} from "@/lib/allFlowLoadProgress.js";

describe("allFlowLoadProgress", () => {
  it("clamps percent into 0–100", () => {
    expect(clampAllFlowLoadPercent(-4)).toBe(0);
    expect(clampAllFlowLoadPercent(40)).toBe(40);
    expect(clampAllFlowLoadPercent(140)).toBe(100);
    expect(clampAllFlowLoadPercent(null)).toBe(0);
  });

  it("returns files stage for unknown keys", () => {
    expect(allFlowLoadStageMeta("nope")).toEqual(ALL_FLOW_LOAD_STAGES.files);
    expect(allFlowLoadStageMeta("layout").label).toMatch(/layout/i);
  });

  it("ticks toward the stage cap without crossing it", () => {
    let pct = 12;
    for (let i = 0; i < 40; i++) pct = tickAllFlowLoadPercent(pct, 52);
    expect(pct).toBeLessThanOrEqual(52);
    expect(pct).toBeGreaterThan(12);
    expect(tickAllFlowLoadPercent(52, 52)).toBe(52);
  });

  it("does not move the load overlay backwards after ready", () => {
    expect(nextAllFlowLoadStage("ready", "layout")).toBe("ready");
    expect(nextAllFlowLoadStage("ready", "files")).toBe("ready");
    expect(nextAllFlowLoadStage("layout", "files")).toBe("layout");
    expect(nextAllFlowLoadStage("files", "layout")).toBe("layout");
    expect(nextAllFlowLoadStage("layout", "ready")).toBe("ready");
  });
});
