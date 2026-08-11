/** Unicode letter or digit (includes ñ, é, etc.) — filenames and path tokens. */
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** Regex source fragment for Unicode letters and digits. */
export const UNICODE_ALNUM = "\\p{L}\\p{N}";

export function isPureAscii(value) {
  const text = String(value ?? "");
  return text.length > 0 && [...text].every((ch) => ch.charCodeAt(0) <= 127);
}

export function isLetterOrDigit(ch) {
  return LETTER_OR_DIGIT.test(ch);
}

/** Unicode OK — filenames and GCS custom-id tokens. */
export function isFilenameTokenChar(ch, extra = "") {
  return isLetterOrDigit(ch) || ch === "-" || extra.includes(ch);
}

export function sanitizeFilenameTokenInput(value, extra = "") {
  return String(value ?? "")
    .split("")
    .filter((ch) => isFilenameTokenChar(ch, extra))
    .join("")
    .toLocaleUpperCase();
}

export function isFilenameTokenInput(value, extra = "") {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return false;
  const escaped = extra.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^[\\p{L}\\p{N}${escaped}-]+$`, "u").test(trimmed);
}

/** ASCII only — typed project / TRJ IDs in form fields. */
export function sanitizeAsciiIdentifierInput(value, extra = "") {
  const escaped = extra.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(value ?? "")
    .replace(new RegExp(`[^A-Za-z0-9${escaped}-]`, "g"), "")
    .toUpperCase();
}

export function isAsciiIdentifierInput(value, extra = "") {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return false;
  const escaped = extra.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^[A-Za-z0-9${escaped}-]+$`).test(trimmed);
}

/** @deprecated Use sanitizeAsciiIdentifierInput or sanitizeFilenameTokenInput explicitly. */
export function sanitizeIdentifierInput(value, extra = "") {
  return sanitizeAsciiIdentifierInput(value, extra);
}

/** @deprecated Use isAsciiIdentifierInput or isFilenameTokenInput explicitly. */
export function isIdentifierInput(value, extra = "") {
  return isAsciiIdentifierInput(value, extra);
}

/** Lowercase token for fuzzy folder/filename matching; keeps Unicode letters. */
export function toSearchableToken(text) {
  return String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
}

/** @param {string} count Quantifier such as ``"{6,}"`` or ``"+"``. */
export function unicodeAlnumClass(count = "") {
  return `[${UNICODE_ALNUM}]${count}`;
}

/** Negative lookahead: next char is not a Unicode letter/digit. */
export function notFollowedByAlnum() {
  return `(?![${UNICODE_ALNUM}])`;
}
