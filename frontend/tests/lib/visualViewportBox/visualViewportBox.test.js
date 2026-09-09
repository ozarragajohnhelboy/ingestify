import { describe, expect, it } from "vitest";
import {
  lockDocumentOverflow,
  readVisualViewportBox,
  subscribeVisualViewport,
  visualViewportFillStyle,
  visualViewportModalStyle,
} from "@/lib/visualViewportBox.js";

function createWin({
  innerWidth = 1280,
  innerHeight = 720,
  vvWidth,
  vvHeight,
  offsetTop = 0,
  offsetLeft = 0,
  scale = 1,
  withVisualViewport = true,
} = {}) {
  const listeners = new Map();
  const on = (target) => ({
    addEventListener(type, fn) {
      const key = `${target}:${type}`;
      listeners.set(key, [...(listeners.get(key) || []), fn]);
    },
    removeEventListener(type, fn) {
      const key = `${target}:${type}`;
      listeners.set(key, (listeners.get(key) || []).filter((f) => f !== fn));
    },
    emit(type) {
      (listeners.get(`${target}:${type}`) || []).forEach((fn) => fn());
    },
  });

  const rafQueue = [];
  const win = {
    innerWidth,
    innerHeight,
    ...on("win"),
    requestAnimationFrame(cb) {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    cancelAnimationFrame(id) {
      rafQueue[id - 1] = null;
    },
    flushRaf() {
      const batch = rafQueue.splice(0, rafQueue.length);
      batch.forEach((cb) => cb?.());
    },
    emitWin(type) {
      this.emit(type);
    },
  };

  if (withVisualViewport) {
    win.visualViewport = {
      width: vvWidth ?? innerWidth,
      height: vvHeight ?? innerHeight,
      offsetTop,
      offsetLeft,
      scale,
      ...on("vv"),
    };
    win.emitVv = (type) => win.visualViewport.emit(type);
  }

  return win;
}

describe("readVisualViewportBox", () => {
  it("prefers visualViewport size at 100% zoom and ignores pinch offsets", () => {
    const win = createWin({
      innerWidth: 1920,
      innerHeight: 1080,
      vvWidth: 1280,
      vvHeight: 640,
      offsetTop: 12,
      offsetLeft: 4,
    });
    expect(readVisualViewportBox(win)).toEqual({
      width: 1280,
      height: 640,
      top: 0,
      left: 0,
    });
  });

  it("keeps the layout viewport when the page is zoomed so the shell does not shrink", () => {
    const win = createWin({
      innerWidth: 1280,
      innerHeight: 720,
      vvWidth: 640,
      vvHeight: 360,
      offsetTop: 80,
      offsetLeft: 120,
      scale: 2,
    });
    expect(readVisualViewportBox(win)).toEqual({
      width: 1280,
      height: 720,
      top: 0,
      left: 0,
    });
  });

  it("falls back to innerWidth/innerHeight when visualViewport is missing", () => {
    const win = createWin({ innerWidth: 1440, innerHeight: 900, withVisualViewport: false });
    expect(readVisualViewportBox(win)).toEqual({
      width: 1440,
      height: 900,
      top: 0,
      left: 0,
    });
  });

  it("ignores non-positive sizes and non-numeric offsets", () => {
    const win = createWin({ innerWidth: 800, innerHeight: 600, withVisualViewport: false });
    win.innerWidth = 0;
    win.innerHeight = -10;
    expect(readVisualViewportBox(win)).toEqual({ width: 0, height: 0, top: 0, left: 0 });

    const vvWin = createWin({
      vvWidth: Number.NaN,
      vvHeight: "nope",
      offsetTop: undefined,
      offsetLeft: "x",
    });
    expect(readVisualViewportBox(vvWin).width).toBe(1280);
    expect(readVisualViewportBox(vvWin).height).toBe(720);
    expect(readVisualViewportBox(vvWin).top).toBe(0);
    expect(readVisualViewportBox(vvWin).left).toBe(0);
  });
});

describe("visualViewportFillStyle", () => {
  it("pins a measured box to the layout origin (never a zoomed-in inset)", () => {
    expect(visualViewportFillStyle({ width: 1280, height: 640, top: 8, left: 2 })).toEqual({
      position: "fixed",
      top: 0,
      left: 0,
      width: "1280px",
      height: "640px",
    });
  });

  it("falls back to dynamic viewport units when size is unknown", () => {
    expect(visualViewportFillStyle({})).toEqual({
      position: "fixed",
      top: 0,
      left: 0,
      width: "100dvw",
      height: "100dvh",
    });
  });
});

describe("visualViewportModalStyle", () => {
  it("sizes the modal from the live viewport height", () => {
    expect(visualViewportModalStyle({ height: 1000 })).toEqual({ height: "920px" });
    expect(visualViewportModalStyle({ height: 800 }, 0.5)).toEqual({ height: "400px" });
  });

  it("falls back to dvh when height is unknown", () => {
    expect(visualViewportModalStyle({})).toEqual({ height: "92dvh" });
    expect(visualViewportModalStyle({}, "bad")).toEqual({ height: "92dvh" });
  });
});

describe("subscribeVisualViewport", () => {
  it("emits immediately and on window / visualViewport changes", () => {
    const win = createWin({ vvWidth: 1000, vvHeight: 500 });
    const seen = [];
    const stop = subscribeVisualViewport((box) => seen.push(box.height), win);

    expect(seen).toEqual([500]);

    win.visualViewport.height = 480;
    win.emitVv("resize");
    expect(seen.at(-1)).toBe(480);

    win.visualViewport.height = 470;
    win.emitVv("scroll");
    expect(seen.at(-1)).toBe(470);

    win.innerHeight = 460;
    win.visualViewport.height = 460;
    win.emitWin("resize");
    expect(seen.at(-1)).toBe(460);

    win.visualViewport.height = 450;
    win.emitWin("pageshow");
    expect(seen.at(-1)).toBe(450);

    stop();
    win.visualViewport.height = 400;
    win.emitVv("resize");
    expect(seen.at(-1)).toBe(450);
  });

  it("skips duplicate emissions and flushes delayed DPI correction frames", () => {
    const win = createWin({ vvHeight: 600 });
    const seen = [];
    subscribeVisualViewport((box) => seen.push(box.height), win);

    win.emitVv("resize");
    expect(seen).toEqual([600]);

    win.visualViewport.height = 580;
    win.flushRaf();
    expect(seen.at(-1)).toBe(580);
  });

  it("is a no-op unsubscribe when onChange is not a function", () => {
    expect(typeof subscribeVisualViewport(null)).toBe("function");
    subscribeVisualViewport(null)();
  });
});

describe("lockDocumentOverflow", () => {
  it("hides html/body overflow and restores the previous values", () => {
    const html = { style: { overflow: "auto" } };
    const body = { style: { overflow: "scroll" } };
    const unlock = lockDocumentOverflow({ documentElement: html, body });
    expect(html.style.overflow).toBe("hidden");
    expect(body.style.overflow).toBe("hidden");
    unlock();
    expect(html.style.overflow).toBe("auto");
    expect(body.style.overflow).toBe("scroll");
  });

  it("is safe when document nodes are missing", () => {
    expect(() => lockDocumentOverflow(undefined)()).not.toThrow();
    expect(() => lockDocumentOverflow({})()).not.toThrow();
  });
});
