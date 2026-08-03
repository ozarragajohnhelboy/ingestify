export default function SourceChoiceModal({
  d,
  theme,
  onLocalFiles,
  onLocalFolder,
  onCloud,
  onCancel,
  showCloud = true,
  title = "Choose upload source",
  description = "Select Local files/folder for manual counts, CSV, TXT, PRN, or local TRJ files. Use Cloud for TRJ sources stored in GCS.",
}) {
  const choiceCard = d
    ? "border-[#1e3052] bg-[#081020] hover:border-blue-500/70 hover:bg-blue-950/35 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
    : "border-[#c5d0de] bg-[#eef2f8] hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500";
  const iconWrap = d ? "bg-blue-500/15 text-blue-300" : "bg-blue-100 text-blue-700";
  const cancelBtn = d
    ? "border-red-500/55 bg-red-950/35 text-red-200 hover:bg-red-900/50 hover:border-red-400/80"
    : "border-red-300 bg-red-50 text-red-700 hover:bg-red-100 hover:border-red-400";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
      role="presentation"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-5 ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="source-choice-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1.5">
          <h2 id="source-choice-title" className={`text-base font-bold ${theme.text}`}>
            {title}
          </h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>{description}</p>
        </div>

        <div className="grid grid-cols-1 gap-3">
          <button
            type="button"
            onClick={onLocalFiles}
            title="Open the file picker"
            className={`rounded-xl border px-4 py-3.5 text-left transition-all duration-150 ${choiceCard}`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconWrap}`}
                aria-hidden
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14 3v5h5" />
                </svg>
              </span>
              <span>
                <span className={`block text-sm font-bold ${theme.text}`}>Local files</span>
                <span className={`mt-0.5 block text-xs leading-snug ${theme.textMuted}`}>
                  Pick one or more files from this PC
                </span>
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={onLocalFolder}
            title="Open the folder picker"
            className={`rounded-xl border px-4 py-3.5 text-left transition-all duration-150 ${choiceCard}`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconWrap}`}
                aria-hidden
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 7.5A1.5 1.5 0 014.5 6h4.379a1.5 1.5 0 011.06.44l1.122 1.12A1.5 1.5 0 0012.122 8H19.5A1.5 1.5 0 0121 9.5v7A1.5 1.5 0 0119.5 18h-15A1.5 1.5 0 013 16.5v-9z" />
                </svg>
              </span>
              <span>
                <span className={`block text-sm font-bold ${theme.text}`}>Local folder</span>
                <span className={`mt-0.5 block text-xs leading-snug ${theme.textMuted}`}>
                  Pick a folder from this PC
                </span>
              </span>
            </div>
          </button>

          {showCloud ? (
            <button
              type="button"
              onClick={onCloud}
              title="Browse GCS folders for TRJ sources"
              className={`rounded-xl border px-4 py-3.5 text-left transition-all duration-150 ${choiceCard}`}
            >
              <div className="flex items-start gap-3">
                <span
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconWrap}`}
                  aria-hidden
                >
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6.5 17.5a4 4 0 01.3-7.99 5.5 5.5 0 0110.55-1.4A3.75 3.75 0 0118.5 17.5h-12z" />
                  </svg>
                </span>
                <span>
                  <span className={`block text-sm font-bold ${theme.text}`}>Cloud</span>
                  <span className={`mt-0.5 block text-xs leading-snug ${theme.textMuted}`}>
                    Browse GCS folders for TRJ sources
                  </span>
                </span>
              </div>
            </button>
          ) : null}
        </div>

        <div className={`border-t pt-4 ${theme.divider}`}>
          <button
            type="button"
            onClick={onCancel}
            className={`w-full rounded-xl border px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${cancelBtn}`}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
