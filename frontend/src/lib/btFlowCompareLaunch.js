import {
  buildBtDestinationPrefix,
  dbPlotType,
  extractProjectCodesFromFileName,
  getExtension,
  isBtKmzPath,
  isKmzFile,
  parseProjectInput,
} from "./uploadClassification.js";
import { fetchAllFlowState, fetchBtAllFlow, fetchProjectLocations } from "../api/ops.js";
import { fetchUploadLimits, settleBulkPlotItems } from "../api/upload.js";
import { executeResumableUpload, newRequestId } from "./executeResumableUpload.js";
import { startUploadConnectivityWatch } from "./connectivityProbe.js";
import { hasAtrPinCoords, hasTmcPinCoords, withAtrLocIdentity } from "./flowCompareCore.js";
import { attachCountDates } from "./uploadDayScope.js";
import { buildUploadSnapshots, filterFilesAsOfSnapshot } from "./uploadHistory.js";
import {
  allFlowFilesCacheHasSeries,
  readBtAllFlowFilesCache,
  readBtAllFlowStateCache,
  writeBtAllFlowFilesCache,
  writeBtAllFlowStateCache,
  writeBtProjectLocationsCache,
} from "./btDataVisualLoad.js";

function rejectKmzWithMultipleProjectIds(fileName, expectedProjectId = "") {
  const projectIds = extractProjectCodesFromFileName(fileName);
  if (projectIds.length < 2) return null;
  const expected = String(expectedProjectId || "").trim();
  const error = expected
    ? `This KMZ name has more than one project ID (${projectIds.join(", ")}). The current project is ${expected}.`
    : `This KMZ name has more than one project ID (${projectIds.join(", ")}).`;
  return {
    file: null,
    error,
    errorKind: "multiple_project_ids",
    projectIds,
    expectedProjectId: expected || undefined,
  };
}

/** Standalone ATR in the file name (ATR Google Map.kmz), not PATROL or similar. */
export function kmzFileNameIsAtr(fileName) {
  return /(^|[^A-Za-z])ATR([^A-Za-z]|$)/i.test(String(fileName || ""));
}

/** Standalone TMC in the file name (TMC Google Map.kmz). */
export function kmzFileNameIsTmc(fileName) {
  return /(^|[^A-Za-z])TMC([^A-Za-z]|$)/i.test(String(fileName || ""));
}

/**
 * Validate a picked/dropped KMZ/KML for the All Flow pin-source upload modal.
 * Returns { file } on success or { error, errorKind } on failure.
 * errorKind: "project_mismatch" | "missing_project" | "multiple_project_ids" | "not_kmz" | "wrong_study"
 * Pass matchProjectId: false for an overlay KMZ (confirm-only, any project ID).
 * TMC picks reject ATR-named files unless allowAtrFile is true.
 */
export function validateKmzPick(picked, expectedProjectId, options = {}) {
  if (!picked) return { file: null };
  const ext = getExtension(picked.name);
  if (!isKmzFile(picked.name, ext)) {
    return {
      file: null,
      error: 'That file is not a KMZ/KML map (expected ".kmz" or ".kml").',
      errorKind: "not_kmz",
    };
  }
  if (!options.allowAtrFile && kmzFileNameIsAtr(picked.name)) {
    return {
      file: null,
      error: "That file is an ATR KMZ. The TMC upload only accepts a TMC KMZ.",
      errorKind: "wrong_study",
    };
  }
  const multiId = rejectKmzWithMultipleProjectIds(picked.name, expectedProjectId);
  if (multiId) return multiId;
  if (options.matchProjectId === false) {
    return { file: picked };
  }
  const expected = String(expectedProjectId || "").trim().toLowerCase();
  const projectIds = extractProjectCodesFromFileName(picked.name);
  const exampleName = options.exampleFileName
    || `${expectedProjectId} TMC Google Map.kmz`;
  if (!projectIds.length) {
    return {
      file: null,
      error: `The KMZ file name must include project ID "${expectedProjectId}" (example: ${exampleName}).`,
      errorKind: "missing_project",
      fileProject: null,
      expectedProjectId,
    };
  }
  const fileProject = projectIds.find((code) => code.toLowerCase() === expected) || projectIds[0];
  if (fileProject.toLowerCase() !== expected) {
    return {
      file: null,
      error: `This KMZ is for "${fileProject}", but the current project is "${expectedProjectId}". Choose the matching file.`,
      errorKind: "project_mismatch",
      fileProject,
      expectedProjectId,
    };
  }
  return { file: picked };
}

