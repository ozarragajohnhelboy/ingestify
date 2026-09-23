const HOLD_PCT = 97;
const FINAL_TICK_MS = 40;
const FINAL_PAUSE_MS = 140;

export function createUploadPhaseState() {
  return { reading: 0, parsing: 0, writing: 0 };
}

export function phasesFromBytes(done, total) {
  const ratio = total > 0 ? done / total : 0;
  return {
    reading: Math.max(0, Math.min(100, ratio * 100)),
    parsing: 0,
    writing: 0,
  };
}

/** Map HTTP upload bytes into the parsing segment (files already read client-side). */
export function phasesFromNetworkUploadBytes(
  loaded,
  total,
  { parsingStart = 45, parsingEnd = 92 } = {},
) {
  const ratio = total > 0 ? Math.min(1, loaded / total) : 0;
  return {
    reading: 100,
    parsing: Math.max(0, Math.min(100, parsingStart + ratio * (parsingEnd - parsingStart))),
    writing: 0,
  };
}

export function mergePhaseStates(prev, next) {
  const a = prev || createUploadPhaseState();
  const b = next || createUploadPhaseState();
  return {
    reading: Math.max(a.reading, b.reading),
    parsing: Math.max(a.parsing, b.parsing),
    writing: Math.max(a.writing, b.writing),
  };
}

export function phasesFromJobProgress(progress) {
  const phase = String(progress?.phase || "").toLowerCase();
  const percent = Math.max(0, Math.min(100, Number(progress?.percent) || 0));
  if (phase === "writing" || phase === "db" || phase === "db_processing") {
    return { reading: 100, parsing: 100, writing: percent };
  }
  if (phase === "parsing" || phase === "parse") {
    return { reading: 100, parsing: percent, writing: 0 };
  }
  if (phase === "reading" || phase === "read") {
    return { reading: percent, parsing: 0, writing: 0 };
  }
  return { reading: 100, parsing: 0, writing: 0 };
}

export function overallUploadPct(phases) {
  return (phases.reading + phases.parsing + phases.writing) / 3;
}

export const DEFAULT_UPLOAD_PHASE_ORDER = ["reading", "parsing", "writing"];

export function activeUploadPhase(phases, order = DEFAULT_UPLOAD_PHASE_ORDER) {
  for (const key of order) {
    if ((Number(phases?.[key]) || 0) < 100) return key;
  }
  return order[order.length - 1];
}

export function uploadPhaseLabel(phase) {
  if (phase === "reading") return "Upload";
  if (phase === "parsing") return "Parse";
  if (phase === "writing") return "DB";
  return "Processing";
}

export function buildPhasedUploadProgress(totalUnits, phases, { holdPct = HOLD_PCT, finalize = false, phaseOrder } = {}) {
  const safe = phases || createUploadPhaseState();
  let pct = overallUploadPct(safe);
  if (!finalize && holdPct != null) pct = Math.min(holdPct, pct);
  const activePhase = activeUploadPhase(safe, phaseOrder);
  return {
    total: totalUnits,
    done: (pct / 100) * totalUnits,
    phases: safe,
    activePhase,
    activeLabel: uploadPhaseLabel(activePhase),
  };
}

export function createPhasedProgressReporter(setUploadProgress, totalUnits, { monotonic = true, phaseOrder } = {}) {
  let lastPhases = createUploadPhaseState();
  return (phases, options = {}) => {
    const nextPhases = monotonic ? mergePhaseStates(lastPhases, phases) : phases || createUploadPhaseState();
    lastPhases = nextPhases;
    setUploadProgress(buildPhasedUploadProgress(totalUnits, nextPhases, { ...options, phaseOrder }));
  };
}

/** Creep the DB segment while waiting for server parse/write after bytes are sent. */
export function startServerWaitProgress(reportProgress, { tickMs = 450, maxWriting = 88 } = {}) {
  let writing = 0;
  const timer = setInterval(() => {
    writing = Math.min(maxWriting, writing + 2.2);
    reportProgress({ reading: 100, parsing: 100, writing });
  }, tickMs);
  return () => clearInterval(timer);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function animateProgressToFull(reportProgress) {
  const steps = 8;
  for (let i = 1; i <= steps; i += 1) {
    const ratio = i / steps;
    reportProgress(
      { reading: 100, parsing: 100, writing: Math.min(100, 85 + ratio * 15) },
      { finalize: i === steps },
    );
    await delay(FINAL_TICK_MS);
  }
  await delay(FINAL_PAUSE_MS);
}
