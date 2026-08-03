import { isTrjIdInput, parseProjectInput } from "./uploadClassification.js";
import { resolveDeliverableProjectRef } from "./uploadConstants.js";
import {
  deliverableStudyTypeDelivTypeName,
  getDeliverableStudyType,
} from "./deliverableStudyTypes.js";

/** Compact TMC movements allowed on deliverable PRN plots. */
export const DELIVERABLE_PRN_MOVEMENTS = new Set([
  "NL", "NT", "NR", "NU",
  "SL", "ST", "SR", "SU",
  "EL", "ET", "ER", "EU",
  "WL", "WT", "WR", "WU",
]);

/** UI options grouped by approach (value = compact TMC code). */
export const DELIVERABLE_PRN_MOVEMENT_OPTIONS = [
  { group: "Northbound", options: [
    { value: "NL", label: "North Left (NL)" },
    { value: "NT", label: "North Through (NT)" },
    { value: "NR", label: "North Right (NR)" },
    { value: "NU", label: "North U-turn (NU)" },
  ]},
  { group: "Southbound", options: [
    { value: "SL", label: "South Left (SL)" },
    { value: "ST", label: "South Through (ST)" },
    { value: "SR", label: "South Right (SR)" },
    { value: "SU", label: "South U-turn (SU)" },
  ]},
  { group: "Eastbound", options: [
    { value: "EL", label: "East Left (EL)" },
    { value: "ET", label: "East Through (ET)" },
    { value: "ER", label: "East Right (ER)" },
    { value: "EU", label: "East U-turn (EU)" },
  ]},
  { group: "Westbound", options: [
    { value: "WL", label: "West Left (WL)" },
    { value: "WT", label: "West Through (WT)" },
    { value: "WR", label: "West Right (WR)" },
    { value: "WU", label: "West U-turn (WU)" },
  ]},
];

/** @deprecated Use deliverableStudyTypeDelivTypeName — kept for tests. */
export const DELIVERABLE_PARSER_OPTIONS = [];

/**
 * True when detected file type matches the user-selected study type.
 * @param {string | null | undefined} studyTypeId
 * @param {string | null | undefined} detectedType
 * @param {{ ok?: boolean, file_role?: string } | null | undefined} [row]
 */
export function deliverableStudyTypeMatches(studyTypeId, detectedType, row = null) {
  const study = getDeliverableStudyType(studyTypeId);
  if (!study) return false;
  if (row && row.ok === false) return false;
  const role = String(row?.file_role || "").trim().toLowerCase();
  const detected = String(detectedType || "").trim();
  if (role === "asset" || !detected || detected.toLowerCase() === "project asset") {
    return false;
  }
  const extractorId = String(row?.extractor_id || "").trim();
  if (extractorId && study.parserId && extractorId === study.parserId) {
    return true;
  }
  // Custom bikes templates may detect as either contract_upload_bikes or bikes_peds_modes.
  if (
    study.parserId === "contract_upload_bikes"
    && (extractorId === "contract_upload_bikes" || extractorId === "bikes_peds_modes")
  ) {
    return true;
  }
  return study.delivTypeName.toLowerCase() === detected.toLowerCase();
}

/** @deprecated alias */
export function deliverableParserMatches(selectedParser, detectedType, row = null) {
  const expected =
    getDeliverableStudyType(selectedParser)?.delivTypeName || String(selectedParser || "").trim();
  if (!expected) return false;
  if (row && row.ok === false) return false;
  const role = String(row?.file_role || "").trim().toLowerCase();
  const detected = String(detectedType || "").trim();
  if (role === "asset" || !detected || detected.toLowerCase() === "project asset") {
    return false;
  }
  return expected.toLowerCase() === detected.toLowerCase();
}

