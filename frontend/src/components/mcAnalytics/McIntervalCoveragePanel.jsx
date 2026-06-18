import { useCallback, useState } from "react";
import { coverageSlotColor, fmtClock } from "./utils.js";

function CoverageCellTip({ d, tip }) {
  if (!tip) return null;
  return (
    <div
      className={`fixed z-50 rounded-lg border px-2.5 py-1.5 text-[11px] shadow-xl pointer-events-none max-w-[240px] ${
        d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"
      }`}
      style={{ left: tip.x, top: tip.y, transform: "translate(-50%, calc(-100% - 8px))" }}
    >
      {tip.text}
    </div>
  );
}

export default function McIntervalCoveragePanel({ d, theme, coverageTimeline }) {
  const { card } = theme;
  const [tip, setTip] = useState(null);

  const showTip = useCallback((event, text) => {
    setTip({ x: event.clientX, y: event.clientY, text });
  }, []);

  const hideTip = useCallback(() => setTip(null), []);

  if (!coverageTimeline) return null;

  const coveragePct = coverageTimeline.coverage;
  const coverageTone = coveragePct >= 95
    ? (d ? "text-green-400" : "text-green-600")
    : coveragePct >= 80
      ? (d ? "text-yellow-400" : "text-yellow-600")
      : (d ? "text-red-400" : "text-red-600");

  return (
    <div className={`${card} p-4 sm:p-5`} data-mc-chart-export="Interval Coverage">
      <div className="flex items-center justify-between mb-3">
        <p className={`text-xs font-bold uppercase tracking-wider ${d ? "text-slate-400" : "text-slate-500"}`}>
          Interval Coverage
        </p>
        <span className={`text-[11px] font-semibold ${coverageTone}`}>
          {coveragePct}% covered
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-3 text-[11px]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: d ? "#22c55e" : "#16a34a" }} />
          <span className={d ? "text-slate-300" : "text-slate-600"}>{coverageTimeline.present.toLocaleString()} with data</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: d ? "#f59e0b" : "#d97706" }} />
          <span className={d ? "text-slate-300" : "text-slate-600"}>{coverageTimeline.empty.toLocaleString()} empty interval</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: d ? "#ef4444" : "#dc2626" }} />
          <span className={d ? "text-slate-300" : "text-slate-600"}>{coverageTimeline.missing.toLocaleString()} missing file</span>
        </span>
      </div>
      <div
        className={`overflow-x-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}
        onMouseLeave={hideTip}
      >
        <div className="flex flex-col gap-[3px] min-w-[600px]">
          {coverageTimeline.rows.map((day) => (
            <div key={day.key} className="flex gap-[2px] items-center">
              <div className={`w-20 text-[10px] font-medium text-right pr-2 shrink-0 ${d ? "text-slate-400" : "text-slate-500"}`}>
                {day.label}
              </div>
              <div className="flex gap-[2px] flex-1 min-w-0">
                {day.slots.map((slot, i) => {
                  const slotText = slot
                    ? `${day.label} ${fmtClock(i * 15)} — ${slot.status}${slot.count != null ? ` (${slot.count.toLocaleString()})` : ""}`
                    : `${day.label} ${fmtClock(i * 15)} — outside collection window`;
                  return (
                    <div
                      key={i}
                      onMouseEnter={(e) => showTip(e, slotText)}
                      onMouseMove={(e) => showTip(e, slotText)}
                      className="flex-1 h-4 rounded-[1px] relative cursor-pointer hover:scale-[1.6] hover:z-10 hover:shadow-md"
                      style={{ backgroundColor: coverageSlotColor(slot, d) }}
                    />
                  );
                })}
              </div>
              <div className={`w-24 text-[10px] pl-2 shrink-0 ${d ? "text-slate-400" : "text-slate-500"}`}>
                {day.coverage}% · {day.volume.toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      </div>
      <CoverageCellTip d={d} tip={tip} />
    </div>
  );
}
