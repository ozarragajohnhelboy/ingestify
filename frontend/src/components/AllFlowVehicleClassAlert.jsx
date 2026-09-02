/** Vehicle-class misspelling banner shown at the top of All Flow / Flow Compare. */
export function AllFlowVehicleClassAlert({ alert, theme, d, onDismiss }) {
  if (!alert) return null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 z-40 flex justify-center px-3 pt-3 sm:px-5"
      role="alert"
    >
      <div
        className={`pointer-events-auto w-full max-w-3xl overflow-y-auto rounded-xl border px-3 py-3 text-sm shadow-lg sm:px-4 ${theme.warning} ${
          d ? "bg-amber-950/90 backdrop-blur-sm" : "bg-amber-50/95 backdrop-blur-sm"
        }`}
        style={{ maxHeight: "min(50vh, 320px)" }}
      >
        <div className="flex gap-2 sm:gap-3">
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
              d ? "bg-amber-500/20 text-amber-200" : "bg-amber-200 text-amber-900"
            }`}
            aria-hidden
          >
            !
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            {alert.summary ? <p className="leading-relaxed">{alert.summary}</p> : null}
            {Array.isArray(alert.categories) && alert.categories.length ? (
              <div className="space-y-3">
                {alert.categories.map((category) => (
                  <div key={category.name}>
                    <p className="font-semibold">{category.name}</p>
                    <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                      {category.items.map((item, idx) => (
                        <li key={`${category.name}-${idx}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : null}
            {alert.technical ? (
              <details className={`text-xs ${theme.textMuted}`}>
                <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                  Technical details (for support)
                </summary>
                <pre
                  className={`mt-2 whitespace-pre-wrap break-all rounded-lg border p-2 font-mono ${
                    d ? "border-[#1e3052] bg-[#070d1a]" : "border-slate-200 bg-slate-100"
                  }`}
                >
                  {alert.technical}
                </pre>
              </details>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className={`shrink-0 self-start rounded-lg border px-2 py-1 text-xs font-semibold ${
              d ? "border-amber-700/50 text-amber-200 hover:bg-amber-500/10" : "border-amber-300 text-amber-900 hover:bg-amber-100"
            }`}
            aria-label="Dismiss vehicle class warning"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
