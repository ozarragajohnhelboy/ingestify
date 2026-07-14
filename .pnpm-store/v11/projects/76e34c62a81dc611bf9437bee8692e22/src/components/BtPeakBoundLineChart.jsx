import { useMemo } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { buildGapSpansForAllNull } from "../lib/btVolumeAnomalies.js";
import {
  formatIntervalClock12,
  PEAK_BOUND_COLORS,
  PEAK_BOUND_LABELS,
} from "../lib/peakStatsTable.js";
import {
  BT_LINE_CHART_LAYOUT,
  isBtNegativeValue,
  lineChartTheme,
  missingBandFill,
  missingBandStroke,
  missingCellText,
  negativeValueText,
} from "../lib/btVisualColors.js";
import {
  BtLineChartBrush,
  BtLineChartXAxis,
  BtLineChartYAxis,
} from "./BtLineChartShared.jsx";

function peakBoundColor(boundId, d) {
  const tone = PEAK_BOUND_COLORS[boundId];
  if (!tone) return d ? "#94a3b8" : "#64748b";
  return d ? tone.dark : tone.light;
}

function buildPeakBoundChartModel(intervals, seriesList) {
  const valueKeys = seriesList.map((s) => s.id);
  const data = (intervals || []).map((fullLabel, index) => {
    const row = {
      index,
      fullLabel,
      label: formatIntervalClock12(fullLabel),
    };
    seriesList.forEach((series) => {
      const raw = series.values?.[index];
      row[series.id] = raw == null ? null : Number(raw);
    });
    return row;
  });
  return {
    data,
    valueKeys,
    gapSpans: buildGapSpansForAllNull(data, valueKeys),
  };
}

function PeakBoundChartLegend({ seriesList, d, theme, hasMissing }) {
  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-1 mb-2 text-[10px] ${theme.textSub}`}>
      {seriesList.map((series) => (
        <span key={series.id} className="inline-flex items-center gap-1.5">
          <span
            className="inline-block w-5 h-0.5 rounded-full"
            style={{ backgroundColor: peakBoundColor(series.id, d) }}
          />
          <span>{PEAK_BOUND_LABELS[series.id] || series.label}</span>
        </span>
      ))}
      {hasMissing ? (
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block w-5 h-0.5 rounded-full"
            style={{ borderTop: `2px dashed ${d ? "#64748b" : "#94a3b8"}`, height: 0 }}
          />
          <span>Missing / null</span>
        </span>
      ) : null}
    </div>
  );
}

export function BtPeakBoundLineChart({ intervals, seriesList, theme, d }) {
  const colors = lineChartTheme(d);
  const chart = useMemo(
    () => buildPeakBoundChartModel(intervals, seriesList),
    [intervals, seriesList],
  );

  if (!intervals?.length || !seriesList?.length) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        Select at least one bound header to plot.
      </p>
    );
  }

  const nullCount = chart.data.filter((row) =>
    chart.valueKeys.every((key) => row[key] == null),
  ).length;
  const missingText = missingCellText(d);

  return (
    <div className="w-full">
      <PeakBoundChartLegend
        seriesList={seriesList}
        d={d}
        theme={theme}
        hasMissing={nullCount > 0}
      />

      {nullCount > 0 ? (
        <div className="flex items-center justify-end gap-2 mb-2 flex-wrap">
          <span
            className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
              d
                ? "bg-slate-700/40 border-slate-500/50 text-slate-300"
                : "bg-slate-100 border-slate-300 text-slate-600"
            }`}
          >
            {nullCount} missing interval{nullCount !== 1 ? "s" : ""}
          </span>
        </div>
      ) : null}

      <ResponsiveContainer width="100%" height={BT_LINE_CHART_LAYOUT.height}>
        <ComposedChart data={chart.data} margin={BT_LINE_CHART_LAYOUT.margin}>
          <defs>
            {seriesList.map((series) => {
              const stroke = peakBoundColor(series.id, d);
              return (
                <linearGradient
                  key={series.id}
                  id={`peakBoundAreaGrad-${series.id}`}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="5%" stopColor={stroke} stopOpacity={0.28} />
                  <stop offset="95%" stopColor={stroke} stopOpacity={0} />
                </linearGradient>
              );
            })}
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke={colors.gridColor} />
          {chart.gapSpans.map((span, i) => (
            <ReferenceArea
              key={`gap-${i}`}
              x1={span.x1}
              x2={span.x2}
              ifOverflow="extendDomain"
              fill={missingBandFill(d)}
              stroke={missingBandStroke(d)}
              strokeDasharray="4 3"
            />
          ))}
          <BtLineChartXAxis axisColor={colors.axisColor} />
          <BtLineChartYAxis axisColor={colors.axisColor} />
          <Tooltip
            isAnimationActive={false}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const data = payload[0]?.payload;
              if (!data) return null;
              const entries = seriesList
                .map((series) => {
                  const val = data[series.id];
                  if (val == null) return null;
                  return { series, val };
                })
                .filter(Boolean);
              const allMissing = entries.length === 0;
              return (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${
                    d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"
                  }`}
                >
                  <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>
                    {data.label}
                  </p>
                  {allMissing ? (
                    <p style={{ color: missingText }}>
                      <strong>Missing</strong> <span style={{ opacity: 0.75 }}>(blank in CSV)</span>
                    </p>
                  ) : (
                    entries.map(({ series, val }) => (
                      <p
                        key={series.id}
                        style={{
                          color: isBtNegativeValue(val) ? negativeValueText(d) : peakBoundColor(series.id, d),
                        }}
                      >
                        <strong>{Number(val).toLocaleString()}</strong>{" "}
                        {PEAK_BOUND_LABELS[series.id] || series.label}
                      </p>
                    ))
                  )}
                </div>
              );
            }}
          />
          {seriesList.map((series) => (
            <Area
              key={`area-${series.id}`}
              type="monotone"
              dataKey={series.id}
              stroke="none"
              fill={`url(#peakBoundAreaGrad-${series.id})`}
              connectNulls={false}
              isAnimationActive={false}
              legendType="none"
            />
          ))}
          {seriesList.map((series) => {
            const stroke = peakBoundColor(series.id, d);
            return (
              <Line
                key={`line-${series.id}`}
                type="monotone"
                dataKey={series.id}
                name={PEAK_BOUND_LABELS[series.id] || series.label}
                stroke={stroke}
                strokeWidth={2}
                fill="none"
                dot={false}
                activeDot={{ r: 4, fill: stroke }}
                connectNulls={false}
                isAnimationActive={false}
              />
            );
          })}
          <BtLineChartBrush
            accentStroke={colors.accentStroke}
            d={d}
            data={chart.data}
            startIndex={0}
            endIndex={Math.max(chart.data.length - 1, 0)}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
