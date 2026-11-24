/**
 * ATR/ADT view helpers. Date and time tools follow the study on screen.
 * Overlaying a TMC KMZ on an ATR study (or ATR on TMC) must not steal that
 * study's days or times. ATR volume comes from the finished ALG report of the
 * project named in the ATR KMZ file, not the TMC project.
 */
import {
  intervalMinutes,
  isAtrLocIndex,
  mergeFlowFiles,
  pinIsAtrStation,
  toAtrLocIndex,
} from "./flowCompareCore.js";
import { atrFileForClasses } from "./atrClassGroups.js";
import { iteratePanelSections } from "./iterateDirectionCompare.js";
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
export const TMC_PIN_FILL = "#2563eb";
const ITERATE_PIN_FILL = "#d97706";

export function mapPinFillColor({ inScope = true, checked = false, matched = false, atr = false } = {}) {
  if (!inScope) return "#9ca3af";
  // Iterate selection is yellow for TMC and ATR. Idle ATR with data stays red.
  if (checked) return ITERATE_PIN_FILL;
  if (atr && matched) return ATR_PIN_FILL;
  return matched ? TMC_PIN_FILL : "#eab308";
}

/** ALG report volume files for one ATR pin code (a001). */
export function resolveAtrFilesForPin(name, files) {
  const token = String(name || "").trim().toLowerCase();
  if (!isAtrLocIndex(token)) return [];
  return (files || []).filter((file) => {
    const loc = String(file?.loc_index || "").trim().toLowerCase();
    if (loc === token) return true;
    return toAtrLocIndex(loc) === token || toAtrLocIndex(file?.location_id) === token;
  });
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

/**
 * TMC iterate already sees one row per clock time because mergeFlowFiles
 * summed each day's file. An ATR is one file with every count date, so
 * matching clock times are summed the same way before the iterate panel.
 */
export function atrFileForIterate(file) {
  if (!file) return file;
  const intervals = Array.isArray(file.intervals) ? file.intervals : [];
  const groups = new Map();
  const order = [];
  intervals.forEach((label, index) => {
    const mins = intervalMinutes(label);
    if (mins == null) return;
    if (!groups.has(mins)) {
      groups.set(mins, { label, indexes: [] });
      order.push(mins);
    }
    groups.get(mins).indexes.push(index);
  });
  if (!order.length || order.length === intervals.length) return file;

  const series = {};
  for (const mv of file.movements || []) {
    const values = file.series?.[mv]?.values || [];
    series[mv] = {
      ...(file.series?.[mv] || {}),
      values: order.map((mins) => {
        let sum = 0;
        let seen = false;
        for (const index of groups.get(mins).indexes) {
          const raw = values[index];
          if (raw === undefined) continue;
          if (raw === null) return null;
          seen = true;
          sum += Number(raw);
        }
        return seen ? sum : null;
      }),
    };
  }
  return {
    ...file,
    intervals: order.map((mins) => groups.get(mins).label),
    series,
  };
}

/**
 * TMC iterate already uses each bound's IN when the pair is not a fit.
 * ATR often has no corridor sides (one through-leg), so the TMC empty-side
 * fallback mixed IN with OUT. Same TMC tables when the pair is a fit.
 */
export function atrIteratePanelSections(boundA, boundB, connected, sideA, sideB) {
  const a = String(sideA || "").trim();
  const b = String(sideB || "").trim();
  const fit = Boolean(connected && a && b);
  return iteratePanelSections(boundA, boundB, fit, a || "north", b || "south");
}

/**
 * Which study owns Period, From/To, and count dates.
 * Overlay KMZ data is never the time basis while the other study is on screen.
 */
export function allFlowFilterStudy({ atrView = false, atrFiles, tmcFiles } = {}) {
  const atr = Array.isArray(atrFiles) && atrFiles.length > 0;
  const tmc = Array.isArray(tmcFiles) && tmcFiles.length > 0;
  if (atrView && atr) return "atr";
  if (tmc) return "tmc";
  return atr ? "atr" : "tmc";
}

/** Keep only the count days the ATR picker has selected. TMC overlay days are not this scope. */
export function atrFilesForCountDays(files, selectedDays, dayScope) {
  const list = Array.isArray(files) ? files : [];
  if (!dayScope?.showPicker) return list;
  const days = selectedDays == null ? dayScope.days : selectedDays;
  return filterFilesByCountDays(list, days, dayScope);
}

/** Sidebar label for the ATR/TMC view switch. */
export function atrViewToggleLabel(atrView) {
  return atrView ? "ATR/ADT" : "TMC";
}

/** Hover names the view the switch will show. Both sides use Show. */
export function atrViewToggleTitle(atrView) {
  return atrView ? "Show the TMC View" : "Show the ATR/ADT View";
}

/** ATR/ADT switch is red; TMC switch is yellow. */
export function atrViewToggleLabelClass(atrView, dark) {
  if (atrView) return dark ? "text-red-400" : "text-red-600";
  return dark ? "text-yellow-300" : "text-yellow-600";
}

/** Active side uses the switch color. The other side stays muted. */
export function atrViewSideLabelClass(sideIsAtr, atrView, dark) {
  if (Boolean(sideIsAtr) === Boolean(atrView)) return atrViewToggleLabelClass(atrView, dark);
  return dark ? "text-slate-400" : "text-slate-500";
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

/** Expanded Street View map pane. Follows the panorama pose, else the pin. */
export function streetPreviewFollowMapPosition(pose, lat, lng) {
  const poseLat = pose?.lat;
  const poseLng = pose?.lng;
  if (poseLat != null && poseLng != null && Number.isFinite(Number(poseLat)) && Number.isFinite(Number(poseLng))) {
    return { lat: Number(poseLat), lng: Number(poseLng) };
  }
  if (lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
    return { lat: Number(lat), lng: Number(lng) };
  }
  return null;
}

/**
 * Location pins on the Street View follow map. TMC is always blue, ATR is
 * always red. Pins without coordinates are skipped.
 */
export function streetPreviewLocatorPins(pins, labels = {}, displayNames = {}) {
  const out = [];
  for (const pin of pins || []) {
    if (pin?.lat == null || pin?.lng == null) continue;
    const lat = Number(pin.lat);
    const lng = Number(pin.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const pinCode = String(labels?.[pin.id] || "").trim();
    const fill = pinIsAtrStation(pin, labels) ? ATR_PIN_FILL : TMC_PIN_FILL;
    const title = String(displayNames?.[pin.id] || pinCode || pin?.name || pin?.id || "").trim();
    out.push({ id: pin.id, lat, lng, fill, title });
  }
  return out;
}

/**
 * Global View rebuilds TMC files when a date picker is open, and that rebuild
 * has no ATR rows. Put each ATR pin's already-scoped volume file back. Do not
 * slice ATR again with TMC count days.
 */
export function keepAtrFilesInPinMap(built, pins, labels, atrPinFileMap) {
  const map = { ...(built || {}) };
  for (const pin of pins || []) {
    if (pin?.id == null || !pinIsAtrStation(pin, labels)) continue;
    const file = atrPinFileMap?.[pin.id];
    if (file) map[pin.id] = file;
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

function atrClassStudyActive(atrClassKeys) {
  return Boolean((atrClassKeys || []).length);
}

/**
 * Checkboxes on Global View.
 * ATR volume: Volume. ATR volume + TMC: Volume then TMC types.
 * ATR class: Volume, then TMC types, then extra declared labels.
 */
export function globalViewFlowTypes({
  tmcTypes = [],
  atrStudy = false,
  hasTmc = false,
  hasAtr = false,
  atrClassKeys = [],
  atrClassGroups = [],
} = {}) {
  const tmc = hasTmc ? uniqueLabels(tmcTypes) : [];
  const declared = uniqueLabels((atrClassGroups || []).map((group) => group.label));
  const classStudy = atrClassStudyActive(atrClassKeys);
  const atrOn = Boolean(atrStudy || hasAtr || classStudy || declared.length);
  if (!atrOn) return tmc;
  const volume = [ATR_VOLUME_TYPE];
  if (classStudy || declared.length) return uniqueLabels([...volume, ...tmc, ...declared]);
  return uniqueLabels([...volume, ...tmc]);
}

/** Shown when ATR class files exist but Volume still owns the ATR boxes. */
export function globalViewAtrClassHint({
  atrClassKeys = [],
  atrClassGroups = [],
  atrVolumeOn = false,
} = {}) {
  if (!atrClassStudyActive(atrClassKeys)) return "";
  const declared = (atrClassGroups || []).some((group) => (group?.classes || []).length);
  if (!declared) return "ATR location counts stay on Volume until classes are declared as a vehicle type.";
  if (atrVolumeOn) {
    return "ATR location counts stay on Volume while Volume is checked. Uncheck Volume to follow TMC vehicle types.";
  }
  return "";
}

/**
 * Volume stays independent of TMC vehicle types. ATR class groups follow those
 * types only after applyGlobalViewFlowTypeSelection sees Volume unchecked.
 */
export function reconcileGlobalViewFlowTypeToggle(_previous, next, _groupLabels = []) {
  return uniqueLabels(next);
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
 * Volume checked: TMC types change TMC only; ATR boxes stay on Volume.
 * Volume unchecked: ATR class groups follow the same vehicle types as TMC.
 */
export function applyGlobalViewFlowTypeSelection(next, {
  tmcTypes = [],
  atrStudy = false,
  atrClassKeys = [],
  atrClassGroups = [],
} = {}) {
  const list = uniqueLabels(next);
  const classStudy = atrClassStudyActive(atrClassKeys);
  const groups = atrClassGroups || [];
  const tmcSet = new Set(tmcTypes || []);
  const atrOn = Boolean(atrStudy || classStudy);
  const volumeChecked = list.includes(ATR_VOLUME_TYPE);
  return {
    volumeOn: atrOn ? volumeChecked : undefined,
    selectedTypes: list.filter((type) => type !== ATR_VOLUME_TYPE && tmcSet.has(type)),
    groups: classStudy
      ? groups.map((group) => ({
          ...group,
          on: volumeChecked ? false : list.includes(group.label),
        }))
      : undefined,
  };
}
