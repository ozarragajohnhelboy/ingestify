/**
 * ATR/ADT view helpers. TMC is the basis for the time scope and the count days.
 * ATR volume comes from the finished ALG report of the project named in the ATR KMZ file, not the TMC project.
 */
import {
  isAtrLocIndex,
  mergeFlowFiles,
  pinIsAtrStation,
} from "./flowCompareCore.js";
import { atrFileForClasses } from "./atrClassGroups.js";
import { extractProjectCodesFromFileName } from "./uploadClassification.js";
import { filterFilesByCountDays } from "./uploadDayScope.js";

/** Project ID written in the ATR KMZ file name. Empty when the name has none. */
export function atrProjectIdFromKmzName(fileName, preferredProjectId = "") {
  const codes = extractProjectCodesFromFileName(fileName);
  const preferred = String(preferredProjectId || "").trim().toLowerCase();
  const match = preferred ? codes.find((code) => code.toLowerCase() === preferred) : null;
  return match || codes[0] || "";
}

/** The only Flow Type an ATR has. */
export const ATR_VOLUME_TYPE = "Volume";

/**
 * Grid View volumes and tools follow the Flow Type of the current view.
 * ATR uses Volume or declared classes. TMC uses Bikes, Cars, HT, and the rest.
 */
export function flowTypeIsSelected({
  atrView = false,
  volumeOn = false,
  classes = [],
  selectedTypes = [],
} = {}) {
  if (atrView) return Boolean(volumeOn) || Boolean(classes?.length);
  return Boolean(selectedTypes?.length);
}

export function flowTypeSelectHint(atrView) {
  return atrView
    ? "Legs stay visible — check Volume or a declared class in Filters to enable volumes and tools."
    : "Legs stay visible — check Bikes, Cars, or HT in Filters to enable volumes and tools.";
}

/** Map teardrop for an ATR station, distinct from TMC blue/yellow. */
export const ATR_PIN_FILL = "#dc2626";
const ITERATE_PIN_FILL = "#d97706";

export function mapPinFillColor({ inScope = true, checked = false, matched = false, atr = false } = {}) {
  if (!inScope) return "#9ca3af";
  // Iterate selection is yellow for TMC and ATR. Idle ATR with data stays red.
  if (checked) return ITERATE_PIN_FILL;
  if (atr && matched) return ATR_PIN_FILL;
  return matched ? "#2563eb" : "#eab308";
}

/** ALG report volume files for one ATR pin code (a001). */
export function resolveAtrFilesForPin(name, files) {
  const token = String(name || "").trim().toLowerCase();
  if (!isAtrLocIndex(token)) return [];
  return (files || []).filter(
    (file) => String(file?.loc_index || "").trim().toLowerCase() === token,
  );
}

/**
 * Volume file for an ATR pin. Volume is the finished ALG total and is not mixed with class groups.
 * Class groups show the sum of those FHWA classes. Neither side is on → no counts.
 */
export function atrFileForPin(name, files, { volumeOn, classes = [] }) {
  const matched = resolveAtrFilesForPin(name, files);
  if (volumeOn) return mergeFlowFiles(matched);
  if (!classes.length) return null;
  return mergeFlowFiles(matched.map((file) => atrFileForClasses(file, classes)).filter(Boolean));
}

/** Keep only the count days the TMC picker has selected. */
export function atrFilesForCountDays(files, selectedDays, dayScope) {
  const list = Array.isArray(files) ? files : [];
  if (!dayScope?.showPicker) return list;
  const days = selectedDays == null ? dayScope.days : selectedDays;
  return filterFilesByCountDays(list, days, dayScope);
}

/** Sidebar label for the ATR/TMC view switch. */
export function atrViewToggleLabel(atrView) {
  return atrView ? "ATR/ADT view" : "TMC view";
}

/** ATR/ADT switch is red; TMC switch is yellow. */
export function atrViewToggleLabelClass(atrView, dark) {
  if (atrView) return dark ? "text-red-400" : "text-red-600";
  return dark ? "text-yellow-300" : "text-yellow-600";
}

