import { ChartTypeDropdown } from "./McChartPrimitives.jsx";

export default function McComparisonTab({
  d,
  theme,
  direction = "all",
  chartTypes,
  setChartType,
  showChartTypeOptions = true,
  directionComparisonData,
  renderMultiSeries,
}) {
  const { card, secTitle } = theme;
  const showDir1 = direction === "all" || String(direction) === "1";
  const showDir2 = direction === "all" || String(direction) === "2";
  const seriesKeys = [
    ...(showDir1 ? ["dir1"] : []),
    ...(showDir2 ? ["dir2"] : []),
  ];
  const seriesLabels = [
    ...(showDir1 ? ["Direction 1"] : []),
    ...(showDir2 ? ["Direction 2"] : []),
  ];
  const seriesColors = [
    ...(showDir1 ? [d ? "#f59e0b" : "#d97706"] : []),
    ...(showDir2 ? [d ? "#8b5cf6" : "#7c3aed"] : []),
  ];

  return (
    <div className="space-y-4">
      <div className={`${card} p-4`}>
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <p className={secTitle + " mb-0"}>
            {direction === "all" ? "Direction 1 vs Direction 2" : `Direction ${direction}`}
          </p>
          {showChartTypeOptions && (
            <ChartTypeDropdown chartKey="dirComparison" value={chartTypes.dirComparison} onChange={(v) => setChartType("dirComparison", v)} d={d} />
          )}
        </div>
        {seriesKeys.length > 0 ? (
          renderMultiSeries(
            chartTypes.dirComparison,
            directionComparisonData,
            seriesKeys,
            seriesLabels,
            seriesColors,
            260,
            "label",
            { showDataLabels: false },
          )
        ) : (
          <p className={`text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>No direction data for the current filter.</p>
        )}
      </div>
      <div className={`grid gap-3 ${showDir1 && showDir2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}>
        {showDir1 ? (
          <div className={`${card} px-4 py-3`}>
            <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-amber-500" : "text-amber-600"}`}>Direction 1</p>
            <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{directionComparisonData.reduce((sum, item) => sum + item.dir1, 0).toLocaleString()}</p>
            <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
          </div>
        ) : null}
        {showDir2 ? (
          <div className={`${card} px-4 py-3`}>
            <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-purple-500" : "text-purple-600"}`}>Direction 2</p>
            <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{directionComparisonData.reduce((sum, item) => sum + item.dir2, 0).toLocaleString()}</p>
            <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
