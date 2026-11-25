import { toSearchableToken } from "./textChars.js";
import {
  connectionAxisLabel,
  directedConnectionStreams,
  isTurnConnectionSides,
} from "./iterateDirectionCompare.js";

export const FLOW_SLOT_ORDER = ["NL", "NT", "WL", "WT", "EL", "ET", "SL", "ST"];

export const SLOT_LAYOUT = {
  NL: { row: 0, col: 1, label: "NL" },
  NT: { row: 0, col: 3, label: "NT" },
  WL: { row: 1, col: 0, label: "WL" },
  WT: { row: 2, col: 0, label: "WT" },
  EL: { row: 1, col: 4, label: "EL" },
  ET: { row: 2, col: 4, label: "ET" },
  SL: { row: 4, col: 1, label: "SL" },
  ST: { row: 4, col: 3, label: "ST" },
};

/** Fractional position of each flow slot inside the 5×5 intersection block. */
export const SLOT_COORDS = {
  NL: { x: 0.34, y: 0.10 },
  NT: { x: 0.66, y: 0.10 },
  WL: { x: 0.13, y: 0.36 },
  WT: { x: 0.13, y: 0.58 },
  EL: { x: 0.87, y: 0.36 },
  ET: { x: 0.87, y: 0.58 },
  SL: { x: 0.34, y: 0.90 },
  ST: { x: 0.66, y: 0.90 },
};

/** Pixel center of a slot inside a flow grid (for absolute positioning). */
export function slotPixel(mvKey, width, height) {
  const c = SLOT_COORDS[mvKey];
  if (!c) return { x: width / 2, y: height / 2 };
  return { x: c.x * width, y: c.y * height };
}

const GRID_ROWS = 5;
const GRID_MAX = GRID_ROWS - 1;

function slotsOnEdge(edge) {
  return Object.entries(SLOT_LAYOUT).filter(([, layout]) => {
    if (edge === "right") return layout.col === GRID_MAX;
    if (edge === "left") return layout.col === 0;
    if (edge === "top") return layout.row === 0;
    if (edge === "bottom") return layout.row === GRID_MAX;
    return false;
  });
}

function edgeComparePairs(edgeA, edgeB) {
  const aSlots = slotsOnEdge(edgeA);
  const bSlots = slotsOnEdge(edgeB);
  const pairs = [];
  if (edgeA === "right" && edgeB === "left") {
    for (const [aKey, aLayout] of aSlots) {
      const match = bSlots.find(([, bLayout]) => bLayout.row === aLayout.row);
      if (match) pairs.push({ aKey, bKey: match[0] });
    }
  }
  if (edgeA === "bottom" && edgeB === "top") {
    for (const [aKey, aLayout] of aSlots) {
      const match = bSlots.find(([, bLayout]) => bLayout.col === aLayout.col);
      if (match) pairs.push({ aKey, bKey: match[0] });
    }
  }
  return pairs;
}

export const H_COMPARE_PAIRS = edgeComparePairs("right", "left");
export const V_COMPARE_PAIRS = edgeComparePairs("bottom", "top");

/** Map shared-edge slot pairs to the bound label shown on comparison badges. */
const COMPARE_BOUND_BY_SLOTS = {
  "ET|WT": "EB",
  "EL|WL": "WB",
  "ST|NT": "NB",
  "SL|NL": "SB",
};

/** NB / SB / EB / WB label for a map comparison badge (null when unknown). */
export function comparisonBadgeBoundLabel(badge) {
  if (badge?.boundLabel) return badge.boundLabel;
  const aSlot = String(badge?.aSlot || "").trim().toUpperCase();
  const bSlot = String(badge?.bSlot || "").trim().toUpperCase();
  if (!aSlot || !bSlot) return null;
  return COMPARE_BOUND_BY_SLOTS[`${aSlot}|${bSlot}`] || null;
}

const COMPARE_BOUND_SORT = { NB: 0, SB: 1, EB: 2, WB: 3 };

/** Leading NB/SB/EB/WB token (supports directed "SB → EB"). */
function comparisonBoundSortKey(label) {
  const raw = String(label || "").trim().toUpperCase();
  if (!raw) return "";
  return raw.split(/\s*→\s*/)[0].trim();
}

/** Bound tokens on a badge label (single or directed). */
export function comparisonBoundTokens(label) {
  return String(label || "")
    .split(/\s*→\s*/)
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean);
}

/** Stable NB → SB → EB → WB ordering for badge lists in the info box. */
export function sortComparisonBadgesByBound(badges) {
  return [...(badges || [])].sort((a, b) => {
    const ai = COMPARE_BOUND_SORT[comparisonBoundSortKey(comparisonBadgeBoundLabel(a))] ?? 9;
    const bi = COMPARE_BOUND_SORT[comparisonBoundSortKey(comparisonBadgeBoundLabel(b))] ?? 9;
    return ai - bi || String(a.id).localeCompare(String(b.id));
  });
}

export const PERIOD_DEFAULTS = {
  // Inclusive interval-start minutes. From/To still snap to times present in the CSV.
  // 9:45 is the last AM 15-min slot (covers 9:45–10:00); Noon starts at 10:00.
  AM: { from: 0, to: 9 * 60 + 45 }, // 12:00 am – 9:45 am
  NOON: { from: 10 * 60, to: 13 * 60 + 45 }, // 10:00 am – 1:45 pm
  PM: { from: 14 * 60, to: 23 * 60 + 45 }, // 2:00 pm – 11:45 pm
};

export const FLOW_COMPARE_PERIOD_OPTIONS = [
  { id: "AM", label: "AM" },
  { id: "NOON", label: "Noon" },
  { id: "PM", label: "PM" },
  { id: "WHOLE_DAY", label: "Whole day" },
];

export function nearestAvailableTime(target, availableTimes) {
  if (!availableTimes?.length) return target;
  return availableTimes.reduce(
    (best, x) => (Math.abs(x - target) < Math.abs(best - target) ? x : best),
    availableTimes[0],
  );
}

/**
 * Snap a period preset onto CSV interval labels.
 * Prefers the earliest/latest slots that actually fall inside the ideal window;
 * falls back to nearest overall times when the CSV has nothing in that band.
 */
export function snapPeriodToAvailableTimes(wantFrom, wantTo, availableTimes) {
  if (!availableTimes?.length) {
    return { from: wantFrom, to: wantTo };
  }
  const lo = Math.min(wantFrom, wantTo);
  const hi = Math.max(wantFrom, wantTo);
  const inWindow = availableTimes.filter((t) => t >= lo && t <= hi);
  if (inWindow.length >= 1) {
    return { from: inWindow[0], to: inWindow[inWindow.length - 1] };
  }
  const from = nearestAvailableTime(wantFrom, availableTimes);
  let to = nearestAvailableTime(wantTo, availableTimes);
  if (to < from) to = from;
  return { from, to };
}

/**
 * Split observed TMC intervals into AM, Noon, and PM windows. Clock presets
 * are the default; a missing-interval gap can mark the end of a morning block.
 * A gap that jumps from morning directly into PM leaves Noon empty instead of
 * cutting the PM data to manufacture a Noon range. Zero-count intervals remain
 * valid whenever their timestamp exists.
 */
export function deriveFlowPeriodRanges(availableTimes) {
  const times = [...new Set((availableTimes || [])
    .map(Number)
    .filter((time) => Number.isFinite(time) && time >= 0 && time < 24 * 60))]
    .sort((a, b) => a - b);
  if (!times.length) {
    return {
      AM: { from: null, to: null },
      NOON: { from: null, to: null },
      PM: { from: null, to: null },
    };
  }
  const range = (values) => values.length
    ? { from: values[0], to: values[values.length - 1] }
    : { from: null, to: null };
  const onlyInWindow = (from, to) => times.every((time) => time >= from && time <= to);
  // If the collection only has times inside one configured period, keep all
  // its intervals in that period. Gaps within that period must not create
  // artificial Noon/PM (or AM/PM) ranges.
  if (onlyInWindow(PERIOD_DEFAULTS.AM.from, PERIOD_DEFAULTS.AM.to)) {
    return { AM: range(times), NOON: range([]), PM: range([]) };
  }
  if (onlyInWindow(PERIOD_DEFAULTS.NOON.from, PERIOD_DEFAULTS.NOON.to)) {
    return { AM: range([]), NOON: range(times), PM: range([]) };
  }
  if (onlyInWindow(PERIOD_DEFAULTS.PM.from, PERIOD_DEFAULTS.PM.to)) {
    return { AM: range([]), NOON: range([]), PM: range(times) };
  }

  // A missing 15-minute slot creates spacing greater than the normal cadence.
  const gaps = [];
  for (let index = 0; index < times.length - 1; index += 1) {
    if (times[index + 1] - times[index] > 15) {
      gaps.push({ before: times[index], after: times[index + 1] });
    }
  }

  const morning = [];
  const noon = [];
  const evening = [];
  const hasNoonData = times.some((time) => (
    time >= PERIOD_DEFAULTS.NOON.from && time <= PERIOD_DEFAULTS.NOON.to
  ));
  // Only treat a long jump from the morning into PM as an AM/PM-only day
  // when there are no observed intervals in the configured Noon window.
  // This still works when there are several other gaps within AM or PM.
  const morningAfternoonGap = !hasNoonData && gaps.find(({ before, after }) => (
    before < PERIOD_DEFAULTS.NOON.from
    && after >= PERIOD_DEFAULTS.PM.from
  ));
  const morningNoonGap = !morningAfternoonGap && times[0] < PERIOD_DEFAULTS.NOON.from
    ? gaps.find(({ after }) => (
      after >= PERIOD_DEFAULTS.NOON.from
      && after < PERIOD_DEFAULTS.PM.from
    ))
    : null;

  if (morningAfternoonGap) {
    // Two observed blocks only: morning is AM, afternoon is PM, Noon is empty.
    morning.push(...times.filter((time) => time <= morningAfternoonGap.before));
    evening.push(...times.filter((time) => time >= morningAfternoonGap.after));
  } else if (morningNoonGap) {
    // Scan the ordered gaps for the first morning-to-Noon break, then use the
    // configured Noon/PM clock boundary for every interval after that break.
    // Additional gaps inside any period remain missing slots in that period;
    // they do not create extra periods or push later data into the wrong one.
    morning.push(...times.filter((time) => time <= morningNoonGap.before));
    for (const time of times.filter((value) => value >= morningNoonGap.after)) {
      if (time < PERIOD_DEFAULTS.PM.from) noon.push(time);
      else evening.push(time);
    }
  } else {
    // No morning boundary gap: keep the configured clock windows. Gaps around
    // the Noon/PM transition naturally leave one or the other period empty.
    morning.push(...times.filter((time) => time <= PERIOD_DEFAULTS.AM.to));
    noon.push(...times.filter((time) => (
      time >= PERIOD_DEFAULTS.NOON.from && time <= PERIOD_DEFAULTS.NOON.to
    )));
    evening.push(...times.filter((time) => time >= PERIOD_DEFAULTS.PM.from));
  }

  return { AM: range(morning), NOON: range(noon), PM: range(evening) };
}

/**
 * Keep From/To on a time the dropdown can show.
 * A saved minute that is not in the CSV list leaves the select blank.
 */
export function coerceFlowTimeWindow(fromMin, toMin, availableTimes, periodId = "AM") {
  if (!availableTimes?.length) {
    return { from: fromMin ?? null, to: toMin ?? null };
  }
  const has = (value) => Number.isFinite(value) && availableTimes.includes(value);
  if (has(fromMin) && has(toMin)) {
    return { from: fromMin, to: toMin };
  }
  const period = periodId === "WHOLE_DAY" || PERIOD_DEFAULTS[periodId] ? periodId : "AM";
  const want = period === "WHOLE_DAY"
    ? { from: availableTimes[0], to: availableTimes[availableTimes.length - 1] }
    : PERIOD_DEFAULTS[period];
  const snapped = snapPeriodToAvailableTimes(
    has(fromMin) ? fromMin : want.from,
    has(toMin) ? toMin : want.to,
    availableTimes,
  );
  return { from: snapped.from, to: snapped.to };
}

/** Catalog stub: counts are still on the way. Do not paint zeros over the pin. */
export function flowFileAwaitingSeries(file) {
  if (!file || file._stub) return Boolean(file);
  const hasIntervals = Array.isArray(file.intervals) && file.intervals.length > 0;
  const series = file.series;
  const hasSeries = Boolean(series && typeof series === "object" && Object.keys(series).length > 0);
  return !hasIntervals && !hasSeries;
}

/** Period preset windows overlapped by a user From–To range (manual time pick). */
export function activePeriodsForRange(fromMin, toMin, availableTimes = []) {
  if (!Number.isFinite(fromMin) || !Number.isFinite(toMin)) return ["AM"];
  if (availableTimes.length >= 2) {
    const minT = availableTimes[0];
    const maxT = availableTimes[availableTimes.length - 1];
    if (fromMin === minT && toMin === maxT) return ["WHOLE_DAY"];
  }
  const start = Math.min(fromMin, toMin);
  const end = Math.max(fromMin, toMin);
  const overlapping = Object.entries(PERIOD_DEFAULTS)
    .filter(([, { from, to }]) => start <= to && end >= from)
    .map(([key]) => key);
  return overlapping.length ? overlapping : ["AM"];
}

/**
 * Move adjacent All Flow period boundaries together so ranges stay ordered
 * without overlap. Trailing periods may be empty when an earlier period is
 * extended to the last available interval.
 */
export function adjustFlowPeriodRanges(currentRanges, periodId, side, value, availableTimes = []) {
  if (!Array.isArray(availableTimes) || availableTimes.length < 4) return null;
  const last = availableTimes.length - 1;
  const rangeIndexes = (range) => {
    if (range?.from == null || range?.to == null) return null;
    const from = availableTimes.indexOf(range.from);
    const to = availableTimes.indexOf(range.to);
    return from >= 0 && to >= from ? { from, to } : null;
  };
  const amRange = rangeIndexes(currentRanges.AM);
  const noonRange = rangeIndexes(currentRanges.NOON);
  const pmRange = rangeIndexes(currentRanges.PM);
  let amFrom = amRange?.from ?? 0;
  let amTo = amRange?.to ?? -1;
  let noonFrom = noonRange?.from ?? (amRange ? amRange.to + 1 : 0);
  let noonTo = noonRange?.to ?? (pmRange ? pmRange.from - 1 : -1);
  let pmFrom = pmRange?.from ?? last + 1;
  let pmTo = pmRange?.to ?? last;
  const chosen = availableTimes.indexOf(Number(value));
  if (chosen < 0) return null;

  const emptyRange = { from: null, to: null };
  const makeRange = (from, to) => from >= 0 && from <= to && to <= last
    ? { from: availableTimes[from], to: availableTimes[to] }
    : emptyRange;

  if (periodId === "AM" && side === "from") {
    amFrom = chosen;
    if (amTo < amFrom) amTo = amFrom;
    if (noonFrom <= amTo) noonFrom = amTo + 1;
  } else if (periodId === "AM" && side === "to") {
    amTo = Math.max(amFrom, chosen);
    noonFrom = amTo + 1;
    if (noonTo < noonFrom) noonTo = noonFrom;
    pmFrom = noonTo + 1;
  } else if (periodId === "NOON" && side === "from") {
    noonFrom = chosen;
    // Move the AM boundary up to the selected Noon start. This can make AM
    // empty when Noon is moved to the first available interval.
    amTo = Math.min(amTo, noonFrom - 1);
    if (noonTo < noonFrom) noonTo = noonFrom;
    pmFrom = noonTo + 1;
  } else if (periodId === "NOON" && side === "to") {
    // Keep the selected Noon start, even when AM is blank. The old code
    // rebuilt Noon From from AM To here, making the two controls fight each
    // other whenever AM had been set to Select.
    noonTo = Math.max(noonFrom, chosen);
    amTo = Math.min(amTo, noonFrom - 1);
    pmFrom = noonTo + 1;
  } else if (periodId === "PM" && side === "from") {
    pmFrom = chosen;
    noonTo = pmFrom - 1;
    if (noonTo < noonFrom) {
      amTo = Math.min(amTo, pmFrom - 1);
      noonFrom = amTo + 1;
    }
  } else if (periodId === "PM" && side === "to") {
    pmTo = Math.max(pmFrom, chosen);
  } else {
    return null;
  }

  return {
    AM: makeRange(amFrom, Math.min(amTo, last)),
    NOON: makeRange(Math.max(noonFrom, amTo + 1), Math.min(noonTo, last)),
    PM: makeRange(Math.max(pmFrom, noonTo + 1), Math.min(pmTo, last)),
  };
}

