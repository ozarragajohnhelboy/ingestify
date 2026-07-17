export default function TrjCancelConfirmModal({ onConfirm, onCancel, d, theme }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-2">
          <h2 className={`text-base font-bold ${theme.text}`}>Cancel TRJ processing?</h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
            This will stop the current TRJ processing run.
          </p>
        </div>
        <div className={`rounded-xl border p-4 text-sm leading-relaxed ${theme.cardInner} ${theme.textSub}`}>
          Files already committed in completed batches will stay in the system. The current unfinished batch will stop.
        </div>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
                : "border-slate-300 text-slate-600 hover:border-slate-400"
            }`}
          >
            Keep Processing
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${
              d ? "bg-red-500 text-white hover:bg-red-400" : "bg-red-600 text-white hover:bg-red-700"
            }`}
          >
            Cancel Processing
          </button>
        </div>
      </div>
    </div>
  );
}
