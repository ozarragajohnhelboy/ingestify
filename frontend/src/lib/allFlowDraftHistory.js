/**
 * Undo / redo for the spreadsheet draft. One typed cell, one import, or one
 * Reset is one step. Pure functions so the modal only holds the state.
 */

const MAX_STEPS = 200;

export function createDraftHistory(initial) {
  return { past: [], present: initial || {}, future: [] };
}

/** Record `next` as a new step. Redo steps are dropped. Same object is not a step. */
export function pushDraft(history, next) {
  if (!next || next === history.present) return history;
  const past = [...history.past, history.present].slice(-MAX_STEPS);
  return { past, present: next, future: [] };
}

export function undoDraft(history) {
  if (!history.past.length) return history;
  const present = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present,
    future: [history.present, ...history.future],
  };
}

export function redoDraft(history) {
  if (!history.future.length) return history;
  const [present, ...future] = history.future;
  return { past: [...history.past, history.present], present, future };
}

export function canUndoDraft(history) {
  return history.past.length > 0;
}

export function canRedoDraft(history) {
  return history.future.length > 0;
}
