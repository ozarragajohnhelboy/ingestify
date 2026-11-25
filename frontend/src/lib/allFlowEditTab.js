/**
 * Edit data in its own browser tab. The All Flow tab keeps the files and applies
 * typed draft counts live (Iterate / Map / Grid) without waiting for Save changes.
 * The edit tab asks for the payload over BroadcastChannel
 * (same pattern as ingestifyTabs — window.open uses noopener).
 */

import { allFlowStandaloneHref } from "./btFlowCompareLaunch.js";

const EDIT_PARAM = "btFlowEdit";
const TOKEN_PARAM = "token";
const PROJECT_PARAM = "project";
const ATR_PARAM = "atrStudy";
const CHANNEL_PREFIX = "all-flow-edit:";
/** Named window so a later Edit data click (user gesture) can switch to it. */
export const EDIT_TAB_WINDOW_NAME = "allFlowEditData";
const SAVE_ACK_MS = 2500;
const REPLY_WAIT_MS = 400;
const CLOSE_GRACE_MS = 300;

export const EDIT_TAB_READY = "ready";
export const EDIT_TAB_INIT = "init";
export const EDIT_TAB_SAVE = "save";
export const EDIT_TAB_DRAFT = "draft";
export const EDIT_TAB_SAVED = "saved";
export const EDIT_TAB_FOCUS = "focus";
export const EDIT_TAB_CLOSED = "closed";
export const EDIT_TAB_PING = "ping";
export const EDIT_TAB_PONG = "pong";

const pendingPayload = new Map();
const openHosts = new Map();

