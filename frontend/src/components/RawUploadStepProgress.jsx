/**
 * Responsive step progress for Raw Files upload (light + dark).
 */
export default function RawUploadStepProgress({ progress, onChooseFiles, d, theme }) {
  if (!progress?.steps?.length) return null;

  const { steps, fileTypeLabel, activeIndex } = progress;

  return (
    <nav
      aria-label="Upload progress"
      className={`rounded-2xl border px-3 py-3 sm:px-5 sm:py-4 ${theme.card}`}
    >
      {fileTypeLabel ? (
        <p className={`mb-3 text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>
          {fileTypeLabel}
        </p>
      ) : null}

      <ol className="flex w-full items-start">
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          const connectorComplete = index < activeIndex;

          const circleCls =
            step.status === "complete"
              ? "bg-blue-600 text-white border-blue-600"
              : step.status === "current"
                ? d
                  ? "bg-blue-600/20 text-blue-200 border-blue-500 ring-2 ring-blue-500/30"
                  : "bg-blue-50 text-blue-700 border-blue-500 ring-2 ring-blue-500/25"
                : d
                  ? "bg-[#0a1525] text-slate-500 border-[#1e3052]"
                  : "bg-[#eef2f8] text-slate-400 border-[#c5d0de]";

          const labelCls =
            step.status === "current"
              ? `font-semibold ${theme.text}`
              : step.status === "complete"
                ? theme.textSub
                : theme.textMuted;

          const circleInner =
            step.status === "complete" ? (
              <svg className="h-3.5 w-3.5 sm:h-4 sm:w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                <path
                  fillRule="evenodd"
                  d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
                  clipRule="evenodd"
                />
              </svg>
            ) : (
              <span className="text-[10px] font-bold sm:text-xs">{index + 1}</span>
            );

          const stepNode =
            step.clickable && typeof onChooseFiles === "function" ? (
              <button
                type="button"
                onClick={onChooseFiles}
                className="group flex min-w-0 flex-col items-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 rounded-lg"
              >
                <span
                  className={`flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full border transition-colors ${circleCls} group-hover:border-blue-400`}
                >
                  {circleInner}
                </span>
                <span
                  className={`max-w-[4.75rem] sm:max-w-[7rem] text-center text-[10px] sm:text-xs leading-tight ${labelCls} group-hover:underline`}
                >
                  {step.label}
                </span>
              </button>
            ) : (
              <div
                className="flex min-w-0 flex-col items-center gap-1.5"
                {...(step.status === "current" ? { "aria-current": "step" } : {})}
              >
                <span
                  className={`flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full border transition-colors ${circleCls}`}
                >
                  {circleInner}
                </span>
                <span
                  className={`max-w-[4.75rem] sm:max-w-[7rem] text-center text-[10px] sm:text-xs leading-tight ${labelCls}`}
                >
                  {step.label}
                </span>
              </div>
            );

          return (
            <li key={step.id} className={`flex min-w-0 ${isLast ? "" : "flex-1"} items-start`}>
              <div className="flex w-full items-start">
                <div className="flex shrink-0 flex-col items-center">{stepNode}</div>
                {!isLast ? (
                  <div
                    className="mx-1 sm:mx-2 mt-3.5 sm:mt-4 h-0.5 min-w-[0.5rem] flex-1 rounded-full"
                    aria-hidden
                    style={{
                      background: connectorComplete
                        ? d
                          ? "rgb(37 99 235)"
                          : "rgb(37 99 235)"
                        : d
                          ? "rgb(30 48 82)"
                          : "rgb(197 208 222)",
                    }}
                  />
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
