import { useRef } from "react";
import { Brush, XAxis, YAxis } from "recharts";
import {
  BT_LINE_CHART_LAYOUT,
  lineChartXAxisTick,
} from "../lib/btVisualColors.js";

export function lineChartBrushY() {
  const { height, brush } = BT_LINE_CHART_LAYOUT;
  return height - brush.height - brush.bottomGap;
}

export function BtLineChartXAxis({ axisColor, pointCount }) {
  const showEveryTick = pointCount != null && pointCount <= 16;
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
      interval={showEveryTick ? 0 : "preserveStartEnd"}
      minTickGap={showEveryTick ? 0 : 8}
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
  data = [],
  startIndex = 0,
  endIndex,
  onChange,
}) {
  const orderRef = useRef(0);
  const boundsRef = useRef({ min: Infinity, max: -Infinity });
  const resolvedEndIndex = endIndex ?? Math.max(data.length - 1, 0);

  orderRef.current = 0;
  boundsRef.current = { min: Infinity, max: -Infinity };

  const renderTraveller = (props) => {
    const { x, y, width, height } = props;
    const isStart = orderRef.current++ % 2 === 0;

    const bounds = boundsRef.current;
    bounds.min = Math.min(bounds.min, x);
    bounds.max = Math.max(bounds.max, x + width);

    const idx = isStart ? startIndex : resolvedEndIndex;
    const label = data[Math.min(Math.max(idx, 0), Math.max(data.length - 1, 0))]?.label ?? "";

    const pad = 4;
    const leftRoom = x - bounds.min;
    const rightRoom = bounds.max - (x + width);
    const toRight = rightRoom >= leftRoom;

    return (
      <g>
        <rect
          x={x}
          y={y}
          width={width}
          height={height}
          rx={2}
          fill={d ? "#0f172a" : "#f8fafc"}
          stroke={accentStroke}
          strokeWidth={1}
        />
        {label ? (
          <text
            x={toRight ? x + width + pad : x - pad}
            y={y + height / 2}
            textAnchor={toRight ? "start" : "end"}
            dominantBaseline="central"
            fontSize={10}
            fill={accentStroke}
            style={{ pointerEvents: "none" }}
          >
            {label}
          </text>
        ) : null}
      </g>
    );
  };

  return (
    <Brush
      className="bt-line-chart-brush"
      dataKey="label"
      height={BT_LINE_CHART_LAYOUT.brush.height}
      y={lineChartBrushY()}
      stroke={accentStroke}
      travellerWidth={8}
      fill={d ? "#0f172a" : "#f8fafc"}
      startIndex={startIndex}
      endIndex={resolvedEndIndex}
      onChange={onChange}
      traveller={renderTraveller}
    />
  );
}
