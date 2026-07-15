// Upload-history ("Uploaded At") helpers for the Data Analytics Explorer.
// Timestamps are displayed in GMT+8; IANA "Etc/GMT-8" means UTC+8 (sign inverted).
const UPLOADED_AT_TIME_ZONE = "Etc/GMT-8";
const UPLOADED_AT_SUFFIX = "GMT+8";

/** GCS re-upload suffix on the stem: Cars-001(11).csv → Cars-001.csv */
const GCS_APPEND_SUFFIX_RE = /\(\d+\)$/;

export function uploadedAtEpoch(value) {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Strip GCS append suffix so Cars-001(10).csv and Cars-001(11).csv share one key.
 * Paths keep their directory prefix when present.
 */
export function logicalUploadFileName(fileName) {
  const raw = String(fileName || "").trim().replace(/\\/g, "/");
  if (!raw) return "";
  const slash = raw.lastIndexOf("/");
  const dir = slash >= 0 ? raw.slice(0, slash + 1) : "";
  const base = slash >= 0 ? raw.slice(slash + 1) : raw;
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  return `${dir}${stem.replace(GCS_APPEND_SUFFIX_RE, "")}${ext}`;
}

/**
 * UI-only label: same as {@link logicalUploadFileName}. Use for sidebar / chart /
 * All Flow labels so users do not see GCS append markers like ``(16)``.
 * Keep raw ``file_name`` / ``object_name`` for selection, collapse, and GCS I/O.
 */
export function displayUploadFileName(fileName) {
  return logicalUploadFileName(fileName);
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
 *
 * Set `collapseGcsAppend: true` for BT CSV re-uploads only (Cars-001(10)/(11)
 * share one key). Leave off for MetroCount/PRN and TRJ — those flows must not
 * collapse on `(N)` suffixes.
 */
export function filterFilesAsOfSnapshot(
  files,
  { nameOf, createdAtOf, snapshotEpoch = null, collapseGcsAppend = false },
) {
  const keyOf = (file) => {
    const raw = String(nameOf(file) || "");
    return collapseGcsAppend ? logicalUploadFileName(raw) : raw;
  };

  const latestByName = new Map();
  for (const file of files || []) {
    const name = keyOf(file);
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
    const name = keyOf(file);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const winner = latestByName.get(name);
    if (winner) ordered.push(winner.file);
  }
  return ordered;
}
