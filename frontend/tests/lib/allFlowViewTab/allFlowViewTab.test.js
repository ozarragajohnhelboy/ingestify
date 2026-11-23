// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALL_FLOW_VIEW_WINDOW_NAMES,
  allFlowStartViewMode,
  allFlowViewHostIsOpen,
  focusAllFlowViewTab,
  launchAllFlowViewTab,
  leaveAllFlowViewTab,
  readAllFlowViewMode,
  releaseAllFlowViewWindowName,
  sanitizeAllFlowViewMode,
  startAllFlowViewHostResponder,
} from "../../../src/lib/allFlowViewTab.js";

describe("readAllFlowViewMode", () => {
  it("reads the canvas on an All Flow URL and ignores other tabs", () => {
    expect(readAllFlowViewMode("?btFlowCompare=1&token=t&btFlowView=global")).toBe("global");
    expect(readAllFlowViewMode("?btFlowCompare=1&token=t&btFlowView=map")).toBe("map");
    expect(readAllFlowViewMode("?btFlowCompare=1&token=t&btFlowView=legs")).toBe("legs");
    expect(readAllFlowViewMode("?btFlowCompare=1&token=t")).toBe("");
    expect(readAllFlowViewMode("?btFlowEdit=1&token=ed-1&btFlowView=map")).toBe("");
    expect(readAllFlowViewMode("")).toBe("");
  });
});

describe("sanitizeAllFlowViewMode", () => {
  it("keeps only Global, Map, and Grid canvases", () => {
    expect(sanitizeAllFlowViewMode("global")).toBe("global");
    expect(sanitizeAllFlowViewMode("map")).toBe("map");
    expect(sanitizeAllFlowViewMode("legs")).toBe("legs");
    expect(sanitizeAllFlowViewMode("grid")).toBe("");
    expect(allFlowStartViewMode("")).toBe("global");
    expect(allFlowStartViewMode("map")).toBe("map");
    expect(allFlowStartViewMode("nope")).toBe("global");
  });
});

describe("launchAllFlowViewTab", () => {
  it("opens a named window per view on more than one loc set", () => {
    const open = vi.fn(() => null);
    const href = "http://localhost/";
    const allFlowHref = (data) => `http://localhost/?btFlowCompare=1&token=${data.projectId}`;
    expect(launchAllFlowViewTab("global", { projectId: "26-010051" }, { open, href, allFlowHref })).toBe(true);
    expect(launchAllFlowViewTab("map", { projectId: "26-430168" }, { open, href, allFlowHref })).toBe(true);
    expect(launchAllFlowViewTab(
      "legs",
      { projectId: "26-770145", atrStudy: true },
      { open, href, allFlowHref },
    )).toBe(true);

    const named = (name) => open.mock.calls.find((call) => call[1] === name && String(call[0]).startsWith("http"));
    const [globalUrl, globalName] = named(ALL_FLOW_VIEW_WINDOW_NAMES.global);
    const [mapUrl, mapName] = named(ALL_FLOW_VIEW_WINDOW_NAMES.map);
    const [gridUrl, gridName] = named(ALL_FLOW_VIEW_WINDOW_NAMES.legs);
    expect(new URL(globalUrl).searchParams.get("btFlowView")).toBe("global");
    expect(new URL(globalUrl).searchParams.get("project")).toBe("26-010051");
    expect(globalName).toBe("allFlowViewGlobal");
    expect(new URL(mapUrl).searchParams.get("btFlowView")).toBe("map");
    expect(new URL(mapUrl).searchParams.get("project")).toBe("26-430168");
    expect(mapName).toBe("allFlowViewMap");
    expect(new URL(gridUrl).searchParams.get("btFlowView")).toBe("legs");
    expect(new URL(gridUrl).searchParams.get("atrStudy")).toBe("1");
    expect(gridName).toBe("allFlowViewGrid");
  });

  it("focuses the named view tab that is already open", () => {
    const opened = {
      closed: false,
      location: { search: "?btFlowView=map" },
      focus: vi.fn(),
    };
    const open = vi.fn(() => opened);
    expect(launchAllFlowViewTab(
      "map",
      { projectId: "26-010051" },
      { open, href: "http://localhost/", allFlowHref: () => "http://localhost/?btFlowCompare=1&token=t" },
    )).toBe(true);
    expect(open).toHaveBeenCalledWith("", ALL_FLOW_VIEW_WINDOW_NAMES.map);
    expect(opened.focus).toHaveBeenCalledTimes(1);
    expect(open.mock.calls.some((call) => String(call[0]).includes("btFlowView="))).toBe(false);
  });

  it("opens a new view tab even if this All Flow tab used to be that view", () => {
    const tmcWin = { name: ALL_FLOW_VIEW_WINDOW_NAMES.global };
    const tmcOpen = vi.fn(() => null);
    launchAllFlowViewTab(
      "global",
      { projectId: "26-120066" },
      { open: tmcOpen, href: "http://localhost/", window: tmcWin, allFlowHref: () => "http://localhost/?btFlowCompare=1&token=t" },
    );
    expect(tmcWin.name).toBe("");
    expect(tmcOpen).toHaveBeenCalledWith(expect.stringContaining("project=26-120066"), ALL_FLOW_VIEW_WINDOW_NAMES.global);

    const atrWin = { name: ALL_FLOW_VIEW_WINDOW_NAMES.legs };
    const atrOpen = vi.fn(() => null);
    launchAllFlowViewTab(
      "legs",
      { projectId: "26-770145", atrStudy: true },
      { open: atrOpen, href: "http://localhost/", window: atrWin, allFlowHref: () => "http://localhost/?btFlowCompare=1&token=t" },
    );
    expect(atrWin.name).toBe("");
    expect(focusAllFlowViewTab("legs", { open: () => atrWin, window: atrWin })).toBe(false);
  });
});

