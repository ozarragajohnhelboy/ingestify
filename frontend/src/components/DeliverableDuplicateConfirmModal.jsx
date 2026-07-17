export default function DeliverableDuplicateConfirmModal({ files, onConfirm, onCancel, d, theme }) {
  const count = Array.isArray(files) ? files.length : 0;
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
          The following {count} file{count === 1 ? "" : "s"} in this upload batch match earlier uploads. Confirm to upload them again as new entries.
        </p>
        <ul className={`max-h-52 overflow-y-auto space-y-1 text-xs rounded-lg border p-3 ${theme.cardInner}`}>
          {files.map((item) => (
            <li key={item.itemKey} className={theme.textSub}>
              <span className={`font-mono ${theme.text}`}>{item.relativePath}</span>
              {item.existingCount > 0 ? ` (${item.existingCount} previous match${item.existingCount === 1 ? "" : "es"})` : ""}
            </li>
          ))}
        </ul>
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
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${theme.btn}`}
          >
            Confirm upload
          </button>
        </div>
      </div>
    </div>
  );
}
