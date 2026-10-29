import { initResumableUpload, initResumableUploadBulk } from "../api/upload.js";
import { startUploadConnectivityWatch } from "./connectivityProbe.js";
import { mapPool, uploadFileResumable } from "./gcsResumable.js";
import { emptyBtPlotStats, mergeBtPlotStats } from "./btPlotStats.js";
import { dbPlotType, isLocationsListPlotPath } from "./uploadClassification.js";
import { friendlyUploadFailure } from "./uploadErrors.js";
import { gcsUploadObjectName } from "./gcsAppendPaths.js";
import { isUploadTransportFailure } from "./networkRetry.js";
/** Fallback when upload limits are unavailable (see inline cap from max_file_mb). */
export const PLOT_INLINE_MAX_BYTES = 256 * 1024 * 1024;

/** Bulk resumable init batch size (matches backend max items). */
const RESUMABLE_INIT_BULK_SIZE = 16;
const RESUMABLE_INIT_BULK_MIN_FILES = 4;

/** GCS-backed plot batches while uploads finish (server reads bytes from GCS). */
const GCS_PLOT_CHUNK = 16;
const GCS_PLOT_IN_FLIGHT = 8;

/**
 * @typedef {Object} UploadConfig
 * @property {(generatedPath: string) => "csv" | "excel" | null} [plotTypeFn]
 *   Override the plot-type resolver.  Defaults to the standard `dbPlotType`.
 * @property {(generatedPath: string) => boolean} [isLocationsListFn]
 *   Override the Locations-List detection used to inject `plot_project_code`.
 *   Defaults to the standard `isLocationsListPlotPath`.
 * @property {object} [plotItemExtra]
 *   Extra fields merged into each plot/bulk item (e.g. kmz_study: "ATR").
 * @property {(state: { waiting: boolean; remainingMs: number }) => void} [onNetworkWait]
 *   Called while waiting for network recovery during GCS upload.
 * @property {AbortSignal} [signal]
 *   Parent abort signal (e.g. BT upload session). Aborts in-flight GCS/init work when fired.
 * @property {(entry: { filename: string; relativePath: string; gcs_path: string; size_bytes: number; appended?: boolean }) => void} [onFileUploaded]
 *   Called after each file lands in GCS (for optimistic File Results UI).
 * @property {boolean} [skipPlotItems]
 *   When true, do not collect plotItems for a post-upload settle pass.
 * @property {(item: { gcs_uri: string; object_name: string; plot_project_code?: string }) => void} [onPlottableGcsUploaded]
 *   BT: enqueue DB plot as each plottable object lands in GCS (no duplicate client read).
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

function buildPlotPayload(objectName, gcsUri, manualCountProject, isLocListFn) {
  const body = { gcs_uri: gcsUri, object_name: objectName };
  if (manualCountProject && isLocListFn(objectName)) {
    body.plot_project_code = manualCountProject;
  }
  return body;
}

/**
 * Prefetch resumable session URLs in bulk while uploads consume from `initByObject`.
 * @param {object[]} sortedRows
 * @param {string} destinationPrefix
 * @param {string | undefined} origin
 * @param {string} requestId
 * @param {Map<string, object>} initByObject
 * @param {{ onNetworkWait?: Function; signal?: AbortSignal; isStopped?: () => boolean }} ctx
 */
async function prefetchResumableInits(sortedRows, destinationPrefix, origin, requestId, initByObject, ctx) {
  const { onNetworkWait, signal, isStopped } = ctx;
  for (let i = 0; i < sortedRows.length; i += RESUMABLE_INIT_BULK_SIZE) {
    if (isStopped?.()) return;
    const batch = sortedRows.slice(i, i + RESUMABLE_INIT_BULK_SIZE);
    const items = batch.map((row) => {
      const objectName = gcsUploadObjectName(row);
      return {
        object_name: objectName,
        content_type: row.file.type || "application/octet-stream",
        size_bytes: row.file.size,
      };
    });
    try {
      const data = await initResumableUploadBulk(
        {
          destination_prefix: destinationPrefix,
          upload_origin: origin,
          items,
        },
        requestId,
        { onNetworkWait, signal },
      );
      for (const session of data?.sessions || []) {
        if (session?.object_name) initByObject.set(session.object_name, session);
      }
    } catch {
      /* Workers fall back to single init for missing keys. */
    }
  }
}

