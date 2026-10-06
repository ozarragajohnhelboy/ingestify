import { StatCard } from "./mcAnalytics/McChartPrimitives.jsx";
import { createChartRenderers } from "./mcAnalytics/chartRenderers.jsx";
import { getMcTheme } from "./mcAnalytics/theme.js";
import { resetFilters, useMcAnalyticsData } from "./mcAnalytics/useMcAnalyticsData.js";
import McFilterBar from "./mcAnalytics/McFilterBar.jsx";
import McOverviewTab from "./mcAnalytics/McOverviewTab.jsx";
import McDistributionTab from "./mcAnalytics/McDistributionTab.jsx";
import McComparisonTab from "./mcAnalytics/McComparisonTab.jsx";
import McDeliverableDataTab from "./mcAnalytics/McDeliverableDataTab.jsx";
import McPeakHoursTab from "./mcAnalytics/McPeakHoursTab.jsx";
import McDataQualityTab from "./mcAnalytics/McDataQualityTab.jsx";
import SegmentedTabs from "./SegmentedTabs.jsx";
import { MC_ANALYTICS_CHART_TYPE_OPTIONS_ENABLED } from "../lib/featureFlags.js";
import { Component, useEffect } from "react";

class McAnalyticsErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    const d = this.props.d;
    return (
      <div className={`rounded-xl border px-4 py-8 text-center ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
        <p className={`text-sm font-semibold ${d ? "text-slate-200" : "text-slate-800"}`}>
          Analytics could not be displayed for this file.
        </p>
        <p className={`mt-1 text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>
          File results are still available. Try another file or re-upload if this continues.
        </p>
      </div>
    );
  }
}

function McAnalyticsBody({ analyticsRows, d, variant = "metrocount" }) {
  const isDeliverableAnalytics = variant === "deliverable";
  const files = Array.isArray(analyticsRows) ? analyticsRows : [];
  const data = useMcAnalyticsData(files, {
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
    intervalMinutes,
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
    hourlyVolumeData, hourOfDayDistribution, directionDistribution,
    detailInsights, summaryMetrics, dailyStatistics, suddenShiftMetrics, dataQuality, coverageTimeline, volumeAnomalies,
    peakMode, setPeakMode,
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
    minIntervalMinutes,
  });

  useEffect(() => {
    if (chartTab === "comparison" && (kind !== "class" || isDeliverableAnalytics)) {
      setChartTab("overview");
    }
  }, [chartTab, kind, setChartTab, isDeliverableAnalytics]);

  if (!files.length) {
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
    ...(!isDeliverableAnalytics && kind === "class"
      ? [{ id: "comparison", label: "Dir Comparison" }]
      : []),
    ...(isDeliverableAnalytics ? [{ id: "datatable", label: "Data Table" }] : []),
    { id: "peakhours", label: "Peak Hours" },
    { id: "quality", label: "Data Quality", badge: dataQuality?.totalIssues > 0 ? dataQuality.totalIssues : null },
  ];

  return (
    <div id="mc-analytics-report" className="space-y-4">
      <McFilterBar
        d={d}
        theme={theme}
        analyticsRows={files}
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
            <StatCard
              label={intervalMinutes >= 1440 ? "Avg Count/Day" : intervalMinutes === 60 ? "Avg Count/Hour" : "Avg Count/Interval"}
              value={stats.avg.toLocaleString()}
              d={d}
            />
            <StatCard
              label={intervalMinutes >= 1440 ? "Peak Day" : intervalMinutes === 60 ? "Peak Hour" : "Peak Interval"}
              value={stats.peakLabel}
              sub={stats.peakCount ? `${stats.peakCount.toLocaleString()} vehicles` : undefined}
              d={d}
            />
            <StatCard label="Date Range" value={stats.dateRange} d={d} />
          </div>

          <SegmentedTabs tabs={tabs} activeId={chartTab} onChange={setChartTab} d={d} />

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
              intervalMinutes={intervalMinutes}
              renderSingleSeries={renderSingleSeries}
            />
          )}

          {chartTab === "comparison" && kind === "class" && !isDeliverableAnalytics && (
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

          {chartTab === "datatable" && isDeliverableAnalytics && (
            <McDeliverableDataTab
              rows={rows}
              dateFilter={dateFilter}
              selectedDays={selectedDays}
              d={d}
            />
          )}

          {chartTab === "peakhours" && (
            <McPeakHoursTab
              d={d}
              theme={theme}
              kind={kind}
              rows={rows}
              minIntervalMinutes={minIntervalMinutes}
              intervalMinutes={intervalMinutes}
              detailInsights={detailInsights}
              dailyStatistics={dailyStatistics}
              peakMode={peakMode}
              setPeakMode={setPeakMode}
              dateFilter={dateFilter}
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

export default function McAnalytics({ analyticsRows, d, variant = "metrocount" }) {
  return (
    <McAnalyticsErrorBoundary d={d}>
      <McAnalyticsBody analyticsRows={analyticsRows} d={d} variant={variant} />
    </McAnalyticsErrorBoundary>
  );
}
