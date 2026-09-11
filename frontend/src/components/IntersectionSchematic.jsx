/**
 * Legged intersection schematic shared by the legs canvas and the
 * View Traffic Flow panel, so both draw the same roads under the same arrows.
 */
import { APPROACH_OPPOSITE, formatPinSlotValue } from "../lib/pinDirectionList.js";
import {
  FLOW_SLOT_ORDER,
  SLOT_COORDS,
  slotFlowKind,
} from "../lib/flowCompareCore.js";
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

/** How far past the road tip the N/S/E/W letter sits (px along the arm). */
const LEG_TIP_LABEL_EXTRA_PX = 52;
/**
 * Confirm checkbox sits past the letter box (52 + half label + gap + half box)
 * so a disabled-leg check never covers N/S/E/W.
 */
const LEG_CONFIRM_CHECKBOX_EXTRA_PX = 84;
const LEG_CONFIRM_CHECKBOX_SIZE = 20;

/**
 * Checkbox at the tip of a zero-volume leg. Drawn in schematic space (inside spin)
 * so it stays on the named arm when the roads tilt. Counter-rotated like the
 * letter so both stay screen-upright and do not overlap when the corridor leans.
 */
function LegConfirmCheckbox({ side, checked, onToggle, angleDeg, d }) {
  const base = LEG_TIP[side];
  if (!base) return null;
  const dx = base.x - 200;
  const dy = base.y - 200;
  const len = Math.hypot(dx, dy) || 1;
  const at = {
    x: 200 + (dx / len) * (len + LEG_CONFIRM_CHECKBOX_EXTRA_PX),
    y: 200 + (dy / len) * (len + LEG_CONFIRM_CHECKBOX_EXTRA_PX),
  };
  const s = LEG_CONFIRM_CHECKBOX_SIZE;
  const rot = -(Number(angleDeg) || 0);
  return (
    <g
      transform={`translate(${at.x} ${at.y})`}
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
      <g transform={`rotate(${rot})`}>
        <rect
          x={-s / 2}
          y={-s / 2}
          width={s}
          height={s}
          rx={5}
          fill={checked ? "#16a34a" : d ? "#0b1730" : "#ffffff"}
          stroke={checked ? "#15803d" : "#94a3b8"}
          strokeWidth="2"
        />
        {checked ? (
          <path
            d={`M ${-5} 0 L ${-1} 4 L ${5} ${-4}`}
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}
      </g>
    </g>
  );
}

/**
 * Compass letter at the end of a leg — inside the road spin group so N stays on
 * the north arm when tilted. Text is counter-rotated to stay screen-upright.
 * Pushed past All Flow slot cells so N/S/E/W never covers In/Out chips.
 */
function LegTipLabel({ side, angleDeg, d }) {
  const tip = LEG_TIP[side];
  if (!tip) return null;
  const dx = tip.x - 200;
  const dy = tip.y - 200;
  const len = Math.hypot(dx, dy) || 1;
  const extra = LEG_TIP_LABEL_EXTRA_PX;
  const at = {
    x: 200 + (dx / len) * (len + extra),
    y: 200 + (dy / len) * (len + extra),
  };
  const w = 30;
  const h = 22;
  const rot = -(Number(angleDeg) || 0);
  return (
    <g transform={`translate(${at.x} ${at.y})`}>
      <g transform={`rotate(${rot})`}>
        <rect
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          rx={6}
          fill={d ? "#0b1730" : "#ffffff"}
          stroke={d ? "#64748b" : "#334155"}
          strokeWidth="1.75"
        />
        <text
          x={0}
          y={5}
          textAnchor="middle"
          fill={d ? "#e2e8f0" : "#0f172a"}
          fontSize="13"
          fontWeight="800"
          fontFamily="system-ui,sans-serif"
        >
          {LEG_LABEL[side]}
        </text>
      </g>
    </g>
  );
}

/**
 * One All Flow slot cell (NL/NT/…): number on top, in/out under it.
 * Placed via SLOT_COORDS so opposing legs face each other like Excel All Flow.
 * Drawn inside the spin group; text counter-rotated so it stays upright.
 * Pushed further toward tip than Excel coords so bound arrow values stay clear.
 */
function AllFlowSlotCell({ slotKey, value, angleDeg, d }) {
  // Match N/S tip inset for W/E (SLOT_COORDS puts W/E closer to the hub).
  const SCHEMATIC_SLOT = {
    NL: { x: 0.34, y: 0.06 },
    NT: { x: 0.66, y: 0.06 },
    SL: { x: 0.34, y: 0.94 },
    ST: { x: 0.66, y: 0.94 },
    WL: { x: 0.06, y: 0.34 },
    WT: { x: 0.06, y: 0.66 },
    EL: { x: 0.94, y: 0.34 },
    ET: { x: 0.94, y: 0.66 },
  };
  const c = SCHEMATIC_SLOT[slotKey] || SLOT_COORDS[slotKey];
  if (!c) return null;
  const kind = slotFlowKind(slotKey);
  if (!kind) return null;
  const x = c.x * SVG_SIZE;
  const y = c.y * SVG_SIZE;
  const w = 48;
  const h = 38;
  const rot = -(Number(angleDeg) || 0);
  const num = formatPinSlotValue(value);
  const isIn = kind === "in";
  // Corner tick pointing outward (same idea as Excel All Flow green triangles).
  const tick = (() => {
    const t = 7;
    if (slotKey === "NL" || slotKey === "NT") return `M ${-w / 2} ${-h / 2} L ${-w / 2 + t} ${-h / 2} L ${-w / 2} ${-h / 2 + t} Z`;
    if (slotKey === "SL" || slotKey === "ST") return `M ${-w / 2} ${h / 2} L ${-w / 2 + t} ${h / 2} L ${-w / 2} ${h / 2 - t} Z`;
    if (slotKey === "WL" || slotKey === "WT") return `M ${-w / 2} ${-h / 2} L ${-w / 2 + t} ${-h / 2} L ${-w / 2} ${-h / 2 + t} Z`;
    return `M ${w / 2} ${-h / 2} L ${w / 2 - t} ${-h / 2} L ${w / 2} ${-h / 2 + t} Z`;
  })();
  return (
    <g transform={`translate(${x} ${y})`} style={{ pointerEvents: "none" }}>
      <g transform={`rotate(${rot})`}>
        <rect
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          rx={4}
          fill={d ? "#0b1730" : "#ffffff"}
          stroke={d ? "#64748b" : "#94a3b8"}
          strokeWidth="1.25"
        />
        <path d={tick} fill="#15803d" />
        <text
          textAnchor="middle"
          y={-2}
          fill={d ? "#e2e8f0" : "#0f172a"}
          fontSize="12"
          fontWeight="800"
          fontFamily="ui-monospace,monospace"
        >
          {num}
        </text>
        <text
          textAnchor="middle"
          y={14}
          fill={isIn ? "#1d4ed8" : "#b45309"}
          fontSize="9"
          fontWeight="700"
          fontFamily="system-ui,sans-serif"
        >
          {kind}
        </text>
      </g>
    </g>
  );
}

function ConnectionSideHit({ side, taken, occupied = false, highlighted, onPick }) {
  const tip = LEG_TIP[side];
  if (!tip || !onPick) return null;
  const isNS = side === "north" || side === "south";
  const hubR = 42;
  const hitW = 52;
  const fill = taken
    ? "transparent"
    : highlighted
      ? "rgba(34, 211, 238, 0.22)"
      : "rgba(34, 211, 238, 0.06)";
  const stroke = taken ? "none" : highlighted ? "#22d3ee" : "rgba(34, 211, 238, 0.35)";
  return (
    <g
      style={{ pointerEvents: "auto", cursor: taken ? "not-allowed" : "pointer" }}
      data-no-pan="1"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!taken) onPick(side);
      }}
    >
      <title>
        {taken
          ? occupied
            ? `${LEG_LABEL[side]} is already connected`
            : `${LEG_LABEL[side]} is not an active road`
          : `Connect to ${LEG_LABEL[side]}`}
      </title>
      {isNS ? (
        <rect
          x={200 - hitW / 2}
          y={side === "north" ? tip.y : 200 + hubR}
          width={hitW}
          height={side === "north" ? 200 - hubR - tip.y : tip.y - 200 - hubR}
          fill={fill}
          stroke={stroke}
          strokeWidth={highlighted && !taken ? 2 : 1}
          rx="6"
        />
      ) : (
        <rect
          x={side === "west" ? tip.x : 200 + hubR}
          y={200 - hitW / 2}
          width={side === "west" ? 200 - hubR - tip.x : tip.x - 200 - hubR}
          height={hitW}
          fill={fill}
          stroke={stroke}
          strokeWidth={highlighted && !taken ? 2 : 1}
          rx="6"
        />
      )}
    </g>
  );
}

