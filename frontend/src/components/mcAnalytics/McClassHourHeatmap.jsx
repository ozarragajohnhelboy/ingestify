import { heatCellColor, HEAT_GRADIENT_LEGEND, HEAT_MISSING_STYLE, HEAT_NEGATIVE_STYLE, missingStripeBackground, negativeStripeBackground } from "./utils.js";
import { formatChartValue } from "./McChartPrimitives.jsx";

export const CLASS_HEAT_INTERVAL_OPTIONS = [
  { id: "15m", label: "15 min", minutes: 15 },
  { id: "1h", label: "1 hr", minutes: 60 },
  { id: "1d", label: "Daily", minutes: 1440 },
];

/** Allowed class-heatmap intervals given the file's native resolution. */
export function classHeatIntervalOptionsForNative(minIntervalMinutes = 15) {
  const floor = Math.max(1, Number(minIntervalMinutes) || 15);
  return CLASS_HEAT_INTERVAL_OPTIONS.filter(
    (opt) => opt.id === "1d" || opt.minutes >= floor,
  );
}

export function defaultClassHeatInterval(minIntervalMinutes = 15) {
  const opts = classHeatIntervalOptionsForNative(minIntervalMinutes);
  return opts[0]?.id || "1h";
}

function cellDisplay(val) {
  if (val == null) return "—";
  if (val === undefined) return "";
  if (val === 0) return "0";
  return formatChartValue(val);
}

export default function McClassHourHeatmap({
  d,
  heatmap,
  title,
  exportLabel,
  interval,
  onIntervalChange,
  intervalOptions = CLASS_HEAT_INTERVAL_OPTIONS,
  minIntervalMinutes = 15,
}) {
  if (!heatmap?.grid?.length || !heatmap?.columns?.length) return null;

  const missingStyle = HEAT_MISSING_STYLE[d ? "dark" : "light"];
  const negativeStyle = HEAT_NEGATIVE_STYLE[d ? "dark" : "light"];
  const allowedOptions = intervalOptions.filter((opt) =>
    opt.id === "1d" || opt.minutes >= Math.max(1, Number(minIntervalMinutes) || 15),
  );
  const columns = heatmap.columns;
  const rows = heatmap.rows;
  const isTotalCol = (cIdx) => columns[cIdx]?.isTotal;
  const isTotalRow = (rIdx) => rows[rIdx]?.isTotal;

  return (
    <div className="w-full min-w-0" data-mc-chart-export={exportLabel || title}>
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        {title ? (
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-0 ${d ? "text-slate-400" : "text-slate-600"}`}>
            {title}
          </p>
        ) : <span />}
        {onIntervalChange ? (
          <label className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${d ? "text-slate-400" : "text-slate-500"}`}>
            Interval
            <select
              value={interval}
              onChange={(e) => onIntervalChange(e.target.value)}
              className={`text-[11px] rounded-md border px-2 py-1 font-semibold outline-none ${
                d ? "bg-slate-800 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"
              }`}
            >
              {allowedOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div
        className={`themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"} w-full min-w-0 overflow-x-auto overflow-y-auto max-h-[min(520px,65vh)] pr-1`}
      >
        <div className="flex w-full flex-col gap-[3px] min-w-[640px]">
          {/* Header: blank corner + FHWA1–13 + Total */}
          <div className={`flex gap-[3px] w-full items-end sticky top-0 z-10 pt-1 ${d ? "bg-slate-800" : "bg-white"}`}>
            <div className="w-[5.5rem] shrink-0" />
            {columns.map((col) => (
              <div
                key={col.key}
                className={`min-w-0 flex-1 h-16 relative text-[9px] font-semibold leading-none ${
                  col.isTotal
                    ? (d ? "text-sky-300" : "text-blue-700")
                    : (d ? "text-slate-400" : "text-slate-600")
                }`}
                title={col.title || col.label}
              >
                <span className="absolute bottom-0 left-1/2 -rotate-90 origin-left whitespace-nowrap">
                  {col.label}
                </span>
              </div>
            ))}
          </div>

          {rows.map((row, rIdx) => (
            <div key={row.key} className="flex gap-[3px] items-center w-full">
              <div
                className={`w-[5.5rem] shrink-0 text-[10px] font-semibold text-right pr-1.5 leading-tight whitespace-nowrap ${
                  row.isTotal
                    ? (d ? "text-sky-300" : "text-blue-700")
                    : (d ? "text-slate-300" : "text-slate-700")
                }`}
                title={row.label}
              >
                {row.label}
              </div>
              {columns.map((col, cIdx) => {
                const val = heatmap.grid[rIdx]?.[cIdx];
                const isMissing = val == null;
                const isInactive = val === undefined;
                const isZero = val === 0;
                const isNegative = !isMissing && !isInactive && val < 0;
                const totalish = isTotalCol(cIdx) || isTotalRow(rIdx);
                const cellTextColor = isMissing
                  ? missingStyle.text
                  : isNegative
                    ? negativeStyle.text
                    : isZero
                      ? (d ? "#ffffff" : "#1e293b")
                      : totalish
                        ? (d ? "#e0f2fe" : "#0f172a")
                        : "#0f172a";
                let cellColor = d ? "rgba(30,41,59,0.3)" : "rgba(241,245,249,0.6)";
                if (!isMissing && !isInactive && !isNegative) {
                  if (totalish) {
                    cellColor = d ? "rgba(56,189,248,0.22)" : "rgba(59,130,246,0.18)";
                  } else {
                    cellColor = heatCellColor(val, heatmap.max, heatmap.min ?? 0) ?? cellColor;
                  }
                }
                return (
                  <div
                    key={`${row.key}-${col.key}`}
                    title={`${row.label} · ${col.label} → ${
                      isMissing ? "Missing"
                        : isInactive ? "No records"
                          : `${Number(val).toLocaleString()} vehicles`
                    }`}
                    className={`min-w-0 flex-1 h-7 rounded-[3px] flex items-center justify-center cursor-pointer border ${
                      isMissing ? "hover:ring-1 hover:ring-slate-400" : isNegative ? "hover:ring-1 hover:ring-red-400" : "hover:ring-1 hover:ring-blue-400"
                    }`}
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
                    <span
                      className={`text-[8px] sm:text-[9px] font-bold leading-none pointer-events-none truncate px-0.5 ${totalish ? "font-extrabold" : ""}`}
                      style={{ color: cellTextColor }}
                    >
                      {cellDisplay(val)}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2 mt-3 flex-wrap">
        <span className={`text-[10px] font-semibold ${d ? "text-green-400" : "text-green-600"}`}>Low</span>
        <div className="w-24 h-2.5 rounded-full shrink-0" style={{ background: HEAT_GRADIENT_LEGEND }} />
        <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>High — {(heatmap.max ?? 0).toLocaleString()}</span>
        <span className="inline-block w-3 h-3 rounded-sm border-2 border-dashed shrink-0" style={{ background: missingStripeBackground(d), borderColor: missingStyle.border }} />
        <span className={`text-[10px] font-semibold ${d ? "text-slate-400" : "text-slate-500"}`}>Missing</span>
        <span className="inline-block w-3 h-3 rounded-sm border-2 border-dashed shrink-0" style={{ background: negativeStripeBackground(d), borderColor: negativeStyle.border }} />
        <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Negative</span>
      </div>
    </div>
  );
}
