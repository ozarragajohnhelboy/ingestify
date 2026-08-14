import { useEffect, useState } from "react";
import {
  approachMovementSummary,
  formatPinSlotValue,
} from "../lib/pinDirectionList.js";

/**
 * NB / SB / EB / WB tabs + movement totals table (NL NT NR …).
 * Shared by legs summary panel and the pin info box.
 */
export function ApproachSummaryTable({
  file,
  fromMin,
  toMin,
  d,
  compact = false,
  className = "",
  onBoundSelect = null,
}) {
  const summary = approachMovementSummary(file, fromMin, toMin);
  const [bound, setBound] = useState(summary?.[0]?.bound || "NB");

  useEffect(() => {
    if (!summary?.length) return;
    if (!summary.some((s) => s.bound === bound)) {
      setBound(summary[0].bound);
    }
  }, [summary, bound]);

  if (!summary.length) {
    return (
      <p className={`px-1 py-2 text-center text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
        No movement totals in this period.
      </p>
    );
  }

  const active = summary.find((s) => s.bound === bound) || summary[0];
  const btnPad = compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs";
  const cellPad = compact ? "px-1.5 py-1 text-[11px]" : "px-2 py-1.5 text-xs";

  const pickBound = (row) => {
    setBound(row.bound);
    onBoundSelect?.(row.approach, row.bound);
  };

  return (
    <div className={className}>
      <div className="mb-2 flex flex-wrap gap-1">
        {summary.map((row) => {
          const on = row.bound === active.bound;
          return (
            <button
              key={row.bound}
              type="button"
              onClick={() => pickBound(row)}
              className={`rounded-md border font-bold ${btnPad} ${
                on
                  ? d
                    ? "border-blue-400/60 bg-blue-500/20 text-blue-100"
                    : "border-blue-400 bg-blue-50 text-blue-800"
                  : d
                    ? "border-[#1e3052] text-slate-300 hover:bg-[#122447]"
                    : "border-slate-300 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {row.bound}
            </button>
          );
        })}
      </div>

      {active?.turns?.length ? (
        <table className="w-full border-collapse text-center font-mono tabular-nums">
          <thead>
            <tr>
              {active.turns.map((t) => (
                <th
                  key={`h-${t.code}`}
                  className={`border font-semibold ${cellPad} ${
                    d ? "border-[#1e3052] text-slate-300" : "border-slate-200 text-slate-600"
                  }`}
                >
                  {t.code}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {active.turns.map((t) => (
                <td
                  key={`v-${t.code}`}
                  className={`border ${cellPad} ${
                    d ? "border-[#1e3052] text-amber-200" : "border-slate-200 text-slate-900"
                  }`}
                >
                  {formatPinSlotValue(t.value)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

export default ApproachSummaryTable;
