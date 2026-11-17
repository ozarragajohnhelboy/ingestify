/**
 * Legged intersection schematic shared by the legs canvas and the
 * View Traffic Flow panel, so both draw the same roads under the same arrows.
 */
import { useEffect, useState } from "react";
import { APPROACH_OPPOSITE, formatPinSlotValue, physicalSidesFromSlotValues } from "../lib/pinDirectionList.js";
import {
  FLOW_SLOT_ORDER,
  SLOT_COORDS,
  atrPhysicalSides,
  atrThroughSlots,
  slotFlowKind,
} from "../lib/flowCompareCore.js";
import {
  CARDINAL_LETTER,
  displayLetterForPhysical,
  northApproachFromBadge,
  remapSlotValuesForOrientation,
  underlyingSlotForDisplay,
} from "../lib/locationOrientation.js";
import { APPROACH_ARM, SVG_SIZE } from "./FlowArrowsCanvas.jsx";
import { SlotCountInput } from "./SlotCountInput.jsx";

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
const LEG_TIP_LABEL_EXTRA_PX = 40;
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

const CARDINAL_PICKER = [
  { letter: "N", x: 0, y: -28 },
  { letter: "E", x: 28, y: 0 },
  { letter: "S", x: 0, y: 28 },
  { letter: "W", x: -28, y: 0 },
];

/**
 * Compass letter at the end of a leg. It sits inside the road spin so the
 * badge follows that arm when the drawing tilts. The letter itself stays put
 * until the user clicks it. Text is counter-rotated so it stays upright.
 */
