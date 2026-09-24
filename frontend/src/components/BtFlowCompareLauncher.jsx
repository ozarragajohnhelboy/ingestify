import { useCallback, useEffect, useState } from "react";
import { fetchProjectLocations } from "../api/ops.js";
import { writeBtProjectLocationsCache } from "../lib/btDataVisualLoad.js";
import { hasLocationsListStreetData, hasKmzPinCoords } from "../lib/flowCompareCore.js";
import { openBtFlowCompareStandaloneTab, prefetchBtAllFlowSession } from "../lib/btFlowCompareLaunch.js";
import { readBtAllFlowFilesCache, writeBtAllFlowFilesCache } from "../lib/btDataVisualLoad.js";
import { BtLocationsListUploadModal } from "./BtLocationsListUploadModal.jsx";

/**
 * "All Flow" entry point.
 * The button is shown immediately on Analytics (no wait for file load / readiness).
 * Click opens a new tab synchronously (window.open before any await) so popup
 * blockers do not swallow it. Loading happens on that tab.
 * If we already know the project has no KMZ / Locations List, show the upload
 * modal instead.
 */
export function BtFlowCompareLauncher({ projectId, files, theme, d }) {
  const [allFlowReady, setAllFlowReady] = useState(null); // null = unknown
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const refreshAllFlowReadiness = useCallback(async () => {
    if (!projectId) {
      setAllFlowReady(null);
      return;
    }
    try {
      const payload = await fetchProjectLocations(projectId);
      const locations = payload?.locations;
      if (locations?.length) writeBtProjectLocationsCache(projectId, payload);
      setAllFlowReady(
        hasKmzPinCoords(locations) || hasLocationsListStreetData(locations),
      );
    } catch {
      setAllFlowReady(null);
    }
  }, [projectId]);

  useEffect(() => {
    refreshAllFlowReadiness();
  }, [refreshAllFlowReadiness]);

  useEffect(() => {
    if (!projectId) return;
    prefetchBtAllFlowSession(projectId, files);
  }, [projectId, files]);

  useEffect(() => {
    void import("./BtFlowCompare.jsx");
  }, []);

  const openAllFlow = useCallback(() => {
    const cached = readBtAllFlowFilesCache(projectId);
    const handoffFiles = cached?.length ? cached : files;
    if (handoffFiles.length) writeBtAllFlowFilesCache(projectId, handoffFiles);
    // Synchronous — must not await before window.open (popup blockers).
    openBtFlowCompareStandaloneTab({
      projectId,
      files: handoffFiles,
      loadAllLocations: true,
    });
  }, [projectId, files]);

  const onClick = useCallback(() => {
    // Keep this path synchronous so window.open is not blocked.
    // Unknown / still checking → open the tab; it loads files and layout itself.
    if (allFlowReady === false) {
      setUploadModalOpen(true);
      return;
    }
    openAllFlow();
  }, [allFlowReady, openAllFlow]);

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        title="Open All Flow for the whole project in a new tab"
        className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
          d
            ? "border-violet-700/60 text-violet-300 hover:bg-violet-950/40"
            : "border-violet-300 text-violet-700 hover:bg-violet-50"
        }`}
      >
        All Flow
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
