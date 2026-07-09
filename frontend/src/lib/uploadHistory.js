// Upload-history ("Uploaded At") helpers for the Data Analytics Explorer.
// Timestamps are displayed in GMT+8; IANA "Etc/GMT-8" means UTC+8 (sign inverted).
const UPLOADED_AT_TIME_ZONE = "Etc/GMT-8";
const UPLOADED_AT_SUFFIX = "GMT+8";

export function uploadedAtEpoch(value) {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

export function formatUploadedAt(value) {
  if (!value) return "Unknown upload time";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  const date = dt.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: UPLOADED_AT_TIME_ZONE,
  });
  const time = dt.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: UPLOADED_AT_TIME_ZONE,
  });
  return `${date} ${time} ${UPLOADED_AT_SUFFIX}`;
}

/**
 * Group per-file upload timestamps into upload snapshots — one option per
 * displayed minute, keyed by the newest raw timestamp inside that minute so
 * files uploaded seconds apart (one upload session) collapse into one entry.
 * Returns [{ value, epoch, label }] sorted newest first.
 */
export function buildUploadSnapshots(createdAtValues) {
  const byLabel = new Map();
  for (const value of createdAtValues || []) {
    if (!value) continue;
    const epoch = uploadedAtEpoch(value);
    if (!epoch) continue;
    const label = formatUploadedAt(value);
    const current = byLabel.get(label);
    if (!current || epoch > current.epoch) {
      byLabel.set(label, { value: String(value), epoch, label });
    }
  }
  return [...byLabel.values()].sort((a, b) => b.epoch - a.epoch);
}

/**
 * Keep, per file name, the newest version uploaded at or before the snapshot
 * (`snapshotEpoch` null = no upper bound → latest of everything). Files whose
 * every version is newer than the snapshot did not exist yet and are dropped.
 * Original file order is preserved.
 */
export function filterFilesAsOfSnapshot(files, { nameOf, createdAtOf, snapshotEpoch = null }) {
  const latestByName = new Map();
  for (const file of files || []) {
    const name = String(nameOf(file) || "");
    const epoch = uploadedAtEpoch(createdAtOf(file));
    if (snapshotEpoch != null && epoch > snapshotEpoch) continue;
    const current = latestByName.get(name);
    if (!current || epoch > current.epoch) {
      latestByName.set(name, { epoch, file });
    }
  }

  const seen = new Set();
  const ordered = [];
  for (const file of files || []) {
    const name = String(nameOf(file) || "");
    if (seen.has(name)) continue;
    seen.add(name);
    const winner = latestByName.get(name);
    if (winner) ordered.push(winner.file);
  }
  return ordered;
}
