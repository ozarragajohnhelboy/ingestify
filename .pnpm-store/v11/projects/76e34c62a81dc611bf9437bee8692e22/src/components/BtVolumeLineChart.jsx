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
import { buildBtVolumeAnomalyChart } from "../lib/btVolumeAnomalies.js";
import {
  BT_VIS_ANOMALY,
  BT_LINE_CHART_LAYOUT,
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

function BtVolumeLineChartLegend({ d, theme, hasMissing, hasAnomaly }) {
  const items = [
    { label: "Default line", color: d ? "#0ea5e9" : "#2563eb", show: true },
    { label: "Missing / null", color: d ? "#64748b" : "#94a3b8", show: hasMissing, dashed: true },
    { label: "Rise / drop / flatline", color: BT_VIS_ANOMALY, show: hasAnomaly },
  ].filter((item) => item.show);

  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-1 mb-2 text-[10px] ${theme.textSub}`}>
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span
            className="inline-block w-5 h-0.5 rounded-full"
            style={{
              backgroundColor: item.dashed ? "transparent" : item.color,
              borderTop: item.dashed ? `2px dashed ${item.color}` : undefined,
              height: item.dashed ? 0 : undefined,
            }}
          />
          <span>{item.label}</span>
        </span>
      ))}
    </div>
  );
}

export function BtVolumeLineChart({
  intervals,
  values,
  movement,
  theme,
  d,
  rangeStart,
  rangeEnd,
  onRangeChange,
}) {
  const colors = lineChartTheme(d);
  const volumeChart = useMemo(
    () => buildBtVolumeAnomalyChart(intervals, values),
    [intervals, values],
  );

  const dataLen = volumeChart.data.length;
  const brushStart = rangeStart ?? 0;
  const brushEnd = rangeEnd ?? Math.max(dataLen - 1, 0);
  const visibleAnomalies = useMemo(
    () =>
      volumeChart.anomalies.filter(
        (anomaly) => anomaly.index >= brushStart && anomaly.index <= brushEnd,
      ),
    [volumeChart.anomalies, brushStart, brushEnd],
  );
  const nullCount = useMemo(
    () =>
      volumeChart.data
        .slice(brushStart, brushEnd + 1)
        .filter((row) => row.count == null).length,
    [volumeChart.data, brushStart, brushEnd],
  );

  const handleBrushChange = (brushData) => {
    if (!onRangeChange || !brushData) return;
    const { startIndex, endIndex } = brushData;
    if (typeof startIndex !== "number" || typeof endIndex !== "number") return;
    onRangeChange(startIndex, endIndex);
  };

  if (!volumeChart.data.length) {
    return (
      <p className={`text-sm text-center py-8 ${theme.textSub}`}>
        No interval data available.
      </p>
    );
  }

  const missingText = missingCellText(d);

  return (
    <div className="w-full">
      <BtVolumeLineChartLegend
        d={d}
        theme={theme}
        hasMissing={nullCount > 0}
        hasAnomaly={visibleAnomalies.length > 0}
      />

      <div className="flex items-center justify-end gap-2 mb-2 flex-wrap">
        {nullCount > 0 ? (
          <span
            className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
              d
                ? "bg-slate-700/40 border-slate-500/50 text-slate-300"
                : "bg-slate-100 border-slate-300 text-slate-600"
            }`}
          >
            {nullCount} missing interval{nullCount !== 1 ? "s" : ""}
          </span>
        ) : null}
        {visibleAnomalies.length > 0 ? (
          <span
            className="text-[10px] px-2 py-0.5 rounded-full border font-semibold"
            style={{
              color: BT_VIS_ANOMALY,
              borderColor: `${BT_VIS_ANOMALY}66`,
              backgroundColor: `${BT_VIS_ANOMALY}18`,
            }}
          >
            {visibleAnomalies.length} sudden change{visibleAnomalies.length !== 1 ? "s" : ""}
          </span>
        ) : null}
      </div>

      <ResponsiveContainer width="100%" height={BT_LINE_CHART_LAYOUT.height}>
        <ComposedChart data={volumeChart.data} margin={BT_LINE_CHART_LAYOUT.margin}>
          <defs>
            <linearGradient id="btVolumeAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={colors.accentColor} stopOpacity={0.3} />
              <stop offset="95%" stopColor={colors.accentColor} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke={colors.gridColor} />
          {volumeChart.gapSpans.map((span, i) => (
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
              const anomaly = visibleAnomalies.find((item) => item.index === data.index);
              return (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${
                    d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"
                  }`}
                >
                  <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>
                    {data.label}
                  </p>
                  {data.count == null ? (
                    <p style={{ color: missingText }}>
                      <strong>Missing</strong> <span style={{ opacity: 0.75 }}>(blank in CSV)</span>
                    </p>
                  ) : data.count < 0 ? (
                    <p style={{ color: negativeValueText(d) }}>
                      <strong>{Number(data.count).toLocaleString()}</strong> {movement || "count"}
                    </p>
                  ) : (
                    <p style={{ color: colors.accentColor }}>
                      <strong>{Number(data.count).toLocaleString()}</strong> {movement || "count"}
                    </p>
                  )}
                  {anomaly && anomaly.type !== "flatline" ? (
                    <p className="mt-1 text-[10px] font-semibold" style={{ color: BT_VIS_ANOMALY }}>
                      {anomaly.type === "spike" ? "Spike" : "Drop"}: {anomaly.baseline} → {anomaly.nextLevel} ({anomaly.change > 0 ? "+" : ""}{anomaly.pctChange}%)
                    </p>
                  ) : null}
                  {anomaly && anomaly.type === "flatline" ? (
                    <p className="mt-1 text-[10px] font-semibold" style={{ color: BT_VIS_ANOMALY }}>
                      Flatline: flat at 0 for {anomaly.length} interval{anomaly.length === 1 ? "" : "s"}
                    </p>
                  ) : null}
                </div>
              );
            }}
          />
          <Area
            type="linear"
            dataKey="count"
            name={movement || "count"}
            stroke={colors.accentStroke}
            strokeWidth={2}
            fill="url(#btVolumeAreaGrad)"
            dot={false}
            activeDot={{ r: 4, fill: colors.accentStroke }}
            connectNulls={false}
          />
          {(volumeChart.flatSegments || []).map((segment) => (
            <Line
              key={segment.key}
              type="linear"
              dataKey={segment.key}
              stroke={BT_VIS_ANOMALY}
              strokeWidth={4}
              fill="none"
              dot={false}
              activeDot={false}
              connectNulls
              isAnimationActive={false}
              legendType="none"
            />
          ))}
          {volumeChart.changeSegments.map((segment) => (
            <Line
              key={segment.key}
              type="linear"
              dataKey={segment.key}
              stroke={BT_VIS_ANOMALY}
              strokeWidth={4}
              fill="none"
              dot={false}
              activeDot={false}
              connectNulls={false}
              isAnimationActive={false}
              legendType="none"
            />
          ))}
          <BtLineChartBrush
            accentStroke={colors.accentStroke}
            d={d}
            data={volumeChart.data}
            startIndex={brushStart}
            endIndex={brushEnd}
            onChange={onRangeChange ? handleBrushChange : undefined}
          />
        </ComposedChart>
      </ResponsiveContainer>

      <div className={`mt-3 pt-3 border-t space-y-2 ${d ? "border-slate-700/50" : "border-slate-200"}`}>
        <p className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>
          Sudden Change Review
        </p>
        {visibleAnomalies.length > 0 ? (
          <div className={`space-y-1.5 max-h-28 overflow-y-auto ${d ? "themed-scroll themed-scroll--dark" : "themed-scroll themed-scroll--light"}`}>
            {visibleAnomalies.map((anomaly, idx) => (
              <div
                key={`${anomaly.type}-${anomaly.index}-${idx}`}
                className={`text-[11px] flex items-center gap-2 rounded-md px-2 py-1.5 ${
                  d ? "bg-slate-800/40 text-slate-300" : "bg-slate-50 text-slate-700"
                }`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: BT_VIS_ANOMALY }} />
                <span className="font-medium">{anomaly.label}</span>
                <span className="uppercase text-[9px] font-bold" style={{ color: BT_VIS_ANOMALY }}>
                  {anomaly.type}
                </span>
                {anomaly.type === "flatline" ? (
                  <span className={d ? "text-slate-400" : "text-slate-500"}>
                    flat at 0 from {anomaly.baseline.toLocaleString()} · {anomaly.length} interval{anomaly.length === 1 ? "" : "s"}
                  </span>
                ) : (
                  <>
                    <span className={d ? "text-slate-400" : "text-slate-500"}>
                      {anomaly.baseline.toLocaleString()} → {anomaly.nextLevel.toLocaleString()}
                    </span>
                    <span className="ml-auto font-semibold" style={{ color: BT_VIS_ANOMALY }}>
                      {anomaly.change > 0 ? "+" : "-"}{anomaly.pctChange}%
                    </span>
                  </>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className={`text-[11px] ${d ? "text-slate-400" : "text-slate-500"}`}>
            No sudden changes detected using baseline, absolute change, percentage change, and robust score checks.
          </p>
        )}
      </div>
    </div>
  );
}
