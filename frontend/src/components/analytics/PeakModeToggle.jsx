/** TMC vs ATR peak-hours layout toggle (Statistics per Day). */
export default function PeakModeToggle({ peakMode, onChange, d }) {
  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-lg border p-0.5 ${
        d ? "bg-slate-900/50 border-slate-700/60" : "bg-slate-100 border-slate-300"
      }`}
      role="tablist"
      aria-label="Peak hours mode"
    >
      {[
        { id: "tmc", label: "TMC" },
        { id: "atr", label: "ATR" },
      ].map((opt) => {
        const active = peakMode === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={`px-2.5 py-1 text-[10px] font-bold rounded-md transition-colors ${
              active
                ? d
                  ? "bg-slate-700 text-slate-100"
                  : "bg-blue-600 text-white"
                : d
                  ? "text-slate-400 hover:text-slate-200"
                  : "text-slate-500 hover:text-slate-800"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
