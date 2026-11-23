import { parseDeliverableIdsFromFileName } from "./uploadClassification.js";
import { locationIdsFromText } from "./trjLocationIds.js";
import { acceptedClassVolume, algClass15MinuteBucket, algClassPendingCount } from "./algClassReportData.js";

export function locationIdFromAlgFileName(fileName) {
  return parseDeliverableIdsFromFileName(fileName).locationId || "";
}

export function projectIdFromAlgFileName(fileName) {
  return parseDeliverableIdsFromFileName(fileName).projectId || "";
}

function projectKey(value) {
  return String(value ?? "").trim().toUpperCase();
}

/** The file name or the sheet names a project that is not the one typed in the TRJ upload. */
function algProjectMismatch(report, projectId) {
  const typed = projectKey(projectId);
  if (!typed) return "";
  const found = [report?.projectId, report?.sheetProjectId].map(projectKey).find((key) => key && key !== typed);
  if (!found) return "";
  return "Project ID mismatch. Please upload a file with the matching Project ID.";
}

/** The first project mismatch among the selected reports, or "". */
export function algProjectMismatchError(reports, projectId) {
  for (const report of Array.isArray(reports) ? reports : []) {
    const error = algProjectMismatch(report, projectId);
    if (error) return error;
  }
  return "";
}

export function locationKey(value) {
  const text = String(value ?? "").trim().toLowerCase();
  return /^\d+$/.test(text) ? String(Number(text)) : text;
}

/** Location IDs the user typed in the TRJ upload, without blanks or repeats. */
export function typedAlgLocationIds(values) {
  const seen = new Set();
  const ids = [];
  for (const value of Array.isArray(values) ? values : []) {
    const id = String(value ?? "").trim();
    const key = locationKey(id);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    ids.push(id);
  }
  return ids;
}

export function algUploadCountMessage(locationIds) {
  const ids = typedAlgLocationIds(locationIds);
  if (!ids.length) return "";
  const fileLabel = ids.length === 1 ? "file" : "files";
  const locationLabel = ids.length === 1 ? "location ID" : "location IDs";
  return `Upload ${ids.length} ALG report ${fileLabel} at the same time. This TRJ upload has ${ids.length} ${locationLabel}: ${ids.join(", ")}.`;
}

export function validateAlgReportSelection(reports, locationIds, projectId = "") {
  const files = Array.isArray(reports) ? reports : [];
  const typed = typedAlgLocationIds(locationIds);
  if (!typed.length) return "This TRJ upload has no location IDs to match.";
  if (files.length !== typed.length) {
    return `Upload ${typed.length} ALG report files at the same time. ${files.length} selected.`;
  }
  const typedKeys = new Set(typed.map(locationKey));
  const seen = new Set();
  for (const report of files) {
    const fileName = report?.fileName || "An ALG report file";
    const projectError = algProjectMismatch(report, projectId);
    if (projectError) return projectError;
    const locationId = String(report?.locationId || "").trim();
    if (!locationId) return `${fileName} has no location ID in the file name.`;
    const key = locationKey(locationId);
    if (seen.has(key)) return `Location ${locationId} is on more than one ALG report file.`;
    if (!typedKeys.has(key)) {
      return `${fileName} has location ${locationId}, which is not one of this TRJ upload's location IDs: ${typed.join(", ")}.`;
    }
    seen.add(key);
  }
  return "";
}

/** Use the typed spelling of each location ID, in the order the user typed them. */
export function withTypedLocationIds(reports, locationIds) {
  const typed = typedAlgLocationIds(locationIds);
  const orderByKey = new Map(typed.map((id, index) => [locationKey(id), index]));
  return (Array.isArray(reports) ? reports : [])
    .map((report) => {
      const index = orderByKey.get(locationKey(report?.locationId));
      return { ...report, locationId: index === undefined ? report?.locationId : typed[index] };
    })
    .sort((left, right) => (
      (orderByKey.get(locationKey(left.locationId)) ?? 0) - (orderByKey.get(locationKey(right.locationId)) ?? 0)
    ));
}

/** The location an ALG report's notes point to, if it is one of the TRJ upload's locations. */
function notesLocationId(report, typed) {
  const typedByKey = new Map(typed.map((id) => [locationKey(id), id]));
  for (const id of locationIdsFromText(report?.notes)) {
    const hit = typedByKey.get(locationKey(id));
    if (hit) return hit;
  }
  return "";
}

