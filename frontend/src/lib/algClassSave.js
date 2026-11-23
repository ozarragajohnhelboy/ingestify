import {
  ALG_CLASS_KEYS,
  algClass15MinuteBucket,
  algClassDecisionKey,
  algClassDisplayCount,
  algClassSections,
} from "./algClassReportData.js";

function manualClassCount(value) {
  if (value === "" || value == null) return null;
  const numeric = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isInteger(numeric) && numeric >= 0 ? numeric : undefined;
}

function classIntervalForSave(location, section, row, decisions) {
  const movement = String(section.sheetName).trim().toUpperCase();
  const algorithmMovements = location?.algorithm_movements || location?.movements || [];
  const sourceMovements = location?.source_pair || algorithmMovements;
  const movementIndex = algorithmMovements.findIndex(
    (value) => String(value || "").trim().toUpperCase() === movement,
  );
  const originalTrjMovement = movementIndex >= 0
    ? String(sourceMovements[movementIndex] || movement).trim().toUpperCase()
    : movement;
  const decision = decisions?.[algClassDecisionKey(location.location_id, section.sheetName, row.key)] || null;
  const manual = {};
  for (const classKey of ALG_CLASS_KEYS) {
    const value = manualClassCount(row.manualCounts[classKey]);
    if (value === undefined) {
      return { error: `The ${section.sheetName} ${classKey} manual count at ${row.dateTime} must be a non-negative whole number.` };
    }
    manual[classKey] = value;
  }
  const hasManual = Object.values(manual).some((value) => value !== null);
  if (hasManual && !decision) {
    return { error: `${section.sheetName} at ${row.dateTime} still needs Accept or Reject.` };
  }
  return {
    interval: {
      interval_start: algClass15MinuteBucket(row.key) || row.key,
      movement,
      original_trj_movement: originalTrjMovement,
      original_class_counts: { ...(row.originalCounts || row.counts) },
      algorithm_class_counts: { ...row.counts },
      manual_class_counts: manual,
      applied_class_edits: row.appliedClassEdits || [],
      class_counts: Object.fromEntries(
        ALG_CLASS_KEYS.map((classKey) => [classKey, Number(algClassDisplayCount(row, classKey, decision)) || 0]),
      ),
      review_decision: decision,
    },
  };
}

/** The class rows to save for one location: { classIntervals } or { error }. */
export function classIntervalsForAlgSave(location, decisions) {
  const classIntervals = [];
  for (const section of algClassSections(location)) {
    for (const row of section.rows) {
      const built = classIntervalForSave(location, section, row, decisions);
      if (built.error) return { error: built.error };
      classIntervals.push(built.interval);
    }
  }
  return { classIntervals };
}
