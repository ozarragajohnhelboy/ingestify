// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ingestifyHomeUrl,
  ingestifyTabIsOpen,
  leaveAllFlowTab,
  startIngestifyTabResponder,
} from "../../../src/lib/ingestifyTabs.js";

describe("ingestifyHomeUrl", () => {
  it("drops the All Flow query and hash on any host or path", () => {
    expect(ingestifyHomeUrl("https://app.example.com/?flowCompare=1&token=abc#x")).toBe("https://app.example.com/");
    expect(ingestifyHomeUrl("http://localhost:5173/bt/?flowCompare=1")).toBe("http://localhost:5173/bt/");
  });
});

describe("leaveAllFlowTab", () => {
  it("closes the tab when an Ingestify tab is open", async () => {
    const close = vi.fn();
    const goHome = vi.fn();
    const later = vi.fn();
    const outcome = await leaveAllFlowTab({ isOpen: async () => true, close, goHome, later });
    expect(outcome).toBe("closed");
    expect(close).toHaveBeenCalledTimes(1);
    expect(goHome).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledTimes(1);
  });

  it("falls back to Ingestify when the browser keeps a tab it was asked to close", async () => {
    const goHome = vi.fn();
    const later = vi.fn((run) => run());
    await leaveAllFlowTab({ isOpen: async () => true, close: () => {}, goHome, later });
    expect(goHome).toHaveBeenCalledTimes(1);
  });

  it("shows Ingestify in this tab when no Ingestify tab is open", async () => {
    const close = vi.fn();
    const goHome = vi.fn();
    const outcome = await leaveAllFlowTab({ isOpen: async () => false, close, goHome, later: vi.fn() });
    expect(outcome).toBe("home");
    expect(close).not.toHaveBeenCalled();
    expect(goHome).toHaveBeenCalledTimes(1);
    expect(goHome.mock.calls[0][0]).toBe(ingestifyHomeUrl());
  });
});

describe("ingestifyTabIsOpen", () => {
  const original = globalThis.BroadcastChannel;

  afterEach(() => {
    globalThis.BroadcastChannel = original;
    vi.useRealTimers();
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
  }

  it("is true when an Ingestify tab answers", async () => {
    installBus();
    const stop = startIngestifyTabResponder();
    await expect(ingestifyTabIsOpen(200)).resolves.toBe(true);
    stop();
  });

  it("is false when nobody answers before the wait ends", async () => {
    installBus();
    vi.useFakeTimers();
    const pending = ingestifyTabIsOpen(200);
    await vi.advanceTimersByTimeAsync(250);
    await expect(pending).resolves.toBe(false);
  });

  it("is false when the browser has no BroadcastChannel", async () => {
    globalThis.BroadcastChannel = undefined;
    await expect(ingestifyTabIsOpen(50)).resolves.toBe(false);
    expect(startIngestifyTabResponder()()).toBeUndefined();
  });
});
