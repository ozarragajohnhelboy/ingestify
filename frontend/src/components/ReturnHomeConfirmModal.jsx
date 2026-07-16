/**
 * Confirm leaving an in-progress upload to return to Raw Files.
 */
export function ReturnHomeConfirmModal({ onConfirm, onCancel, d, theme }) {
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
        aria-labelledby="return-home-confirm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-2">
          <h2 id="return-home-confirm-title" className={`text-base font-bold ${theme.text}`}>
            Cancel transfer and go back?
          </h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
            A transfer is still in progress. Leaving now cancels it and clears the current queue.
            Completed work already saved will remain.
          </p>
        </div>
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-200 hover:border-blue-500/60"
                : "border-slate-300 text-slate-700 hover:border-slate-400"
            }`}
          >
            Stay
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
            Cancel and go back
          </button>
        </div>
      </div>
    </div>
  );
}
