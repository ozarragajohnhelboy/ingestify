import { initResumableUpload } from "../api/upload.js";
import { readFileBase64Limited } from "./btFolderValidation.js";
import { startUploadConnectivityWatch } from "./connectivityProbe.js";
import { mapPool, uploadFileResumable } from "./gcsResumable.js";
import { dbPlotType, isLocationsListPlotPath } from "./uploadClassification.js";
import { friendlyUploadFailure } from "./uploadErrors.js";
import { gcsUploadObjectName } from "./gcsAppendPaths.js";
import { isNetworkInterruptionError } from "./networkRetry.js";
/** Fallback when upload limits are unavailable (see inline cap from max_file_mb). */
export const PLOT_INLINE_MAX_BYTES = 256 * 1024 * 1024;

/**
 * @typedef {Object} UploadConfig
 * @property {(generatedPath: string) => "csv" | "excel" | null} [plotTypeFn]
 *   Override the plot-type resolver.  Defaults to the standard `dbPlotType`.
 * @property {(generatedPath: string) => boolean} [isLocationsListFn]
 *   Override the Locations-List detection used to inject `plot_project_code`.
 *   Defaults to the standard `isLocationsListPlotPath`.
 * @property {(state: { waiting: boolean; remainingMs: number }) => void} [onNetworkWait]
 *   Called while waiting for network recovery during GCS upload.
 * @property {AbortSignal} [signal]
 *   Parent abort signal (e.g. BT upload session). Aborts in-flight GCS/init work when fired.
 * @property {(entry: { filename: string; relativePath: string; gcs_path: string; size_bytes: number; appended?: boolean }) => void} [onFileUploaded]
 *   Called after each file lands in GCS (for optimistic File Results UI).
 */

