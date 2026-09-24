/**
 * Helpers for BT upload review: diff fetch, task filtering, default selections.
 */

import { fetchUploadDiff } from "../api/upload.js";

export { fetchUploadDiff };

/**
 * Stable cache key for POST /upload/diff (destination + planned paths).
 * @param {{ destination_prefix?: string; planned_paths?: string[] }} payload
 */
export function uploadDiffRequestSignature(payload) {
  const prefix = String(payload?.destination_prefix ?? "")
    .trim()
    .replace(/\/+$/, "");
  const paths = [...(payload?.planned_paths ?? [])]
    .map((p) => String(p).replace(/\\/g, "/").trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return `${prefix}\0${paths.length}\0${paths.join("\0")}`;
}

/** @param {string} destinationPrefix @param {string} objectName */
export function blobNameForUpload(destinationPrefix, objectName) {
  const prefix = destinationPrefix.trim().replace(/\/+$/, "");
  const rel = objectName.replace(/^\/+/, "").replace(/\\/g, "/");
  return prefix ? `${prefix}/${rel}` : rel;
}

/**
 * @param {import("../api/upload.js").UploadDiffResponse | null} diff
 */
export function defaultOverwriteSelection(diff) {
  if (!diff?.overwrites?.length) return new Set();
  return new Set(diff.overwrites.map((e) => e.object_name));
}

/** True when user should see overwrite/append review (re-upload scenarios). */
export function uploadDiffNeedsReview(diff) {
  if (!diff) return false;
  return (diff.overwrites?.length ?? 0) > 0;
}

/**
 * @param {object[]} uploadItems rows with generatedPath
 * @param {import("../api/upload.js").UploadDiffResponse | null} diff
 * @param {Set<string>} overwriteSelected
 * @param {{ appendMode?: boolean }} [opts]
 * @returns {{ tasks: object[]; skipped: string[] }}
 */
export function filterUploadItemsForReview(uploadItems, diff, overwriteSelected, opts = {}) {
  if (!diff) {
    return { tasks: [...uploadItems], skipped: [] };
  }

  const appendMode = Boolean(opts.appendMode);
  const newSet = new Set(diff.new_files || []);
  const overwriteSet = new Set((diff.overwrites || []).map((e) => e.object_name));
  const tasks = [];
  const skipped = [];

  for (const row of uploadItems) {
    const path = row.generatedPath;
    if (newSet.has(path)) {
      tasks.push(row);
      continue;
    }
    if (overwriteSet.has(path)) {
      if (appendMode || overwriteSelected.has(path)) {
        tasks.push(row);
      } else {
        skipped.push(`${path}: skipped overwrite (keeping existing file in GCS)`);
      }
      continue;
    }
    tasks.push(row);
  }

  return { tasks, skipped };
}

/**
 * @param {Set<string>} selected
 * @param {string[]} allNames
 * @param {boolean} checked
 */
export function toggleSelectAll(selected, allNames, checked) {
  const next = new Set(selected);
  for (const name of allNames) {
    if (checked) next.add(name);
    else next.delete(name);
  }
  return next;
}

/**
 * @param {Set<string>} selected
 * @param {string} name
 */
export function toggleOne(selected, name) {
  const next = new Set(selected);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  return next;
}
