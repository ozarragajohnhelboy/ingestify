import { initResumableUpload, plotUploadedFile } from "../api/upload.js";
import { readFileBase64Limited } from "./btFolderValidation.js";
import { mapPool, uploadFileResumable } from "./gcsResumable.js";
import { dbPlotType, isLocationsListPlotPath } from "./uploadClassification.js";
import { friendlyUploadFailure } from "./uploadErrors.js";
import { blobNameForUpload } from "./uploadReview.js";

/**
 * @typedef {Object} UploadConfig
 * @property {(generatedPath: string) => "csv" | "excel" | null} [plotTypeFn]
 *   Override the plot-type resolver.  Defaults to the standard `dbPlotType`.
 * @property {(generatedPath: string) => boolean} [isLocationsListFn]
 *   Override the Locations-List detection used to inject `plot_project_code`.
 *   Defaults to the standard `isLocationsListPlotPath`.
 * @property {boolean} [skipGcsOverwrite]
 *   Keep existing GCS blobs; plot from local file bytes (no Contributor overwrite needed).
 * @property {Set<string>} [gcsExistingPaths]
 *   object_name paths already in GCS (from upload diff overwrites).
 * @property {boolean} [bulkPlotEnabled]
 *   MetroCount-style: collect plot items for bulk async job instead of per-file /plot.
 */

/** Max concurrent /plot calls (separate from GCS upload concurrency). */
const PLOT_CONCURRENT = 2;

/**
 * @param {object[]} rows upload plan rows with file + generatedPath
 * @param {object} limits from /upload/limits
 * @param {string} requestId
 * @param {string} destinationPrefix
 * @param {(progress: { done: number; total: number }) => void} onProgress
 * @param {string | null} [manualCountProject]
 * @param {UploadConfig} [uploadConfig]
 */
export async function executeResumableUpload(
  rows,
  limits,
  requestId,
  destinationPrefix,
  onProgress,
  manualCountProject = null,
  uploadConfig = {}
) {
  const resolvedPlotTypeFn = uploadConfig.plotTypeFn ?? dbPlotType;
  const resolvedIsLocListFn = uploadConfig.isLocationsListFn ?? isLocationsListPlotPath;
  const skipGcsOverwrite = Boolean(uploadConfig.skipGcsOverwrite);
  const gcsExistingPaths = uploadConfig.gcsExistingPaths ?? new Set();
  const bulkPlotEnabled = Boolean(uploadConfig.bulkPlotEnabled);
  const refreshedConcurrent = limits.max_concurrent_resumable;
  const bucket = limits.bucket || "";
  const totalBytes = rows.reduce((acc, r) => acc + r.file.size, 0);
  if (rows.length === 0) {
    return { uploaded: [], errorItems: [], failedRows: [], plotPromises: [], plotItems: [] };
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

  /** @type {Promise<unknown>[]} */
  const plotPromises = [];
  /** @type {object[]} */
  const plotItems = [];

  const sortedRows = [...rows].sort(
    (a, b) =>
      plotJobSortKey(a.generatedPath, resolvedIsLocListFn) -
        plotJobSortKey(b.generatedPath, resolvedIsLocListFn) ||
      a.generatedPath.localeCompare(b.generatedPath)
  );

  const outcomes = await mapPool(sortedRows, refreshedConcurrent, async (row) => {
    try {
      const keepGcsAsIs = skipGcsOverwrite && gcsExistingPaths.has(row.generatedPath);
      let gcsUri;

      if (keepGcsAsIs) {
        const blobName = blobNameForUpload(destinationPrefix, row.generatedPath);
        gcsUri = `gs://${bucket}/${blobName}`;
        bumpProgress(row.generatedPath, row.file.size);
      } else {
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
        gcsUri = init.gcs_uri;
      }

      if (resolvedPlotTypeFn(row.generatedPath)) {
        const body = {
          gcs_uri: gcsUri,
          object_name: row.generatedPath,
          destination_prefix: destinationPrefix,
        };
        if (manualCountProject && resolvedIsLocListFn(row.generatedPath)) {
          body.plot_project_code = manualCountProject;
        }
        // Plot from browser bytes — avoids backend re-download from GCS after upload.
        body.content_b64 = await readFileBase64Limited(row.file, row.file.size);
        if (bulkPlotEnabled) {
          plotItems.push(body);
        } else {
          plotPromises.push(
            schedulePlot(async () => {
              const res = await plotUploadedFile(body, requestId);
              return { ...res, object_name: row.generatedPath };
            })
          );
        }
      }

      return {
        ok: true,
        row,
        filename: row.generatedPath,
        gcs_path: gcsUri,
        size_bytes: row.file.size,
        gcs_kept: keepGcsAsIs,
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
      uploaded.push({
        filename: o.filename,
        relativePath: o.row?.relativePath || "",
        gcs_path: o.gcs_path,
        size_bytes: o.size_bytes,
      });
    } else {
      errorItems.push({ path: o.filename, summary: o.summary, technical: o.technical });
      failedRows.push(o.row);
    }
  }
  return { uploaded, errorItems, failedRows, plotPromises, plotItems };
}

function plotJobSortKey(generatedPath, isLocListFn = isLocationsListPlotPath) {
  if (isLocListFn(generatedPath)) return 0;
  if (/\.csv$/i.test(generatedPath)) return 1;
  return 2;
}

let plotActive = 0;
/** @type {Array<() => void>} */
const plotWaiters = [];

function schedulePlot(task) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      plotActive += 1;
      try {
        resolve(await task());
      } catch (err) {
        reject(err);
      } finally {
        plotActive -= 1;
        const next = plotWaiters.shift();
        if (next) next();
      }
    };

    if (plotActive < PLOT_CONCURRENT) {
      void run();
    } else {
      plotWaiters.push(() => {
        void run();
      });
    }
  });
}

/**
 * Wait for pipelined per-file plot requests (started during GCS upload).
 *
 * @param {Promise<unknown>[]} plotPromises
 */
export async function settlePlotPromises(plotPromises) {
  if (!plotPromises?.length) {
    return { plotted: 0, failed: 0, failures: [] };
  }

  const settled = await Promise.allSettled(plotPromises);
  let plotted = 0;
  let failed = 0;
  /** @type {{ object_name: string; reason: string }[]} */
  const failures = [];

  settled.forEach((outcome, i) => {
    if (outcome.status === "rejected") {
      failed += 1;
      failures.push({ object_name: `plot-${i}`, reason: outcome.reason?.message || String(outcome.reason) });
      return;
    }
    const res = outcome.value;
    if (res?.plotted) {
      plotted += 1;
    } else {
      failed += 1;
      if (res?.skipped_reason) {
        failures.push({ object_name: res.object_name || `plot-${i}`, reason: res.skipped_reason });
      }
    }
  });

  return { plotted, failed, failures };
}

/** @deprecated Use pipelined plots via executeResumableUpload + settlePlotPromises */
export async function runDbPlotJobs(
  plotJobs,
  destinationPrefix,
  requestId,
  _onPlotProgress,
  manualCountProject = null
) {
  if (!plotJobs.length) return { plotted: 0, failed: 0, failures: [] };

  const promises = plotJobs.map((job) => {
    const body = { ...job, destination_prefix: destinationPrefix };
    if (manualCountProject && isLocationsListPlotPath(job.object_name)) {
      body.plot_project_code = manualCountProject;
    }
    return schedulePlot(() => plotUploadedFile(body, requestId));
  });

  return settlePlotPromises(promises);
}

export function newRequestId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `cid-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
