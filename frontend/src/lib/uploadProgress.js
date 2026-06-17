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

export function activeUploadPhase(phases) {
  if (phases.reading < 100) return "reading";
  if (phases.parsing < 100) return "parsing";
  return "writing";
}

export function uploadPhaseLabel(phase) {
  if (phase === "reading") return "Uploading files";
  if (phase === "parsing") return "Parsing data";
  if (phase === "writing") return "Writing to DB";
  return "Processing";
}

export function buildPhasedUploadProgress(totalUnits, phases, { holdPct = HOLD_PCT, finalize = false } = {}) {
  const safe = phases || createUploadPhaseState();
  let pct = overallUploadPct(safe);
  if (!finalize && holdPct != null) pct = Math.min(holdPct, pct);
  const activePhase = activeUploadPhase(safe);
  return {
    total: totalUnits,
    done: (pct / 100) * totalUnits,
    phases: safe,
    activePhase,
    activeLabel: uploadPhaseLabel(activePhase),
  };
}

export function createPhasedProgressReporter(setUploadProgress, totalUnits) {
  return (phases, options = {}) => {
    setUploadProgress(buildPhasedUploadProgress(totalUnits, phases, options));
  };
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
