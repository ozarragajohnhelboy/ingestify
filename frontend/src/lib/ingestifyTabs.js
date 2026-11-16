/**
 * Leaving an All Flow tab. All Flow opens in its own browser tab (no opener), so it
 * asks the other tabs over a BroadcastChannel whether an Ingestify tab is still open.
 * Open: close this tab. Not open: this tab becomes the Ingestify view.
 */

const CHANNEL_NAME = "ingestify-app-tabs";
const PING = "all-flow-ping";
const PONG = "all-flow-pong";
const REPLY_WAIT_MS = 400;
const CLOSE_GRACE_MS = 300;

function openChannel() {
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    return new BroadcastChannel(CHANNEL_NAME);
  } catch {
    return null;
  }
}

/** Run in the Ingestify tab: answer an All Flow tab that asks if Ingestify is open. */
export function startIngestifyTabResponder() {
  const channel = openChannel();
  if (!channel) return () => {};
  channel.onmessage = (event) => {
    if (event?.data?.type === PING) channel.postMessage({ type: PONG, id: event.data.id });
  };
  return () => channel.close();
}

/** Resolves true when an Ingestify tab answers before the wait ends. */
export function ingestifyTabIsOpen(waitMs = REPLY_WAIT_MS) {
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

/** Ingestify home: this tab's address without the All Flow query. */
export function ingestifyHomeUrl(href = window.location.href) {
  const url = new URL(href);
  url.search = "";
  url.hash = "";
  return url.toString();
}

/**
 * X on the All Flow tab. Returns "closed" when an Ingestify tab was found, else "home".
 * `deps` lets tests replace the browser calls.
 */
export async function leaveAllFlowTab(deps = {}) {
  const {
    isOpen = ingestifyTabIsOpen,
    close = () => window.close(),
    goHome = (url) => window.location.assign(url),
    later = (run, ms) => window.setTimeout(run, ms),
  } = deps;
  if (await isOpen()) {
    close();
    // A tab the browser will not close by script stays on screen. Show Ingestify there.
    later(() => goHome(ingestifyHomeUrl()), CLOSE_GRACE_MS);
    return "closed";
  }
  goHome(ingestifyHomeUrl());
  return "home";
}
