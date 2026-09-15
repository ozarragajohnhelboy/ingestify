/** Staged All Flow tab load — determinate bar while files, chunk, and layout hydrate. */

export const ALL_FLOW_LOAD_STAGES = {
  files: {
    percent: 12,
    cap: 52,
    label: "Loading project files…",
  },
  bundle: {
    percent: 58,
    cap: 72,
    label: "Opening All Flow…",
  },
  layout: {
    percent: 76,
    cap: 94,
    label: "Loading saved layout…",
  },
  ready: {
    percent: 100,
    cap: 100,
    label: "Ready",
  },
};

export function clampAllFlowLoadPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

export const ALL_FLOW_LOAD_STAGE_ORDER = {
  files: 1,
  bundle: 2,
  layout: 3,
  ready: 4,
};

export function allFlowLoadStageMeta(stage) {
  return ALL_FLOW_LOAD_STAGES[stage] || ALL_FLOW_LOAD_STAGES.files;
}

/** Never move the overlay backwards (e.g. ready → layout after a background file refresh). */
export function nextAllFlowLoadStage(current, next) {
  const cur = ALL_FLOW_LOAD_STAGE_ORDER[current] || 0;
  const nxt = ALL_FLOW_LOAD_STAGE_ORDER[next] || 0;
  return nxt < cur ? current : next;
}

/** Ease the bar forward while a stage is in flight, without crossing that stage's cap. */
export function tickAllFlowLoadPercent(current, cap) {
  const cur = clampAllFlowLoadPercent(current);
  const limit = clampAllFlowLoadPercent(cap);
  if (cur >= limit) return cur;
  const remaining = limit - cur;
  return clampAllFlowLoadPercent(cur + Math.max(0.35, remaining * 0.07));
}
