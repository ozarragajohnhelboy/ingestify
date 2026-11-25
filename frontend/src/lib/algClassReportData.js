export const ALG_CLASS_KEYS = Array.from({ length: 13 }, (_, index) => `FHWA${index + 1}`);

function algClassDateKey(timestamp) {
  const match = String(timestamp || "").match(/^(\d{4}-\d{2}-\d{2})T/);
  return match?.[1] || "";
}

/** Snap a clock to the nearest 15-minute ALG slot. Excel serial times often land on 0:29 / 0:44. */
export function algClass15MinuteBucket(timestamp) {
  const match = String(timestamp || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return "";
  const [, year, month, day, hour, minute] = match;
  const roundedMinutes = Math.round((Number(hour) * 60 + Number(minute)) / 15) * 15;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)) + roundedMinutes * 60 * 1000)
    .toISOString()
    .slice(0, 19);
}

function algClassTimeLabel(timestamp) {
  const match = String(timestamp || "").match(/^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})/);
  if (!match) return String(timestamp || "");
  return `${Number(match[1])}:${match[2]}`;
}

function algClassDateLabel(dateKey) {
  const match = String(dateKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return String(dateKey || "");
  return `${Number(match[2])}/${Number(match[3])}/${match[1]}`;
}

function emptyAlgClassReportRow(bucket) {
  const date = algClassDateKey(bucket);
  return {
    key: bucket,
    date,
    time: algClassTimeLabel(bucket),
    dateTime: `${algClassDateLabel(date)} ${algClassTimeLabel(bucket)}`,
    counts: Object.fromEntries(ALG_CLASS_KEYS.map((key) => [key, 0])),
    manualCounts: Object.fromEntries(ALG_CLASS_KEYS.map((key) => [key, ""])),
  };
}

function hasManualValue(manualCounts) {
  return Object.values(manualCounts || {}).some((value) => value !== "" && value != null);
}

/** The sheet's own TIME rows, each with its manual FHWA counts. */
function algClassRowsFromSheet(classIntervals, classManualCounts) {
  const byBucket = new Map();
  for (const interval of Array.isArray(classIntervals) ? classIntervals : []) {
    const bucket = algClass15MinuteBucket(interval);
    if (bucket && !byBucket.has(bucket)) byBucket.set(bucket, emptyAlgClassReportRow(bucket));
  }
  for (const [interval, counts] of Object.entries(classManualCounts || {})) {
    const row = byBucket.get(algClass15MinuteBucket(interval));
    if (!row) continue;
    for (const key of ALG_CLASS_KEYS) {
      if (counts?.[key] !== undefined) row.manualCounts[key] = counts[key];
    }
  }
  return byBucket;
}

/** TRJ class counts of one movement, keyed by 15-minute bucket. They come from the location's TRJ intervals. */
function algClassCountsByBucket(trjIntervals, movement) {
  const byBucket = new Map();
  for (const interval of Array.isArray(trjIntervals) ? trjIntervals : []) {
    const classCounts = interval?.class_counts?.[movement];
    const bucket = algClass15MinuteBucket(interval?.interval_start);
    if (classCounts && bucket) byBucket.set(bucket, classCounts);
  }
  return byBucket;
}

/** A saved sheet keeps the TRJ counts it was finished with, so it needs no TRJ intervals. */
function algClassCountsForSheet(trjIntervals, classSheet, trjMovement) {
  if (classSheet?.trjCounts) return new Map(Object.entries(classSheet.trjCounts));
  return algClassCountsByBucket(trjIntervals, trjMovement);
}

function algClassOriginalCountsForSheet(trjIntervals, classSheet, trjMovement) {
  if (classSheet?.originalTrjCounts) return new Map(Object.entries(classSheet.originalTrjCounts));
  const byBucket = new Map();
  for (const interval of Array.isArray(trjIntervals) ? trjIntervals : []) {
    const bucket = algClass15MinuteBucket(interval?.interval_start);
    const counts = interval?.original_class_counts_by_movement?.[trjMovement]
      || interval?.class_counts?.[trjMovement];
    if (bucket && counts) byBucket.set(bucket, counts);
  }
  return byBucket;
}

/**
 * The TRJ movement a Class sheet reads. The sheet is named by the movement shown on Algorithm Counts,
 * which can be relabeled from the TRJ movement with the direction picker.
 */
export function algClassTrjMovement(location, sheetName) {
  const name = String(sheetName || "").trim().toUpperCase();
  const shown = location?.algorithm_movements;
  const source = location?.source_pair;
  const index = Array.isArray(shown) ? shown.findIndex((movement) => String(movement).toUpperCase() === name) : -1;
  return index >= 0 && Array.isArray(source) && source[index] ? String(source[index]).toUpperCase() : name;
}

/** Rows of one Class sheet: its TIME rows, the location's TRJ class counts for that movement, and its manual counts. */
export function buildAlgClassReportRows(trjIntervals, classSheet, trjMovement = classSheet?.sheetName) {
  const movement = String(trjMovement || "").trim().toUpperCase();
  const rows = algClassRowsFromSheet(classSheet?.intervals, classSheet?.manualCounts);
  if (!movement) return [];
  const countsByBucket = algClassCountsForSheet(trjIntervals, classSheet, movement);
  const originalCountsByBucket = algClassOriginalCountsForSheet(trjIntervals, classSheet, movement);
  const editsByBucket = new Map();
  for (const interval of Array.isArray(trjIntervals) ? trjIntervals : []) {
    const bucket = algClass15MinuteBucket(interval?.interval_start);
    const edits = interval?.applied_class_edits_by_movement?.[movement];
    if (bucket && edits) editsByBucket.set(bucket, edits);
  }
  for (const [bucket, edits] of Object.entries(classSheet?.appliedClassEdits || {})) {
    editsByBucket.set(bucket, edits);
  }
  for (const [bucket, row] of rows) {
    const classCounts = countsByBucket.get(bucket);
    if (!classCounts) continue;
    for (const key of ALG_CLASS_KEYS) row.counts[key] = Number(classCounts[key]) || 0;
    const originalCounts = originalCountsByBucket.get(bucket) || classCounts;
    row.originalCounts = Object.fromEntries(
      ALG_CLASS_KEYS.map((key) => [key, Number(originalCounts[key]) || 0]),
    );
    row.appliedClassEdits = editsByBucket.get(bucket) || [];
  }
  return [...rows.values()].sort((left, right) => left.key.localeCompare(right.key));
}

/** Rows of every Class sheet of a location, each with the TRJ movement it reads. */
export function algClassSections(location) {
  return (location?.class_sheets || []).map((sheet) => {
    const trjMovement = algClassTrjMovement(location, sheet.sheetName);
    return {
      ...sheet,
      trjMovement,
      rows: buildAlgClassReportRows(location?.source_intervals, sheet, trjMovement),
    };
  });
}

export function algClassDecisionKey(locationId, sheetName, rowKey) {
  return `${locationId}|${sheetName}|${rowKey}`;
}

/** The TRJ count in an Accepted row is replaced by the manual count. Otherwise the TRJ count stays. */
export function algClassDisplayCount(row, classKey, decision) {
  const manualValue = row.manualCounts[classKey];
  if (decision === "accepted" && manualValue !== "" && manualValue != null) return manualValue;
  return row.counts[classKey];
}

/** All classes of a row added together, as shown. This is the movement's volume once the row is accepted. */
export function algClassRowTotal(row, decision) {
  return ALG_CLASS_KEYS.reduce((total, classKey) => {
    const value = Number(algClassDisplayCount(row, classKey, decision));
    return total + (Number.isFinite(value) ? value : 0);
  }, 0);
}

/** Accept or Reject every Class row of this location that has a manual count. */
export function classDecisionsForAll(location, decision) {
  const next = {};
  for (const section of algClassSections(location)) {
    for (const row of section.rows) {
      if (hasManualValue(row.manualCounts)) {
        next[algClassDecisionKey(location.location_id, section.sheetName, row.key)] = decision;
      }
    }
  }
  return next;
}

/** How many rows with manual counts still have no Accept or Reject. */
export function algClassPendingCount(location, decisions) {
  let pending = 0;
  for (const sheet of location?.class_sheets || []) {
    for (const [bucket, row] of algClassRowsFromSheet(sheet.intervals, sheet.manualCounts)) {
      const decided = decisions?.[algClassDecisionKey(location.location_id, sheet.sheetName, bucket)];
      if (hasManualValue(row.manualCounts) && !decided) pending += 1;
    }
  }
  return pending;
}

function sumClassCounts(counts) {
  return ALG_CLASS_KEYS.reduce((total, classKey) => total + (Number(counts?.[classKey]) || 0), 0);
}

/** How much the applied class edits added to (or removed from) a row's class total. Move edits net to 0. */
export function algClassEditVolumeChange(row) {
  return row?.originalCounts ? sumClassCounts(row.counts) - sumClassCounts(row.originalCounts) : 0;
}

/**
 * How the class review sets each movement's volume, keyed by `MOVEMENT|bucket`:
 * `{ total }` for an accepted row (the sum of its classes), or `{ change }` for any other row
 * whose class edits changed its class total (the TRJ volume shifts by the same amount).
 */
function classVolumeRules(location, decisions) {
  const rules = new Map();
  for (const section of algClassSections(location)) {
    const movement = String(section.sheetName).trim().toUpperCase();
    for (const row of section.rows) {
      const key = `${movement}|${row.key}`;
      const decided = decisions?.[algClassDecisionKey(location.location_id, section.sheetName, row.key)];
      if (decided === "accepted") {
        rules.set(key, { total: algClassRowTotal(row, "accepted") });
        continue;
      }
      const change = algClassEditVolumeChange(row);
      if (change) rules.set(key, { change });
    }
  }
  return rules;
}

function volumeFromRule(rule, original) {
  if (rule.total !== undefined) return rule.total;
  return Math.max(0, (Number(original) || 0) + rule.change);
}

/**
 * The volume the class review sets for a movement at this time, or undefined when it keeps the TRJ volume.
 * `original` is the TRJ volume, which edits that add or remove counts shift.
 */
export function algClassReviewVolume(location, decisions, movement, timestamp, original) {
  const bucket = algClass15MinuteBucket(timestamp);
  if (!bucket) return undefined;
  const rule = classVolumeRules(location, decisions).get(`${String(movement || "").trim().toUpperCase()}|${bucket}`);
  return rule ? volumeFromRule(rule, original) : undefined;
}

/**
 * The volume follows the class review: an accepted class row sets its movement's count at that time to the
 * sum of its classes. Other rows keep the TRJ volume, shifted by whatever Adjust edits added or removed, so
 * the classes and the volume always agree. The TRJ count stays as the original.
 */
export function applyAlgClassToVolume(location, decisions) {
  if (!location?.class_sheets?.length) return location;
  const rules = classVolumeRules(location, decisions);
  if (!rules.size) return location;
  const intervals = (location.intervals || []).map((interval) => {
    const bucket = algClass15MinuteBucket(interval.interval_start);
    const counts = { ...interval.movement_counts };
    const originals = interval.original_algorithm_counts || interval.movement_counts || {};
    let changed = false;
    for (const movement of Object.keys(counts)) {
      const rule = rules.get(`${String(movement).trim().toUpperCase()}|${bucket}`);
      if (!rule) continue;
      counts[movement] = volumeFromRule(rule, originals[movement]);
      changed = true;
    }
    if (!changed) return interval;
    return {
      ...interval,
      movement_counts: counts,
      original_algorithm_counts: interval.original_algorithm_counts || interval.movement_counts,
    };
  });
  return { ...location, intervals };
}

/** A finished location with the Class sheets rebuilt from its saved class rows. */
export function withSavedAlgClassSheets(location) {
  if (!location?.class_intervals?.length) return location;
  return { ...location, class_sheets: savedAlgClassState(location).classSheets };
}

/** The Class sheets and Accept/Reject decisions of a finished location, rebuilt from its saved class rows. */
export function savedAlgClassState(location) {
  const sheets = new Map();
  const decisions = {};
  for (const item of Array.isArray(location?.class_intervals) ? location.class_intervals : []) {
    const bucket = algClass15MinuteBucket(item.interval_start);
    if (!bucket || !item.movement) continue;
    const sheet = sheets.get(item.movement) || {
      sheetName: item.movement,
      dates: [],
      intervals: [],
      manualCounts: {},
      trjCounts: {},
    };
    sheet.intervals.push(bucket);
    sheet.manualCounts[bucket] = Object.fromEntries(
      Object.entries(item.manual_class_counts || {}).map(([key, value]) => [key, value ?? ""]),
    );
    sheet.trjCounts[bucket] = item.algorithm_class_counts || item.original_class_counts || {};
    sheet.originalTrjCounts ||= {};
    sheet.originalTrjCounts[bucket] = item.original_class_counts || {};
    sheet.appliedClassEdits ||= {};
    sheet.appliedClassEdits[bucket] = item.applied_class_edits || [];
    sheets.set(item.movement, sheet);
    if (item.review_decision) {
      decisions[algClassDecisionKey(location.location_id, item.movement, bucket)] = item.review_decision;
    }
  }
  const classSheets = [...sheets.values()].map((sheet) => ({
    ...sheet,
    dates: [...new Set(sheet.intervals.map(algClassDateKey))].sort(),
  }));
  return { classSheets, decisions };
}
