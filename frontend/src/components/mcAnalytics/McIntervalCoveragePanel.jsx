import { useCallback, useEffect, useMemo, useState } from "react";
import { paginateCoverageRows } from "../../lib/analyticsDailyStatsPagination.js";
import DailyStatsPaginationControls from "../analytics/DailyStatsPaginationControls.jsx";
import { coverageSlotColor, formatCoverageSlotTooltip } from "./utils.js";

function CoverageCellTip({ d, tip }) {
  if (!tip) return null;
  return (
    <div
      className={`fixed z-50 rounded-lg border px-3 py-2 text-[11px] shadow-xl pointer-events-none max-w-[280px] ${
        d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"
      }`}
      style={{ left: tip.x, top: tip.y, transform: "translate(-50%, calc(-100% - 8px))" }}
    >
      <p className={`font-semibold leading-snug ${d ? "text-slate-100" : "text-slate-900"}`}>{tip.title}</p>
      <p className={`mt-1 font-medium ${d ? "text-slate-200" : "text-slate-700"}`}>{tip.status}</p>
      {tip.detail ? (
        <p className={`mt-1 leading-relaxed ${d ? "text-slate-400" : "text-slate-500"}`}>{tip.detail}</p>
      ) : null}
      {tip.meta ? (
        <p className={`mt-1.5 text-[10px] font-mono ${d ? "text-slate-500" : "text-slate-400"}`}>{tip.meta}</p>
      ) : null}
    </div>
  );
}

export default function McIntervalCoveragePanel({ d, theme, coverageTimeline }) {
  const { card } = theme;
  const [tip, setTip] = useState(null);
  const [coveragePage, setCoveragePage] = useState(0);

  const showTip = useCallback((event, payload) => {
    setTip({ x: event.clientX, y: event.clientY, ...payload });
  }, []);

  const hideTip = useCallback(() => setTip(null), []);

  const pagination = useMemo(
    () => paginateCoverageRows(coverageTimeline?.rows, { page: coveragePage }),
    [coverageTimeline, coveragePage],
  );

  useEffect(() => {
    setCoveragePage(0);
    setTip(null);
  }, [coverageTimeline]);

  useEffect(() => {
    if (coveragePage !== pagination.page) setCoveragePage(pagination.page);
  }, [pagination.page, coveragePage]);

  if (!coverageTimeline) return null;

  const { visibleRows, showPagination, page, totalPages, rangeLabel } = pagination;
  const coveragePct = coverageTimeline.coverage;
  const slotMinutes = coverageTimeline.slotMinutes ?? 15;
  const slotsPerDay = coverageTimeline.slotsPerDay ?? Math.round(1440 / slotMinutes);
  const coverageTone = coveragePct >= 95
    ? (d ? "text-green-400" : "text-green-600")
    : coveragePct >= 80
      ? (d ? "text-yellow-400" : "text-yellow-600")
      : (d ? "text-red-400" : "text-red-600");

  const missingTotal = (coverageTimeline.missingData ?? 0) + (coverageTimeline.missingTimestamp ?? 0);

  const legendItems = [
    {
      color: d ? "#22c55e" : "#16a34a",
      label: `${coverageTimeline.present.toLocaleString()} with data`,
    },
    {
      color: d ? "#ef4444" : "#dc2626",
      label: `${missingTotal.toLocaleString()} missing data`,
    },
  ];

  return (
    <div className={`${card} p-4 sm:p-5`} data-mc-chart-export="Interval Coverage">
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <p className={`text-xs font-bold uppercase tracking-wider ${d ? "text-slate-400" : "text-slate-500"}`}>
          Interval Coverage
          <span className={`ml-2 font-medium normal-case tracking-normal ${d ? "text-slate-500" : "text-slate-400"}`}>
            ({slotMinutes >= 60 ? "hourly" : "15-min"} · {slotsPerDay}/day)
          </span>
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          <DailyStatsPaginationControls
            d={d}
            showPagination={showPagination}
            page={page}
            totalPages={totalPages}
            rangeLabel={rangeLabel}
            onPageChange={setCoveragePage}
          />
          <span className={`text-[11px] font-semibold ${coverageTone}`}>
            {coveragePct}% covered
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-3 text-[11px]">
        {legendItems.map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: item.color }} />
            <span className={d ? "text-slate-300" : "text-slate-600"}>{item.label}</span>
          </span>
        ))}
      </div>
      <div
        className={`overflow-x-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}
        onMouseLeave={hideTip}
      >
        <div className="flex flex-col gap-[3px] min-w-[600px]">
          {visibleRows.map((day) => (
            <div key={day.key} className="flex gap-[2px] items-center">
              <div className={`w-20 text-[10px] font-medium text-right pr-2 shrink-0 ${d ? "text-slate-400" : "text-slate-500"}`}>
                {day.label}
              </div>
              <div className="flex gap-[2px] flex-1 min-w-0">
                {day.slots.map((slot, i) => {
                  const tooltip = formatCoverageSlotTooltip(slot, day.label, i * slotMinutes, slotMinutes);
                  return (
                    <div
                      key={i}
                      onMouseEnter={(e) => showTip(e, tooltip)}
                      onMouseMove={(e) => showTip(e, tooltip)}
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
