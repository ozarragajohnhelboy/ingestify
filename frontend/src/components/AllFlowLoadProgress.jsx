import { clampAllFlowLoadPercent } from "../lib/allFlowLoadProgress.js";

/**
 * Full-page All Flow load indicator with a determinate progress bar.
 */
export function AllFlowLoadProgress({
  percent = 0,
  label = "Loading All Flow…",
  projectId = "",
  theme,
  fillViewport = true,
}) {
  const pct = Math.round(clampAllFlowLoadPercent(percent));
  const barCls = theme?.cardInner || "bg-[#081020] border-[#1e3052]";
  const trackCls = theme?.card || "bg-[#0e1829] border-[#1e3052]";
  const textCls = theme?.text || "text-slate-100";
  const subCls = theme?.textSub || "text-slate-400";

  return (
    <div className={`flex w-full items-center justify-center px-6 ${fillViewport ? "min-h-screen" : "flex-1 py-10"}`}>
      <div className={`w-full max-w-md rounded-xl border px-5 py-5 shadow-sm ${trackCls}`}>
        <p className={`text-sm font-semibold ${textCls}`}>Loading All Flow</p>
        {projectId ? (
          <p className={`mt-1 text-xs ${subCls}`}>
            Project <span className={`font-semibold ${textCls}`}>{projectId}</span>
          </p>
        ) : null}
        <div
          className={`mt-4 h-2 overflow-hidden rounded-full border ${barCls}`}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={label}
        >
          <div
            className="h-full rounded-full bg-violet-500 transition-[width] duration-300 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className={`mt-2 text-xs ${subCls}`}>
          {label} {pct}%
        </p>
      </div>
    </div>
  );
}
