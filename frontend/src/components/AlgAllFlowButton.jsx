import { openBtFlowCompareStandaloneTab } from "../lib/btFlowCompareLaunch.js";

/**
 * Opens All Flow for an ATR study once an ALG report has been finished and saved.
 * All Flow asks for the ATR KMZ first, then plots the saved ALG volume on its pins.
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
