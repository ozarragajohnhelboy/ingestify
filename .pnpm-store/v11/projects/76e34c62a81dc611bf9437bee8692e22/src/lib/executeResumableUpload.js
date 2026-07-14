import { initResumableUpload } from "../api/upload.js";
import { readFileBase64Limited } from "./btFolderValidation.js";
import { mapPool, uploadFileResumable } from "./gcsResumable.js";
import { dbPlotType, isLocationsListPlotPath } from "./uploadClassification.js";
import { friendlyUploadFailure } from "./uploadErrors.js";
import { gcsUploadObjectName } from "./gcsAppendPaths.js";

/**
 * @typedef {Object} UploadConfig
 * @property {(generatedPath: string) => "csv" | "excel" | null} [plotTypeFn]
 *   Override the plot-type resolver.  Defaults to the standard `dbPlotType`.
 * @property {(generatedPath: string) => boolean} [isLocationsListFn]
 *   Override the Locations-List detection used to inject `plot_project_code`.
 *   Defaults to the standard `isLocationsListPlotPath`.
 * @property {(state: { waiting: boolean; remainingMs: number }) => void} [onNetworkWait]
 *   Called while waiting up to 5 minutes for network recovery during GCS upload.
 */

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
  const onNetworkWait = uploadConfig.onNetworkWait;
  const refreshedConcurrent = limits.max_concurrent_resumable;
  const totalBytes = rows.reduce((acc, r) => acc + r.file.size, 0);
  if (rows.length === 0) {
    return { uploaded: [], errorItems: [], failedRows: [], plotItems: [] };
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

  /** @type {object[]} */
  const plotItems = [];

  const sortedRows = [...rows].sort(
    (a, b) =>
      plotJobSortKey(a.generatedPath, resolvedIsLocListFn) -
        plotJobSortKey(b.generatedPath, resolvedIsLocListFn) ||
      a.generatedPath.localeCompare(b.generatedPath)
  );

  const outcomes = await mapPool(sortedRows, refreshedConcurrent, async (row) => {
    const objectName = gcsUploadObjectName(row);
    try {
      const init = await initResumableUpload(
        {
          destination_prefix: destinationPrefix,
          object_name: objectName,
          content_type: row.file.type || "application/octet-stream",
          size_bytes: row.file.size,
          upload_origin: origin,
        },
        requestId,
        { onNetworkWait }
      );
      await uploadFileResumable(init.upload_url, row.file, {
        onProgress: (loaded) => bumpProgress(row.generatedPath, loaded),
        onNetworkWait,
      });
      const gcsUri = init.gcs_uri;

      if (resolvedPlotTypeFn(objectName)) {
        const body = {
          gcs_uri: gcsUri,
          object_name: objectName,
          destination_prefix: destinationPrefix,
        };
        if (manualCountProject && resolvedIsLocListFn(objectName)) {
          body.plot_project_code = manualCountProject;
        }
        body.content_b64 = await readFileBase64Limited(row.file, row.file.size);
        plotItems.push(body);
      }

      return {
        ok: true,
        row,
        filename: objectName,
        gcs_path: gcsUri,
        size_bytes: row.file.size,
        appended: objectName !== row.generatedPath,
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
  return { uploaded, errorItems, failedRows, plotItems };
}

function plotJobSortKey(generatedPath, isLocListFn = isLocationsListPlotPath) {
  if (isLocListFn(generatedPath)) return 0;
  if (/\.csv$/i.test(generatedPath)) return 1;
  return 2;
}

export { plotJobSortKey };

export function newRequestId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `cid-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
