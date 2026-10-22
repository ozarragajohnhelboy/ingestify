import { isTrjIdInput, parseProjectInput } from "./uploadClassification.js";
import { resolveDeliverableProjectRef } from "./uploadConstants.js";
import {
  DELIVERABLE_STUDY_TYPES,
  allStudyTypeGroups,
  catalogRowsForStudy,
  deliverableStudyTypeDelivTypeName,
  getDeliverableStudyType,
  resolveCatalogRowForDetect,
  resolveStudyGroupName,
  studyGroupStoresAsAsset,
} from "./deliverableStudyTypes.js";

/** Compact TMC movements allowed on deliverable PRN plots. */
export const DELIVERABLE_PRN_MOVEMENTS = new Set([
  "NL", "NT", "NR", "NU",
  "SL", "ST", "SR", "SU",
  "EL", "ET", "ER", "EU",
  "WL", "WT", "WR", "WU",
]);

/** Through movements offered on deliverable PRN upload (bidirectional tube pairing). */
export const DELIVERABLE_PRN_THROUGH_MOVEMENTS = new Set(["NT", "ST", "ET", "WT"]);

/** Through movement choices for deliverable PRN upload (value = compact TMC code). */
export const DELIVERABLE_PRN_MOVEMENT_OPTIONS = [
  { value: "NT", label: "North Through (NT)" },
  { value: "ST", label: "South Through (ST)" },
  { value: "ET", label: "East Through (ET)" },
  { value: "WT", label: "West Through (WT)" },
];

/** User-facing label for files stored without count extraction. */
export const SUPPORTING_FILE_LABEL = "Supporting file";
const SUPPORTING_FILE_ALIASES = new Set(["supporting file", "project asset"]);

function isSupportingFileLabel(value) {
  return SUPPORTING_FILE_ALIASES.has(String(value || "").trim().toLowerCase());
}

/**
 * Match one catalog parser row against a detect result.
 * @param {import("./deliverableStudyTypes.js").DeliverableStudyType} study
 * @param {string | null | undefined} detectedType
 * @param {{ ok?: boolean, file_role?: string, extractor_id?: string } | null | undefined} [row]
 */
function catalogRowMatchesDetect(study, detectedType, row = null) {
  if (!study) return false;
  if (row && row.ok === false) return false;
  const role = String(row?.file_role || "").trim().toLowerCase();
  const detected = String(detectedType || "").trim();
  const extractorId = String(row?.extractor_id || "").trim();

  if (study.storeAsAsset || study.parserId === "project_asset") {
    return role === "asset" || isSupportingFileLabel(detected) || extractorId === "project_asset";
  }

  if (role === "asset" || !detected || isSupportingFileLabel(detected)) {
    return false;
  }
  if (extractorId && study.parserId && extractorId === study.parserId) {
    // Shared parsers must also agree on deliverable type / study purpose.
    if (study.parserId === "legacy_parse_adapter") {
      const isTraffixRow = study.delivTypeName.toLowerCase() === "traffix";
      const detectedIsTraffix = detected.toLowerCase().includes("traffix");
      if (isTraffixRow === detectedIsTraffix) return true;
    } else if (study.parserId === "nds_adt_speed") {
      if (study.delivTypeName.toLowerCase() === detected.toLowerCase()) return true;
    } else {
      return true;
    }
  }

  // Narrow sibling aliases only (do not cross Class ↔ Volume ↔ Speed / Parking variants).
  if (
    study.parserId === "contract_upload_bikes"
    && (extractorId === "contract_upload_bikes" || extractorId === "bikes_peds_modes")
  ) {
    return true;
  }
  if (
    (study.parserId === "prn_fixed_width" || study.parserId?.startsWith("prn_"))
    && (extractorId === "prn_fixed_width" || extractorId.startsWith("prn_"))
  ) {
    return true;
  }
  if (
    ["class_channel_wide", "nyc_vehicle_class"].includes(study.parserId)
    && extractorId === "nds_class_bins"
  ) {
    return true;
  }
  if (
    ["nds_speed_bin_15min", "atr_speed", "atr_speed_bins"].includes(study.parserId)
    && ["nds_speed_bin_15min", "atr_speed", "atr_speed_bins"].includes(extractorId)
  ) {
    return true;
  }
  if (
    (study.parserId === "traffix_tmc" || study.parserId === "legacy_parse_adapter")
    && (extractorId === "traffix_tmc" || extractorId === "legacy_parse_adapter")
    && study.delivTypeName.toLowerCase() === "traffix"
    && detected.toLowerCase().includes("traffix")
  ) {
    return true;
  }
  // Without extractor id, fall back to deliverable type label.
  if (extractorId) return false;
  return study.delivTypeName.toLowerCase() === detected.toLowerCase();
}

