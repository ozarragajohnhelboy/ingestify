import { fmtHour } from "./utils.js";

export default function McDetailsTab({ d, theme, peakHoursData, detailInsights }) {
  const { card, secTitle } = theme;

  return (
    <div className="space-y-4">
      <div className={`${card} p-4`}>
        <p className={secTitle}>Top 10 Peak Hours</p>
        <div className="space-y-2">
          {peakHoursData.slice(0, 10).map((item, idx) => {
            const maxCount = peakHoursData[0]?.count || 1;
            const count = Number(item.count) || 0;
            const pct = maxCount > 0 ? (count / maxCount) * 100 : 0;
            return (
              <div key={idx} className="flex items-center gap-3">
                <div className={`text-[11px] font-semibold w-7 text-right ${d ? "text-slate-400" : "text-slate-500"}`}>#{idx + 1}</div>
                <div className={`text-xs font-medium w-12 ${d ? "text-slate-300" : "text-slate-700"}`}>{item.hour}</div>
                <div className="flex-1 relative h-6 rounded-md overflow-hidden" style={{ backgroundColor: d ? "rgba(71,85,105,0.3)" : "rgba(226,232,240,0.8)" }}>
                  <div className="absolute inset-y-0 left-0 transition-all duration-300" style={{ width: `${pct}%`, backgroundColor: d ? "#3b82f6" : "#2563eb" }} />
                  <div className={`absolute inset-0 flex items-center px-2 text-xs font-semibold ${d ? "text-slate-200" : "text-slate-800"}`}>{count.toLocaleString()} vehicles</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className={`${card} px-4 py-3`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Busiest 3-Hour Window</p>
          <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{detailInsights.busiest3h ? `${fmtHour(detailInsights.busiest3h.start)} - ${fmtHour(detailInsights.busiest3h.end)}` : "—"}</p>
          <p className={`text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>{detailInsights.busiest3h ? `${detailInsights.busiest3h.count.toLocaleString()} vehicles` : "No data"}</p>
        </div>
        <div className={`${card} px-4 py-3`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Quietest 3-Hour Window</p>
          <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{detailInsights.quietest3h ? `${fmtHour(detailInsights.quietest3h.start)} - ${fmtHour(detailInsights.quietest3h.end)}` : "—"}</p>
          <p className={`text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>{detailInsights.quietest3h ? `${detailInsights.quietest3h.count.toLocaleString()} vehicles` : "No data"}</p>
        </div>
        <div className={`${card} px-4 py-3`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Largest Hourly Rise</p>
          <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{detailInsights.largestRise ? `${detailInsights.largestRise.from} → ${detailInsights.largestRise.to}` : "—"}</p>
          <p className={`text-xs ${d ? "text-emerald-400" : "text-emerald-600"}`}>{detailInsights.largestRise ? `+${detailInsights.largestRise.delta.toLocaleString()} vehicles` : "No data"}</p>
        </div>
        <div className={`${card} px-4 py-3`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Largest Hourly Drop</p>
          <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{detailInsights.largestDrop ? `${detailInsights.largestDrop.from} → ${detailInsights.largestDrop.to}` : "—"}</p>
          <p className={`text-xs ${d ? "text-rose-400" : "text-rose-600"}`}>{detailInsights.largestDrop ? `${detailInsights.largestDrop.delta.toLocaleString()} vehicles` : "No data"}</p>
        </div>
      </div>
    </div>
  );
}
