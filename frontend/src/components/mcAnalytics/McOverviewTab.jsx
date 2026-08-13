import McVolumeOverTimeChart from "./McVolumeOverTimeChart.jsx";
import McHeatmapGrid from "./McHeatmapGrid.jsx";

export default function McOverviewTab({
  d,
  theme,
  chartTypes,
  setChartType,
  showChartTypeOptions = true,
  volumeAnomalies,
  heatmap,
  renderSingleSeries,
}) {
  const { card, secTitle } = theme;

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

      <div className={`${card} p-4`}>
        <McHeatmapGrid
          d={d}
          heatmap={heatmap}
          title={
            heatmap?.intervalMinutes >= 1440
              ? "Traffic Pattern — Day of Week"
              : heatmap?.intervalMinutes >= 60
                ? "Traffic Pattern — Hour × Day of Week"
                : "Traffic Pattern — Interval × Day of Week"
          }
          exportLabel="Hour x Day Heatmap"
        />
      </div>
    </div>
  );
}
