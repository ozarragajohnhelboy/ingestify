import { useMemo, useState } from "react";
import { PeakStatsTable } from "../BtDataVisual.jsx";
import {
  buildPeakStatsTable,
  PEAK_STATS_PERIOD_OPTIONS,
} from "../../lib/peakStatsTable.js";
import { mcRowsToDataVisualFile } from "../../lib/mcRowsToDataVisualFile.js";
export default function McDeliverableDataTab({
  rows,
  dateFilter,
  selectedDays,
  d,
}) {
  const [peakPeriod, setPeakPeriod] = useState("ALL");

  const tableTheme = useMemo(
    () => ({
      text: d ? "text-slate-100" : "text-slate-900",
      textSub: d ? "text-slate-400" : "text-slate-600",
    }),
    [d],
  );

  const peakStatsTable = useMemo(() => {
    const file = mcRowsToDataVisualFile(rows);
    return buildPeakStatsTable(file, peakPeriod, dateFilter, selectedDays);
  }, [rows, peakPeriod, dateFilter, selectedDays]);

  const periodLabel =
    PEAK_STATS_PERIOD_OPTIONS.find((o) => o.id === peakPeriod)?.label || peakPeriod;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className={`text-[10px] font-semibold uppercase tracking-wider ${tableTheme.textSub}`}>
            Time
          </span>
          <select
            value={peakPeriod}
            onChange={(e) => setPeakPeriod(e.target.value)}
            className={`rounded-lg border px-2 py-1.5 text-xs font-medium outline-none ${
              d
                ? "bg-[#081423] border-[#2b4b76] text-slate-100"
                : "bg-white border-slate-300 text-slate-800"
            }`}
          >
            {PEAK_STATS_PERIOD_OPTIONS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <p className={`text-xs pb-1 ${tableTheme.textSub}`}>
          {peakStatsTable?.intervalRows?.length
            ? `${peakStatsTable.intervalRows.length} interval${peakStatsTable.intervalRows.length !== 1 ? "s" : ""} · ${periodLabel}`
            : `No intervals for ${periodLabel}`}
        </p>
      </div>
      <div
        className={`w-full overflow-hidden rounded-xl border ${
          d ? "bg-[#081020] border-[#1e3052]" : "bg-[#f4f7fb] border-[#c5d0de]"
        }`}
      >
        <PeakStatsTable table={peakStatsTable} periodLabel={periodLabel} theme={tableTheme} d={d} />
      </div>
    </div>
  );
}