describe("leaveAllFlowViewTab", () => {
  it("closes the tab when host All Flow is open", async () => {
    const close = vi.fn();
    const goAllFlow = vi.fn();
    const later = vi.fn();
    const outcome = await leaveAllFlowViewTab(
      { projectId: "26-120066" },
      { isOpen: async () => true, close, goAllFlow, later, allFlowHref: vi.fn(), href: "http://localhost/" },
    );
    expect(outcome).toBe("closed");
    expect(close).toHaveBeenCalledTimes(1);
    expect(goAllFlow).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledTimes(1);
  });

  it("falls back to All Flow when the browser keeps a tab it was asked to close", async () => {
    const goAllFlow = vi.fn();
    const later = vi.fn((run) => run());
    const allFlowHref = vi.fn((data) => `all-flow:${data.projectId}`);
    await leaveAllFlowViewTab(
      { projectId: "26-120066" },
      { isOpen: async () => true, close: () => {}, goAllFlow, later, allFlowHref, href: "http://localhost/bt/" },
    );
    expect(goAllFlow).toHaveBeenCalledWith("all-flow:26-120066");
  });

  it("shows All Flow for that project when the host is gone, on more than one loc set", async () => {
    const close = vi.fn();
    const goAllFlow = vi.fn();
    const allFlowHref = vi.fn((data) => `all-flow:${data.projectId}:${data.atrStudy ? "atr" : "tmc"}`);
    const tmc = await leaveAllFlowViewTab(
      { projectId: "26-120066" },
      { isOpen: async () => false, close, goAllFlow, later: vi.fn(), allFlowHref, href: "http://localhost/" },
    );
    const atr = await leaveAllFlowViewTab(
      { projectId: "26-770145", atrStudy: true },
      { isOpen: async () => false, close, goAllFlow, later: vi.fn(), allFlowHref, href: "http://localhost/" },
    );
    expect(tmc).toBe("home");
    expect(atr).toBe("home");
    expect(close).not.toHaveBeenCalled();
    expect(goAllFlow).toHaveBeenCalledWith("all-flow:26-120066:tmc");
    expect(goAllFlow).toHaveBeenCalledWith("all-flow:26-770145:atr");
  });

  it("drops the named window so a later Open in new tab does not reuse this tab", async () => {
    const win = { name: ALL_FLOW_VIEW_WINDOW_NAMES.map };
    await leaveAllFlowViewTab(
      { projectId: "26-010051" },
      {
        isOpen: async () => false,
        close: vi.fn(),
        goAllFlow: vi.fn(),
        later: vi.fn(),
        allFlowHref: () => "all-flow",
        href: "http://localhost/",
        window: win,
      },
    );
    expect(win.name).toBe("");
    releaseAllFlowViewWindowName({ window: { name: "other" } });
  });
});

describe("allFlowViewHostIsOpen", () => {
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

  it("is true when a host All Flow tab answers", async () => {
    installBus();
    const stop = startAllFlowViewHostResponder();
    await expect(allFlowViewHostIsOpen(200)).resolves.toBe(true);
    stop();
  });

  it("is false when nobody answers before the wait ends", async () => {
    installBus();
    vi.useFakeTimers();
    const pending = allFlowViewHostIsOpen(200);
    await vi.advanceTimersByTimeAsync(250);
    await expect(pending).resolves.toBe(false);
  });

  it("is false when the browser has no BroadcastChannel", async () => {
    globalThis.BroadcastChannel = undefined;
    await expect(allFlowViewHostIsOpen(50)).resolves.toBe(false);
    expect(startAllFlowViewHostResponder()()).toBeUndefined();
  });
});