/**
 * True when detected file matches the selected study group (any parser in the group).
 * `studyTypeId` may be a study name ("TMC") or legacy catalog id.
 */
export function deliverableStudyTypeMatches(studyTypeId, detectedType, row = null) {
  const groupRows = catalogRowsForStudy(studyTypeId);
  if (groupRows.length) {
    return groupRows.some((study) => catalogRowMatchesDetect(study, detectedType, row));
  }
  const study = getDeliverableStudyType(studyTypeId);
  return catalogRowMatchesDetect(study, detectedType, row);
}

/**
 * Map a detect extractor id (+ optional deliv type) to a study group name.
 */
function studyNameForExtractor(extractorId, detectedType = "") {
  const needle = String(extractorId || "").trim();
  if (!needle || needle === "project_asset") return "";
  const detectedLower = String(detectedType || "").trim().toLowerCase();

  const candidates = DELIVERABLE_STUDY_TYPES.filter((study) => {
    if (study.parserId === needle) return true;
    if (needle === "bikes_peds_modes" && study.parserId === "contract_upload_bikes") return true;
    if (needle === "nds_class_bins" && ["class_channel_wide", "nyc_vehicle_class"].includes(study.parserId)) {
      return true;
    }
    if (
      needle.startsWith("prn_")
      && (study.parserId === "prn_fixed_width" || study.parserId?.startsWith("prn_"))
    ) {
      return true;
    }
    return false;
  });
  if (!candidates.length) return "";
  if (candidates.length === 1) return candidates[0].study;

  const byDeliv = candidates.filter(
    (study) => study.delivTypeName.toLowerCase() === detectedLower
  );
  if (byDeliv.length === 1) return byDeliv[0].study;

  if (needle === "legacy_parse_adapter" || needle === "traffix_tmc") {
    const traffix = candidates.find((study) => study.delivTypeName.toLowerCase() === "traffix");
    if (detectedLower.includes("traffix") && traffix) return traffix.study;
    const county = candidates.find((study) => study.id === "ohio-may-county");
    if (county && !detectedLower.includes("traffix")) return county.study;
  }

  if (needle === "nds_adt_speed") {
    if (detectedLower.includes("speed")) {
      const speed = candidates.find((study) => study.study === "Speed");
      if (speed) return speed.study;
    }
    const volume = candidates.find((study) => study.study === "Volume");
    if (volume) return volume.study;
  }

  return candidates[0].study;
}

/**
 * Best study group name for a detect row (used when user picked the wrong type).
 * Prefers the highest-confidence usable parser; Supporting file only when nothing
 * can plot count data.
 */
export function suggestDeliverableStudyTypeId(detectRow) {
  if (!detectRow || detectRow.ok === false) return "";

  const role = String(detectRow.file_role || "").trim().toLowerCase();
  const extractorId = String(detectRow.extractor_id || "").trim();
  const detected = String(detectRow.deliv_type_name || "").trim();
  let confidence = 0;
  try {
    confidence = Number(detectRow.confidence) || 0;
  } catch {
    confidence = 0;
  }

  // Ranked candidates from detect (nearest parsers), highest confidence first.
  const ranked = [];
  if (Array.isArray(detectRow.candidates)) {
    for (const candidate of detectRow.candidates) {
      const id = String(candidate?.extractor_id || "").trim();
      if (!id || id === "project_asset") continue;
      let conf = 0;
      try {
        conf = Number(candidate?.confidence) || 0;
      } catch {
        conf = 0;
      }
      ranked.push({
        extractor_id: id,
        confidence: conf,
        deliv_type_name: candidate?.deliverable_type || detected,
      });
    }
  }
  if (extractorId && extractorId !== "project_asset") {
    ranked.unshift({
      extractor_id: extractorId,
      confidence,
      deliv_type_name: detected,
    });
  }
  ranked.sort((a, b) => b.confidence - a.confidence);

  const USABLE = 0.5;
  for (const candidate of ranked) {
    if (candidate.confidence < USABLE) continue;
    const study = studyNameForExtractor(candidate.extractor_id, candidate.deliv_type_name);
    if (study && study !== SUPPORTING_FILE_LABEL) return study;
  }

  // True supporting files (PDF/image/explicit asset) or no usable count parser.
  if (
    role === "asset"
    || extractorId === "project_asset"
    || isSupportingFileLabel(detected)
  ) {
    return SUPPORTING_FILE_LABEL;
  }

  const row = {
    ok: true,
    file_role: detectRow.file_role,
    extractor_id: detectRow.extractor_id,
  };
  for (const group of allStudyTypeGroups()) {
    if (group.study === SUPPORTING_FILE_LABEL) continue;
    if (deliverableStudyTypeMatches(group.study, detected, row)) {
      return group.study;
    }
  }
  return SUPPORTING_FILE_LABEL;
}

