/**
 * Pre-upload invalid TRJ file helpers.
 * Invalid/corrupted files are listed for the user, then excluded from process so the
 * remaining valid files can still be ingested (gaps appear later in analytics).
 */

export const EMPTY_TRJ_REASON = "empty TRJ file";
export const CORRUPT_TRJ_REASON = "corrupted TRJ file";

function fileBaseName(path) {
  const normalized = String(path || "").replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  return parts[parts.length - 1] || normalized;
}

/**
 * @param {string | null | undefined} reason
 */
export function trjInvalidReasonLabel(reason) {
  const text = String(reason || "").trim();
  if (!text) return "Cannot decode TRJ payload.";
  if (text === EMPTY_TRJ_REASON || text === "Empty TRJ file (0 bytes).") return "Empty TRJ file (0 bytes).";
  if (text === CORRUPT_TRJ_REASON || /^corrupted trj file\.?$/i.test(text)) return "Corrupted TRJ file.";
  return text;
}

/**
 * Short flag shown next to a local TRJ filename.
 * @param {string | null | undefined} reason
 */
export function trjInvalidFileKindLabel(reason) {
  const text = String(reason || "").toLowerCase();
  if (text.includes("corrupt")) return "corrupted";
  return "invalid";
}

/**
 * @param {{ file_name?: string; object_name?: string; reason?: string } | null | undefined} file
 */
export function normalizeTrjInvalidFile(file) {
  const objectName = String(file?.object_name || file?.file_name || "").trim();
  const fileName = String(file?.file_name || "").trim() || fileBaseName(objectName);
  return {
    file_name: fileName || "unknown.trj",
    object_name: objectName || fileName || "unknown.trj",
    reason: trjInvalidReasonLabel(file?.reason),
  };
}

/**
 * @param {unknown} files
 * @returns {{ file_name: string; object_name: string; reason: string }[]}
 */
