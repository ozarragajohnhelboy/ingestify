/**
 * GCS append naming: re-uploads become base(1).ext, base(2).ext, … instead of overwriting.
 */

const APPEND_SUFFIX_RE = /^(.+)\((\d+)\)$/;

function normalizeObjectPath(objectName) {
  return String(objectName || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function splitObjectPath(objectName) {
  const norm = normalizeObjectPath(objectName);
  const slash = norm.lastIndexOf("/");
  if (slash >= 0) {
    return { dirPart: norm.slice(0, slash), filename: norm.slice(slash + 1) };
  }
  return { dirPart: "", filename: norm };
}

function appendableStemExt(filename) {
  const dot = filename.lastIndexOf(".");
  const stem = dot >= 0 ? filename.slice(0, dot) : filename;
  const ext = dot >= 0 ? filename.slice(dot) : "";
  const match = stem.match(APPEND_SUFFIX_RE);
  const baseStem = match ? match[1] : stem;
  return { baseStem, ext };
}

/** Next free GCS object path under an occupied set. */
export function resolveGcsAppendPath(plannedPath, taken) {
  const norm = normalizeObjectPath(plannedPath);
  if (!taken.has(norm)) return norm;

  const { dirPart, filename } = splitObjectPath(norm);
  const { baseStem, ext } = appendableStemExt(filename);
  let n = 1;
  while (true) {
    const candidateName = `${baseStem}(${n})${ext}`;
    const candidate = dirPart ? `${dirPart}/${candidateName}` : candidateName;
    const normalized = normalizeObjectPath(candidate);
    if (!taken.has(normalized)) return normalized;
    n += 1;
  }
}

/**
 * Assign uploadPath per row (order matters for duplicates in one batch).
 * @param {object[]} rows upload plan rows with generatedPath
 * @param {Iterable<string>} existingPaths paths already in GCS
 */
export function applyGcsAppendPaths(rows, existingPaths) {
  const taken = new Set(existingPaths || []);
  return rows.map((row) => {
    const uploadPath = resolveGcsAppendPath(row.generatedPath, taken);
    taken.add(uploadPath);
    return { ...row, uploadPath };
  });
}

/** object_name used for GCS upload + DB plot */
export function gcsUploadObjectName(row) {
  return row.uploadPath || row.generatedPath;
}
