import { ChartTypeDropdown } from "./McChartPrimitives.jsx";

export default function McComparisonTab({
  d,
  theme,
  chartTypes,
  setChartType,
  showChartTypeOptions = true,
  directionComparisonData,
  renderMultiSeries,
}) {
  const { card, secTitle } = theme;

  return (
    <div className="space-y-4">
      <div className={`${card} p-4`}>
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <p className={secTitle + " mb-0"}>Direction 1 vs Direction 2</p>
          {showChartTypeOptions && (
            <ChartTypeDropdown chartKey="dirComparison" value={chartTypes.dirComparison} onChange={(v) => setChartType("dirComparison", v)} d={d} />
          )}
        </div>
        {renderMultiSeries(chartTypes.dirComparison, directionComparisonData, ["dir1", "dir2"], ["Direction 1", "Direction 2"], [d ? "#f59e0b" : "#d97706", d ? "#8b5cf6" : "#7c3aed"], 260, "label", { showDataLabels: false })}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className={`${card} px-4 py-3`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-amber-500" : "text-amber-600"}`}>Direction 1</p>
          <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{directionComparisonData.reduce((sum, item) => sum + item.dir1, 0).toLocaleString()}</p>
          <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
        </div>
        <div className={`${card} px-4 py-3`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-purple-500" : "text-purple-600"}`}>Direction 2</p>
          <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{directionComparisonData.reduce((sum, item) => sum + item.dir2, 0).toLocaleString()}</p>
          <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
        </div>
      </div>
    </div>
  );
}
