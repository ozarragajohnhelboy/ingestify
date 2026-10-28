import { fetchDataVisual } from "../api/upload.js";
import {
  btMixedFolderPickRequiresFlowedCsvLayout,
  filterBtPlottableCsvUploads,
  isBtManualCountPlottableCsvPath,
} from "./uploadClassification.js";
import { attachCountDates } from "./uploadDayScope.js";

/** Backend accepts up to 60 object_names per /upload/data-visual request. */
export const DATA_VISUAL_BATCH_SIZE = 60;

/** Parallel in-flight batch requests (DB/API load vs latency tradeoff). */
export const DATA_VISUAL_BATCH_CONCURRENCY = 3;

const ALL_FLOW_CACHE_PREFIX = "bt-all-flow-files:";
const ALL_FLOW_STATE_CACHE_PREFIX = "bt-all-flow-state:";
/** localStorage — shared across All Flow standalone tab (sessionStorage is tab-isolated). */
const PROJECT_LOCATIONS_CACHE_PREFIX = "bt-project-locations:";
const ALL_FLOW_CACHE_TTL_MS = 30 * 60 * 1000;

function readAllFlowLocalCache(key, { stateKey = false } = {}) {
  try {
    let raw = localStorage.getItem(key);
    if (!raw) {
      raw = sessionStorage.getItem(key);
      if (raw) {
        try {
          localStorage.setItem(key, raw);
          sessionStorage.removeItem(key);
        } catch {
          /* keep session copy if quota blocks migrate */
        }
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - (parsed.storedAt || 0) > ALL_FLOW_CACHE_TTL_MS) {
      try {
        localStorage.removeItem(key);
        sessionStorage.removeItem(key);
      } catch {
        /* ignore */
      }
      return null;
    }
    if (stateKey) {
      if (!parsed?.state || typeof parsed.state !== "object") return null;
      return parsed.state;
    }
    if (!parsed || !Array.isArray(parsed.files)) return null;
    if (Array.isArray(parsed.countDates) && !parsed.countDates.length) {
      parsed.files.countDates = parsed.countDates;
      return parsed.files;
    }
    return attachCountDates(parsed.files, parsed.countDates);
  } catch {
    return null;
  }
}

function writeAllFlowLocalCache(key, body) {
  try {
    localStorage.setItem(key, JSON.stringify(body));
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  } catch {
    /* ignore quota */
  }
}

export function normalizeDataVisualObjectName(name) {
  return String(name || "").replace(/\\/g, "/").replace(/^\/+/, "").trim().toLowerCase();
}

export function buildDataVisualStubFiles(uploadedList) {
  const list = Array.isArray(uploadedList) ? uploadedList : [];
  return list
    .map((item) => {
      const object_name = String(item?.filename || item?.object_name || "").trim();
      if (!object_name) return null;
      const file_name = object_name.replace(/\\/g, "/").split("/").pop() || object_name;
      return {
        object_name,
        file_name,
        movements: [],
        intervals: [],
        series: {},
        _stub: true,
      };
    })
    .filter(Boolean);
}

function dataVisualFileRank(file) {
  if (dataVisualFileHasSeries(file)) return 3;
  if (file?.trans_id) return 2;
  if (file?._stub) return 1;
  return 2;
}

/** One row per object_name — stubs are replaced when series/trans_id arrive. */
export function mergeDataVisualFileRows(existing, incoming) {
  const byObject = new Map();
  const upsert = (file) => {
    const key = normalizeDataVisualObjectName(file?.object_name);
    if (!key) return;
    const prev = byObject.get(key);
    if (!prev || dataVisualFileRank(file) >= dataVisualFileRank(prev)) {
      const merged = { ...prev, ...file, object_name: file.object_name || prev?.object_name };
      // Series rows often arrive with created_at null. Dropping the catalog
      // time makes an older misspelling look newer than its corrected re-upload.
      if (!merged.created_at && prev?.created_at) merged.created_at = prev.created_at;
      delete merged._stub;
      merged._stub = !dataVisualFileHasSeries(merged);
      byObject.set(key, merged);
    }
  };
  for (const file of existing || []) upsert(file);
  for (const file of incoming || []) upsert(file);
  return attachCountDates(
    [...byObject.values()],
    incoming?.countDates || existing?.countDates,
  );
}

export function filterDataVisualFilesToAllowlist(files, allowlist) {
  if (!allowlist?.size) return mergeDataVisualFileRows([], files || []);
  return mergeDataVisualFileRows(
    [],
    (files || []).filter((file) =>
      allowlist.has(normalizeDataVisualObjectName(file?.object_name)),
    ),
  );
}

/**
 * Keep data-visual rows that match BT plottable manual-count scope (folder CSV/… or File(s) pick basenames).
 * @param {object[]} files API / stub file rows with object_name or file_name
 */
function dataVisualObjectPath(file) {
  return String(file?.object_name || file?.file_name || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .trim();
}

export function filterBtPlottableDataVisualFiles(files) {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) return [];
  const uploadItems = list
    .map((file) => ({ file, filename: dataVisualObjectPath(file) }))
    .filter((row) => row.filename);
  const paths = uploadItems.map((row) => row.filename);
  const scopeOptions = {
    selectionPaths: paths,
    mixedFolderRequiresFlowedCsvLayout: btMixedFolderPickRequiresFlowedCsvLayout(
      uploadItems
        .filter((row) => isBtManualCountPlottableCsvPath(row.filename))
        .map((row) => ({ relativePath: row.filename })),
    ),
  };
  const allowed = new Set(
    filterBtPlottableCsvUploads(
      uploadItems.map((row) => ({ filename: row.filename })),
      scopeOptions,
    ).map((row) => normalizeDataVisualObjectName(row.filename)),
  );
  return uploadItems
    .filter((row) => allowed.has(normalizeDataVisualObjectName(row.filename)))
    .map((row) => row.file);
}

export function dataVisualFileHasSeries(file) {
  if (!file || file._stub) return false;
  const series = file.series;
  return Boolean(series && typeof series === "object" && Object.keys(series).length > 0);
}

/** True when at least one plottable upload file has chart series (not the empty Analytics state). */
export function btDataVisualHasChartData(result) {
  const files = filterBtPlottableDataVisualFiles(result?.files || []);
  return files.some(dataVisualFileHasSeries);
}

/** Metadata-only row for All Flow localStorage. Keeps interval labels so From/To can reopen without the series payload. */
export function stripAllFlowFileForCache(file) {
  const object_name = String(file?.object_name || file?.filename || "").trim();
  if (!object_name) return null;
  const file_name =
    String(file?.file_name || "").trim() || object_name.replace(/\\/g, "/").split("/").pop() || object_name;
  const row = {
    object_name,
    file_name,
    movements: Array.isArray(file?.movements) ? file.movements : [],
    intervals: Array.isArray(file?.intervals) ? file.intervals : [],
    series: {},
    _stub: true,
  };
  if (file?.trans_id) row.trans_id = String(file.trans_id);
  if (file?.created_at) row.created_at = file.created_at;
  return row;
}

export function stripAllFlowFilesForCache(files) {
  const list = Array.isArray(files) ? files : [];
  return list.map(stripAllFlowFileForCache).filter(Boolean);
}

export function allFlowFilesCacheHasSeries(files) {
  return (Array.isArray(files) ? files : []).some(dataVisualFileHasSeries);
}

export function allFlowFilesCacheHasCatalog(files) {
  return (Array.isArray(files) ? files : []).some((f) => String(f?.object_name || "").trim());
}

/** Batch-load chart series for explorer / All Flow catalog stubs. */
export function startBtCatalogSeriesHydration({
  catalogFiles,
  projectCode,
  destinationPrefix,
  genRef,
  requestIdPrefix = "bt-hydrate",
  onProgress,
  onBatch,
  batchSize = DATA_VISUAL_BATCH_SIZE,
  concurrency = DATA_VISUAL_BATCH_CONCURRENCY,
}) {
  const catalog = Array.isArray(catalogFiles) ? catalogFiles : [];
  const project_code = String(projectCode || "").trim();
  const prefix = String(destinationPrefix || "").trim();
  const objectNames = [
    ...new Set(catalog.map((f) => String(f?.object_name || "").trim()).filter(Boolean)),
  ];
  const missing = objectNamesMissingSeries(catalog, objectNames);
  if (!missing.length || !prefix || !project_code) {
    return { promise: Promise.resolve(catalog), gen: genRef?.current ?? 0 };
  }

  const gen = ++genRef.current;
  let merged = catalog;
  const transIdsByObjectName = {};
  for (const file of catalog) {
    if (file?.object_name && file?.trans_id) {
      transIdsByObjectName[file.object_name] = file.trans_id;
    }
  }

  const promise = fetchDataVisualInBatches({
    gen,
    dataVisualGenRef: genRef,
    projectCode: project_code,
    destinationPrefix: prefix,
    objectNames: missing,
    transIdsByObjectName,
    requestId: `${requestIdPrefix}-${gen}`,
    onProgress,
    batchSize,
    concurrency,
    onBatch: (data) => {
      merged = mergeDataVisualFileRows(merged, data?.files || []);
      onBatch?.(merged);
    },
  }).then(() => merged);

  return { promise, gen };
}

export function objectNamesMissingSeries(stubOrFullFiles, objectNames) {
  const names = Array.isArray(objectNames) ? objectNames : [];
  const byObject = new Map();
  for (const file of stubOrFullFiles || []) {
    if (file?.object_name) byObject.set(file.object_name, file);
  }
  return names.filter((name) => !dataVisualFileHasSeries(byObject.get(name)));
}

/**
 * Catalog rows with already-loaded series carried over from `current`, so a
 * catalog refresh (stubs only) never blanks counts that are on screen. A row
 * whose trans_id changed is a re-upload and keeps the fresh catalog stub.
 */
export function keepHydratedSeries(current, catalog) {
  const hydrated = new Map();
  for (const file of current || []) {
    if (!dataVisualFileHasSeries(file)) continue;
    const key = normalizeDataVisualObjectName(file.object_name);
    if (key) hydrated.set(key, file);
  }
  const next = (catalog || []).map((file) => {
    if (dataVisualFileHasSeries(file)) return file;
    const prev = hydrated.get(normalizeDataVisualObjectName(file?.object_name));
    if (!prev) return file;
    if (file?.trans_id && prev.trans_id && String(file.trans_id) !== String(prev.trans_id)) {
      return file;
    }
    return prev;
  });
  if (Array.isArray(catalog?.countDates)) next.countDates = catalog.countDates;
  else if (Array.isArray(current?.countDates)) next.countDates = current.countDates;
  return attachCountDates(next, next.countDates);
}

export function sameFileRows(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((file, i) => file === b[i]);
}

/**
 * Fetch chart payloads in parallel batches; invokes onBatch as each completes.
 */
export async function fetchDataVisualInBatches({
  gen,
  dataVisualGenRef,
  projectCode,
  destinationPrefix,
  objectNames,
  transIdsByObjectName = null,
  requestId,
  onBatch,
  onProgress,
  batchSize = DATA_VISUAL_BATCH_SIZE,
  concurrency = DATA_VISUAL_BATCH_CONCURRENCY,
}) {
  const names = Array.isArray(objectNames) ? objectNames.filter(Boolean) : [];
  if (!names.length) return null;

  const batches = [];
  for (let offset = 0; offset < names.length; offset += batchSize) {
    batches.push(names.slice(offset, offset + batchSize));
  }
  const totalNames = names.length;
  const totalBatches = batches.length;
  let completedBatches = 0;
  let lastPayload = null;

  onProgress?.({ percent: 0, loaded: 0, total: totalNames });

  const runOneBatch = async (batch) => {
    if (gen !== dataVisualGenRef.current) return;
    const payload = {
      project_code: projectCode,
      destination_prefix: destinationPrefix,
      object_names: batch,
    };
    if (transIdsByObjectName) {
      const batchTransIds = {};
      for (const name of batch) {
        if (transIdsByObjectName[name]) batchTransIds[name] = transIdsByObjectName[name];
      }
      if (Object.keys(batchTransIds).length) {
        payload.trans_ids_by_object_name = batchTransIds;
      }
    }
    const data = await fetchDataVisual(payload, requestId);
    lastPayload = data;
    onBatch?.(data, batch);
    completedBatches += 1;
    const loaded = Math.min(totalNames, completedBatches * batchSize);
    onProgress?.({
      percent: Math.min(99, Math.round((completedBatches / totalBatches) * 100)),
      loaded,
      total: totalNames,
    });
  };

  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, batches.length) }, async () => {
    while (cursor < batches.length) {
      if (gen !== dataVisualGenRef.current) return;
      const index = cursor;
      cursor += 1;
      await runOneBatch(batches[index]);
    }
  });
  await Promise.all(workers);

  onProgress?.({ percent: 100, loaded: totalNames, total: totalNames });
  return lastPayload;
}

