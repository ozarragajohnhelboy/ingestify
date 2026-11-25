/**
 * Live pin / KMZ updates across All Flow tabs (host + Open in new tab views).
 * BroadcastChannel reaches other same-origin tabs; the sender ignores its own echo.
 */

const CHANNEL_NAME = "all-flow-live";
const TYPE = "state";
const TYPE_REQUEST = "request";

function openChannel() {
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    return new BroadcastChannel(CHANNEL_NAME);
  } catch {
    return null;
  }
}

export function newAllFlowLiveTabId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function pinKeyPart(pin) {
  const key = String(pin?.pin_key || pin?.loc_index || pin?.code || "").trim();
  const lat = Number(pin?.lat);
  const lng = Number(pin?.lng);
  const name = String(pin?.display_name || "").trim();
  return `${key}:${Number.isFinite(lat) ? lat.toFixed(6) : ""}:${Number.isFinite(lng) ? lng.toFixed(6) : ""}:${name}`;
}

function liveDigestPart(value) {
  if (value == null) return "";
  if (typeof value !== "object") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

/** Pin identity only — skip setMapPins when this matches. */
export function allFlowLivePinsFingerprint(pins) {
  if (!Array.isArray(pins)) return "";
  return pins.map(pinKeyPart).sort().join("|");
}

/**
 * Stable digest of pins + tools/overlay fields. Skip apply/publish when this
 * matches so tabs do not bounce pins every autosave.
 */
export function allFlowLiveFingerprint(state) {
  if (!state || typeof state !== "object") return "";
  const ui = state.ui && typeof state.ui === "object" ? state.ui : {};
  const types = Array.isArray(ui.selected_types) ? ui.selected_types.map(String).join(",") : "";
  const periods = Array.isArray(ui.active_periods) ? ui.active_periods.map(String).join(",") : "";
  const selectedPins = Array.isArray(ui.selected_pin_keys) ? ui.selected_pin_keys.map(String).join(",") : "";
  return [
    allFlowLivePinsFingerprint(state.pins),
    liveDigestPart(state.iterate_adj_by_pair_key),
    String(ui.tmc_data_project_id || "").trim(),
    String(ui.atr_data_project_id || "").trim(),
    ui.atr_view ? "1" : "0",
    ui.atr_volume_on ? "1" : "0",
    types,
    ui.from_min ?? "",
    ui.to_min ?? "",
    periods,
    selectedPins,
    liveDigestPart(ui.atr_class_groups),
    ui.peds_on ? "1" : "0",
    liveDigestPart(ui.corridor_overrides),
    liveDigestPart(ui.global_view_layout),
    liveDigestPart(ui.time_ranges_by_study),
  ].join("\n");
}

/** Ask other tabs to push their current live state. */
export function requestAllFlowLive(projectId, deps = {}) {
  const pid = String(projectId || "").trim();
  if (!pid) return;
  const channel = deps.channel || openChannel();
  if (!channel) return;
  try {
    channel.postMessage({
      type: TYPE_REQUEST,
      projectId: pid,
      senderId: String(deps.senderId || ""),
    });
  } catch {
    /* ignore closed / structured-clone failures */
  }
  if (!deps.channel) {
    try {
      channel.close();
    } catch {
      /* ignore */
    }
  }
}

/** Push the current layout (including overlay pins) to other All Flow tabs. */
export function publishAllFlowLive(projectId, state, deps = {}) {
  const pid = String(projectId || "").trim();
  if (!pid || !state || typeof state !== "object") return;
  const channel = deps.channel || openChannel();
  if (!channel) return;
  try {
    channel.postMessage({
      type: TYPE,
      projectId: pid,
      senderId: String(deps.senderId || ""),
      state,
    });
  } catch {
    /* ignore closed / structured-clone failures */
  }
  if (!deps.channel) {
    try {
      channel.close();
    } catch {
      /* ignore */
    }
  }
}

/** Call onState with the live payload from another tab of the same project. */
export function subscribeAllFlowLive(projectId, onState, deps = {}) {
  const pid = String(projectId || "").trim();
  const channel = deps.channel || openChannel();
  if (!channel || !pid || typeof onState !== "function") return () => {};
  const senderId = String(deps.senderId || "");
  channel.onmessage = (event) => {
    if (String(event?.data?.projectId || "").trim() !== pid) return;
    if (senderId && event.data.senderId === senderId) return;
    if (event.data.type === TYPE_REQUEST) {
      if (typeof deps.onRequest === "function") deps.onRequest();
      return;
    }
    if (event.data.type !== TYPE) return;
    onState(event.data.state);
  };
  return () => {
    try {
      channel.close();
    } catch {
      /* ignore */
    }
  };
}
