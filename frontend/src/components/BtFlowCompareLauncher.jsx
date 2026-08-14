import { useCallback, useEffect, useState } from "react";
import { fetchProjectLocations } from "../api/ops.js";
import { hasLocationsListStreetData } from "../lib/flowCompareCore.js";
import { openBtFlowCompareStandaloneTab } from "../lib/btFlowCompareLaunch.js";
import { BtLocationsListUploadModal } from "./BtLocationsListUploadModal.jsx";

/**
 * "All Flow" entry point.
 * - Locations List already plotted → open a new tab immediately (sync window.open
 *   to avoid popup blockers). The new tab fetches full-project BT series itself.
 * - No Locations List yet → upload modal first, then same sync open.
 */
export function BtFlowCompareLauncher({ projectId, files, theme, d }) {
  const [hasLocationsList, setHasLocationsList] = useState(null); // null = unknown/loading
  const [checking, setChecking] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const refreshLocationsListStatus = useCallback(async () => {
    if (!projectId) {
      setHasLocationsList(null);
      return;
    }
    setChecking(true);
    try {
      const payload = await fetchProjectLocations(projectId);
      setHasLocationsList(hasLocationsListStreetData(payload?.locations));
    } catch {
      setHasLocationsList(null);
    } finally {
      setChecking(false);
    }
  }, [projectId]);

  useEffect(() => {
    refreshLocationsListStatus();
  }, [refreshLocationsListStatus]);

  const openAllFlow = useCallback(() => {
    // Synchronous — must not await before window.open (popup blockers).
    openBtFlowCompareStandaloneTab({
      projectId,
      files,
      loadAllLocations: true,
    });
  }, [projectId, files]);

  const onClick = useCallback(() => {
    // Keep this path synchronous so window.open is not blocked.
    // Status is usually already known from the mount-time refresh.
    if (hasLocationsList == null) {
      refreshLocationsListStatus();
      return;
    }
    if (hasLocationsList) {
      openAllFlow();
    } else {
      setUploadModalOpen(true);
    }
  }, [hasLocationsList, openAllFlow, refreshLocationsListStatus]);

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        disabled={checking}
        title="Open All Flow for the whole project in a new tab"
        className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
          checking
            ? theme.btnDisabled
            : d
              ? "border-violet-700/60 text-violet-300 hover:bg-violet-950/40"
              : "border-violet-300 text-violet-700 hover:bg-violet-50"
        }`}
      >
        {checking ? "All Flow…" : "All Flow"}
      </button>

      {uploadModalOpen ? (
        <BtLocationsListUploadModal
          projectId={projectId}
          files={files}
          onClose={() => {
            setUploadModalOpen(false);
            refreshLocationsListStatus();
          }}
          theme={theme}
          d={d}
        />
      ) : null}
    </>
  );
}