/**
 * @param {string[]} sides — physical legs with volume (already flipped from travel direction)
 * @param {number} angleDeg — per-pin road tilt (manual), not shared corridor
 * @param {string[]} confirmedSides — zero-volume legs the user marked as real
 * @param {Function} onToggleSide — (side, next) => void; enables the leg checkboxes
 * @param {Function} onPickConnectionSide — (side) => void; Edit Connections arm pick
 * @param {Record<string, boolean>} [occupiedSides] — N/S/E/W already used by a dash
 * @param {boolean} [connectionPickActive] — this loc is the pending destination
 * @param {Record<string, string>} [slotValues] — All Flow startSlotValues (NL/NT/…)
 * @param {"full"|"roads"|"slots"} [layer] — "roads" under arrows, "slots" above arrows
 */
export function IntersectionSchematic({
  locCode,
  sides,
  extraLegs,
  angleDeg,
  confirmedSides = [],
  onToggleSide = null,
  onPickConnectionSide = null,
  occupiedSides = null,
  connectionPickActive = false,
  slotValues = null,
  layer = "full",
  d,
}) {
  const spin = `rotate(${angleDeg || 0} 200 200)`;
  const drawRoads = layer === "full" || layer === "roads";
  const drawSlots = layer === "full" || layer === "slots";

  // Draw all four legs. A leg with no volume in the CSV is shaded until the
  // user confirms it exists, so a 3-leg reading is a choice and not a guess.
  const withVolume = new Set(sides || []);
  const confirmed = new Set(confirmedSides || []);
  const knownLegs = withVolume.size > 0 || confirmed.size > 0;
  const armActive = (side) => !knownLegs || withVolume.has(side) || confirmed.has(side);
  const zeroSides = ALL_LEG_SIDES.filter((s) => !withVolume.has(s));
  const legCount = withVolume.size + zeroSides.filter((s) => confirmed.has(s)).length;
  const legOpacity = (side) => (
    withVolume.has(side) || confirmed.has(side) ? 1 : UNCONFIRMED_LEG_OPACITY
  );
  const showSlots = drawSlots && slotValues && typeof slotValues === "object";

  return (
    <svg
      viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      aria-hidden={(!onToggleSide && !onPickConnectionSide) || layer === "slots"}
    >
      <g transform={spin}>
        {drawRoads ? (
          <>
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

            {/* N/S/E/W ride the same spin as the roads. */}
            {ALL_LEG_SIDES.map((side) => (
              <g key={`tip-${side}`} opacity={legOpacity(side)}>
                <LegTipLabel side={side} angleDeg={angleDeg} d={d} />
              </g>
            ))}

            {onPickConnectionSide
              ? ALL_LEG_SIDES.map((side) => (
                <ConnectionSideHit
                  key={`connect-${side}`}
                  side={side}
                  taken={Boolean(occupiedSides?.[side]) || !armActive(side)}
                  occupied={Boolean(occupiedSides?.[side])}
                  highlighted={connectionPickActive}
                  onPick={onPickConnectionSide}
                />
              ))
              : null}

            {onToggleSide
              ? zeroSides.map((side) => (
                <LegConfirmCheckbox
                  key={`confirm-${side}`}
                  side={side}
                  checked={confirmed.has(side)}
                  onToggle={onToggleSide}
                  angleDeg={angleDeg}
                  d={d}
                />
              ))
              : null}
          </>
        ) : null}

        {/* Slot cells can render above FlowArrowsCanvas so counts stay readable. */}
        {showSlots
          ? FLOW_SLOT_ORDER.map((slotKey) => (
            <AllFlowSlotCell
              key={`slot-${slotKey}`}
              slotKey={slotKey}
              value={slotValues?.[slotKey]}
              angleDeg={angleDeg}
              d={d}
            />
          ))
          : null}
      </g>

      {drawRoads ? (
        <>
          {/* Loc id stays screen-upright at the hub. */}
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
        </>
      ) : null}
    </svg>
  );
}
