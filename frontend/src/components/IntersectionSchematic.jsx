/**
 * Legged intersection schematic shared by the legs canvas and the
 * View Traffic Flow panel, so both draw the same roads under the same arrows.
 */
import { APPROACH_OPPOSITE } from "../lib/pinDirectionList.js";
import { APPROACH_ARM, SVG_SIZE } from "./FlowArrowsCanvas.jsx";

export const LEG_LABEL = { north: "N", south: "S", east: "E", west: "W" };

export const LEG_LEN = APPROACH_ARM + 74;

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

/** FHWA-style road paint — light pavement so colored arrows stay readable. No crosswalks. */
const ROAD = {
  asphalt: "#c5c5c5",
  edge: "#ffffff",
  yellow: "#e6c200",
  lane: "#ffffff",
};

/** Asphalt lane arm drawn from the hub out to the true-compass leg tip. */
function LaneArm({ approach }) {
  const halfW = 26;
  const laneHalf = 13;
  const yellowGap = 2.2;
  const hubR = 40;
  const tip = LEG_TIP[approach];
  if (!tip) return null;
  const isNS = approach === "north" || approach === "south";

  if (isNS) {
    const sign = approach === "north" ? -1 : 1;
    const yHub = 200 + sign * hubR;
    const y1 = Math.min(yHub, tip.y);
    const y2 = Math.max(yHub, tip.y);
    const yMark1 = y1 + 5;
    const yMark2 = y2 - 5;
    return (
      <g>
        <rect x={200 - halfW} y={y1} width={halfW * 2} height={y2 - y1} fill={ROAD.asphalt} />
        <line x1={200 - halfW} y1={y1} x2={200 - halfW} y2={y2} stroke={ROAD.edge} strokeWidth="2.25" />
        <line x1={200 + halfW} y1={y1} x2={200 + halfW} y2={y2} stroke={ROAD.edge} strokeWidth="2.25" />
        <line x1={200 - yellowGap} y1={yMark1} x2={200 - yellowGap} y2={yMark2} stroke={ROAD.yellow} strokeWidth="2" />
        <line x1={200 + yellowGap} y1={yMark1} x2={200 + yellowGap} y2={yMark2} stroke={ROAD.yellow} strokeWidth="2" />
        <line x1={200 - laneHalf} y1={yMark1} x2={200 - laneHalf} y2={yMark2} stroke={ROAD.lane} strokeWidth="1.6" strokeDasharray="7 8" />
        <line x1={200 + laneHalf} y1={yMark1} x2={200 + laneHalf} y2={yMark2} stroke={ROAD.lane} strokeWidth="1.6" strokeDasharray="7 8" />
      </g>
    );
  }

  const sign = approach === "east" ? 1 : -1;
  const xHub = 200 + sign * hubR;
  const x1 = Math.min(xHub, tip.x);
  const x2 = Math.max(xHub, tip.x);
  const xMark1 = x1 + 5;
  const xMark2 = x2 - 5;
  return (
    <g>
      <rect x={x1} y={200 - halfW} width={x2 - x1} height={halfW * 2} fill={ROAD.asphalt} />
      <line x1={x1} y1={200 - halfW} x2={x2} y2={200 - halfW} stroke={ROAD.edge} strokeWidth="2.25" />
      <line x1={x1} y1={200 + halfW} x2={x2} y2={200 + halfW} stroke={ROAD.edge} strokeWidth="2.25" />
      <line x1={xMark1} y1={200 - yellowGap} x2={xMark2} y2={200 - yellowGap} stroke={ROAD.yellow} strokeWidth="2" />
      <line x1={xMark1} y1={200 + yellowGap} x2={xMark2} y2={200 + yellowGap} stroke={ROAD.yellow} strokeWidth="2" />
      <line x1={xMark1} y1={200 - laneHalf} x2={xMark2} y2={200 - laneHalf} stroke={ROAD.lane} strokeWidth="1.6" strokeDasharray="7 8" />
      <line x1={xMark1} y1={200 + laneHalf} x2={xMark2} y2={200 + laneHalf} stroke={ROAD.lane} strokeWidth="1.6" strokeDasharray="7 8" />
    </g>
  );
}

export const ALL_LEG_SIDES = ["north", "south", "east", "west"];

/** Opacity for a leg whose bound total is 0 and that the user has not confirmed. */
const UNCONFIRMED_LEG_OPACITY = 0.2;

/**
 * Checkbox at the tip of a zero-volume leg: the CSV cannot tell "no such leg"
 * from "no traffic recorded", so the user confirms whether the leg is real.
 */
