export default function DeliverableDuplicateConfirmModal({
  files,
  newFileCount = 0,
  onConfirm,
  onSkipDuplicates,
  onCancel,
  d,
  theme,
}) {
  const duplicateCount = Array.isArray(files) ? files.length : 0;
  const hasNewFiles = newFileCount > 0;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className={`text-base font-bold ${theme.text}`}>Previously uploaded files detected</h2>
        <p className={`text-sm leading-relaxed ${theme.textSub}`}>
          {duplicateCount} file{duplicateCount === 1 ? "" : "s"} in this batch match earlier uploads.
          {hasNewFiles
            ? ` ${newFileCount} new file${newFileCount === 1 ? "" : "s"} can still be uploaded.`
            : " Choose whether to upload them again as new entries or cancel."}
        </p>
        <ul className={`max-h-52 overflow-y-auto space-y-1 text-xs rounded-lg border p-3 ${theme.cardInner}`}>
          {files.map((item) => (
            <li key={item.itemKey} className={theme.textSub}>
              <span className={`font-mono ${theme.text}`}>{item.relativePath}</span>
              {item.existingCount > 0 ? ` (${item.existingCount} previous match${item.existingCount === 1 ? "" : "es"})` : ""}
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
                : "border-slate-300 text-slate-600 hover:border-slate-400"
            }`}
          >
            Cancel
          </button>
          {hasNewFiles ? (
            <button
              type="button"
              onClick={onSkipDuplicates}
              className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
                d
                  ? "border-blue-500/40 text-blue-200 hover:border-blue-400/70"
                  : "border-blue-300 text-blue-700 hover:border-blue-400"
              }`}
            >
              Skip duplicates ({newFileCount} new)
            </button>
          ) : null}
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${theme.btn}`}
          >
            {hasNewFiles ? "Upload all as new" : "Upload as new entries"}
          </button>
        </div>
      </div>
    </div>
  );
}
