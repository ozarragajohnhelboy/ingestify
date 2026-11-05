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
import { extractProjectCodeFromFileName } from "./uploadClassification.js";
import { filterFilesByCountDays } from "./uploadDayScope.js";

/** Project ID written in the ATR KMZ file name. Empty when the name has none. */
export function atrProjectIdFromKmzName(fileName) {
  return extractProjectCodeFromFileName(fileName) || "";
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
const ATR_PIN_CHECKED = "#b91c1c";

export function mapPinFillColor({ inScope = true, checked = false, matched = false, atr = false } = {}) {
  if (!inScope) return "#9ca3af";
  // An ATR station is red only while it has data. Without data it stays like any other empty pin.
  if (atr && matched) return checked ? ATR_PIN_CHECKED : ATR_PIN_FILL;
  if (checked) return "#d97706";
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
