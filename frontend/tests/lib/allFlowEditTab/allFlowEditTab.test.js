// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EDIT_TAB_CLOSED,
  EDIT_TAB_DRAFT,
  EDIT_TAB_FOCUS,
  EDIT_TAB_INIT,
  EDIT_TAB_READY,
  EDIT_TAB_SAVE,
  EDIT_TAB_WINDOW_NAME,
  allFlowTabIsOpen,
  dropEditTabPayload,
  focusAllFlowEditTab,
  launchEditTabFromAllFlow,
  leaveAllFlowEditTab,
  peekEditTabPayload,
  postEditTab,
  readAllFlowEditTabContext,
  readAllFlowEditTabToken,
  requestEditTabSave,
  stopEditTabHost,
  subscribeEditTab,
} from "../../../src/lib/allFlowEditTab.js";

describe("readAllFlowEditTabToken", () => {
  it("reads the token on any host or path", () => {
    expect(readAllFlowEditTabToken("?btFlowEdit=1&token=ed-1")).toBe("ed-1");
    expect(readAllFlowEditTabToken("?btFlowCompare=1&token=fc-1")).toBeNull();
    expect(readAllFlowEditTabToken("")).toBeNull();
  });

  it("keeps the project so Close tab can open All Flow", () => {
    expect(readAllFlowEditTabContext("?btFlowEdit=1&token=ed-1&project=26-120066")).toEqual({
      token: "ed-1",
      projectId: "26-120066",
      atrStudy: false,
    });
    expect(readAllFlowEditTabContext("?btFlowEdit=1&token=ed-2&project=26-770145&atrStudy=1")).toEqual({
      token: "ed-2",
      projectId: "26-770145",
      atrStudy: true,
    });
  });
});

