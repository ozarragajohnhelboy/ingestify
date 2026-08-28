import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beginWindowScrollLock,
  captureWindowScroll,
  holdWindowScrollLock,
  restoreWindowScroll,
  resetWindowScrollLock,
  runWithPreservedWindowScroll,
  scrollContainerItemIntoView,
} from "../../../src/lib/preserveWindowScroll.js";

function stubWindow(scrollY = 0) {
  let y = scrollY;
  const scrollTo = vi.fn((_x, nextY) => {
    y = nextY;
  });
  vi.stubGlobal("window", {
    get scrollX() {
      return 0;
    },
    get scrollY() {
      return y;
    },
    scrollTo,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  return scrollTo;
}

describe("preserveWindowScroll", () => {
  afterEach(() => {
    resetWindowScrollLock();
    vi.unstubAllGlobals();
  });

  it("captures and restores window scroll offsets", () => {
    const scrollTo = stubWindow(340);

    const snapshot = captureWindowScroll();
    expect(snapshot).toEqual({ x: 0, y: 340 });

    restoreWindowScroll(snapshot);
    expect(scrollTo).toHaveBeenCalledWith(0, 340);
  });

  it("ignores restore when snapshot is missing", () => {
    const scrollTo = stubWindow(0);

    restoreWindowScroll(null);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("does not recapture after the browser jumps during the same gesture", () => {
    const scrollTo = stubWindow(880);

    holdWindowScrollLock();
    window.scrollTo(0, 0);
    beginWindowScrollLock();

    expect(scrollTo).toHaveBeenCalledWith(0, 880);
  });

  it("keeps restoring scroll across animation frames after a filter update", () => {
    const scrollTo = stubWindow(880);

    beginWindowScrollLock();
    expect(scrollTo).toHaveBeenCalledWith(0, 880);

    runWithPreservedWindowScroll(() => undefined);
    expect(scrollTo.mock.calls.some(([, nextY]) => nextY === 880)).toBe(true);
  });

  it("scrolls within a container without using scrollIntoView", () => {
    const container = {
      clientHeight: 100,
      scrollTop: 0,
    };
    const item = {
      offsetTop: 120,
      offsetHeight: 24,
    };
    Object.defineProperty(item, "offsetHeight", { value: 24 });

    scrollContainerItemIntoView(container, item);
    expect(container.scrollTop).toBe(44);
  });

  it("centers an item in the container when requested", () => {
    const container = {
      clientHeight: 100,
      scrollTop: 0,
    };
    const item = {
      offsetTop: 120,
      offsetHeight: 20,
    };

    scrollContainerItemIntoView(container, item, { block: "center" });
    expect(container.scrollTop).toBe(80);
  });

  it("uses getBoundingClientRect when offsetParent is not the scroll container", () => {
    const container = {
      clientHeight: 100,
      scrollTop: 10,
      getBoundingClientRect: () => ({ top: 50, height: 100 }),
    };
    const item = {
      offsetTop: 400,
      offsetHeight: 20,
      getBoundingClientRect: () => ({ top: 150, height: 20 }),
    };

    scrollContainerItemIntoView(container, item, { block: "start" });
    expect(container.scrollTop).toBe(110);
  });

  it("does not move when the selected item is already visible", () => {
    const container = { clientHeight: 100, scrollTop: 40 };
    const item = { offsetTop: 50, offsetHeight: 20 };
    scrollContainerItemIntoView(container, item);
    expect(container.scrollTop).toBe(40);
  });

  it("ignores missing container or item", () => {
    const container = { clientHeight: 100, scrollTop: 8 };
    scrollContainerItemIntoView(null, { offsetTop: 1, offsetHeight: 1 });
    scrollContainerItemIntoView(container, null);
    expect(container.scrollTop).toBe(8);
  });
});
