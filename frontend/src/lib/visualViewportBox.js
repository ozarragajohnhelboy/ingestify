import { useLayoutEffect, useState } from "react";

/**
 * Visible viewport box for fullscreen shells.
 *
 * CSS `100vh` / `window.innerHeight` can be stale on Windows at non-100% OS DPI
 * until a browser zoom or resize. `visualViewport` is the live visible area
 * at 100% zoom. Pinch / Ctrl+/- zoom must NOT shrink or offset the shell —
 * that leaves a blank frame around a postage-stamp UI and blanks the map.
 */

function positive(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function nearlyOne(scale) {
  return !(scale < 0.999 || scale > 1.001);
}

export function readVisualViewportBox(win = globalThis) {
  const innerW = positive(win?.innerWidth);
  const innerH = positive(win?.innerHeight);
  const vv = win?.visualViewport;
  const scale = readViewportScale(win);
  const vvW = positive(vv?.width);
  const vvH = positive(vv?.height);

  // Zoomed in/out: keep the fullscreen shell on the layout viewport. Sizing to
  // the visual subset (plus offsetTop/Left) is what punches a white hole
  // around All Flow when the tester zooms.
  if (!nearlyOne(scale)) {
    return {
      width: Math.round(innerW || vvW),
      height: Math.round(innerH || vvH),
      top: 0,
      left: 0,
    };
  }

  return {
    width: Math.round(vvW || innerW),
    height: Math.round(vvH || innerH),
    top: 0,
    left: 0,
  };
}

export function visualViewportFillStyle(box) {
  const width = positive(box?.width);
  const height = positive(box?.height);
  const sized = width > 0 && height > 0;
  return {
    position: "fixed",
    top: 0,
    left: 0,
    width: sized ? `${width}px` : "100dvw",
    height: sized ? `${height}px` : "100dvh",
  };
}

export function visualViewportModalStyle(box, fraction = 0.92) {
  const height = positive(box?.height);
  const pct = Number.isFinite(Number(fraction)) ? Number(fraction) : 0.92;
  return {
    height: height ? `${Math.round(height * pct)}px` : `${Math.round(pct * 100)}dvh`,
  };
}

function boxKey(box, win = globalThis) {
  return `${box.width}|${box.height}|${box.top}|${box.left}|${readViewportScale(win)}`;
}

function listen(target, type, fn) {
  target?.addEventListener?.(type, fn);
  return () => target?.removeEventListener?.(type, fn);
}

function bindViewportScale(onChange, win = globalThis) {
  const sync = () => onChange(readViewportScale(win));
  sync();
  return [
    listen(win, "resize", sync),
    listen(win?.visualViewport, "resize", sync),
    listen(win?.visualViewport, "scroll", sync),
  ];
}

export function lockDocumentOverflow(doc = globalThis.document) {
  const html = doc?.documentElement;
  const body = doc?.body;
  const prev = { html: html?.style?.overflow ?? "", body: body?.style?.overflow ?? "" };
  if (html) html.style.overflow = "hidden";
  if (body) body.style.overflow = "hidden";
  return () => {
    if (html) html.style.overflow = prev.html;
    if (body) body.style.overflow = prev.body;
  };
}

/** Subscribe to live viewport size, including Chromium's delayed DPI correction. */
export function subscribeVisualViewport(onChange, win = globalThis) {
  if (typeof onChange !== "function") return () => {};

  let last = "";
  const fire = () => {
    const box = readVisualViewportBox(win);
    const key = boxKey(box, win);
    if (key === last) return;
    last = key;
    onChange(box);
  };

  fire();
  void win?.document?.documentElement?.offsetHeight;
  fire();
  const off = [
    listen(win, "resize", fire),
    listen(win, "pageshow", fire),
    listen(win?.visualViewport, "resize", fire),
    listen(win?.visualViewport, "scroll", fire),
  ];

  const raf = win?.requestAnimationFrame?.bind(win);
  const cancel = win?.cancelAnimationFrame?.bind(win);
  let id2 = 0;
  const id1 = raf
    ? raf(() => {
        fire();
        id2 = raf(() => fire()) || 0;
      })
    : 0;

  return () => {
    off.forEach((fn) => fn());
    if (id1) cancel?.(id1);
    if (id2) cancel?.(id2);
  };
}

export function useVisualViewportBox({ lockOverflow = false } = {}) {
  const [box, setBox] = useState(readVisualViewportBox);
  useLayoutEffect(() => subscribeVisualViewport(setBox), []);
  useLayoutEffect(() => (lockOverflow ? lockDocumentOverflow() : undefined), [lockOverflow]);
  return box;
}

export function readViewportScale(win = globalThis) {
  const scale = win?.visualViewport?.scale;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

export function isViewportZoomedIn(win = globalThis) {
  return readViewportScale(win) > 1.001;
}

/** Live browser zoom scale (1 = 100%). */
export function useViewportScale() {
  const [scale, setScale] = useState(() => readViewportScale());
  useLayoutEffect(() => {
    const off = bindViewportScale(setScale);
    return () => off.forEach((fn) => fn());
  }, []);
  return scale;
}

/** True when browser zoom / scale is above 100%. */
export function useViewportZoomedIn() {
  return useViewportScale() > 1.001;
}