describe("launchEditTabFromAllFlow", () => {
  const original = globalThis.BroadcastChannel;

  afterEach(() => {
    globalThis.BroadcastChannel = original;
  });

  function installNamedBus() {
    const byName = new Map();
    class FakeChannel {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
        this.closed = false;
        if (!byName.has(name)) byName.set(name, []);
        byName.get(name).push(this);
      }
      postMessage(data) {
        for (const other of byName.get(this.name) || []) {
          if (other !== this && !other.closed && other.onmessage) other.onmessage({ data });
        }
      }
      close() {
        this.closed = true;
      }
    }
    globalThis.BroadcastChannel = FakeChannel;
  }

  it("opens the edit URL and applies Save changes live on more than one loc set", async () => {
    installNamedBus();
    const open = vi.fn();
    const onSave = vi.fn();
    const onClosed = vi.fn();
    const payload = { projectId: "26-120066", initialEdits: { a: 1 } };
    const { token, stop } = launchEditTabFromAllFlow(
      payload,
      { onSave, onClosed },
      { open, href: "https://app.example.com/bt/?btFlowCompare=1&token=fc-1#x" },
    );
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toBe(
      `https://app.example.com/bt/?btFlowEdit=1&token=${token}&project=26-120066`,
    );
    expect(open.mock.calls[0][1]).toBe(EDIT_TAB_WINDOW_NAME);
    expect(peekEditTabPayload(token)).toEqual(payload);

    const fromChild = [];
    const unsub = subscribeEditTab(token, (msg) => fromChild.push(msg));
    postEditTab(token, { type: EDIT_TAB_READY });
    await Promise.resolve();
    expect(fromChild.find((msg) => msg.type === EDIT_TAB_INIT)).toEqual({ type: EDIT_TAB_INIT, payload });

    postEditTab(token, {
      type: EDIT_TAB_SAVE,
      draft: { loc: "001", value: 9 },
      importMatches: [],
    });
    postEditTab(token, {
      type: EDIT_TAB_SAVE,
      draft: { loc: "014", value: 21 },
      importMatches: [],
    });
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[0][0]).toEqual({ loc: "001", value: 9 });
    expect(onSave.mock.calls[1][0]).toEqual({ loc: "014", value: 21 });

    postEditTab(token, { type: EDIT_TAB_CLOSED });
    expect(onClosed).toHaveBeenCalledTimes(1);
    unsub();
    stop();
    dropEditTabPayload(token);
    stopEditTabHost(token);
  });

  it("applies typed draft counts before Save changes on more than one loc set", () => {
    installNamedBus();
    const onSave = vi.fn();
    const onDraft = vi.fn();
    const { token, stop } = launchEditTabFromAllFlow(
      { projectId: "26-120066" },
      { onSave, onDraft },
      { open: vi.fn(), href: "https://app.example.com/bt/" },
    );
    postEditTab(token, {
      type: EDIT_TAB_DRAFT,
      draft: { loc: "001", value: 40 },
      importMatches: [],
    });
    postEditTab(token, {
      type: EDIT_TAB_DRAFT,
      draft: { loc: "a001", value: 55 },
      importMatches: [],
    });
    expect(onDraft).toHaveBeenCalledTimes(2);
    expect(onDraft.mock.calls[0][0]).toEqual({ loc: "001", value: 40 });
    expect(onDraft.mock.calls[1][0]).toEqual({ loc: "a001", value: 55 });
    expect(onSave).not.toHaveBeenCalled();
    stop();
    dropEditTabPayload(token);
    stopEditTabHost(token);
  });

  it("can ask the edit tab to focus", () => {
    installNamedBus();
    const fromChild = [];
    const { token, stop } = launchEditTabFromAllFlow({}, {}, { open: vi.fn(), href: "http://localhost:5173/" });
    const unsub = subscribeEditTab(token, (msg) => fromChild.push(msg));
    postEditTab(token, { type: EDIT_TAB_FOCUS });
    expect(fromChild).toEqual([{ type: EDIT_TAB_FOCUS }]);
    unsub();
    stop();
    dropEditTabPayload(token);
  });

  it("switches to the named Edit data window from an Edit data click", () => {
    const opened = { closed: false, focus: vi.fn() };
    const open = vi.fn(() => opened);
    launchEditTabFromAllFlow({}, {}, { open, href: "http://localhost:5173/" });
    expect(focusAllFlowEditTab({ open })).toBe(true);
    expect(open).toHaveBeenCalledWith("", EDIT_TAB_WINDOW_NAME);
    expect(opened.focus).toHaveBeenCalledTimes(1);
  });

  it("opens a new Edit data tab even if this All Flow tab used to be the edit tab", () => {
    const tmcWin = { name: EDIT_TAB_WINDOW_NAME };
    const tmcOpen = vi.fn();
    const tmc = launchEditTabFromAllFlow(
      { projectId: "26-120066" },
      {},
      { open: tmcOpen, href: "http://localhost/", window: tmcWin },
    );
    expect(tmcWin.name).toBe("");
    expect(tmcOpen).toHaveBeenCalledWith(expect.stringContaining("project=26-120066"), EDIT_TAB_WINDOW_NAME);
    tmc.stop();

    const atrWin = { name: EDIT_TAB_WINDOW_NAME };
    const atrOpen = vi.fn();
    const atr = launchEditTabFromAllFlow(
      { projectId: "26-770145", atrStudy: true },
      {},
      { open: atrOpen, href: "http://localhost/", window: atrWin },
    );
    expect(atrWin.name).toBe("");
    expect(atrOpen).toHaveBeenCalledWith(expect.stringContaining("project=26-770145"), EDIT_TAB_WINDOW_NAME);
    expect(focusAllFlowEditTab({ open: () => atrWin, window: atrWin })).toBe(false);
    atr.stop();
  });

  it("acks Save changes so the edit tab can show saved or failed", async () => {
    installNamedBus();
    const onSave = vi.fn();
    const { token, stop } = launchEditTabFromAllFlow(
      {},
      { onSave },
      { open: vi.fn(), href: "http://localhost:5173/" },
    );
    await requestEditTabSave(token, { loc: "001", value: 9 }, [], { waitMs: 200 });
    await requestEditTabSave(token, { loc: "014", value: 21 }, [], { waitMs: 200 });
    expect(onSave).toHaveBeenCalledTimes(2);
    onSave.mockImplementation(() => {
      throw new Error("offline");
    });
    await expect(requestEditTabSave(token, { loc: "001", value: 1 }, [], { waitMs: 200 })).rejects.toThrow();
    stop();
    dropEditTabPayload(token);
    stopEditTabHost(token);
  });

  it("puts an ATR project on the edit URL", () => {
    const open = vi.fn();
    launchEditTabFromAllFlow(
      { projectId: "26-770145", atrStudy: true },
      {},
      { open, href: "http://localhost:5173/" },
    );
    const url = new URL(open.mock.calls[0][0]);
    expect(url.searchParams.get("btFlowEdit")).toBe("1");
    expect(url.searchParams.get("project")).toBe("26-770145");
    expect(url.searchParams.get("atrStudy")).toBe("1");
    expect(url.searchParams.get("token")).toBeTruthy();
  });

  it("answers a ping while All Flow is still open, on more than one project", async () => {
    installNamedBus();
    const tmc = launchEditTabFromAllFlow(
      { projectId: "26-120066" },
      {},
      { open: vi.fn(), href: "http://localhost/" },
    );
    const atr = launchEditTabFromAllFlow(
      { projectId: "26-770145", atrStudy: true },
      {},
      { open: vi.fn(), href: "http://localhost/" },
    );
    await expect(allFlowTabIsOpen(tmc.token, 200)).resolves.toBe(true);
    await expect(allFlowTabIsOpen(atr.token, 200)).resolves.toBe(true);
    tmc.stop();
    atr.stop();
    stopEditTabHost(tmc.token);
    stopEditTabHost(atr.token);
    await expect(allFlowTabIsOpen(tmc.token, 50)).resolves.toBe(false);
  });
});

