import { useEffect, useRef, useState } from "react";
import {
  approachMovementSummary,
  boundFigureLegend,
  boundFigureTurnSwatches,
  FIGURE_BOUND_ALL,
  FIGURE_BOUND_ALL_LABEL,
  formatPinSlotValue,
  isFigureBoundAll,
} from "../lib/pinDirectionList.js";

function FigureLegendTurns({ turns, d }) {
  if (!turns?.length) return null;
  return (
    <ul
      data-testid="figure-legend-turns"
      className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5"
    >
      {turns.map((t) => (
        <li key={t.code} className="flex min-w-0 items-center gap-1.5 text-[11px]">
          <span
            className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
            style={{ background: t.color }}
            aria-hidden
          />
          <span className="font-mono font-bold tabular-nums">{t.code}</span>
          <span className={d ? "text-slate-400" : "text-slate-500"}>{t.label}</span>
        </li>
      ))}
    </ul>
  );
}

function BoundFigureLegend({ bound, northApproach, d }) {
  const boxCls = `mt-2.5 rounded-md border px-2 py-2 ${
    d ? "border-[#1e3052] bg-[#07111f]" : "border-slate-200 bg-slate-50"
  }`;
  const titleCls = `text-[10px] font-bold uppercase tracking-wide ${d ? "text-slate-400" : "text-slate-500"}`;
  const bodyCls = `mt-1 text-[11px] leading-snug ${d ? "text-slate-200" : "text-slate-700"}`;
  if (isFigureBoundAll(bound)) {
    return (
      <div className={boxCls}>
        <p className={titleCls}>Figure legend</p>
        <p className={bodyCls}>
          Highlighted arrows on the figure are{" "}
          <span className="font-bold">all bounds</span>
          {" "}(NB, SB, EB, WB).
        </p>
        <FigureLegendTurns turns={boundFigureTurnSwatches()} d={d} />
      </div>
    );
  }
  const legend = boundFigureLegend(bound, northApproach);
  if (!legend) return null;
  return (
    <div className={boxCls}>
      <p className={titleCls}>Figure legend</p>
      <p className={bodyCls}>
        Highlighted arrows on the figure are{" "}
        <span className="font-bold">{legend.bound}</span>
        {" "}({legend.travelName}), entering from the{" "}
        <span className="font-bold">{legend.entryLetter}</span> leg.
      </p>
      <FigureLegendTurns turns={legend.turns} d={d} />
    </div>
  );
}

/**
 * NB / SB / EB / WB tabs + movement totals table (NL NT NR …).
 * Shared by legs summary panel and the pin info box.
 *
 * When onBoundSelect is set (Grid figure): click selects a bound for L/R/U arrows;
 * click the same bound again to clear (back to through-only default).
 */