export function readBtAllFlowFilesCache(projectId) {
  const pid = String(projectId || "").trim();
  if (!pid) return null;
  return readAllFlowLocalCache(`${ALL_FLOW_CACHE_PREFIX}${pid}`);
}

export function writeBtAllFlowFilesCache(projectId, files) {
  const pid = String(projectId || "").trim();
  if (!pid || !Array.isArray(files) || !files.length) return;
  const stripped = stripAllFlowFilesForCache(files);
  if (!stripped.length) return;
  const body = { storedAt: Date.now(), files: stripped };
  if (Array.isArray(files.countDates)) body.countDates = files.countDates;
  writeAllFlowLocalCache(`${ALL_FLOW_CACHE_PREFIX}${pid}`, body);
}

export function readBtAllFlowStateCache(projectId) {
  const pid = String(projectId || "").trim();
  if (!pid) return null;
  return readAllFlowLocalCache(`${ALL_FLOW_STATE_CACHE_PREFIX}${pid}`, { stateKey: true });
}

export function writeBtAllFlowStateCache(projectId, state) {
  const pid = String(projectId || "").trim();
  if (!pid || !state || typeof state !== "object") return;
  writeAllFlowLocalCache(`${ALL_FLOW_STATE_CACHE_PREFIX}${pid}`, { storedAt: Date.now(), state });
}

export function readBtProjectLocationsCache(projectId) {
  const pid = String(projectId || "").trim();
  if (!pid) return null;
  try {
    const raw = localStorage.getItem(`${PROJECT_LOCATIONS_CACHE_PREFIX}${pid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.locations)) return null;
    if (Date.now() - (parsed.storedAt || 0) > ALL_FLOW_CACHE_TTL_MS) {
      localStorage.removeItem(`${PROJECT_LOCATIONS_CACHE_PREFIX}${pid}`);
      return null;
    }
    return {
      project_id: parsed.project_id || pid,
      locations: parsed.locations,
    };
  } catch {
    return null;
  }
}

export function writeBtProjectLocationsCache(projectId, payload) {
  const pid = String(projectId || "").trim();
  const locations = Array.isArray(payload?.locations) ? payload.locations : null;
  if (!pid || !locations?.length) return;
  try {
    localStorage.setItem(
      `${PROJECT_LOCATIONS_CACHE_PREFIX}${pid}`,
      JSON.stringify({
        storedAt: Date.now(),
        project_id: payload?.project_id || pid,
        locations,
      }),
    );
  } catch {
    /* ignore quota */
  }
}
