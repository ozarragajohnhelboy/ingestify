import { estimatePeakLabelWidth, placePeakClassChartLabel } from "../../lib/peakClassChartLabel.js";

/** Single in-plot peak callout beside the marker: count + "Class peak". */
export function PeakClassChartLabel({ viewBox, name, value, fill }) {
  const nameText = name ? `${name} peak` : "peak";
  const valueText = value != null && value !== "" ? String(value) : "";
  const pos = placePeakClassChartLabel(viewBox, {
    labelWidth: Math.max(
      estimatePeakLabelWidth(nameText),
      estimatePeakLabelWidth(valueText),
    ),
  });

  return (
    <text
      fill={fill}
      fontSize={10}
      fontWeight={700}
      textAnchor={pos.textAnchor}
      pointerEvents="none"
    >
      {valueText ? (
        <tspan x={pos.x} y={pos.valueY}>
          {valueText}
        </tspan>
      ) : null}
      <tspan x={pos.x} y={pos.nameY}>
        {nameText}
      </tspan>
    </text>
  );
}