export function ApproachSummaryTable({
  file,
  fromMin,
  toMin,
  d,
  compact = false,
  className = "",
  onBoundSelect = null,
  showFigureLegend = false,
  /** When true, clicks bubble to a parent card (Iterate Mode summary list). */
  allowParentFocus = false,
  /** Physical approach currently labeled North (display remap only). */
  northApproach = null,
}) {
  const summary = approachMovementSummary(file, fromMin, toMin);
  const figureMode = typeof onBoundSelect === "function";
  /** null in figure mode = no bound selected (through default on the schematic). */
  const [bound, setBound] = useState(() => (
    figureMode ? null : (summary?.[0]?.bound || "NB")
  ));
  const onBoundSelectRef = useRef(onBoundSelect);
  onBoundSelectRef.current = onBoundSelect;

  useEffect(() => {
    if (!summary?.length) {
      if (figureMode) setBound(null);
      return;
    }
    if (bound && bound !== FIGURE_BOUND_ALL_LABEL && !summary.some((s) => s.bound === bound)) {
      if (figureMode) {
        setBound(null);
        onBoundSelectRef.current?.(null, null);
      } else {
        setBound(summary[0].bound);
      }
    }
  }, [summary, bound, figureMode]);

  if (!summary.length) {
    return (
      <p className={`px-1 py-2 text-center text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
        No movement totals in this period.
      </p>
    );
  }

  const allSelected = bound === FIGURE_BOUND_ALL_LABEL;
  const active = allSelected
    ? null
    : ((bound && summary.find((s) => s.bound === bound)) || summary[0]);
  const tables = allSelected ? summary : (active ? [active] : []);
  const btnPad = compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs";
  const cellPad = compact ? "px-1.5 py-1 text-[11px]" : "px-2 py-1.5 text-xs";

  const pickBound = (row, e) => {
    if (!allowParentFocus) {
      e?.stopPropagation?.();
    }
    e?.preventDefault?.();
    // Figure mode: click same bound again to unselect (through arrows only).
    if (figureMode && bound === row.bound) {
      setBound(null);
      onBoundSelect?.(null, null);
      return;
    }
    setBound(row.bound);
    // Pin info box does not pass onBoundSelect — tabs switch the table only.
    onBoundSelect?.(row.approach, row.bound);
  };

  const pickAll = (e) => {
    pickBound({ bound: FIGURE_BOUND_ALL_LABEL, approach: FIGURE_BOUND_ALL }, e);
  };

  return (
    <div
      className={className}
      onMouseDown={allowParentFocus ? undefined : (e) => e.stopPropagation()}
      onClick={allowParentFocus ? undefined : (e) => e.stopPropagation()}
    >
      <div className="mb-2 flex flex-wrap gap-1">
        {figureMode ? (
          <button
            type="button"
            onMouseDown={allowParentFocus ? undefined : (e) => {
              e.stopPropagation();
            }}
            onPointerDown={allowParentFocus ? undefined : (e) => {
              e.stopPropagation();
            }}
            onClick={pickAll}
            className={`rounded-md border font-bold ${btnPad} ${
              allSelected
                ? d
                  ? "border-blue-400/60 bg-blue-500/20 text-blue-100"
                  : "border-blue-400 bg-blue-50 text-blue-800"
                : d
                  ? "border-[#1e3052] text-slate-300 hover:bg-[#122447]"
                  : "border-slate-300 text-slate-600 hover:bg-slate-50"
            }`}
          >
            All
          </button>
        ) : null}
        {summary.map((row) => {
          const on = bound != null && row.bound === bound;
          return (
            <button
              key={row.bound}
              type="button"
              onMouseDown={allowParentFocus ? undefined : (e) => {
                e.stopPropagation();
              }}
              onPointerDown={allowParentFocus ? undefined : (e) => {
                e.stopPropagation();
              }}
              onClick={(e) => pickBound(row, e)}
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

      {figureMode && bound == null ? (
        <p
          data-testid="bound-select-hint"
          className={`mb-2 text-[11px] leading-snug ${d ? "text-slate-300" : "text-slate-600"}`}
        >
          Click the bound buttons to view the traffic flow count data.
        </p>
      ) : null}

      <div
        data-testid={allSelected ? "bound-all-tables" : undefined}
        className={allSelected ? "grid grid-cols-2 gap-2" : undefined}
      >
      {tables.map((row) => (
        row?.turns?.length ? (
          <div key={row.bound} className={allSelected ? "min-w-0" : ""}>
            {allSelected ? (
              <p className={`mb-1 text-[10px] font-bold uppercase tracking-wide ${d ? "text-slate-400" : "text-slate-500"}`}>
                {row.bound}
              </p>
            ) : null}
            <table className="w-full border-collapse text-center font-mono tabular-nums">
              <thead>
                <tr>
                  {row.turns.map((t) => (
                    <th
                      key={`h-${row.bound}-${t.code}`}
                      className={`border font-semibold ${allSelected ? "px-1 py-0.5 text-[10px]" : cellPad} ${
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
                  {row.turns.map((t) => (
                    <td
                      key={`v-${row.bound}-${t.code}`}
                      className={`border ${allSelected ? "px-1 py-0.5 text-[10px]" : cellPad} ${
                        d ? "border-[#1e3052] text-amber-200" : "border-slate-200 text-slate-900"
                      }`}
                    >
                      {formatPinSlotValue(t.value)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        ) : null
      ))}
      </div>

      {showFigureLegend && bound ? (
        <BoundFigureLegend bound={allSelected ? FIGURE_BOUND_ALL : (active?.approach || bound)} northApproach={northApproach} d={d} />
      ) : null}
    </div>
  );
}

export default ApproachSummaryTable;
