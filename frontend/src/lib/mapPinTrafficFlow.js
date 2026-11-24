/**
 * Map View pin → traffic-flow card.
 * Hover is a preview that closes when the pointer leaves that pin.
 * Right-click stays open until Close.
 */

export const EMPTY_TRAFFIC_FLOW_OPEN = { pinId: null, sticky: false };

function asOpenState(state) {
  if (!state || typeof state !== "object") return { ...EMPTY_TRAFFIC_FLOW_OPEN };
  return {
    pinId: state.pinId != null && String(state.pinId).trim() ? String(state.pinId) : null,
    sticky: Boolean(state.sticky),
  };
}

function asPinId(value) {
  const id = String(value || "").trim();
  return id || null;
}

/**
 * @param {{ pinId?: string | null, sticky?: boolean }} state
 * @param {{ type: "hover" | "leave" | "sticky" | "close", pinId?: string | null }} action
 */
export function nextTrafficFlowOpen(state, action) {
  const cur = asOpenState(state);
  const pinId = asPinId(action?.pinId);
  switch (action?.type) {
    case "hover":
      if (cur.sticky) return cur;
      if (!pinId) return cur;
      if (cur.pinId === pinId && !cur.sticky) return cur;
      return { pinId, sticky: false };
    case "leave":
      if (cur.sticky) return cur;
      if (!pinId || cur.pinId !== pinId) return cur;
      return { pinId: null, sticky: false };
    case "sticky":
      if (!pinId) return cur;
      if (cur.pinId === pinId && cur.sticky) return cur;
      return { pinId, sticky: true };
    case "close":
      return { pinId: null, sticky: false };
    default:
      return cur;
  }
}