describe("leaveAllFlowEditTab", () => {
  it("closes the tab when All Flow is open", async () => {
    const close = vi.fn();
    const goAllFlow = vi.fn();
    const later = vi.fn();
    const outcome = await leaveAllFlowEditTab(
      "ed-1",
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
    await leaveAllFlowEditTab(
      "ed-1",
      { projectId: "26-120066" },
      { isOpen: async () => true, close: () => {}, goAllFlow, later, allFlowHref, href: "http://localhost/bt/" },
    );
    expect(goAllFlow).toHaveBeenCalledWith("all-flow:26-120066");
  });

  it("shows All Flow for that project when All Flow is not open, on more than one loc set", async () => {
    const close = vi.fn();
    const goAllFlow = vi.fn();
    const allFlowHref = vi.fn((data) => `all-flow:${data.projectId}:${data.atrStudy ? "atr" : "tmc"}`);
    const tmc = await leaveAllFlowEditTab(
      "ed-1",
      { projectId: "26-120066" },
      { isOpen: async () => false, close, goAllFlow, later: vi.fn(), allFlowHref, href: "http://localhost/" },
    );
    const atr = await leaveAllFlowEditTab(
      "ed-2",
      { projectId: "26-770145", atrStudy: true },
      { isOpen: async () => false, close, goAllFlow, later: vi.fn(), allFlowHref, href: "http://localhost/" },
    );
    expect(tmc).toBe("home");
    expect(atr).toBe("home");
    expect(close).not.toHaveBeenCalled();
    expect(allFlowHref).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "26-120066", loadAllLocations: true, atrStudy: false }),
      "http://localhost/",
    );
    expect(allFlowHref).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "26-770145", loadAllLocations: false, atrStudy: true }),
      "http://localhost/",
    );
    expect(goAllFlow.mock.calls.map((call) => call[0])).toEqual([
      "all-flow:26-120066:tmc",
      "all-flow:26-770145:atr",
    ]);
  });

  it("drops the edit window name before this tab becomes All Flow", async () => {
    const tmcWin = { name: EDIT_TAB_WINDOW_NAME };
    const atrWin = { name: EDIT_TAB_WINDOW_NAME };
    await leaveAllFlowEditTab(
      "ed-1",
      { projectId: "26-120066" },
      {
        isOpen: async () => false,
        close: vi.fn(),
        goAllFlow: vi.fn(),
        later: vi.fn(),
        allFlowHref: () => "all-flow-tmc",
        href: "http://localhost/",
        window: tmcWin,
      },
    );
    await leaveAllFlowEditTab(
      "ed-2",
      { projectId: "26-770145", atrStudy: true },
      {
        isOpen: async () => false,
        close: vi.fn(),
        goAllFlow: vi.fn(),
        later: vi.fn(),
        allFlowHref: () => "all-flow-atr",
        href: "http://localhost/",
        window: atrWin,
      },
    );
    expect(tmcWin.name).toBe("");
    expect(atrWin.name).toBe("");
  });
});
