import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { loadBtAllFlowFiles } from "../lib/btFlowCompareLaunch.js";
import { fetchProjectLocationsCached } from "../api/ops.js";
import { buildBtDestinationPrefix, parseProjectInput } from "../lib/uploadClassification.js";
import {
  allFlowFilesCacheHasCatalog,
  allFlowFilesCacheHasSeries,
  readBtAllFlowFilesCache,
  startBtCatalogSeriesHydration,
} from "../lib/btDataVisualLoad.js";
import {
  allFlowLoadStageMeta,
  nextAllFlowLoadStage,
  tickAllFlowLoadPercent,
} from "../lib/allFlowLoadProgress.js";
import { AllFlowLoadProgress } from "./AllFlowLoadProgress.jsx";

const BtFlowCompareModal = lazy(() =>
  import("./BtFlowCompare.jsx").then((m) => ({ default: m.BtFlowCompareModal })),
);

function readInitialCatalog(projectId, fallbackFiles, loadAllLocations) {
  if (!loadAllLocations) return fallbackFiles;
  const cached = readBtAllFlowFilesCache(projectId);
  if (allFlowFilesCacheHasSeries(cached)) return cached;
  if (allFlowFilesCacheHasCatalog(cached)) return cached;
  if (allFlowFilesCacheHasSeries(fallbackFiles)) return fallbackFiles;
  if (allFlowFilesCacheHasCatalog(fallbackFiles)) return fallbackFiles;
  return [];
}

/**
 * Standalone "All Flow" page — opened in its own browser tab via
 * BtFlowCompareLauncher. When loadAllLocations is set, fetches the project
 * file catalog then loads chart series in batches (same pattern as Analytics).
 */
export function BtFlowCompareStandalonePage({ projectId, files, loadAllLocations = false }) {
  const [isDarkMode] = useState(true);
  const d = isDarkMode;
  const theme = useMemo(() => getUploadTheme(d), [d]);
  const fallbackFiles = useMemo(() => (Array.isArray(files) ? files : []), [files]);
  const initialCatalog = useMemo(
    () => readInitialCatalog(projectId, fallbackFiles, loadAllLocations),
    [projectId, fallbackFiles, loadAllLocations],
  );
  const initialHadCatalogRef = useRef(initialCatalog.length > 0);
  const [catalogFiles, setCatalogFiles] = useState(() =>
    loadAllLocations ? initialCatalog : fallbackFiles,
  );
  const [resolvedFiles, setResolvedFiles] = useState(() =>
    loadAllLocations ? initialCatalog : fallbackFiles,
  );
  const [error, setError] = useState("");
  const [loadStage, setLoadStage] = useState(() => {
    if (!loadAllLocations) return "layout";
    if (allFlowFilesCacheHasSeries(initialCatalog)) return "layout";
    return initialCatalog.length ? "layout" : "files";
  });
  const [percent, setPercent] = useState(() =>
    allFlowLoadStageMeta(
      !loadAllLocations || allFlowFilesCacheHasSeries(initialCatalog) || initialCatalog.length
        ? "layout"
        : "files",
    ).percent,
  );
  const refreshInFlightRef = useRef(false);
  const lastRefreshAtRef = useRef(0);
  const overlayDoneRef = useRef(false);
  const hydrateGenRef = useRef(0);
  const catalogGenRef = useRef(0);

  const setLoadStageMonotonic = useCallback((next) => {
    setLoadStage((prev) => nextAllFlowLoadStage(prev, next));
  }, []);

  const destinationPrefix = useMemo(() => {
    const pid = String(projectId || "").trim();
    if (!pid) return "";
    return buildBtDestinationPrefix(parseProjectInput(pid));
  }, [projectId]);

  useEffect(() => {
    document.title = projectId ? `All Flow — ${projectId}` : "All Flow";
  }, [projectId]);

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
    if (!loadAllLocations) {
      setResolvedFiles(fallbackFiles);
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
      await fetchProjectLocationsCached(projectId).catch(() => {});
      const allFiles = await loadBtAllFlowFiles(projectId, fallbackFiles, {
        allowCache: true,
      });
      if (catalogGen !== catalogGenRef.current) return;
      if (allFiles?.length) {
        setCatalogFiles(allFiles);
        setResolvedFiles(allFiles);
        setLoadStageMonotonic("layout");
      } else {
        setError(
          "No BT files found for this project. Search the project in Data Analytics Explorer, then open All Flow again.",
        );
        setLoadStageMonotonic("ready");
      }
    } finally {
      refreshInFlightRef.current = false;
    }
  }, [projectId, loadAllLocations, fallbackFiles, setLoadStageMonotonic]);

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
      await refreshFiles({ showSpinner: !initialHadCatalogRef.current });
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

  const catalogHydrateKey = useMemo(() => {
    if (!catalogFiles.length) return "";
    return catalogFiles
      .map((f) => f.object_name || "")
      .filter(Boolean)
      .sort()
      .join("|");
  }, [catalogFiles]);

  useEffect(() => {
    if (!loadAllLocations || !catalogFiles.length || !destinationPrefix || !catalogHydrateKey) {
      return undefined;
    }
    setResolvedFiles(catalogFiles);
    const { promise } = startBtCatalogSeriesHydration({
      catalogFiles,
      projectCode: projectId,
      destinationPrefix,
      genRef: hydrateGenRef,
      requestIdPrefix: "all-flow",
      onBatch: (merged) => {
        setResolvedFiles([...merged]);
      },
    });
    void promise.catch(() => {});
    return () => {
      hydrateGenRef.current += 1;
    };
  }, [loadAllLocations, projectId, destinationPrefix, catalogHydrateKey, catalogFiles]);

  const handleLayoutReady = useCallback(() => {
    overlayDoneRef.current = true;
    setLoadStage("ready");
    setPercent(100);
  }, []);

  const btResult = useMemo(() => ({ files: resolvedFiles }), [resolvedFiles]);
  const stageMeta = allFlowLoadStageMeta(loadStage);
  const showProgress = loadStage !== "ready" && !overlayDoneRef.current;

  if (!showProgress && (error || !resolvedFiles.length)) {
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
      {resolvedFiles.length ? (
        <Suspense fallback={null}>
          <BtFlowCompareModal
            open
            onClose={() => window.close()}
            result={btResult}
            projectId={projectId}
            theme={theme}
            d={d}
            variant="page"
            onLayoutReady={handleLayoutReady}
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