export function atrViewToggleTrackClass(atrView, dark) {
  if (atrView) {
    return dark
      ? "justify-end border-red-400 bg-red-600"
      : "justify-end border-red-500 bg-red-600";
  }
  return dark
    ? "justify-start border-yellow-400 bg-yellow-500"
    : "justify-start border-yellow-500 bg-yellow-400";
}

/** Street View lists ATR stations in the ATR/ADT view and TMC pins everywhere else. */
export function pinsForStreetView(pins, labels, atrView) {
  return (pins || []).filter((pin) => pinIsAtrStation(pin, labels) === Boolean(atrView));
}

/**
 * Global View rebuilds TMC files when a date picker is open, and that rebuild
 * has no ATR rows. Put each ATR pin's volume file back, sliced to the same days.
 */
export function keepAtrFilesInPinMap(built, pins, labels, atrPinFileMap, selectedDays, dayScope) {
  const map = { ...(built || {}) };
  for (const pin of pins || []) {
    if (pin?.id == null || !pinIsAtrStation(pin, labels)) continue;
    const file = atrPinFileMap?.[pin.id];
    if (!file) {
      delete map[pin.id];
      continue;
    }
    const [sliced] = atrFilesForCountDays([file], selectedDays, dayScope);
    if (sliced) map[pin.id] = sliced;
    else delete map[pin.id];
  }
  return map;
}

function uniqueLabels(list) {
  const out = [];
  const seen = new Set();
  for (const item of list || []) {
    const label = String(item || "").trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push(label);
  }
  return out;
}

/**
 * Checkboxes at the top of Global View.
 * ATR volume: Volume. ATR volume + TMC: Volume then TMC types.
 * ATR class: declared groups. ATR class + TMC: TMC types, then extra declared labels.
 */
export function globalViewFlowTypes({
  tmcTypes = [],
  atrStudy = false,
  hasTmc = false,
  atrClassKeys = [],
  atrClassGroups = [],
} = {}) {
  const tmc = hasTmc ? uniqueLabels(tmcTypes) : [];
  const declared = uniqueLabels((atrClassGroups || []).map((group) => group.label));
  const classStudy = Boolean(atrStudy && (atrClassKeys || []).length);
  if (!atrStudy) return tmc;
  if (classStudy) return hasTmc ? uniqueLabels([...tmc, ...declared]) : declared;
  return hasTmc ? uniqueLabels([ATR_VOLUME_TYPE, ...tmc]) : [ATR_VOLUME_TYPE];
}

/** Which of those Global View checkboxes are on. */
export function globalViewSelectedFlowTypes({
  flowTypes = [],
  tmcSelected = [],
  atrVolumeOn = false,
  atrClassGroups = [],
} = {}) {
  const selected = new Set();
  if (atrVolumeOn) selected.add(ATR_VOLUME_TYPE);
  for (const type of tmcSelected || []) selected.add(type);
  for (const group of atrClassGroups || []) {
    if (group?.on) selected.add(group.label);
  }
  return (flowTypes || []).filter((type) => selected.has(type));
}

/**
 * Split a Global View checkbox change into Volume, TMC types, and declared class groups.
 * Volume is only written for an ATR volume study. Class studies leave Volume alone.
 */
export function applyGlobalViewFlowTypeSelection(next, {
  tmcTypes = [],
  atrStudy = false,
  atrClassKeys = [],
  atrClassGroups = [],
} = {}) {
  const list = uniqueLabels(next);
  const classStudy = Boolean(atrStudy && (atrClassKeys || []).length);
  const tmcSet = new Set(tmcTypes || []);
  return {
    volumeOn: classStudy || !atrStudy ? undefined : list.includes(ATR_VOLUME_TYPE),
    selectedTypes: list.filter((type) => type !== ATR_VOLUME_TYPE && tmcSet.has(type)),
    groups: classStudy
      ? (atrClassGroups || []).map((group) => ({ ...group, on: list.includes(group.label) }))
      : undefined,
  };
}