function LegConfirmCheckbox({ side, angleDeg, checked, onToggle, d }) {
  const base = LEG_TIP[side];
  if (!base) return null;
  const out = 1 + 12 / Math.hypot(base.x - 200, base.y - 200);
  const at = rotateAboutCentre(
    { x: 200 + (base.x - 200) * out, y: 200 + (base.y - 200) * out },
    angleDeg,
  );
  const s = 20;
  return (
    <g
      style={{ pointerEvents: "auto", cursor: "pointer" }}
      data-no-pan="1"
      role="checkbox"
      aria-checked={checked}
      aria-label={`${LEG_LABEL[side]} leg exists`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.(side, !checked);
      }}
    >
      <title>{checked ? "Leg confirmed — uncheck if it does not exist" : "No volume recorded — check if this leg exists"}</title>
      <rect
        x={at.x - s / 2}
        y={at.y - s / 2}
        width={s}
        height={s}
        rx={5}
        fill={checked ? "#16a34a" : d ? "#0b1730" : "#ffffff"}
        stroke={checked ? "#15803d" : "#94a3b8"}
        strokeWidth="2"
      />
      {checked ? (
        <path
          d={`M ${at.x - 5} ${at.y} L ${at.x - 1} ${at.y + 4} L ${at.x + 5} ${at.y - 4}`}
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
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
 * @param {string[]} sides — physical legs with volume (already flipped from travel direction)
 * @param {number} angleDeg — per-pin road tilt (manual), not shared corridor
 * @param {string[]} confirmedSides — zero-volume legs the user marked as real
 * @param {Function} onToggleSide — (side, next) => void; enables the leg checkboxes
 */
export function IntersectionSchematic({
  locCode,
  sides,
  extraLegs,
  angleDeg,
  confirmedSides = [],
  onToggleSide = null,
  d,
}) {
  const spin = `rotate(${angleDeg || 0} 200 200)`;

  // Draw all four legs. A leg with no volume in the CSV is shaded until the
  // user confirms it exists, so a 3-leg reading is a choice and not a guess.
  const withVolume = new Set(sides || []);
  const confirmed = new Set(confirmedSides || []);
  const zeroSides = ALL_LEG_SIDES.filter((s) => !withVolume.has(s));
  const legCount = withVolume.size + zeroSides.filter((s) => confirmed.has(s)).length;
  const legOpacity = (side) => (
    withVolume.has(side) || confirmed.has(side) ? 1 : UNCONFIRMED_LEG_OPACITY
  );

  return (
    <svg
      viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden={!onToggleSide}
    >
      <g transform={spin}>
        {ALL_LEG_SIDES.map((side) => (
          <g key={`arm-${side}`} opacity={legOpacity(side)}>
            <LaneArm approach={side} />
          </g>
        ))}

        {(extraLegs || []).map((leg) => {
          const side = APPROACH_OPPOSITE[leg.approach] || leg.approach;
          const tip = LEG_TIP[side];
          if (!tip) return null;
          const fill = ROAD.asphalt;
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
          rx="18"
          fill={ROAD.asphalt}
          stroke={ROAD.edge}
          strokeWidth="2.25"
        />
      </g>

      <text
        x="200"
        y="197"
        textAnchor="middle"
        fill="#1e293b"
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
        fill="#475569"
        fontSize="10"
        fontWeight="700"
        fontFamily="system-ui,sans-serif"
      >
        {legCount}-leg
      </text>

      {legCount === 0 ? (
        <g>
          <rect
            x="118"
            y="250"
            width="164"
            height="22"
            rx="11"
            fill={d ? "#7c2d12" : "#fef3c7"}
            stroke={d ? "#f59e0b" : "#d97706"}
            strokeWidth="1.5"
          />
          <text
            x="200"
            y="265"
            textAnchor="middle"
            fill={d ? "#fed7aa" : "#92400e"}
            fontSize="10"
            fontWeight="800"
            fontFamily="system-ui,sans-serif"
          >
            0 count in all bounds
          </text>
        </g>
      ) : null}

      {ALL_LEG_SIDES.map((side) => (
        <g key={`tip-${side}`} opacity={legOpacity(side)}>
          <LegTipLabel side={side} angleDeg={angleDeg} d={d} />
        </g>
      ))}

      {onToggleSide
        ? zeroSides.map((side) => (
          <LegConfirmCheckbox
            key={`confirm-${side}`}
            side={side}
            angleDeg={angleDeg}
            checked={confirmed.has(side)}
            onToggle={onToggleSide}
            d={d}
          />
        ))
        : null}
    </svg>
  );
}
