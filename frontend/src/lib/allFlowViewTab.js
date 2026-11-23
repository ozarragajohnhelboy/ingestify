/**
 * One All Flow browser tab per canvas (Global View, Map View, Grid view).
 * Named windows so a later click focuses the tab that is already open.
 * Close asks the host All Flow tab (not a view-child) over BroadcastChannel:
 * open → close this tab; gone → this tab becomes All Flow.
 */

import { allFlowStandaloneHref } from "./btFlowCompareLaunch.js";

export const VIEW_PARAM = "btFlowView";
const PROJECT_PARAM = "project";
const ATR_PARAM = "atrStudy";
const CHANNEL_NAME = "all-flow-view-host";
const PING = "view-ping";
const PONG = "view-pong";
const REPLY_WAIT_MS = 400;
const CLOSE_GRACE_MS = 300;

export const ALL_FLOW_VIEW_MODES = ["global", "map", "legs"];

export const ALL_FLOW_VIEW_WINDOW_NAMES = {
  global: "allFlowViewGlobal",
  map: "allFlowViewMap",
  legs: "allFlowViewGrid",
};

export const ALL_FLOW_VIEW_LABELS = {
  global: "Global View",
  map: "Map View",
  legs: "Grid view",
};

/** @param {unknown} value */
export function sanitizeAllFlowViewMode(value) {
  const mode = String(value || "").trim();
  return ALL_FLOW_VIEW_MODES.includes(mode) ? mode : "";
}

/** Child view tabs stay on the URL view. Host All Flow still opens on Global View. */
export function allFlowStartViewMode(initialViewMode) {
  return sanitizeAllFlowViewMode(initialViewMode) || "global";
}

/** Parse `btFlowView` on an All Flow standalone URL. Empty when this is the host tab. */
export function readAllFlowViewMode(search = window.location.search) {
  const params = new URLSearchParams(search);
  if (params.get("btFlowCompare") !== "1") return "";
  return sanitizeAllFlowViewMode(params.get(VIEW_PARAM));
}

function openChannel() {
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    return new BroadcastChannel(CHANNEL_NAME);
  } catch {
    return null;
  }
}

function appHomeUrl(href) {
  const url = new URL(href);
  url.search = "";
  url.hash = "";
  return url.toString();
}

/**
 * Host All Flow (Ingestify modal or standalone without btFlowView) answers a
 * view-child that asks whether All Flow is still open.
 */
export function startAllFlowViewHostResponder() {
  const channel = openChannel();
  if (!channel) return () => {};
  channel.onmessage = (event) => {
    if (event?.data?.type === PING) channel.postMessage({ type: PONG, id: event.data.id });
  };
  return () => channel.close();
}

/** Resolves true when a host All Flow tab answers before the wait ends. */
export function allFlowViewHostIsOpen(waitMs = REPLY_WAIT_MS) {
  return new Promise((resolve) => {
    const channel = openChannel();
    if (!channel) {
      resolve(false);
      return;
    }
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      channel.close();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(false), waitMs);
    channel.onmessage = (event) => {
      if (event?.data?.type === PONG && event.data.id === id) finish(true);
    };
    channel.postMessage({ type: PING, id });
  });
}

/**
 * This tab used to be a view-child (named window). Drop the name so a later
 * Open in new tab does not navigate this All Flow tab into that view.
 */
export function releaseAllFlowViewWindowName(deps = {}) {
  const win = deps.window || (typeof window !== "undefined" ? window : null);
  if (!win) return;
  if (Object.values(ALL_FLOW_VIEW_WINDOW_NAMES).includes(win.name)) win.name = "";
}

function namedViewWindow(view, deps = {}) {
  const name = ALL_FLOW_VIEW_WINDOW_NAMES[sanitizeAllFlowViewMode(view)];
  if (!name) return null;
  const open = deps.open || ((url, windowName) => window.open(url, windowName));
  const win = deps.window || (typeof window !== "undefined" ? window : null);
  try {
    const existing = open("", name);
    if (!existing || existing.closed || existing === win) return null;
    return existing;
  } catch {
    return null;
  }
}

/**
 * Switch to the open view tab. Must run from a click so the browser allows it.
 * Named windows work; window.focus() from another tab usually does not.
 */
export function focusAllFlowViewTab(view, deps = {}) {
  const existing = namedViewWindow(view, deps);
  if (!existing) return false;
  existing.focus?.();
  return true;
}

/**
 * Open (or focus) the named All Flow tab for this canvas.
 * Must stay synchronous after the user click.
 */
export function launchAllFlowViewTab(view, data = {}, deps = {}) {
  const mode = sanitizeAllFlowViewMode(view);
  if (!mode) return false;
  const open = deps.open || ((url, name) => window.open(url, name));
  releaseAllFlowViewWindowName(deps);
  const existing = namedViewWindow(mode, { ...deps, open });
  if (existing) {
    try {
      const search = existing.location?.search || "";
      if (sanitizeAllFlowViewMode(new URLSearchParams(search).get(VIEW_PARAM)) === mode) {
        existing.focus?.();
        return true;
      }
    } catch {
      /* navigate the named window below */
    }
  }
  const href = (deps.allFlowHref || allFlowStandaloneHref)({
    projectId: data.projectId,
    files: data.files || [],
    loadAllLocations: data.loadAllLocations !== false,
    atrStudy: data.atrStudy,
  }, deps.href || window.location.href);
  const url = new URL(href);
  url.searchParams.set(VIEW_PARAM, mode);
  const projectId = String(data.projectId || "").trim();
  if (projectId) url.searchParams.set(PROJECT_PARAM, projectId);
  if (data.atrStudy) url.searchParams.set(ATR_PARAM, "1");
  open(url.toString(), ALL_FLOW_VIEW_WINDOW_NAMES[mode]);
  return true;
}

/**
 * X on a view-child tab. Returns "closed" when host All Flow answered, else "home".
 * Open: close this tab. Not open: this tab becomes All Flow for that project.
 */
export async function leaveAllFlowViewTab(project = {}, deps = {}) {
  const {
    isOpen = allFlowViewHostIsOpen,
    close = () => window.close(),
    goAllFlow = (url) => window.location.assign(url),
    later = (run, ms) => window.setTimeout(run, ms),
    allFlowHref = allFlowStandaloneHref,
    href = window.location.href,
  } = deps;
  const projectId = String(project.projectId || "").trim();
  const atrStudy = Boolean(project.atrStudy);
  const toAllFlow = () => {
    releaseAllFlowViewWindowName(deps);
    if (!projectId) {
      goAllFlow(appHomeUrl(href));
      return;
    }
    goAllFlow(allFlowHref({
      projectId,
      files: [],
      loadAllLocations: !atrStudy,
      atrStudy,
    }, href));
  };
  if (await isOpen()) {
    close();
    later(toAllFlow, CLOSE_GRACE_MS);
    return "closed";
  }
  toAllFlow();
  return "home";
}
