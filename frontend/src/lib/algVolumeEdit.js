import { algClass15MinuteBucket } from "./algClassReportData.js";

export const MAX_VOLUME_COUNT = 2147483647;

export function validateVolumeEdit(edit, movements) {
  if (!movements.includes(edit.direction)) return "Choose a direction.";
  if (!["move", "adjust"].includes(edit.mode)) return "Choose Move or Adjust.";
  if (edit.mode === "move" && (!movements.includes(edit.target) || edit.target === edit.direction)) {
    return "Choose a different direction to apply edits to.";
  }
  const percentage = Number(edit.percentage);
  if (String(edit.percentage ?? "").trim() === "" || !Number.isFinite(percentage)) return "Enter a valid percentage.";
  if (edit.mode === "move" && (percentage < 0 || percentage > 100)) return "Move percentage must be from 0 to 100.";
  if (edit.startTime && edit.endTime && edit.startTime > edit.endTime) return "Earliest time must be before latest time.";
  return "";
}

/** Apply to final reviewed volume; preserve originals and the per-interval operations for save validation. */
export function applyVolumeEdit(intervals, edit) {
  const movements = Object.keys(intervals[0]?.movement_counts || {});
  const error = validateVolumeEdit(edit, movements);
  if (error) throw new Error(error);
  const operation = { mode: edit.mode, direction: edit.direction, target: edit.mode === "move" ? edit.target : null, percentage: Number(edit.percentage) };
  return intervals.map((interval) => {
    const time = algClass15MinuteBucket(interval.interval_start)?.slice(0, 16);
    if (!time || (edit.startTime && time < edit.startTime.slice(0, 16)) || (edit.endTime && time > edit.endTime.slice(0, 16))) return interval;
    const counts = { ...interval.movement_counts };
    if (!(operation.direction in counts) || (operation.mode === "move" && !(operation.target in counts))) throw new Error("Direction is unavailable in this interval.");
    const basis = counts[operation.direction];
    const exact = basis * operation.percentage / 100;
    const amount = Math.sign(exact) * Math.floor(Math.abs(exact) + 0.5);
    if (operation.mode === "move") {
      counts[operation.direction] -= amount;
      counts[operation.target] += amount;
    } else {
      counts[operation.direction] = Math.max(0, basis + amount);
    }
    if (Object.values(counts).some((value) => !Number.isInteger(value) || value < 0 || value > MAX_VOLUME_COUNT)) {
      throw new Error("Edited counts must be whole numbers from 0 to 2,147,483,647.");
    }
    return { ...interval, movement_counts: counts, applied_volume_edits: [...(interval.applied_volume_edits || []), operation] };
  });
}

export function applyVolumeEdits(intervals, edits = []) {
  return edits.reduce(applyVolumeEdit, intervals);
}

/**
 * Algorithm Counts after the volume edits, before review decisions: the TRJ count (or, with Class
 * sheets, the class-review volume) with every edit applied. `builtIntervals` come from intervalsForAlgSave.
 */
export function volumeAlgorithmIntervals(builtIntervals, edits = [], classReview = false) {
  const algorithm = (builtIntervals || []).map((interval) => (
    classReview ? interval : { ...interval, movement_counts: { ...interval.original_algorithm_counts } }
  ));
  return applyVolumeEdits(algorithm, edits);
}

/**
 * The counts that are shown and saved: edited Algorithm Counts, except where the row's manual
 * counts were accepted ("Use manual counts"), which replace them like they replace the TRJ count.
 */
export function volumeIntervalsForSave(builtIntervals, edits = [], classReview = false) {
  const edited = volumeAlgorithmIntervals(builtIntervals, edits, classReview);
  if (classReview) return edited;
  return edited.map((interval) => {
    if (interval.review_decision !== "accepted") return interval;
    const counts = { ...interval.movement_counts };
    for (const movement of Object.keys(counts)) {
      const manual = interval.manual_counts?.[movement];
      if (manual !== null && manual !== undefined) counts[movement] = manual;
    }
    return { ...interval, movement_counts: counts };
  });
}

/** Time keys (YYYY-MM-DDTHH:MM) an edit's range is compared with. */
export function volumeEditTimeKey(intervalStart) {
  return algClass15MinuteBucket(intervalStart)?.slice(0, 16) || "";
}

/** Whether an interval falls in a draft/applied edit's inclusive time range. */
export function volumeEditCoversInterval(interval, edit) {
  const time = volumeEditTimeKey(interval?.interval_start);
  if (!time) return false;
  if (edit?.startTime && time < edit.startTime.slice(0, 16)) return false;
  if (edit?.endTime && time > edit.endTime.slice(0, 16)) return false;
  return true;
}

/**
 * What an Editing Panel draft does to one interval, for the table's EDIT PANEL preview:
 * null outside the time range, else { basis, target, change } (change is the direction's signed
 * change; a Move target gains -change). Until the draft is complete, change is "" and counts are unchanged.
 */
export function volumeEditRowPreview(interval, draft, movements) {
  if (!interval || !(draft?.direction || draft?.target) || !volumeEditCoversInterval(interval, draft)) return null;
  const counts = interval.movement_counts || {};
  const before = {
    basis: draft.direction ? counts[draft.direction] ?? 0 : "",
    target: draft.target ? counts[draft.target] ?? 0 : "",
  };
  if (validateVolumeEdit(draft, movements)) return { ...before, change: "" };
  try {
    const [edited] = applyVolumeEdit([interval], { ...draft, startTime: "", endTime: "" });
    const basis = edited.movement_counts[draft.direction];
    return { basis, target: draft.mode === "move" ? edited.movement_counts[draft.target] : "", change: basis - before.basis };
  } catch {
    return { ...before, change: "" };
  }
}

/** Directions an interval's applied volume edits changed (for highlighting edited cells). */
export function volumeEditedMovements(interval) {
  return new Set((interval?.applied_volume_edits || []).flatMap((edit) => [edit.direction, edit.target].filter(Boolean)));
}

export function volumeRowHasCounts(row) {
  return [...Object.values(row.interval?.movement_counts || {}), ...Object.values(row.manual || {})].some((value) => Number(value) > 0);
}