/** @deprecated Use activePeriodsForRange — kept for tests expecting a single closest preset. */
export function inferPeriodFromRange(fromMin, toMin, availableTimes = []) {
  const active = activePeriodsForRange(fromMin, toMin, availableTimes);
  if (active.includes("WHOLE_DAY")) return "WHOLE_DAY";
  if (active.length === 1) return active[0];
  const start = Math.min(fromMin, toMin);
  const end = Math.max(fromMin, toMin);
  let best = active[0];
  let bestOverlap = -1;
  let bestScore = Infinity;
  for (const key of active) {
    const range = PERIOD_DEFAULTS[key];
    const overlap = Math.max(0, Math.min(end, range.to) - Math.max(start, range.from));
    // Prefer the preset the range covers most; break ties by endpoint distance.
    const score = Math.abs(fromMin - range.from) + Math.abs(toMin - range.to);
    if (overlap > bestOverlap || (overlap === bestOverlap && score < bestScore)) {
      bestOverlap = overlap;
      bestScore = score;
      best = key;
    }
  }
  return best;
}

const PEDS_MOVEMENT_RE = /^(?:D(?:NE|NW|SE|SW)|[NSEW]\d*)(?:NB|SB|EB|WB)$/i;

/** Peds crosswalk columns (NEB, NWB, W2NB, DNENB, …) — not All Flow TMC. */
export function isPedsMovement(raw) {
  return PEDS_MOVEMENT_RE.test(String(raw || "").trim());
}

/** Types excluded from the Flow Comparison type picker. Totals CSVs are included. */
export const FLOW_COMPARE_SKIP_TYPES = new Set(["Others", "Peds"]);

const FLOW_TYPE_RULES = [
  { type: "TTST", pattern: /\bttst\b/ },
  { type: "Duals", pattern: /\bduals?\b/ },
  { type: "Trucks", pattern: /\b(?:trucks?|ht)\b/ },
  { type: "Buses", pattern: /\bbus(?:es)?\b/ },
  { type: "Peds", pattern: /\b(?:peds?|pedestrian)\b/ },
  { type: "Bikes", pattern: /\bbikes?\b/ },
  { type: "Cars", pattern: /\bcars?\b/ },
  { type: "Totals", pattern: /\btotals?\b/ },
  { type: "RTOR", pattern: /\brtor\b/ },
  { type: "C-E-scooter", pattern: /\bc[\s-]?e[\s-]?scooter\b/ },
  { type: "C-scooter", pattern: /\bc[\s-]?scooter\b/ },
  { type: "E-scooter", pattern: /\be[\s-]?scooter\b/ },
  { type: "Scooter", pattern: /\bscooter\b/ },
  { type: "Golf-cart", pattern: /\bgolf[\s-]?cart\b/ },
  { type: "Others", pattern: /\bothers?\b/ },
];

/**
 * Stem one word so Bike/Bikes, Bus/Buses, and similar pairs share a key.
 * @param {string} word
 */
function singularizeClassificationWord(word) {
  const w = String(word || "").toLowerCase();
  if (w.length <= 1) return w;
  if (w.endsWith("ies") && w.length > 4) return `${w.slice(0, -3)}y`;
  if (/(?:ses|xes|zes|ches|shes)$/.test(w) && w.length > 4) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) return w.slice(0, -1);
  return w;
}

/**
 * Canonical key so singular/plural/case variants match (Car ≈ Cars ≈ car).
 * @param {string} type
 */
export function normalizeClassificationTypeKey(type) {
  return String(type || "")
    .trim()
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => singularizeClassificationWord(word))
    .join(" ");
}

/**
 * Prefer the most common original spelling; break ties alphabetically.
 * @param {Map<string, number>} counts
 */
export function preferredClassificationDisplayName(counts) {
  let best = "";
  let bestCount = -1;
  for (const [type, count] of counts.entries()) {
    if (count > bestCount || (count === bestCount && type.localeCompare(best) < 0)) {
      best = type;
      bestCount = count;
    }
  }
  return best;
}

/** Strip GCS append from a basename stem: `Bobtail-001(2)` → `Bobtail-001`. */
function stripGcsAppendStem(stem) {
  return String(stem || "").replace(/\(\d+\)$/i, "").trim();
}

/**
 * Flexible type token from basename (backend ``parse_vehicle_type_token_from_filename``).
 * ``25-480042 Bobtail-001.csv`` → ``Bobtail``; ``25-480042 Fork lift Tow-003.csv`` → ``Fork lift Tow``.
 */
export function parseVehicleTypeTokenFromFileName(fileName) {
  const base = String(fileName || "")
    .replace(/\\/g, "/")
    .split("/")
    .pop();
  if (!base) return null;
  const stem = stripGcsAppendStem(base.replace(/\.[^.]+$/i, ""));
  if (/^\d{2}-\d{6}-\d+$/i.test(stem)) return null;
  const match = stem.match(/^(\d{2}-\d{6})\s+(.+?)-(\d+)$/i);
  if (!match) return null;
  const token = String(match[2] || "").trim();
  return token || null;
}

/**
 * True when a pin title looks like an auto BT stem (e.g. "26-120066 Cars-001"),
 * not a user-typed custom label. Used so Flow Type switches can refresh the title.
 */
export function isAutoFlowPinLabel(name) {
  const stem = String(name || "").trim();
  if (!stem) return false;
  return /^\d{2}-\d{6}\s+.+\-\d+$/i.test(stem);
}

/** True when a detected Flow Type should stay out of the All Flow type picker. */
export function isFlowCompareSkipType(typeName) {
  const raw = String(typeName || "").trim();
  if (!raw) return true;
  if (FLOW_COMPARE_SKIP_TYPES.has(raw)) return true;
  const searchable = toSearchableToken(raw);
  if (/\b(?:peds?|pedestrian)\b/.test(searchable)) return true;
  if (/\bothers?\b/.test(searchable)) return true;
  return false;
}

const IN_FLOW_MOVEMENTS = {
  north: ["NL", "NT", "NR", "NU", "NL2", "NT2", "NR2", "NU2"],
  south: ["SL", "ST", "SR", "SU", "SL2", "ST2", "SR2", "SU2"],
  east: ["EL", "ET", "ER", "EU", "EL2", "ET2", "ER2", "EU2"],
  west: ["WL", "WT", "WR", "WU", "WL2", "WT2", "WR2", "WU2"],
};

const OUT_FLOW_MOVEMENTS = {
  north: ["WL", "ST", "ER", "NU", "W2L2", "S2T2", "E2R2", "N2U2"],
  south: ["EL", "NT", "WR", "SU", "E2L2", "N2T2", "W2R2", "S2U2"],
  east: ["NL", "WT", "SR", "EU", "N2L2", "W2T2", "S2R2", "E2U2"],
  west: ["SL", "ET", "NR", "WU", "S2L2", "E2T2", "N2R2", "W2U2"],
};

const SLOT_FLOW = {
  NL: { dir: "south", kind: "in" },
  NT: { dir: "south", kind: "out" },
  SL: { dir: "north", kind: "out" },
  ST: { dir: "north", kind: "in" },
  WL: { dir: "east", kind: "out" },
  WT: { dir: "east", kind: "in" },
  EL: { dir: "west", kind: "in" },
  ET: { dir: "west", kind: "out" },
};

/** Human label for a grid slot's IN/OUT formula, e.g. "West-In", "East-Out". */
export function slotFlowDirectionLabel(slotKey) {
  const spec = SLOT_FLOW[String(slotKey || "").trim().toUpperCase()];
  if (!spec) return "";
  const dir = spec.dir.charAt(0).toUpperCase() + spec.dir.slice(1);
  const kind = spec.kind.charAt(0).toUpperCase() + spec.kind.slice(1);
  return `${dir}-${kind}`;
}

/** "in" | "out" for an All Flow UI slot (NL/NT/…). */
export function slotFlowKind(slotKey) {
  const spec = SLOT_FLOW[String(slotKey || "").trim().toUpperCase()];
  return spec?.kind || null;
}

/** Grid slots whose IN/OUT allowlist includes any of the given movements (after L/T/R expand). */
export function slotsAffectedByMovements(movementKeys) {
  const keys = [...(movementKeys || [])]
    .map((m) => String(m || "").trim().toUpperCase())
    .filter(Boolean);
  if (!keys.length) return [];
  return FLOW_SLOT_ORDER.filter((slotKey) => {
    const allow = expandFlowMovementAllowlist(movementsForSlot(slotKey));
    return keys.some((mv) => allow.has(mv));
  });
}

/** Movement keys (after L/T/R expand) that add up to one grid slot's IN/OUT total. */
export function slotMovementAllowlist(slotKey) {
  return expandFlowMovementAllowlist(movementsForSlot(String(slotKey || "").trim().toUpperCase()));
}

/** Microtally L/T/R only — U-turn forms stay exact-list so IN/OUT NU vs N2U2 stay distinct. */
const _FLOW_LTR_RE = /^([NSEW])(\d*)([LTR])(\d*)$/;
const _FLOW_EXTRA_LEG_MAX = 5;

/**
 * Expand an All Flow allowlist with Microtally L/T/R extra-leg aliases (N2L, E2L, …).
 * Does not invent U-turn aliases — those stay as explicitly listed (NU2 / N2U2).
 */
export function expandFlowMovementAllowlist(movements) {
  const out = new Set();
  for (const raw of movements || []) {
    const m = String(raw || "").trim().toUpperCase();
    if (!m) continue;
    out.add(m);
    const match = _FLOW_LTR_RE.exec(m);
    if (!match) continue;
    const approach = match[1];
    const turn = match[3];
    for (let n = 2; n <= _FLOW_EXTRA_LEG_MAX; n += 1) {
      out.add(`${approach}${turn}${n}`);
      out.add(`${approach}${n}${turn}`);
      out.add(`${approach}${n}${turn}${n}`);
    }
  }
  return out;
}

export function movementInFlowAllowlist(movement, allowlist) {
  const key = String(movement || "").trim().toUpperCase();
  if (!key) return false;
  if (allowlist instanceof Set) return allowlist.has(key);
  return expandFlowMovementAllowlist(allowlist).has(key);
}

export function normalizeLocIndex(raw) {
  const token = String(raw || "").trim();
  if (!token) return "";
  if (/^\d+$/.test(token)) return token.replace(/^0+(?=\d)/, "").padStart(3, "0");
  return token;
}

/** True for ATR identity codes (a001), never TMC 001. */
export function isAtrLocIndex(raw) {
  return /^a\d+$/i.test(String(raw || "").trim());
}

/** Midblock in and out on each end: two boxes north and two south, or two west and two east. */
export const ATR_NS_SLOTS = ["NL", "NT", "SL", "ST"];
export const ATR_EW_SLOTS = ["WL", "WT", "EL", "ET"];

/** "north"/"south" → ns, "east"/"west" → ew. Empty when the side is unknown. */
export function throughAxisFromSide(side) {
  const token = String(side || "").trim().toLowerCase();
  if (token === "north" || token === "south") return "ns";
  if (token === "east" || token === "west") return "ew";
  return "";
}

/** Folded heading (0 = north, 90 = east) to the ATR through axis. */
export function throughAxisFromHeadingDeg(deg) {
  const n = Number(deg);
  if (!Number.isFinite(n)) return "ns";
  const folded = ((n % 180) + 180) % 180;
  return folded >= 45 && folded < 135 ? "ew" : "ns";
}

/** Total counted volume of one movement across the whole file. */
function atrMovementVolume(file, movement) {
  const values = file?.series?.[movement]?.values;
  if (!Array.isArray(values)) return 0;
  return values.reduce((sum, v) => sum + (Number(v) > 0 ? Number(v) : 0), 0);
}

/**
 * Through axis the ATR report was written for: N/S movements mean a north–south
 * road, E/W movements an east–west road. A report that lists both axes (the
 * other one all zeros) goes to the axis that carries the volume. Empty when the
 * file has no movements or the two axes carry the same volume.
 */
export function atrThroughAxisFromFile(file) {
  const volume = { ns: 0, ew: 0 };
  const listed = { ns: false, ew: false };
  const keys = new Set(
    [...(file?.movements || []), ...Object.keys(file?.series || {})]
      .map((mv) => String(mv || "").trim().toUpperCase())
      .filter(Boolean),
  );
  for (const key of keys) {
    const axis = throughAxisFromSide({ N: "north", S: "south", E: "east", W: "west" }[key.charAt(0)]);
    if (!axis) continue;
    listed[axis] = true;
    volume[axis] += atrMovementVolume(file, key);
  }
  if (listed.ns !== listed.ew && !volume.ns && !volume.ew) return listed.ns ? "ns" : "ew";
  if (volume.ns === volume.ew) return "";
  return volume.ns > volume.ew ? "ns" : "ew";
}

/** The four All Flow in/out slots for an ATR station. Defaults to north–south. */
export function atrThroughSlots(axis) {
  return axis === "ew" ? ATR_EW_SLOTS.slice() : ATR_NS_SLOTS.slice();
}

/** Physical N/S or E/W ends of the one ATR through-street. */
export function atrPhysicalSides(axis) {
  return axis === "ew" ? ["east", "west"] : ["north", "south"];
}

/** Overlay / All Flow ATR station (a001), not TMC 001 and not a grid id like A009. */
export function pinIsAtrStation(pin, labels = {}) {
  if (!pin) return false;
  if (/^atr:/i.test(String(pin.locationKey || ""))) return true;
  const code = pin.locIndex ?? pin.loc_index ?? labels[pin.id] ?? pin.label ?? "";
  return isAtrLocIndex(code);
}

/** 001 / a1 / A001 → a001. Empty when the value has no loc digits. */
export function toAtrLocIndex(raw) {
  const token = String(raw || "").trim();
  if (!token) return "";
  const prefixed = token.match(/^a(\d+)$/i);
  if (prefixed) return `a${normalizeLocIndex(prefixed[1])}`;
  if (/^\d+$/.test(token)) return `a${normalizeLocIndex(token)}`;
  return "";
}

/**
 * An ATR KMZ pin is stored on the project's own 001 row (pin_study ATR). All Flow still names that
 * station a001, so the row is renamed here. An older separate a001 row for the same station is dropped.
 */
export function withAtrLocIdentity(locations) {
  const rows = Array.isArray(locations) ? locations : [];
  const converted = new Set();
  const renamed = rows.map((loc) => {
    const onOwnRow = String(loc?.pin_study || "").toUpperCase() === "ATR" && !isAtrLocIndex(loc?.loc_index);
    const code = onOwnRow ? toAtrLocIndex(loc.loc_index) : "";
    if (!code) return loc;
    converted.add(code);
    return { ...loc, loc_index: code };
  });
  return renamed.filter(
    (loc, i) => !(isAtrLocIndex(rows[i]?.loc_index) && converted.has(toAtrLocIndex(rows[i].loc_index))),
  );
}

