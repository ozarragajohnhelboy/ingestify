import { DAYS } from "./constants.js";
import { fmtHour, heatCellColor, HEAT_GRADIENT_LEGEND } from "./utils.js";
import { formatChartValue } from "./McChartPrimitives.jsx";
import { ChartTypeDropdown } from "./McChartPrimitives.jsx";
import McVolumeOverTimeChart from "./McVolumeOverTimeChart.jsx";

export default function McOverviewTab({
  d,
  theme,
  kind,
  chartTypes,
  setChartType,
  showChartTypeOptions = true,
  volumeAnomalies,
  heatmap,
  classIntervalSeries,
  renderSingleSeries,
  renderMultiSeries,
}) {
  const { card, secTitle, palette } = theme;

  return (
    <div className="space-y-4">
      <McVolumeOverTimeChart
        d={d}
        theme={theme}
        chartTypes={chartTypes}
        setChartType={setChartType}
        showChartTypeOptions={showChartTypeOptions}
        volumeAnomalies={volumeAnomalies}
        renderSingleSeries={renderSingleSeries}
      />

      <div className={`${card} p-4`} data-mc-chart-export="Hour x Day Heatmap">
        <p className={secTitle}>Traffic Pattern — Hour × Day of Week</p>
        <div className={`w-full overflow-x-auto ${d ? "mc-chart-scroll mc-chart-scroll--dark" : "mc-chart-scroll mc-chart-scroll--light"}`}>
          <div className="inline-flex flex-col gap-1 min-w-max">
            <div className="flex gap-1">
              <div className="w-12" />
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className={`w-10 text-center text-[10px] leading-none ${d ? "text-slate-500" : "text-slate-400"}`}>
                  {h % 3 === 0 ? fmtHour(h) : ""}
                </div>
              ))}
            </div>
            {DAYS.map((day, dow) => {
              if (!heatmap.activeDays[dow]) return null;
              return (
                <div key={day} className="flex gap-1 items-center">
                  <div className={`w-12 text-[11px] font-medium text-right pr-2 ${d ? "text-slate-400" : "text-slate-500"}`}>{day}</div>
                  {Array.from({ length: 24 }, (_, h) => {
                    const val = heatmap.grid[h][dow];
                    const isMissing = val == null;
                    const isInactive = val === undefined;
                    const isZero = val === 0;
                    const isNegative = !isMissing && !isInactive && val < 0;
                    const cellTextColor = isMissing
                      ? (d ? "#f87171" : "#dc2626")
                      : isZero
                        ? (d ? "#ffffff" : "#1e293b")
                        : "#0f172a";
                    let cellColor = d ? "rgba(30,41,59,0.3)" : "rgba(241,245,249,0.6)";
                    if (!isMissing && !isInactive) {
                      cellColor = heatCellColor(val, heatmap.max, heatmap.min ?? 0) ?? cellColor;
                    }
                    return (
                      <div key={h}
                        title={isMissing
                          ? `${day} ${fmtHour(h)} → Missing data (gap)`
                          : isInactive
                            ? `${day} ${fmtHour(h)} → No records`
                            : `${day} ${fmtHour(h)} → ${val.toLocaleString()} vehicles${isNegative ? " (negative)" : ""}`}
                        className={`w-10 h-8 rounded hover:ring-2 ${isMissing ? "hover:ring-red-500" : isNegative ? "hover:ring-pink-400" : "hover:ring-blue-400"} cursor-pointer border-2 flex items-center justify-center`}
                        style={{
                          background: isMissing
                            ? `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 0px, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 3px, ${d ? "rgba(239,68,68,0.05)" : "rgba(220,38,38,0.03)"} 3px, ${d ? "rgba(239,68,68,0.05)" : "rgba(220,38,38,0.03)"} 6px)`
                            : cellColor,
                          borderColor: isMissing ? (d ? "#ef4444" : "#dc2626") : isNegative ? (d ? "#ec4899" : "#db2777") : "transparent",
                          borderStyle: isMissing ? "dashed" : "solid",
                          opacity: isInactive ? 0.35 : 1,
                        }}>
                        <span className="text-[8px] font-bold leading-none pointer-events-none" style={{ color: cellTextColor }}>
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
              <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>High (Red) - {heatmap.max.toLocaleString()}</span>
              <span className="ml-2 inline-block w-3 h-3 rounded-sm border-2 border-dashed" style={{ background: `repeating-linear-gradient(45deg, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 0px, ${d ? "rgba(239,68,68,0.3)" : "rgba(220,38,38,0.2)"} 2px, transparent 2px, transparent 5px)`, borderColor: d ? "#ef4444" : "#dc2626" }} />
              <span className={`text-[10px] font-semibold ${d ? "text-red-400" : "text-red-600"}`}>Missing</span>
              <span className="inline-block w-3 h-3 rounded-sm" style={{ backgroundColor: d ? "#ec4899" : "#db2777" }} />
              <span className={`text-[10px] font-semibold ${d ? "text-pink-400" : "text-pink-600"}`}>Negative</span>
            </div>
          </div>
        </div>
      </div>

      {kind === "class" && classIntervalSeries.keys.length > 0 && (
        <div className={`${card} p-4`}>
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <p className={secTitle + " mb-0"}>Class Type by Time Interval</p>
            {showChartTypeOptions && (
              <ChartTypeDropdown chartKey="classInterval" value={chartTypes.classInterval} onChange={(v) => setChartType("classInterval", v)} d={d} />
            )}
          </div>
          {renderMultiSeries(chartTypes.classInterval, classIntervalSeries.data, classIntervalSeries.keys, classIntervalSeries.keys, palette, 260)}
        </div>
      )}
    </div>
  );
}
