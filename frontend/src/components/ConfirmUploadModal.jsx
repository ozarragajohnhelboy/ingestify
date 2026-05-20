/**
 * Simple pre-upload confirmation for first-time BT uploads (no overwrite conflicts).
 */
export function ConfirmUploadModal({ fileCount, onConfirm, onCancel, d, theme }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-sm rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className={`text-base font-bold ${theme.text}`}>Ready to upload?</h2>
        <p className={`text-sm leading-relaxed ${theme.textSub}`}>
          You are about to upload{" "}
          <strong className={theme.text}>{fileCount} file{fileCount === 1 ? "" : "s"}</strong>.
          Please double-check that all the files you need are included before continuing.
        </p>
        <ul className={`text-xs leading-relaxed space-y-1 list-disc list-inside ${theme.textMuted}`}>
          <li>Make sure the correct folder or files are selected.</li>
          <li>Confirm that the Project ID and Location ID are correct.</li>
        </ul>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${theme.btn}`}
          >
            Yes, upload
          </button>
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
                : "border-slate-300 text-slate-600 hover:border-slate-400"
            }`}
          >
            Go back
          </button>
        </div>
      </div>
    </div>
  );
}