function linkAbortSignal(parent, onAbort) {
  if (!parent) return () => {};
  if (parent.aborted) {
    onAbort();
    return () => {};
  }
  parent.addEventListener("abort", onAbort, { once: true });
  return () => parent.removeEventListener("abort", onAbort);
}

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
  const parentSignal = uploadConfig.signal;
  const refreshedConcurrent = limits.max_concurrent_resumable;
  const plotInlineMaxBytes = Math.max(
    1,
    Math.floor(Number(limits.max_file_mb || 256) * 1024 * 1024) || PLOT_INLINE_MAX_BYTES,
  );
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
  const stopController = typeof AbortController !== "undefined" ? new AbortController() : null;
  let networkLost = false;

  const markNetworkLost = () => {
    if (networkLost) return;
    networkLost = true;
    onNetworkWait?.({ waiting: true, remainingMs: 0 });
    try {
      stopController?.abort();
    } catch {
      /* noop */
    }
  };

  const stopConnectivityWatch = startUploadConnectivityWatch({
    onLost: markNetworkLost,
    periodicProbe: false,
  });
  const unlinkParentSignal = linkAbortSignal(parentSignal, markNetworkLost);

  const sortedRows = [...rows].sort(
    (a, b) =>
      plotJobSortKey(a.generatedPath, resolvedIsLocListFn) -
        plotJobSortKey(b.generatedPath, resolvedIsLocListFn) ||
      a.generatedPath.localeCompare(b.generatedPath)
  );

  const plotItemPromises = [];
  const onFileUploaded = uploadConfig.onFileUploaded;

  const throwIfInterrupted = () => {
    if (networkLost || stopController?.signal?.aborted || parentSignal?.aborted) {
      const interrupted = new Error("Network interruption detected. Upload incomplete.");
      interrupted.code = "NETWORK_INTERRUPTED";
      throw interrupted;
    }
  };

  try {
    const inits = await mapPool(sortedRows, refreshedConcurrent, async (row) => {
      throwIfInterrupted();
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
          { onNetworkWait, signal: stopController?.signal },
        );
        return { ok: true, row, objectName, init };
      } catch (e) {
        if (networkLost || isNetworkInterruptionError(e)) {
          markNetworkLost();
          const interrupted = new Error("Network interruption detected. Upload incomplete.");
          interrupted.code = "NETWORK_INTERRUPTED";
          throw interrupted;
        }
        if (stopController?.signal?.aborted && (e?.name === "AbortError" || e?.code === "ERR_CANCELED")) {
          markNetworkLost();
          const interrupted = new Error("Network interruption detected. Upload incomplete.");
          interrupted.code = "NETWORK_INTERRUPTED";
          throw interrupted;
        }
        const raw = e?.message || String(e);
        const { summary, technical } = friendlyUploadFailure(raw, e);
        return { ok: false, row, filename: row.generatedPath, summary, technical };
      }
    });

    if (networkLost) {
      const interrupted = new Error("Network interruption detected. Upload incomplete.");
      interrupted.code = "NETWORK_INTERRUPTED";
      throw interrupted;
    }

    const outcomes = await mapPool(inits, refreshedConcurrent, async (initOutcome) => {
      throwIfInterrupted();
      if (!initOutcome.ok) return initOutcome;
      const { row, objectName, init } = initOutcome;
      try {
        await uploadFileResumable(init.upload_url, row.file, {
          onProgress: (loaded) => bumpProgress(row.generatedPath, loaded),
          onNetworkWait,
          signal: stopController?.signal,
        });
        const gcsUri = init.gcs_uri;

        if (!uploadConfig.skipPlotItems && resolvedPlotTypeFn(objectName)) {
          const body = {
            gcs_uri: gcsUri,
            object_name: objectName,
          };
          if (manualCountProject && resolvedIsLocListFn(objectName)) {
            body.plot_project_code = manualCountProject;
          }
          if (row.file.size <= plotInlineMaxBytes) {
            plotItemPromises.push(
              readFileBase64Limited(row.file, plotInlineMaxBytes).then((content_b64) => ({
                ...body,
                content_b64,
              })),
            );
          } else {
            plotItemPromises.push(Promise.resolve(body));
          }
        }

        const entry = {
          ok: true,
          row,
          filename: objectName,
          gcs_path: gcsUri,
          size_bytes: row.file.size,
          appended: objectName !== row.generatedPath,
        };
        onFileUploaded?.({
          filename: entry.filename,
          relativePath: row.relativePath || "",
          gcs_path: gcsUri,
          size_bytes: row.file.size,
          appended: entry.appended,
        });
        return entry;
      } catch (e) {
        if (networkLost || isNetworkInterruptionError(e)) {
          markNetworkLost();
          const interrupted = new Error("Network interruption detected. Upload incomplete.");
          interrupted.code = "NETWORK_INTERRUPTED";
          throw interrupted;
        }
        if (stopController?.signal?.aborted && (e?.name === "AbortError" || e?.code === "ERR_CANCELED")) {
          markNetworkLost();
          const interrupted = new Error("Network interruption detected. Upload incomplete.");
          interrupted.code = "NETWORK_INTERRUPTED";
          throw interrupted;
        }
        const raw = e?.message || String(e);
        const { summary, technical } = friendlyUploadFailure(raw, e);
        return { ok: false, row, filename: row.generatedPath, summary, technical };
      }
    });

    if (networkLost) {
      const interrupted = new Error("Network interruption detected. Upload incomplete.");
      interrupted.code = "NETWORK_INTERRUPTED";
      throw interrupted;
    }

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
    const plotSettled = await Promise.allSettled(plotItemPromises);
    const plotItems = plotSettled
      .filter((result) => result.status === "fulfilled")
      .map((result) => result.value);
    return { uploaded, errorItems, failedRows, plotItems };
  } finally {
    unlinkParentSignal();
    stopConnectivityWatch();
  }
}

function plotJobSortKey(generatedPath, isLocListFn = isLocationsListPlotPath) {
  if (isLocListFn(generatedPath)) return 0;
  if (/\.csv$/i.test(generatedPath)) return 1;
  return 2;
}

export { plotJobSortKey };

