/** Warn before reprocessing a TRJ folder/project that already has DB rows. */
export default function TrjExistingConfirmModal({
  matches = [],
  onConfirm,
  onCancel,
  d,
  theme,
}) {
  const preview = (matches || []).slice(0, 5);
  const remaining = Math.max(0, (matches || []).length - preview.length);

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
        <div className="space-y-2">
          <h2 className={`text-base font-bold ${theme.text}`}>TRJ data already in database</h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
            This folder or project/location already has TRJ data saved. Reprocessing will add
            another set of rows. Continue only if you intend to reprocess.
          </p>
        </div>
        {preview.length ? (
          <ul className={`max-h-44 overflow-y-auto space-y-2 text-xs rounded-xl border p-3 ${theme.cardInner}`}>
            {preview.map((row) => (
              <li key={row.run_trans_id} className={`space-y-0.5 ${theme.text}`}>
                <div className="font-mono break-all">
                  {[row.project_id, row.location_id].filter(Boolean).join(" / ") || "Prior TRJ run"}
                </div>
                {row.source_prefix ? (
                  <div className={`font-mono break-all ${theme.textMuted}`}>{row.source_prefix}</div>
                ) : null}
                {row.created_at ? (
                  <div className={theme.textMuted}>Ingested {row.created_at}</div>
                ) : null}
              </li>
            ))}
            {remaining > 0 ? (
              <li className={theme.textMuted}>and {remaining} more…</li>
            ) : null}
          </ul>
        ) : null}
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
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
