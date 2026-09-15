/** BT filename classification keywords — canonical names, aliases, typo detection. */

import { MANUAL_COUNT_FOLDERS } from "./uploadConstants.js";
import { normalizeClassificationTypeKey } from "./flowCompareCore.js";

const SINGULAR = {
  Bikes: "Bike", Buses: "Bus", Cars: "Car", Peds: "Ped", Trucks: "Truck",
  Duals: "Dual", Totals: "Total", Others: "Other",
};
const ALIAS_TO_FOLDER = new Map([["HT", "Trucks"]]);

/** Short direction / lane prefix + master keyword (e.g. C Bikes, R Bikes, S Bikes). */
const DIRECTION_PREFIX_RE = /^([A-Za-z]{1,2})\s+(.+)$/;

const alnum = (s) => String(s || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      curr[j] = Math.min(
        curr[j - 1] + 1,
        prev[j] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev.splice(0, prev.length, ...curr);
  }
  return prev[b.length];
}

function addCatalog(rows, seen, display, folder) {
  const token = alnum(display);
  const canonicalKey = normalizeClassificationTypeKey(folder);
  const dedupe = `${token}\0${canonicalKey}`;
  if (!token || seen.has(dedupe)) return;
  seen.add(dedupe);
  rows.push({ display, canonicalKey, alnum: token });
}

const KEYWORD_CATALOG = (() => {
  const rows = [];
  const seen = new Set();
  for (const folder of MANUAL_COUNT_FOLDERS) {
    addCatalog(rows, seen, folder, folder);
    if (SINGULAR[folder]) addCatalog(rows, seen, SINGULAR[folder], folder);
  }
  for (const [alias, folder] of ALIAS_TO_FOLDER) addCatalog(rows, seen, alias, folder);
  return rows;
})();

const MASTER_SUFFIX_FORMS = (() => {
  const forms = new Set(MANUAL_COUNT_FOLDERS);
  for (const folder of MANUAL_COUNT_FOLDERS) {
    if (SINGULAR[folder]) forms.add(SINGULAR[folder]);
  }
  for (const alias of ALIAS_TO_FOLDER.keys()) forms.add(alias);
  return [...forms].sort((a, b) => b.length - a.length);
})();

const KNOWN_KEYS = new Map(
  MANUAL_COUNT_FOLDERS.map((folder) => [normalizeClassificationTypeKey(folder), folder]),
);

export const isSingleKeywordClassificationToken = (token) =>
  String(token || "").trim().split(/[^A-Za-z0-9]+/).filter(Boolean).length === 1;

const isKnownKeywordWord = (word) =>
  KNOWN_KEYS.has(normalizeClassificationTypeKey(word)) || ALIAS_TO_FOLDER.has(alnum(word));

const WORD_PART_RE = /[A-Za-z0-9]+|[^A-Za-z0-9]+/g;

function findMisspelledKeywordMatch(needle) {
  const key = alnum(needle);
  if (!key) return null;

  let best = null;
  let bestDist = Infinity;
  let secondDist = Infinity;
  for (const row of KEYWORD_CATALOG) {
    const dist = levenshtein(key, row.alnum);
    if (dist < bestDist) [secondDist, bestDist, best] = [bestDist, dist, row];
    else if (dist < secondDist) secondDist = dist;
  }
  if (!best || !bestDist) return null;

  const minLen = Math.min(key.length, best.alnum.length);
  const maxAllowed = minLen <= 3 ? 1 : minLen <= 7 ? 2 : 3;
  if (bestDist > maxAllowed) return null;
  if (bestDist >= 2 && secondDist <= bestDist) return null;
  if (bestDist === 2 && secondDist === 2) return null;
  return { display: best.display, canonicalKey: best.canonicalKey };
}

/** Keyword plus stray trailing letters (Bikesdfgs, Bikessss). */
function garbageSuffixAfterKeyword(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  for (const kw of MASTER_SUFFIX_FORMS) {
    if (raw.length <= kw.length) continue;
    if (!raw.toLowerCase().startsWith(kw.toLowerCase())) continue;
    const tail = raw.slice(kw.length);
    if (/^[a-z]+$/i.test(tail)) return kw;
  }
  return null;
}

function validCustomResolution(raw) {
  const normKey = normalizeClassificationTypeKey(raw);
  return { status: "custom", canonicalKey: normKey, displayName: raw };
}