/** Locally read files per DB plot request. Several requests run at once with GCS upload. */
const STREAM_PLOT_CHUNK = 8;
const STREAM_PLOT_IN_FLIGHT = 8;

/**
 * Plot BT files from browser bytes at the same time as GCS upload.
 * Each file is sent as soon as it is read; plot does not use GCS objects.
 */
export async function streamLocalBtPlot(rows, options = {}) {
  const {
    limits = {},
    requestId,
    destinationPrefix,
    manualCountProject = null,
    plotTypeFn = dbPlotType,
    isLocationsListFn = isLocationsListPlotPath,
    signal,
    onNetworkWait,
    onWriting,
    onParsed,
    onPlotChunkComplete,
  } = options;
  const plotInlineMaxBytes = Math.max(
    1,
    Math.floor(Number(limits.max_file_mb || 256) * 1024 * 1024) || PLOT_INLINE_MAX_BYTES,
  );
  const plottable = (rows || []).filter((row) => plotTypeFn(gcsUploadObjectName(row)));
  if (!plottable.length) return { plotted: 0, failed: 0, failures: [] };

  const { settleBulkPlotItems } = await import("../api/upload.js");
  const pending = [];
  const flights = [];
  let queued = 0;
  let completed = 0;
  let inFlight = 0;
  const slots = [];
  const total = plottable.length;

  const mergeStats = (acc, part) => ({
    plotted: (acc?.plotted || 0) + (part?.plotted || 0),
    failed: (acc?.failed || 0) + (part?.failed || 0),
    failures: [...(acc?.failures || []), ...(part?.failures || [])],
  });

  const throwIfAborted = () => {
    if (!signal?.aborted) return;
    const interrupted = new Error("Network interruption detected. Upload incomplete.");
    interrupted.code = "NETWORK_INTERRUPTED";
    throw interrupted;
  };

  const runBatch = async (batch, { backfill = false } = {}) => {
    while (inFlight >= STREAM_PLOT_IN_FLIGHT) {
      await new Promise((resolve) => slots.push(resolve));
    }
    inFlight += 1;
    try {
      throwIfAborted();
      const part = await settleBulkPlotItems(
        batch,
        destinationPrefix,
        manualCountProject,
        requestId,
        {
          onNetworkWait,
          signal,
          plotBulkMaxItems: Math.max(batch.length, 1),
          runLocBackfill: backfill,
          onPlotChunkComplete,
        },
      );
      completed += batch.length;
      onWriting?.(Math.round((completed / total) * 100));
      return part;
    } finally {
      inFlight -= 1;
      slots.shift()?.();
    }
  };

  let backfillBatch = null;
  const flush = (batch, { backfill = false } = {}) => {
    if (!batch.length) return;
    if (backfill) {
      backfillBatch = batch;
      return;
    }
    flights.push(runBatch(batch, { backfill: false }));
  };

  await mapPool(plottable, STREAM_PLOT_IN_FLIGHT, async (row) => {
    throwIfAborted();
    const objectName = gcsUploadObjectName(row);
    const content_b64 = await readFileBase64Limited(row.file, plotInlineMaxBytes);
    const body = { gcs_uri: "", object_name: objectName, content_b64 };
    if (manualCountProject && isLocationsListFn(objectName)) {
      body.plot_project_code = manualCountProject;
    }
    pending.push(body);
    queued += 1;
    onParsed?.(Math.round((queued / total) * 100));
    if (pending.length >= STREAM_PLOT_CHUNK) {
      flush(pending.splice(0, STREAM_PLOT_CHUNK), { backfill: queued === total });
    }
  });

  if (pending.length) flush(pending.splice(0), { backfill: true });
  const parts = await Promise.all(flights);
  if (backfillBatch) parts.push(await runBatch(backfillBatch, { backfill: true }));
  return parts.reduce((acc, part) => mergeStats(acc, part), { plotted: 0, failed: 0, failures: [] });
}

export function newRequestId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `cid-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
