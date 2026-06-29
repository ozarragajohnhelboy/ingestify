import { StatCard } from "./mcAnalytics/McChartPrimitives.jsx";
import { createChartRenderers } from "./mcAnalytics/chartRenderers.jsx";
import { getMcTheme } from "./mcAnalytics/theme.js";
import { resetFilters, useMcAnalyticsData } from "./mcAnalytics/useMcAnalyticsData.js";
import McFilterBar from "./mcAnalytics/McFilterBar.jsx";
import McOverviewTab from "./mcAnalytics/McOverviewTab.jsx";
import McDistributionTab from "./mcAnalytics/McDistributionTab.jsx";
import McComparisonTab from "./mcAnalytics/McComparisonTab.jsx";
import McPeakHoursTab from "./mcAnalytics/McPeakHoursTab.jsx";
import McDataQualityTab from "./mcAnalytics/McDataQualityTab.jsx";
import { MC_ANALYTICS_CHART_TYPE_OPTIONS_ENABLED } from "../lib/featureFlags.js";
import { useEffect } from "react";

export default function McAnalytics({ analyticsRows, d }) {
  const data = useMcAnalyticsData(analyticsRows, {
    chartTypeOptionsEnabled: MC_ANALYTICS_CHART_TYPE_OPTIONS_ENABLED,
  });
  const {
    setFileId,
    movement, setMovement,
    lane, setLane,
    classType, setClassType,
    direction, setDirection,
    dateFilter, setDateFilter,
    chartTab, setChartTab,
    hourRange, setHourRange,
    advPanel, setAdvPanel,
    timeInterval, setTimeInterval,
    minIntervalMinutes,
    selectedDays, setSelectedDays,
    dateRangeStart, setDateRangeStart,
    dateRangeEnd, setDateRangeEnd,
    setVolumeRange,
    setShowAnomaliesOnly,
    chartTypes, setChartType,
    activeFile, activeFileProjectId, activeFileLocationId, kind,
    movementFilterOptions, lanes, hideLaneFilter, availableDates,
    rows, stats,
    classData, classTotalCount,
    heatmap, classTypeHourHeatmap, directionComparisonData, dayOfWeekData,
    peakHoursData, hourlyVolumeData, hourOfDayDistribution, directionDistribution,
    detailInsights, summaryMetrics, dailyStatistics, suddenShiftMetrics, dataQuality, coverageTimeline, volumeAnomalies,
    noData,
  } = data;

  const theme = getMcTheme(d, heatmap);
  const { card } = theme;
  const { renderSingleSeries, renderMultiSeries } = createChartRenderers(theme);

  const handleResetFilters = () => resetFilters({
    setHourRange,
    setMovement,
    setLane,
    setClassType,
    setDirection,
    setDateFilter,
    setSelectedDays,
    setDateRangeStart,
    setDateRangeEnd,
    setVolumeRange,
    setShowAnomaliesOnly,
    setTimeInterval,
  });

  useEffect(() => {
    if (chartTab === "comparison" && kind !== "class") {
      setChartTab("overview");
    }
  }, [chartTab, kind, setChartTab]);

  if (!analyticsRows.length) {
    return (
      <div className={`${card} px-4 py-10 text-center`}>
        <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
          No analytics data available — only successfully processed files with count data appear here.
        </p>
      </div>
    );
  }

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "breakdown", label: "Breakdown" },
    ...(kind === "class" ? [{ id: "comparison", label: "Dir Comparison" }] : []),
    { id: "peakhours", label: "Peak Hours" },
    { id: "quality", label: "Data Quality", badge: dataQuality.totalIssues > 0 ? dataQuality.totalIssues : null },
  ];

  return (
    <div id="mc-analytics-report" className="space-y-4">
      <McFilterBar
        d={d}
        theme={theme}
        analyticsRows={analyticsRows}
        activeFile={activeFile}
        activeFileProjectId={activeFileProjectId}
        activeFileLocationId={activeFileLocationId}
        kind={kind}
        movementFilterOptions={movementFilterOptions}
        lanes={lanes}
        hideLaneFilter={hideLaneFilter}
        availableDates={availableDates}
        movement={movement}
        setMovement={setMovement}
        lane={lane}
        setLane={setLane}
        classType={classType}
        setClassType={setClassType}
        dateFilter={dateFilter}
        setDateFilter={setDateFilter}
        setFileId={setFileId}
        setDirection={setDirection}
        advPanel={advPanel}
        setAdvPanel={setAdvPanel}
        hourRange={hourRange}
        setHourRange={setHourRange}
        timeInterval={timeInterval}
        setTimeInterval={setTimeInterval}
        minIntervalMinutes={minIntervalMinutes}
        selectedDays={selectedDays}
        setSelectedDays={setSelectedDays}
        dateRangeStart={dateRangeStart}
        setDateRangeStart={setDateRangeStart}
        dateRangeEnd={dateRangeEnd}
        setDateRangeEnd={setDateRangeEnd}
        rows={rows}
        stats={stats}
        dataQuality={dataQuality}
        onResetFilters={handleResetFilters}
      />

      {noData ? (
        <div className={`${card} px-4 py-10 text-center`}>
          <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
            No data matches the current filters.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" data-mc-chart-export="Summary Statistics">
            <StatCard label="Total Count" value={stats.total.toLocaleString()} d={d} />
            <StatCard label="Avg Count/Hour" value={stats.avg.toLocaleString()} d={d} />
            <StatCard label="Peak Hour" value={stats.peakLabel} sub={stats.peakCount ? `${stats.peakCount.toLocaleString()} vehicles` : undefined} d={d} />
            <StatCard label="Date Range" value={stats.dateRange} d={d} />
          </div>

          <div className={`flex gap-1 rounded-xl border overflow-hidden ${d ? "bg-slate-800/30 border-slate-700/50" : "bg-slate-50 border-slate-200"}`}>
            {tabs.map((tab) => (
              <button key={tab.id} onClick={() => setChartTab(tab.id)}
                className={`flex-1 px-4 py-2 text-xs font-semibold transition-all duration-150 relative ${
                  chartTab === tab.id
                    ? d ? "bg-slate-700 text-slate-100" : "bg-white text-slate-900 shadow-sm"
                    : d ? "text-slate-400 hover:text-slate-200" : "text-slate-600 hover:text-slate-900"
                }`}>
                {tab.label}
                {tab.badge != null && (
                  <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold ${d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-700"}`}>{tab.badge}</span>
                )}
              </button>
            ))}
          </div>

          {chartTab === "overview" && (
            <McOverviewTab
              d={d}
              theme={theme}
              kind={kind}
              chartTypes={chartTypes}
              setChartType={setChartType}
              showChartTypeOptions={MC_ANALYTICS_CHART_TYPE_OPTIONS_ENABLED}
              volumeAnomalies={volumeAnomalies}
              heatmap={heatmap}
              renderSingleSeries={renderSingleSeries}
            />
          )}

          {chartTab === "breakdown" && (
            <McDistributionTab
              d={d}
              theme={theme}
              kind={kind}
              chartTypes={chartTypes}
              setChartType={setChartType}
              showChartTypeOptions={MC_ANALYTICS_CHART_TYPE_OPTIONS_ENABLED}
              classData={classData}
              classTotalCount={classTotalCount}
              hourlyVolumeData={hourlyVolumeData}
              dayOfWeekData={dayOfWeekData}
              hourOfDayDistribution={hourOfDayDistribution}
              directionDistribution={directionDistribution}
              classTypeHourHeatmap={classTypeHourHeatmap}
              renderSingleSeries={renderSingleSeries}
            />
          )}

          {chartTab === "comparison" && kind === "class" && (
            <McComparisonTab
              d={d}
              theme={theme}
              direction={direction}
              chartTypes={chartTypes}
              setChartType={setChartType}
              showChartTypeOptions={MC_ANALYTICS_CHART_TYPE_OPTIONS_ENABLED}
              directionComparisonData={directionComparisonData}
              renderMultiSeries={renderMultiSeries}
            />
          )}

          {chartTab === "peakhours" && (
            <McPeakHoursTab
              d={d}
              theme={theme}
              kind={kind}
              rows={rows}
              minIntervalMinutes={minIntervalMinutes}
              peakHoursData={peakHoursData}
              detailInsights={detailInsights}
              dailyStatistics={dailyStatistics}
            />
          )}

          {chartTab === "quality" && (
            <McDataQualityTab
              d={d}
              theme={theme}
              dataQuality={dataQuality}
              suddenShiftMetrics={suddenShiftMetrics}
              coverageTimeline={coverageTimeline}
            />
          )}
        </>
      )}
    </div>
  );
}
