import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import TrjAnalytics from "./TrjAnalytics.jsx";
import { openBtFlowCompareStandaloneTab } from "../lib/btFlowCompareLaunch.js";

/**
 * Opens All Flow for an ATR study once an ALG report has been finished and saved.
 * All Flow asks for the ATR KMZ first, then plots the saved ALG volume on its pins
 */
export function AlgAllFlowButton({ projectId, ready, d }) {
  const project = String(projectId || "").trim();
  const enabled = Boolean(ready && project);
  return (
    <button
      type="button"
      disabled={!enabled}
      onClick={() => openBtFlowCompareStandaloneTab({ projectId: project, atrStudy: true })}
      title={enabled ? "Open All Flow with the finished ALG report" : "Finish an ALG report first"}
      className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm ${
        d
          ? "border-blue-500/50 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20"
          : "border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100"
      }`}
    >
      All Flow
    </button>
  );
}

/** Opens the full-screen Modified Report modal beside All Flow. */
export function ModifiedReportButton({
  d,
  projectId,
  locationIds,
  analyticsRows,
  validationResult,
  analyticsLoading,
  analyticsSource,
  savedAlgLocations = [],
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
          d
            ? "border-blue-500/50 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20"
            : "border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100"
        }`}
      >
        Modified Report
      </button>
      {open ? (
        <ModifiedReportModal
          d={d}
          onClose={close}
          projectId={projectId}
          locationIds={locationIds}
          analyticsRows={analyticsRows}
          validationResult={validationResult}
          analyticsLoading={analyticsLoading}
          analyticsSource={analyticsSource}
          savedAlgLocations={savedAlgLocations}
        />
      ) : null}
    </>
  );
}

function ModifiedReportModal({
  d,
  onClose,
  projectId,
  locationIds,
  analyticsRows,
  validationResult,
  analyticsLoading,
  analyticsSource,
  savedAlgLocations,
}) {
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[2000] flex h-[100dvh] w-screen items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modified-report-title"
        className={`flex h-[94dvh] w-[96vw] min-h-0 flex-col overflow-hidden rounded-2xl border shadow-2xl ${
          d
            ? "border-slate-700 bg-[#070d1a] text-slate-100"
            : "border-slate-200 bg-white text-slate-900"
        }`}
      >
        <header className={`flex shrink-0 items-center justify-between border-b px-5 py-4 ${d ? "border-slate-700" : "border-slate-200"}`}>
          <h2 id="modified-report-title" className="text-lg font-bold">Modified Report</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Modified Report"
            className={`rounded-lg border px-3 py-1.5 text-sm font-semibold transition-colors ${
              d
                ? "border-slate-600 text-slate-200 hover:bg-slate-800"
                : "border-slate-300 text-slate-700 hover:bg-slate-100"
            }`}
          >
            Close
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <TrjAnalytics
            classTablesOnly
            d={d}
            projectId={projectId}
            locationIds={locationIds}
            analyticsRows={analyticsRows}
            validationResult={validationResult}
            analyticsLoading={analyticsLoading}
            analyticsSource={analyticsSource}
            savedAlgLocations={savedAlgLocations}
            showLocationFilter
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
