export default function SegmentedTabs({
  tabs = [],
  activeId,
  onChange,
  d,
  className = "",
  size = "sm",
}) {
  const wrapTone = d
    ? "bg-slate-900/40 border-slate-700/60"
    : "bg-slate-50 border-slate-200";
  const baseBtn =
    size === "xs"
      ? "px-2 py-1.5 text-[11px]"
      : "px-2 py-2 text-xs sm:text-sm";

  return (
    <div
      className={`flex w-full flex-nowrap items-stretch gap-0.5 rounded-xl border p-0.5 ${wrapTone} ${className}`.trim()}
      role="tablist"
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        const disabled = Boolean(tab.disabled);
        const badgeTone = active
          ? d
            ? "border-sky-500/50 text-sky-300 bg-sky-500/15"
            : "border-blue-300 text-blue-700 bg-blue-100"
          : d
            ? "border-slate-600/60 text-slate-400 bg-slate-800/60"
            : "border-slate-300 text-slate-500 bg-white";

        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={tab.title || tab.label}
            disabled={disabled}
            onClick={() => !disabled && onChange?.(tab.id)}
            className={`flex-1 basis-0 min-w-0 rounded-lg font-semibold whitespace-nowrap transition-all duration-150 ${baseBtn} ${
              disabled
                ? d
                  ? "text-slate-600 cursor-not-allowed"
                  : "text-slate-300 cursor-not-allowed"
                : active
                  ? d
                    ? "bg-slate-700 text-slate-100"
                    : "bg-white text-slate-900 shadow-sm"
                  : d
                    ? "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white/80"
            }`}
          >
            <span className="inline-flex w-full min-w-0 items-center justify-center gap-1">
              <span className="truncate">{tab.label}</span>
              {tab.badge != null ? (
                <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${badgeTone}`}>
                  {tab.badge}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
