import { getBaseName } from "./uploadClassification.js";

const TWO_TUBE_HEADER_LINE1_RE = /\b\d{2}\s+\d{4}\s+\d{6}\s+2400\s+\d{6}\s+\d{4}\s+\d{2}\s+2\b/;
const TWO_TUBE_HEADER_LINE1_ALT_RE = /\b\d{2}\s+0000\s+\d{6}\b/;
const TWO_TUBE_HEADER_NUMERIC_SITE_RE = /^\d{8,9}\s+\d{8,9}\s+/;
const TWO_TUBE_HEADER_LINE2_RE = /^(?:\d{4}\s+){4,}24000000\s*$/;
const TWO_TUBE_HEADER_LINE2_ALT_RE = /^(?:\d{4}\s+){4,}\d{8}\s*$/;
const TWO_TUBE_ROW_RE = /^\d{2}\s+\d{2}\s+2\s+\d{4}\s+\d+\s+\d+\s*$/;
const TWO_TUBE_ROW_ZERO_RE = /^\d{2}\s+\d{2}\s+0\s+\d{4}\s+\d+\s*$/;
const TWO_TUBE_DATA_ROW_RE = /^\d{2}\s+\d{2}\s+[02]\s+\d{4}\s+\d+(?:\s+\d+)?\s*$/;
const CLASS_PRN_BIN_HEADER_RE = /^\d{2}\s+13\s+(?:0*\d{1,4}\s+){12}0*\d{1,4}\s*$/;
const CLASS_PRN_DATA_ROW_RE = /^\d{2}\s+\d{2}\s+\d+\s+\d{4}\s+(?:-?\d+\s+){12}-?\d+\s*$/;
const FILENAME_BOUND_RE = /^([NSEW])B?\d*$/;
const FILENAME_COMPACT_BOUND_RE = /^(\d+)([NSEW])B?(\d+)?$/;
const BOUND_TO_MOVEMENT = { N: "NT", S: "ST", E: "ET", W: "WT" };

function isTwoTubeDataRow(line) {
  const safe = String(line || "").trim();
  return TWO_TUBE_DATA_ROW_RE.test(safe)
    || TWO_TUBE_ROW_RE.test(safe)
    || TWO_TUBE_ROW_ZERO_RE.test(safe);
}

function looksLikeTwoTubeHeader(lines) {
  const sample = (lines || []).slice(0, 6);
  const hasFirst = sample.some(
    (line) =>
      TWO_TUBE_HEADER_LINE1_RE.test(line)
      || TWO_TUBE_HEADER_LINE1_ALT_RE.test(line)
      || TWO_TUBE_HEADER_NUMERIC_SITE_RE.test(line)
  );
  const hasSecond = sample.some(
    (line) => TWO_TUBE_HEADER_LINE2_RE.test(line) || TWO_TUBE_HEADER_LINE2_ALT_RE.test(line)
  );
  return hasFirst && hasSecond;
}

export function looksLikeClassPrn(lines) {
  const sample = (lines || []).slice(0, 30);
  return sample.some((line) => CLASS_PRN_BIN_HEADER_RE.test(line) || CLASS_PRN_DATA_ROW_RE.test(line));
}

export function isTwoTubeVolumeContent(lines) {
  const sample = (lines || []).slice(0, 20);
  if (looksLikeClassPrn(sample)) return false;
  return looksLikeTwoTubeHeader(sample) || sample.some((line) => isTwoTubeDataRow(line));
}

export function detectMetrocountKindFromLines(lines) {
  const sample = (lines || []).map((line) => String(line || "").trim()).filter(Boolean).slice(0, 20);
  if (!sample.length) return "unknown";
  if (sample.some((line) => line.startsWith("*BEGIN"))) return "class";
  if (sample.some((line) => /^\d{6}\s+\d{4}\s+[12]\s+/.test(line))) return "class";
  if (looksLikeClassPrn(sample)) return "class";
  if (isTwoTubeVolumeContent(sample)) return "volume";
  const text = sample.join("\n").toLowerCase();
  if (text.includes("event list report") || text.includes("column legend:")) return "volume";
  return "unknown";
}

function boundTokenToMovement(token) {
  return BOUND_TO_MOVEMENT[String(token || "").toUpperCase()] || null;
}

export function movementFromMcFilename(fileName) {
  const stem = getBaseName(fileName).replace(/\.[^/.]+$/, "").trim().toUpperCase();
  if (!stem) return null;
  const parts = stem.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    const match = parts[1].match(FILENAME_BOUND_RE);
    if (match) return boundTokenToMovement(match[1]);
  }
  const compact = stem.match(FILENAME_COMPACT_BOUND_RE);
  if (compact) return boundTokenToMovement(compact[2]);
  return null;
}
