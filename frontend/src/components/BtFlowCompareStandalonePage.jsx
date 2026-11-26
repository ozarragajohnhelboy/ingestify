import { lazy, Suspense, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { loadBtAllFlowFiles } from "../lib/btFlowCompareLaunch.js";
import { fetchProjectLocationsCached } from "../api/ops.js";
import { buildBtDestinationPrefix, parseProjectInput } from "../lib/uploadClassification.js";
import {
  allFlowFilesCacheHasCatalog,
  allFlowFilesCacheHasSeries,
  keepHydratedSeries,
  readBtAllFlowFilesCache,
  sameFileRows,
  startBtCatalogSeriesHydration,
} from "../lib/btDataVisualLoad.js";
import {
  allFlowLoadStageMeta,
  nextAllFlowLoadStage,
  tickAllFlowLoadPercent,
} from "../lib/allFlowLoadProgress.js";
import { ALL_FLOW_VIEW_LABELS, sanitizeAllFlowViewMode } from "../lib/allFlowViewTab.js";
import { readThemeIsDark, writeThemeIsDark } from "../lib/themePreference.js";
import { AllFlowLoadProgress } from "./AllFlowLoadProgress.jsx";

const BtFlowCompareModal = lazy(() =>
  import("./BtFlowCompare.jsx").then((m) => ({ default: m.BtFlowCompareModal })),
);

function allFlowCatalogKey(files) {
  if (!Array.isArray(files) || !files.length) return "";
  return files
    .map((file) => {
      const name = String(file?.object_name || "").trim();
      if (!name) return "";
      return `${name}#${file?.trans_id || ""}`;
    })
    .filter(Boolean)
    .sort()
    .join("|");
}

function readInitialFiles(projectId, fallbackFiles, loadAllLocations) {
  if (!loadAllLocations) return fallbackFiles;
  const cached = readBtAllFlowFilesCache(projectId);
  if (allFlowFilesCacheHasSeries(cached)) return cached;
  if (allFlowFilesCacheHasCatalog(cached)) return cached;
  if (allFlowFilesCacheHasSeries(fallbackFiles)) return fallbackFiles;
  if (allFlowFilesCacheHasCatalog(fallbackFiles)) return fallbackFiles;
  return [];
}

/**
 * Standalone "All Flow" page. The file list comes from `/ops/bt-all-flow`.
 * Counts load afterward in batches, the same way Analytics does, so a large
 * project can open before every interval row is in memory.
 */
export function BtFlowCompareStandalonePage({
  projectId,
  files,
  loadAllLocations: loadAllLocationsProp = false,
  atrStudy = false,
  initialViewMode = "",
}) {
  const [isDarkMode, setIsDarkMode] = useState(readThemeIsDark);
  const toggleTheme = useCallback(() => {
    setIsDarkMode((value) => {
      const next = !value;
      writeThemeIsDark(next);
      return next;
    });
  }, []);
  const d = isDarkMode;
  const theme = useMemo(() => getUploadTheme(d), [d]);
  // ATR study: BT data belongs to the TMC project named by the TMC KMZ, not to this project.
  const [tmcProjectId, setTmcProjectId] = useState("");
  const tmcProjectIdRef = useRef(tmcProjectId);
  tmcProjectIdRef.current = tmcProjectId;
  const loadAllLocations = loadAllLocationsProp || Boolean(tmcProjectId);
  const dataProjectId = tmcProjectId || projectId;
  const fallbackFiles = useMemo(() => (Array.isArray(files) ? files : []), [files]);
  const initialFiles = useMemo(
    () => readInitialFiles(dataProjectId, fallbackFiles, loadAllLocations),
    [dataProjectId, fallbackFiles, loadAllLocations],
  );
  const initialHadFilesRef = useRef(initialFiles.length > 0);
  const [catalogFiles, setCatalogFiles] = useState(() =>
    loadAllLocations ? initialFiles : fallbackFiles,
  );
  // The map may paint from the previous tab's cache. The misspelling banner
  // stays hidden until this tab has loaded the latest upload and its counts.
  const [vehicleClassReady, setVehicleClassReady] = useState(() => !loadAllLocations);
  const [countDatesReady, setCountDatesReady] = useState(
    () => !loadAllLocations || Array.isArray(initialFiles?.countDates),
  );
  const networkCatalogKeyRef = useRef("");
  const [resolvedFiles, setResolvedFiles] = useState(() =>
    loadAllLocations ? initialFiles : fallbackFiles,
  );
  const resolvedFilesRef = useRef(resolvedFiles);
  resolvedFilesRef.current = resolvedFiles;
  const catalogFilesRef = useRef(catalogFiles);
  catalogFilesRef.current = catalogFiles;
  const [error, setError] = useState("");
  const [loadStage, setLoadStage] = useState(() => {
    if (!loadAllLocations) return "layout";
    return initialFiles.length ? "layout" : "files";
  });
  const [percent, setPercent] = useState(() =>
    allFlowLoadStageMeta(!loadAllLocations || initialFiles.length ? "layout" : "files").percent,
  );
  const refreshInFlightRef = useRef(false);
  const lastRefreshAtRef = useRef(0);
  const overlayDoneRef = useRef(false);
  const hydrateGenRef = useRef(0);
  const catalogGenRef = useRef(0);

  const setLoadStageMonotonic = useCallback((next) => {
    setLoadStage((prev) => nextAllFlowLoadStage(prev, next));
  }, []);

  const handleTmcProjectChange = useCallback((next) => {
    const id = String(next || "").trim();
    if (tmcProjectIdRef.current === id) return;
    tmcProjectIdRef.current = id;
    setVehicleClassReady(false);
    setCountDatesReady(false);
    setTmcProjectId(id);
  }, []);

  const destinationPrefix = useMemo(() => {
    const pid = String(dataProjectId || "").trim();
    if (!pid) return "";
    return buildBtDestinationPrefix(parseProjectInput(pid));
  }, [dataProjectId]);

  useEffect(() => {
    const viewLabel = ALL_FLOW_VIEW_LABELS[sanitizeAllFlowViewMode(initialViewMode)] || "";
    if (projectId && viewLabel) {
      document.title = `All Flow — ${viewLabel} — ${projectId}`;
      return;
    }
    if (viewLabel) {
      document.title = `All Flow — ${viewLabel}`;
      return;
    }
    document.title = projectId ? `All Flow — ${projectId}` : "All Flow";
  }, [projectId, initialViewMode]);

  useEffect(() => {
    const meta = allFlowLoadStageMeta(loadStage);
    setPercent((prev) => Math.max(prev, meta.percent));
  }, [loadStage]);

  useEffect(() => {
    if (loadStage === "ready") return undefined;
    const meta = allFlowLoadStageMeta(loadStage);
    const id = window.setInterval(() => {
      setPercent((prev) => tickAllFlowLoadPercent(prev, meta.cap));
    }, 400);
    return () => window.clearInterval(id);
  }, [loadStage]);

  const refreshFiles = useCallback(async ({ showSpinner = false } = {}) => {
    if (atrStudy && !loadAllLocations) {
      // ATR study has no BT files until a TMC KMZ names a TMC project.
      setResolvedFiles([]);
      setVehicleClassReady(true);
      setCountDatesReady(true);
      setError("");
      setLoadStageMonotonic("layout");
      return;
    }
    if (!loadAllLocations) {
      setResolvedFiles(fallbackFiles);
      setVehicleClassReady(true);
      if (!fallbackFiles.length) {
        setError("This All Flow session has expired or could not be loaded.");
        setLoadStageMonotonic("ready");
        return;
      }
      setError("");
      setLoadStageMonotonic("layout");
      return;
    }
    if (refreshInFlightRef.current) return;
    const now = Date.now();
    if (!showSpinner && now - lastRefreshAtRef.current < 1500) return;
    refreshInFlightRef.current = true;
    lastRefreshAtRef.current = now;
    const catalogGen = ++catalogGenRef.current;
    if (showSpinner && !overlayDoneRef.current) setLoadStageMonotonic("files");
    setError("");
    try {
      await fetchProjectLocationsCached(dataProjectId).catch(() => {});
      const cachedHasSeries = allFlowFilesCacheHasSeries(readBtAllFlowFilesCache(dataProjectId));
      const applyFiles = (nextFiles, { authoritative = false } = {}) => {
        if (!nextFiles?.length) return false;
        const next = keepHydratedSeries(resolvedFilesRef.current, nextFiles);
        if (authoritative) networkCatalogKeyRef.current = allFlowCatalogKey(next);
        const sameRows = sameFileRows(next, resolvedFilesRef.current);
        const datesChanged = Array.isArray(next.countDates)
          && next.countDates !== resolvedFilesRef.current?.countDates;
        if (sameRows && !datesChanged) return true;
        const published = sameRows ? resolvedFilesRef.current.slice() : next;
        if (sameRows) published.countDates = next.countDates;
        setCatalogFiles(published);
        setResolvedFiles(published);
        return true;
      };
      // A series cache is the previous tab's upload. Leave it on screen for the
      // map, but do not treat it as the file list the banner may read.
      const allFiles = cachedHasSeries
        ? await loadBtAllFlowFiles(dataProjectId, fallbackFiles, { allowCache: false })
        : await loadBtAllFlowFiles(dataProjectId, fallbackFiles, { allowCache: true });
      if (catalogGen !== catalogGenRef.current) return;
      if (applyFiles(allFiles, { authoritative: true })) {
        setLoadStageMonotonic("layout");
      } else if (!cachedHasSeries) {
        setError(
          "No data found for this project.",
        );
        setLoadStageMonotonic("ready");
      }
    } finally {
      refreshInFlightRef.current = false;
      if (catalogGen === catalogGenRef.current) setCountDatesReady(true);
    }
  }, [dataProjectId, atrStudy, loadAllLocations, fallbackFiles, setLoadStageMonotonic]);

  useEffect(() => {
    void import("./BtFlowCompare.jsx");
  }, []);

  useEffect(() => {
    const pid = String(projectId || "").trim();
    if (!pid) return;
    void fetchProjectLocationsCached(pid).catch(() => {});
  }, [projectId]);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!alive) return;
      await refreshFiles({ showSpinner: !initialHadFilesRef.current });
    })();
    return () => {
      alive = false;
    };
  }, [refreshFiles]);

  useEffect(() => {
    if (!loadAllLocations) return undefined;
    const softReload = () => {
      if (document.visibilityState && document.visibilityState !== "visible") return;
      refreshFiles({ showSpinner: false });
    };
    document.addEventListener("visibilitychange", softReload);
    window.addEventListener("focus", softReload);
    return () => {
      document.removeEventListener("visibilitychange", softReload);
      window.removeEventListener("focus", softReload);
    };
  }, [loadAllLocations, refreshFiles]);

  const catalogHydrateKey = useMemo(() => allFlowCatalogKey(catalogFiles), [catalogFiles]);

  useEffect(() => {
    const files = catalogFilesRef.current;
    if (!loadAllLocations || !files.length || !catalogHydrateKey) return undefined;
    if (!destinationPrefix) {
      if (catalogHydrateKey === networkCatalogKeyRef.current) setVehicleClassReady(true);
      return undefined;
    }
    const key = catalogHydrateKey;
    let latest = null;
    let flushTimer = 0;
    let cancelled = false;
    const publishHydrated = (pending, transition) => {
      if (!pending || cancelled) return;
      const next = keepHydratedSeries(resolvedFilesRef.current, pending);
      if (sameFileRows(next, resolvedFilesRef.current)) return;
      if (transition) startTransition(() => setResolvedFiles(next));
      else setResolvedFiles(next);
    };
    const { promise, gen } = startBtCatalogSeriesHydration({
      catalogFiles: files,
      projectCode: dataProjectId,
      destinationPrefix,
      genRef: hydrateGenRef,
      requestIdPrefix: "all-flow",
      onBatch: (merged) => {
        // Painting every 8-file batch rebuilt every pin's counts and stalled
        // the map on a large project. Keep the small DB reads; redraw on a timer.
        latest = merged;
        if (flushTimer) return;
        flushTimer = window.setTimeout(() => {
          flushTimer = 0;
          publishHydrated(latest, true);
        }, 400);
      },
      // One small batch at a time. A 60-file burst was still heavy enough to
      // stall the database, flash pin counts, and come back with no From/To.
      batchSize: 8,
      concurrency: 1,
    });
    // The banner waits until this tab's own count load finishes. The last
    // publish is synchronous so the banner and the newest files land together.
    void promise.catch(() => {}).finally(() => {
      if (cancelled || hydrateGenRef.current !== gen) return;
      if (flushTimer) {
        window.clearTimeout(flushTimer);
        flushTimer = 0;
      }
      publishHydrated(latest, false);
      if (!key || key !== networkCatalogKeyRef.current) return;
      setVehicleClassReady(true);
    });
    return () => {
      cancelled = true;
      hydrateGenRef.current += 1;
      if (flushTimer) window.clearTimeout(flushTimer);
    };
  }, [loadAllLocations, dataProjectId, destinationPrefix, catalogHydrateKey]);

  const handleLayoutReady = useCallback(() => {
    overlayDoneRef.current = true;
    setLoadStage("ready");
    setPercent(100);
  }, []);

  const btResult = useMemo(() => ({ files: resolvedFiles }), [resolvedFiles]);
  const stageMeta = allFlowLoadStageMeta(loadStage);
  const showProgress = !error && loadStage !== "ready" && !overlayDoneRef.current;

  // ATR study stays open without BT files. A TMC load problem shows in the sidebar instead.
  if (!atrStudy && !showProgress && (error || !resolvedFiles.length)) {
    return (
      <div className={`flex min-h-screen w-full items-start justify-center px-4 py-10 ${theme.bg}`}>
        <div className={`w-full max-w-lg rounded-xl border px-4 py-3 text-sm ${theme.errBox}`}>
          {error ||
            "This All Flow session has expired or could not be loaded. Please reopen it from the BT Analytics tab."}
        </div>
      </div>
    );
  }

  return (
    <div className={`relative min-h-screen ${theme.bg}`}>
      {resolvedFiles.length || atrStudy ? (
        <Suspense fallback={null}>
          <BtFlowCompareModal
            open
            result={btResult}
            projectId={projectId}
            theme={theme}
            d={d}
            variant="page"
            onToggleTheme={toggleTheme}
            onLayoutReady={handleLayoutReady}
            vehicleClassReady={vehicleClassReady}
            countDatesReady={countDatesReady}
            atrStudy={atrStudy}
            onTmcDataProjectChange={atrStudy ? handleTmcProjectChange : null}
            tmcNote={atrStudy ? error : ""}
            initialViewMode={initialViewMode}
          />
        </Suspense>
      ) : null}
      {showProgress ? (
        <div className={`fixed inset-0 z-50 ${theme.bg}`}>
          <AllFlowLoadProgress
            percent={percent}
            label={stageMeta.label}
            projectId={projectId}
            theme={theme}
          />
        </div>
      ) : null}
    </div>
  );
}