const _CARDINAL_TO_THROUGH = { N: "NT", S: "ST", E: "ET", W: "WT" };
const _APPROACH_TO_THROUGH = { NB: "NT", SB: "ST", EB: "ET", WB: "WT" };
const _SYNCHRO_TO_TMC = {
  NBL: "NL", NBT: "NT", NBR: "NR", NBU: "NU",
  SBL: "SL", SBT: "ST", SBR: "SR", SBU: "SU",
  EBL: "EL", EBT: "ET", EBR: "ER", EBU: "EU",
  WBL: "WL", WBT: "WT", WBR: "WR", WBU: "WU",
};
const _TURN_WORD = {
  LEFT: "L",
  L: "L",
  THROUGH: "T",
  THRU: "T",
  T: "T",
  RIGHT: "R",
  R: "R",
  U: "U",
  UTURN: "U",
  "U-TURN": "U",
};
const _CARDINAL_WORD = {
  NORTH: "N",
  NORTHBOUND: "N",
  SOUTH: "S",
  SOUTHBOUND: "S",
  EAST: "E",
  EASTBOUND: "E",
  WEST: "W",
  WESTBOUND: "W",
  N: "N",
  S: "S",
  E: "E",
  W: "W",
  NB: "N",
  SB: "S",
  EB: "E",
  WB: "W",
};

const _TMC_FROM_FILENAME_RE =
  /^(NBL|NBT|NBR|NBU|SBL|SBT|SBR|SBU|EBL|EBT|EBR|EBU|WBL|WBT|WBR|WBU|NL|NT|NR|NU|SL|ST|SR|SU|EL|ET|ER|EU|WL|WT|WR|WU)$/;

/**
 * @param {string | null | undefined} fileName
 */
export function isDeliverablePrnFile(fileName) {
  return /\.prn$/i.test(String(fileName || ""));
}

/**
 * Normalize to a compact TMC movement (NL/NT/…/WU) only.
 * Accepts Synchro (NBL), phrases ("north left"), and approach letters (N/NB → NT).
 * @param {string | null | undefined} value
 */
export function normalizeDeliverablePrnMovement(value) {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return "";

  const compact = raw.replace(/[\s_\-]+/g, "");
  if (DELIVERABLE_PRN_MOVEMENTS.has(compact)) return compact;
  if (_SYNCHRO_TO_TMC[compact]) return _SYNCHRO_TO_TMC[compact];
  if (_APPROACH_TO_THROUGH[compact]) return _APPROACH_TO_THROUGH[compact];
  if (_CARDINAL_TO_THROUGH[compact]) return _CARDINAL_TO_THROUGH[compact];
  const bareLetter = _CARDINAL_WORD[compact];
  if (bareLetter && _CARDINAL_TO_THROUGH[bareLetter]) {
    return _CARDINAL_TO_THROUGH[bareLetter];
  }

  const parts = raw.split(/[\s_\-/]+/).filter(Boolean);
  if (parts.length >= 2) {
    const approach = _CARDINAL_WORD[parts[0]];
    const turn = _TURN_WORD[parts.slice(1).join("")] || _TURN_WORD[parts[1]];
    if (approach && turn) {
      const code = `${approach}${turn}`;
      if (DELIVERABLE_PRN_MOVEMENTS.has(code)) return code;
    }
  }

  // "NORTHLEFT" / "NORTHBOUNDLEFT" without separators
  for (const [word, letter] of Object.entries(_CARDINAL_WORD)) {
    if (word.length < 2) continue;
    if (!compact.startsWith(word)) continue;
    const rest = compact.slice(word.length);
    const turn = _TURN_WORD[rest];
    if (turn) {
      const code = `${letter}${turn}`;
      if (DELIVERABLE_PRN_MOVEMENTS.has(code)) return code;
    }
  }

  return "";
}

/**
 * PRN filename direction → compact TMC code.
 * Examples: 11394E1.prn → ET, 19284N.prn → NT, site_NL.prn → NL, 120066_NBL.prn → NL.
 * @param {string | null | undefined} fileName
 */
