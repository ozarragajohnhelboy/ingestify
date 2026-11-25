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

/** Named window for this canvas and project so two studies do not share a tab. */
export function allFlowViewWindowName(view, projectId = "") {
  const base = ALL_FLOW_VIEW_WINDOW_NAMES[sanitizeAllFlowViewMode(view)];
  if (!base) return "";
  const id = String(projectId || "").trim().replace(/[^A-Za-z0-9._-]/g, "_");
  return id ? `${base}__${id}` : base;
}

function isAllFlowViewWindowName(name) {
  const n = String(name || "");
  return Object.values(ALL_FLOW_VIEW_WINDOW_NAMES).some(
    (base) => n === base || n.startsWith(`${base}__`),
  );
}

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

/** False when a standalone view tab must stay on `lockViewMode`. */
export function allFlowViewModeChangeAllowed(lockViewMode, next) {
  const locked = sanitizeAllFlowViewMode(lockViewMode);
  if (!locked) return true;
  return sanitizeAllFlowViewMode(next) === locked;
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
export function startAllFlowViewHostResponder(projectId = "") {
  const hostProject = String(projectId || "").trim();
  const channel = openChannel();
  if (!channel) return () => {};
  channel.onmessage = (event) => {
    if (event?.data?.type !== PING) return;
    const want = String(event.data.projectId || "").trim();
    if (want && hostProject && want !== hostProject) return;
    channel.postMessage({ type: PONG, id: event.data.id, projectId: hostProject });
  };
  return () => channel.close();
}

/** Resolves true when a host All Flow tab for this project answers before the wait ends. */
export function allFlowViewHostIsOpen(waitMs = REPLY_WAIT_MS, projectId = "") {
  const want = String(projectId || "").trim();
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
      if (event?.data?.type !== PONG || event.data.id !== id) return;
      const answered = String(event.data.projectId || "").trim();
      if (want && answered && answered !== want) return;
      finish(true);
    };
    channel.postMessage({ type: PING, id, projectId: want });
  });
}

/**
 * This tab used to be a view-child (named window). Drop the name so a later
 * Open in new tab does not navigate this All Flow tab into that view.
 */
export function releaseAllFlowViewWindowName(deps = {}) {
  const win = deps.window || (typeof window !== "undefined" ? window : null);
  if (!win) return;
  if (isAllFlowViewWindowName(win.name)) win.name = "";
}

function namedViewWindow(view, deps = {}) {
  const name = allFlowViewWindowName(view, deps.projectId);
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
  const projectId = String(data.projectId || "").trim();
  releaseAllFlowViewWindowName(deps);
  const existing = namedViewWindow(mode, { ...deps, open, projectId });
  if (existing) {
    try {
      const search = existing.location?.search || "";
      const params = new URLSearchParams(search);
      const sameView = sanitizeAllFlowViewMode(params.get(VIEW_PARAM)) === mode;
      const sameProject = !projectId || String(params.get(PROJECT_PARAM) || "").trim() === projectId;
      if (sameView && sameProject) {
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
  if (projectId) url.searchParams.set(PROJECT_PARAM, projectId);
  if (data.atrStudy) url.searchParams.set(ATR_PARAM, "1");
  open(url.toString(), allFlowViewWindowName(mode, projectId));
  return true;
}

/**
 * X on a view-child tab. Returns "closed" when host All Flow answered, else "home".
 * Open: close this tab. Not open: this tab becomes All Flow for that project.
 */
export async function leaveAllFlowViewTab(project = {}, deps = {}) {
  const {
    isOpen = () => allFlowViewHostIsOpen(REPLY_WAIT_MS, String(project.projectId || "").trim()),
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
      loadAllLocations: true,
      atrStudy,
    }, href));
  };
  if (await isOpen()) {
    try {
      close();
    } catch {
      /* some browsers throw when close is not allowed */
    }
    later(toAllFlow, CLOSE_GRACE_MS);
    return "closed";
  }
  toAllFlow();
  return "home";
}
