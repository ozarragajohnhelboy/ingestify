import { DAYS } from "./constants.js";
import { fmtHour, heatCellColor, HEAT_GRADIENT_LEGEND, HEAT_MISSING_STYLE, HEAT_NEGATIVE_STYLE, missingStripeBackground, negativeStripeBackground } from "./utils.js";
import { formatChartValue } from "./McChartPrimitives.jsx";

export default function McHeatmapGrid({ d, heatmap, title, exportLabel }) {
  const missingStyle = HEAT_MISSING_STYLE[d ? "dark" : "light"];
  const negativeStyle = HEAT_NEGATIVE_STYLE[d ? "dark" : "light"];
  const columns = heatmap.columns?.length
    ? heatmap.columns
    : Array.from({ length: 24 }, (_, h) => ({ slot: h, label: fmtHour(h) }));
  const colCount = columns.length;
  const cellW = colCount > 48 ? "w-8" : colCount > 24 ? "w-9" : "w-12";
  const headSize = colCount > 24 ? "text-[9px]" : "text-[11px]";
  const labelEvery = colCount > 48 ? 4 : colCount > 24 ? 2 : colCount > 8 ? 3 : 1;

  return (
    <div data-mc-chart-export={exportLabel || title}>
      {title && (
        <p className={`text-[10px] font-bold uppercase tracking-wider mb-3 ${d ? "text-slate-400" : "text-slate-600"}`}>
          {title}
        </p>
      )}
      <div className={`w-full overflow-x-auto ${d ? "mc-chart-scroll mc-chart-scroll--dark" : "mc-chart-scroll mc-chart-scroll--light"}`}>
        <div className="inline-flex flex-col gap-1 min-w-max">
          <div className="flex gap-1">
            <div className="w-14" />
            {columns.map((col, h) => (
              <div key={col.slot ?? h} className={`${cellW} text-center leading-none ${headSize} ${d ? "text-slate-400" : "text-slate-600"}`}>
                {h % labelEvery === 0 ? col.label : ""}
              </div>
            ))}
          </div>
          {DAYS.map((day, dow) => {
            if (!heatmap.activeDays?.[dow]) return null;
            return (
              <div key={day} className="flex gap-1 items-center">
                <div className={`w-14 text-[12px] font-medium text-right pr-2 ${d ? "text-slate-300" : "text-slate-700"}`}>{day}</div>
                {columns.map((col, h) => {
                  const val = heatmap.grid[h]?.[dow];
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
                  const slotLabel = col.label || fmtHour(h);
                  return (
                    <div
                      key={col.slot ?? h}
                      title={isMissing
                        ? `${day} ${slotLabel} → Missing data (gap)`
                        : isInactive
                          ? `${day} ${slotLabel} → No records`
                          : `${day} ${slotLabel} → ${val.toLocaleString()} vehicles${isNegative ? " (negative)" : ""}`}
                      className={`${cellW} h-9 rounded hover:ring-2 ${
                        isMissing ? "hover:ring-slate-400" : isNegative ? "hover:ring-red-400" : "hover:ring-blue-400"
                      } cursor-pointer border-2 flex items-center justify-center`}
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
                      <span className="text-[9px] font-bold leading-none pointer-events-none" style={{ color: cellTextColor }}>
                        {isMissing ? "—" : isInactive ? "" : isZero ? "0" : formatChartValue(val)}
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })}
          <div className="flex items-center gap-2 mt-3 pl-12 flex-wrap">
            <span className={`text-[10px] font-semibold ${d ? "text-green-400" : "text-green-600"}`}>Low (Green)</span>
            <div className="w-24 h-2.5 rounded-full" style={{ background: HEAT_GRADIENT_LEGEND }} />
            <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>High (Red) - {(heatmap.max ?? 0).toLocaleString()}</span>
            <span
              className="ml-2 inline-block w-3 h-3 rounded-sm border-2 border-dashed"
              style={{ background: missingStripeBackground(d), borderColor: missingStyle.border }}
            />
            <span className={`text-[10px] font-semibold ${d ? "text-slate-400" : "text-slate-500"}`}>Missing</span>
            <span
              className="inline-block w-3 h-3 rounded-sm border-2 border-dashed"
              style={{ background: negativeStripeBackground(d), borderColor: negativeStyle.border }}
            />
            <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Negative</span>
          </div>
        </div>
      </div>
    </div>
  );
}