/**
 * ATR Map-controls pick: KMZ/KML only. Do not reuse TMC filename / project-id rules.
 * Overlay ATR on a TMC study rejects TMC-named files.
 */
export function validateAtrKmzPick(picked, expectedProjectId = "") {
  if (!picked) return { file: null };
  const ext = getExtension(picked.name);
  if (!isKmzFile(picked.name, ext)) {
    return {
      file: null,
      error: 'That file is not a KMZ/KML map (expected ".kmz" or ".kml").',
      errorKind: "not_kmz",
    };
  }
  if (kmzFileNameIsTmc(picked.name)) {
    return {
      file: null,
      error: "That file is a TMC KMZ. The ATR upload only accepts an ATR KMZ.",
      errorKind: "wrong_study",
    };
  }
  return rejectKmzWithMultipleProjectIds(picked.name, expectedProjectId) || { file: picked };
}

/**
 * ATR pick in All Flow. An ATR study opened from a TRJ project only takes an ATR KMZ whose
 * file name carries that project ID. Overlay ATR on a TMC study rejects TMC-named files.
 */
export function pickAtrKmz(picked, projectId, atrStudy) {
  if (!atrStudy) return validateAtrKmzPick(picked, projectId);
  return validateKmzPick(picked, projectId, {
    exampleFileName: `${projectId} ATR Google Map.kmz`,
    allowAtrFile: true,
  });
}

/**
 * The study KMZ is uploaded at the All Flow gate. Its toolbar button stays off.
 * ATR study → ATR KMZ locked. BT study → TMC KMZ locked.
 */
export function kmzToolbarUploadLocked(atrStudy, variant) {
  return variant === "atr" ? Boolean(atrStudy) : !atrStudy;
}

/**
 * ATR study: Not now on the KMZ gate closes All Flow. The toolbar ATR upload
 * stays locked, so keeping All Flow open traps the user. The next All Flow
 * click shows the gate again.
 */
export function skipAtrStudyKmzGate(closeAllFlow) {
  if (typeof closeAllFlow === "function") closeAllFlow();
}

/** Overlay KMZ (the other study) asks the user to confirm the file. */
export function overlayKmzConfirmCopy(variant) {
  if (variant === "atr") {
    return {
      title: "Upload this ATR KMZ?",
      body: "This overlays ATR pins so you can compare TMC with ATR. Check that this is the right KMZ.",
      action: "Yes, upload",
    };
  }
  return {
    title: "Upload this TMC KMZ?",
    body: "This plots TMC pins so you can compare ATR with TMC. Check that this is the right KMZ.",
    action: "Yes, upload",
  };
}

export function kmzStatusIsMultiProjectIdFlag(status) {
  return /more than one project ID/i.test(String(status || ""));
}

export function kmzToolbarStatusClass(status, dark) {
  const text = String(status || "");
  if (kmzStatusIsMultiProjectIdFlag(text) || /only accepts an? (TMC|ATR) KMZ/i.test(text)) {
    return dark ? "text-amber-300" : "text-amber-800";
  }
  return dark ? "text-emerald-300/90" : "text-emerald-800";
}