export function deliverableMovementFromFilename(fileName) {
  const stem = String(fileName || "")
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    ?.replace(/\.[^.]+$/i, "")
    .trim()
    .toUpperCase();
  if (!stem) return "";

  const parts = stem.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    const token = parts[1];
    const tmcToken = token.match(/^([A-Z]{2,3})\d*$/);
    if (tmcToken && _TMC_FROM_FILENAME_RE.test(tmcToken[1])) {
      return normalizeDeliverablePrnMovement(tmcToken[1]);
    }
    const letterToken = token.match(/^([NSEW])B?\d*$/);
    if (letterToken) {
      return normalizeDeliverablePrnMovement(letterToken[1]);
    }
  }

  const compactTmc = stem.match(
    /^(\d+)(NBL|NBT|NBR|NBU|SBL|SBT|SBR|SBU|EBL|EBT|EBR|EBU|WBL|WBT|WBR|WBU|NL|NT|NR|NU|SL|ST|SR|SU|EL|ET|ER|EU|WL|WT|WR|WU)(\d+)?$/
  );
  if (compactTmc) {
    return normalizeDeliverablePrnMovement(compactTmc[2]);
  }

  const compactLetter = stem.match(/^(\d+)([NSEW])B?(\d+)?$/);
  if (compactLetter) {
    return normalizeDeliverablePrnMovement(compactLetter[2]);
  }
  return "";
}

/**
 * @param {{ relativePath?: string, file?: { name?: string }, name?: string }} item
 */
export function deliverableQueueFileName(item) {
  return item?.relativePath || item?.file?.name || item?.name || "";
}

/**
 * User-facing detect summary for deliverable queue rows (no internal extractor ids).
 * @param {{
 *   ok?: boolean,
 *   file_role?: string,
 *   deliv_type_name?: string,
 *   parsed_format?: string,
 *   detect_note?: string,
 * }} row
 */
export function formatDeliverableDetectSummary(row) {
  if (!row?.ok) {
    return null;
  }
  const summaryParts = [
    row.file_role === "asset" ? "Project asset" : row.deliv_type_name,
    row.file_role === "primary" ? row.parsed_format : null,
    row.detect_note,
  ].filter(Boolean);
  return summaryParts.length ? summaryParts.join(" · ") : "Parsed";
}

/**
 * Whether a deliverable queue row can upload (valid project or N/A + location + PRN movement).
 * @param {{
 *   projectId?: string,
 *   locationId?: string,
 *   projectIdNotApplicable?: boolean,
 *   requiresMovementChoice?: boolean,
 *   movementOverride?: string,
 *   movementFromFilename?: string,
 *   relativePath?: string,
 *   file?: { name?: string },
 * }} item
 */
export function isDeliverableQueueItemReady(item) {
  if (!isTrjIdInput(item?.locationId || "")) return false;
  if (!item?.projectIdNotApplicable && !parseProjectInput(item?.projectId || "")) return false;

  const fileName = deliverableQueueFileName(item);
  if (isDeliverablePrnFile(fileName)) {
    const movement =
      normalizeDeliverablePrnMovement(item?.movementOverride) ||
      normalizeDeliverablePrnMovement(item?.movementFromFilename) ||
      deliverableMovementFromFilename(fileName);
    if (!movement) return false;
  }
  return true;
}

/**
 * project_code sent to the deliverable upload API / dim_proj.
 * @param {{ projectId?: string, projectIdNotApplicable?: boolean }} item
 */
export function deliverableProjectCodeForItem(item) {
  return resolveDeliverableProjectRef(item?.projectId, Boolean(item?.projectIdNotApplicable));
}

/**
 * Resolved TMC movement for a queued PRN (filename wins, else UI selection).
 * @param {{
 *   movementOverride?: string,
 *   movementFromFilename?: string,
 *   relativePath?: string,
 *   file?: { name?: string },
 * }} item
 */
export function deliverableMovementForItem(item) {
  const fileName = deliverableQueueFileName(item);
  if (!isDeliverablePrnFile(fileName)) return "";
  return (
    normalizeDeliverablePrnMovement(item?.movementFromFilename) ||
    deliverableMovementFromFilename(fileName) ||
    normalizeDeliverablePrnMovement(item?.movementOverride) ||
    ""
  );
}
