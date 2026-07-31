import React from "react";
import { FHWA_NAMES } from "./constants.js";
import { fmtHour, heatCellColor, HEAT_GRADIENT_LEGEND, HEAT_MISSING_STYLE, HEAT_NEGATIVE_STYLE, missingStripeBackground, negativeStripeBackground } from "./utils.js";
import { formatChartValue } from "./McChartPrimitives.jsx";

export default function McClassHourHeatmap({ d, heatmap, title, exportLabel }) {
  if (!heatmap?.grid?.length) return null;

  const missingStyle = HEAT_MISSING_STYLE[d ? "dark" : "light"];
  const negativeStyle = HEAT_NEGATIVE_STYLE[d ? "dark" : "light"];
  const rowCount = heatmap.grid.filter((_, classIdx) => heatmap.activeClasses[classIdx]).length;

  return (
    <div className="w-full min-w-0 overflow-hidden" data-mc-chart-export={exportLabel || title}>
      {title && (
        <p className={`text-[10px] font-bold uppercase tracking-wider mb-3 ${d ? "text-slate-400" : "text-slate-600"}`}>
          {title}
        </p>
      )}
      <div className={`w-full min-w-0 overflow-x-auto ${d ? "mc-chart-scroll mc-chart-scroll--dark" : "mc-chart-scroll mc-chart-scroll--light"}`}>
        <div
          className="grid w-full min-w-[720px] gap-px"
          style={{
            gridTemplateColumns: "minmax(2.25rem, 5%) repeat(24, minmax(1.75rem, 1fr))",
            gridTemplateRows: `auto repeat(${rowCount}, minmax(1.5rem, 1fr))`,
          }}
        >
          <div />
          {Array.from({ length: 24 }, (_, h) => (
            <div
              key={`h-${h}`}
              className={`text-center text-[10px] leading-none truncate ${d ? "text-slate-400" : "text-slate-600"}`}
            >
              {h % 3 === 0 ? fmtHour(h) : ""}
            </div>
          ))}

          {heatmap.grid.map((hourRow, classIdx) => {
            if (!heatmap.activeClasses[classIdx]) return null;
            const classLabel = `C${classIdx + 1}`;
            return (
              <React.Fragment key={classLabel}>
                <div
                  className={`text-[10px] font-medium text-right pr-1.5 truncate self-center ${d ? "text-slate-300" : "text-slate-700"}`}
                  title={`${classLabel} — ${FHWA_NAMES[classIdx]}`}
                >
                  {classLabel}
                </div>
                {hourRow.map((val, h) => {
                  const isMissing = val == null;
                  const isInactive = val === undefined;
                  const isZero = val === 0;
                  const isNegative = !isMissing && !isInactive && val < 0;
                  const cellTextColor = isMissing
                    ? missingStyle.text
                    : isNegative
                      ? negativeStyle.text
                      : isZero
                        ? (d ? "#ffffff" : "#1e293b")
                        : "#0f172a";
                  let cellColor = d ? "rgba(30,41,59,0.3)" : "rgba(241,245,249,0.6)";
                  if (!isMissing && !isInactive && !isNegative) {
                    cellColor = heatCellColor(val, heatmap.max, heatmap.min ?? 0) ?? cellColor;
                  }
                  return (
                    <div
                      key={`${classLabel}-${h}`}
                      title={`${classLabel} ${fmtHour(h)} → ${
                        isMissing ? "Missing"
                          : isInactive ? "No records"
                            : `${val.toLocaleString()} vehicles`
                      }`}
                      className={`min-h-[1.5rem] rounded-sm hover:ring-1 ${
                        isMissing ? "hover:ring-slate-400" : isNegative ? "hover:ring-red-400" : "hover:ring-blue-400"
                      } cursor-pointer border flex items-center justify-center`}
                      style={{
                        background: isMissing
                          ? missingStripeBackground(d)
                          : isNegative
                            ? negativeStripeBackground(d)
                            : cellColor,
                        borderColor: isMissing ? missingStyle.border : isNegative ? negativeStyle.border : "transparent",
                        borderStyle: isMissing || isNegative ? "dashed" : "solid",
                        opacity: isInactive ? 0.35 : 1,
                      }}
                    >
                      <span className="text-[8px] sm:text-[9px] font-bold leading-none pointer-events-none truncate px-0.5" style={{ color: cellTextColor }}>
                        {isMissing ? "—" : isInactive ? "" : isZero ? "0" : formatChartValue(val)}
                      </span>
                    </div>
                  );
                })}
              </React.Fragment>
            );
          })}
        </div>

        <div className="flex items-center gap-2 mt-3 flex-wrap">
          <span className={`text-[10px] font-semibold ${d ? "text-green-400" : "text-green-600"}`}>Low</span>
          <div className="w-24 h-2.5 rounded-full shrink-0" style={{ background: HEAT_GRADIENT_LEGEND }} />
          <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>High — {heatmap.max.toLocaleString()}</span>
          <span className="inline-block w-3 h-3 rounded-sm border-2 border-dashed shrink-0" style={{ background: missingStripeBackground(d), borderColor: missingStyle.border }} />
          <span className={`text-[10px] font-semibold ${d ? "text-slate-400" : "text-slate-500"}`}>Missing</span>
          <span className="inline-block w-3 h-3 rounded-sm border-2 border-dashed shrink-0" style={{ background: negativeStripeBackground(d), borderColor: negativeStyle.border }} />
          <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Negative</span>
        </div>
      </div>
    </div>
  );
}
