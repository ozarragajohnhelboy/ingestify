import { fmtHour } from "./utils.js";
import { Clock3, Moon, TrendingUp, TrendingDown } from "lucide-react";

export default function McDetailsTab({ d, theme, peakHoursData, detailInsights }) {
  const { card, secTitle } = theme;

  const top10 = peakHoursData.slice(0, 10);
  const total = top10.reduce((s, r) => s + (Number(r.count) || 0), 0);

  const rankColor = (i) => {
    if (i === 0) return { bg: "#EEEDFE", color: "#3C3489" };
    if (i === 1) return { bg: "#E6F1FB", color: "#0C447C" };
    if (i === 2) return { bg: "#E1F5EE", color: "#085041" };
    return {
      bg: d ? "rgba(71,85,105,0.25)" : "rgba(226,232,240,0.7)",
      color: d ? "#94a3b8" : "#64748b",
    };
  };

  const mutedLabel = d ? "text-slate-500" : "text-slate-400";
  const strongText = d ? "text-slate-100" : "text-slate-900";

  const statCards = [
    {
      icon: Clock3,
      iconClass: d ? "text-indigo-400" : "text-indigo-500",
      iconBg: d ? "bg-indigo-500/10" : "bg-indigo-50",
      label: "Busiest 3h Window",
      value: detailInsights.busiest3h
        ? `${fmtHour(detailInsights.busiest3h.start)}–${fmtHour(detailInsights.busiest3h.end)}`
        : "—",
      sub: detailInsights.busiest3h
        ? `${detailInsights.busiest3h.count.toLocaleString()} vehicles`
        : "No data",
    },
    {
      icon: Moon,
      iconClass: d ? "text-sky-400" : "text-sky-500",
      iconBg: d ? "bg-sky-500/10" : "bg-sky-50",
      label: "Quietest 3h Window",
      value: detailInsights.quietest3h
        ? `${fmtHour(detailInsights.quietest3h.start)}–${fmtHour(detailInsights.quietest3h.end)}`
        : "—",
      sub: detailInsights.quietest3h
        ? `${detailInsights.quietest3h.count.toLocaleString()} vehicles`
        : "No data",
    },
    {
      icon: TrendingUp,
      iconClass: d ? "text-emerald-400" : "text-emerald-600",
      iconBg: d ? "bg-emerald-500/10" : "bg-emerald-50",
      label: "Largest Hourly Rise",
      value: detailInsights.largestRise
        ? `${detailInsights.largestRise.from} → ${detailInsights.largestRise.to}`
        : "—",
      sub: detailInsights.largestRise
        ? `+${detailInsights.largestRise.delta.toLocaleString()} vehicles`
        : "No data",
    },
    {
      icon: TrendingDown,
      iconClass: d ? "text-rose-400" : "text-rose-600",
      iconBg: d ? "bg-rose-500/10" : "bg-rose-50",
      label: "Largest Hourly Drop",
      value: detailInsights.largestDrop
        ? `${detailInsights.largestDrop.from} → ${detailInsights.largestDrop.to}`
        : "—",
      sub: detailInsights.largestDrop
        ? `−${detailInsights.largestDrop.delta.toLocaleString()} vehicles`
        : "No data",
    },
  ];

  const thClass = `pb-2 text-[10px] font-bold uppercase tracking-wider ${mutedLabel}`;
  const rowBorder = d ? "border-slate-700/40" : "border-slate-100";

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {statCards.map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className={`${card} rounded-xl border px-4 py-3 flex items-center gap-2.5`}>
              <div className={`shrink-0 rounded-lg p-1.5 ${s.iconBg}`}>
                <Icon size={15} className={s.iconClass} strokeWidth={2.2} />
              </div>
              <div className="min-w-0">
                <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 truncate ${mutedLabel}`}>
                  {s.label}
                </p>
                <p className={`text-sm font-bold leading-tight truncate ${strongText}`}>
                  {s.value}
                </p>
                <p className={`text-[11px] mt-0.5 truncate ${mutedLabel}`}>{s.sub}</p>
              </div>
            </div>
          );
        })}
      </div>

      <div className={`${card} mt-3 p-3`}>
        <p className={`${secTitle} mb-2`}>Top 10 Peak Hours</p>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                <th className={`${thClass} w-8 text-center`}>#</th>
                <th className={`${thClass} text-left`}>Hour</th>
                <th className={`${thClass} text-right`}>Vehicles</th>
                <th className={`${thClass} text-right`}>Share</th>
              </tr>
            </thead>
            <tbody>
              {top10.map((item, idx) => {
                const count = Number(item.count) || 0;
                const share = total > 0 ? Math.round((count / total) * 100) : 0;
                const { bg, color } = rankColor(idx);

                return (
                  <tr key={idx} className={`border-t ${rowBorder}`}>
                    <td className={`py-2.5 text-center tabular-nums ${mutedLabel}`}>{idx + 1}</td>
                    <td className="py-2.5">
                      <span
                        className="inline-block rounded-full px-2.5 py-1 text-[11px] font-medium leading-none"
                        style={{ background: bg, color }}
                      >
                        {item.hour}
                      </span>
                    </td>
                    <td className={`py-2.5 text-right tabular-nums font-semibold ${strongText}`}>
                      {count.toLocaleString()}
                    </td>
                    <td className={`py-2.5 text-right tabular-nums ${mutedLabel}`}>
                      {share}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}