function fileNameLocationId(report, typed) {
  const typedByKey = new Map(typed.map((id) => [locationKey(id), id]));
  return typedByKey.get(locationKey(report?.locationId)) || "";
}

/** Resolve the TRJ source from Notes when they match, otherwise fall back to the filename ID. */
export function resolveAlgReportLocations(reports, locationIds, { edited = false } = {}) {
  const files = Array.isArray(reports) ? reports : [];
  if (edited) return { reports: files, error: "" };
  const typed = typedAlgLocationIds(locationIds);
  const resolved = [];
  for (const report of files) {
    const locationId = notesLocationId(report, typed) || fileNameLocationId(report, typed);
    if (!locationId) {
      return {
        reports: files,
        error: `Could not find the location for ${report?.fileName || "an ALG report file"}. Neither its notes nor its file-name location ID matches one of this TRJ upload's location IDs: ${typed.join(", ")}.`,
      };
    }
    resolved.push({ ...report, locationId });
  }
  return { reports: resolved, error: "" };
}

/** ATR through-directions travel as a pair: north/south or east/west. */
export const ALG_DIRECTION_PAIRS = [
  ["NT", "ST"],
  ["ET", "WT"],
];

export function algPairKey(pair) {
  return (Array.isArray(pair) ? pair : []).join("/");
}

export function algPairFromKey(key) {
  return ALG_DIRECTION_PAIRS.find((pair) => algPairKey(pair) === key) || ALG_DIRECTION_PAIRS[0];
}

/** Directions to read from the TRJ data so a pair can be shown without another request. */
export function trjMovementsForReport(report) {
  const own = Array.isArray(report?.movements) ? report.movements : [];
  const classMovements = algClassSheetsOf(report).map((sheet) => String(sheet.sheetName).trim().toUpperCase());
  return [...new Set([...ALG_DIRECTION_PAIRS.flat(), ...own, ...classMovements])];
}

/** The report's dates plus the dates listed on its Class sheets. */
export function trjDatesForReport(report) {
  const own = Array.isArray(report?.dates) ? report.dates : [];
  const classDates = algClassSheetsOf(report).flatMap((sheet) => sheet.dates || []);
  return [...new Set([...own, ...classDates])].sort();
}

/** The Class sheets of an ALG report file. Each sheet is named by its movement. */
export function algClassSheetsOf(report) {
  return (Array.isArray(report?.classSheets) ? report.classSheets : []).filter((sheet) => sheet?.sheetName);
}

function pairVolume(intervals, pair) {
  let total = 0;
  for (const interval of Array.isArray(intervals) ? intervals : []) {
    for (const movement of pair) total += Number(interval?.movement_counts?.[movement] || 0);
  }
  return total;
}

/** The ATR pair that actually has TRJ volume. Falls back to the report's pair when both are empty. */
export function detectedAlgDirectionPair(intervals, fallback) {
  const preferred = ALG_DIRECTION_PAIRS.find((pair) => algPairKey(pair) === algPairKey(fallback))
    || ALG_DIRECTION_PAIRS[0];
  let best = preferred;
  let bestVolume = pairVolume(intervals, preferred);
  for (const pair of ALG_DIRECTION_PAIRS) {
    const volume = pairVolume(intervals, pair);
    if (volume > bestVolume) {
      best = pair;
      bestVolume = volume;
    }
  }
  return best;
}