/**
 * Upload a KMZ/KML and plot TMC placemarks into dim_loc (loc_index + lat/lng payload).
 * Pass kmzStudy: "ATR" to save midblock pins as a001 without touching TMC 001.
 * @param {File} file
 * @param {string} projectId
 * @param {{ exampleFileName?: string, plotItemExtra?: object, kmzStudy?: string }} [options]
 * @returns {Promise<{ ok: true, locations: object[] } | { ok: false, error: string }>}
 */
export async function uploadAndPlotKmz(file, projectId, options = {}) {
  const atrPlot = String(options.kmzStudy || "").toUpperCase() === "ATR";
  const recheck = atrPlot
    ? validateAtrKmzPick(file)
    : validateKmzPick(file, projectId, {
      exampleFileName: options.exampleFileName,
      matchProjectId: options.matchProjectId,
    });
  if (recheck.error || !recheck.file) {
    return { ok: false, error: recheck.error || "File rejected." };
  }
  const projectPathSegments = parseProjectInput(String(projectId || "").trim());
  const destinationPrefix = buildBtDestinationPrefix(projectPathSegments);
  if (!destinationPrefix) {
    return {
      ok: false,
      error: `Could not resolve a GCS destination for project "${projectId}".`,
    };
  }
  try {
    const requestId = newRequestId();
    const limits = await fetchUploadLimits(requestId);
    const row = { file, generatedPath: file.name, relativePath: file.name };
    const uploadSession = new AbortController();
    const stopConnectivityWatch = startUploadConnectivityWatch({
      onLost: () => {
        try {
          uploadSession.abort();
        } catch {
          /* ignore */
        }
      },
      periodicProbe: false,
    });
    try {
      const { errorItems, plotItems } = await executeResumableUpload(
        [row],
        limits,
        requestId,
        destinationPrefix,
        () => {},
        projectId,
        {
          plotTypeFn: dbPlotType,
          isLocationsListFn: isBtKmzPath,
          signal: uploadSession.signal,
          plotItemExtra: options.plotItemExtra,
        },
      );
      if (errorItems.length) {
        return {
          ok: false,
          error: errorItems[0]?.summary || "Failed to upload the KMZ file.",
        };
      }
      if (!plotItems.length) {
        return {
          ok: false,
          error: "That file was not recognized as a plottable KMZ/KML map.",
        };
      }
      const plotResult = await settleBulkPlotItems(
        plotItems,
        destinationPrefix,
        projectId,
        requestId,
        { signal: uploadSession.signal },
      );
      if (!plotResult.plotted) {
        return {
          ok: false,
          error: plotResult.failures?.[0]?.reason || "The KMZ could not be plotted to the database.",
        };
      }
    } finally {
      stopConnectivityWatch();
    }
    const payload = await fetchProjectLocations(projectId);
    const locations = withAtrLocIdentity(payload?.locations);
    if (atrPlot && !hasAtrPinCoords(locations)) {
      return {
        ok: false,
        error:
          "The file uploaded, but no ATR pin coordinates were found. Check that the KMZ has ATR-### placemarks. TMC pins were not changed.",
      };
    }
    if (!atrPlot && !hasTmcPinCoords(locations)) {
      return {
        ok: false,
        error:
          "The file uploaded, but no TMC pin coordinates were found for this project. Check that the KMZ has TMC-### placemarks.",
      };
    }
    return { ok: true, locations };
  } catch (err) {
    return {
      ok: false,
      error: err?.response?.data?.detail || err?.message || "Failed to upload and plot the KMZ.",
    };
  }
}

/** Map controls: overlay ATR pins as a001 without moving TMC. */
export async function uploadAndPlotAtrKmz(file, projectId) {
  const project = String(projectId || "").trim();
  return uploadAndPlotKmz(file, projectId, {
    exampleFileName: project ? `${project} ATR Google Map.kmz` : "ATR Google Map.kmz",
    plotItemExtra: { kmz_study: "ATR" },
    kmzStudy: "ATR",
  });
}

