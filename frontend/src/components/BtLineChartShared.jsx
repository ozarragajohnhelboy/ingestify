import { Brush, XAxis, YAxis } from "recharts";
import {
  BT_LINE_CHART_LAYOUT,
  lineChartXAxisTick,
} from "../lib/btVisualColors.js";

export function lineChartBrushY() {
  const { height, brush } = BT_LINE_CHART_LAYOUT;
  return height - brush.height - brush.bottomGap;
}

export function BtLineChartXAxis({ axisColor }) {
  return (
    <XAxis
      dataKey="label"
      tick={lineChartXAxisTick(axisColor)}
      tickLine={false}
      axisLine={false}
      angle={-90}
      textAnchor="end"
      height={BT_LINE_CHART_LAYOUT.xAxis.height}
      tickMargin={BT_LINE_CHART_LAYOUT.xAxis.tickMargin}
      interval="preserveStartEnd"
    />
  );
}

export function BtLineChartYAxis({ axisColor }) {
  return (
    <YAxis
      tick={{ fill: axisColor, fontSize: 10 }}
      tickLine={false}
      axisLine={false}
    />
  );
}

export function BtLineChartBrush({
  accentStroke,
  d,
  startIndex,
  endIndex,
  onChange,
}) {
  return (
    <Brush
      dataKey="label"
      height={BT_LINE_CHART_LAYOUT.brush.height}
      y={lineChartBrushY()}
      stroke={accentStroke}
      travellerWidth={8}
      fill={d ? "#0f172a" : "#f8fafc"}
      startIndex={startIndex}
      endIndex={endIndex}
      onChange={onChange}
    />
  );
}