export function hasAtrPinCoords(locations) {
  const rows = Array.isArray(locations) ? locations : [];
  return rows.some((loc) => {
    if (!isAtrLocIndex(loc?.loc_index)) return false;
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    return Number.isFinite(lat) && Number.isFinite(lng);
  });
}

/** True when at least one TMC (non-ATR) location has map coordinates. */
export function hasTmcPinCoords(locations) {
  const rows = Array.isArray(locations) ? locations : [];
  return rows.some((loc) => {
    if (isAtrLocIndex(loc?.loc_index)) return false;
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    return Number.isFinite(lat) && Number.isFinite(lng);
  });
}

/**
 * ATR rows with map coords, keyed for overlay without touching TMC 001.
 * @param {Array<object>} locations
 */
export function atrKmzOverlayFromLocations(locations) {
  /** @type {Record<string, { lat: number, lng: number }>} */
  const byCode = {};
  const matchedKeys = [];
  const atr = [];
  for (const loc of Array.isArray(locations) ? locations : []) {
    if (!isAtrLocIndex(loc?.loc_index)) continue;
    const code = toAtrLocIndex(loc.loc_index);
    if (!code) continue;
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const coord = { lat, lng };
    byCode[code] = coord;
    const key = locationRowKey(loc);
    if (key) matchedKeys.push(key);
    atr.push(loc);
  }
  return { byCode, matchedKeys, atr };
}

/**
 * TMC rows with map coords. ATR a001 pins stay out so a TMC KMZ does not
 * treat the ATR overlay as TMC stations.
 */
export function tmcKmzOverlayFromLocations(locations) {
  /** @type {Record<string, { lat: number, lng: number }>} */
  const byCode = {};
  const matchedKeys = [];
  const tmc = [];
  for (const loc of Array.isArray(locations) ? locations : []) {
    if (isAtrLocIndex(loc?.loc_index)) continue;
    const code = normalizeLocIndex(loc?.loc_index);
    if (!code) continue;
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const coord = { lat, lng };
    byCode[code] = coord;
    const key = locationRowKey(loc);
    if (key) matchedKeys.push(key);
    tmc.push(loc);
  }
  return { byCode, matchedKeys, tmc };
}

/**
 * TMC pins still missing from the map after a KMZ plot. Skips ATR overlay
 * keys and pins the user already placed by hand.
 */
export function tmcPinsFromKmzLocations(locations, existingPins, labels = {}) {
  const overlay = tmcKmzOverlayFromLocations(locations);
  const pinned = new Set((existingPins || []).map((pin) => pin.locationKey).filter(Boolean));
  const manualCodes = new Set(
    (existingPins || [])
      .filter((pin) => !pin.locationKey)
      .map((pin) => normalizeLocIndex(labels[pin.id]))
      .filter(Boolean),
  );
  const pins = [];
  for (const loc of overlay.tmc) {
    const key = locationRowKey(loc);
    const code = normalizeLocIndex(loc.loc_index);
    if (!key || pinned.has(key) || manualCodes.has(code)) continue;
    const coord = overlay.byCode[code];
    if (!coord) continue;
    pinned.add(key);
    pins.push({ code, locationKey: key, lat: coord.lat, lng: coord.lng });
  }
  return pins;
}

/**
 * Pin ids a new KMZ of that study replaces. Read from the pins, not from the session,
 * so a reopened layout is replaced too. ATR: every ATR station. TMC: every keyed TMC pin.
 */
export function kmzStudyPinIds(pins, labels, study) {
  return (Array.isArray(pins) ? pins : [])
    .filter((pin) => {
      if (!pin) return false;
      if (study === "atr") return pinIsAtrStation(pin, labels);
      return Boolean(pin.locationKey) && !pinIsAtrStation(pin, labels);
    })
    .map((pin) => pin.id);
}

/**
 * Location index shown on a pin's "Loc …" / flow-grid center label.
 * Prefer the index from the current name (edited to 004, or a file like
 * Cars-004.csv); fall back to the auto-assigned pin code.
 */
export function resolvePinLocDisplay(name, fallbackCode = "") {
  const raw = String(name || "").trim();
  if (/^\d+$/.test(raw)) return normalizeLocIndex(raw);
  if (raw) {
    const indexes = locationIndexesFromFilename(raw);
    if (indexes.length) return normalizeLocIndex(indexes[indexes.length - 1]);
  }
  return normalizeLocIndex(fallbackCode) || String(fallbackCode || "").trim();
}

/**
 * True when at least one project location carries real street/address data.
 * CSV-only stub rows (auto-created from filename index, no Locations List
 * uploaded yet) always have null loc_street_ns / loc_street_ew.
 */
export function hasLocationsListStreetData(locations) {
  const rows = Array.isArray(locations) ? locations : [];
  return rows.some(
    (loc) => String(loc?.loc_street_ns || "").trim() || String(loc?.loc_street_ew || "").trim(),
  );
}

/** The All Flow gate uploaded a Locations List, and no KMZ plot replaced it. */
export function projectPlottedFromLocationsList(locations) {
  const rows = Array.isArray(locations) ? locations : [];
  const sourceOf = (loc) => String(loc?.pin_source || "").trim().toLowerCase();
  const hasList = rows.some((loc) => sourceOf(loc) === "locations_list");
  const hasKmz = rows.some((loc) => sourceOf(loc) === "kmz");
  return hasList && !hasKmz;
}

/**
 * True when at least one project location has saved KMZ pin coordinates.
 * Used as the All Flow gate (pins persist in dim_loc.payload).
 */
export function hasKmzPinCoords(locations) {
  const rows = Array.isArray(locations) ? locations : [];
  return rows.some((loc) => {
    if (loc?.lat == null || loc?.lng == null || loc?.lat === "" || loc?.lng === "") {
      return false;
    }
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    return Number.isFinite(lat) && Number.isFinite(lng);
  });
}

/** Stable key per dim_loc row (prefer loc_id over loc_index). */
export function locationRowKey(loc) {
  const id = String(loc?.loc_id || "").trim();
  if (id) return id;
  return normalizeLocIndex(loc?.loc_index);
}

/** Location indexes referenced in manual-count flow filenames (e.g. …-001-…). */
export function extractLocIndexesFromFiles(files) {
  const indexes = new Set();
  for (const file of files || []) {
    if (!isFlowCompareFile(file)) continue;
    for (const raw of locationIndexesFromFilename(file.file_name)) {
      const normalized = normalizeLocIndex(raw);
      if (/[1-9]/.test(normalized)) indexes.add(normalized);
    }
  }
  return [...indexes].sort(compareNumericLocationIds);
}

/** Keep every API row; add file-only indexes missing from dim_loc. */
export function mergeProjectLocations(apiLocations, fileIndexes) {
  const rows = Array.isArray(apiLocations) ? [...apiLocations] : [];
  const covered = new Set(
    rows.map((loc) => normalizeLocIndex(loc?.loc_index)).filter(Boolean),
  );
  for (const idx of fileIndexes || []) {
    const norm = normalizeLocIndex(idx);
    if (!norm || covered.has(norm)) continue;
    rows.push({
      loc_index: norm,
      loc_city: null,
      loc_county: null,
      loc_street_ns: null,
      loc_street_ew: null,
    });
    covered.add(norm);
  }
  return rows.sort((a, b) => {
    const ai = parseInt(normalizeLocIndex(a?.loc_index), 10) || 0;
    const bi = parseInt(normalizeLocIndex(b?.loc_index), 10) || 0;
    if (ai !== bi) return ai - bi;
    return String(a?.loc_index || "").localeCompare(String(b?.loc_index || ""));
  });
}

/** Extra margin around geocoded locations for manual pin in-scope checks (~1.3 km min per side). */
export const LOCATION_SCOPE_PADDING_RATIO = 0.15;
export const LOCATION_SCOPE_MIN_PAD_DEG = 0.007;

/** Bounding box around all geocoded project locations (All locations scope). */
export function boundsFromCoords(
  coords,
  paddingRatio = LOCATION_SCOPE_PADDING_RATIO,
  minPadDeg = LOCATION_SCOPE_MIN_PAD_DEG,
) {
  const points = (Array.isArray(coords) ? coords : []).filter(
    (c) => c && Number.isFinite(c.lat) && Number.isFinite(c.lng),
  );
  if (!points.length) return null;
  let north = points[0].lat;
  let south = points[0].lat;
  let east = points[0].lng;
  let west = points[0].lng;
  for (const { lat, lng } of points) {
    north = Math.max(north, lat);
    south = Math.min(south, lat);
    east = Math.max(east, lng);
    west = Math.min(west, lng);
  }
  const latPad = Math.max((north - south) * paddingRatio, minPadDeg);
  const lngPad = Math.max((east - west) * paddingRatio, minPadDeg);
  return {
    north: north + latPad,
    south: south - latPad,
    east: east + lngPad,
    west: west - lngPad,
  };
}

export function isPointInBounds(lat, lng, bounds) {
  if (!bounds) return true;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat <= bounds.north && lat >= bounds.south && lng <= bounds.east && lng >= bounds.west;
}

export const OUT_OF_SCOPE_PIN_MESSAGE =
  "This area is not covered by the project location list.";

