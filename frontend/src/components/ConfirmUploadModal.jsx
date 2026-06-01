/**
 * Pre-upload check modal: shows missing standard BT files/folders and lets the user
 * choose to proceed anyway or go back.
 *
 * @param {{ key: string, label: string, description: string }[]} missingItems
 */
export function BtPreUploadCheckModal({ missingItems, onProceed, onCancel, d, theme }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-md rounded-2xl border shadow-2xl ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className={`px-5 pt-5 pb-3 border-b ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex-shrink-0 flex items-center justify-center w-8 h-8 rounded-full text-lg font-bold ${
                d ? "bg-amber-900/40 text-amber-300" : "bg-amber-100 text-amber-700"
              }`}
            >
              ⚠
            </span>
            <div>
              <h2 className={`text-base font-bold ${theme.text}`}>
                Some expected files or folders are missing
              </h2>
              <p className={`text-xs mt-0.5 ${theme.textSub}`}>
                The following standard BT upload items were not detected in your selection.
                You can still proceed, but please confirm this is intentional.
              </p>
            </div>
          </div>
        </div>

        {/* Missing items list */}
        <ul className="px-5 py-4 space-y-3 max-h-72 overflow-y-auto">
          {missingItems.map((item) => (
            <li key={item.key} className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex-shrink-0 w-2 h-2 rounded-full ${
                  d ? "bg-amber-400" : "bg-amber-500"
                }`}
                style={{ marginTop: "5px" }}
              />
              <div>
                <p className={`text-sm font-semibold ${d ? "text-amber-200" : "text-amber-800"}`}>
                  {item.label}
                </p>
                <p className={`text-xs mt-0.5 ${theme.textSub}`}>{item.description}</p>
              </div>
            </li>
          ))}
        </ul>

        {/* Actions */}
        <div className={`px-5 pb-5 pt-1 flex gap-3 border-t ${d ? "border-[#1e3052]" : "border-slate-100"}`} style={{paddingTop: "12px"}}>
          <button
            type="button"
            onClick={onProceed}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${theme.btn}`}
          >
            Proceed anyway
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