function LegTipLabel({
  side,
  angleDeg,
  d,
  letter,
  editable = false,
  pickerOpen = false,
  onTogglePicker,
  onPickLetter,
}) {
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
  const shown = letter || LEG_LABEL[side] || CARDINAL_LETTER[side];
  return (
    <g
      transform={`translate(${at.x} ${at.y})`}
      style={{
        pointerEvents: editable ? "auto" : "none",
        cursor: editable ? "pointer" : "default",
        outline: "none",
      }}
      data-no-pan="1"
      data-cardinal-edit={editable ? "1" : undefined}
      role={editable && !pickerOpen ? "button" : undefined}
      tabIndex={editable && !pickerOpen ? 0 : undefined}
      aria-label={`${shown} — click to set this leg's compass letter`}
      aria-expanded={editable ? pickerOpen : undefined}
      onPointerDown={(e) => {
        if (!editable) return;
        e.stopPropagation();
      }}
      onClick={(e) => {
        if (!editable) return;
        e.stopPropagation();
        onTogglePicker?.();
      }}
      onKeyDown={(e) => {
        if (!editable) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onTogglePicker?.();
        }
      }}
    >
      <g transform={`rotate(${rot})`}>
        <title>{editable ? "Set compass letter — other letters follow" : shown}</title>
        {pickerOpen ? null : (
          <>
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
              {shown}
            </text>
          </>
        )}
        {pickerOpen && editable ? (
          <g>
            {CARDINAL_PICKER.map((opt) => {
              const on = opt.letter === shown;
              const bw = 22;
              const bh = 20;
              return (
                <g
                  key={opt.letter}
                  transform={`translate(${opt.x} ${opt.y})`}
                  data-cardinal-edit="1"
                  role="button"
                  aria-label={`Set this leg to ${opt.letter}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPickLetter?.(opt.letter);
                  }}
                >
                  <rect
                    x={-bw / 2}
                    y={-bh / 2}
                    width={bw}
                    height={bh}
                    rx={5}
                    fill={on ? "#2563eb" : (d ? "#0f1c33" : "#ffffff")}
                    stroke={on ? "#1d4ed8" : (d ? "#64748b" : "#334155")}
                    strokeWidth="1.5"
                  />
                  <text
                    x={0}
                    y={4}
                    textAnchor="middle"
                    fill={on ? "#ffffff" : (d ? "#e2e8f0" : "#0f172a")}
                    fontSize="11"
                    fontWeight="800"
                    fontFamily="system-ui,sans-serif"
                  >
                    {opt.letter}
                  </text>
                </g>
              );
            })}
          </g>
        ) : null}
      </g>
    </g>
  );
}

/** Look of the editable count: same size and weight as the static number. */
function slotInputStyle(d) {
  return {
    width: "100%",
    height: "100%",
    margin: 0,
    padding: 0,
    border: "none",
    outline: "none",
    background: "transparent",
    textAlign: "center",
    fontSize: 12,
    fontWeight: 800,
    fontFamily: "ui-monospace,monospace",
    color: d ? "#e2e8f0" : "#0f172a",
  };
}

/**
 * One All Flow slot cell (NL/NT/…): number on top, in/out under it.
 * Placed via SLOT_COORDS so opposing legs face each other like Excel All Flow.
 * Drawn inside the spin group; text counter-rotated so it stays upright.
 * Pushed further toward tip than Excel coords so bound arrow values stay clear.
 */
function AllFlowSlotCell({ slotKey, value, angleDeg, d, onCommit = null }) {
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
        {onCommit && /^\d+$/.test(num) ? (
          <foreignObject x={-w / 2 + 2} y={-15} width={w - 4} height={18} style={{ pointerEvents: "auto" }}>
            <SlotCountInput
              value={num}
              onCommit={onCommit}
              ariaLabel={`Edit ${slotKey} ${kind}`}
              className="cursor-text focus:underline focus:decoration-dotted focus:underline-offset-2"
              style={slotInputStyle(d)}
            />
          </foreignObject>
        ) : (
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
        )}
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

function ConnectionSideHit({ side, taken, occupied = false, selected = false, highlighted, onPick }) {
  const tip = LEG_TIP[side];
  if (!tip || !onPick) return null;
  const isNS = side === "north" || side === "south";
  const hubR = 56;
  const roadW = 52;
  // In/Out chips sit beside E/W (and N/S) outside the asphalt. Cover those
  // plus the N/S/E/W letter so a click on the counts still picks the arm.
  const hitPad = 88;
  const tipExtra = LEG_TIP_LABEL_EXTRA_PX;
  const yellow = occupied || selected;
  const fill = yellow
    ? selected
      ? "rgba(245, 158, 11, 0.38)"
      : "rgba(245, 158, 11, 0.22)"
    : taken
      ? "transparent"
      : highlighted
        ? "rgba(34, 211, 238, 0.22)"
        : "rgba(34, 211, 238, 0.14)";
  const stroke = yellow ? "#f59e0b" : taken ? "none" : highlighted ? "#22d3ee" : "rgba(34, 211, 238, 0.7)";
  const roadRect = isNS
    ? {
      x: 200 - roadW / 2,
      y: side === "north" ? tip.y : 200 + hubR,
      width: roadW,
      height: side === "north" ? 200 - hubR - tip.y : tip.y - 200 - hubR,
    }
    : {
      x: side === "west" ? tip.x : 200 + hubR,
      y: 200 - roadW / 2,
      width: side === "west" ? 200 - hubR - tip.x : tip.x - 200 - hubR,
      height: roadW,
    };
  const hitRect = isNS
    ? {
      x: 200 - hitPad,
      y: side === "north" ? tip.y - tipExtra : 200 + hubR,
      width: hitPad * 2,
      height: side === "north"
        ? 200 - hubR - tip.y + tipExtra
        : tip.y + tipExtra - 200 - hubR,
    }
    : {
      x: side === "west" ? tip.x - tipExtra : 200 + hubR,
      y: 200 - hitPad,
      width: side === "west"
        ? 200 - hubR - tip.x + tipExtra
        : tip.x + tipExtra - 200 - hubR,
      height: hitPad * 2,
    };
  return (
    <g
      data-connection-leg-hit="1"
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
          : selected
            ? `Unselect ${LEG_LABEL[side]}`
            : `Connect to ${LEG_LABEL[side]}`}
      </title>
      <rect
        x={hitRect.x}
        y={hitRect.y}
        width={hitRect.width}
        height={hitRect.height}
        fill="transparent"
        stroke="none"
      />
      <rect
        x={roadRect.x}
        y={roadRect.y}
        width={roadRect.width}
        height={roadRect.height}
        fill={fill}
        stroke={stroke}
        strokeWidth={(highlighted || yellow) && !taken ? 2 : 1}
        rx="6"
        style={{ pointerEvents: "none" }}
      />
    </g>
  );
}

/** Pavement that continues through the hub so ATR reads as one street, not a junction. */
function ThroughHub({ axis }) {
  const halfW = 26;
  const yellowGap = 2.2;
  const laneHalf = 13;
  if (axis === "ew") {
    return (
      <g>
        <rect x={160} y={200 - halfW} width={80} height={halfW * 2} fill={ROAD.asphalt} />
        <line x1={160} y1={200 - halfW} x2={240} y2={200 - halfW} stroke={ROAD.edge} strokeWidth="2.25" />
        <line x1={160} y1={200 + halfW} x2={240} y2={200 + halfW} stroke={ROAD.edge} strokeWidth="2.25" />
        <line x1={165} y1={200 - yellowGap} x2={235} y2={200 - yellowGap} stroke={ROAD.yellow} strokeWidth="2" />
        <line x1={165} y1={200 + yellowGap} x2={235} y2={200 + yellowGap} stroke={ROAD.yellow} strokeWidth="2" />
        <line x1={165} y1={200 - laneHalf} x2={235} y2={200 - laneHalf} stroke={ROAD.lane} strokeWidth="1.6" strokeDasharray="7 8" />
        <line x1={165} y1={200 + laneHalf} x2={235} y2={200 + laneHalf} stroke={ROAD.lane} strokeWidth="1.6" strokeDasharray="7 8" />
      </g>
    );
  }
  return (
    <g>
      <rect x={200 - halfW} y={160} width={halfW * 2} height={80} fill={ROAD.asphalt} />
      <line x1={200 - halfW} y1={160} x2={200 - halfW} y2={240} stroke={ROAD.edge} strokeWidth="2.25" />
      <line x1={200 + halfW} y1={160} x2={200 + halfW} y2={240} stroke={ROAD.edge} strokeWidth="2.25" />
      <line x1={200 - yellowGap} y1={165} x2={200 - yellowGap} y2={235} stroke={ROAD.yellow} strokeWidth="2" />
      <line x1={200 + yellowGap} y1={165} x2={200 + yellowGap} y2={235} stroke={ROAD.yellow} strokeWidth="2" />
      <line x1={200 - laneHalf} y1={165} x2={200 - laneHalf} y2={235} stroke={ROAD.lane} strokeWidth="1.6" strokeDasharray="7 8" />
      <line x1={200 + laneHalf} y1={165} x2={200 + laneHalf} y2={235} stroke={ROAD.lane} strokeWidth="1.6" strokeDasharray="7 8" />
    </g>
  );
}

/** Same road paint as the live schematic (asphalt, yellow, lane dashes). */
function SchematicRoadArms({ extraLegs, legOpacity, throughAxis = null }) {
  const drawSides = throughAxis ? atrPhysicalSides(throughAxis) : ALL_LEG_SIDES;
  return (
    <>
      {drawSides.map((side) => (
        <g key={`arm-${side}`} opacity={legOpacity(side)}>
          <LaneArm approach={side} />
        </g>
      ))}
      {throughAxis ? (
        <>
          <ThroughHub axis={throughAxis} />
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
        </>
      ) : (
        <>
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
        </>
      )}
    </>
  );
}

/**
 * Copy of the live road design for close-view rotate preview (no labels).
 * Drawn north-up; the parent CSS-rotates and fades it while the live schematic stays put.
 */
export function LegRotateShadow({ sides, extraLegs, confirmedSides = [], throughAxis = null }) {
  const withVolume = new Set(sides || []);
  const confirmed = new Set(confirmedSides || []);
  const knownLegs = withVolume.size > 0 || confirmed.size > 0;
  const throughSet = throughAxis ? new Set(atrPhysicalSides(throughAxis)) : null;
  const legOpacity = (side) => {
    if (throughSet) return throughSet.has(side) ? 1 : 0;
    return withVolume.has(side) || confirmed.has(side) || !knownLegs ? 1 : UNCONFIRMED_LEG_OPACITY;
  };
  return (
    <svg
      viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      aria-hidden
      data-testid="leg-rotate-shadow"
    >
      <SchematicRoadArms extraLegs={extraLegs} legOpacity={legOpacity} throughAxis={throughAxis} />
    </svg>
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
 * @param {string} [northApproach] — physical approach currently labeled North
 * @param {Function} [onSetNorthApproach] — (physicalNorth) => void; enables badge editing
 * @param {number} [viewPad] — extra SVG units around the 400 box (Traffic Flow panel)
 * @param {"ns"|"ew"|null} [throughAxis] — ATR midblock: one through-street, not 4 legs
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
  selectedConnectionSide = "",
  connectionPickActive = false,
  slotValues = null,
  onSlotCommit = null,
  layer = "full",
  northApproach = null,
  onSetNorthApproach = null,
  viewPad = 0,
  throughAxis = null,
  d,
}) {
  const [editSide, setEditSide] = useState(null);
  const spin = `rotate(${angleDeg || 0} 200 200)`;
  const drawRoads = layer === "full" || layer === "roads";
  const drawSlots = layer === "full" || layer === "slots";
  const atrAxis = throughAxis === "ew" || throughAxis === "ns" ? throughAxis : null;
  const drawSides = atrAxis ? atrPhysicalSides(atrAxis) : ALL_LEG_SIDES;
  const slotKeys = atrAxis ? atrThroughSlots(atrAxis) : FLOW_SLOT_ORDER;

  // Draw all four legs. A leg with no volume in the CSV is shaded until the
  // user confirms it exists, so a 3-leg reading is a choice and not a guess.
  // ATR is one through-street: never invent the unused axis as unconfirmed legs.
  const displaySlots = remapSlotValuesForOrientation(slotValues, northApproach);
  const withVolume = new Set(sides || []);
  const withCounts = new Set(physicalSidesFromSlotValues(displaySlots || slotValues));
  const confirmed = new Set(confirmedSides || []);
  const throughSet = atrAxis ? new Set(drawSides) : null;
  const knownLegs = Boolean(throughSet)
    || withVolume.size > 0
    || withCounts.size > 0
    || confirmed.size > 0;
  const armActive = (side) => (
    throughSet
      ? throughSet.has(side)
      : (!knownLegs || withVolume.has(side) || withCounts.has(side) || confirmed.has(side))
  );
  const zeroSides = throughSet
    ? []
    : ALL_LEG_SIDES.filter((s) => !withVolume.has(s) && !withCounts.has(s));
  const legCount = throughSet
    ? 1
    : ALL_LEG_SIDES.filter((s) => (
      withVolume.has(s) || withCounts.has(s) || confirmed.has(s)
    )).length;
  const legOpacity = (side) => {
    if (throughSet) return throughSet.has(side) ? 1 : 0;
    return withVolume.has(side) || withCounts.has(side) || confirmed.has(side) ? 1 : UNCONFIRMED_LEG_OPACITY;
  };
  const showSlots = drawSlots && displaySlots && typeof displaySlots === "object";
  const canEditCardinals = typeof onSetNorthApproach === "function" && drawRoads;

  useEffect(() => {
    if (!canEditCardinals || !editSide) return undefined;
    const close = (e) => {
      if (e.target?.closest?.("[data-cardinal-edit]")) return;
      setEditSide(null);
    };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [canEditCardinals, editSide]);

  const pad = Math.max(0, Number(viewPad) || 0);
  return (
    <svg
      viewBox={`${-pad} ${-pad} ${SVG_SIZE + pad * 2} ${SVG_SIZE + pad * 2}`}
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      aria-hidden={((!onToggleSide && !onPickConnectionSide && !canEditCardinals) || layer === "slots") && !onSlotCommit}
      data-station={atrAxis ? "atr" : "tmc"}
      data-through-axis={atrAxis || undefined}
    >
      <g transform={spin}>
        {drawRoads ? (
          <>
            <SchematicRoadArms extraLegs={extraLegs} legOpacity={legOpacity} throughAxis={atrAxis} />

            {/* Letters follow the arm. Rotate does not rewrite them. */}
            {drawSides.map((side) => (
              <g key={`tip-${side}`} opacity={legOpacity(side)}>
                <LegTipLabel
                  side={side}
                  angleDeg={angleDeg}
                  d={d}
                  letter={displayLetterForPhysical(side, northApproach) || LEG_LABEL[side]}
                  editable={canEditCardinals}
                  pickerOpen={editSide === side}
                  onTogglePicker={() => setEditSide((cur) => (cur === side ? null : side))}
                  onPickLetter={(letter) => {
                    const next = northApproachFromBadge(side, letter);
                    if (next) onSetNorthApproach(next);
                    setEditSide(null);
                  }}
                />
              </g>
            ))}

            {onPickConnectionSide
              ? drawSides.map((side) => (
                <ConnectionSideHit
                  key={`connect-${side}`}
                  side={side}
                  taken={Boolean(occupiedSides?.[side]) || !armActive(side)}
                  occupied={Boolean(occupiedSides?.[side])}
                  selected={selectedConnectionSide === side}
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

        {showSlots
          ? slotKeys.map((slotKey) => (
            <AllFlowSlotCell
              key={`slot-${slotKey}`}
              slotKey={slotKey}
              value={displaySlots?.[slotKey]}
              angleDeg={angleDeg}
              d={d}
              onCommit={onSlotCommit
                ? (raw) => onSlotCommit(underlyingSlotForDisplay(slotKey, northApproach), raw)
                : null}
            />
          ))
          : null}
      </g>

      {drawRoads ? (
        <>
          {onPickConnectionSide ? (
            <circle
              cx="200"
              cy="200"
              r="48"
              fill="transparent"
              style={{ pointerEvents: "auto", cursor: "pointer" }}
              data-connection-hub="1"
              data-no-pan="1"
            />
          ) : null}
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
