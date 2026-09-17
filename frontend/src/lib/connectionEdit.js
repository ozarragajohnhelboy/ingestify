import { freeConnectionSides, locPairKey } from "./corridorOverrides.js";

const LEGS = new Set(["north", "south", "east", "west"]);
const LEG_LETTER = { north: "N", south: "S", east: "E", west: "W" };

function sanitizeFromSide(raw) {
  const side = String(raw || "").trim().toLowerCase();
  return LEGS.has(side) ? side : null;
}

export function emptyConnectionEdit() {
  return {
    selectedCorridorKey: null,
    selectedCodes: [],
    pendingTargetCode: null,
    pendingFromSide: null,
    needsFromSide: false,
  };
}

function snap(key, codes, pendingTargetCode = null, extra = {}) {
  const pendingFromSide = sanitizeFromSide(extra.pendingFromSide);
  return {
    selectedCorridorKey: key || null,
    selectedCodes: codes || [],
    pendingTargetCode: pendingTargetCode || null,
    ...extra,
    pendingFromSide,
    needsFromSide: Boolean(extra.needsFromSide) && !pendingFromSide,
  };
}

/** Persist picker state without add/reassign action fields. */
export function connectionEditState(raw) {
  return {
    selectedCorridorKey: raw?.selectedCorridorKey || null,
    selectedCodes: Array.isArray(raw?.selectedCodes) ? raw.selectedCodes.filter(Boolean) : [],
    pendingTargetCode: raw?.pendingTargetCode || null,
    pendingFromSide: sanitizeFromSide(raw?.pendingFromSide),
    needsFromSide: Boolean(raw?.needsFromSide) && !sanitizeFromSide(raw?.pendingFromSide),
  };
}

export function codesOfCorridorKey(key) {
  const parts = String(key || "")
    .split("|")
    .map((s) => String(s || "").trim())
    .filter(Boolean);
  if (parts.length !== 2 || parts[0] === parts[1]) return [];
  return parts;
}

export function selectConnectionDash(key) {
  const codes = codesOfCorridorKey(key);
  if (!codes.length) return emptyConnectionEdit();
  return snap(locPairKey(codes[0], codes[1]) || String(key), codes);
}

export function toggleConnectionDash(state, key) {
  const next = selectConnectionDash(key);
  if (!next.selectedCorridorKey) return emptyConnectionEdit();
  if (
    state?.selectedCorridorKey === next.selectedCorridorKey
    && (state.selectedCodes || []).length === 2
  ) {
    return emptyConnectionEdit();
  }
  return next;
}

export function unselectConnectionCode(state, code) {
  const drop = String(code || "").trim();
  const selected = (state?.selectedCodes || []).filter(Boolean);
  if (!drop || !selected.includes(drop)) {
    return snap(state?.selectedCorridorKey, selected);
  }
  const nextCodes = selected.filter((c) => c !== drop);
  if (!nextCodes.length) return emptyConnectionEdit();
  const pair = codesOfCorridorKey(state?.selectedCorridorKey);
  if (pair.length === 2 && pair.includes(nextCodes[0])) {
    return snap(state.selectedCorridorKey, nextCodes);
  }
  return snap(null, nextCodes);
}

/**
 * Click a location on the grid.
 * While both ends of a dash are selected, a third loc is ignored until one end is unselected.
 */
export function clickConnectionCode(state, code, { existingKey = "" } = {}) {
  const next = String(code || "").trim();
  if (!next) return snap(state?.selectedCorridorKey, state?.selectedCodes, state?.pendingTargetCode, { action: "noop" });
  const selected = (state?.selectedCodes || []).filter(Boolean);
  if (selected.includes(next)) {
    return { ...unselectConnectionCode(state, next), action: "unselect" };
  }
  if (selected.length >= 2) {
    return snap(state?.selectedCorridorKey, selected, null, { action: "need_unselect" });
  }
  if (selected.length === 1) {
    const keep = selected[0];
    if (existingKey) {
      const pair = codesOfCorridorKey(existingKey);
      return snap(existingKey, pair.length === 2 ? pair : [keep, next], null, { action: "select_existing" });
    }
    if (!state?.selectedCorridorKey && state?.needsFromSide && !sanitizeFromSide(state?.pendingFromSide)) {
      return snap(null, selected, null, {
        action: "need_from_side",
        pendingFromSide: null,
        needsFromSide: true,
      });
    }
    const nextKey = locPairKey(keep, next);
    if (state?.selectedCorridorKey) {
      const pair = codesOfCorridorKey(state.selectedCorridorKey);
      const drop = pair.find((c) => c !== keep) || "";
      return snap(nextKey, [keep, next], null, {
        action: "reassign",
        keep,
        drop,
        next,
        oldA: pair[0] || "",
        oldB: pair[1] || "",
        fromSide: sanitizeFromSide(state?.pendingFromSide) || undefined,
      });
    }
    return snap(nextKey, [keep, next], null, {
      action: "add",
      keep,
      next,
      fromSide: sanitizeFromSide(state?.pendingFromSide) || undefined,
    });
  }
  return snap(null, [next], null, { action: "pending" });
}