function algReportDirectionSignature(report) {
  const source = JSON.stringify({
    fileName: report?.fileName || "",
    locationId: report?.locationId || "",
    dates: report?.dates || [],
    movements: report?.movements || [],
    algorithmCounts: report?.algorithmCounts || {},
    manualCounts: report?.manualCounts || {},
    classSheets: (report?.classSheets || []).map((sheet) => ({
      sheetName: sheet?.sheetName || "",
      dates: sheet?.dates || [],
      manualCounts: sheet?.manualCounts || {},
      manualTotals: sheet?.manualTotals || {},
    })),
  });
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export function algManualMovements(location) {
  if (Array.isArray(location?.manual_movements) && location.manual_movements.length) {
    return location.manual_movements;
  }
  return Array.isArray(location?.movements) ? location.movements : [];
}

export function algAlgorithmMovements(location) {
  if (Array.isArray(location?.algorithm_movements) && location.algorithm_movements.length) {
    return location.algorithm_movements;
  }
  return algManualMovements(location);
}

/** When Algorithm Counts headers and Manual Counts headers differ, the view stays locked. */
export function algDirectionMismatchMessage(location) {
  if (!location?.direction_required || location?.direction_selected) return "";
  return "TRJ and ALG Report directions do not match. Choose the direction to use before reviewing.";
}

/** Remap both TRJ and ALG manual values by their original column position to the chosen pair. */
export function remapAlgLocation(location, displayPair) {
  if (!Array.isArray(location?.source_intervals) || !location.source_pair?.length) return location;
  const sourcePair = location.source_pair;
  const sourceManualPair = location.source_manual_movements || location.manual_movements || [];
  const directionRequired = location.direction_required
    ?? (sourceManualPair.length > 0 && algPairKey(sourcePair) !== algPairKey(sourceManualPair));
  const pair = Array.isArray(displayPair) && displayPair.length === sourcePair.length
    ? displayPair
    : null;
  const algorithmPair = pair || sourcePair;
  const manualPair = pair || sourceManualPair;
  const classSheets = pair
    ? (location.class_sheets || []).map((sheet) => {
      const sourceMovement = String(sheet?.sheetName || "").trim().toUpperCase();
      const index = sourceManualPair.findIndex(
        (movement) => String(movement || "").trim().toUpperCase() === sourceMovement,
      );
      return index >= 0 && pair[index]
        ? { ...sheet, sheetName: pair[index] }
        : sheet;
    })
    : location.class_sheets;
  return {
    ...location,
    source_manual_movements: sourceManualPair,
    direction_required: directionRequired,
    direction_selected: Boolean(pair) || !directionRequired,
    algorithm_movements: algorithmPair,
    manual_movements: manualPair,
    class_sheets: classSheets,
    movements: algorithmPair,
    intervals: location.source_intervals.map((interval) => ({
      ...interval,
      movement_counts: Object.fromEntries(
        algorithmPair.map((movement, index) => [movement, interval.movement_counts?.[sourcePair[index]] ?? 0]),
      ),
    })),
  };
}

/** Remap the workbook's manual columns by position when the user chooses a display direction. */
export function remapAlgManualCounts(manualCounts, location) {
  const sourcePair = location?.source_manual_movements || [];
  const displayPair = algManualMovements(location);
  if (!sourcePair.length || !displayPair.length || algPairKey(sourcePair) === algPairKey(displayPair)) {
    return manualCounts || {};
  }
  return Object.fromEntries(Object.entries(manualCounts || {}).map(([time, counts]) => [
    time,
    Object.fromEntries(displayPair.map((movement, index) => [
      movement,
      counts?.[sourcePair[index]] ?? "",
    ])),
  ]));
}

/** One ALG location built from the TRJ counts of its matched dim_loc. */
export function algLocationFromTrj(report, trjIntervals) {
  const manualMovements = Array.isArray(report?.movements) ? report.movements : [];
  const fallback = ALG_DIRECTION_PAIRS.find((pair) => algPairKey(pair) === algPairKey(manualMovements))
    || ALG_DIRECTION_PAIRS[0];
  const sourcePair = detectedAlgDirectionPair(trjIntervals, fallback);
  const directionMatches = algPairKey(sourcePair) === algPairKey(manualMovements);
  return remapAlgLocation({
    location_id: report.locationId,
    movements: sourcePair,
    manual_movements: manualMovements,
    source_manual_movements: manualMovements,
    algorithm_movements: sourcePair,
    source_pair: sourcePair,
    source_intervals: Array.isArray(trjIntervals) ? trjIntervals : [],
    direction_report_signature: algReportDirectionSignature(report),
    class_sheets: algClassSheetsOf(report),
    direction_pairs: ALG_DIRECTION_PAIRS,
    direction_required: !directionMatches,
    intervals: [],
  }, directionMatches ? sourcePair : null);
}

/** The view shows Algorithm Counts read from the TRJ data saved for each location. */
export function algResultFromTrj(reports, runTransId, intervalsByLocation) {
  return {
    ok: true,
    run_trans_id: runTransId,
    locations: (Array.isArray(reports) ? reports : []).map((report) => (
      algLocationFromTrj(report, intervalsByLocation?.[report.locationId])
    )),
  };
}

export function reviewStorageKey(locationId, rowKey) {
  return `${locationId}::${rowKey}`;
}

export function hasManualCount(manual) {
  return Boolean(manual)
    && Object.values(manual).some((value) => value !== null && value !== undefined && value !== "");
}

function algVolumeTimeKey(value) {
  const bucket = algClass15MinuteBucket(value);
  return bucket ? bucket.slice(0, 16) : "";
}

/** "2026-05-05T07:00:00" -> "05/05/2026 7:00", the TIME column text. */
export function formatAlgIntervalStart(value) {
  const key = algVolumeTimeKey(value) || String(value || "");
  const match = key.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return String(value || "");
  const [, year, month, day, hour, minute] = match;
  return `${month}/${day}/${year} ${Number(hour)}:${minute}`;
}

/** Manual counts of a saved location, keyed by interval time like a fresh upload. */
export function savedManualCounts(location) {
  const manualByTime = {};
  for (const interval of Array.isArray(location?.intervals) ? location.intervals : []) {
    const key = algVolumeTimeKey(interval?.interval_start);
    if (key) manualByTime[key] = interval.manual_counts || {};
  }
  return manualByTime;
}

/** Accept or Reject every volume row of this location that has a manual count. */
export function volumeDecisionsForAll(location, manuals, decision) {
  const next = {};
  const locationId = location?.location_id || "";
  for (const row of rowsForAlgLocation(location?.intervals, manuals)) {
    if (hasManualCount(row.manual)) next[reviewStorageKey(locationId, row.key)] = decision;
  }
  return next;
}

export function rowsForAlgLocation(intervals, manualCounts) {
  const rowsByTime = new Map();
  for (const interval of Array.isArray(intervals) ? intervals : []) {
    const key = algVolumeTimeKey(interval?.interval_start);
    if (key) rowsByTime.set(key, { key, interval, manual: null });
  }
  for (const [rawKey, manual] of Object.entries(manualCounts || {})) {
    const key = algVolumeTimeKey(rawKey);
    if (!key) continue;
    const row = rowsByTime.get(key) || { key, interval: null, manual: null };
    row.manual = manual;
    rowsByTime.set(key, row);
  }
  return [...rowsByTime.values()].sort((left, right) => left.key.localeCompare(right.key));
}

function locationNeedsReview(location, manualsByLocation, decisions) {
  if (location?.class_sheets?.length) return algClassPendingCount(location, decisions) > 0;
  const locationId = location?.location_id || "";
  const rows = rowsForAlgLocation(location?.intervals, manualsByLocation?.[locationId]);
  return rows.some(
    (row) => hasManualCount(row.manual) && !decisions?.[reviewStorageKey(locationId, row.key)],
  );
}

export function reviewProgress(locations, manualsByLocation, decisions) {
  const locationList = Array.isArray(locations) ? locations : [];
  const pendingLocations = locationList.filter(
    (location) => locationNeedsReview(location, manualsByLocation, decisions),
  ).length;
  return {
    total: locationList.length,
    reviewed: locationList.length - pendingLocations,
    complete: locationList.length > 0 && pendingLocations === 0,
  };
}

/** After a location is fully reviewed, the next unfinished one. Wraps to the first leftover. */
export function nextAlgLocationId(locations, currentId, manualsByLocation, decisions) {
  const locationList = Array.isArray(locations) ? locations : [];
  if (!locationList.length) return "";
  const currentIndex = locationList.findIndex((location) => location.location_id === currentId);
  const current = currentIndex >= 0 ? locationList[currentIndex] : null;
  if (current && locationNeedsReview(current, manualsByLocation, decisions)) {
    return current.location_id;
  }
  for (let step = 1; step <= locationList.length; step += 1) {
    const location = locationList[(Math.max(currentIndex, 0) + step) % locationList.length];
    if (locationNeedsReview(location, manualsByLocation, decisions)) return location.location_id;
  }
  return currentId || locationList[0].location_id;
}

export function reviewProgressMessage(progress) {
  if (!progress || progress.complete) return "";
  return `Reviewed ${progress.reviewed} of ${progress.total} locations. Finish stays off until every location is reviewed.`;
}

export function algLocationList(result) {
  if (Array.isArray(result?.locations) && result.locations.length) {
    return result.locations.filter((location) => location?.location_id);
  }
  if (result?.location_id && Array.isArray(result?.intervals)) {
    return [{
      location_id: result.location_id,
      movements: result.movements || [],
      intervals: result.intervals,
    }];
  }
  return [];
}

/** Saved ALG location that matches Project Explorer, or the first location when none is selected. */
export function algLocationMatchingExplorer(locations, locationId) {
  const list = Array.isArray(locations) ? locations.filter((item) => item?.location_id) : [];
  const needle = locationKey(locationId);
  if (!needle) return list[0] || null;
  return list.find((item) => locationKey(item.location_id) === needle) || null;
}

function wholeCount(value) {
  if (value == null || String(value).trim() === "") return null;
  const numeric = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(numeric) || numeric < 0) return undefined;
  return numeric;
}

