/**
 * Which files an edit on one pin's In/Out slot writes to.
 *
 * Mirrors how the screen builds a pin's file: an ATR pin follows Volume or the
 * checked classes, a TMC pin follows the checked vehicle types. Only the files
 * the screen is showing (the scoped days) take part, so the number the user
 * typed is the number the slot shows afterwards.
 */
import { atrEditLoc, tmcEditClassKey } from "./allFlowEditApply.js";
import { planSlotEdit } from "./allFlowEditPlan.js";
import { resolveAtrFilesForPin } from "./atrView.js";
import {
  flowFileLocIndexes,
  flowFilesForPin,
  isAtrLocIndex,
  resolveFilesForPin,
} from "./flowCompareCore.js";

function atrSources(code, files, { volumeOn, classes }) {
  const matched = resolveAtrFilesForPin(code, files);
  if (volumeOn) {
    return matched.map((file) => ({
      study: "atr", loc: atrEditLoc(file), file, mode: "series", classKey: "",
    }));
  }
  if (!classes?.length) return [];
  return matched
    .filter((file) => file.class_series)
    .map((file) => ({
      study: "atr", loc: atrEditLoc(file), file, mode: "class", classKeys: classes,
    }));
}

function tmcSources(code, files, filesByLoc, selectedTypes) {
  const pool = flowFilesForPin(filesByLoc, code, files);
  const sources = [];
  for (const file of resolveFilesForPin(code, selectedTypes, pool)) {
    const loc = flowFileLocIndexes(file.file_name)[0];
    if (loc) sources.push({ study: "tmc", loc, file, mode: "series", classKey: tmcEditClassKey(file) });
  }
  return sources;
}

export function editSourcesForPin({
  code,
  scopedFiles,
  scopedAtrFiles,
  filesByLoc,
  selectedTypes,
  volumeOn,
  classes,
  atrIsTimeBasis,
}) {
  if (isAtrLocIndex(code)) return atrSources(code, scopedAtrFiles, { volumeOn, classes });
  if (atrIsTimeBasis) return [];
  return tmcSources(code, scopedFiles, filesByLoc, selectedTypes);
}

/** Clean "1,234" or " 56 " typed into a count box. Null when it is not a whole number. */
export function parseEditedCount(raw) {
  const text = String(raw ?? "").trim().replace(/,/g, "");
  return /^\d+$/.test(text) ? Number(text) : null;
}

/**
 * Plan the change for one edited slot. `edit` is { code, slotKey, raw, fromMin, toMin, labels? }
 * plus the same context editSourcesForPin takes. `labels` limits the edit to the
 * interval labels of the file the view shows.
 */
export function planPinSlotEdit({ edit, ...context }) {
  const target = parseEditedCount(edit.raw);
  if (target == null) return [];
  const sources = editSourcesForPin({ ...context, code: edit.code });
  return planSlotEdit({
    sources,
    slotKey: edit.slotKey,
    window: { fromMin: edit.fromMin, toMin: edit.toMin, labels: edit.labels },
    target,
  });
}
