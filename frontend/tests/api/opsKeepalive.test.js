// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/client.js", () => ({
  api: { get: vi.fn(), put: vi.fn(), post: vi.fn() },
}));

import { saveAllFlowState } from "@/api/ops.js";

describe("saveAllFlowState keepalive", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports a failed unload save instead of success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500 })));
    const saved = await saveAllFlowState("P-1", { pins: [] }, { keepalive: true });
    expect(saved).toEqual({ ok: false });
  });

  it("reports a network failure on unload instead of success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const saved = await saveAllFlowState("P-1", { pins: [] }, { keepalive: true });
    expect(saved).toEqual({ ok: false });
  });

  it("reports success only when the unload request is accepted", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200 })));
    const saved = await saveAllFlowState("P-1", { pins: [] }, { keepalive: true });
    expect(saved).toEqual({ ok: true });
  });
});
