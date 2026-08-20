export default function DailyStatsPaginationControls({
  d = false,
  showPagination = false,
  page = 0,
  totalPages = 1,
  rangeLabel = null,
  onPageChange,
  className = "",
}) {
  if (!showPagination) return null;

  const atStart = page <= 0;
  const atEnd = page >= totalPages - 1;
  const muted = d ? "text-slate-400" : "text-slate-500";
  const btn = (disabled) => `text-[10px] px-2 py-1 rounded-md border font-semibold transition-colors ${
    disabled
      ? d
        ? "border-slate-800 text-slate-600 cursor-not-allowed opacity-50"
        : "border-slate-200 text-slate-300 cursor-not-allowed opacity-50"
      : d
        ? "border-slate-600 text-slate-200 hover:bg-slate-800"
        : "border-slate-300 text-slate-600 hover:bg-slate-50"
  }`;

  return (
    <div className={`flex items-center justify-end gap-2 flex-wrap ${className}`}>
      {rangeLabel ? (
        <span className={`text-[10px] font-medium tabular-nums ${muted}`}>{rangeLabel}</span>
      ) : null}
      <button
        type="button"
        disabled={atStart}
        onClick={() => onPageChange?.(page - 1)}
        className={btn(atStart)}
        aria-label="Previous days"
      >
        Prev
      </button>
      <span className={`text-[10px] font-mono tabular-nums ${muted}`}>
        {page + 1} / {totalPages}
      </span>
      <button
        type="button"
        disabled={atEnd}
        onClick={() => onPageChange?.(page + 1)}
        className={btn(atEnd)}
        aria-label="Next days"
      >
        Next
      </button>
    </div>
  );
}
