import { trjInvalidReasonLabel } from "../lib/trjInvalidFiles.js";

export default function TrjProcessConfirmModal({
  projectId,
  locationId,
  locationIds = [],
  invalidFiles = [],
  validCount = 0,
  onConfirm,
  onCancel,
  d,
  theme,
}) {
  const skipped = Array.isArray(invalidFiles) ? invalidFiles : [];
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
                    Location {zoneIndex + 1}: {value}
                  </p>
                ))}
              </div>
            ) : (
              <p className={`mt-1 font-mono text-sm font-semibold break-all ${theme.text}`}>{locationId}</p>
            )}
          </div>
        </div>
        {skipped.length > 0 ? (
          <div className={`rounded-xl border px-4 py-3 ${theme.warning}`}>
            <p className={`text-sm font-semibold ${theme.text}`}>
              {skipped.length} invalid or corrupted TRJ file{skipped.length === 1 ? "" : "s"} will be skipped
              {validCount > 0 ? `. ${validCount} valid file${validCount === 1 ? "" : "s"} will be processed.` : "."}
            </p>
            <p className={`mt-1 text-xs ${theme.textSub}`}>
              Analytics will show missing files or timestamps for the skipped intervals.
            </p>
            <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-xs">
              {skipped.map((file) => (
                <li key={file.object_name || file.file_name} className={`font-mono break-all ${theme.text}`}>
                  {file.file_name} — {trjInvalidReasonLabel(file.reason)}
                </li>
              ))}
            </ul>
          </div>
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
            Process
          </button>
        </div>
      </div>
    </div>
  );
}
