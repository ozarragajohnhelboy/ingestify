import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, LabelList } from "recharts";
import { ChartTypeDropdown, GapBadge, ClassTip, instantTooltipProps } from "./McChartPrimitives.jsx";
import McClassHourHeatmap from "./McClassHourHeatmap.jsx";
import { chartBarLabelFits } from "../../lib/zoomLayout.js";

function DirectionBarTip({ active, payload, d }) {
  if (!active || !payload?.length) return null;
  const entry = payload[0]?.payload || {};
  const count = Number(entry.count) || 0;
  return (
    <div className={`rounded-lg border px-3 py-2.5 text-xs shadow-lg max-w-[220px] ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-1 ${d ? "text-slate-200" : "text-slate-800"}`}>
        {entry.fullLabel || entry.label}
      </p>
      <p className="tabular-nums">
        <span className={`font-bold text-sm ${d ? "text-slate-100" : "text-slate-900"}`}>{count.toLocaleString()}</span>
        <span className={`ml-1 ${d ? "text-slate-400" : "text-slate-500"}`}>vehicles</span>
      </p>
    </div>
  );
}

function DirectionBarLabel({ x, y, width, value, d }) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return null;
  if (!chartBarLabelFits(width)) return null;
  return (
    <text
      x={x + width / 2}
      y={y - 6}
      fill={d ? "#94a3b8" : "#64748b"}
      textAnchor="middle"
      fontSize={10}
      fontWeight={600}
    >
      {n.toLocaleString()}
    </text>
  );
}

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
  hourOfDayDistribution,
  directionDistribution,
  classTypeHourHeatmap,
  intervalMinutes = 60,
  renderSingleSeries,
}) {
  const { card, secTitle, barColor } = theme;
  const hasDirectionChart = directionDistribution.length > 1;
  const showIntervalProfile = kind === "volume" && intervalMinutes < 1440;
  const showHourOfDay = !(kind === "volume" && intervalMinutes === 60);
  const intervalProfileTitle = intervalMinutes === 60
    ? "Hourly (24-Hour)"
    : intervalMinutes >= 60 && intervalMinutes % 60 === 0
      ? `${intervalMinutes / 60}-Hour Profile`
      : `${intervalMinutes}-min Profile`;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
        {kind === "class" && (
          <div className={`${card} p-4`}>
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <p className={secTitle + " mb-0"}>Class</p>
              {showChartTypeOptions && (
                <ChartTypeDropdown chartKey="classDistribution" value={chartTypes.classDistribution} onChange={(v) => setChartType("classDistribution", v)} d={d} />
              )}
            </div>
            {renderSingleSeries(chartTypes.classDistribution, classData, "count", "vehicles", barColor, 240, "label", (props) => <ClassTip {...props} d={d} totalCount={classTotalCount} />)}
          </div>
        )}

        {showIntervalProfile && (
          <div className={`${card} p-4 lg:col-span-2`}>
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <p className={secTitle + " mb-0"}>{intervalProfileTitle}</p>
                <GapBadge count={hourlyVolumeData.filter((r) => r.count == null).length} d={d} />
              </div>
              {showChartTypeOptions && (
                <ChartTypeDropdown chartKey="hourlyDistribution" value={chartTypes.hourlyDistribution} onChange={(v) => setChartType("hourlyDistribution", v)} d={d} />
              )}
            </div>
            {renderSingleSeries(chartTypes.hourlyDistribution, hourlyVolumeData, "count", "vehicles", d ? "#818cf8" : "#4f46e5", 220, "hour", null, true)}
          </div>
        )}

        {showHourOfDay && (
          <div className={`${card} p-4 ${kind === "volume" ? "lg:col-span-1" : ""}`}>
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <p className={secTitle + " mb-0"}>Time of Day</p>
            </div>
            {renderSingleSeries("bar", hourOfDayDistribution, "count", "vehicles", d ? "#38bdf8" : "#0ea5e9", 220, "label")}
          </div>
        )}

        {hasDirectionChart ? (
          <div className={`${card} p-4`}>
            <p className={secTitle}>Direction</p>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={directionDistribution} margin={{ top: 22, right: 8, bottom: 4, left: -6 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={d ? "#334155" : "#e2e8f0"} vertical={false} />
                <XAxis dataKey="label" tick={{ fill: d ? "#94a3b8" : "#64748b", fontSize: 11, fontWeight: 600 }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fill: d ? "#64748b" : "#94a3b8", fontSize: 10 }} tickLine={false} axisLine={false} width={48} />
                <Tooltip {...instantTooltipProps} content={(props) => <DirectionBarTip {...props} d={d} />} cursor={{ fill: d ? "rgba(148,163,184,0.12)" : "rgba(100,116,139,0.08)" }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={72}>
                  {directionDistribution.map((entry) => (
                    <Cell key={entry.label} fill={entry.fill} />
                  ))}
                  <LabelList dataKey="count" content={(props) => DirectionBarLabel({ ...props, d })} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : null}

        <div className={`${card} p-4 ${!hasDirectionChart && kind === "class" ? "" : !hasDirectionChart ? "lg:col-span-1" : ""}`}>
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <p className={secTitle + " mb-0"}>Day of Week</p>
            {showChartTypeOptions && (
              <ChartTypeDropdown chartKey="dayOfWeek" value={chartTypes.dayOfWeek} onChange={(v) => setChartType("dayOfWeek", v)} d={d} />
            )}
          </div>
          {renderSingleSeries(chartTypes.dayOfWeek, dayOfWeekData, "count", "vehicles", d ? "#2dd4bf" : "#0d9488", 240, "short")}
        </div>

        {kind === "class" && !hasDirectionChart && (
          <div className={`${card} p-4 flex items-center justify-center min-h-[240px] ${d ? "text-slate-500" : "text-slate-400"}`}>
            <p className="text-xs text-center px-4">Single direction in this file — direction breakdown is shown when both directions are present.</p>
          </div>
        )}
      </div>

      {kind === "class" && classTypeHourHeatmap?.grid?.length > 0 && (
        <div className={`${card} p-4`}>
          <McClassHourHeatmap
            d={d}
            heatmap={classTypeHourHeatmap}
            title={
              classTypeHourHeatmap.intervalMinutes >= 1440
                ? "Class Type × Day"
                : classTypeHourHeatmap.intervalMinutes >= 60
                  ? "Class Type × Hour"
                  : "Class Type × Interval"
            }
            exportLabel="Class Type by Time Interval"
          />
        </div>
      )}
      {kind === "class" && !(classTypeHourHeatmap?.grid?.length > 0) && (
        <div className={`${card} p-4`}>
          <p className={secTitle}>Class Type × Interval</p>
          <p className={`text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>
            No class-by-interval counts were found for this file.
          </p>
        </div>
      )}
    </div>
  );
}