export function firstStreetSegment(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if ((text.match(/\//g) || []).length >= 2) {
    return text.split("/")[0].trim();
  }
  return text;
}

const STREET_SUFFIX = {
  road: "rd",
  rd: "rd",
  street: "st",
  st: "st",
  avenue: "ave",
  ave: "ave",
  boulevard: "blvd",
  blvd: "blvd",
  drive: "dr",
  dr: "dr",
  lane: "ln",
  ln: "ln",
  highway: "hwy",
  hwy: "hwy",
  freeway: "fwy",
  fwy: "fwy",
  parkway: "pkwy",
  pkwy: "pkwy",
  court: "ct",
  ct: "ct",
  place: "pl",
  pl: "pl",
  circle: "cir",
  cir: "cir",
  trail: "trl",
  trl: "trl",
};

/** Fold "Peck Road" / "Peck Rd" / punctuation so corridor matching is stable. */
export function normalizeStreetKey(name) {
  const tokens = String(name || "")
    .toLowerCase()
    .replace(/[./]/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => STREET_SUFFIX[tok] || tok);
  return tokens.join(" ");
}

export function streetsMatch(a, b) {
  const x = normalizeStreetKey(a);
  const y = normalizeStreetKey(b);
  return Boolean(x) && x === y;
}

const APPROACH_OPP = {
  north: "south",
  south: "north",
  east: "west",
  west: "east",
};

/** Street name for a schematic approach from a project location row. */
export function streetNameForApproach(loc, side) {
  if (!loc || !side) return "";
  const ns = firstStreetSegment(loc?.loc_street_ns || loc?.street_ns);
  const ew = firstStreetSegment(loc?.loc_street_ew || loc?.street_ew);
  const duplicate = Boolean(normalizeStreetKey(ns) && normalizeStreetKey(ns) === normalizeStreetKey(ew));
  if (side === "north" || side === "south") return ns;
  // Same value in both NS and EW columns is almost always a data copy, not 4
  // identical approaches — leave E/W blank so geocode cannot stamp the NS road
  // onto every leg.
  if (side === "east" || side === "west") return duplicate ? "" : ew;
  return "";
}

/** Map loc_index → dim_loc row for street-name lookups in Grid View. */
export function buildLocationStreetLookup(projectLocations) {
  const map = new Map();
  for (const loc of projectLocations || []) {
    const code = normalizeLocIndex(loc?.loc_index);
    if (code) map.set(code, loc);
  }
  return map;
}

function pinLocationCode(pin) {
  return normalizeLocIndex(
    pin?.locIndex ?? pin?.loc_index ?? pin?.label ?? pin?.locationKey,
  );
}

/** Resolve a project location row for a plotted pin. */
export function lookupLocationRow(pin, locByIndex) {
  const code = pinLocationCode(pin);
  if (!code || !locByIndex) return null;
  return locByIndex.get(code) || null;
}

function bearingIsMostlyEastWest(bearing) {
  const b = ((Number(bearing) % 360) + 360) % 360;
  return (b >= 45 && b < 135) || (b >= 225 && b < 315);
}

/**
 * Street along a pin approach from the locations list (NS street for N/S legs,
 * EW street for E/W legs). Matches Map View intersection labels.
 */
export function streetNameForPinApproach(pin, side, locByIndex) {
  return streetNameForApproach(lookupLocationRow(pin, locByIndex), side);
}

/**
 * Street name for a corridor dashed link between two pins, using NS/EW fields
 * from the locations list and geographic bearing (same source as Map View).
 * When `approachA` is known (street-facing pair), use that leg's street so a
 * rotated/layout attach side cannot pull the cross-street name.
 */
export function streetNameForCorridorPair(pinA, pinB, locByIndex, approachA) {
  if (!pinA || !pinB) return "";
  if (approachA && APPROACH_OPP[approachA]) {
    return streetNameForPinApproach(pinA, approachA, locByIndex)
      || streetNameForPinApproach(pinB, APPROACH_OPP[approachA], locByIndex)
      || "";
  }
  const ew = bearingIsMostlyEastWest(bearingDeg(pinA, pinB));
  const pick = (pin) => {
    const loc = lookupLocationRow(pin, locByIndex);
    if (!loc) return "";
    return ew
      ? firstStreetSegment(loc.loc_street_ew || loc.street_ew)
      : firstStreetSegment(loc.loc_street_ns || loc.street_ns);
  };
  return pick(pinA) || pick(pinB);
}

/**
 * Keep a reverse-geocoded name only when it does not copy the other axis's
 * locations-list street onto this leg (the usual "Peck Road on all 4 tips" bug).
 */
export function geocodeStreetFitsApproach(name, loc, side) {
  const cleaned = String(name || "").trim();
  if (!cleaned || !side) return "";
  const known = streetNameForApproach(loc, side);
  if (known) return known;
  const otherSide = (side === "north" || side === "south") ? "east" : "north";
  const other = streetNameForApproach(loc, otherSide);
  if (other && streetsMatch(cleaned, other)) return "";
  return cleaned;
}

/** Drop a corridor geocode that is actually the cross street of either pin. */
export function geocodeStreetFitsCorridor(name, pinA, pinB, locByIndex, approachA) {
  const cleaned = String(name || "").trim();
  if (!cleaned) return "";
  const axis = streetNameForCorridorPair(pinA, pinB, locByIndex, approachA);
  if (axis && streetsMatch(cleaned, axis)) return axis;
  const ew = bearingIsMostlyEastWest(bearingDeg(pinA, pinB));
  const crossSide = ew ? "north" : "east";
  const crossA = streetNameForPinApproach(pinA, crossSide, locByIndex);
  const crossB = streetNameForPinApproach(pinB, crossSide, locByIndex);
  if ((crossA && streetsMatch(cleaned, crossA)) || (crossB && streetsMatch(cleaned, crossB))) {
    return axis || "";
  }
  return cleaned;
}

export function formatLocationAddress(loc) {
  const ns = firstStreetSegment(loc?.loc_street_ns || loc?.street_ns);
  const ew = firstStreetSegment(loc?.loc_street_ew || loc?.street_ew);
  const city = String(loc?.loc_city || loc?.city || "").trim();
  const county = String(loc?.loc_county || loc?.county || "").trim();
  const locIndex = String(loc?.loc_index || "").trim();
  let street = "";
  if (ns && ew) street = `${ns} & ${ew}`;
  else if (ns || ew) street = ns || ew;
  const parts = [street, city, county].filter(Boolean);
  if (parts.length) return parts.join(", ");
  return locIndex ? `Loc ${locIndex}` : "";
}

/** Intersection query for Google geocoding (NS × EW streets). */
export function buildGeocodeQuery(loc) {
  const ns = firstStreetSegment(loc?.loc_street_ns || loc?.street_ns);
  const ew = firstStreetSegment(loc?.loc_street_ew || loc?.street_ew);
  const city = String(loc?.loc_city || loc?.city || "").trim();
  const county = String(loc?.loc_county || loc?.county || "").trim();
  let street = "";
  if (ns && ew) street = `${ns} and ${ew}`;
  else if (ns || ew) street = ns || ew;
  const parts = [street, city, county].filter(Boolean);
  if (parts.length) return parts.join(", ");
  // "Loc 001" is not an address. ATR KMZ pins already have coordinates; do not send this to Google.
  return "";
}

/** Full location token for display, e.g. 26-450017-001 */
export function buildLocationDisplayId(projectId, locIndex) {
  const pid = String(projectId || "").trim();
  const idx = String(locIndex || "").trim();
  if (pid && idx) return `${pid}-${idx}`;
  return idx || pid || "—";
}

/** Short label for the project location dropdown. */
export function locationDropdownLabel(projectId, loc) {
  const id = buildLocationDisplayId(projectId, loc?.loc_index);
  const ns = firstStreetSegment(loc?.loc_street_ns);
  const ew = firstStreetSegment(loc?.loc_street_ew);
  let streets = "";
  if (ns && ew) streets = `${ns} & ${ew}`;
  else streets = ns || ew;
  const city = String(loc?.loc_city || "").trim();
  const detail = [streets, city].filter(Boolean).join(", ");
  const text = detail ? `${id} — ${detail}` : id;
  return text.length > 72 ? `${text.slice(0, 71)}…` : text;
}

export function summarizeProjectLocations(locations) {
  const rows = Array.isArray(locations) ? locations : [];
  if (!rows.length) return "";
  if (rows.length === 1) {
    return rows[0].address_label || formatLocationAddress(rows[0]);
  }
  const indexes = rows.map((row) => row.loc_index).filter(Boolean).join(", ");
  const first = rows[0].address_label || formatLocationAddress(rows[0]);
  return indexes ? `${rows.length} locations (${indexes}) · ${first}` : first;
}

export const DEFAULT_MAP_CENTER = { lat: -41.2865, lng: 174.7762 };
/** Default corridor / neighbor search radius. */
export const MAX_NEIGHBOR_DISTANCE_M = 1200;
/**
 * Consecutive loc indexes (001–002) on large interchanges often sit farther
 * apart than the default cap — still treat them as corridor neighbors.
 */
export const MAX_CONSECUTIVE_LOC_NEIGHBOR_DISTANCE_M = 3000;
/**
 * Max cross-track offset (m) for short non-consecutive pairs to count as the
 * same street corridor. Longer links may jog further (see ALIGN_JOG_RATIO).
 */
export const ALIGN_CROSS_TRACK_M = 100;
/** Extra cross-track allowed as a fraction of along-track (street jogs). */
export const ALIGN_JOG_RATIO = 0.55;
/** Hard cap on jogged cross-track (m) so long diagonals still drop. */
export const ALIGN_CROSS_TRACK_MAX_M = 280;

export function detectFlowType(fileName) {
  // Prefer the exact vehicle-type token from the BT CSV basename so Flow Type
  // checkboxes adopt whatever the user uploaded (Bobtail, SUV, Fork lift Tow, …).
  const token = parseVehicleTypeTokenFromFileName(fileName);
  if (token) return token;

  const searchable = toSearchableToken(fileName);
  const classMatch = searchable.match(/\bclass\s+(\d{1,2})\b/);
  if (classMatch) {
    const n = parseInt(classMatch[1], 10);
    if (n >= 1 && n <= 13) return `Class ${n}`;
  }
  const match = FLOW_TYPE_RULES.find((rule) => rule.pattern.test(searchable));
  return match?.type ?? null;
}

/**
 * Distinct All Flow Flow Type labels from uploaded files.
 * Collapses case / singular / plural variants to one display name
 * (most common spelling; alphabetical tie-break).
 * @param {object[]} files
 * @returns {string[]}
 */
export function collectFlowCompareTypes(files) {
  /** @type {Map<string, Map<string, number>>} */
  const countsByKey = new Map();
  for (const file of files || []) {
    if (!isFlowCompareFile(file)) continue;
    const t = detectFlowType(file.file_name);
    if (!t || isFlowCompareSkipType(t)) continue;
    const key = normalizeClassificationTypeKey(t);
    if (!key) continue;
    if (!countsByKey.has(key)) countsByKey.set(key, new Map());
    const counts = countsByKey.get(key);
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  return [...countsByKey.values()]
    .map((counts) => preferredClassificationDisplayName(counts))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Remap previously selected Flow Type labels onto the current display list by
 * canonical key (e.g. hydrated "Car" → "Cars").
 * @param {string[]} selected
 * @param {string[]} availableDisplayTypes
 * @returns {string[]}
 */
export function remapSelectedFlowTypes(selected, availableDisplayTypes) {
  const list = Array.isArray(availableDisplayTypes) ? availableDisplayTypes : [];
  const byKey = new Map();
  for (const t of list) {
    const key = normalizeClassificationTypeKey(t);
    if (key && !byKey.has(key)) byKey.set(key, t);
  }
  const out = [];
  const seen = new Set();
  for (const t of Array.isArray(selected) ? selected : []) {
    const key = normalizeClassificationTypeKey(t);
    const mapped = key ? byKey.get(key) : null;
    if (!mapped || seen.has(mapped)) continue;
    seen.add(mapped);
    out.push(mapped);
  }
  return out;
}

/** Next auto pin code: 001, 002, … (highest used + 1) */
export function nextPinCode(existingLabels) {
  const used = Object.values(existingLabels || {})
    .map((s) => parseInt(String(s).trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  const next = used.length ? Math.max(...used) + 1 : 1;
  return String(next).padStart(3, "0");
}

/** Prefer lowest recycled code, otherwise next sequential code. */
export function takeNextPinCode(existingLabels, releasedCodes = []) {
  const sortedReleased = [...releasedCodes]
    .map((c) => String(c).trim())
    .filter(Boolean)
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  if (sortedReleased.length > 0) {
    return { code: sortedReleased[0], remaining: sortedReleased.slice(1) };
  }
  return { code: nextPinCode(existingLabels), remaining: [] };
}

/** Return a deleted pin code to the pool (sorted, deduped). */
export function recyclePinCode(releasedCodes, code) {
  const token = String(code || "").trim();
  if (!token) return releasedCodes;
  const normalized = String(parseInt(token, 10)).padStart(3, "0");
  if (!Number.isFinite(parseInt(normalized, 10)) || parseInt(normalized, 10) <= 0) {
    return releasedCodes;
  }
  const next = [...releasedCodes, normalized]
    .filter((c, i, arr) => arr.indexOf(c) === i)
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  return next;
}

function isPedsMovementFile(file) {
  const movements = file?.movements || [];
  if (!movements.length) return false;
  return movements.every((m) => isPedsMovement(m));
}

function isPedsFileName(fileName) {
  const name = String(fileName || "").toLowerCase();
  // `_` is a word character, so `\b` misses the Peds in "Pids_Peds-002".
  return /(?:^|[^a-z])peds?(?:[^a-z]|$)/.test(name) || name.includes("pedestrian");
}

export function isFlowCompareFile(file) {
  if (isPedsMovementFile(file)) return false;
  if (isPedsFileName(file?.file_name)) return false;
  return true;
}

export function locationLabel(fileName) {
  // UI-facing stem: drop GCS append like (16) so All Flow / map labels stay clean.
  const raw = String(fileName || "").trim().replace(/\\/g, "/");
  const base = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
  const withoutAppend = base.replace(/\(\d+\)(\.[^.]+)$/i, "$1").replace(/\(\d+\)$/i, "");
  return withoutAppend.replace(/\.[^.]+$/, "").trim() || "—";
}

/** Location digits from BT filename formats without mistaking the project suffix for a loc ID. */
function locationIndexesFromFilename(fileName) {
  const base = locationLabel(fileName);
  const typed = base.match(/^\d{2}-\d{6}\s+.+-(\d+)$/i);
  if (typed) return [typed[1]];

  // Older exports put the loc ID between the project ID and class token.
  const legacy = base.match(/^\d{2}-\d{6}-(\d+)-.+$/i);
  if (legacy) return [legacy[1]];

  const projectLocOnly = base.match(/^\d{2}-\d{6}-(\d+)$/i);
  if (projectLocOnly) return [projectLocOnly[1]];

  const startsWithProjectId = /^\d{2}-\d{6}(?:-|\s|$)/i.test(base);
  return [...base.matchAll(/-(\d+)(?=\(|$|-|\.)/g)]
    .filter((match) => !(startsWithProjectId && match.index === 2))
    .map((match) => match[1]);
}

function compareNumericLocationIds(left, right) {
  const a = String(left).replace(/^0+/, "") || "0";
  const b = String(right).replace(/^0+/, "") || "0";
  return a.length - b.length || a.localeCompare(b);
}

function isAsciiDigit(ch) {
  return ch >= "0" && ch <= "9";
}

/** True when `token` appears in `base` not glued to neighboring digits (digit-boundary match). */
function hasDigitBoundedToken(base, token) {
  if (!token) return false;
  let from = 0;
  while (from <= base.length - token.length) {
    const i = base.indexOf(token, from);
    if (i < 0) return false;
    const before = i === 0 ? "" : base[i - 1];
    const afterIdx = i + token.length;
    const after = afterIdx >= base.length ? "" : base[afterIdx];
    if ((!before || !isAsciiDigit(before)) && (!after || !isAsciiDigit(after))) {
      return true;
    }
    from = i + 1;
  }
  return false;
}

export function fileMatchesPinName(fileName, pinName) {
  const token = String(pinName || "").trim().toLowerCase();
  if (!token) return false;
  const base = locationLabel(fileName).toLowerCase();
  if (isAtrLocIndex(token)) {
    return (
      base.includes(`-${token}(`)
      || base.includes(`-${token}-`)
      || base.endsWith(`-${token}`)
    );
  }
  return (
    base.includes(`-${token}(`)
    || base.includes(`-${token}-`)
    || base.endsWith(`-${token}`)
    || hasDigitBoundedToken(base, token)
  );
}

export function resolveFileForPin(name, selectedType, files) {
  const token = String(name || "").trim();
  if (!token || !selectedType) return null;
  const selectedKey = normalizeClassificationTypeKey(selectedType);
  if (!selectedKey) return null;
  const match = files.find((file) => {
    if (!isFlowCompareFile(file)) return false;
    if (!fileMatchesPinName(file.file_name, token)) return false;
    const t = detectFlowType(file.file_name);
    if (!t) return false;
    return normalizeClassificationTypeKey(t) === selectedKey;
  });
  return match?.file_name || null;
}

/** Same match as resolveFileForPin, but for every checked vehicle Type (Cars + Trucks, etc.). */
export function resolveFilesForPin(name, selectedTypes, files) {
  const token = String(name || "").trim();
  const typeList = Array.isArray(selectedTypes) ? selectedTypes : [];
  if (!token || !typeList.length) return [];
  const selectedKeys = new Set(
    typeList.map((t) => normalizeClassificationTypeKey(t)).filter(Boolean),
  );
  if (!selectedKeys.size) return [];
  const seen = new Set();
  const matches = [];
  for (const file of files || []) {
    if (!isFlowCompareFile(file)) continue;
    if (!fileMatchesPinName(file.file_name, token)) continue;
    const t = detectFlowType(file.file_name);
    if (!t || isFlowCompareSkipType(t)) continue;
    const key = normalizeClassificationTypeKey(t);
    if (!key || !selectedKeys.has(key)) continue;
    const fileKey = String(file.object_name || file.file_name || "");
    if (seen.has(fileKey)) continue;
    seen.add(fileKey);
    matches.push(file);
  }
  return matches;
}

/**
 * Every BT file for a loc code, regardless of Flow Type checkbox.
 * Used for intersection geometry (3-leg vs 4-leg) so a quiet bike-only
 * approach does not collapse a real T-junction into a 1-leg stub.
 */
export function resolveAllFilesForPin(name, files) {
  const token = String(name || "").trim();
  if (!token) return [];
  const seen = new Set();
  const matches = [];
  for (const file of files || []) {
    if (!isFlowCompareFile(file)) continue;
    if (!fileMatchesPinName(file.file_name, token)) continue;
    const key = String(file.object_name || file.file_name || "");
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push(file);
  }
  return matches;
}

/**
 * Class files whose counts add up to the traffic on each leg. RTOR is a
 * subset of the right turns already in the class files, and Totals already
 * holds every class, so either one would double the volume.
 */
export function additiveClassFiles(files) {
  const list = (Array.isArray(files) ? files : []).filter(Boolean);
  const typeOf = (file) => String(detectFlowType(file.file_name) || "").toLowerCase();
  const noRtor = list.filter((file) => typeOf(file) !== "rtor");
  const classes = noRtor.filter((file) => typeOf(file) !== "totals");
  return classes.length ? classes : noRtor;
}

/**
 * Whole-file movement sums for connection matching.
 * A null at one timestamp blanks that timestamp across classes, matching
 * mergeFlowFiles, but the result is one row instead of a copy of every interval.
 */
export function balanceFlowFile(files) {
  const list = additiveClassFiles(files);
  if (!list.length) return null;
  if (list.length === 1) return list[0];

  const indexByLabel = new Map();
  for (const file of list) {
    for (const label of file.intervals || []) {
      if (!indexByLabel.has(label)) indexByLabel.set(label, indexByLabel.size);
    }
  }
  const width = indexByLabel.size;
  /** @type {Record<string, { sum: number[], seen: boolean[], nulled: boolean[] }>} */
  const slots = {};
  const order = [];
  const slotFor = (key) => {
    if (!slots[key]) {
      slots[key] = {
        sum: new Array(width).fill(0),
        seen: new Array(width).fill(false),
        nulled: new Array(width).fill(false),
      };
      order.push(key);
    }
    return slots[key];
  };
  for (const file of list) {
    const intervals = file.intervals || [];
    for (const mv of file.movements || []) {
      const key = String(mv || "").trim().toUpperCase();
      if (!key) continue;
      const slot = slotFor(key);
      const values = file.series?.[mv]?.values || [];
      for (let i = 0; i < intervals.length; i += 1) {
        const idx = indexByLabel.get(intervals[i]);
        if (idx == null) continue;
        const raw = values[i];
        slot.seen[idx] = true;
        if (raw === null) {
          slot.nulled[idx] = true;
          continue;
        }
        if (raw === undefined) continue;
        const value = Number(raw);
        if (Number.isFinite(value)) slot.sum[idx] += value;
      }
    }
  }
  if (!order.length) return null;
  const series = {};
  for (const key of order) {
    const slot = slots[key];
    let total = 0;
    for (let i = 0; i < width; i += 1) {
      if (!slot.seen[i] || slot.nulled[i]) continue;
      total += slot.sum[i];
    }
    series[key] = { values: [total] };
  }
  return {
    file_name: list.map((file) => file.file_name).join(" + "),
    intervals: ["0:00"],
    movements: order,
    series,
  };
}

/** Loc codes named in a flow filename (`Cars-001`, `Bikes-002(3)`). */
export function flowFileLocIndexes(fileName) {
  const locs = [];
  for (const raw of locationIndexesFromFilename(fileName)) {
    const normalized = normalizeLocIndex(raw);
    if (/[1-9]/.test(normalized)) locs.push(normalized);
  }
  return [...new Set(locs)];
}

/** One pass over the catalog so each pin does not scan every file. */
export function indexFlowCompareFiles(files) {
  const byLoc = new Map();
  const loose = [];
  for (const file of files || []) {
    if (!file || !isFlowCompareFile(file)) continue;
    const locs = flowFileLocIndexes(file.file_name);
    if (!locs.length) {
      loose.push(file);
      continue;
    }
    for (const loc of locs) {
      const bucket = byLoc.get(loc);
      if (bucket) bucket.push(file);
      else byLoc.set(loc, [file]);
    }
  }
  return { byLoc, loose };
}

/** Files for one pin. Falls back to a full scan when the name is not a loc code. */
export function flowFilesForPin(index, name, files) {
  const loc = normalizeLocIndex(String(name || "").trim());
  const bucket = loc ? index?.byLoc?.get(loc) : null;
  if (!bucket) return resolveAllFilesForPin(name, files);
  const loose = index?.loose || [];
  if (!loose.length) return bucket;
  const extra = loose.filter((file) => fileMatchesPinName(file.file_name, name));
  return extra.length ? [...bucket, ...extra] : bucket;
}

/**
 * Combines several vehicle-type files (e.g. Cars-001.csv + Trucks-001.csv)
 * into one virtual file whose per-interval movement counts are the sum of
 * every input file — so checking multiple Types adds their values together
 * everywhere downstream (pin grid, iterate table, comparison badges).
 */
function movementKeysOf(list) {
  const keys = [];
  const seen = new Set();
  for (const file of list) {
    for (const mv of file.movements || []) {
      const key = String(mv).trim().toUpperCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

function intervalsAlign(list) {
  const first = list[0]?.intervals || [];
  for (let i = 1; i < list.length; i += 1) {
    const intervals = list[i]?.intervals || [];
    if (intervals.length !== first.length) return false;
    for (let n = 0; n < first.length; n += 1) {
      if (intervals[n] !== first[n]) return false;
    }
  }
  return true;
}

/** Same sums as the label-map merge when every file already shares one interval list. */
function mergeAlignedFlowFiles(list) {
  const source = list[0].intervals || [];
  const order = source.map((_, index) => index);
  order.sort((a, b) => (intervalMinutes(source[a]) ?? 0) - (intervalMinutes(source[b]) ?? 0));
  const alreadySorted = order.every((index, position) => index === position);
  const intervals = alreadySorted ? source.slice() : order.map((index) => source[index]);
  const series = {};
  for (const mvKey of movementKeysOf(list)) {
    const sums = new Array(intervals.length).fill(0);
    const seen = new Array(intervals.length).fill(false);
    const nulled = new Array(intervals.length).fill(false);
    for (const file of list) {
      const fileMvName = (file.movements || []).find((m) => String(m).trim().toUpperCase() === mvKey);
      if (fileMvName == null) continue;
      const values = file.series?.[fileMvName]?.values || [];
      for (let position = 0; position < order.length; position += 1) {
        const raw = values[order[position]];
        seen[position] = true;
        if (raw === null) {
          nulled[position] = true;
          continue;
        }
        if (raw === undefined) continue;
        sums[position] += Number(raw);
      }
    }
    series[mvKey] = { values: sums.map((value, index) => (nulled[index] ? null : seen[index] ? value : null)) };
  }
  return {
    file_name: list.map((file) => file.file_name).join(" + "),
    intervals,
    movements: Object.keys(series),
    series,
  };
}

export function mergeFlowFiles(files) {
  const list = (Array.isArray(files) ? files : []).filter(Boolean);
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  if (intervalsAlign(list)) return mergeAlignedFlowFiles(list);

  const indexByLabel = new Map();
  const intervals = [];
  for (const file of list) {
    for (const label of file.intervals || []) {
      if (!indexByLabel.has(label)) {
        indexByLabel.set(label, intervals.length);
        intervals.push(label);
      }
    }
  }
  intervals.sort((a, b) => (intervalMinutes(a) ?? 0) - (intervalMinutes(b) ?? 0));
  const sortedIndexByLabel = new Map(intervals.map((label, i) => [label, i]));

  const movementKeys = new Set();
  for (const file of list) {
    for (const mv of file.movements || []) movementKeys.add(String(mv).trim().toUpperCase());
  }

  const series = {};
  for (const mvKey of movementKeys) {
    const sums = new Array(intervals.length).fill(0);
    const seen = new Array(intervals.length).fill(false);
    const nulled = new Array(intervals.length).fill(false);
    for (const file of list) {
      const fileMvName = (file.movements || []).find((m) => String(m).trim().toUpperCase() === mvKey);
      if (fileMvName == null) continue;
      (file.intervals || []).forEach((label, i) => {
        const idx = sortedIndexByLabel.get(label);
        if (idx == null) return;
        const raw = file.series?.[fileMvName]?.values?.[i];
        seen[idx] = true;
        if (raw === null) {
          nulled[idx] = true;
          return;
        }
        if (raw === undefined) return;
        sums[idx] += Number(raw);
      });
    }
    series[mvKey] = { values: sums.map((v, i) => (nulled[i] ? null : seen[i] ? v : null)) };
  }

  return {
    file_name: list.map((f) => f.file_name).join(" + "),
    intervals,
    movements: [...movementKeys],
    series,
  };
}

export function intervalMinutes(label) {
  const text = String(label || "").trim();
  if (!text) return null;
  const timePart = text.includes(" ") ? text.split(" ").pop() : text;
  const m = timePart.match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function minutesToHHMM(mins) {
  const h = Math.floor(mins / 60);
  const mm = mins % 60;
  const ampm = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

function parseCount(raw) {
  if (raw === "null" || raw === "" || raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function pctLeg(delta, base) {
  if (base === 0) return delta === 0 ? 0 : delta > 0 ? 100 : -100;
  return Math.round((100 * delta) / base);
}

/**
 * Compares two adjacent slot values. `aRaw` is always the value on the
 * physically first side (west for a horizontal pair, north for a vertical
 * pair); `bRaw` is the second side (east / south). `diff` is signed and
 * always computed as b − a, so its meaning is fixed regardless of tone:
 * a positive diff means the second (right/bottom) side is higher.
 * `pctA` is that diff as a % of a (left/top baseline); `pctB` is the mirror
 * % relative to b (right/bottom baseline) — each percentage sits on the
 * badge on the same side as the location it is relative to.
 */
export function flowCompare(aRaw, bRaw) {
  const a = parseCount(aRaw);
  const b = parseCount(bRaw);
  if (a === null || b === null) return { text: "", tone: "none", diff: null, pctA: null, pctB: null };

  const diff = b - a;
  const absDiff = Math.abs(diff);
  const pctA = pctLeg(diff, a);
  const pctB = pctLeg(-diff, b);
  const tone = absDiff === 0 ? "match" : Math.abs(pctA) <= 5 ? "near" : "off";
  const signedDiff = diff > 0 ? `+${diff}` : String(diff);
  return { text: `${pctA}% | ${signedDiff} | ${pctB}%`, tone, diff, pctA, pctB };
}

/** Per-movement totals for one file in the selected time window. */
export function fileMovementTotals(file, fromMin, toMin) {
  const totals = {};
  const intervals = file?.intervals || [];
  for (const mv of file?.movements || []) {
    const key = String(mv || "").trim().toUpperCase();
    if (!key) continue;
    let sum = 0;
    let hasNull = false;
    const values = file?.series?.[mv]?.values || [];
    intervals.forEach((iv, i) => {
      const mins = intervalMinutes(iv);
      if (mins != null && mins >= fromMin && mins <= toMin) {
        const v = values[i];
        if (v === null) {
          hasNull = true;
          return;
        }
        if (v === undefined) return;
        sum += Number(v);
      }
    });
    totals[key] = hasNull ? null : sum;
  }
  return totals;
}

function movementTotals(file, fromMin, toMin) {
  return fileMovementTotals(file, fromMin, toMin);
}

function sumMovements(totals, movements) {
  const allow = expandFlowMovementAllowlist(movements);
  let sum = 0;
  for (const key of Object.keys(totals || {})) {
    if (!movementInFlowAllowlist(key, allow)) continue;
    const t = totals[key];
    if (t === null) return null;
    sum += t;
  }
  return sum;
}

function getInFlow(totals, direction) {
  return sumMovements(totals, IN_FLOW_MOVEMENTS[direction] || []);
}

function getOutFlow(totals, direction) {
  return sumMovements(totals, OUT_FLOW_MOVEMENTS[direction] || []);
}

/** Through movements only (*T*) from an In/Out allowlist. */
function throughMovementsOnly(keys) {
  return (keys || []).filter((m) => /^[NSEW]\d*T\d*$/i.test(String(m || "").trim()));
}

function getThroughInFlow(totals, direction) {
  return sumMovements(totals, throughMovementsOnly(IN_FLOW_MOVEMENTS[direction] || []));
}

function getThroughOutFlow(totals, direction) {
  return sumMovements(totals, throughMovementsOnly(OUT_FLOW_MOVEMENTS[direction] || []));
}

/**
 * All Flow In/Out totals per named approach (north/south/east/west).
 * Bound by approach name so road tilt never remaps which numbers belong to north.
 * @returns {{ north?: { in: string, out: string }, south?: { in: string, out: string }, east?: { in: string, out: string }, west?: { in: string, out: string } }}
 */
export function approachInOutValues(file, fromMin, toMin) {
  if (!file || fromMin == null || toMin == null) return {};
  const totals = movementTotals(file, fromMin, toMin);
  /** @type {Record<string, { in: string, out: string }>} */
  const out = {};
  for (const dir of ["north", "south", "east", "west"]) {
    const inn = getInFlow(totals, dir);
    const outv = getOutFlow(totals, dir);
    out[dir] = {
      in: inn === null ? "null" : String(Number.isFinite(inn) ? inn : 0),
      out: outv === null ? "null" : String(Number.isFinite(outv) ? outv : 0),
    };
  }
  return out;
}

const ARM_FLOW_DIR = { north: "south", south: "north", east: "west", west: "east" };

/**
 * Whole-file In/Out per physical leg, as numbers. The south leg reads the
 * north flow (NB enters from the south), matching the schematic chips.
 * Null intervals are skipped so one gap does not blank a leg.
 * @returns {Record<"north"|"south"|"east"|"west", { in: number, out: number }> | null}
 */
export function legFlowTotals(file) {
  if (!file) return null;
  const totals = {};
  const intervals = file.intervals || [];
  for (const mv of file.movements || []) {
    const key = String(mv || "").trim().toUpperCase();
    if (!key) continue;
    const values = file.series?.[mv]?.values || [];
    let sum = 0;
    for (let i = 0; i < intervals.length; i += 1) {
      const v = Number(values[i]);
      if (values[i] != null && Number.isFinite(v)) sum += v;
    }
    totals[key] = (totals[key] || 0) + sum;
  }
  const out = {};
  for (const [arm, dir] of Object.entries(ARM_FLOW_DIR)) {
    out[arm] = {
      in: sumMovements(totals, IN_FLOW_MOVEMENTS[dir]) || 0,
      out: sumMovements(totals, OUT_FLOW_MOVEMENTS[dir]) || 0,
    };
  }
  return out;
}

function flowValueForSlot(totals, slotKey) {
  const spec = SLOT_FLOW[slotKey];
  if (!spec) return 0;
  return spec.kind === "in"
    ? getInFlow(totals, spec.dir)
    : getOutFlow(totals, spec.dir);
}

function flowThroughValueForSlot(totals, slotKey) {
  const spec = SLOT_FLOW[slotKey];
  if (!spec) return 0;
  return spec.kind === "in"
    ? getThroughInFlow(totals, spec.dir)
    : getThroughOutFlow(totals, spec.dir);
}

function slotValuesFromTotals(totals) {
  const values = {};
  for (const slotKey of FLOW_SLOT_ORDER) {
    const v = flowValueForSlot(totals, slotKey);
    values[slotKey] = v === null ? "null" : String(v);
  }
  return values;
}

export function startSlotValues(file, fromMin, toMin) {
  return slotValuesFromTotals(movementTotals(file, fromMin, toMin));
}

/**
 * Slot values for every interval of a file, in one pass.
 *
 * Asking for a single interval at a time re-walks the whole interval list per
 * movement, so a per-interval table used to cost O(intervals²). Callers that
 * need many intervals should take the whole map from here instead.
 *
 * @returns {Map<number, object>} interval start minute → slot values
 */
export function slotValuesByMinute(file) {
  const intervals = file?.intervals || [];
  const movements = [...(file?.movements || [])];
  const totalsByMinute = new Map();
  const order = [];
  intervals.forEach((iv, i) => {
    const mins = intervalMinutes(iv);
    if (mins == null) return;
    let totals = totalsByMinute.get(mins);
    if (!totals) {
      totals = {};
      for (const mv of movements) {
        const key = String(mv || "").trim().toUpperCase();
        if (key) totals[key] = 0;
      }
      totalsByMinute.set(mins, totals);
      order.push(mins);
    }
    for (const mv of movements) {
      const key = String(mv || "").trim().toUpperCase();
      if (!key) continue;
      const v = file?.series?.[mv]?.values?.[i];
      if (v === undefined) continue;
      if (v === null) {
        totals[key] = null;
        continue;
      }
      if (totals[key] !== null) totals[key] += Number(v);
    }
  });
  const out = new Map();
  for (const mins of order) out.set(mins, slotValuesFromTotals(totalsByMinute.get(mins)));
  return out;
}

/**
 * Same slot positions as startSlotValues, but Through (*T) volume only —
 * used for Grid View leg-end In/Out chips in the default (no-bound) state.
 */
export function startThroughSlotValues(file, fromMin, toMin) {
  const totals = movementTotals(file, fromMin, toMin);
  const values = {};
  for (const slotKey of FLOW_SLOT_ORDER) {
    const v = flowThroughValueForSlot(totals, slotKey);
    values[slotKey] = v === null ? "null" : String(v);
  }
  return values;
}

function movementsForSlot(slotKey) {
  const spec = SLOT_FLOW[slotKey];
  if (!spec) return [];
  return spec.kind === "in"
    ? IN_FLOW_MOVEMENTS[spec.dir]
    : OUT_FLOW_MOVEMENTS[spec.dir];
}

export function visibleSlotsForFile(file) {
  const present = [...(file?.movements || [])].map((m) => String(m).trim().toUpperCase());
  return FLOW_SLOT_ORDER.filter((k) => {
    const allow = expandFlowMovementAllowlist(movementsForSlot(k));
    return present.some((mv) => allow.has(mv));
  });
}

export function emptyCells(slots) {
  const c = {};
  slots.forEach((k) => { c[k] = ""; });
  return c;
}

export function slotVisible(slots, key) {
  return !slots?.length || slots.includes(key);
}

export function newMapPinId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `pin-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function haversineMeters(a, b) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Default: ~street-address precision — same building / same geocode. */
export const LOCATION_COORD_OVERLAP_M = 8;

/**
 * Group points that share (nearly) the same lat/lng.
 * @param {{ id: string, lat: number, lng: number, label?: string }[]} points
 * @param {{ thresholdMeters?: number }} [opts]
 * @returns {{ id: string, lat: number, lng: number, label?: string }[][]}
 *   Only groups with 2+ members.
 */
export function findDuplicateCoordGroups(points, { thresholdMeters = LOCATION_COORD_OVERLAP_M } = {}) {
  const list = (points || []).filter(
    (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng),
  );
  if (list.length < 2) return [];

  const parent = list.map((_, i) => i);
  const find = (i) => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    let cur = i;
    while (parent[cur] !== cur) {
      const next = parent[cur];
      parent[cur] = root;
      cur = next;
    }
    return root;
  };
  const unite = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      if (haversineMeters(list[i], list[j]) <= thresholdMeters) unite(i, j);
    }
  }

  const buckets = new Map();
  list.forEach((point, i) => {
    const root = find(i);
    if (!buckets.has(root)) buckets.set(root, []);
    buckets.get(root).push(point);
  });

  return [...buckets.values()].filter((group) => group.length >= 2);
}

export function bearingDeg(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Best-guess road axis at a pin from nearby corridor pins (Google tiles alone
 * don’t expose centerline bearing). Returns degrees clockwise from north,
 * folded to [0, 180) so either travel direction of the same road matches.
 */
export function estimateCorridorHeadingDeg(pin, others = []) {
  if (!pin || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) return 0;
  let best = null;
  let bestDist = Infinity;
  for (const other of others || []) {
    if (!other || other.id === pin.id) continue;
    if (!Number.isFinite(other.lat) || !Number.isFinite(other.lng)) continue;
    const dist = haversineMeters(pin, other);
    if (dist < 8 || dist > MAX_NEIGHBOR_DISTANCE_M) continue;
    if (dist < bestDist) {
      bestDist = dist;
      best = other;
    }
  }
  if (!best) return 0;
  return bearingDeg(pin, best) % 180;
}

function bearingToCardinal(bearing) {
  const b = ((Number(bearing) % 360) + 360) % 360;
  if (b >= 315 || b < 45) return "north";
  if (b >= 45 && b < 135) return "east";
  if (b >= 135 && b < 225) return "south";
  return "west";
}

const CARDINAL_OPPOSITE = {
  north: "south",
  south: "north",
  east: "west",
  west: "east",
};

const CARDINAL_ORDER = ["north", "south", "east", "west"];

/**
 * Guess which intersection approaches (legs) exist from nearby All Flow pins.
 * - 2+ distinct cardinal neighbors → those legs (T / 4-way / …)
 * - 1 neighbor → that leg + opposite (corridor / 2-leg)
 * - none → all four (CSV still filters which movements plot)
 */
export function estimateIntersectionApproaches(pin, others = []) {
  if (!pin || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) {
    return [...CARDINAL_ORDER];
  }
  const dirs = new Set();
  for (const other of others || []) {
    if (!other || other.id === pin.id) continue;
    if (!Number.isFinite(other.lat) || !Number.isFinite(other.lng)) continue;
    const dist = haversineMeters(pin, other);
    if (dist < 8 || dist > MAX_NEIGHBOR_DISTANCE_M) continue;
    dirs.add(bearingToCardinal(bearingDeg(pin, other)));
  }
  if (dirs.size >= 2) {
    return CARDINAL_ORDER.filter((a) => dirs.has(a));
  }
  if (dirs.size === 1) {
    const only = [...dirs][0];
    const pair = new Set([only, CARDINAL_OPPOSITE[only]]);
    return CARDINAL_ORDER.filter((a) => pair.has(a));
  }
  return [...CARDINAL_ORDER];
}

function neighborPairKey(aId, bId) {
  return [String(aId), String(bId)].sort().join("|");
}

function pinLocNum(pin) {
  if (pinIsAtrStation(pin)) return null;
  const raw = pin?.locIndex ?? pin?.loc_index ?? pin?.label ?? pin?.locationKey ?? pin?.id;
  const token = String(raw || "").trim();
  const code = normalizeLocIndex(token);
  if (/^\d+$/.test(code)) {
    const n = parseInt(code, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  // Grid labels like "U021" / "A009"
  const prefixed = token.match(/^[A-Za-z]+0*(\d+)$/);
  if (prefixed) {
    const n = parseInt(prefixed[1], 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  // locationKey / display stems like "26-450017-002" or "HT-002"
  const indexes = locationIndexesFromFilename(token);
  if (indexes.length) {
    const n = parseInt(indexes[indexes.length - 1], 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

/** Search radius for a pin pair — consecutive loc indexes get a longer reach. */
function neighborDistanceCap(locA, locB, sameStreet = false) {
  if (sameStreet) return MAX_CONSECUTIVE_LOC_NEIGHBOR_DISTANCE_M;
  if (locA != null && locB != null && Math.abs(locA - locB) === 1) {
    return MAX_CONSECUTIVE_LOC_NEIGHBOR_DISTANCE_M;
  }
  return MAX_NEIGHBOR_DISTANCE_M;
}

function pairAxisSide(a, b) {
  return bearingIsMostlyEastWest(bearingDeg(a, b)) ? "east" : "north";
}

function pairSharesAxisStreet(a, b, locByIndex) {
  if (!locByIndex?.size) return false;
  const side = pairAxisSide(a, b);
  const sa = streetNameForPinApproach(a, side, locByIndex);
  const sb = streetNameForPinApproach(b, side, locByIndex);
  return Boolean(sa && sb && streetsEqual(sa, sb));
}

function pairStreetsConflict(a, b, locByIndex) {
  if (!locByIndex?.size) return false;
  const side = pairAxisSide(a, b);
  const sa = streetNameForPinApproach(a, side, locByIndex);
  const sb = streetNameForPinApproach(b, side, locByIndex);
  if (sa && sb && !streetsEqual(sa, sb)) return true;
  // Similar latitude/longitude is not a corridor when the named roads differ
  // and this axis has no shared street in the locations list.
  if (!sa && !sb) {
    const other = side === "east" ? "north" : "east";
    const oa = streetNameForPinApproach(a, other, locByIndex);
    const ob = streetNameForPinApproach(b, other, locByIndex);
    if (oa && ob && !streetsEqual(oa, ob)) return true;
  }
  return false;
}

function pairAxisStreet(a, b, locByIndex) {
  if (!locByIndex?.size) return "";
  const side = pairAxisSide(a, b);
  const sa = streetNameForPinApproach(a, side, locByIndex);
  const sb = streetNameForPinApproach(b, side, locByIndex);
  if (sa && sb && streetsEqual(sa, sb)) return sa;
  return sa || sb || "";
}

function pinSharesStreet(pin, street, locByIndex) {
  if (!street) return false;
  return streetsEqual(streetNameForPinApproach(pin, "north", locByIndex), street)
    || streetsEqual(streetNameForPinApproach(pin, "east", locByIndex), street);
}

function metersPerDegLng(lat) {
  return 111320 * Math.cos((Number(lat) * Math.PI) / 180);
}

function pairAxisMeters(a, b) {
  const br = bearingDeg(a, b);
  const eastish = br >= 45 && br < 135;
  const westish = br >= 225 && br < 315;
  const southish = br >= 135 && br < 225;
  const horizontal = eastish || westish
    || (!southish && Math.abs(a.lng - b.lng) >= Math.abs(a.lat - b.lat));
  const midLat = (a.lat + b.lat) / 2;
  const ns = Math.abs(a.lat - b.lat) * 111320;
  const ew = Math.abs(a.lng - b.lng) * metersPerDegLng(midLat);
  return horizontal
    ? { horizontal: true, alongM: ew, crossM: ns }
    : { horizontal: false, alongM: ns, crossM: ew };
}

function allowedCrossTrackM(alongM, maxCrossTrackM = ALIGN_CROSS_TRACK_M) {
  return Math.min(
    ALIGN_CROSS_TRACK_MAX_M,
    Math.max(maxCrossTrackM, Number(alongM) * ALIGN_JOG_RATIO),
  );
}

/**
 * True when A–B lie on roughly the same E–W or N–S street. Short links use
 * ALIGN_CROSS_TRACK_M; longer streets may jog up to ALIGN_JOG_RATIO of the
 * along-track distance (capped). Consecutive loc pairs are exempt separately.
 */
export function corridorAxisAligned(a, b, maxCrossTrackM = ALIGN_CROSS_TRACK_M) {
  if (!a || !b) return false;
  if (!Number.isFinite(a.lat) || !Number.isFinite(a.lng)) return false;
  if (!Number.isFinite(b.lat) || !Number.isFinite(b.lng)) return false;
  const { alongM, crossM } = pairAxisMeters(a, b);
  return crossM <= allowedCrossTrackM(alongM, maxCrossTrackM);
}

/** Via sits on the A–B corridor (same axis as A–B, between the endpoints). */
function pinOnCorridorBetween(via, a, b, distAB, maxCrossTrackM = ALIGN_CROSS_TRACK_M) {
  if (!via || distAB < 8) return false;
  if (!corridorAxisAligned(a, b, maxCrossTrackM)) return false;
  if (!corridorAxisAligned(via, a, maxCrossTrackM) || !corridorAxisAligned(via, b, maxCrossTrackM)) {
    return false;
  }
  const ab = pairAxisMeters(a, b);
  const va = pairAxisMeters(via, a);
  const vb = pairAxisMeters(via, b);
  if (va.horizontal !== ab.horizontal || vb.horizontal !== ab.horizontal) return false;
  const dA = haversineMeters(via, a);
  const dB = haversineMeters(via, b);
  if (dA < 8 || dB < 8) return false;
  if (dA >= distAB || dB >= distAB) return false;
  return true;
}

/**
 * 010 west of 011, a005 south of 011: 010–a005 is a T-junction chord, not a
 * midblock. Drop it so only 011–a005 stays.
 */
function atrTmcCornerChord(tmc, atr, pins, labels = {}) {
  if (!tmc || !atr) return false;
  for (const other of pins || []) {
    if (!other || other.id === tmc.id || other.id === atr.id) continue;
    if (pinIsAtrStation(other, labels)) continue;
    const dAtrOther = haversineMeters(atr, other);
    const dAtrTmc = haversineMeters(atr, tmc);
    if (!(dAtrOther < dAtrTmc - 8)) continue;
    if (!corridorAxisAligned(atr, other)) continue;
    const ang = turningAngleDeg(other, tmc, atr);
    if (ang > 50 && ang < 130) return true;
  }
  return false;
}

function atrAtrSkippedByTmc(a, b, pins, labels = {}) {
  const distAB = haversineMeters(a, b);
  if (!(distAB > 8)) return false;
  for (const tmc of pins || []) {
    if (!tmc || tmc.id === a.id || tmc.id === b.id) continue;
    if (pinIsAtrStation(tmc, labels)) continue;
    const dA = haversineMeters(a, tmc);
    const dB = haversineMeters(b, tmc);
    if (dA < 8 || dB < 8) continue;
    if (dA >= distAB || dB >= distAB) continue;
    return true;
  }
  return false;
}

/**
 * The ATR is the midblock of a TMC–TMC corridor that is already paired, and it
 * is already tied to the other end. Then the near end joins it too (007–a006
 * when 007–012 and 012–a006 exist). A side-street ATR has no such corridor.
 */
function atrLiesOnThroughRoad(tmc, atr, pins, labels = {}, pairs = []) {
  const has = (x, y) => (pairs || []).some((pair) => (
    neighborPairKey(pair?.a?.id, pair?.b?.id) === neighborPairKey(x.id, y.id)
  ));
  for (const other of pins || []) {
    if (!other || other.id === tmc.id || other.id === atr.id) continue;
    if (pinIsAtrStation(other, labels)) continue;
    if (!has(tmc, other) || !has(atr, other)) continue;
    const dist = haversineMeters(tmc, other);
    if (!pinOnCorridorBetween(atr, tmc, other, dist)) continue;
    if (tmcPairThroughAtr(atr, tmc, other)) return true;
  }
  return false;
}

function keepAtrCorridorPair(pair, pins, labels = {}, pairs = []) {
  const aAtr = pinIsAtrStation(pair?.a, labels);
  const bAtr = pinIsAtrStation(pair?.b, labels);
  if (aAtr && bAtr) return !atrAtrSkippedByTmc(pair.a, pair.b, pins, labels);
  if (aAtr === bAtr) return !tmcTmcMeetsAtAtrCorner(pair.a, pair.b, pins, labels, pairs);
  const tmc = aAtr ? pair.b : pair.a;
  const atr = aAtr ? pair.a : pair.b;
  if (atrLiesOnThroughRoad(tmc, atr, pins, labels, pairs)) return true;
  return !atrTmcCornerChord(tmc, atr, pins, labels);
}

/** Tight corridor check for street-facing hops — no jog allowance on cross-track. */
function pinOnStrictCorridorBetween(via, a, b, distAB) {
  if (!via || distAB < 8) return false;
  const ab = pairAxisMeters(a, b);
  if (ab.crossM > ALIGN_CROSS_TRACK_M) return false;
  const va = pairAxisMeters(via, a);
  const vb = pairAxisMeters(via, b);
  if (va.horizontal !== ab.horizontal || vb.horizontal !== ab.horizontal) return false;
  if (va.crossM > ALIGN_CROSS_TRACK_M || vb.crossM > ALIGN_CROSS_TRACK_M) return false;
  const dA = haversineMeters(via, a);
  const dB = haversineMeters(via, b);
  if (dA < 8 || dB < 8) return false;
  if (dA >= distAB || dB >= distAB) return false;
  return true;
}

/**
 * Survey L-corner: via is the next loc on a ramp/leg and axis-aligned with the
 * other end, so A–C is the chord across the corner (not a parallel-street skip).
 */
function isLocCornerChord(a, b, via, locA, locB, locVia) {
  if (locVia == null) return false;
  const consA = locA != null && Math.abs(locVia - locA) === 1;
  const consB = locB != null && Math.abs(locVia - locB) === 1;
  const alignA = corridorAxisAligned(via, a);
  const alignB = corridorAxisAligned(via, b);
  if (!((consA && alignB && !alignA) || (consB && alignA && !alignB))) return false;
  const ang = turningAngleDeg(via, a, b);
  return ang >= 45 && ang <= 140;
}

/**
 * Keep only mutual nearest neighbors per cardinal (N/S/E/W).
 * Edge A–B survives when B is A's nearest in that bearing and A is B's nearest
 * in the opposite cardinal.
 */
function filterMutualNearestCardinal(edges, locOf = new Map()) {
  if (!edges.length) return edges;
  /** @type {Map<string, { otherId: string, dist: number, consecutive: boolean }>} */
  const best = new Map();
  const consider = (fromId, cardinal, otherId, dist) => {
    const key = `${fromId}:${cardinal}`;
    const fromLoc = locOf.get(fromId) ?? null;
    const otherLoc = locOf.get(otherId) ?? null;
    const consecutive = fromLoc != null && otherLoc != null && Math.abs(fromLoc - otherLoc) === 1;
    const cur = best.get(key);
    if (!cur) {
      best.set(key, { otherId, dist, consecutive });
      return;
    }
    const better =
      (consecutive && !cur.consecutive)
      || (consecutive === cur.consecutive && dist < cur.dist);
    if (better) best.set(key, { otherId, dist, consecutive });
  };
  for (const edge of edges) {
    const cardAB = bearingToCardinal(bearingDeg(edge.a, edge.b));
    const cardBA = CARDINAL_OPPOSITE[cardAB];
    consider(edge.a.id, cardAB, edge.b.id, edge.dist);
    consider(edge.b.id, cardBA, edge.a.id, edge.dist);
  }
  return edges.filter((edge) => {
    const cardAB = bearingToCardinal(bearingDeg(edge.a, edge.b));
    const cardBA = CARDINAL_OPPOSITE[cardAB];
    const aBest = best.get(`${edge.a.id}:${cardAB}`);
    const bBest = best.get(`${edge.b.id}:${cardBA}`);
    return aBest?.otherId === edge.b.id && bBest?.otherId === edge.a.id;
  });
}

/** Interior angle at `at` between points `from` and `to`, in 0..180°. */
export function turningAngleDeg(at, from, to) {
  const ba = bearingDeg(at, from);
  const bc = bearingDeg(at, to);
  let delta = Math.abs(ba - bc);
  if (delta > 180) delta = 360 - delta;
  return delta;
}

/**
 * Corridor links between nearby pins.
 * Cardinal nearest-east connected 005–008 (closer) instead of 005–006 (next
 * loc on the same road). Skip a hop only when another plotted loc sits on the
 * same corridor between the two pins (or is the L-corner of a consecutive ramp),
 * or when a via pin lies on a nearly straight street.
 *
 * Complexity note: a naive per-edge via scan is O(C·n) ≈ O(n³) worst case.
 * We (1) cache haversine distances for repeated pairs, (2) limit via checks to
 * pins already within MAX_NEIGHBOR_DISTANCE_M of either endpoint, and
 * (3) above CORRIDOR_FULL_VIA_MAX_PINS skip the expensive via/loc-hop filter
 * and return proximity candidates only (practical guard for huge pin sets).
 */
export const CORRIDOR_FULL_VIA_MAX_PINS = 500;

function corridorPairKey(idA, idB) {
  const a = String(idA);
  const b = String(idB);
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

const CARDINAL_CENTER = { north: 0, east: 90, south: 180, west: 270 };

function streetsEqual(a, b) {
  return streetsMatch(a, b);
}

function bearingNearCardinal(bearing, cardinal, toleranceDeg = 55) {
  const b = ((Number(bearing) % 360) + 360) % 360;
  const center = CARDINAL_CENTER[cardinal];
  let delta = Math.abs(b - center);
  if (delta > 180) delta = 360 - delta;
  return delta <= toleranceDeg;
}

/** True when `other` lies on the geographic side indicated by `card` from `pin`. */
function pinOnCardinalSide(pin, other, card) {
  const midLat = (pin.lat + other.lat) / 2;
  const metersPerDegLng = Math.cos((midLat * Math.PI) / 180) * 111320;
  const dLat = (other.lat - pin.lat) * 111320;
  const dLng = (other.lng - pin.lng) * metersPerDegLng;
  if (card === "south") return dLat < -8;
  if (card === "north") return dLat > 8;
  if (card === "east") return dLng > 8;
  if (card === "west") return dLng < -8;
  return false;
}

/** Another plotted pin sits on the corridor axis between `pin` and `other`. */
function hasPinOnCorridorBetween(pin, other, list, distBetween) {
  const distPO = distBetween(pin, other);
  if (distPO < 8) return false;
  for (const via of list) {
    if (via.id === pin.id || via.id === other.id) continue;
    if (pinIsAtrStation(via)) continue;
    if (pinOnStrictCorridorBetween(via, pin, other, distPO)) return true;
  }
  return false;
}

function streetFacingGeometryOk(pin, other, card, locOf) {
  const locA = locOf.get(pin.id);
  const locB = locOf.get(other.id);
  const consecutive = locA != null && locB != null && Math.abs(locA - locB) === 1;
  if (consecutive || corridorAxisAligned(pin, other)) return true;
  // Jogged N–S streets only (e.g. 012 south ↔ 020 north on Park St).
  if (card !== "north" && card !== "south") return false;
  const ab = pairAxisMeters(pin, other);
  if (ab.horizontal) return false;
  return ab.crossM <= allowedCrossTrackM(ab.alongM) * 2.5;
}

/**
 * Add corridor links when facing legs share the same street name from the
 * locations list — even when geographic mutual-nearest or loc-hop filters drop them.
 */
function addStreetFacingCorridorPairs(edges, list, locByIndex, locOf, distBetween) {
  if (!locByIndex?.size || !list.length) return edges;
  const keys = new Set(edges.map((e) => e.key));
  const extra = [];

  for (const pin of list) {
    for (const card of CARDINAL_ORDER) {
      const pinStreet = streetNameForPinApproach(pin, card, locByIndex);
      if (!pinStreet) continue;
      const opp = CARDINAL_OPPOSITE[card];

  let best = null;
  let bestDist = Infinity;

      for (const other of list) {
        if (other.id === pin.id) continue;
        const otherStreet = streetNameForPinApproach(other, opp, locByIndex);
        if (!streetsEqual(pinStreet, otherStreet)) continue;
        if (!pinOnCardinalSide(pin, other, card)) continue;
        if (!bearingNearCardinal(bearingDeg(pin, other), card, 70)) continue;
        if (hasPinOnCorridorBetween(pin, other, list, distBetween)) continue;
        if (!streetFacingGeometryOk(pin, other, card, locOf)) continue;

        const locA = locOf.get(pin.id);
        const locB = locOf.get(other.id);
        const dist = distBetween(pin, other);
        const cap = neighborDistanceCap(locA, locB, true);
        if (dist > cap || dist < 8) continue;

        if (dist < bestDist) {
      bestDist = dist;
          best = other;
        }
      }

      if (!best) continue;
      const key = neighborPairKey(pin.id, best.id);
      if (keys.has(key)) {
        const existing = edges.find((e) => e.key === key)
          || extra.find((e) => e.key === key);
        if (existing && !existing.approachA) {
          if (existing.a.id === pin.id) {
            existing.approachA = card;
            existing.approachB = opp;
          } else if (existing.b.id === pin.id) {
            existing.approachB = card;
            existing.approachA = opp;
          }
        }
        continue;
      }
      keys.add(key);
      extra.push({
        a: pin,
        b: best,
        dist: bestDist,
        key,
        approachA: card,
        approachB: opp,
      });
    }
  }

  return extra.length ? [...edges, ...extra] : edges;
}

export function findCorridorNeighborPairs(pins, options = {}) {
  const { locByIndex } = options;
  const list = (pins || []).filter(
    (p) => p && p.id != null && Number.isFinite(p.lat) && Number.isFinite(p.lng),
  );
  if (list.length < 2) return [];

  /** @type {Map<string, number>} */
  const distCache = new Map();
  const distBetween = (a, b) => {
    const key = corridorPairKey(a.id, b.id);
    let d = distCache.get(key);
    if (d == null) {
      d = haversineMeters(a, b);
      distCache.set(key, d);
    }
    return d;
  };

  const locOf = new Map(list.map((p) => [p.id, pinLocNum(p)]));

  /** @type {Map<string, object[]>} */
  const nearById = new Map(list.map((p) => [p.id, []]));
  const candidates = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (pairStreetsConflict(a, b, locByIndex)) continue;
      const locA = locOf.get(a.id);
      const locB = locOf.get(b.id);
      const dist = distBetween(a, b);
      const sameStreet = pairSharesAxisStreet(a, b, locByIndex);
      const cap = neighborDistanceCap(locA, locB, sameStreet);
      if (dist > cap || dist < 8) continue;
      // Consecutive locs may sit on ramps/diagonals; all others must share an axis.
      const consecutive = locA != null && locB != null && Math.abs(locA - locB) === 1;
      if (!consecutive && !sameStreet && !corridorAxisAligned(a, b)) continue;
      nearById.get(a.id).push(b);
      nearById.get(b.id).push(a);
      candidates.push({
        a,
        b,
        dist,
        key: neighborPairKey(a.id, b.id),
      });
    }
  }

  // Huge maps: keep proximity + alignment links, skip O(C·degree) via/loc filtering.
  if (list.length > CORRIDOR_FULL_VIA_MAX_PINS) {
    return addTmcPairsAcrossAtr(
      addStreetFacingCorridorPairs(
        filterMutualNearestCardinal(candidates, locOf),
        list,
        locByIndex,
        locOf,
        distBetween,
      ),
      list,
    );
  }

  const drop = new Set();
  for (const edge of candidates) {
    const locA = locOf.get(edge.a.id);
    const locB = locOf.get(edge.b.id);
    const consecutiveLoc = locA != null && locB != null && Math.abs(locA - locB) === 1;
    const axisStreet = pairAxisStreet(edge.a, edge.b, locByIndex);
    if (locA != null && locB != null && Math.abs(locA - locB) > 1) {
      const lo = Math.min(locA, locB);
      const hi = Math.max(locA, locB);
      const skipped = list.some((p) => {
        const n = locOf.get(p.id);
        if (n == null || n <= lo || n >= hi) return false;
        if (p.id === edge.a.id || p.id === edge.b.id) return false;
        if (pinIsAtrStation(p)) return false;
        if (pinOnCorridorBetween(p, edge.a, edge.b, edge.dist)) return true;
        return isLocCornerChord(edge.a, edge.b, p, locA, locB, n);
      });
      if (skipped) drop.add(edge.key);
    }

    const ac = edge.dist;
    const viaPool = nearById.get(edge.a.id).concat(nearById.get(edge.b.id));
    const viaSeen = new Set();
    for (const via of viaPool) {
      if (via.id === edge.a.id || via.id === edge.b.id) continue;
      if (viaSeen.has(via.id)) continue;
      if (pinIsAtrStation(via)) continue;
      viaSeen.add(via.id);
      const viaLoc = locOf.get(via.id);
      const dViaA = distBetween(via, edge.a);
      const dViaB = distBetween(via, edge.b);
      if (dViaA < 8 || dViaB < 8) continue;
      if (dViaA >= ac || dViaB >= ac) continue;
      if (
        dViaA > neighborDistanceCap(viaLoc, locA, pinSharesStreet(via, axisStreet, locByIndex))
        || dViaB > neighborDistanceCap(viaLoc, locB, pinSharesStreet(via, axisStreet, locByIndex))
      ) continue;
      if (turningAngleDeg(via, edge.a, edge.b) > 145 && !consecutiveLoc) {
        if (axisStreet && !pinSharesStreet(via, axisStreet, locByIndex)) continue;
        drop.add(edge.key);
      }
    }
  }

  const filtered = filterMutualNearestCardinal(
    candidates.filter((e) => !drop.has(e.key)),
    locOf,
  );
  return addTmcPairsAcrossAtr(
    addStreetFacingCorridorPairs(
      filtered,
      list,
      locByIndex,
      locOf,
      distBetween,
    ),
    list,
  );
}

/**
 * Keep TMC–TMC even when an ATR sits on that road: 001–002 stays, and
 * 001–a001 / a001–002 stay as a second line with percentages.
 */
function pushCorridorPair(list, seen, a, b) {
  const key = neighborPairKey(a?.id, b?.id);
  if (!key || seen.has(key) || String(a.id) === String(b.id)) return;
  const dist = haversineMeters(a, b);
  const approachA = bearingToCardinal(bearingDeg(a, b));
  list.push({
    a,
    b,
    key,
    dist,
    approachA,
    approachB: CARDINAL_OPPOSITE[approachA],
  });
  seen.add(key);
}

function tmcPairThroughAtr(atr, a, b) {
  const fromAtrA = bearingToCardinal(bearingDeg(atr, a));
  const fromAtrB = bearingToCardinal(bearingDeg(atr, b));
  return CARDINAL_OPPOSITE[fromAtrA] === fromAtrB;
}

function tmcListedWithAtr(tmc, atr, pairs) {
  if (tmc?.id == null || atr?.id == null) return false;
  const tmcId = String(tmc.id);
  const atrId = String(atr.id);
  return (pairs || []).some((pair) => {
    const aId = pair?.a?.id;
    const bId = pair?.b?.id;
    if (aId == null || bId == null) return false;
    const ids = [String(aId), String(bId)];
    return ids.includes(tmcId) && ids.includes(atrId);
  });
}

function atrHasListedTmc(atr, pairs) {
  if (atr?.id == null) return false;
  const atrId = String(atr.id);
  return (pairs || []).some((pair) => (
    String(pair?.a?.id) === atrId || String(pair?.b?.id) === atrId
  ));
}

function tmcMeetsAtr(tmc, atr, pairs) {
  if (tmcListedWithAtr(tmc, atr, pairs)) return true;
  if (atrHasListedTmc(atr, pairs)) return false;
  return corridorAxisAligned(tmc, atr);
}

/**
 * Two TMCs on different roads of the same ATR (west + north of a station).
 * An ATR on a side street of only one TMC does not cancel the other TMC–TMC.
 */
function tmcTmcMeetsAtAtrCorner(a, b, pins, labels = {}, pairs = []) {
  if (!a || !b || corridorAxisAligned(a, b)) return false;
  const distAB = haversineMeters(a, b);
  for (const atr of pins || []) {
    if (!atr || atr.id === a.id || atr.id === b.id) continue;
    if (!pinIsAtrStation(atr, labels)) continue;
    const dA = haversineMeters(atr, a);
    const dB = haversineMeters(atr, b);
    if (!(dA < distAB && dB < distAB)) continue;
    if (!tmcMeetsAtr(a, atr, pairs) || !tmcMeetsAtr(b, atr, pairs)) continue;
    const fromAtrA = bearingToCardinal(bearingDeg(atr, a));
    const fromAtrB = bearingToCardinal(bearingDeg(atr, b));
    if (CARDINAL_OPPOSITE[fromAtrA] === fromAtrB) continue;
    return true;
  }
  return false;
}

function tmcSitsOnCorridorBetween(a, b, pins, labels) {
  const dist = haversineMeters(a, b);
  return (pins || []).some((pin) => (
    pin
    && pin.id !== a?.id
    && pin.id !== b?.id
    && !pinIsAtrStation(pin, labels)
    && pinOnCorridorBetween(pin, a, b, dist)
  ));
}

export function addTmcPairsAcrossAtr(pairs, pins, labels = {}) {
  const list = Array.isArray(pairs) ? [...pairs] : [];
  const pinById = new Map((pins || []).map((pin) => [String(pin.id), pin]));
  const seen = new Set(list.map((pair) => neighborPairKey(pair?.a?.id, pair?.b?.id)));
  const atrs = (pins || []).filter((pin) => pinIsAtrStation(pin, labels));
  for (const atr of atrs) {
    const neighbors = [];
    for (const pair of list) {
      if (String(pair?.a?.id) === String(atr.id)) neighbors.push(pair.b);
      else if (String(pair?.b?.id) === String(atr.id)) neighbors.push(pair.a);
    }
    const tmcs = neighbors.filter((pin) => pin && !pinIsAtrStation(pin, labels));
    for (let i = 0; i < tmcs.length; i += 1) {
      for (let j = i + 1; j < tmcs.length; j += 1) {
        const a = pinById.get(String(tmcs[i].id)) || tmcs[i];
        const b = pinById.get(String(tmcs[j].id)) || tmcs[j];
        // Opposite through the ATR (010–018 on Havana), or the two TMCs
        // already share a road (009–010 on 160th while a004 sits north of 010).
        if (!tmcPairThroughAtr(atr, a, b) && !corridorAxisAligned(a, b)) continue;
        if (tmcSitsOnCorridorBetween(a, b, pins, labels)) continue;
        pushCorridorPair(list, seen, a, b);
      }
    }
  }
  // Consecutive TMC locs (001–002) beat a closer ATR in mutual-nearest.
  // Put 001–a001 and a001–002 back so both lines remain.
  for (const pair of [...list]) {
    const a = pair?.a;
    const b = pair?.b;
    if (!a || !b) continue;
    if (pinIsAtrStation(a, labels) || pinIsAtrStation(b, labels)) continue;
    const dist = pair.dist ?? haversineMeters(a, b);
    for (const atr of atrs) {
      if (!pinOnCorridorBetween(atr, a, b, dist)) continue;
      const station = pinById.get(String(atr.id)) || atr;
      pushCorridorPair(list, seen, a, station);
      pushCorridorPair(list, seen, b, station);
    }
  }
  return list.filter((pair) => keepAtrCorridorPair(pair, pins, labels, list));
}

/**
 * Grid View draws one stroke per road. An ATR that already sits on a TMC–TMC
 * corridor does not get a second dash. Global View keeps both strokes.
 */
export function corridorPairsForGridView(pairs, labels = {}) {
  const list = Array.isArray(pairs) ? pairs : [];
  const spans = list.filter((pair) => (
    pair?.a
    && pair?.b
    && !pinIsAtrStation(pair.a, labels)
    && !pinIsAtrStation(pair.b, labels)
  ));
  return list.filter((pair) => {
    const aAtr = pinIsAtrStation(pair?.a, labels);
    const bAtr = pinIsAtrStation(pair?.b, labels);
    if (aAtr === bAtr) return true;
    const atr = aAtr ? pair.a : pair.b;
    return !spans.some((span) => {
      const dist = span.dist ?? haversineMeters(span.a, span.b);
      return pinOnCorridorBetween(atr, span.a, span.b, dist);
    });
  });
}

export function findCardinalNeighborPairs(pins, options = {}) {
  const horizontal = [];
  const vertical = [];
  const seenH = new Set();
  const seenV = new Set();
  const source = addTmcPairsAcrossAtr(
    Array.isArray(options.pairs)
      ? options.pairs
      : findCorridorNeighborPairs(pins, options),
    pins,
    options.labels,
  );

  for (const { a, b, key, approachA } of source) {
    // The leg the corridor leaves decides which slots face each other, so it
    // also decides the axis: an east/west leg compares ET/WT (a WB/EB pair) and
    // a north/south leg compares NT/ST (an NB/SB pair). Raw lng/lat ordering
    // disagrees once a schematic is rotated and would flip the bound labels.
    const side = CARDINAL_OPPOSITE[approachA]
      ? approachA
      : bearingToCardinal(bearingDeg(a, b));
    if (side === "east" || side === "west") {
      if (seenH.has(key)) continue;
      seenH.add(key);
      const west = side === "east" ? a : b;
      const east = side === "east" ? b : a;
      horizontal.push({ west, east });
    } else {
      if (seenV.has(key)) continue;
      seenV.add(key);
      const north = side === "south" ? a : b;
      const south = side === "south" ? b : a;
      vertical.push({ north, south });
    }
  }

  return { horizontal, vertical };
}

/**
 * `options.pairs` (road-network corridors) or `options.locByIndex` must match
 * what the Grid View dash lines use, or a linked pair carries no badge.
 *
 * Opposite E–W / N–S links keep the shared-edge H/V slot pairs (EB/WB, NB/SB).
 * Turn links (N–E, S–W, …) use the same directed streams as Iterate
 * ("SB → EB", "WB → NB", …) so map/grid percentages match the panel.
 */
export function computeMapComparisonBadges(pins, cells, nodeSlots, labels = {}, options = {}) {
  const enriched = (pins || []).map((pin) => {
    if (!pin || pin.locIndex != null || pin.loc_index != null) return pin;
    const fromLabel = labels?.[pin.id];
    if (fromLabel == null || fromLabel === "") return pin;
    return { ...pin, locIndex: fromLabel };
  });
  const sourcePairs = Array.isArray(options.pairs)
    ? options.pairs
    : findCorridorNeighborPairs(enriched, options);
  const oppositePairs = [];
  const turnPairs = [];
  for (const pair of sourcePairs) {
    if (isTurnConnectionSides(pair?.approachA, pair?.approachB)) turnPairs.push(pair);
    else oppositePairs.push(pair);
  }

  const badges = [];
  const { horizontal, vertical } = findCardinalNeighborPairs(enriched, {
    ...options,
    pairs: oppositePairs,
  });

  for (const { west, east } of horizontal) {
    const slotsA = nodeSlots[west.id] || [];
    const slotsB = nodeSlots[east.id] || [];
    const valsA = cells[west.id] || {};
    const valsB = cells[east.id] || {};
    const axisLabel = connectionAxisLabel("west", "east") || "W↔E";
    H_COMPARE_PAIRS.forEach(({ aKey, bKey }) => {
      if (!slotVisible(slotsA, aKey) || !slotVisible(slotsB, bKey)) return;
      const cmp = flowCompare(valsA[aKey], valsB[bKey]);
      if (!cmp.text) return;
      badges.push({
        id: `h-${west.id}-${east.id}-${aKey}-${bKey}`,
        lat: (west.lat + east.lat) / 2,
        lng: (west.lng + east.lng) / 2,
        cmp,
        direction: "h",
        axisLabel,
        boundLabel: COMPARE_BOUND_BY_SLOTS[`${aKey}|${bKey}`] || null,
        aPinId: west.id,
        bPinId: east.id,
        aSlot: aKey,
        bSlot: bKey,
      });
    });
  }

  for (const { north, south } of vertical) {
    const slotsA = nodeSlots[north.id] || [];
    const slotsB = nodeSlots[south.id] || [];
    const valsA = cells[north.id] || {};
    const valsB = cells[south.id] || {};
    const axisLabel = connectionAxisLabel("north", "south") || "N↔S";
    V_COMPARE_PAIRS.forEach(({ aKey, bKey }) => {
      if (!slotVisible(slotsA, aKey) || !slotVisible(slotsB, bKey)) return;
      const cmp = flowCompare(valsA[aKey], valsB[bKey]);
      if (!cmp.text) return;
      badges.push({
        id: `v-${north.id}-${south.id}-${aKey}-${bKey}`,
        lat: (north.lat + south.lat) / 2,
        lng: (north.lng + south.lng) / 2,
        cmp,
        direction: "v",
        axisLabel,
        boundLabel: COMPARE_BOUND_BY_SLOTS[`${aKey}|${bKey}`] || null,
        aPinId: north.id,
        bPinId: south.id,
        aSlot: aKey,
        bSlot: bKey,
      });
    });
  }

  for (const pair of turnPairs) {
    if (!pair?.a?.id || !pair?.b?.id) continue;
    const sideA = pair.approachA;
    const sideB = pair.approachB;
    const streams = directedConnectionStreams(sideA, sideB);
    if (!streams.length) continue;
    const slotsByPin = {
      [pair.a.id]: nodeSlots[pair.a.id] || [],
      [pair.b.id]: nodeSlots[pair.b.id] || [],
    };
    const valsByPin = {
      [pair.a.id]: cells[pair.a.id] || {},
      [pair.b.id]: cells[pair.b.id] || {},
    };
    const axisLabel = connectionAxisLabel(sideA, sideB);
    for (const stream of streams) {
      // Iterate DIF = IN − OUT. flowCompare(a,b) is b−a, so pass OUT then IN.
      const inOnA = stream.inSide === "a";
      const outPinId = inOnA ? pair.b.id : pair.a.id;
      const inPinId = inOnA ? pair.a.id : pair.b.id;
      const outSlot = inOnA ? stream.slotB : stream.slotA;
      const inSlot = inOnA ? stream.slotA : stream.slotB;
      if (!outSlot || !inSlot) continue;
      if (!slotVisible(slotsByPin[outPinId], outSlot) || !slotVisible(slotsByPin[inPinId], inSlot)) continue;
      const cmp = flowCompare(valsByPin[outPinId][outSlot], valsByPin[inPinId][inSlot]);
      if (!cmp.text) continue;
      badges.push({
        id: `t-${pair.a.id}-${pair.b.id}-${outSlot}-${inSlot}`,
        lat: (Number(pair.a.lat) + Number(pair.b.lat)) / 2,
        lng: (Number(pair.a.lng) + Number(pair.b.lng)) / 2,
        cmp,
        direction: "turn",
        axisLabel,
        boundLabel: stream.title || null,
        aPinId: outPinId,
        bPinId: inPinId,
        aSlot: outSlot,
        bSlot: inSlot,
        sideA,
        sideB,
      });
    }
  }

  // Stack index for badges sharing the same map position (avoids overlapping text)
  const groups = new Map();
  for (const badge of badges) {
    const key = `${badge.lat.toFixed(6)}|${badge.lng.toFixed(6)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(badge);
  }
  const stacked = [];
  for (const group of groups.values()) {
    group.forEach((badge, stackIndex) => {
      stacked.push({ ...badge, stackIndex, stackCount: group.length });
    });
  }
  return stacked;
}

/**
 * Explains a comparison badge in plain language: which side is which, which
 * movement slots it compares, and exactly how the diff/% are derived —
 * fixes the "what does 8 mean, is it Loc1−Loc2 or Loc2−Loc1" ambiguity.
 */
export function comparisonBadgeTooltip(badge, labelFor) {
  const aLabel = labelFor?.(badge.aPinId) || badge.aPinId || "?";
  const bLabel = labelFor?.(badge.bPinId) || badge.bPinId || "?";
  const bound = comparisonBadgeBoundLabel(badge);
  const arrow = badge.direction === "v" ? "↓" : badge.direction === "turn" ? "⤴" : "→";
  const signedDiff = badge.cmp?.text?.split(" | ")[1] ?? "";
  const prefix = bound ? `${bound}: ` : "";
  return (
    `${prefix}${badge.aSlot} @ Loc ${aLabel}  ${arrow}  ${badge.bSlot} @ Loc ${bLabel}\n`
    + `Diff = Loc ${bLabel} − Loc ${aLabel} = ${signedDiff}\n`
    + `Left % = change vs Loc ${aLabel}.\n`
    + `Right % = change vs Loc ${bLabel}.`
  );
}

export function comparisonBadgeStyle(tone, d) {
  if (tone === "match") {
    return d
      ? { background: "#065f46", color: "#ecfdf5", border: "2px solid #34d399" }
      : { background: "#ffffff", color: "#065f46", border: "2px solid #6ee7b7" };
  }
  if (tone === "near") {
    return d
      ? { background: "#92400e", color: "#fffbeb", border: "2px solid #fbbf24" }
      : { background: "#ffffff", color: "#92400e", border: "2px solid #fcd34d" };
  }
  if (tone === "off") {
    return d
      ? { background: "#991b1b", color: "#fef2f2", border: "2px solid #f87171" }
      : { background: "#ffffff", color: "#991b1b", border: "2px solid #fca5a5" };
  }
  return d
    ? { background: "#1e293b", color: "#f1f5f9", border: "2px solid #64748b" }
    : { background: "#ffffff", color: "#1e293b", border: "2px solid #cbd5e1" };
}

export function comparisonToneClass(tone, d) {
  if (tone === "match") return d ? "bg-emerald-800/90 text-emerald-100 border-emerald-600/60" : "bg-emerald-100 text-emerald-900 border-emerald-300";
  if (tone === "near") return d ? "bg-amber-800/90 text-amber-100 border-amber-600/60" : "bg-amber-100 text-amber-900 border-amber-300";
  if (tone === "off") return d ? "bg-red-800/90 text-red-100 border-red-600/60" : "bg-red-100 text-red-900 border-red-300";
  return d ? "bg-slate-800 text-slate-200 border-slate-600" : "bg-slate-100 text-slate-800 border-slate-300";
}

/**
 * Flow slot pairs for Iterate. Out is where the flow starts, in is where it arrives.
 * Horizontal (A west, B east): EB = WL|WT, WB = EL|ET
 * Vertical (A north, B south): NB = ST|SL, SB = NT|NL
 */
export const H_ITER_SECTIONS = [
  { title: "EB", slotA: "WL", slotB: "WT" },
  { title: "WB", slotA: "EL", slotB: "ET" },
];
export const V_ITER_SECTIONS = [
  { title: "NB", slotA: "ST", slotB: "SL" },
  { title: "SB", slotA: "NT", slotB: "NL" },
];

/**
 * Dif between the two ends of one flow (valA @ the west/north loc, valB @ the east/south loc):
 *   NB / WB → valA − valB   (ST−SL, EL−ET)
 *   SB / EB → valB − valA   (NL−NT, WT−WL)
 */
export function iterateSlotDif(title, valA, valB) {
  if (valA == null || valB == null) return null;
  const a = Number(valA);
  const b = Number(valB);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (title === "NB" || title === "WB") return a - b;
  return b - a;
}

/**
 * Excel All Flow Iterate Adj Dif formulas:
 *   WB / NB → Dif + LocA − LocB
 *   EB / SB → Dif − LocA + LocB
 */
export function iterateAdjDif(title, dif, locA = 0, locB = 0) {
  const a = Number(locA) || 0;
  const b = Number(locB) || 0;
  const d = Number(dif) || 0;
  if (title === "WB" || title === "NB") return d + a - b;
  return d - a + b;
}

/** Header like macro: "Loc 001". */
export function iterateLocHeader(code, fallbackLabel = "") {
  const c = normalizeLocIndex(code);
  if (c) return `Loc ${c}`;
  const raw = String(fallbackLabel || "").trim();
  const indexes = locationIndexesFromFilename(raw);
  if (indexes.length) return `Loc ${normalizeLocIndex(indexes[0])}`;
  if (/^\d+$/.test(raw)) return `Loc ${normalizeLocIndex(raw)}`;
  return raw || "Loc";
}

/** TMC, ATR, and mixed pairs use the same unlinked copy. */
export function noDirectConnectionNotice(headA, headB) {
  return `${headA} and ${headB} have no direct connection.`;
}

/** Badges that involve this pin (as either side of an adjacent pair). */
export function comparisonBadgesForPin(badges, pinId) {
  const pid = String(pinId || "");
  if (!pid || !badges?.length) return [];
  return badges.filter(
    (badge) => String(badge.aPinId) === pid || String(badge.bPinId) === pid,
  );
}

/**
 * Group a pin's comparison badges by partner loc, for the info-box panel.
 * Recomputes whenever pins move — partners follow current adjacency.
 */
export function groupPinComparisonsByPartner(badges, pinId, labelFor) {
  const pid = String(pinId || "");
  const groups = new Map();
  for (const badge of comparisonBadgesForPin(badges, pinId)) {
    const partnerId = String(badge.aPinId) === pid ? badge.bPinId : badge.aPinId;
    let group = groups.get(partnerId);
    if (!group) {
      const partnerLabel = labelFor?.(partnerId) || partnerId || "?";
      const axisLabel = badge.axisLabel
        || (badge.direction === "v" ? "N↔S" : badge.direction === "h" ? "W↔E" : "");
      group = {
        partnerId,
        partnerLabel,
        direction: badge.direction,
        axisLabel,
        badges: [],
      };
      groups.set(partnerId, group);
    }
    group.badges.push(badge);
  }
  return [...groups.values()];
}

/** Comparison badges for an adjacent pin pair (corridor / broken line). */
export function badgesForPinPair(badges, pinAId, pinBId) {
  const a = String(pinAId || "");
  const b = String(pinBId || "");
  if (!a || !b) return [];
  return (badges || []).filter(
    (badge) => (String(badge.aPinId) === a && String(badge.bPinId) === b)
      || (String(badge.aPinId) === b && String(badge.bPinId) === a),
  );
}

const COMPARE_BOUNDS_BY_LEG_SIDE = {
  north: ["NB", "SB"],
  south: ["NB", "SB"],
  east: ["EB", "WB"],
  west: ["EB", "WB"],
};

/**
 * Badges for a pin leg that faces a corridor neighbor.
 * When `partnerPinId` is set, limits to that pair; otherwise any partner on that side.
 */
export function badgesForPinLegSide(badges, pinId, side, partnerPinId = null) {
  const pid = String(pinId || "");
  if (!pid || !side) return [];
  const allowed = new Set(COMPARE_BOUNDS_BY_LEG_SIDE[side] || []);
  let list = (badges || []).filter(
    (b) => String(b.aPinId) === pid || String(b.bPinId) === pid,
  );
  if (partnerPinId) list = badgesForPinPair(list, pid, partnerPinId);
  return list.filter((b) => {
    const tokens = comparisonBoundTokens(comparisonBadgeBoundLabel(b));
    return tokens.some((token) => allowed.has(token));
  });
}

/** Map pin id → { north|south|east|west: neighborPinId } from corridor edges. */
export function buildCorridorNeighborsByPinSide(pins, options = {}) {
  const out = {};
  const cardinalOf = (br) => {
    const b = ((Number(br) % 360) + 360) % 360;
    if (b >= 315 || b < 45) return "north";
    if (b < 135) return "east";
    if (b < 225) return "south";
    return "west";
  };
  const pairs = Array.isArray(options.pairs)
    ? options.pairs
    : findCorridorNeighborPairs(pins || [], options);
  for (const { a, b, approachA, approachB } of pairs) {
    if (!a?.id || !b?.id) continue;
    if (!out[a.id]) out[a.id] = {};
    if (!out[b.id]) out[b.id] = {};
    // Same side resolution as the dash-line connectors so leg hover matches.
    out[a.id][approachA ?? cardinalOf(bearingDeg(a, b))] = b.id;
    out[b.id][approachB ?? cardinalOf(bearingDeg(b, a))] = a.id;
  }
  return out;
}