export function normalizeTrjInvalidFiles(files) {
  if (!Array.isArray(files)) return [];
  const seen = new Set();
  const out = [];
  for (const file of files) {
    const row = normalizeTrjInvalidFile(file);
    const key = row.object_name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

function skipAsciiWhitespace(bytes, start = 0) {
  let i = start;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) {
    i += 1;
  }
  return i;
}

function looksLikeStructuredTrjBytes(bytes) {
  const i = skipAsciiWhitespace(bytes);
  if (i >= bytes.length) return false;
  const b0 = bytes[i];
  if (b0 === 0x7b || b0 === 0x5b) return true;
  return (b0 >> 5) === 5;
}

function hasTrjMarkerSignature(bytes) {
  const needle = [0x65, 0x63, 0x6f, 0x6e, 0x66, 0x73]; // econfs
  if (bytes.length < needle.length) return false;
  for (let i = 0; i <= bytes.length - needle.length; i += 1) {
    let match = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (bytes[i + j] !== needle[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

function readCborLength(bytes, pos, addl) {
  if (addl < 24) return { value: addl, used: 0 };
  if (addl === 24) {
    if (pos + 1 >= bytes.length) throw new Error("truncated");
    return { value: bytes[pos + 1], used: 1 };
  }
  if (addl === 25) {
    if (pos + 2 >= bytes.length) throw new Error("truncated");
    return { value: (bytes[pos + 1] << 8) | bytes[pos + 2], used: 2 };
  }
  if (addl === 26) {
    if (pos + 4 >= bytes.length) throw new Error("truncated");
    return {
      value: ((bytes[pos + 1] << 24) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 8) | bytes[pos + 4]) >>> 0,
      used: 4,
    };
  }
  if (addl === 27) {
    if (pos + 8 >= bytes.length) throw new Error("truncated");
    const view = new DataView(bytes.buffer, bytes.byteOffset + pos + 1, 8);
    const value = Number(view.getBigUint64(0));
    return { value, used: 8 };
  }
  throw new Error("truncated");
}

function decodeCborValue(bytes, pos) {
  if (pos >= bytes.length) throw new Error("truncated");
  const b0 = bytes[pos];
  const major = b0 >> 5;
  const addl = b0 & 0x1f;

  if (major === 0) {
    const extra = readCborLength(bytes, pos, addl);
    return { value: extra.value, used: 1 + extra.used };
  }
  if (major === 1) {
    const extra = readCborLength(bytes, pos, addl);
    return { value: -1 - extra.value, used: 1 + extra.used };
  }
  if (major === 2 || major === 3) {
    const extra = readCborLength(bytes, pos, addl);
    const start = pos + 1 + extra.used;
    const end = start + extra.value;
    if (end > bytes.length) throw new Error("truncated");
    const slice = bytes.subarray(start, end);
    if (major === 2) return { value: slice, used: end - pos };
    return { value: new TextDecoder("latin1").decode(slice), used: end - pos };
  }
  if (major === 4) {
    const extra = readCborLength(bytes, pos, addl);
    const items = [];
    let cur = pos + 1 + extra.used;
    for (let i = 0; i < extra.value; i += 1) {
      const item = decodeCborValue(bytes, cur);
      items.push(item.value);
      cur += item.used;
    }
    return { value: items, used: cur - pos };
  }
  if (major === 5) {
    const extra = readCborLength(bytes, pos, addl);
    const mapping = {};
    let cur = pos + 1 + extra.used;
    for (let i = 0; i < extra.value; i += 1) {
      const key = decodeCborValue(bytes, cur);
      cur += key.used;
      const val = decodeCborValue(bytes, cur);
      cur += val.used;
      mapping[String(key.value)] = val.value;
    }
    return { value: mapping, used: cur - pos };
  }
  if (major === 6) {
    const extra = readCborLength(bytes, pos, addl);
    const inner = decodeCborValue(bytes, pos + 1 + extra.used);
    return { value: inner.value, used: 1 + extra.used + inner.used };
  }
  if (b0 === 0xf4) return { value: false, used: 1 };
  if (b0 === 0xf5) return { value: true, used: 1 };
  if (b0 === 0xf6 || b0 === 0xf7) return { value: null, used: 1 };
  if (b0 === 0xfa) {
    if (pos + 4 >= bytes.length) throw new Error("truncated");
    const view = new DataView(bytes.buffer, bytes.byteOffset + pos + 1, 4);
    return { value: view.getFloat32(0), used: 5 };
  }
  if (b0 === 0xfb) {
    if (pos + 8 >= bytes.length) throw new Error("truncated");
    const view = new DataView(bytes.buffer, bytes.byteOffset + pos + 1, 8);
    return { value: view.getFloat64(0), used: 9 };
  }
  throw new Error("truncated");
}

function inspectTrjPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return CORRUPT_TRJ_REASON;
  if (!Array.isArray(payload.zones)) return CORRUPT_TRJ_REASON;
  for (let zoneIndex = 0; zoneIndex < payload.zones.length; zoneIndex += 1) {
    const zone = payload.zones[zoneIndex];
    if (!zone || typeof zone !== "object" || Array.isArray(zone)) return CORRUPT_TRJ_REASON;
    if (!Array.isArray(zone.trajectories)) return CORRUPT_TRJ_REASON;
    for (let trajectoryIndex = 0; trajectoryIndex < zone.trajectories.length; trajectoryIndex += 1) {
      const trajectory = zone.trajectories[trajectoryIndex];
      if (!trajectory || typeof trajectory !== "object" || Array.isArray(trajectory)) return CORRUPT_TRJ_REASON;
      if (trajectory.types != null && !Array.isArray(trajectory.types)) return CORRUPT_TRJ_REASON;
    }
  }
  return null;
}

function inspectStructuredTrjBytes(bytes) {
  try {
    const start = skipAsciiWhitespace(bytes);
    const b0 = bytes[start];
    if (b0 === 0x7b || b0 === 0x5b) {
      const text = new TextDecoder().decode(bytes);
      return inspectTrjPayload(JSON.parse(text));
    }
    const decoded = decodeCborValue(bytes, start);
    return inspectTrjPayload(decoded.value);
  } catch {
    return CORRUPT_TRJ_REASON;
  }
}

/**
 * @param {Uint8Array | ArrayBuffer | number[]} raw
 * @returns {string | null}
 */
export function inspectTrjBytes(raw) {
  const bytes = raw instanceof Uint8Array
    ? raw
    : raw instanceof ArrayBuffer
      ? new Uint8Array(raw)
      : new Uint8Array(raw || []);
  if (!bytes.length) return EMPTY_TRJ_REASON;
  if (looksLikeStructuredTrjBytes(bytes)) return inspectStructuredTrjBytes(bytes);
  if (hasTrjMarkerSignature(bytes)) return null;
  return CORRUPT_TRJ_REASON;
}

/**
 * @param {{ relativePath?: string; file?: File }[]} items
 */
export async function partitionLocalTrjItems(items) {
  const validItems = [];
  const invalidFiles = [];
  for (const item of items || []) {
    const relativePath = String(item?.relativePath || item?.file?.name || "").trim();
    const file = item?.file;
    if (!file || file.size === 0) {
      invalidFiles.push(
        normalizeTrjInvalidFile({
          file_name: fileBaseName(relativePath),
          object_name: relativePath || fileBaseName(relativePath),
          reason: EMPTY_TRJ_REASON,
        }),
      );
      continue;
    }
    let reason = null;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      reason = inspectTrjBytes(bytes);
    } catch {
      reason = CORRUPT_TRJ_REASON;
    }
    if (reason) {
      invalidFiles.push(
        normalizeTrjInvalidFile({
          file_name: fileBaseName(relativePath),
          object_name: relativePath || fileBaseName(relativePath),
          reason,
        }),
      );
      continue;
    }
    validItems.push(item);
  }
  return { validItems, invalidFiles };
}

/**
 * @param {{ object_name?: string; file_name?: string }[]} invalidFiles
 * @returns {string[]}
 */
export function trjSkipObjectNames(invalidFiles) {
  return normalizeTrjInvalidFiles(invalidFiles)
    .map((file) => file.object_name)
    .filter(Boolean);
}

/**
 * @param {{ object_name?: string; file_name?: string; reason?: string }[]} invalidFiles
 * @returns {string[]}
 */
export function trjSkippedObjectLabels(invalidFiles) {
  return normalizeTrjInvalidFiles(invalidFiles).map(
    (file) => `${file.object_name}: ${file.reason}`,
  );
}

/**
 * Process is allowed when at least one valid TRJ remains after exclusions.
 * @param {{ validCount?: number; detectionStatus?: string }} options
 */
export function trjValidFilesReady({ validCount = 0, detectionStatus = "" } = {}) {
  if (Number(validCount) > 0) return true;
  if (detectionStatus === "checking") return false;
  return false;
}
