import { metrocountProjectDisplayLabel } from "../lib/uploadConstants.js";

/** Confirmation modal shown only for Tube count / MetroCount uploads with DB duplicates. */
export function MetrocountExistingModal({ existingFiles, onConfirm, onSkip, onCancel, d, theme }) {
  const preview = existingFiles.slice(0, 10);
  const remaining = Math.max(0, existingFiles.length - preview.length);
  const projectLabel = (row) =>
    row.project_ref ? metrocountProjectDisplayLabel(row.project_ref) : null;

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
        <h2 className={`text-base font-bold ${theme.text}`}>Existing MetroCount files detected</h2>
        <p className={`text-sm leading-relaxed ${theme.textSub}`}>
          The following files already exist in the database. Choose how to proceed:
        </p>
        <ul className={`text-xs space-y-1 rounded-xl border p-3 ${theme.cardInner} ${theme.textSub}`}>
          <li>
            <span className={`font-semibold ${theme.text}`}>Continue upload</span>
            {" — "}
            proceed upload for every file
          </li>
          <li>
            <span className={`font-semibold ${theme.text}`}>Skip existing files</span>
            {" — "}
            upload only files not listed below; files with content changes still upload
          </li>
        </ul>
        <ul className={`max-h-52 overflow-y-auto text-xs space-y-1.5 rounded-xl border p-3 ${theme.cardInner}`}>
          {preview.map((row, index) => (
            <li key={`${row.file_name}-${index}`} className={`flex flex-wrap items-center gap-2 ${theme.text}`}>
              <span className="font-mono break-all">{row.file_name}</span>
              {projectLabel(row) ? (
                <span className={`text-[10px] ${theme.textMuted}`}>({projectLabel(row)})</span>
              ) : null}
              {row.filename_conflict ? (
                <span className="rounded-full border border-sky-400/60 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                  Existing filename
                </span>
              ) : null}
              {row.matched_file_name ? (
                <span className="rounded-full border border-violet-400/60 bg-violet-500/15 px-2 py-0.5 text-[11px] font-semibold text-violet-300">
                  Existing content (matches {row.matched_file_name})
                </span>
              ) : null}
              {row.changes_found ? (
                <span className="rounded-full border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                  Content changed
                </span>
              ) : null}
            </li>
          ))}
          {remaining > 0 ? (
            <li className={`${theme.textMuted}`}>and {remaining} more...</li>
          ) : null}
        </ul>
        <div className="flex flex-col gap-2 pt-2">
          <button
            type="button"
            onClick={onConfirm}
            className={`w-full rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${theme.btn}`}
          >
            Continue upload
          </button>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onSkip}
              className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
                d
                  ? "border-amber-500/50 bg-amber-500/10 text-amber-200 hover:border-amber-400/70"
                  : "border-amber-400 bg-amber-50 text-amber-800 hover:border-amber-500"
              }`}
            >
              Skip existing files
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
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
