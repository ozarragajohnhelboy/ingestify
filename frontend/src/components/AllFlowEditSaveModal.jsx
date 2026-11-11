import { createPortal } from "react-dom";

/**
 * Confirm before All Flow Save overwrites deliverable counts.
 * Portaled above map chrome (traffic flow card is z-1200).
 */
export function AllFlowEditSaveModal({
  busy = false,
  error = "",
  onConfirm,
  onCancel,
  d,
  theme,
}) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[1400] flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      onClick={busy ? undefined : onCancel}
      role="presentation"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="all-flow-save-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="space-y-2">
          <h2 id="all-flow-save-title" className={`text-base font-bold ${theme.text}`}>
            Are you sure you want to save the changes?
          </h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
            Clicking 'Save' means you confirm that the data you entered is
            correct. If you are not yet sure, click 'Cancel'.
          </p>
          {error ? (
            <p className="text-sm font-medium text-red-500" role="alert">{error}</p>
          ) : null}
        </div>
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-200 hover:border-blue-500/60"
                : "border-slate-300 text-slate-700 hover:border-slate-400"
            } disabled:opacity-60`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${
              d
                ? "bg-blue-600 hover:bg-blue-500 text-white"
                : "bg-blue-600 hover:bg-blue-700 text-white"
            } disabled:opacity-60`}
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default AllFlowEditSaveModal;
