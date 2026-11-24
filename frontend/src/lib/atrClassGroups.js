/**
 * ATR All Flow by class. The user checks FHWA classes and declares them as Bikes, Cars,
 * Buses, Duals, HT or TTST. Checked groups are added together, like the TMC Flow Types.
 * A group is { label, classes: ["FHWA1", ...], on }.
 */

export const ATR_CLASS_GROUP_LABELS = ["Bikes", "Cars", "Buses", "Duals", "HT", "TTST"];

/** Labels offered by the combine dropdown. Bikes has its own tab and is counted apart. */
export const ATR_COMBINE_LABELS = ATR_CLASS_GROUP_LABELS.filter((label) => label !== "Bikes");

const BIKE_CLASS_KEY = /^bikes?$/i;

function isBikeClassKey(key) {
  return BIKE_CLASS_KEY.test(String(key || "").trim());
}

/** Bike columns found in the class reports. Empty when the reports have no bike count. */
export function atrBikeClassKeys(keys) {
  return [...new Set((keys || []).filter(isBikeClassKey))];
}

/** Class keys for the Vehicles tab: everything except the bike column. */
export function atrVehicleClassKeys(keys) {
  return (keys || []).filter((key) => !isBikeClassKey(key));
}

function isBikeGroup(group) {
  return group?.label === "Bikes" && (group.classes || []).length > 0 && group.classes.every(isBikeClassKey);
}

/** True when the bike count is switched on. A Bikes group of FHWA classes does not count. */
export function atrBikesOn(groups) {
  return (groups || []).some((group) => isBikeGroup(group) && group.on);
}

/** Switch the separate bike count on or off without touching the declared vehicle groups. */
export function withAtrBikes(groups, bikeKeys, on) {
  const rest = (groups || []).filter((group) => !isBikeGroup(group));
  if (!on || !bikeKeys?.length) return rest;
  return [...rest, { label: "Bikes", classes: [...bikeKeys], on: true }];
}

export function atrClassNumber(key) {
  return Number(String(key || "").replace(/\D/g, "")) || 0;
}

function sortedClasses(keys) {
  return [...new Set(keys)].sort((a, b) => atrClassNumber(a) - atrClassNumber(b));
}

/** FHWA classes found in the finished class ALG reports of the project. */
export function atrClassKeysForFiles(files) {
  const keys = [];
  for (const file of files || []) keys.push(...(Array.isArray(file?.class_keys) ? file.class_keys : []));
  return sortedClasses(keys);
}

/** Put classes in a group. A class lives in one group, so it leaves any other group it was in. */
export function declareAtrClassGroup(groups, label, classes) {
  const moved = new Set(classes || []);
  if (!label || !moved.size) return groups || [];
  const others = (groups || [])
    .map((group) => (group.label === label
      ? group
      : { ...group, classes: group.classes.filter((key) => !moved.has(key)) }))
    .filter((group) => group.classes.length);
  const current = others.find((group) => group.label === label);
  if (!current) return [...others, { label, classes: sortedClasses(moved), on: true }];
  return others.map((group) => (group.label === label
    ? { ...group, classes: sortedClasses([...group.classes, ...moved]), on: true }
    : group));
}

export function removeAtrClassGroup(groups, label) {
  return (groups || []).filter((group) => group.label !== label);
}

export function toggleAtrClassGroup(groups, label, on) {
  return (groups || []).map((group) => (group.label === label ? { ...group, on: Boolean(on) } : group));
}

/** Classes of the groups that are switched on. */
export function activeAtrClasses(groups) {
  return sortedClasses((groups || []).filter((group) => group.on).flatMap((group) => group.classes));
}

/** Classes that are not in a declared group yet, so they can still be declared as another vehicle. */
export function undeclaredAtrClassKeys(classKeys, groups) {
  const taken = new Set((groups || []).flatMap((group) => group.classes));
  return (classKeys || []).filter((key) => !taken.has(key));
}

/** FHWA buckets used when All Flow opens an ATR class study with nothing declared yet. */
export const ATR_DEFAULT_CLASS_GROUPS = [
  { label: "Cars", numbers: [1, 2, 3] },
  { label: "Buses", numbers: [4] },
  { label: "Duals", numbers: [5, 6, 7] },
  { label: "TTST", numbers: [8, 9, 10, 11, 12, 13] },
];

/**
 * Declare the default groups from the classes actually in the files.
 * Missing classes are skipped, so a study without 8–13 has no TTST group.
 * Existing groups are left alone — Reset and × stay in the UI.
 */
export function defaultAtrClassGroups(classKeys) {
  const available = classKeys || [];
  if (!available.length) return [];
  const groups = [];
  for (const bucket of ATR_DEFAULT_CLASS_GROUPS) {
    const classes = [];
    for (const number of bucket.numbers) {
      const key = available.find((item) => atrClassNumber(item) === number);
      if (key) classes.push(key);
    }
    if (!classes.length) continue;
    groups.push({ label: bucket.label, classes: sortedClasses(classes), on: true });
  }
  return groups;
}

/** Fill defaults only when nothing is declared yet. */
export function atrClassGroupsOrDefault(groups, classKeys) {
  if ((groups || []).length) return groups;
  return defaultAtrClassGroups(classKeys);
}

const SAVED_CLASS_KEY = /^(?:FHWA(?:[1-9]|1[0-3])|BIKE)$/;

/** Drop junk so All Flow only persists real declared groups. */
export function sanitizeAtrClassGroups(groups) {
  if (!Array.isArray(groups)) return [];
  const used = new Set();
  const out = [];
  for (const group of groups) {
    const label = String(group?.label || "").trim();
    if (!ATR_CLASS_GROUP_LABELS.includes(label) || out.some((item) => item.label === label)) continue;
    const classes = sortedClasses(group.classes || []).filter((key) => {
      if (!SAVED_CLASS_KEY.test(key) || used.has(key)) return false;
      used.add(key);
      return true;
    });
    if (!classes.length) continue;
    out.push({ label, classes, on: group.on !== false });
  }
  return out;
}

function sumClassValues(byClass, classes, position) {
  let total = 0;
  let seen = false;
  for (const key of classes) {
    const raw = byClass?.[key]?.values?.[position];
    if (raw == null) continue;
    seen = true;
    total += Number(raw) || 0;
  }
  return seen ? total : null;
}

/** The file with its volume replaced by the sum of the given classes. Null when it has no class data. */
export function atrFileForClasses(file, classes) {
  if (!file?.class_series || !classes?.length) return null;
  const count = (file.intervals || []).length;
  const series = {};
  for (const [movement, byClass] of Object.entries(file.class_series)) {
    const values = [];
    for (let position = 0; position < count; position += 1) {
      values.push(sumClassValues(byClass, classes, position));
    }
    series[movement] = { values };
  }
  return { ...file, movements: Object.keys(series), series };
}