/**
 * Handoff for opening BT "All Flow" (Flow Compare) in its own browser tab
 * instead of an in-page modal.
 *
 * Data travels via localStorage (shared across same-origin tabs). sessionStorage
 * would also work WITHOUT the "noopener" feature on window.open, but browsers
 * start a fresh empty session when noopener is used — which is what caused the
 * "session expired" blank page. localStorage is reliable with noopener.
 *
 * Storing exactly what's on screen keeps the new tab a perfect match (WYSIWYG)
 * regardless of entry point (main BT Upload vs Data Analytics Explorer).
 */
const FLOW_COMPARE_PARAM = "btFlowCompare";
const TOKEN_PARAM = "token";
const STORAGE_PREFIX = "btFlowCompare:";
const JWT_SESSION_KEY = "bt_jwt";
/** Drop handoff payloads older than this (ms) — defensive cleanup. */
const HANDOFF_TTL_MS = 60 * 60 * 1000;

function newToken() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `fc-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function pruneExpiredHandoffs(storage) {
  try {
    const now = Date.now();
    const stale = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
      try {
        const parsed = JSON.parse(storage.getItem(key) || "");
        if (!parsed?.storedAt || now - parsed.storedAt > HANDOFF_TTL_MS) stale.push(key);
      } catch {
        stale.push(key);
      }
    }
    for (const key of stale) storage.removeItem(key);
  } catch {
    // ignore quota / private-mode errors during prune
  }
}

function readCurrentJwt() {
  try {
    return sessionStorage.getItem(JWT_SESSION_KEY) || "";
  } catch {
    return "";
  }
}

/**
 * Restore JWT into the new tab's sessionStorage so /api calls work.
 * window.open(..., "noopener") starts a fresh empty sessionStorage — without
 * this, project-locations/geocode never run and the map stays on Wellington.
 */
export function applyBtFlowCompareAuth(authToken) {
  const token = String(authToken || "").trim();
  if (!token) return false;
  try {
    if (!sessionStorage.getItem(JWT_SESSION_KEY)) {
      sessionStorage.setItem(JWT_SESSION_KEY, token);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Keep the latest GCS-append version of each logical CSV (Cars-001(11) over (10)).
 * @param {object[]} files
 */
export function latestBtAllFlowFiles(files) {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) return [];
  const snapshots = buildUploadSnapshots(list.map((f) => f.created_at));
  if (!snapshots.length) return list;
  return attachCountDates(filterFilesAsOfSnapshot(list, {
    nameOf: (f) => f.object_name || f.file_name,
    createdAtOf: (f) => f.created_at,
    snapshotEpoch: snapshots[0].epoch,
    collapseGcsAppend: true,
  }), list.countDates);
}

/**
 * Load project-wide BT series for All Flow (every loc index).
 * Independent of Analytics Explorer's location_id filter.
 * Falls back to `fallbackFiles` when the API fails or returns nothing.
 *
 * @param {string} projectId
 * @param {object[]} [fallbackFiles]
 */
/**
 * Cached GET /ops/all-flow-state — instant reopen when prefetched on Analytics.
 * @param {string} projectId
 * @param {AbortSignal | undefined} signal
 */
export async function fetchAllFlowStateCached(projectId, signal) {
  const pid = String(projectId || "").trim();
  if (!pid) return null;
  const cached = readBtAllFlowStateCache(pid);
  if (cached) {
    void fetchAllFlowState(pid)
      .then((res) => {
        if (res?.state) writeBtAllFlowStateCache(pid, res.state);
      })
      .catch(() => {});
    return { ok: true, state: cached };
  }
  const res = await fetchAllFlowState(pid, signal);
  if (res?.state) writeBtAllFlowStateCache(pid, res.state);
  return res;
}

const prefetchInFlightByProject = new Map();
const btAllFlowFetchInFlight = new Map();

/** One in-flight GET /ops/bt-all-flow per project, shared by prefetch and the All Flow tab. */
function fetchBtAllFlowShared(projectId) {
  const pid = String(projectId || "").trim();
  const existing = btAllFlowFetchInFlight.get(pid);
  if (existing) return existing;
  const job = fetchBtAllFlow(pid).finally(() => {
    if (btAllFlowFetchInFlight.get(pid) === job) btAllFlowFetchInFlight.delete(pid);
  });
  btAllFlowFetchInFlight.set(pid, job);
  return job;
}

/** Warm saved layout and locations while the user is on Analytics. Counts load in the All Flow tab. */
export function prefetchBtAllFlowSession(projectId, _fallbackFiles = []) {
  const pid = String(projectId || "").trim();
  if (!pid || prefetchInFlightByProject.has(pid)) return;
  const job = (async () => {
    await fetchAllFlowState(pid)
      .then((res) => {
        if (res?.state) writeBtAllFlowStateCache(pid, res.state);
      })
      .catch(() => {});
    await fetchProjectLocations(pid)
      .then((payload) => {
        if (payload?.locations?.length) writeBtProjectLocationsCache(pid, payload);
      })
      .catch(() => {});
  })().finally(() => {
    prefetchInFlightByProject.delete(pid);
  });
  prefetchInFlightByProject.set(pid, job);
}

export async function loadBtAllFlowFiles(
  projectId,
  fallbackFiles = [],
  { allowCache = true, backgroundRefresh = false } = {},
) {
  const fallback = latestBtAllFlowFiles(fallbackFiles);
  const pid = String(projectId || "").trim();
  if (!pid) return fallback;

  if (allowCache && !backgroundRefresh) {
    const cached = latestBtAllFlowFiles(readBtAllFlowFilesCache(pid) || []);
    if (cached.length && allFlowFilesCacheHasSeries(cached)) {
      void loadBtAllFlowFiles(projectId, fallbackFiles, {
        allowCache: false,
        backgroundRefresh: true,
      }).catch(() => {});
      return cached;
    }
  }

  try {
    const payload = await fetchBtAllFlowShared(pid);
    if (payload?.ok === false && !Array.isArray(payload?.files)) {
      return backgroundRefresh ? null : fallback;
    }
    const files = latestBtAllFlowFiles(payload?.files);
    if (Array.isArray(payload?.count_dates)) {
      files.countDates = payload.count_dates;
    }
    if (files.length) writeBtAllFlowFilesCache(pid, files);
    if (backgroundRefresh) return files.length ? files : null;
    return files.length ? files : fallback;
  } catch {
    if (backgroundRefresh) return null;
    const cached = latestBtAllFlowFiles(readBtAllFlowFilesCache(pid) || []);
    if (cached.length) return cached;
    return fallback;
  }
}

function buildBtFlowCompareHandoffPayload({ projectId, files, loadAllLocations, atrStudy = false }) {
  const loadAll = Boolean(loadAllLocations);
  return {
    projectId,
    files: loadAll ? [] : files || [],
    loadAllLocations: loadAll,
    atrStudy: Boolean(atrStudy),
    authToken: readCurrentJwt(),
    storedAt: Date.now(),
  };
}

function persistBtFlowCompareHandoff(token, payload) {
  localStorage.setItem(`${STORAGE_PREFIX}${token}`, JSON.stringify(payload));
}

/**
 * Store the current Flow Compare handoff and open the standalone page in a new tab.
 * Must stay synchronous after the user click (no await before window.open) or
 * browsers will block the popup.
 *
 * When `loadAllLocations` is true the handoff stays small (project id + JWT only);
 * the standalone tab loads the file list from `/ops/bt-all-flow`, then counts
 * in batches from `/upload/data-visual`.
 *
 * `atrStudy` opens All Flow for an ATR study: no BT files, ATR volume from the
 * finished ALG report, TMC tools off until a TMC KMZ is uploaded.
 *
 * @param {{ projectId: string; files?: object[]; loadAllLocations?: boolean; atrStudy?: boolean }} data
 * @returns {boolean}
 */
export function openBtFlowCompareStandaloneTab({
  projectId,
  files,
  loadAllLocations = false,
  atrStudy = false,
}) {
  const token = newToken();
  const loadAll = Boolean(loadAllLocations);
  try {
    pruneExpiredHandoffs(localStorage);
    persistBtFlowCompareHandoff(
      token,
      buildBtFlowCompareHandoffPayload({ projectId, files, loadAllLocations, atrStudy }),
    );
  } catch {
    if (!loadAll) {
      window.alert("Could not open All Flow in a new tab (browser storage limit reached).");
      return false;
    }
    try {
      persistBtFlowCompareHandoff(
        token,
        buildBtFlowCompareHandoffPayload({ projectId, files: [], loadAllLocations: true, atrStudy }),
      );
    } catch {
      window.alert("Could not open All Flow in a new tab (browser storage limit reached).");
      return false;
    }
  }
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set(FLOW_COMPARE_PARAM, "1");
  url.searchParams.set(TOKEN_PARAM, token);
  // noopener makes window.open() return null even when the tab opens successfully
  // — do not treat a null handle as a blocked popup.
  window.open(url.toString(), "_blank", "noopener,noreferrer");
  return true;
}

/** Parse the current URL for a standalone All Flow token. Null when not a standalone tab. */
export function readBtFlowCompareStandaloneToken(search = window.location.search) {
  const params = new URLSearchParams(search);
  if (params.get(FLOW_COMPARE_PARAM) !== "1") return null;
  return params.get(TOKEN_PARAM) || null;
}

/**
 * Consume the stored Flow Compare data for a token.
 * localStorage is one-shot (removed after first read). A copy is kept in
 * sessionStorage so the same All Flow tab can refresh / remount without losing
 * the handoff (noopener tabs start with empty sessionStorage until this runs).
 */
export function consumeBtFlowCompareStandaloneData(token) {
  if (!token) return null;
  const key = `${STORAGE_PREFIX}${token}`;
  try {
    let raw = null;
    try {
      raw = localStorage.getItem(key);
      if (raw) {
        localStorage.removeItem(key);
        try {
          sessionStorage.setItem(key, raw);
        } catch {
          // quota / private mode — localStorage handoff already consumed
        }
      }
    } catch {
      raw = null;
    }
    if (!raw) {
      try {
        raw = sessionStorage.getItem(key);
      } catch {
        return null;
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.storedAt && Date.now() - parsed.storedAt > HANDOFF_TTL_MS) {
      try {
        sessionStorage.removeItem(key);
      } catch {
        // ignore
      }
      return null;
    }
    return {
      projectId: parsed.projectId || "",
      files: Array.isArray(parsed.files) ? parsed.files : [],
      loadAllLocations: Boolean(parsed.loadAllLocations),
      atrStudy: Boolean(parsed.atrStudy),
      authToken: parsed.authToken || "",
    };
  } catch {
    return null;
  }
}

/**
 * Persist All Flow handoff and return the URL for this tab.
 * Edit data uses this when All Flow is gone: this tab becomes that project.
 */
export function allFlowStandaloneHref({
  projectId,
  files,
  loadAllLocations = true,
  atrStudy = false,
} = {}, href = window.location.href) {
  const token = newToken();
  const loadAll = Boolean(loadAllLocations);
  try {
    pruneExpiredHandoffs(localStorage);
    persistBtFlowCompareHandoff(
      token,
      buildBtFlowCompareHandoffPayload({ projectId, files, loadAllLocations: loadAll, atrStudy }),
    );
  } catch {
    persistBtFlowCompareHandoff(
      token,
      buildBtFlowCompareHandoffPayload({ projectId, files: [], loadAllLocations: true, atrStudy }),
    );
  }
  const url = new URL(href);
  url.search = "";
  url.hash = "";
  url.searchParams.set(FLOW_COMPARE_PARAM, "1");
  url.searchParams.set(TOKEN_PARAM, token);
  return url.toString();
}
