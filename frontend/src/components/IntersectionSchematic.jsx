/**
 * Legged intersection schematic shared by the legs canvas and the
 * View Traffic Flow panel, so both draw the same roads under the same arrows.
 */
import { APPROACH_OPPOSITE } from "../lib/pinDirectionList.js";
import { APPROACH_ARM, SVG_SIZE } from "./FlowArrowsCanvas.jsx";

export const LEG_LABEL = { north: "N", south: "S", east: "E", west: "W" };

export const LEG_LEN = APPROACH_ARM + 62;

/**
 * True-compass leg tips: north is up, matching the map compass.
 * (Arrow layouts use the flipped TMC space in FlowArrowsCanvas — this is the
 * schematic road geometry only.)
 */
export const LEG_TIP = {
  north: { x: 200, y: 200 - LEG_LEN },
  south: { x: 200, y: 200 + LEG_LEN },
  east: { x: 200 + LEG_LEN, y: 200 },
  west: { x: 200 - LEG_LEN, y: 200 },
};

/** Rotate a schematic point around the intersection centre. */
export function rotateAboutCentre(pt, angleDeg) {
  const rad = ((Number(angleDeg) || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = pt.x - 200;
  const dy = pt.y - 200;
  return { x: 200 + dx * cos - dy * sin, y: 200 + dx * sin + dy * cos };
}

/** Asphalt lane arm drawn from the hub out to the true-compass leg tip. */
function LaneArm({ approach, d }) {
  const asphalt = d ? "#334155" : "#64748b";
  const edge = d ? "#94a3b8" : "#e2e8f0";
  const paint = d ? "#fbbf24" : "#facc15";
  const curb = d ? "#0f172a" : "#334155";
  const halfW = 26;
  const laneHalf = 13;
  const hubR = 40;
  const tip = LEG_TIP[approach];
  if (!tip) return null;
  const isNS = approach === "north" || approach === "south";

  if (isNS) {
    const sign = approach === "north" ? -1 : 1;
    const yHub = 200 + sign * hubR;
    const y1 = Math.min(yHub, tip.y);
    const y2 = Math.max(yHub, tip.y);
    return (
      <g>
        <rect x={200 - halfW} y={y1} width={halfW * 2} height={y2 - y1} fill={asphalt} />
        <line x1={200 - halfW} y1={y1} x2={200 - halfW} y2={y2} stroke={curb} strokeWidth="3" />
        <line x1={200 + halfW} y1={y1} x2={200 + halfW} y2={y2} stroke={curb} strokeWidth="3" />
        <line
          x1={200}
          y1={y1 + 4}
          x2={200}
          y2={y2 - 4}
          stroke={paint}
          strokeWidth="2.5"
          strokeDasharray="12 9"
        />
        <line x1={200 - laneHalf} y1={y1 + 4} x2={200 - laneHalf} y2={y2 - 4} stroke={edge} strokeWidth="1" strokeDasharray="5 11" opacity="0.55" />
        <line x1={200 + laneHalf} y1={y1 + 4} x2={200 + laneHalf} y2={y2 - 4} stroke={edge} strokeWidth="1" strokeDasharray="5 11" opacity="0.55" />
      </g>
    );
  }

  const sign = approach === "east" ? 1 : -1;
  const xHub = 200 + sign * hubR;
  const x1 = Math.min(xHub, tip.x);
  const x2 = Math.max(xHub, tip.x);
  return (
    <g>
      <rect x={x1} y={200 - halfW} width={x2 - x1} height={halfW * 2} fill={asphalt} />
      <line x1={x1} y1={200 - halfW} x2={x2} y2={200 - halfW} stroke={curb} strokeWidth="3" />
      <line x1={x1} y1={200 + halfW} x2={x2} y2={200 + halfW} stroke={curb} strokeWidth="3" />
      <line
        x1={x1 + 4}
        y1={200}
        x2={x2 - 4}
        y2={200}
        stroke={paint}
        strokeWidth="2.5"
        strokeDasharray="12 9"
      />
      <line x1={x1 + 4} y1={200 - laneHalf} x2={x2 - 4} y2={200 - laneHalf} stroke={edge} strokeWidth="1" strokeDasharray="5 11" opacity="0.55" />
      <line x1={x1 + 4} y1={200 + laneHalf} x2={x2 - 4} y2={200 + laneHalf} stroke={edge} strokeWidth="1" strokeDasharray="5 11" opacity="0.55" />
    </g>
  );
}

/** Compass letter at the end of a leg — stays upright while roads tilt. */
function LegTipLabel({ side, angleDeg, d }) {
  const base = LEG_TIP[side];
  if (!base) return null;
  const at = rotateAboutCentre(base, angleDeg);
  const w = 30;
  const h = 22;
  return (
    <g>
      <rect
        x={at.x - w / 2}
        y={at.y - h / 2}
        width={w}
        height={h}
        rx={6}
        fill={d ? "#0b1730" : "#ffffff"}
        stroke={d ? "#64748b" : "#334155"}
        strokeWidth="1.75"
      />
      <text
        x={at.x}
        y={at.y + 5}
        textAnchor="middle"
        fill={d ? "#e2e8f0" : "#0f172a"}
        fontSize="13"
        fontWeight="800"
        fontFamily="system-ui,sans-serif"
      >
        {LEG_LABEL[side]}
      </text>
    </g>
  );
}

/**
 * @param {string[]} sides — physical legs (already flipped from travel direction)
 * @param {number} angleDeg — per-pin road tilt (manual), not shared corridor
 */
export function IntersectionSchematic({ locCode, sides, extraLegs, angleDeg, d }) {
  const hubFill = d ? "#334155" : "#64748b";
  const hubStroke = d ? "#0f172a" : "#334155";
  const legCount = (sides || []).length;
  const spin = `rotate(${angleDeg || 0} 200 200)`;

  return (
    <svg
      viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden
    >
      <g transform={spin}>
        {(sides || []).map((side) => (
          <LaneArm key={`arm-${side}`} approach={side} d={d} />
        ))}

        {(extraLegs || []).map((leg) => {
          const side = APPROACH_OPPOSITE[leg.approach] || leg.approach;
          const tip = LEG_TIP[side];
          if (!tip) return null;
          const fill = d ? "#475569" : "#94a3b8";
          const off = 46;
          if (side === "north" || side === "south") {
            return (
              <rect
                key={`extra-${leg.id}`}
                x={200 - off - 7}
                y={Math.min(200, tip.y)}
                width={14}
                height={Math.abs(tip.y - 200)}
                fill={fill}
                opacity="0.6"
              />
            );
          }
          return (
            <rect
              key={`extra-${leg.id}`}
              x={Math.min(200, tip.x)}
              y={200 - off - 7}
              width={Math.abs(tip.x - 200)}
              height={14}
              fill={fill}
              opacity="0.6"
            />
          );
        })}

        <rect
          x="160"
          y="160"
          width="80"
          height="80"
          rx="6"
          fill={hubFill}
          stroke={hubStroke}
          strokeWidth="3"
        />
      </g>

      <text
        x="200"
        y="197"
        textAnchor="middle"
        fill="#f8fafc"
        fontSize="20"
        fontWeight="800"
        fontFamily="ui-monospace,monospace"
      >
        {locCode || "—"}
      </text>
      <text
        x="200"
        y="217"
        textAnchor="middle"
        fill={d ? "#cbd5e1" : "#e2e8f0"}
        fontSize="10"
        fontWeight="700"
        fontFamily="system-ui,sans-serif"
      >
        {legCount}-leg
      </text>

      {(sides || []).map((side) => (
        <LegTipLabel key={`tip-${side}`} side={side} angleDeg={angleDeg} d={d} />
      ))}
    </svg>
  );
}