function misspelledResolution(raw, suggestedDisplay, canonicalKey) {
  return { status: "misspelled", token: raw, suggestedDisplay, canonicalKey };
}

function resolveKeywordSuffixMisspelling(fullToken, suffix, formatSuggested) {
  if (isKnownKeywordWord(suffix)) return null;

  const garbageKw = garbageSuffixAfterKeyword(suffix);
  if (garbageKw) {
    const suggested = formatSuggested(garbageKw);
    return misspelledResolution(fullToken, suggested, normalizeClassificationTypeKey(suggested));
  }

  const fuzzy = findMisspelledKeywordMatch(suffix);
  if (!fuzzy) return null;
  const suggested = formatSuggested(fuzzy.display);
  return misspelledResolution(fullToken, suggested, normalizeClassificationTypeKey(suggested));
}

function resolveDirectionPrefixedToken(raw) {
  const match = raw.match(DIRECTION_PREFIX_RE);
  if (!match) return null;
  const prefix = match[1];
  const suffix = match[2].trim();
  if (!suffix) return null;

  if (isKnownKeywordWord(suffix)) return validCustomResolution(raw);

  const misspelled = resolveKeywordSuffixMisspelling(
    raw,
    suffix,
    (display) => `${prefix} ${display}`,
  );
  if (misspelled) return misspelled;

  return validCustomResolution(raw);
}

/** Fix misspelled master-keyword segments in compound tokens (e.g. R Biks → R Bikes). */
function correctCompoundMisspellings(raw) {
  const parts = raw.match(WORD_PART_RE);
  if (!parts?.length) return null;
  let changed = false;
  const out = parts.map((part) => {
    if (!/^[A-Za-z0-9]+$/.test(part) || isKnownKeywordWord(part) || part.length <= 2) return part;
    const fuzzy = findMisspelledKeywordMatch(part);
    if (!fuzzy) return part;
    changed = true;
    return fuzzy.display;
  });
  return changed ? out.join("") : null;
}

/**
 * Scope repeated-typo suppression so the same token across Day 1–3 folders
 * is still flagged; only duplicates within the same day folder + location
 * are treated as intentional custom names.
 */
export function buildUploadTokenGuardKey({ sourceFolder = "", loc = "", token = "" } = {}) {
  const folder = String(sourceFolder || "").trim();
  const location = String(loc || "").trim();
  const raw = String(token || "").trim();
  if (folder && location) return `${folder}|${location}|${raw}`;
  if (folder) return `${folder}|${raw}`;
  if (location) return `${location}|${raw}`;
  return raw;
}

function applyUploadTokenGuard(raw, resolution, options = {}) {
  if (resolution?.status !== "misspelled") return resolution;
  const key = options.uploadTokenGuardKey || raw;
  if ((options.uploadTokenCounts?.get(key) || 0) >= 2) return validCustomResolution(raw);
  return resolution;
}

/** @returns {{ status: "invalid"|"known"|"custom"|"misspelled", token?: string, canonicalKey?: string, displayName?: string, suggestedDisplay?: string }} */
export function resolveBtClassificationToken(token, options = {}) {
  const raw = String(token || "").trim();
  if (!raw) return { status: "invalid" };

  const normKey = normalizeClassificationTypeKey(raw);
  const knownFolder = KNOWN_KEYS.get(normKey);
  if (knownFolder) return { status: "known", canonicalKey: normKey, displayName: knownFolder };

  const aliasFolder = ALIAS_TO_FOLDER.get(alnum(raw));
  if (aliasFolder) {
    return {
      status: "known",
      canonicalKey: normalizeClassificationTypeKey(aliasFolder),
      displayName: raw,
    };
  }

  const directionResult = resolveDirectionPrefixedToken(raw);
  if (directionResult) {
    return applyUploadTokenGuard(raw, directionResult, options);
  }

  if (isSingleKeywordClassificationToken(raw)) {
    const misspelled = resolveKeywordSuffixMisspelling(raw, raw, (display) => display);
    if (misspelled) {
      return applyUploadTokenGuard(raw, misspelled, options);
    }
  } else {
    const fixed = correctCompoundMisspellings(raw);
    if (fixed) {
      return applyUploadTokenGuard(
        raw,
        misspelledResolution(raw, fixed, normalizeClassificationTypeKey(fixed)),
        options,
      );
    }
  }

  return validCustomResolution(raw);
}
