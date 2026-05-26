/**
 * Custom reload confirmation (replaces the plain browser dialog for F5 / Ctrl+R).
 */
export function ReloadConfirmModal({ onConfirm, onCancel, d, theme }) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      onClick={onCancel}
      role="presentation"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reload-confirm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl text-lg ${
              d ? "bg-amber-500/15 text-amber-300" : "bg-amber-100 text-amber-700"
            }`}
            aria-hidden
          >
            ↻
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="reload-confirm-title" className={`text-base font-bold ${theme.text}`}>
              Reload this page?
            </h2>
            <p className={`mt-2 text-sm leading-relaxed ${theme.textSub}`}>
              You still have work in progress — selected files, upload results, or validation. Reloading will
              clear everything on this screen.
            </p>
          </div>
        </div>
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-200 hover:border-blue-500/60 hover:bg-[#0a1525]/60"
                : "border-slate-300 text-slate-700 hover:border-slate-400 hover:bg-slate-50"
            }`}
          >
            Stay on page
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${
              d
                ? "bg-amber-600 hover:bg-amber-500 text-white"
                : "bg-amber-600 hover:bg-amber-700 text-white"
            }`}
          >
            Reload anyway
          </button>
        </div>
      </div>
    </div>
  );
}
