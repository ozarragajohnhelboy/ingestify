import { useCallback, useRef, useState } from "react";
import { fetchProjectLocations } from "../api/ops.js";
import { fetchUploadLimits, settleBulkPlotItems } from "../api/upload.js";
import { executeResumableUpload, newRequestId } from "../lib/executeResumableUpload.js";
import { hasKmzPinCoords } from "../lib/flowCompareCore.js";
import {
  buildBtDestinationPrefix,
  dbPlotType,
  isBtKmzPath,
  parseProjectInput,
} from "../lib/uploadClassification.js";
import { openBtFlowCompareStandaloneTab, validateKmzPick } from "../lib/btFlowCompareLaunch.js";

function KmzPickError({ error, errorKind, fileProject, expectedProjectId, theme, d }) {
  if (!error) return null;

  const isMismatch = errorKind === "project_mismatch";
  const title = isMismatch
    ? "Wrong project ID"
    : errorKind === "missing_project"
      ? "Project ID missing from file name"
      : "Invalid KMZ file";

  return (
    <div
      role="alert"
      className={`rounded-xl border px-3.5 py-3 ${
        d
          ? "border-amber-700/50 bg-amber-950/35 text-amber-100"
          : "border-amber-300 bg-amber-50 text-amber-950"
      }`}
    >
      <div className="flex gap-3">
        <div
          className={`mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-sm font-bold ${
            d ? "bg-amber-500/20 text-amber-300" : "bg-amber-200 text-amber-800"
          }`}
          aria-hidden
        >
          !
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-sm font-semibold leading-snug">{title}</p>
          <p className={`text-xs leading-relaxed ${d ? "text-amber-200/90" : "text-amber-900/80"}`}>
            {error}
          </p>
          {isMismatch ? (
            <div className="grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-2">
              <div
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                  d ? "border-amber-700/40 bg-black/20" : "border-amber-200 bg-white/70"
                }`}
              >
                <span className={d ? "text-amber-300/80" : "text-amber-700"}>File project</span>
                <div className={`mt-0.5 font-mono font-semibold ${theme.text}`}>{fileProject}</div>
              </div>
              <div
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                  d ? "border-emerald-700/40 bg-emerald-950/30" : "border-emerald-200 bg-emerald-50"
                }`}
              >
                <span className={d ? "text-emerald-300/80" : "text-emerald-700"}>Required</span>
                <div className={`mt-0.5 font-mono font-semibold ${theme.text}`}>{expectedProjectId}</div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * KMZ upload form (no backdrop). Use inside All Flow modals or standalone.
 */
export function KmzUploadPanel({ projectId, files, onClose, onBack, theme, d }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [plotted, setPlotted] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepthRef = useRef(0);
  const inputRef = useRef(null);

  const applyPick = useCallback(
    (picked) => {
      setPlotted(false);
      const result = validateKmzPick(picked, projectId);
      if (result.error) {
        setFile(null);
        setError(result);
        return;
      }
      setError(null);
      setFile(result.file);
    },
    [projectId],
  );

  const onPickFile = useCallback(
    (event) => {
      const picked = event.target.files?.[0] || null;
      applyPick(picked);
      event.target.value = "";
    },
    [applyPick],
  );

  const onDragEnter = useCallback((event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setDragging(true);
  }, []);

  const onDragLeave = useCallback((event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  }, []);

  const onDragOver = useCallback((event) => {
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const onDrop = useCallback(
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = 0;
      setDragging(false);
      if (busy) return;
      const dropped = event.dataTransfer?.files?.[0] || null;
      applyPick(dropped);
    },
    [applyPick, busy],
  );

  const onUpload = useCallback(async () => {
    if (!file || busy) return;
    const recheck = validateKmzPick(file, projectId);
    if (recheck.error || !recheck.file) {
      setFile(null);
      setError(recheck.error ? recheck : { error: "File rejected.", errorKind: "not_kmz" });
      return;
    }
    const projectPathSegments = parseProjectInput(String(projectId || "").trim());
    const destinationPrefix = buildBtDestinationPrefix(projectPathSegments);
    if (!destinationPrefix) {
      setError({
        error: `Could not resolve a GCS destination for project "${projectId}".`,
        errorKind: "not_kmz",
      });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const requestId = newRequestId();
      const limits = await fetchUploadLimits(requestId);
      const row = { file, generatedPath: file.name, relativePath: file.name };
      const { errorItems, plotItems } = await executeResumableUpload(
        [row],
        limits,
        requestId,
        destinationPrefix,
        () => {},
        projectId,
        // Reuse Locations-List hook to inject plot_project_code for this single-file KMZ upload.
        { plotTypeFn: dbPlotType, isLocationsListFn: isBtKmzPath },
      );
      if (errorItems.length) {
        setError({
          error: errorItems[0]?.summary || "Failed to upload the KMZ file.",
          errorKind: "not_kmz",
        });
        return;
      }
      if (!plotItems.length) {
        setError({
          error: "That file was not recognized as a plottable KMZ/KML map.",
          errorKind: "not_kmz",
        });
        return;
      }
      const plotResult = await settleBulkPlotItems(plotItems, destinationPrefix, projectId, requestId);
      if (!plotResult.plotted) {
        setError({
          error: plotResult.failures?.[0]?.reason || "The KMZ could not be plotted to the database.",
          errorKind: "not_kmz",
        });
        return;
      }
      const payload = await fetchProjectLocations(projectId);
      if (!hasKmzPinCoords(payload?.locations)) {
        setError({
          error:
            "The file uploaded, but no TMC pin coordinates were found for this project. Check that the KMZ has TMC-### placemarks.",
          errorKind: "not_kmz",
        });
        return;
      }
      setPlotted(true);
    } catch (err) {
      setError({
        error: err?.response?.data?.detail || err?.message || "Failed to upload and plot the KMZ.",
        errorKind: "not_kmz",
      });
    } finally {
      setBusy(false);
    }
  }, [file, busy, projectId]);

  const onOpenAllFlow = useCallback(() => {
    openBtFlowCompareStandaloneTab({
      projectId,
      files,
      loadAllLocations: true,
    });
    onClose?.();
  }, [projectId, files, onClose]);

  const btnGhost = `border ${d ? "border-[#1e3052] text-slate-200 hover:bg-[#0a1525]/60" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`;
  const dropTone = dragging
    ? d
      ? "border-violet-500 bg-violet-950/30"
      : "border-violet-400 bg-violet-50"
    : error
      ? d
        ? "border-amber-600/70 hover:border-amber-500"
        : "border-amber-400 hover:border-amber-500"
      : d
        ? "border-[#1e3052] hover:border-violet-500/60"
        : "border-slate-300 hover:border-violet-400";

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className={`text-base font-bold ${theme.text}`}>Add a KMZ map for All Flow</h3>
          <p className={`mt-1 text-xs ${theme.textSub}`}>
            Project <span className="font-mono">{projectId}</span> has no saved TMC pin coordinates
            yet. Upload the project KMZ (TMC placemarks) to enable All Flow.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={`shrink-0 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${btnGhost}`}
        >
          Close
        </button>
      </div>

      {!plotted ? (
        <div className="mt-4 space-y-3">
          <div
              role="button"
              tabIndex={0}
              onClick={() => !busy && inputRef.current?.click()}
              onKeyDown={(event) => {
                if (busy) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragEnter={onDragEnter}
              onDragLeave={onDragLeave}
              onDragOver={onDragOver}
              onDrop={onDrop}
              className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors ${dropTone}`}
            >
              <span className={`text-sm font-semibold ${theme.text}`}>
                {file ? file.name : "Drop KMZ here, or click to browse"}
              </span>
              <span className={`text-xs ${theme.textSub}`}>
                .kmz / .kml · same project ID required — {projectId}
              </span>
              <input
                ref={inputRef}
                type="file"
                accept=".kmz,.kml,application/vnd.google-earth.kmz,application/vnd.google-earth.kml+xml"
                className="hidden"
                onChange={onPickFile}
                disabled={busy}
              />
            </div>

            <KmzPickError
              error={error?.error}
              errorKind={error?.errorKind}
              fileProject={error?.fileProject}
              expectedProjectId={error?.expectedProjectId || projectId}
              theme={theme}
              d={d}
            />

          <button
            type="button"
            onClick={onUpload}
            disabled={!file || busy}
            className={`w-full rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors ${
              !file || busy ? theme.btnDisabled : theme.btn
            }`}
          >
            {busy ? "Uploading & plotting…" : "Upload & Plot"}
          </button>

          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              disabled={busy}
              className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${btnGhost} ${
                busy ? "cursor-not-allowed opacity-50" : ""
              }`}
            >
              Back to location list upload
            </button>
          ) : null}
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <div className={`rounded-lg border px-3 py-2 text-xs ${theme.success}`}>
            KMZ plotted successfully. All Flow is ready.
          </div>
          <button
            type="button"
            onClick={onOpenAllFlow}
            className={`w-full rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors ${theme.btn}`}
          >
            Open All Flow
          </button>
        </div>
      )}
    </>
  );
}

/**
 * Standalone KMZ upload modal with backdrop.
 */
export function BtKmzUploadModal({ projectId, files, onClose, theme, d }) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-hidden p-4 sm:p-6"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)" }}
    >
      <div className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl ${theme.card}`}>
        <KmzUploadPanel
          projectId={projectId}
          files={files}
          onClose={onClose}
          theme={theme}
          d={d}
        />
      </div>
    </div>
  );
}