function algSaveIntervalStart(row) {
  const stamp = row.interval?.interval_start || row.key;
  return algClass15MinuteBucket(stamp)
    || (typeof stamp === "string" && stamp.includes("T") ? stamp : `${row.key}:00`);
}

function algSaveMovementCount(classReview, classTotal, original, decision, manualValue) {
  if (classReview) return classTotal !== undefined ? classTotal : original;
  return decision === "accepted" && manualValue !== null ? manualValue : original;
}

/** The count the algorithm gave, even after a manual count was accepted. */
export function originalAlgorithmCount(interval, movement) {
  return interval?.original_algorithm_counts?.[movement]
    ?? interval?.movement_counts?.[movement]
    ?? 0;
}

/** The count a manual count is compared with: the volume shown when the file has Class sheets, else the TRJ count. */
export function algCompareCount(interval, movement, classReview) {
  return classReview ? interval?.movement_counts?.[movement] ?? 0 : originalAlgorithmCount(interval, movement);
}

/** Manual minus Algorithm, like the report's Difference column. Blank when there is no manual count. */
export function algDifference(manualValue, algorithmValue) {
  const manual = wholeCount(manualValue);
  if (manual == null) return "";
  const algorithm = Number(algorithmValue);
  return manual - (Number.isFinite(algorithm) ? algorithm : 0);
}

