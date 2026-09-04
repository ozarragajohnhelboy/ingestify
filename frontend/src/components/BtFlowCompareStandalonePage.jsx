import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { loadBtAllFlowFiles } from "../lib/btFlowCompareLaunch.js";
import { Spinner } from "./icons.jsx";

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
  const [resolvedFiles, setResolvedFiles] = useState(() =>
    loadAllLocations ? [] : fallbackFiles,
  );
  const [loading, setLoading] = useState(() => Boolean(loadAllLocations));
  const [error, setError] = useState("");
  const refreshInFlightRef = useRef(false);
  const lastRefreshAtRef = useRef(0);

  useEffect(() => {
    document.title = projectId ? `All Flow — ${projectId}` : "All Flow";
  }, [projectId]);

  const refreshFiles = useCallback(async ({ showSpinner = false } = {}) => {
    if (!loadAllLocations) {
      setResolvedFiles(fallbackFiles);
      setLoading(false);
      setError(fallbackFiles.length ? "" : "This All Flow session has expired or could not be loaded.");
      return;
    }
    if (refreshInFlightRef.current) return;
    const now = Date.now();
    // Avoid hammering the API when focus + visibility both fire.
    if (!showSpinner && now - lastRefreshAtRef.current < 1500) return;
    refreshInFlightRef.current = true;
    lastRefreshAtRef.current = now;
    if (showSpinner) setLoading(true);
    setError("");
    try {
      const allFiles = await loadBtAllFlowFiles(projectId, fallbackFiles);
      setResolvedFiles(allFiles);
      if (!allFiles.length) {
        setError(
          "No BT files found for this project. Please reopen All Flow from the BT Analytics tab.",
        );
      }
    } finally {
      refreshInFlightRef.current = false;
      setLoading(false);
    }
  }, [projectId, loadAllLocations, fallbackFiles]);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!alive) return;
      await refreshFiles({ showSpinner: true });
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

  const btResult = useMemo(() => ({ files: resolvedFiles }), [resolvedFiles]);

  if (loading) {
    return (
      <div className={`flex min-h-screen items-center justify-center gap-2 ${theme.bg} ${theme.textSub}`}>
        <Spinner size={20} />
        <span className="text-sm">Loading All Flow for {projectId || "project"}…</span>
      </div>
    );
  }

  if (error || !resolvedFiles.length) {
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
    <Suspense
      fallback={
        <div className={`flex min-h-screen items-center justify-center gap-2 ${theme.bg} ${theme.textSub}`}>
          <Spinner size={20} />
          <span className="text-sm">Loading All Flow…</span>
        </div>
      }
    >
      <BtFlowCompareModal
        open
        onClose={() => window.close()}
        result={btResult}
        projectId={projectId}
        theme={theme}
        d={d}
        variant="page"
      />
    </Suspense>
  );
}