function newToken() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `ed-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function channelName(token) {
  return `${CHANNEL_PREFIX}${String(token || "").trim()}`;
}

function openChannel(token) {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!String(token || "").trim()) return null;
  try {
    return new BroadcastChannel(channelName(token));
  } catch {
    return null;
  }
}

/** Parse the current URL for a standalone Edit data tab. Null when this is not that tab. */
export function readAllFlowEditTabToken(search = window.location.search) {
  const params = new URLSearchParams(search);
  if (params.get(EDIT_PARAM) !== "1") return null;
  return params.get(TOKEN_PARAM) || null;
}

/** Token plus the project so Close tab can open All Flow if the host tab is gone. */
export function readAllFlowEditTabContext(search = window.location.search) {
  const token = readAllFlowEditTabToken(search);
  if (!token) return null;
  const params = new URLSearchParams(search);
  return {
    token,
    projectId: String(params.get(PROJECT_PARAM) || "").trim(),
    atrStudy: params.get(ATR_PARAM) === "1",
  };
}

export function stashEditTabPayload(token, payload) {
  pendingPayload.set(String(token || ""), payload);
}

export function peekEditTabPayload(token) {
  return pendingPayload.get(String(token || "")) ?? null;
}

export function dropEditTabPayload(token) {
  pendingPayload.delete(String(token || ""));
}

/** Edit data tab: listen for INIT / FOCUS from the All Flow tab. */
export function subscribeEditTab(token, onMessage) {
  const channel = openChannel(token);
  if (!channel) return () => {};
  channel.onmessage = (event) => onMessage(event?.data);
  return () => {
    try {
      channel.close();
    } catch {
      /* already closed */
    }
  };
}

export function postEditTab(token, data) {
  const channel = openChannel(token);
  if (!channel) return false;
  try {
    channel.postMessage(data);
    return true;
  } catch {
    return false;
  } finally {
    queueMicrotask(() => channel.close());
  }
}

/**
 * All Flow tab: answer READY with the stashed payload, apply SAVE, notice CLOSED.
 * Call this before window.open so the first READY is not missed.
 */
export function startEditTabHost(token, { onSave, onDraft, onClosed } = {}) {
  stopEditTabHost(token);
  const channel = openChannel(token);
  if (!channel) return () => {};
  channel.onmessage = (event) => {
    const msg = event?.data;
    if (msg?.type === EDIT_TAB_READY) {
      try {
        channel.postMessage({ type: EDIT_TAB_INIT, payload: peekEditTabPayload(token) });
      } catch {
        channel.postMessage({ type: EDIT_TAB_INIT, payload: null });
      }
      return;
    }
    if (msg?.type === EDIT_TAB_PING) {
      try {
        channel.postMessage({ type: EDIT_TAB_PONG, id: msg.id });
      } catch {
        /* child may already be gone */
      }
      return;
    }
    if (msg?.type === EDIT_TAB_DRAFT) {
      try {
        onDraft?.(msg.draft, msg.importMatches);
      } catch {
        /* host apply is best-effort */
      }
      return;
    }
    if (msg?.type === EDIT_TAB_SAVE) {
      let ok = true;
      try {
        onSave?.(msg.draft, msg.importMatches);
      } catch {
        ok = false;
      }
      try {
        channel.postMessage({ type: EDIT_TAB_SAVED, ok, id: msg.id });
      } catch {
        /* child may already be gone */
      }
      return;
    }
    if (msg?.type === EDIT_TAB_CLOSED) {
      onClosed?.();
      stopEditTabHost(token);
    }
  };
  openHosts.set(String(token || ""), channel);
  return () => stopEditTabHost(token);
}

export function stopEditTabHost(token) {
  const key = String(token || "");
  const channel = openHosts.get(key);
  if (!channel) return;
  openHosts.delete(key);
  try {
    channel.close();
  } catch {
    /* already closed */
  }
}

/**
 * This tab used to be Edit data (named window). Drop the name so a later
 * Open in new tab does not navigate this All Flow tab into the sheet.
 */
export function releaseEditTabWindowName(deps = {}) {
  const win = deps.window || (typeof window !== "undefined" ? window : null);
  if (win && win.name === EDIT_TAB_WINDOW_NAME) win.name = "";
}

/**
 * Open the Edit data page. Must stay synchronous after the user click.
 * @returns {string} token
 */
export function openAllFlowEditTab(token = newToken(), deps = {}) {
  const open = deps.open || ((url, name) => window.open(url, name));
  const href = deps.href || window.location.href;
  releaseEditTabWindowName(deps);
  const url = new URL(href);
  url.search = "";
  url.hash = "";
  url.searchParams.set(EDIT_PARAM, "1");
  url.searchParams.set(TOKEN_PARAM, token);
  const projectId = String(deps.projectId || "").trim();
  if (projectId) url.searchParams.set(PROJECT_PARAM, projectId);
  if (deps.atrStudy) url.searchParams.set(ATR_PARAM, "1");
  open(url.toString(), EDIT_TAB_WINDOW_NAME);
  return token;
}

/**
 * Switch to the open Edit data tab. Must run from a click so the browser allows it.
 * Named windows work; window.focus() from another tab usually does not.
 */
export function focusAllFlowEditTab(deps = {}) {
  const open = deps.open || ((url, name) => window.open(url, name));
  const win = deps.window || (typeof window !== "undefined" ? window : null);
  try {
    const existing = open("", EDIT_TAB_WINDOW_NAME);
    if (!existing || existing.closed || existing === win) return false;
    existing.focus?.();
    return true;
  } catch {
    return false;
  }
}

/**
 * Tell All Flow to apply the draft, then wait until it answers.
 * Rejects when All Flow does not ack in time.
 */
export function requestEditTabSave(token, draft, importMatches, deps = {}) {
  const waitMs = deps.waitMs ?? SAVE_ACK_MS;
  const later = deps.later || ((run, ms) => window.setTimeout(run, ms));
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (ok, error) => {
      if (settled) return;
      settled = true;
      stop();
      if (ok) resolve();
      else reject(error || new Error("save failed"));
    };
    const stop = subscribeEditTab(token, (msg) => {
      if (msg?.type === EDIT_TAB_SAVED && msg.id === id) finish(Boolean(msg.ok));
    });
    if (!postEditTab(token, { type: EDIT_TAB_SAVE, id, draft, importMatches })) {
      finish(false, new Error("save failed"));
      return;
    }
    later(() => finish(false, new Error("save timeout")), waitMs);
  });
}

export function newEditTabToken() {
  return newToken();
}

/**
 * Stash the sheet payload, listen, then open the tab. Call from the click handler
 * (no await) so the popup is not blocked.
 */
export function launchEditTabFromAllFlow(payload, handlers = {}, deps = {}) {
  const token = newToken();
  stashEditTabPayload(token, payload);
  const stop = startEditTabHost(token, handlers);
  openAllFlowEditTab(token, {
    ...deps,
    projectId: payload?.projectId,
    atrStudy: payload?.atrStudy,
  });
  return { token, stop };
}

/** Resolves true when the All Flow tab that opened this sheet still answers. */
export function allFlowTabIsOpen(token, waitMs = REPLY_WAIT_MS, deps = {}) {
  const later = deps.later || ((run, ms) => window.setTimeout(run, ms));
  return new Promise((resolve) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let settled = false;
    let stop = () => {};
    const finish = (value) => {
      if (settled) return;
      settled = true;
      stop();
      resolve(value);
    };
    stop = subscribeEditTab(token, (msg) => {
      if (msg?.type === EDIT_TAB_PONG && msg.id === id) finish(true);
    });
    if (!postEditTab(token, { type: EDIT_TAB_PING, id })) {
      finish(false);
      return;
    }
    later(() => finish(false), waitMs);
  });
}

function appHomeUrl(href) {
  const url = new URL(href);
  url.search = "";
  url.hash = "";
  return url.toString();
}

/**
 * X on the Edit data tab. Returns "closed" when All Flow answered, else "home".
 * Open: close this tab. Not open: this tab becomes All Flow for that project.
 */
export async function leaveAllFlowEditTab(token, project = {}, deps = {}) {
  const {
    isOpen = () => allFlowTabIsOpen(token),
    close = () => window.close(),
    goAllFlow = (url) => window.location.assign(url),
    later = (run, ms) => window.setTimeout(run, ms),
    allFlowHref = allFlowStandaloneHref,
    href = window.location.href,
  } = deps;
  const projectId = String(project.projectId || "").trim();
  const atrStudy = Boolean(project.atrStudy);
  const toAllFlow = () => {
    releaseEditTabWindowName(deps);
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
  const open = await isOpen();
  postEditTab(token, { type: EDIT_TAB_CLOSED });
  if (open) {
    close();
    later(toAllFlow, CLOSE_GRACE_MS);
    return "closed";
  }
  toAllFlow();
  return "home";
}
