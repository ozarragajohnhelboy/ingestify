function allButtonClass(tone, d) {
  if (tone === "accept") {
    return d
      ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
      : "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100";
  }
  return d
    ? "border-rose-500/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
    : "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100";
}

/** Apply the manual values or leave the algorithm values for rows with manual counts. */
export default function AlgReviewAllButtons({ disabled, onAcceptAll, onRejectAll, d }) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={disabled}
        onClick={onAcceptAll}
        className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${allButtonClass("accept", d)}`}
      >
        Use all manual counts
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onRejectAll}
        className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${allButtonClass("reject", d)}`}
      >
        Leave all as is
      </button>
    </div>
  );
}