/** List card: remember the destination loc; the dash waits for a free N/S/E/W click. */
export function selectPendingTarget(state, code) {
  const next = String(code || "").trim();
  const selected = (state?.selectedCodes || []).filter(Boolean);
  if (!next) return snap(state?.selectedCorridorKey, selected, null, { action: "noop" });
  if (selected.includes(next)) {
    return { ...unselectConnectionCode(state, next), action: "unselect" };
  }
  if (String(state?.pendingTargetCode || "").trim() === next) {
    return snap(state?.selectedCorridorKey, selected, null, {
      action: "unselect_target",
      pendingFromSide: sanitizeFromSide(state?.pendingFromSide),
      needsFromSide: Boolean(state?.needsFromSide) && !sanitizeFromSide(state?.pendingFromSide),
    });
  }
  if (selected.length >= 2) {
    return snap(state?.selectedCorridorKey, selected, null, { action: "need_unselect" });
  }
  if (selected.length === 1) {
    if (!state?.selectedCorridorKey && state?.needsFromSide && !sanitizeFromSide(state?.pendingFromSide)) {
      return snap(state.selectedCorridorKey, selected, null, {
        action: "need_from_side",
        pendingFromSide: null,
        needsFromSide: true,
      });
    }
    return snap(state.selectedCorridorKey, selected, next, {
      action: "pending_target",
      pendingFromSide: sanitizeFromSide(state?.pendingFromSide),
      needsFromSide: false,
    });
  }
  return snap(null, [next], null, { action: "pending" });
}

/** Complete the dash onto an explicit N/S/E/W of the destination loc. */
export function clickConnectionLeg(state, targetCode, side, { pairKey = "" } = {}) {
  const target = String(targetCode || "").trim();
  const toSide = String(side || "").trim().toLowerCase();
  const selected = (state?.selectedCodes || []).filter(Boolean);
  if (!target || !LEGS.has(toSide)) {
    return snap(state?.selectedCorridorKey, selected, state?.pendingTargetCode, { action: "noop" });
  }
  const existingKey = locPairKey(
    ...(codesOfCorridorKey(state?.selectedCorridorKey || pairKey)),
  ) || String(pairKey || "").trim();
  const pairCodes = codesOfCorridorKey(existingKey);
  if (selected.length === 1 && selected[0] === target && !state?.selectedCorridorKey) {
    if (sanitizeFromSide(state?.pendingFromSide) === toSide) {
      return snap(null, selected, state?.pendingTargetCode, {
        action: "clear_from_side",
        pendingFromSide: null,
        needsFromSide: true,
      });
    }
    return snap(null, selected, state?.pendingTargetCode, {
      action: "pick_from_side",
      pendingFromSide: toSide,
      fromSide: toSide,
      needsFromSide: false,
    });
  }
  // Vacant arm with nothing selected starts a new dash from that loc/leg.
  // Do not steal that click to slide an existing neighbor dash over.
  if (selected.length === 0) {
    return snap(null, [target], null, {
      action: "pick_from_side",
      pendingFromSide: toSide,
      fromSide: toSide,
      needsFromSide: false,
    });
  }
  const onExistingDash = pairCodes.includes(target);
  const relocatingSelectedDash = onExistingDash
    && Boolean(state?.selectedCorridorKey)
    && !sanitizeFromSide(state?.pendingFromSide)
    && (
      selected.length === 2
      || (selected.length === 1 && pairCodes.includes(selected[0]))
    );
  if (relocatingSelectedDash) {
    return snap(existingKey, pairCodes, null, {
      action: "relocate",
      moveCode: target,
      toSide,
      oldA: pairCodes[0] || "",
      oldB: pairCodes[1] || "",
    });
  }
  if (selected.length !== 1 || selected[0] === target) {
    return snap(state?.selectedCorridorKey, selected, state?.pendingTargetCode, { action: "noop" });
  }
  if (!state?.selectedCorridorKey && state?.needsFromSide && !sanitizeFromSide(state?.pendingFromSide)) {
    return snap(null, selected, null, {
      action: "need_from_side",
      pendingFromSide: null,
      needsFromSide: true,
    });
  }
  const keep = selected[0];
  const nextKey = locPairKey(keep, target);
  if (state?.selectedCorridorKey) {
    const pair = codesOfCorridorKey(state.selectedCorridorKey);
    const drop = pair.find((c) => c !== keep) || "";
    return snap(nextKey, [keep, target], null, {
      action: "reassign",
      keep,
      drop,
      next: target,
      toSide,
      fromSide: sanitizeFromSide(state?.pendingFromSide) || undefined,
      oldA: pair[0] || "",
      oldB: pair[1] || "",
    });
  }
  return snap(nextKey, [keep, target], null, {
    action: "add",
    keep,
    next: target,
    toSide,
    fromSide: sanitizeFromSide(state?.pendingFromSide) || undefined,
  });
}

