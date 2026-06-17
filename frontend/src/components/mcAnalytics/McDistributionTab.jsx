import { ChartTypeDropdown, GapBadge, ClassTip } from "./McChartPrimitives.jsx";

export default function McDistributionTab({
  d,
  theme,
  kind,
  chartTypes,
  setChartType,
  showChartTypeOptions = true,
  classData,
  classTotalCount,
  hourlyVolumeData,
  dayOfWeekData,
  renderSingleSeries,
}) {
  const { card, secTitle, barColor } = theme;

  return (
    <div className={`grid gap-4 grid-cols-1 ${kind === "class" ? "lg:grid-cols-2" : ""}`}>
      {kind === "class" && (
        <div className={`${card} p-4`}>
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <p className={secTitle + " mb-0"}>Class Distribution</p>
            {showChartTypeOptions && (
              <ChartTypeDropdown chartKey="classDistribution" value={chartTypes.classDistribution} onChange={(v) => setChartType("classDistribution", v)} d={d} />
            )}
          </div>
          {renderSingleSeries(chartTypes.classDistribution, classData, "count", "vehicles", barColor, 240, "label", (props) => <ClassTip {...props} d={d} totalCount={classTotalCount} />)}
        </div>
      )}
      {kind === "volume" && (
        <div className={`${card} p-4 lg:col-span-2`}>
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <p className={secTitle + " mb-0"}>Hourly Distribution (24-Hour)</p>
              <GapBadge count={hourlyVolumeData.filter((r) => r.count == null).length} d={d} />
            </div>
            {showChartTypeOptions && (
              <ChartTypeDropdown chartKey="hourlyDistribution" value={chartTypes.hourlyDistribution} onChange={(v) => setChartType("hourlyDistribution", v)} d={d} />
            )}
          </div>
          {renderSingleSeries(chartTypes.hourlyDistribution, hourlyVolumeData, "count", "vehicles", d ? "#818cf8" : "#4f46e5", 220, "hour", null, true)}
        </div>
      )}
      <div className={`${card} p-4`}>
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <p className={secTitle + " mb-0"}>Day of Week Distribution</p>
          {showChartTypeOptions && (
            <ChartTypeDropdown chartKey="dayOfWeek" value={chartTypes.dayOfWeek} onChange={(v) => setChartType("dayOfWeek", v)} d={d} />
          )}
        </div>
        {renderSingleSeries(chartTypes.dayOfWeek, dayOfWeekData, "count", "vehicles", d ? "#2dd4bf" : "#0d9488", 240, "short")}
      </div>
    </div>
  );
}
