import { initResumableUpload, plotUploadedFilesBatch } from "../api/upload.js";
import { mapPool, uploadFileResumable } from "./gcsResumable.js";
import { dbPlotType, isLocationsListPlotPath } from "./uploadClassification.js";
import { friendlyUploadFailure } from "./uploadErrors.js";

/**
 * @param {object[]} rows upload plan rows with file + generatedPath
 * @param {object} limits from /upload/limits
 * @param {string} requestId
 * @param {string} destinationPrefix
 * @param {(progress: { done: number; total: number }) => void} onProgress
 */
export async function executeResumableUpload(rows, limits, requestId, destinationPrefix, onProgress) {
  const refreshedConcurrent = limits.max_concurrent_resumable;
  const totalBytes = rows.reduce((acc, r) => acc + r.file.size, 0);
  if (rows.length === 0) {
    return { uploaded: [], errorItems: [], failedRows: [] };
  }

  onProgress({ done: 0, total: totalBytes });
  const bytesByFile = new Map(rows.map((t) => [t.generatedPath, 0]));

  const bumpProgress = (path, loaded) => {
    bytesByFile.set(path, loaded);
    let done = 0;
    for (const t of rows) done += bytesByFile.get(t.generatedPath) || 0;
    onProgress({ done, total: totalBytes });
  };

  const origin = typeof window !== "undefined" ? window.location.origin : undefined;

  /** @type {{ gcs_uri: string; object_name: string }[]} */
  const plotJobs = [];

  const outcomes = await mapPool(rows, refreshedConcurrent, async (row) => {
    try {
      const init = await initResumableUpload(
        {
          destination_prefix: destinationPrefix,
          object_name: row.generatedPath,
          content_type: row.file.type || "application/octet-stream",
          size_bytes: row.file.size,
          upload_origin: origin,
        },
        requestId
      );
      await uploadFileResumable(init.upload_url, row.file, {
        onProgress: (loaded) => bumpProgress(row.generatedPath, loaded),
      });

      if (dbPlotType(row.generatedPath)) {
        plotJobs.push({
          gcs_uri: init.gcs_uri,
          object_name: row.generatedPath,
        });
      }

      return {
        ok: true,
        row,
        filename: row.generatedPath,
        gcs_path: init.gcs_uri,
        size_bytes: row.file.size,
      };
    } catch (e) {
      const raw = e?.message || String(e);
      const { summary, technical } = friendlyUploadFailure(raw, e);
      return { ok: false, row, filename: row.generatedPath, summary, technical };
    }
  });

  const uploaded = [];
  const errorItems = [];
  const failedRows = [];
  for (const o of outcomes) {
    if (o.ok) {
      uploaded.push({ filename: o.filename, gcs_path: o.gcs_path, size_bytes: o.size_bytes });
    } else {
      errorItems.push({ path: o.filename, summary: o.summary, technical: o.technical });
      failedRows.push(o.row);
    }
  }
  return { uploaded, errorItems, failedRows, plotJobs };
}

function plotJobSortKey(job) {
  if (isLocationsListPlotPath(job.object_name)) return 0;
  if (/\.csv$/i.test(job.object_name)) return 1;
  return 2;
}

/**
 * Plot eligible files via one batch API call (runs on server; does not flood the browser).
 */
export async function runDbPlotJobs(plotJobs, destinationPrefix, requestId, _onPlotProgress, manualCountProject = null) {
  if (!plotJobs.length) return { plotted: 0, failed: 0, failures: [] };

  const jobs = [...plotJobs].sort(
    (a, b) => plotJobSortKey(a) - plotJobSortKey(b) || a.object_name.localeCompare(b.object_name)
  );

  const data = await plotUploadedFilesBatch(
    {
      destination_prefix: destinationPrefix,
      plot_project_code: manualCountProject,
      jobs,
    },
    requestId
  );

  const failures = (data.results || [])
    .filter((r) => !r.plotted && r.skipped_reason)
    .map((r) => ({ object_name: r.object_name, reason: r.skipped_reason }));

  return {
    plotted: data.plotted ?? 0,
    failed: data.failed ?? 0,
    failures,
  };
}

export function newRequestId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `cid-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
