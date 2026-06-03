/**
 * Compute the SHA-256 hex digest of a File/Blob's raw bytes.
 *
 * Must match the backend, which hashes the uploaded payload with
 * `hashlib.sha256(payload).hexdigest()`. Used to detect already-uploaded
 * MetroCount files by content rather than by filename.
 *
 * @param {File|Blob} file
 * @returns {Promise<string|null>} lowercase hex digest, or null if hashing is unavailable.
 */
export async function sha256HexOfFile(file) {
  if (!file || typeof crypto === "undefined" || !crypto.subtle) return null;
  try {
    const buffer = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    const bytes = new Uint8Array(digest);
    let hex = "";
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  } catch {
    return null;
  }
}

/**
 * Hash a list of files in parallel, preserving order. Entries that fail to
 * hash come back as empty strings so the backend can fall back to filename
 * matching for them.
 *
 * @param {Array<File|Blob>} files
 * @returns {Promise<string[]>}
 */
export async function sha256HexOfFiles(files) {
  return Promise.all((files || []).map((file) => sha256HexOfFile(file).then((h) => h || "")));
}
