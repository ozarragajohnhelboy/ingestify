import { lazy, Suspense, useEffect, useMemo, useState } from "react";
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

  useEffect(() => {
    document.title = projectId ? `All Flow — ${projectId}` : "All Flow";
  }, [projectId]);

  useEffect(() => {
    if (!loadAllLocations) {
      setResolvedFiles(fallbackFiles);
      setLoading(false);
      setError(fallbackFiles.length ? "" : "This All Flow session has expired or could not be loaded.");
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setError("");
    (async () => {
      const allFiles = await loadBtAllFlowFiles(projectId, fallbackFiles);
      if (!alive) return;
      setResolvedFiles(allFiles);
      if (!allFiles.length) {
        setError(
          "No BT files found for this project. Please reopen All Flow from the BT Analytics tab.",
        );
      }
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
    // fallbackFiles only used once at open — avoid re-fetch on array identity churn
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, loadAllLocations]);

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
