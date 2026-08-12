import { formatAnalyticsDateLabel } from "../../lib/analyticsDateFilter.js";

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
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`text-xs rounded-lg border px-2 py-1 min-w-0 max-w-[220px] truncate outline-none ${
          d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"
        }`}
      >
        <option value="all">All dates</option>
        {availableDates.map((dayKey) => (
          <option key={dayKey} value={dayKey}>
            {formatAnalyticsDateLabel(dayKey)}
          </option>
        ))}
      </select>
    </div>
  );
}