async function resolveResumableInit(row, objectName, destinationPrefix, origin, requestId, initByObject, ctx) {
  const cached = initByObject.get(objectName);
  if (cached) return cached;
  return initResumableUpload(
    {
      destination_prefix: destinationPrefix,
      object_name: objectName,
      content_type: row.file.type || "application/octet-stream",
      size_bytes: row.file.size,
      upload_origin: origin,
    },
    requestId,
    { onNetworkWait: ctx.onNetworkWait, signal: ctx.signal },
  );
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
  uploadConfig = {},
) {
  const resolvedPlotTypeFn = uploadConfig.plotTypeFn ?? dbPlotType;
  const resolvedIsLocListFn = uploadConfig.isLocationsListFn ?? isLocationsListPlotPath;
  const onNetworkWait = uploadConfig.onNetworkWait;
  const parentSignal = uploadConfig.signal;
  const onPlottableGcsUploaded = uploadConfig.onPlottableGcsUploaded;
  const refreshedConcurrent = limits.max_concurrent_resumable;
  const totalBytes = rows.reduce((acc, r) => acc + r.file.size, 0);
  const largeBatch = rows.length >= 2000 || totalBytes >= 1024 * 1024 * 1024;
  const uploadConcurrency = largeBatch
    ? Math.min(refreshedConcurrent, 8)
    : refreshedConcurrent;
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
  const abortInFlightWork = () => {
    try {
      stopController?.abort();
    } catch {
      /* noop */
    }
  };
  const unlinkParentSignal = linkAbortSignal(parentSignal, abortInFlightWork);

  const sortedRows = [...rows].sort(
    (a, b) =>
      plotJobSortKey(a.generatedPath, resolvedIsLocListFn) -
        plotJobSortKey(b.generatedPath, resolvedIsLocListFn) ||
      a.generatedPath.localeCompare(b.generatedPath),
  );

  const plotItemBodies = [];
  const onFileUploaded = uploadConfig.onFileUploaded;
  const initByObject = new Map();
  const initCtx = {
    onNetworkWait,
    signal: stopController?.signal,
    isStopped: () => networkLost,
  };

  const throwIfInterrupted = () => {
    if (networkLost || stopController?.signal?.aborted || parentSignal?.aborted) {
      const interrupted = new Error("Network interruption detected. Upload incomplete.");
      interrupted.code = "NETWORK_INTERRUPTED";
      throw interrupted;
    }
  };

  if (sortedRows.length >= RESUMABLE_INIT_BULK_MIN_FILES) {
    void prefetchResumableInits(
      sortedRows,
      destinationPrefix,
      origin,
      requestId,
      initByObject,
      initCtx,
    );
  }

  try {
    const outcomes = await mapPool(sortedRows, uploadConcurrency, async (row) => {
      throwIfInterrupted();
      const objectName = gcsUploadObjectName(row);
      try {
        const init = await resolveResumableInit(
          row,
          objectName,
          destinationPrefix,
          origin,
          requestId,
          initByObject,
          initCtx,
        );
        await uploadFileResumable(init.upload_url, row.file, {
          onProgress: (loaded) => bumpProgress(row.generatedPath, loaded),
          onNetworkWait,
          signal: stopController?.signal,
          reread: row.reread || row.file?.reread,
        });
        const gcsUri = init.gcs_uri;

        if (resolvedPlotTypeFn(objectName)) {
          const body = buildPlotPayload(objectName, gcsUri, manualCountProject, resolvedIsLocListFn);
          const extra = uploadConfig.plotItemExtra;
          if (extra && typeof extra === "object") {
            Object.assign(body, extra);
          }
          if (uploadConfig.skipPlotItems && onPlottableGcsUploaded) {
            onPlottableGcsUploaded(body);
          } else if (!uploadConfig.skipPlotItems) {
            plotItemBodies.push(body);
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
        if (networkLost || isUploadTransportFailure(e) || e?.code === "NETWORK_INTERRUPTED") {
          markNetworkLost();
          const interrupted = new Error("Network interruption detected. Upload incomplete.");
          interrupted.code = "NETWORK_INTERRUPTED";
          throw interrupted;
        }
        if (e?.name === "AbortError" || e?.code === "ERR_CANCELED") {
          throw e;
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
    return { uploaded, errorItems, failedRows, plotItems: plotItemBodies };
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

/**
 * Queue BT plot batches from GCS URIs as uploads complete (single client read per file).
 * Call `finish()` after GCS upload settles to flush the tail batch and await stats.
 */
export function startGcsPipelinedBtPlot(options = {}) {
  const {
    limits = {},
    requestId,
    destinationPrefix,
    manualCountProject = null,
    signal,
    onNetworkWait,
    onEnqueued,
    onWriting,
    onPlotChunkComplete,
    expectedPlottable = null,
  } = options;

  const pending = [];
  const flights = [];
  let enqueued = 0;
  let completed = 0;
  let inFlight = 0;
  const slots = [];
  let backfillBatch = null;
  let finishPromise = null;

  const total = Math.max(0, Number(expectedPlottable) || 0);

  const throwIfAborted = () => {
    if (!signal?.aborted) return;
    throw new DOMException("Aborted", "AbortError");
  };

  const plotBulkMaxItems = Math.max(
    1,
    Math.floor(Number(limits.plot_bulk_max_items) || GCS_PLOT_CHUNK),
  );
  const chunkSize = Math.min(GCS_PLOT_CHUNK, plotBulkMaxItems);

  const runBatch = async (batch, { backfill = false } = {}) => {
    while (inFlight >= GCS_PLOT_IN_FLIGHT) {
      await new Promise((resolve) => slots.push(resolve));
    }
    inFlight += 1;
    try {
      throwIfAborted();
      const { settleBulkPlotItems } = await import("../api/upload.js");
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
      if (total > 0) {
        onWriting?.(Math.round((completed / total) * 100));
      }
      return part;
    } finally {
      inFlight -= 1;
      slots.shift()?.();
    }
  };

  const flush = (batch, { backfill = false } = {}) => {
    if (!batch.length) return;
    if (backfill) {
      backfillBatch = batch;
      return;
    }
    flights.push(runBatch(batch, { backfill: false }));
  };

  const enqueue = (item) => {
    if (!item?.object_name || !item?.gcs_uri) return;
    pending.push(item);
    enqueued += 1;
    if (total > 0) {
      onEnqueued?.(Math.round((enqueued / total) * 100));
    }
    if (pending.length >= chunkSize) {
      flush(pending.splice(0, chunkSize), { backfill: total > 0 && enqueued >= total });
    }
  };

  const finish = async () => {
    if (finishPromise) return finishPromise;
    finishPromise = (async () => {
      if (pending.length) {
        flush(pending.splice(0), { backfill: true });
      }
      const parts = await Promise.all(flights);
      if (backfillBatch) {
        parts.push(await runBatch(backfillBatch, { backfill: true }));
      }
      if (!parts.length) {
        return emptyBtPlotStats();
      }
      return parts.reduce((acc, part) => mergeBtPlotStats(acc, part), emptyBtPlotStats());
    })();
    return finishPromise;
  };

  return { enqueue, finish };
}

export function newRequestId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `cid-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
