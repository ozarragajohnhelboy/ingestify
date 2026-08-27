/**
 * Pre-upload invalid TRJ file helpers.
 * Invalid files are listed for the user, then excluded from process so the
 * remaining valid files can still be ingested (gaps appear later in analytics).
 */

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
  if (text === "empty TRJ file") return "Empty TRJ file (0 bytes).";
  return text;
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

/**
 * @param {{ relativePath?: string; file?: File }[]} items
 */
export function partitionLocalTrjItems(items) {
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
          reason: "empty TRJ file",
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