/**
 * Manual schematic click: first loc starts a pending dash; second loc waits
 * for a free N/S/E/W unless exactly one arm is open (then auto-attach).
 */
export function prepareConnectionDestination(
  state,
  code,
  occupiedForDest = {},
  { existingKey = "", activeForDest = null } = {},
) {
  const next = String(code || "").trim();
  const selected = (state?.selectedCodes || []).filter(Boolean);
  if (!next) {
    return snap(state?.selectedCorridorKey, selected, state?.pendingTargetCode, { action: "noop" });
  }
  if (selected.includes(next)) {
    return { ...unselectConnectionCode(state, next), action: "unselect" };
  }
  if (String(state?.pendingTargetCode || "").trim() === next) {
    return snap(state?.selectedCorridorKey, selected, null, {
      action: "unselect_target",
      pendingFromSide: sanitizeFromSide(state?.pendingFromSide),
      needsFromSide: Boolean(state?.needsFromSide) && !sanitizeFromSide(state?.pendingFromSide),
    });
  }
  if (selected.length >= 2) {
    return snap(state?.selectedCorridorKey, selected, null, { action: "need_unselect" });
  }
  if (selected.length === 0) {
    return prepareConnectionOrigin(next, occupiedForDest, { activeForSource: activeForDest });
  }
  if (existingKey) {
    const pair = codesOfCorridorKey(existingKey);
    return snap(existingKey, pair.length === 2 ? pair : [selected[0], next], null, {
      action: "select_existing",
    });
  }
  const targeted = selectPendingTarget(state, next);
  if (targeted.action === "need_from_side") return targeted;
  const free = freeConnectionSides(occupiedForDest, activeForDest);
  if (free.length === 1) {
    return clickConnectionLeg(targeted, next, free[0]);
  }
  return { ...targeted, freeSides: free };
}

/**
 * First loc of a new dash. Auto-picks the source arm when only one is free.
 */
export function prepareConnectionOrigin(code, occupiedForSource = {}, { activeForSource = null } = {}) {
  const next = String(code || "").trim();
  if (!next) return { ...emptyConnectionEdit(), action: "noop" };
  const free = freeConnectionSides(occupiedForSource, activeForSource);
  const autoSide = free.length === 1 ? free[0] : "";
  return snap(null, [next], null, {
    action: "pending",
    pendingFromSide: autoSide || null,
    needsFromSide: free.length > 1,
    freeSourceSides: free,
  });
}

export function pendingCreateCodeOf(state) {
  const codes = state?.selectedCodes || [];
  if (codes.length === 1 && !state?.selectedCorridorKey) return codes[0];
  return null;
}

export function connectionEditHint(state) {
  const codes = state?.selectedCodes || [];
  if (codes.length === 2) {
    return "Click a vacant N / S / E / W to move this dash, or unselect one location to connect somewhere else";
  }
  if (state?.pendingTargetCode) {
    return `Pick a free N, S, E, or W on Loc ${state.pendingTargetCode} (list or schematic)`;
  }
  if (codes.length === 1 && state?.selectedCorridorKey) {
    return `Pick a vacant N / S / E / W to move this dash, or a new location to reconnect Loc ${codes[0]}`;
  }
  if (codes.length === 1 && state?.needsFromSide && !state?.pendingFromSide) {
    return `Pick a free N, S, E, or W on Loc ${codes[0]} as the source leg`;
  }
  if (codes.length === 1 && state?.pendingFromSide) {
    const letter = LEG_LETTER[state.pendingFromSide] || state.pendingFromSide.toUpperCase();
    return `Source is Loc ${codes[0]} ${letter}. Pick a second location, then a free N / S / E / W`;
  }
  if (codes.length === 1) {
    return `Pick a second location from the list, then a free N / S / E / W to connect to Loc ${codes[0]}`;
  }
  return "Click a vacant N / S / E / W to move a dash, or pick two locations to add one";
}
