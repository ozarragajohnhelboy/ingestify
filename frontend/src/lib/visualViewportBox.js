import { useLayoutEffect, useState } from "react";

/**
 * Visible viewport box for fullscreen shells.
 *
 * CSS `100vh` / `window.innerHeight` can be stale on Windows at non-100% OS DPI
 * until a browser zoom or resize. `visualViewport` is the live visible area.
 */

function positive(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function offset(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function readVisualViewportBox(win = globalThis) {
  const vv = win?.visualViewport;
  return {
    width: Math.round(positive(vv?.width, positive(win?.innerWidth))),
    height: Math.round(positive(vv?.height, positive(win?.innerHeight))),
    top: offset(vv?.offsetTop),
    left: offset(vv?.offsetLeft),
  };
}

export function visualViewportFillStyle(box) {
  const width = positive(box?.width);
  const height = positive(box?.height);
  const sized = width > 0 && height > 0;
  return {
    position: "fixed",
    top: sized ? offset(box.top) : 0,
    left: sized ? offset(box.left) : 0,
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
