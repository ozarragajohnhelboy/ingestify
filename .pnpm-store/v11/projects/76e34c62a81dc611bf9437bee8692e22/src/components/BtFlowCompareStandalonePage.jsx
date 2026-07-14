import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { Spinner } from "./icons.jsx";

const BtFlowCompareModal = lazy(() =>
  import("./BtFlowCompare.jsx").then((m) => ({ default: m.BtFlowCompareModal })),
);

/**
 * Standalone "All Flow" page — opened in its own browser tab via
 * BtFlowCompareLauncher. Reads the files/projectId handed off through
 * localStorage (see lib/btFlowCompareLaunch.js) rather than re-fetching,
 * so the tab shows exactly what was on screen when "All Flow" was clicked.
 */
export function BtFlowCompareStandalonePage({ projectId, files }) {
  const [isDarkMode] = useState(true);
  const d = isDarkMode;
  const theme = useMemo(() => getUploadTheme(d), [d]);
  const hasData = Array.isArray(files) && files.length > 0;

  useEffect(() => {
    document.title = projectId ? `All Flow — ${projectId}` : "All Flow";
  }, [projectId]);

  const btResult = useMemo(() => ({ files: files || [] }), [files]);

  if (!hasData) {
    return (
      <div className={`flex min-h-screen w-full items-start justify-center px-4 py-10 ${theme.bg}`}>
        <div className={`w-full max-w-lg rounded-xl border px-4 py-3 text-sm ${theme.errBox}`}>
          This All Flow session has expired or could not be loaded. Please reopen it from the BT
          Analytics tab.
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
