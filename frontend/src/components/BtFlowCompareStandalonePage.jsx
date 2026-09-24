import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { loadBtAllFlowFiles } from "../lib/btFlowCompareLaunch.js";
import { fetchProjectLocationsCached } from "../api/ops.js";
import { allFlowFilesCacheHasSeries, readBtAllFlowFilesCache } from "../lib/btDataVisualLoad.js";
import {
  allFlowLoadStageMeta,
  nextAllFlowLoadStage,
  tickAllFlowLoadPercent,
} from "../lib/allFlowLoadProgress.js";
import { AllFlowLoadProgress } from "./AllFlowLoadProgress.jsx";

const BtFlowCompareModal = lazy(() =>
  import("./BtFlowCompare.jsx").then((m) => ({ default: m.BtFlowCompareModal })),
);

/**
 * Standalone "All Flow" page — opened in its own browser tab via
 * BtFlowCompareLauncher. When loadAllLocations is set, fetches the full
 * project series here (so the opener can window.open sync and avoid popup
 * blockers). Fallback files from handoff are used if the fetch fails.
 *
 * Soft-reloads project files when the tab becomes visible again so corrected
 * filenames (re-uploaded after a misspelling warning) sync into the banner
 * and Flow Type list without forcing a full close/reopen.
 */
export function BtFlowCompareStandalonePage({ projectId, files, loadAllLocations = false }) {
  const [isDarkMode] = useState(true);
  const d = isDarkMode;
  const theme = useMemo(() => getUploadTheme(d), [d]);
  const fallbackFiles = useMemo(() => (Array.isArray(files) ? files : []), [files]);
  const initialHadFilesRef = useRef(null);
  if (initialHadFilesRef.current === null) {
    if (!loadAllLocations) {
      initialHadFilesRef.current = fallbackFiles.length > 0;
    } else {
      const cached = readBtAllFlowFilesCache(projectId);
      initialHadFilesRef.current = Boolean(
        allFlowFilesCacheHasSeries(cached) || allFlowFilesCacheHasSeries(fallbackFiles),
      );
    }
  }
  const [resolvedFiles, setResolvedFiles] = useState(() => {
    if (!loadAllLocations) return fallbackFiles;
    const cached = readBtAllFlowFilesCache(projectId);
    if (allFlowFilesCacheHasSeries(cached)) return cached;
    if (allFlowFilesCacheHasSeries(fallbackFiles)) return fallbackFiles;
    return [];
  });
  const [error, setError] = useState("");
  const [loadStage, setLoadStage] = useState(() => {
    if (!loadAllLocations) return "layout";
    const cached = readBtAllFlowFilesCache(projectId);
    if (allFlowFilesCacheHasSeries(cached) || allFlowFilesCacheHasSeries(fallbackFiles)) return "layout";
    return "files";
  });
  const [percent, setPercent] = useState(() => allFlowLoadStageMeta(loadAllLocations ? "files" : "layout").percent);
  const refreshInFlightRef = useRef(false);
  const lastRefreshAtRef = useRef(0);
  const overlayDoneRef = useRef(false);

  const setLoadStageMonotonic = useCallback((next) => {
    setLoadStage((prev) => nextAllFlowLoadStage(prev, next));
  }, []);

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
    // Avoid hammering the API when focus + visibility both fire.
    if (!showSpinner && now - lastRefreshAtRef.current < 1500) return;
    refreshInFlightRef.current = true;
    lastRefreshAtRef.current = now;
    if (showSpinner && !overlayDoneRef.current) setLoadStageMonotonic("files");
    setError("");
    try {
      // Warm locations before the heavy bt-all-flow query (same DB pool).
      await fetchProjectLocationsCached(projectId).catch(() => {});
      const allFiles = await loadBtAllFlowFiles(projectId, fallbackFiles, {
        allowCache: !showSpinner,
      });
      if (allFiles?.length) setResolvedFiles(allFiles);
      if (!allFiles?.length) {
        setError(
          "No BT files found for this project. Please reopen All Flow from the BT Analytics tab.",
        );
        setLoadStageMonotonic("ready");
      } else {
        setLoadStageMonotonic("layout");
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
