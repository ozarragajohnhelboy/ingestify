import { useCallback, useEffect, useState } from "react";
import { fetchProjectLocations } from "../api/ops.js";
import { hasLocationsListStreetData, hasKmzPinCoords } from "../lib/flowCompareCore.js";
import { openBtFlowCompareStandaloneTab } from "../lib/btFlowCompareLaunch.js";
import { BtLocationsListUploadModal } from "./BtLocationsListUploadModal.jsx";

/**
 * "All Flow" entry point.
 * - KMZ pins or Locations List already plotted → open a new tab immediately
 *   (sync window.open to avoid popup blockers). The new tab fetches full-project
 *   BT series itself.
 * - Neither yet → upload modal first (KMZ preferred), then same sync open.
 */
export function BtFlowCompareLauncher({ projectId, files, theme, d }) {
  const [allFlowReady, setAllFlowReady] = useState(null); // null = unknown/loading
  const [checking, setChecking] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const refreshAllFlowReadiness = useCallback(async () => {
    if (!projectId) {
      setAllFlowReady(null);
      return;
    }
    setChecking(true);
    try {
      const payload = await fetchProjectLocations(projectId);
      const locations = payload?.locations;
      setAllFlowReady(
        hasKmzPinCoords(locations) || hasLocationsListStreetData(locations),
      );
    } catch {
      setAllFlowReady(null);
    } finally {
      setChecking(false);
    }
  }, [projectId]);

  useEffect(() => {
    refreshAllFlowReadiness();
  }, [refreshAllFlowReadiness]);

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
    if (allFlowReady == null) {
      refreshAllFlowReadiness();
      return;
    }
    if (allFlowReady) {
      openAllFlow();
    } else {
      setUploadModalOpen(true);
    }
  }, [allFlowReady, openAllFlow, refreshAllFlowReadiness]);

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
            refreshAllFlowReadiness();
          }}
          theme={theme}
          d={d}
        />
      ) : null}
    </>
  );
}
