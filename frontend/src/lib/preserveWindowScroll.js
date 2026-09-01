import { useCallback, useLayoutEffect, useRef } from "react";

/** How many animation frames to keep restoring scroll after a filter change. */
const SCROLL_LOCK_FRAMES = 24;

/** Snapshot the current window scroll offsets. */
export function captureWindowScroll() {
  return { x: window.scrollX, y: window.scrollY };
}

/** Restore a scroll snapshot captured before a layout-changing update. */
export function restoreWindowScroll(position) {
  if (!position) return;
  window.scrollTo(position.x, position.y);
}

function itemOffsetInContainer(container, item) {
  if (typeof container.getBoundingClientRect === "function" && typeof item.getBoundingClientRect === "function") {
    const cRect = container.getBoundingClientRect();
    const iRect = item.getBoundingClientRect();
    return {
      top: container.scrollTop + (iRect.top - cRect.top),
      height: iRect.height || item.offsetHeight || 0,
    };
  }
  return { top: item.offsetTop, height: item.offsetHeight || 0 };
}

/** Scroll a list container so an item is visible without moving the page. */
export function scrollContainerItemIntoView(container, item, { block = "nearest" } = {}) {
  if (!container || !item) return;
  const { top: itemTop, height } = itemOffsetInContainer(container, item);
  const itemBottom = itemTop + height;
  const viewTop = container.scrollTop;
  const viewBottom = viewTop + container.clientHeight;

  if (block === "center") {
    container.scrollTop = Math.max(0, itemTop - (container.clientHeight - height) / 2);
    return;
  }
  if (block === "start" || (block === "nearest" && itemTop < viewTop)) {
    container.scrollTop = itemTop;
    return;
  }
  if (block === "end" || (block === "nearest" && itemBottom > viewBottom)) {
    container.scrollTop = itemBottom - container.clientHeight;
  }
}

let scrollLockPosition = null;
let scrollLockFramesLeft = 0;
let scrollLockHeld = false;
let scrollLockRafId = 0;
let scrollListenerBound = false;

function raf() {
  return globalThis.requestAnimationFrame?.bind(globalThis)
    ?? ((cb) => globalThis.setTimeout(cb, 0));
}

function cancelRaf() {
  return globalThis.cancelAnimationFrame?.bind(globalThis)
    ?? globalThis.clearTimeout;
}

function onWindowScroll() {
  if (scrollLockPosition) restoreWindowScroll(scrollLockPosition);
}

function bindScrollListener() {
  if (scrollListenerBound || typeof window === "undefined") return;
  window.addEventListener("scroll", onWindowScroll, true);
  scrollListenerBound = true;
}

function unbindScrollListener() {
  if (!scrollListenerBound || typeof window === "undefined") return;
  window.removeEventListener("scroll", onWindowScroll, true);
  scrollListenerBound = false;
}

function stopScrollLockLoop() {
  if (scrollLockRafId) cancelRaf()(scrollLockRafId);
  scrollLockRafId = 0;
}

function clearScrollLock() {
  stopScrollLockLoop();
  unbindScrollListener();
  scrollLockPosition = null;
  scrollLockFramesLeft = 0;
  scrollLockHeld = false;
}

function runScrollLockLoop() {
  stopScrollLockLoop();
  bindScrollListener();
  restoreWindowScroll(scrollLockPosition);
  if (scrollLockHeld || !scrollLockPosition) return;

  const schedule = raf();
  const tick = () => {
    if (!scrollLockPosition || scrollLockHeld) {
      scrollLockRafId = 0;
      return;
    }
    restoreWindowScroll(scrollLockPosition);
    scrollLockFramesLeft -= 1;
    if (scrollLockFramesLeft <= 0) {
      clearScrollLock();
      return;
    }
    scrollLockRafId = schedule(tick);
  };

  scrollLockRafId = schedule(tick);
}

/**
 * Capture scroll if no snapshot is held yet. Later calls reuse the original
 * position so a browser jump during the same gesture cannot overwrite it.
 */
export function beginWindowScrollLock() {
  if (!scrollLockPosition) scrollLockPosition = captureWindowScroll();
  scrollLockFramesLeft = SCROLL_LOCK_FRAMES;
  restoreWindowScroll(scrollLockPosition);
  runScrollLockLoop();
}

/** Keep the snapshot while a native select / dropdown is open. */
export function holdWindowScrollLock() {
  scrollLockHeld = true;
  beginWindowScrollLock();
}

/** Release the hold and keep restoring for a short settle window. */
export function releaseWindowScrollLock() {
  scrollLockHeld = false;
  if (!scrollLockPosition) return;
  scrollLockFramesLeft = SCROLL_LOCK_FRAMES;
  runScrollLockLoop();
}

/** Drop any in-flight lock. Used by tests. */
export function resetWindowScrollLock() {
  clearScrollLock();
}

/**
 * Run a synchronous update without losing the window scroll position.
 * Useful for inline filter handlers outside shared filter components.
 */
export function runWithPreservedWindowScroll(action) {
  beginWindowScrollLock();
  action();
}

/**
 * Wraps a callback so the window scroll position is restored after the
 * resulting React update (e.g. when a filter shrinks page content).
 */
export function usePreserveWindowScrollCallback(callback) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useLayoutEffect(() => {
    if (scrollLockPosition) restoreWindowScroll(scrollLockPosition);
  });

  return useCallback((...args) => {
    beginWindowScrollLock();
    callbackRef.current?.(...args);
  }, []);
}

/** Returns a helper that runs arbitrary filter actions while preserving scroll. */
export function usePreserveScrollAction() {
  useLayoutEffect(() => {
    if (scrollLockPosition) restoreWindowScroll(scrollLockPosition);
  });

  return useCallback((action) => {
    beginWindowScrollLock();
    action();
  }, []);
}
