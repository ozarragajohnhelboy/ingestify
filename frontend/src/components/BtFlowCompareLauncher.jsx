import { useCallback, useEffect, useState } from "react";
import { fetchProjectLocations } from "../api/ops.js";
import { hasLocationsListStreetData } from "../lib/flowCompareCore.js";
import {
  loadBtAllFlowFiles,
  openBtFlowCompareStandaloneTab,
} from "../lib/btFlowCompareLaunch.js";
import { BtLocationsListUploadModal } from "./BtLocationsListUploadModal.jsx";

/**
 * "All Flow" entry point.
 * - Locations List already plotted (real street data in dim_loc) → fetch the
 *   full project BT series (all loc indexes), then open standalone All Flow.
 *   Intentionally ignores Analytics Explorer's location filter so pins 002+
 *   still have data when the explorer search was scoped to 001.
 * - No Locations List yet → show an upload modal first; once plotted, the
 *   modal reveals its own "Open All Flow" button (same full-project fetch).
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

  const openAllFlow = useCallback(async () => {
    setChecking(true);
    try {
      const allFiles = await loadBtAllFlowFiles(projectId, files);
      openBtFlowCompareStandaloneTab({ projectId, files: allFiles });
    } finally {
      setChecking(false);
    }
  }, [projectId, files]);

  const onClick = useCallback(async () => {
    let known = hasLocationsList;
    if (known == null) {
      setChecking(true);
      try {
        const payload = await fetchProjectLocations(projectId);
        known = hasLocationsListStreetData(payload?.locations);
        setHasLocationsList(known);
      } catch {
        known = false;
      } finally {
        setChecking(false);
      }
    }
    if (known) {
      await openAllFlow();
    } else {
      setUploadModalOpen(true);
    }
  }, [hasLocationsList, projectId, openAllFlow]);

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
