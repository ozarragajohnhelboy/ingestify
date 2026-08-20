import ScalableAnalyticsDateSelect from "./ScalableAnalyticsDateSelect.jsx";

/**
 * MetroCount-style date filter for analytics dashboards.
 */
export default function AnalyticsDateFilter({
  availableDates = [],
  value = "all",
  onChange,
  d = false,
  className = "",
}) {
  if (!availableDates.length || availableDates.length <= 1) return null;

  return (
    <div className={`flex items-center gap-2 min-w-0 ${className}`}>
      <span className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>
        Date
      </span>
      <ScalableAnalyticsDateSelect
        availableDates={availableDates}
        value={value}
        onChange={onChange}
        d={d}
      />
    </div>
  );
}