/** @deprecated alias */
export function deliverableParserMatches(selectedParser, detectedType, row = null) {
  const expected =
    deliverableStudyTypeDelivTypeName(selectedParser) || String(selectedParser || "").trim();
  if (!expected) return false;
  if (row && row.ok === false) return false;
  const role = String(row?.file_role || "").trim().toLowerCase();
  const detected = String(detectedType || "").trim();
  if (role === "asset" || !detected || isSupportingFileLabel(detected)) {
    return false;
  }
  return expected.toLowerCase() === detected.toLowerCase();
}

export {
  resolveStudyGroupName,
  resolveCatalogRowForDetect,
  studyGroupStoresAsAsset,
  catalogRowsForStudy,
};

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
    row.file_role === "asset" ? SUPPORTING_FILE_LABEL : row.deliv_type_name,
    row.file_role === "primary" ? row.parsed_format : null,
    row.detect_note,
  ].filter(Boolean);
  return summaryParts.length ? summaryParts.join(" · ") : "Parsed";
}

/** Shown when a deliverable upload matches no parser. The attempt is still logged. */
export const UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE =
  "This deliverable template is unknown and has no parser. Your upload was recorded, and the template will be processed and added once validated.";

/**
 * Collapse folder-upload failures that share one user-facing message.
 * A single file stays as its own row; several files with the same wording
 * become one message plus the filenames it applies to.
 * @param {Array<{ uploaded_filename?: string, error?: string }>} parseErrors
 * @returns {Array<{ message: string, files: string[] }>}
 */
export function groupDeliverableParseErrors(parseErrors) {
  const groups = [];
  const indexByMessage = new Map();
  for (const row of parseErrors || []) {
    const message = String(row?.error || "").trim() || UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE;
    const file = String(row?.uploaded_filename || "").trim();
    const existing = indexByMessage.get(message);
    if (existing == null) {
      indexByMessage.set(message, groups.length);
      groups.push({ message, files: file ? [file] : [] });
    } else if (file) {
      groups[existing].files.push(file);
    }
  }
  return groups;
}

/**
 * Short user-facing reason when a deliverable file cannot be identified or uploaded.
 * @param {string | null | undefined} error
 */
export function friendlyDeliverableFailure(error) {
  const text = String(error || "").trim();
  if (!text) return UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE;
  const lower = text.toLowerCase();
  if (lower.includes("raw file upload (bt)") || lower.includes("raw file upload (metrocount)")) {
    return text.length > 220 ? `${text.slice(0, 217)}…` : text;
  }
  if (
    lower.includes("unknown")
    || lower.includes("cannot be parsed")
    || lower.includes("no parser")
    || lower.includes("not recognized")
    || lower.includes("no matching deliverable")
    || lower.includes("no automated parser")
  ) {
    return UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE;
  }
  if (lower.includes("timed out") || lower.includes("timeout")) {
    return "Checking this file took too long. Try again.";
  }
  if (lower.includes("not allowed") || lower.includes("not a supported") || lower.includes("not supported")) {
    return "This file type is not supported.";
  }
  if (lower.includes("database") || lower.includes("storage is unavailable")) {
    return "Database or storage is unavailable. Try again shortly.";
  }
  if (lower.includes("could not read") || lower.includes("could not parse")) {
    return "Could not read this file.";
  }
  if (lower.includes("no plottable count data") || lower.includes("universal count template")) {
    return text.length > 220 ? `${text.slice(0, 217)}…` : text;
  }
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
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

/** @param {{ registered?: Array<Record<string, unknown>> }} outcome */
export function partitionDeliverableUploadOutcome(outcome) {
  const registered = [];
  const duplicateSkipped = [];
  for (const row of outcome?.registered || []) {
    if (row?.duplicate_skipped || row?.etl_status === "duplicate") {
      duplicateSkipped.push(row);
    } else {
      registered.push(row);
    }
  }
  return { ...outcome, registered, duplicateSkipped };
}
