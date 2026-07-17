export default function TrjProcessConfirmModal({ projectId, locationId, locationIds = [], onConfirm, onCancel, d, theme }) {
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
          <h2 className={`text-base font-bold ${theme.text}`}>Confirm TRJ details</h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
            Are you sure these are the correct values for these records?
          </p>
        </div>
        <div className={`space-y-3 rounded-xl border p-4 ${theme.cardInner}`}>
          <div>
            <p className={`text-[11px] font-semibold uppercase tracking-wider ${theme.textMuted}`}>Project ID</p>
            <p className={`mt-1 font-mono text-sm font-semibold break-all ${theme.text}`}>{projectId}</p>
          </div>
          <div>
            <p className={`text-[11px] font-semibold uppercase tracking-wider ${theme.textMuted}`}>
              Location / Custom ID
            </p>
            {locationIds.length > 1 ? (
              <div className="mt-1 space-y-1">
                {locationIds.map((value, zoneIndex) => (
                  <p key={`confirm-zone-${zoneIndex}`} className={`font-mono text-sm font-semibold break-all ${theme.text}`}>
                    Zone {zoneIndex}: {value}
                  </p>
                ))}
              </div>
            ) : (
              <p className={`mt-1 font-mono text-sm font-semibold break-all ${theme.text}`}>{locationId}</p>
            )}
          </div>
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
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${theme.btn}`}
          >
            Process
          </button>
        </div>
      </div>
    </div>
  );
}