/** Difference / Manual, like the report's Percentage column. Blank without a usable manual count. */
export function algPercentage(manualValue, algorithmValue) {
  const difference = algDifference(manualValue, algorithmValue);
  if (difference === "") return "";
  const manual = wholeCount(manualValue);
  if (!manual) return "";
  const percent = (difference / manual) * 100;
  if (!Number.isFinite(percent)) return "";
  const rounded = Math.round(percent * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

export function intervalsForAlgSave(location, manualCounts, decisions) {
  const locationId = location?.location_id || "";
  const algorithmMovements = algAlgorithmMovements(location);
  const manualMovements = algManualMovements(location);
  const sourceMovements = Array.isArray(location?.source_pair) && location.source_pair.length
    ? location.source_pair
    : algorithmMovements;
  const originalTrjMovements = Object.fromEntries(algorithmMovements.map((movement, index) => [
    movement,
    sourceMovements[index] || movement,
  ]));
  const rows = rowsForAlgLocation(location?.intervals, manualCounts);
  const intervals = [];
  // With Class sheets, the volume follows the class review, not a volume decision.
  const classReview = Boolean(location?.class_sheets?.length);
  for (const row of rows) {
    const decision = classReview ? null : decisions?.[reviewStorageKey(locationId, row.key)] || null;
    const movementCounts = {};
    const originalAlgorithmCounts = {};
    const manual = {};
    for (let index = 0; index < algorithmMovements.length; index += 1) {
      const movement = algorithmMovements[index];
      const original = wholeCount(originalAlgorithmCount(row.interval, movement));
      const manualValue = wholeCount(row.manual?.[manualMovements[index] ?? movement]);
      if (original == null) {
        return { error: `The original ${movement} count at ${row.key} is invalid.` };
      }
      if (manualValue === undefined) {
        return { error: `The ${movement} count at ${row.key} must be a non-negative whole number.` };
      }
      originalAlgorithmCounts[movement] = original;
      manual[movement] = manualValue;
      const classTotal = classReview
        ? acceptedClassVolume(location, decisions, movement, row.interval?.interval_start || row.key)
        : undefined;
      movementCounts[movement] = algSaveMovementCount(
        classReview,
        classTotal,
        original,
        decision,
        manualValue,
      );
    }
    intervals.push({
      interval_start: algSaveIntervalStart(row),
      movement_counts: movementCounts,
      original_trj_movements: originalTrjMovements,
      original_algorithm_counts: originalAlgorithmCounts,
      manual_counts: manual,
      review_decision: decision,
    });
  }
  return { intervals };
}
