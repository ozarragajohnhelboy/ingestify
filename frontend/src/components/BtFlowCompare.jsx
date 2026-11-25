import { Fragment, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import BtFlowCompareMap, { FlowCompareHelp } from "./BtFlowCompareMap.jsx";
import { AllFlowVehicleClassAlert } from "./AllFlowVehicleClassAlert.jsx";
import { AllFlowLoadProgress } from "./AllFlowLoadProgress.jsx";
import { BtFlowMapToolbar } from "./BtFlowMapToolbar.jsx";
import { ThemeModeToggle } from "./AppToolsSideNav.jsx";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { UploadDayPicker } from "./UploadDayPicker.jsx";
import { AllFlowExportControl } from "./AllFlowExportControl.jsx";
import { fetchAllFlowEdits, fetchBtAtrFlow, saveAllFlowEdits, saveAllFlowState } from "../api/ops.js";
import {
  AllFlowEditBar,
  AllFlowImportButton,
  AllFlowImportNotice,
  DELIVERABLE_SAVED_MESSAGE,
  IMPORTING_MESSAGE,
} from "./AllFlowEditActions.jsx";
import { AllFlowEditSaveModal } from "./AllFlowEditSaveModal.jsx";
import { AllFlowSheetModal } from "./AllFlowSheetModal.jsx";
import AtrClassFlowType from "./AtrClassFlowType.jsx";
import { FlowTypeCheckList, FlowTypeTabs } from "./FlowTypeTabs.jsx";
import {
  activeAtrClasses,
  atrBikeClassKeys,
  atrClassGroupsOrDefault,
  atrClassKeysForFiles,
  atrVehicleClassKeys,
  sanitizeAtrClassGroups,
} from "../lib/atrClassGroups.js";
import {
  activeFlowTypeTabId,
  bikeTabItems,
  flowTypeTabStates,
  hasPedsFlowData,
  splitTmcFlowTypes,
} from "../lib/flowTypeTabs.js";
import {
  ATR_VOLUME_TYPE,
  allFlowFilterStudy,
  atrFileForIterate,
  atrFileForPin,
  atrFilesForCountDays,
  atrIteratePanelSections,
  flowTypeIsSelected,
  globalViewAtrClassHint,
  globalViewFlowTypes,
  globalViewSelectedFlowTypes,
} from "../lib/atrView.js";
import { fetchAllFlowStateCached } from "../lib/btFlowCompareLaunch.js";
import { writeBtAllFlowStateCache } from "../lib/btDataVisualLoad.js";
import {
  buildAllFlowStatePayload,
  hydrateAllFlowState,
  iteratePinIdsFromSavedKeys,
  iteratePinKeysForState,
  liveIncomingOmitsOverlayPins,
  liveKmzDataProjects,
  mergeAllFlowTimeRangeOverrides,
  pinPersistenceKey,
  pinsIncludeOverlay,
  remapHydratedPinIds,
  restoreAllFlowTimeRanges,
  sanitizeIterateAdj,
  savedKmzDataProjects,
  serializeAllFlowTimeRanges,
} from "../lib/allFlowState.js";
import { sanitizeGlobalViewLayout } from "../lib/globalView.js";
import { BT_FLOW_GRID_VIEW_ENABLED } from "../lib/featureFlags.js";
import { sanitizeNorthApproach } from "../lib/locationOrientation.js";
import {
  findMisspelledClassificationsInAllFlowFiles,
  formatMisspelledClassificationAlert,
  latestAllFlowClassFiles,
} from "../lib/btFolderValidation.js";
import { sanitizeSignedDigitsInput } from "../lib/textChars.js";
import { applyAllFlowEdits, atrEditsByLocation, tmcEditsByObjectName } from "../lib/allFlowEditApply.js";
import {
  cacheFromSavedEdits,
  editCount,
  editFieldCount,
  editsForSave,
  mergeEdits,
  omitEditKeys,
  readStoredEdits,
  withoutEditedPins,
  writeStoredEdits,
} from "../lib/allFlowEditCache.js";
import { versionStudyLabel } from "../lib/allFlowEditExport.js";
import { importResultFromFile } from "../lib/allFlowEditImport.js";
import { leaveAllFlowTab } from "../lib/ingestifyTabs.js";
import {
  allFlowStartViewMode,
  allFlowViewModeChangeAllowed,
  launchAllFlowViewTab,
  leaveAllFlowViewTab,
  sanitizeAllFlowViewMode,
  startAllFlowViewHostResponder,
} from "../lib/allFlowViewTab.js";
import {
  allFlowLiveFingerprint,
  allFlowLivePinsFingerprint,
  newAllFlowLiveTabId,
  publishAllFlowLive,
  requestAllFlowLive,
  subscribeAllFlowLive,
} from "../lib/allFlowLiveSync.js";
import {
  EDIT_TAB_FOCUS,
  dropEditTabPayload,
  focusAllFlowEditTab,
  launchEditTabFromAllFlow,
  postEditTab,
} from "../lib/allFlowEditTab.js";
import { buildBtDestinationPrefix, parseProjectInput } from "../lib/uploadClassification.js";
import {
  cloneCorridorOverrides,
  corridorOverridesEqual,
  effectiveCorridorNeighborPairs,
  EMPTY_CORRIDOR_OVERRIDES,
  hasCorridorOverrides,
  inferApproachSides,
  locPairKey,
  locApproachOnPair,
  rememberedStreetForPair,
  pairsForLocCode,
  mergeActiveConnectionSides,
  occupiedSidesByLocCode,
  pickFreeConnectionSide,
  isConnectionSideBlocked,
  orderPinsByCorridorPairs,
  pinLocCode,
  sanitizeCorridorOverrides,
  withAddedPair,
  withMovedConnectionSide,
  withReassignedPair,
  withRemovedPair,
} from "../lib/corridorOverrides.js";
import {
  clickConnectionLeg,
  codesOfCorridorKey,
  connectionEditHint,
  connectionEditState,
  emptyConnectionEdit,
  pendingCreateCodeOf,
  prepareConnectionDestination,
  prepareConnectionOrigin,
  selectPendingTarget,
  toggleConnectionDash,
  unselectConnectionCode,
} from "../lib/connectionEdit.js";
import { connectionVolumeSides } from "../lib/pinDirectionList.js";
import {
  ITER_BOUNDS,
  defaultBoundForConnection,
  defaultIterateBoundFromConnection,
  iterateDisplaySide,
  iterateChosenBoundsConnect,
  iterateDisplayedDif,
  iteratePanelSectionsForPair,
  iterateMacroEnd,
  iterateMixedSlots,
  iterateStreamSlots,
  sanitizeIterateBound,
} from "../lib/iterateDirectionCompare.js";
import {
  iterateIntervalLabel,
  iterateSlotOrZero,
  unionMinutesInRange,
} from "../lib/iterateIntervalAlign.js";
import {
  useVisualViewportBox,
  visualViewportFillStyle,
  visualViewportModalStyle,
} from "../lib/visualViewportBox.js";
import {
  activePeriodsForRange,
  adjustFlowPeriodRanges,
  collectFlowCompareTypes,
  deriveFlowPeriodRanges,
  detectFlowType,
  expandFlowMovementAllowlist,
  FLOW_COMPARE_PERIOD_OPTIONS,
  flowCompare,
  isAutoFlowPinLabel,
  isFlowCompareSkipType,
  intervalMinutes,
  iterateLocHeader,
  noDirectConnectionNotice,
  mergeFlowFiles,
  balanceFlowFile,
  indexFlowCompareFiles,
  flowFilesForPin,
  isAtrLocIndex,
  minutesToHHMM,
  newMapPinId,
  normalizeLocIndex,
  PERIOD_DEFAULTS,
  recyclePinCode,
  remapSelectedFlowTypes,
  resolveFilesForPin,
  snapPeriodToAvailableTimes,
  coerceFlowTimeWindow,
  flowFileAwaitingSeries,
  takeNextPinCode,
  extractLocIndexesFromFiles,
  movementInFlowAllowlist,
} from "../lib/flowCompareCore.js";
import {
  formatCollectionDateLabel,
  globalViewCollectionDates,
  globalViewStatusForCmp,
} from "../lib/globalView.js";
import {
  ATR_COUNT_DAY_STORAGE_PREFIX,
  COUNT_DAY_STORAGE_PREFIX,
  filterFilesByCountDays,
  inspectCountDayScope,
  syncSelectedUploadDays,
  writeStoredUploadDays,
} from "../lib/uploadDayScope.js";

/**
 * Flow Comparison — drag-and-drop intersection grid (Excel All Flow layout).
 * 8 slots per location: IN / OUT flow per cardinal direction (macro layout).
 *   Top:    North OUT (NL) · North IN (NT)
 *   Bottom: South IN (SL)  · South OUT (ST)
 *   Left:   West IN (WL)    · West OUT (WT)
 *   Right:  East OUT (EL)   · East IN (ET)
 * Slot labels = Excel grid positions; values = get_in_flow / get_out_flow (not raw columns).
 * SLOT_FLOW maps each grid cell to the correct macro direction + in/out sense.
 */

const FLOW_SLOT_ORDER = ["NL", "NT", "WL", "WT", "EL", "ET", "SL", "ST"];
const GRID_ROWS = 5;
const GRID_MAX = GRID_ROWS - 1;

/**
 * 5×5 block layout — center = location ID, 8 peripheral cells.
 *
 *    ·  [NL]  ·  [NT]  ·
 *  [WL]  ·   ID   ·  [EL]
 *  [WT]  ·   ID   ·  [ET]
 *    ·    ·   ·    ·   ·
 *    ·  [SL]  ·  [ST]  ·
 */
const SLOT_LAYOUT = {
  NL: { row: 0, col: 1, label: "NL" },
  NT: { row: 0, col: 3, label: "NT" },
  WL: { row: 1, col: 0, label: "WL" },
  WT: { row: 2, col: 0, label: "WT" },
  EL: { row: 1, col: 4, label: "EL" },
  ET: { row: 2, col: 4, label: "ET" },
  SL: { row: 4, col: 1, label: "SL" },
  ST: { row: 4, col: 3, label: "ST" },
};

/** Slots on a node edge — used to pair facing movements when nodes are adjacent. */
function slotsOnEdge(edge) {
  return Object.entries(SLOT_LAYOUT).filter(([, layout]) => {
    if (edge === "right") return layout.col === GRID_MAX;
    if (edge === "left") return layout.col === 0;
    if (edge === "top") return layout.row === 0;
    if (edge === "bottom") return layout.row === GRID_MAX;
    return false;
  });
}

/** Pairs on the shared border between two nodes (matched by row or column). */
function edgeComparePairs(edgeA, edgeB) {
  const aSlots = slotsOnEdge(edgeA);
  const bSlots = slotsOnEdge(edgeB);
  const pairs = [];
  if (edgeA === "right" && edgeB === "left") {
    for (const [aKey, aLayout] of aSlots) {
      const match = bSlots.find(([, bLayout]) => bLayout.row === aLayout.row);
      if (match) pairs.push({ aKey, bKey: match[0], align: aLayout.row / GRID_MAX });
    }
  }
  if (edgeA === "bottom" && edgeB === "top") {
    for (const [aKey, aLayout] of aSlots) {
      const match = bSlots.find(([, bLayout]) => bLayout.col === aLayout.col);
      if (match) pairs.push({ aKey, bKey: match[0], align: aLayout.col / GRID_MAX });
    }
  }
  return pairs;
}

const H_COMPARE_PAIRS = edgeComparePairs("right", "left");
const V_COMPARE_PAIRS = edgeComparePairs("bottom", "top");

const PEDS_MOVEMENT_RE = /^(?:D(?:NE|NW|SE|SW)|[NSEW]\d*)(?:NB|SB|EB|WB)$/i;

const NODE_W = 275;
const NODE_H = 250;
const MIN_H_GAP = 160;
const MIN_V_GAP = 115;
const PAD = 32;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 0.08;
const ZOOM_BTN_STEP = 0.1;

function clampZoom(value) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

/** Approximate rendered width of a comparison badge (10px mono + padding). */
function estimateBadgeWidth(text) {
  if (!text) return 0;
  return Math.max(44, Math.ceil(text.length * 6.15) + 16);
}

/** Push two badge centers apart when long text would overlap. */
function spreadPairCenters(c1, c2, w1, w2, gap = 10) {
  const need = (w1 + w2) / 2 + gap;
  const have = Math.abs(c2 - c1);
  if (have >= need) return [c1, c2];
  const mid = (c1 + c2) / 2;
  return [mid - need / 2, mid + need / 2];
}

/* ─── helpers ───────────────────────────────────────────────────────── */
/** Peds CSV uses NEB/NWB/… columns — excluded from All Flow. */
function isPedsMovementFile(file) {
  const movements = file?.movements || [];
  if (!movements.length) return false;
  return movements.every((m) => PEDS_MOVEMENT_RE.test(String(m || "").trim()));
}

function isPedsFileName(fileName) {
  const name = String(fileName || "").toLowerCase();
  return /\bpeds?\b/.test(name) || name.includes("pedestrian");
}

function isFlowCompareFile(file) {
  if (isPedsMovementFile(file)) return false;
  if (isPedsFileName(file?.file_name)) return false;
  return true;
}

/** Visual position of each slot (fraction of node size). */
const SLOT_COORDS = {
  NL: { x: 0.34, y: 0.10 },
  NT: { x: 0.66, y: 0.10 },
  WL: { x: 0.13, y: 0.36 },
  WT: { x: 0.13, y: 0.58 },
  EL: { x: 0.87, y: 0.36 },
  ET: { x: 0.87, y: 0.58 },
  SL: { x: 0.34, y: 0.90 },
  ST: { x: 0.66, y: 0.90 },
};

/** Pixel center of a slot inside a node (for badge alignment). */
function slotPixel(mvKey) {
  const c = SLOT_COORDS[mvKey];
  if (!c) return { x: NODE_W / 2, y: NODE_H / 2 };
  return { x: c.x * NODE_W, y: c.y * NODE_H };
}

/** Per-movement totals for one file in the selected time window. */
function movementTotals(file, fromMin, toMin) {
  const totals = {};
  const intervals = file?.intervals || [];
  for (const mv of file?.movements || []) {
    const key = String(mv || "").trim().toUpperCase();
    if (!key) continue;
    let sum = 0;
    let hasNull = false;
    const values = file?.series?.[mv]?.values || [];
    intervals.forEach((iv, i) => {
      const mins = intervalMinutes(iv);
      if (mins != null && mins >= fromMin && mins <= toMin) {
        const v = values[i];
        if (v === null) {
          hasNull = true;
          return;
        }
        if (v === undefined) return;
        sum += Number(v);
      }
    });
    totals[key] = hasNull ? null : sum;
  }
  return totals;
}

/** Macro get_in_flow — all movements entering each approach (L+T+R+U + leg-2). */
const IN_FLOW_MOVEMENTS = {
  north: ["NL", "NT", "NR", "NU", "NL2", "NT2", "NR2", "NU2"],
  south: ["SL", "ST", "SR", "SU", "SL2", "ST2", "SR2", "SU2"],
  east:  ["EL", "ET", "ER", "EU", "EL2", "ET2", "ER2", "EU2"],
  west:  ["WL", "WT", "WR", "WU", "WL2", "WT2", "WR2", "WU2"],
};

/** Macro get_out_flow — cross-leg movements leaving each direction. */
const OUT_FLOW_MOVEMENTS = {
  north: ["WL", "ST", "ER", "NU", "W2L2", "S2T2", "E2R2", "N2U2"],
  south: ["EL", "NT", "WR", "SU", "E2L2", "N2T2", "W2R2", "S2U2"],
  east:  ["NL", "WT", "SR", "EU", "N2L2", "W2T2", "S2R2", "E2U2"],
  west:  ["SL", "ET", "NR", "WU", "S2L2", "E2T2", "N2R2", "W2U2"],
};

/**
 * UI slot key → macro in/out flow for that grid position.
 * Compass is flipped vs raw TMC column compass to match Excel All Flow grid orientation.
 */
const SLOT_FLOW = {
  NL: { dir: "south", kind: "in" },
  NT: { dir: "south", kind: "out" },
  SL: { dir: "north", kind: "out" },
  ST: { dir: "north", kind: "in" },
  WL: { dir: "east",  kind: "out" },
  WT: { dir: "east",  kind: "in" },
  EL: { dir: "west",  kind: "in" },
  ET: { dir: "west",  kind: "out" },
};

function sumMovements(totals, movements) {
  const allow = expandFlowMovementAllowlist(movements);
  let sum = 0;
  for (const key of Object.keys(totals || {})) {
    if (!movementInFlowAllowlist(key, allow)) continue;
    const t = totals[key];
    if (t === null) return null;
    sum += t;
  }
  return sum;
}

function getInFlow(totals, direction) {
  return sumMovements(totals, IN_FLOW_MOVEMENTS[direction] || []);
}

function getOutFlow(totals, direction) {
  return sumMovements(totals, OUT_FLOW_MOVEMENTS[direction] || []);
}

function flowValueForSlot(totals, slotKey) {
  const spec = SLOT_FLOW[slotKey];
  if (!spec) return 0;
  return spec.kind === "in"
    ? getInFlow(totals, spec.dir)
    : getOutFlow(totals, spec.dir);
}

/** Macro get_data_for_single_single_location — one total per slot for the time window. */
function startSlotValues(file, fromMin, toMin) {
  const totals = movementTotals(file, fromMin, toMin);
  const values = {};
  for (const slotKey of FLOW_SLOT_ORDER) {
    const v = flowValueForSlot(totals, slotKey);
    values[slotKey] = v === null ? "null" : String(v);
  }
  return values;
}

function movementsForSlot(slotKey) {
  const spec = SLOT_FLOW[slotKey];
  if (!spec) return [];
  return spec.kind === "in"
    ? IN_FLOW_MOVEMENTS[spec.dir]
    : OUT_FLOW_MOVEMENTS[spec.dir];
}

/** Show a slot when the CSV has any movement that feeds its in/out sum. */
function visibleSlotsForFile(file) {
  const present = [...(file?.movements || [])].map((m) => String(m).trim().toUpperCase());
  return FLOW_SLOT_ORDER.filter((k) => {
    const allow = expandFlowMovementAllowlist(movementsForSlot(k));
    return present.some((mv) => allow.has(mv));
  });
}

function emptyCells(slots) {
  const c = {};
  slots.forEach((k) => { c[k] = ""; });
  return c;
}

/* ─── Iterate helpers ───────────────────────────────────────────────── */
function buildIntervalMap(file) {
  const map = {};
  (file?.intervals || []).forEach((iv, i) => {
    const m = intervalMinutes(iv);
    if (m != null) map[m] = { idx: i, label: iv };
  });
  return map;
}

function intervalSlotValues(file, idx) {
  const counts = {};
  for (const mv of file?.movements || []) {
    const key = String(mv).trim().toUpperCase();
    const raw = file?.series?.[mv]?.values?.[idx];
    counts[key] = raw === null ? null : Number(raw ?? 0);
  }
  const vals = {};
  for (const sk of FLOW_SLOT_ORDER) {
    vals[sk] = flowValueForSlot(counts, sk);
  }
  return vals;
}

function parseCountOrNull(raw) {
  if (raw === "null" || raw === "" || raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function onlyDigits(v) {
  return String(v ?? "").replace(/[^\d]/g, "");
}

function badgeCls(tone, d) {
  if (tone === "match")
    return d ? "bg-emerald-950/80 border-emerald-700/60 text-emerald-300"
             : "bg-emerald-50 border-emerald-300 text-emerald-700";
  if (tone === "near")
    return d ? "bg-amber-950/80 border-amber-700/60 text-amber-300"
             : "bg-amber-50 border-amber-300 text-amber-700";
  return d ? "bg-red-950/80 border-red-700/60 text-red-300"
           : "bg-red-50 border-red-300 text-red-700";
}

function slotVisible(slots, key) {
  return slots.includes(key);
}

/* ─── Iterate table: Time | Dif | Loc1 | Loc2 [| Dif | Loc2 | Loc3 …] ─── */
function IterateChainSection({ title, segments, rows, theme, d, compact = false }) {
  if (!rows?.length || !segments?.length) return null;

  const pad = compact ? "px-2 py-1" : "px-4 py-2";
  const thPad = compact ? "px-2 py-1" : "px-4 py-2.5";
  const textSz = compact ? "text-[10px]" : "text-sm";
  const thSz = compact ? "text-[10px]" : "text-xs";

  const thCls = `border ${thPad} text-right ${thSz} font-semibold uppercase tracking-wide ${
    d ? "border-[#1e3052] bg-[#0d1a2e] text-slate-300" : "border-slate-200 bg-slate-50 text-slate-600"
  }`;
  const thLeft = `${thCls} text-left whitespace-nowrap`;
  const tdCls = `border ${pad} text-right font-mono ${textSz} tabular-nums ${
    d ? "border-[#1e3052] text-slate-200" : "border-slate-200 text-slate-800"
  }`;
  const tdTime = `border ${pad} font-mono ${textSz} whitespace-nowrap ${
    d ? "border-[#1e3052] text-slate-400" : "border-slate-200 text-slate-600"
  }`;
  const tdTotal = `border ${thPad} text-right font-mono ${textSz} font-bold tabular-nums ${
    d ? "border-[#1e3052] bg-[#0d1a2e] text-blue-300" : "border-slate-200 bg-blue-50 text-blue-800"
  }`;

  const tone = (v) => (v == null
    ? (d ? "text-slate-500" : "text-slate-400")
    : v === 0
      ? (d ? "text-slate-500" : "text-slate-400")
      : v > 0 ? "text-emerald-500" : "text-red-400");
  const fmt = (v) => (v == null ? "—" : v);

  const totals = segments.map(() => 0);
  for (const r of rows) {
    r.segments.forEach((seg, i) => {
      if (seg.dif != null) totals[i] += seg.dif;
    });
  }

  return (
    <div>
      {title ? (!compact ? (
        <p className={`mb-2.5 text-xs font-bold uppercase tracking-wider ${theme.textSub}`}>{title}</p>
      ) : (
        <p className={`mb-1 text-[9px] font-bold uppercase tracking-wide ${theme.textSub}`}>{title}</p>
      )) : null}
      <div className="overflow-x-auto rounded-lg shadow-sm">
        <table className={`w-full min-w-[18rem] border-collapse ${textSz} ${d ? "border border-[#1e3052]" : "border border-slate-200"}`}>
          <thead>
            <tr>
              <th className={thLeft}>Time</th>
              {segments.map((seg, i) => (
                <Fragment key={`h-${i}`}>
                  <th className={`${thCls} whitespace-nowrap`}>Dif</th>
                  <th className={`${thCls} whitespace-normal text-center`} title={`${seg.headA} ${seg.boundA || ""}`.trim()}>
                    <span className="block">{seg.headA}</span>
                    {seg.boundA ? (
                      <span className="block font-bold">{seg.boundA}</span>
                    ) : null}
                  </th>
                  <th className={`${thCls} whitespace-normal text-center`} title={`${seg.headB} ${seg.boundB || ""}`.trim()}>
                    <span className="block">{seg.headB}</span>
                    {seg.boundB ? (
                      <span className="block font-bold">{seg.boundB}</span>
                    ) : null}
                  </th>
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.label}
                className={`transition-colors ${
                  d ? "odd:bg-[#0a1525]/40 hover:bg-[#132445]" : "odd:bg-slate-50/70 hover:bg-blue-50/60"
                }`}
              >
                <td className={tdTime}>{minutesToHHMM(intervalMinutes(r.label))}</td>
                {r.segments.map((seg, i) => (
                  <Fragment key={`c-${i}`}>
                    <td className={`${tdCls} ${tone(seg.dif)}`}>{fmt(seg.dif)}</td>
                    <td className={tdCls}>{fmt(seg.valA)}</td>
                    <td className={tdCls}>{fmt(seg.valB)}</td>
                  </Fragment>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className={`${tdTotal} text-left`}>Total</td>
              {totals.map((t, i) => (
                <Fragment key={`t-${i}`}>
                  <td className={`${tdTotal} ${tone(t)}`}>{t}</td>
                  <td className={tdTotal} />
                  <td className={tdTotal} />
                </Fragment>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function IterateView({ iterateChains, hasSelection, theme, d }) {
  if (!hasSelection) {
    return (
      <p className={`text-sm ${theme.textSub}`}>
        Left-click two or more locations on Map View to compare.
      </p>
    );
  }
  if (!iterateChains.length) {
    return (
      <p className={`text-sm ${theme.textSub}`}>
        No iterate pairs yet. Check pins that have matching flow data for the selected types.
      </p>
    );
  }
  return (
    <div className="space-y-8">
      {iterateChains.map((chain) => (
        <div
          key={chain.key}
          className={`overflow-hidden rounded-xl border shadow-sm transition-shadow hover:shadow-md ${d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-white"}`}
        >
          <div className={`flex flex-wrap items-center gap-2 border-b px-5 py-3.5 ${d ? "border-[#1e3052] bg-[#0d1a2e]/60" : "border-slate-100 bg-slate-50/70"}`}>
            {chain.pinLabels.map((lab, i) => (
              <Fragment key={`${chain.key}-lab-${i}`}>
                {i > 0 ? <span className={`text-sm ${d ? "text-slate-500" : "text-slate-400"}`}>↔</span> : null}
                <span className={`text-sm font-bold ${theme.text}`}>{lab}</span>
              </Fragment>
            ))}
            {chain.sections.some((s) => s.title) ? (
              <span className={`ml-2 rounded-full px-3 py-1 text-xs font-semibold shadow-sm ${
                d ? "bg-[#1e3052] text-slate-300" : "bg-slate-100 text-slate-600"
              }`}>
                {chain.sections.map((s) => s.title).filter(Boolean).join(" · ")}
              </span>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-6 p-5 xl:grid-cols-2">
            {chain.sections.map((sec) => (
              <IterateChainSection
                key={sec.sectionKey || sec.title}
                title={sec.title}
                segments={sec.segments}
                rows={sec.rows}
                theme={theme}
                d={d}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ClearConfirmModal({ onConfirm, onCancel, d, theme }) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      onClick={onCancel}
      role="presentation"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="flow-clear-confirm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg ${
              d ? "bg-amber-500/15 text-amber-300" : "bg-amber-100 text-amber-700"
            }`}
            aria-hidden
          >
            !
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="flow-clear-confirm-title" className={`text-base font-bold ${theme.text}`}>
              Clear all pins?
            </h2>
            <p className={`mt-2 text-sm leading-relaxed ${theme.textSub}`}>
              This removes every pin from the map. Period, type, and time settings stay as they are. You can restore the pins with Undo right after clearing.
            </p>
          </div>
        </div>
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors ${
              d
                ? "border-[#1e3052] text-slate-200 hover:bg-[#0a1525]/60"
                : "border-slate-300 text-slate-700 hover:bg-slate-50"
            }`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors ${
              d ? "bg-red-600 hover:bg-red-500 text-white" : "bg-red-600 hover:bg-red-700 text-white"
            }`}
          >
            Clear
          </button>
        </div>
      </div>
    </div>
  );
}

function editTabPayload({
  atrView,
  tmcFilesBase,
  atrFilesBase,
  savedEdits,
  snapshot,
  projectId,
  versionStudy,
  flowFilter,
  d,
  theme,
}) {
  return {
    atrStudy: atrView,
    flowFilter,
    tmcFilesBase,
    atrFilesBase,
    savedEdits,
    initialEdits: snapshot.draft,
    importMatches: snapshot.importMatches,
    locKey: snapshot.locKey,
    sheetId: snapshot.sheetId,
    studyIsAtr: snapshot.studyIsAtr,
    projectId,
    versionStudy,
    d,
    theme,
  };
}


/* ─── Modal ─────────────────────────────────────────────────────────── */
export function BtFlowCompareModal({
  open,
  onClose,
  result,
  projectId,
  theme,
  d,
  variant = "modal",
  onLayoutReady = null,
  onToggleTheme = null,
  vehicleClassReady = true,
  countDatesReady = true,
  /** ATR study: no BT files until a TMC KMZ is uploaded. ATR volume comes from the ALG report. */
  atrStudy = false,
  onTmcDataProjectChange = null,
  tmcNote = "",
  initialViewMode = "",
}) {
  const isViewTab = Boolean(sanitizeAllFlowViewMode(initialViewMode));
  const isPage = variant === "page";
  const viewport = useVisualViewportBox({ lockOverflow: isPage });
  const canvasTheme = useMemo(() => getUploadTheme(true), []);
  /** ATR/ADT view: Volume from finished ALG reports. Period, From/To, and days follow this view. */
  const [atrView, setAtrView] = useState(atrStudy);
  /** ALG project: the open project in an ATR study, else the ATR KMZ file name. */
  const [atrDataProjectId, setAtrDataProjectId] = useState(() => (atrStudy ? String(projectId || "").trim() : ""));
  const atrDataProjectIdRef = useRef(atrDataProjectId);
  atrDataProjectIdRef.current = atrDataProjectId;
  /** ATR study: the project whose BT files the TMC KMZ named. */
  const [tmcDataProjectId, setTmcDataProjectId] = useState("");
  const tmcDataProjectIdRef = useRef(tmcDataProjectId);
  tmcDataProjectIdRef.current = tmcDataProjectId;
  const [atrFilesBase, setAtrFiles] = useState(null);
  /** Hand-edited counts. The raw upload stays in tmcFilesBase / atrFilesBase. */
  const [editCache, setEditCache] = useState(() => readStoredEdits(projectId));
  /** Deliverable overlay from the last Save. Session edits sit on top. */
  const [savedEdits, setSavedEdits] = useState({});
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTabToken, setSheetTabToken] = useState("");
  const sheetTabStopRef = useRef(null);
  const saveSheetRef = useRef(null);
  const [editSaveOpen, setEditSaveOpen] = useState(false);
  const [editSaveBusy, setEditSaveBusy] = useState(false);
  const [editSaveError, setEditSaveError] = useState("");
  const [importNotice, setImportNotice] = useState(null);
  const overlayCache = useMemo(() => ({ ...savedEdits, ...editCache }), [savedEdits, editCache]);
  const tmcFilesBase = useMemo(() => {
    const source = Array.isArray(result?.files) ? result.files : [];
    const next = latestAllFlowClassFiles(source);
    if (Array.isArray(source.countDates)) next.countDates = source.countDates;
    return next;
  }, [result]);
  const tmcFiles = useMemo(() => applyAllFlowEdits(tmcFilesBase, overlayCache), [tmcFilesBase, overlayCache]);
  const atrFiles = useMemo(() => applyAllFlowEdits(atrFilesBase, overlayCache), [atrFilesBase, overlayCache]);
  // The raw CSV export keeps its template and takes only the edited cells.
  const tmcExportEdits = useMemo(() => tmcEditsByObjectName(tmcFilesBase, overlayCache), [tmcFilesBase, overlayCache]);
  const atrExportEdits = useMemo(
    () => atrEditsByLocation(Array.isArray(atrFilesBase) ? atrFilesBase : [], overlayCache),
    [atrFilesBase, overlayCache],
  );
  // An ATR study with no TMC data has no TMC files to match. Overlay KMZ does not change that.
  const atrIsTimeBasis = atrStudy && !tmcFiles.length;
  const files = useMemo(
    () => (tmcFiles.length ? tmcFiles : atrFiles || []),
    [tmcFiles, atrFiles],
  );
  const tmcDayScope = useMemo(
    () => inspectCountDayScope(tmcFiles, result?.files?.countDates),
    [tmcFiles, result?.files?.countDates],
  );
  const atrDayScope = useMemo(
    () => inspectCountDayScope(atrFiles),
    [atrFiles],
  );
  const filterStudy = allFlowFilterStudy({ atrView, atrFiles, tmcFiles });
  const timeStudy = atrView ? "atr" : "tmc";
  const dayScope = filterStudy === "atr" ? atrDayScope : tmcDayScope;
  /** null = not synced yet (select all / restore). [] = user cleared every day. */
  const [selectedAtrDays, setSelectedAtrDays] = useState(null);
  const [selectedTmcDays, setSelectedTmcDays] = useState(null);
  const selectedUploadDays = filterStudy === "atr" ? selectedAtrDays : selectedTmcDays;

  useEffect(() => {
    if (!open || !atrDayScope.showPicker) {
      setSelectedAtrDays(null);
      return;
    }
    setSelectedAtrDays((prev) => syncSelectedUploadDays(
      atrDayScope.days,
      prev,
      atrDataProjectId || projectId,
      undefined,
      ATR_COUNT_DAY_STORAGE_PREFIX,
    ));
  }, [open, atrDayScope.showPicker, atrDayScope.days.join("|"), atrDataProjectId, projectId]);

  useEffect(() => {
    if (!open || !tmcDayScope.showPicker) {
      setSelectedTmcDays(null);
      return;
    }
    setSelectedTmcDays((prev) => syncSelectedUploadDays(
      tmcDayScope.days,
      prev,
      tmcDataProjectId || projectId,
      undefined,
      COUNT_DAY_STORAGE_PREFIX,
    ));
  }, [open, tmcDayScope.showPicker, tmcDayScope.days.join("|"), tmcDataProjectId, projectId]);

  useEffect(() => {
    if (!open || !atrDayScope.showPicker || !(atrDataProjectId || projectId) || selectedAtrDays == null) return;
    writeStoredUploadDays(atrDataProjectId || projectId, selectedAtrDays, undefined, ATR_COUNT_DAY_STORAGE_PREFIX);
  }, [open, atrDayScope.showPicker, atrDataProjectId, projectId, selectedAtrDays]);

  useEffect(() => {
    if (!open || !tmcDayScope.showPicker || !(tmcDataProjectId || projectId) || selectedTmcDays == null) return;
    writeStoredUploadDays(tmcDataProjectId || projectId, selectedTmcDays, undefined, COUNT_DAY_STORAGE_PREFIX);
  }, [open, tmcDayScope.showPicker, tmcDataProjectId, projectId, selectedTmcDays]);

  const scopedFiles = useMemo(() => {
    if (!tmcDayScope.showPicker) return files;
    const days = selectedTmcDays == null ? tmcDayScope.days : selectedTmcDays;
    return filterFilesByCountDays(files, days, tmcDayScope);
  }, [files, tmcDayScope, selectedTmcDays]);
  const filesByLoc = useMemo(() => indexFlowCompareFiles(scopedFiles), [scopedFiles]);
  const filesByLocRef = useRef(filesByLoc);
  filesByLocRef.current = filesByLoc;

  const types = useMemo(() => collectFlowCompareTypes(scopedFiles), [scopedFiles]);

  const [atrVolumeOn, setAtrVolumeOn] = useState(true);
  const [atrClassGroups, setAtrClassGroups] = useState([]);
  const skipAtrClassDefaultRef = useRef(false);
  const atrClassKeys = useMemo(() => atrClassKeysForFiles(atrFiles), [atrFiles]);
  const atrClasses = useMemo(() => activeAtrClasses(atrClassGroups), [atrClassGroups]);
  const [atrLoadError, setAtrLoadError] = useState("");
  const scopedAtrFiles = useMemo(
    () => atrFilesForCountDays(atrFiles, selectedAtrDays, atrDayScope),
    [atrFiles, selectedAtrDays, atrDayScope],
  );
  /** One or more vehicle Types checked at once — values from checked Types add together. */
  const [selectedTypes, setSelectedTypes] = useState([]);
  const tmcPeriodFiles = useMemo(() => {
    if (!selectedTypes.length) return scopedFiles;
    return scopedFiles.filter((file) => {
      const type = detectFlowType(file.file_name);
      return type && !isFlowCompareSkipType(type) && selectedTypes.includes(type);
    });
  }, [scopedFiles, selectedTypes]);
  const toolFiles = timeStudy === "atr" ? scopedAtrFiles : tmcPeriodFiles;
  const availableTimes = useMemo(() => {
    const set = new Set();
    for (const f of toolFiles || [])
      for (const iv of f.intervals || []) {
        const m = intervalMinutes(iv);
        if (m != null) set.add(m);
      }
    return [...set].sort((a, b) => a - b);
  }, [toolFiles]);
  const automaticPeriodRanges = useMemo(
    () => deriveFlowPeriodRanges(availableTimes),
    [availableTimes],
  );
  useEffect(() => {
    setAtrDataProjectId(atrStudy ? String(projectId || "").trim() : "");
    setAtrFiles(null);
  }, [projectId, atrStudy]);

  const handleAtrDataProjectChange = useCallback((next) => {
    // An ATR study always has the open project's ALG report, even without a project ID in the file name.
    const id = String(next || "").trim() || (atrStudy ? String(projectId || "").trim() : "");
    if (atrDataProjectIdRef.current === id) return;
    atrDataProjectIdRef.current = id;
    setAtrDataProjectId(id);
    setAtrFiles(null);
    setAtrLoadError("");
  }, [atrStudy, projectId]);

  const handleTmcDataProjectChange = useCallback((next) => {
    const id = String(next || "").trim();
    if (tmcDataProjectIdRef.current === id) return;
    tmcDataProjectIdRef.current = id;
    setTmcDataProjectId(id);
    onTmcDataProjectChange?.(next);
  }, [onTmcDataProjectChange]);

  /** A reopened layout brings back the projects its KMZ uploads named, so the tools unlock again. */
  const restoreKmzDataProjects = useCallback((ui) => {
    const saved = savedKmzDataProjects(ui, atrStudy);
    if (saved.tmc) handleTmcDataProjectChange(saved.tmc);
    if (saved.atr) handleAtrDataProjectChange(saved.atr);
  }, [atrStudy, handleTmcDataProjectChange, handleAtrDataProjectChange]);

  useEffect(() => {
    if (!open || atrFiles || !atrDataProjectId) return undefined;
    let cancelled = false;
    setAtrLoadError("");
    fetchBtAtrFlow(atrDataProjectId)
      .then((payload) => {
        if (!cancelled) setAtrFiles(Array.isArray(payload?.files) ? payload.files : []);
      })
      .catch(() => {
        if (cancelled) return;
        setAtrFiles([]);
        setAtrLoadError("Could not load ATR/ADT volume.");
      });
    return () => { cancelled = true; };
  }, [open, atrFiles, atrDataProjectId]);

  useEffect(() => {
    if (skipAtrClassDefaultRef.current || !atrClassKeys.length) return;
    const next = atrClassGroupsOrDefault(atrClassGroups, atrClassKeys);
    if (next === atrClassGroups || !next.length) return;
    setAtrClassGroups(next);
    setAtrVolumeOn(false);
  }, [atrClassGroups, atrClassKeys]);

  /** Peds box on the TMC Bikes and Pedestrians tab. It only picks the Peds files on the map. */
  const [pedsOn, setPedsOn] = useState(false);
  const [flowTypeTab, setFlowTypeTab] = useState("vehicles");
  /** One selected day shows that count date. Several days show their span. */
  const collectionLabel = useMemo(() => {
    const picked = !dayScope.showPicker
      ? dayScope.days
      : (selectedUploadDays == null ? dayScope.days : selectedUploadDays);
    const dates = picked.map((day) => dayScope.dateByDay?.[day]).filter(Boolean);
    if (dates.length) return formatCollectionDateLabel(dates);
    const source = (filterStudy === "atr" ? scopedAtrFiles : scopedFiles).filter((file) => {
      if (!isFlowCompareFile(file)) return false;
      const type = detectFlowType(file.file_name);
      if (!type || isFlowCompareSkipType(type)) return false;
      if (selectedTypes.length && !selectedTypes.includes(type)) return false;
      return true;
    });
    return formatCollectionDateLabel(globalViewCollectionDates(source));
  }, [dayScope, selectedUploadDays, scopedFiles, scopedAtrFiles, selectedTypes, filterStudy]);
  const [timeRangesByStudy, setTimeRangesByStudy] = useState({
    tmc: { activePeriods: ["WHOLE_DAY"], fromMin: null, toMin: null, periodRangeOverrides: {} },
    atr: { activePeriods: ["WHOLE_DAY"], fromMin: null, toMin: null, periodRangeOverrides: {} },
  });
  const currentTimeRanges = timeRangesByStudy[timeStudy] || {
    activePeriods: ["WHOLE_DAY"], fromMin: null, toMin: null, periodRangeOverrides: {},
  };
  const { activePeriods, fromMin, toMin, periodRangeOverrides } = currentTimeRanges;
  // Iterate uses the All Flow period range when TMC time bounds are available.
  // ATR-only studies still need a concrete range so their interval rows remain visible.
  const iterateTimeRange = [timeRangesByStudy.tmc, timeRangesByStudy.atr]
    .find((range) => Number.isFinite(range?.fromMin) && Number.isFinite(range?.toMin));
  const iterateFromMin = iterateTimeRange?.fromMin ?? null;
  const iterateToMin = iterateTimeRange?.toMin ?? null;
  const updateCurrentTimeRanges = useCallback((update) => {
    setTimeRangesByStudy((previous) => {
      const current = previous[timeStudy] || {
        activePeriods: ["WHOLE_DAY"], fromMin: null, toMin: null, periodRangeOverrides: {},
      };
      const next = typeof update === "function" ? update(current) : { ...current, ...update };
      return { ...previous, [timeStudy]: next };
    });
  }, [timeStudy]);
  const setActivePeriods = useCallback((value) => updateCurrentTimeRanges({ activePeriods: value }), [updateCurrentTimeRanges]);
  const setFromMin = useCallback((value) => updateCurrentTimeRanges({ fromMin: value }), [updateCurrentTimeRanges]);
  const setToMin = useCallback((value) => updateCurrentTimeRanges({ toMin: value }), [updateCurrentTimeRanges]);
  const setPeriodRangeOverrides = useCallback(
    (value) => updateCurrentTimeRanges((current) => ({
      ...current,
      periodRangeOverrides: typeof value === "function"
        ? value(current.periodRangeOverrides || {})
        : value,
    })),
    [updateCurrentTimeRanges],
  );
  const [cells, setCells] = useState({});
  const [labels, setLabels] = useState({});
  const [mapPins, setMapPins] = useState([]);
  const [nodeSlots, setNodeSlots] = useState({}); // { [key]: string[] }
  const [nodeKeys, setNodeKeys] = useState([]);
  const [pinNameEdits, setPinNameEdits] = useState({});
  /** Grid-map arrow layouts (SVG x/y/rotation), keyed by pin id — saved as arrows_by_pin_key. */
  const [pinGridArrowsById, setPinGridArrowsById] = useState({});
  /** Map rotation offset per pin for the grid panel. */
  const [gridHeadingOffsetByPinId, setGridHeadingOffsetByPinId] = useState({});
  /**
   * Legs with zero recorded volume that the user confirmed do exist, keyed by
   * pin id: { [pinId]: ["south", "east"] }. Zero volume alone cannot tell a
   * missing leg from an empty one, so the schematic shades it until confirmed.
   */
  const [confirmedLegsByPinId, setConfirmedLegsByPinId] = useState({});
  /** Physical approach labeled North per pin (`east` = east road displays as N). */
  const [northApproachByPinId, setNorthApproachByPinId] = useState({});
  /** Imperative API from legs view (place / rotate / delete arrows). */
  const gridMapToolsRef = useRef(null);
  /** Main canvas: Global View first, then Map View, then Grid view. */
  const [viewMode, setViewMode] = useState(() => allFlowStartViewMode(initialViewMode));
  const shownViewMode = BT_FLOW_GRID_VIEW_ENABLED
    ? viewMode
    : (viewMode === "legs" ? "global" : viewMode);
  /** When on, pin clicks toggle Iterate selection. Stays on across Map and Grid. */
  const [iterateMode, setIterateMode] = useState(
    () => allFlowStartViewMode(initialViewMode) === "map",
  );
  /** Selection restored when Map View is shown again. */
  const iterateSelectionStashRef = useRef([]);
  /** Iterate Loc adjusts: { "001|002": { EB: { "420": { a: "5", b: "0" } } } } */
  const [iterateAdjByPairKey, setIterateAdjByPairKey] = useState({});
  /** Per-pin Iterate bound override: NB, SB, EB, or WB. */
  const [iterateBoundByPinId, setIterateBoundByPinId] = useState({});
  const [savedCorridorOverrides, setSavedCorridorOverrides] = useState(
    () => cloneCorridorOverrides(EMPTY_CORRIDOR_OVERRIDES),
  );
  const [draftCorridorOverrides, setDraftCorridorOverrides] = useState(
    () => cloneCorridorOverrides(EMPTY_CORRIDOR_OVERRIDES),
  );
  const [globalViewCellPositions, setGlobalViewCellPositions] = useState({});
  const [connectionEditMode, setConnectionEditMode] = useState(false);
  const [connectionSel, setConnectionSel] = useState(emptyConnectionEdit);
  const selectedCorridorKey = connectionSel.selectedCorridorKey;
  const selectedEndpointCodes = connectionSel.selectedCodes;
  const pendingTargetCode = connectionSel.pendingTargetCode;
  const pendingCreateCode = pendingCreateCodeOf(connectionSel);
  const pendingFromSide = connectionSel.pendingFromSide;
  const corridorStreetMemoryRef = useRef({});
  const handleRememberCorridorStreet = useCallback((locKey, name) => {
    const key = String(locKey || "").trim();
    const street = String(name || "").replace(/\s+/g, " ").trim();
    if (key && street) corridorStreetMemoryRef.current[key] = street;
  }, []);
  const [saveStatus, setSaveStatus] = useState(""); // "" | "saving" | "saved" | "error"
  const [hydratedFromDb, setHydratedFromDb] = useState(false);
  const [layoutReady, setLayoutReady] = useState(false);
  const skipNextSaveRef = useRef(true);
  const skipApplyPinDataRef = useRef(false);
  /** Pin ids whose slot layout was restored from the saved All Flow state. */
  const savedSlotPinIdsRef = useRef(null);
  /** Allow persisting an empty pin list (explicit Clear) without the open-race wipe. */
  const allowEmptySaveRef = useRef(false);
  const saveTimerRef = useRef(null);
  const saveSnapshotRef = useRef(null);
  const persistAllFlowNowRef = useRef(async () => false);
  const liveTabIdRef = useRef(newAllFlowLiveTabId());
  const applyingLiveRef = useRef(false);
  const liveApplyGenRef = useRef(0);
  const pendingLiveEndGenRef = useRef(0);
  const [liveApplyTick, setLiveApplyTick] = useState(0);
  const lastLiveFpRef = useRef("");
  const liveAppliedRef = useRef(false);
  const applyLiveStateRef = useRef(() => {});
  const closingAllFlowRef = useRef(false);
  const releasedPinCodesRef = useRef([]);
  const mapPinsRef = useRef([]);

  const [selectedKeys, setSelectedKeys] = useState([]);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [vehicleClassAlertDismissed, setVehicleClassAlertDismissed] = useState(false);
  const [mapSessionKey, setMapSessionKey] = useState(0);
  /** Undo stack: { type: 'clear', ...snapshot } | { type: 'move', pinId, lat, lng, inScope } */
  const undoStackRef = useRef([]);
  const [canUndo, setCanUndo] = useState(false);

  const syncCanUndo = useCallback(() => {
    setCanUndo(undoStackRef.current.length > 0);
  }, []);

  const pushUndo = useCallback((entry) => {
    undoStackRef.current = [...undoStackRef.current, entry];
    syncCanUndo();
  }, [syncCanUndo]);

  const clearUndoStack = useCallback(() => {
    undoStackRef.current = [];
    setCanUndo(false);
  }, []);

  useEffect(() => {
    mapPinsRef.current = mapPins;
  }, [mapPins]);

  // Derived: true as soon as any pin has matched a file (no separate setState needed)
  const populated = nodeKeys.length > 0;

  const fileForPinName = useCallback((name) => {
    if (isAtrLocIndex(name)) {
      return atrFileForPin(name, scopedAtrFiles, {
        volumeOn: atrVolumeOn,
        classes: atrVolumeOn ? [] : atrClasses,
      });
    }
    // ATR counts only set the time scope here. They are not TMC files.
    if (atrIsTimeBasis) return null;
    const pool = flowFilesForPin(filesByLocRef.current, name, scopedFiles);
    const matches = resolveFilesForPin(name, selectedTypes, pool);
    return mergeFlowFiles(matches);
  }, [scopedFiles, selectedTypes, scopedAtrFiles, atrVolumeOn, atrClasses, atrIsTimeBasis]);

  const toggleNodeSelection = useCallback((key, on) => {
    setSelectedKeys((prev) => {
      if (on) return prev.includes(key) ? prev : [...prev, key];
      return prev.filter((k) => k !== key);
    });
  }, []);

  /** Off → stash + clear selection. On → restore previous selection. */
  const handleIterateModeChange = useCallback((on) => {
    if (on) {
      setConnectionEditMode(false);
      setConnectionSel(emptyConnectionEdit());
      setDraftCorridorOverrides(cloneCorridorOverrides(savedCorridorOverrides));
      setIterateMode(true);
      const stash = iterateSelectionStashRef.current;
      if (stash.length) setSelectedKeys(stash);
      return;
    }
    setSelectedKeys((prev) => {
      iterateSelectionStashRef.current = [...prev];
      return [];
    });
    setIterateMode(false);
  }, [savedCorridorOverrides]);

  const handleClearSelectedPins = useCallback(() => {
    setSelectedKeys([]);
    iterateSelectionStashRef.current = [];
  }, []);

  const effectiveCorridorOverrides = connectionEditMode
    ? draftCorridorOverrides
    : savedCorridorOverrides;

  const pinByLocCode = useMemo(() => {
    const map = new Map();
    for (const pin of mapPins) {
      const code = pinLocCode(pin, labels);
      if (code && !map.has(code)) map.set(code, pin);
    }
    return map;
  }, [mapPins, labels]);

  const exitConnectionEdit = useCallback((restoreSaved) => {
    if (restoreSaved) {
      setDraftCorridorOverrides(cloneCorridorOverrides(savedCorridorOverrides));
    }
    setConnectionEditMode(false);
    setConnectionSel(emptyConnectionEdit());
  }, [savedCorridorOverrides]);

  const handleConnectionEditModeChange = useCallback((on) => {
    if (on) {
      if (iterateMode) handleIterateModeChange(false);
      setViewMode("legs");
      setDraftCorridorOverrides(cloneCorridorOverrides(savedCorridorOverrides));
      setConnectionSel(emptyConnectionEdit());
      setConnectionEditMode(true);
      return;
    }
    exitConnectionEdit(true);
  }, [iterateMode, handleIterateModeChange, savedCorridorOverrides, exitConnectionEdit]);

  const handleSelectCorridor = useCallback((locKey) => {
    const key = String(locKey || "").trim();
    setConnectionSel((prev) => toggleConnectionDash(prev, key));
  }, []);

  const handleRemoveSelectedConnection = useCallback(() => {
    if (!selectedCorridorKey) return;
    const [codeA, codeB] = selectedCorridorKey.split("|");
    const street = corridorStreetMemoryRef.current[selectedCorridorKey]
      || rememberedStreetForPair(draftCorridorOverrides, codeA, codeB);
    setDraftCorridorOverrides((prev) => withRemovedPair(prev, codeA, codeB, street));
    setConnectionSel(emptyConnectionEdit());
  }, [selectedCorridorKey, draftCorridorOverrides]);

  const handleConnectionUnselectPin = useCallback((pinId) => {
    const pin = mapPins.find((p) => p.id === pinId);
    const code = pinLocCode(pin, labels);
    if (!code) return;
    setConnectionSel((prev) => unselectConnectionCode(prev, code));
  }, [mapPins, labels]);

  const handleSaveConnections = useCallback(() => {
    setSavedCorridorOverrides(cloneCorridorOverrides(draftCorridorOverrides));
    exitConnectionEdit(false);
  }, [draftCorridorOverrides, exitConnectionEdit]);

  const handleGlobalViewCorridorOverrides = useCallback((next) => {
    const snapshot = sanitizeCorridorOverrides(next);
    setSavedCorridorOverrides(snapshot);
    setDraftCorridorOverrides(snapshot);
  }, []);

  const handleGlobalViewLayoutChange = useCallback((next) => {
    setGlobalViewCellPositions(sanitizeGlobalViewLayout(next));
  }, []);

  const handleCancelConnections = useCallback(() => {
    exitConnectionEdit(true);
  }, [exitConnectionEdit]);

  const handleResetConnections = useCallback(() => {
    setDraftCorridorOverrides(cloneCorridorOverrides(EMPTY_CORRIDOR_OVERRIDES));
    setConnectionSel(emptyConnectionEdit());
  }, []);

  const handleViewModeChange = useCallback((next) => {
    if (!allFlowViewModeChangeAllowed(initialViewMode, next)) return;
    if (next !== "legs" && connectionEditMode) {
      const snapshot = cloneCorridorOverrides(draftCorridorOverrides);
      setSavedCorridorOverrides(snapshot);
      setDraftCorridorOverrides(snapshot);
      setConnectionEditMode(false);
      setConnectionSel(emptyConnectionEdit());
    }
    setViewMode(next);
    if (next === "map" && !iterateMode) handleIterateModeChange(true);
  }, [connectionEditMode, draftCorridorOverrides, handleIterateModeChange, initialViewMode, iterateMode]);

  const clearPinFlowData = useCallback((pinId) => {
    setCells((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setNodeSlots((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setNodeKeys((prev) => prev.filter((key) => key !== pinId));
    toggleNodeSelection(pinId, false);
  }, [toggleNodeSelection]);

  const applyPinData = useCallback((pinId, name) => {
    const pin = mapPinsRef.current.find((p) => p.id === pinId);
    if (pin?.inScope === false) {
      clearPinFlowData(pinId);
      return;
    }
    if (fromMin == null || toMin == null) return;
    const file = fileForPinName(name);
    // A catalog stub has no intervals yet. Leave the pin alone until its counts arrive.
    if (flowFileAwaitingSeries(file)) return;
    if (!file) {
      setNodeSlots((prev) => {
        const next = { ...prev };
        delete next[pinId];
        return next;
      });
      setCells((prev) => {
        const next = { ...prev };
        delete next[pinId];
        return next;
      });
      setNodeKeys((prev) => prev.filter((key) => key !== pinId));
      return;
    }
    const slots = visibleSlotsForFile(file);
    const computed = startSlotValues(file, fromMin, toMin);
    const cellData = emptyCells(slots);
    slots.forEach((slotKey) => {
      const v = computed[slotKey];
      cellData[slotKey] = v === "null" ? "null" : String(v ?? "0");
    });
    setNodeSlots((prev) => ({ ...prev, [pinId]: slots }));
    setCells((prev) => ({ ...prev, [pinId]: cellData }));
    setNodeKeys((prev) => (prev.includes(pinId) ? prev : [...prev, pinId]));
  }, [clearPinFlowData, fileForPinName, fromMin, toMin]);

  const syncReleasedPinCodes = useCallback((codes) => {
    releasedPinCodesRef.current = codes;
  }, []);

  const handleAddPin = useCallback((lat, lng, {
    inScope = true,
    code: preferredCode,
    locationKey = null,
  } = {}) => {
    const locKey = locationKey ? String(locationKey) : null;
    // Re-selecting the same dropdown location must not spawn another pin.
    if (locKey && mapPinsRef.current.some((pin) => pin.locationKey === locKey)) {
      return;
    }
    // Manual clicks can't stack on an existing pin, but location auto-pins are
    // keyed by location: 001 and 002 geocoded to the same spot each keep a pin.
    if (
      !locKey
      && mapPinsRef.current.some(
        (pin) => Math.abs(pin.lat - lat) < 1e-5 && Math.abs(pin.lng - lng) < 1e-5,
      )
    ) {
      return;
    }
    const id = newMapPinId();
    setLabels((prevLabels) => {
      const preferred = String(preferredCode || "").trim();
      let code;
      let remaining = releasedPinCodesRef.current;
      if (preferred) {
        code = /^\d+$/.test(preferred)
          ? String(parseInt(preferred, 10)).padStart(3, "0")
          : preferred;
        // Manual pin 002 + Location 002 must stay one pin.
        const codeTaken = Object.values(prevLabels).some(
          (existing) => normalizeLocIndex(existing) === normalizeLocIndex(code),
        );
        if (codeTaken) return prevLabels;
        remaining = remaining.filter((c) => c !== code);
        syncReleasedPinCodes(remaining);
      } else {
        const next = takeNextPinCode(prevLabels, releasedPinCodesRef.current);
        code = next.code;
        remaining = next.remaining;
        syncReleasedPinCodes(remaining);
      }
      setMapPins((prev) => [
        ...prev,
        {
          id,
          lat,
          lng,
          inScope: inScope !== false,
          locationKey: locKey,
          locIndex: code,
        },
      ]);
      return { ...prevLabels, [id]: code };
    });
  }, [syncReleasedPinCodes]);

  useEffect(() => {
    mapPins.forEach((pin) => {
      if (pin.inScope === false) clearPinFlowData(pin.id);
    });
  }, [mapPins, clearPinFlowData]);

  const handleRemovePin = useCallback((pinId) => {
    const code = labels[pinId];
    if (code) {
      syncReleasedPinCodes(recyclePinCode(releasedPinCodesRef.current, code));
    }
    setMapPins((prev) => prev.filter((pin) => pin.id !== pinId));
    setCells((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setNodeSlots((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setNodeKeys((prev) => prev.filter((key) => key !== pinId));
    setLabels((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setPinNameEdits((prev) => { const next = { ...prev }; delete next[pinId]; return next; });
    setPinGridArrowsById((prev) => {
      if (!(pinId in prev)) return prev;
      const next = { ...prev };
      delete next[pinId];
      return next;
    });
    setGridHeadingOffsetByPinId((prev) => {
      if (!(pinId in prev)) return prev;
      const next = { ...prev };
      delete next[pinId];
      return next;
    });
    setConfirmedLegsByPinId((prev) => {
      if (!(pinId in prev)) return prev;
      const next = { ...prev };
      delete next[pinId];
      return next;
    });
    setNorthApproachByPinId((prev) => {
      if (!(pinId in prev)) return prev;
      const next = { ...prev };
      delete next[pinId];
      return next;
    });
    toggleNodeSelection(pinId, false);
  }, [labels, syncReleasedPinCodes, toggleNodeSelection]);

  const handlePinNameChange = useCallback((pinId, name, commit = false) => {
    setPinNameEdits((prev) => ({ ...prev, [pinId]: name }));
    if (commit) applyPinData(pinId, name.trim());
  }, [applyPinData]);

  // Reset only when the All Flow window actually opens — not when `types`
  // arrives later (that was wiping a just-hydrated layout and re-iterating pins).
  const sessionOpenRef = useRef(false);
  useEffect(() => {
    if (!open) {
      sessionOpenRef.current = false;
      return;
    }
    if (sessionOpenRef.current) return;
    sessionOpenRef.current = true;
    setMapSessionKey((k) => k + 1);
    setCells({}); setLabels({}); setMapPins([]);
    setNodeSlots({});
    setNodeKeys([]); setSelectedKeys([]);
    setPinNameEdits({});
    setPinGridArrowsById({});
    setGridHeadingOffsetByPinId({});
    setConfirmedLegsByPinId({});
    setNorthApproachByPinId({});
    setIterateAdjByPairKey({});
    setIterateBoundByPinId({});
    setSavedCorridorOverrides(cloneCorridorOverrides(EMPTY_CORRIDOR_OVERRIDES));
    setDraftCorridorOverrides(cloneCorridorOverrides(EMPTY_CORRIDOR_OVERRIDES));
    setGlobalViewCellPositions({});
    setConnectionEditMode(false);
    setConnectionSel(emptyConnectionEdit());
    setViewMode(allFlowStartViewMode(initialViewMode));
    setIterateMode(allFlowStartViewMode(initialViewMode) === "map");
    iterateSelectionStashRef.current = [];
    setHydratedFromDb(false);
    setLayoutReady(!projectId);
    setSaveStatus("");
    skipNextSaveRef.current = true;
    applyingLiveRef.current = false;
    lastLiveFpRef.current = "";
    liveAppliedRef.current = false;
    skipApplyPinDataRef.current = false;
    savedSlotPinIdsRef.current = null;
    allowEmptySaveRef.current = false;
    syncReleasedPinCodes([]);
    clearUndoStack();
    setShowClearConfirm(false);
    setTimeRangesByStudy({
      tmc: { activePeriods: ["WHOLE_DAY"], fromMin: null, toMin: null, periodRangeOverrides: {} },
      atr: { activePeriods: ["WHOLE_DAY"], fromMin: null, toMin: null, periodRangeOverrides: {} },
    });
    setSelectedTypes([]);
    skipAtrClassDefaultRef.current = false;
    setAtrClassGroups([]);
    setAtrVolumeOn(true);
    setPedsOn(false);
    setFlowTypeTab("vehicles");
    setSelectedAtrDays(null);
    setSelectedTmcDays(null);
    // Intentionally omit `types` — arrival of CSV types must not re-open the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId]);

  // Keep Flow Type checkboxes aligned with uploaded CSV types without resetting layout.
  // Remap by canonical key so hydrated "Car" becomes preferred "Cars".
  useEffect(() => {
    if (!open || !types.length) return;
    setSelectedTypes((prev) => remapSelectedFlowTypes(prev, types));
  }, [open, types]);

  // Load saved All Flow layout once the session opens (project-scoped).
  useEffect(() => {
    if (!open || !projectId) return undefined;
    const ac = new AbortController();
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchAllFlowStateCached(projectId, ac.signal);
        if (cancelled) return;
        const hydrated = hydrateAllFlowState(res?.state, atrStudy);
        if (!hydrated) {
          setHydratedFromDb(false);
          setLayoutReady(true);
          skipNextSaveRef.current = false;
          return;
        }
        if (liveAppliedRef.current) {
          setHydratedFromDb(true);
          setLayoutReady(true);
          window.setTimeout(() => {
            skipNextSaveRef.current = false;
          }, 0);
          return;
        }
        skipNextSaveRef.current = true;
        // Keep a later count load from overwriting saved slot edits. Pins that
        // had no saved slots still get their counts when the CSVs arrive.
        const savedSlotIds = new Set(
          Object.entries(hydrated.nodeSlots || {})
            .filter(([, slots]) => Array.isArray(slots) && slots.length)
            .map(([id]) => id),
        );
        savedSlotPinIdsRef.current = savedSlotIds;
        skipApplyPinDataRef.current = true;
        setMapPins(
          (hydrated.mapPins || []).map((p) => ({
            ...p,
            locIndex: p.locIndex ?? hydrated.labels?.[p.id] ?? p.locationKey ?? null,
          })),
        );
        setLabels(hydrated.labels);
        setPinNameEdits(hydrated.pinNameEdits);
        setCells(hydrated.cells);
        setNodeSlots(hydrated.nodeSlots);
        setNodeKeys(hydrated.nodeKeys);
        setPinGridArrowsById(hydrated.pinGridArrowsById || {});
        setIterateAdjByPairKey({});
        // Map View always iterates. Restore saved pin selection only on the map
        // so Grid view does not paint pins yellow on reopen.
        const savedSel = Array.isArray(hydrated.ui?.selected_pin_keys)
          ? hydrated.ui.selected_pin_keys.map((k) => String(k || "").trim()).filter(Boolean)
          : [];
        const restoredSel = iteratePinIdsFromSavedKeys(
          savedSel,
          hydrated.mapPins,
          hydrated.labels,
        );
        iterateSelectionStashRef.current = restoredSel;
        // Host All Flow always opens on Global View. A Map view-child tab iterates immediately.
        const startView = allFlowStartViewMode(initialViewMode);
        setIterateMode(startView === "map");
        setSelectedKeys(startView === "map" ? restoredSel : []);
        syncReleasedPinCodes([]);
        if (hydrated.ui?.selected_types && Array.isArray(hydrated.ui.selected_types)) {
          const remapped = remapSelectedFlowTypes(hydrated.ui.selected_types, types);
          if (remapped.length) setSelectedTypes(remapped);
          else if (hydrated.ui.selected_types.length && !types.length) {
            setSelectedTypes(hydrated.ui.selected_types);
          }
        }
        if (typeof hydrated.ui?.atr_volume_on === "boolean") {
          setAtrVolumeOn(hydrated.ui.atr_volume_on);
        }
        if (Array.isArray(hydrated.ui?.atr_class_groups)) {
          const savedGroups = sanitizeAtrClassGroups(hydrated.ui.atr_class_groups);
          if (savedGroups.length) {
            skipAtrClassDefaultRef.current = true;
            setAtrClassGroups(savedGroups);
          }
        }
        const savedTimeRangesByStudy = hydrated.ui?.time_ranges_by_study;
        if (savedTimeRangesByStudy && typeof savedTimeRangesByStudy === "object") {
          setTimeRangesByStudy((previous) => restoreAllFlowTimeRanges(savedTimeRangesByStudy, previous));
        } else {
          // Older saved layouts stored only the active TMC period and its range.
          const savedActivePeriods = hydrated.ui?.active_periods;
          if (Array.isArray(savedActivePeriods) && savedActivePeriods.length) {
            const savedIndividualPeriod = savedActivePeriods.find((id) => (
              ["AM", "NOON", "PM"].includes(id)
            ));
            const savedFrom = Number.isFinite(hydrated.ui?.from_min) ? hydrated.ui.from_min : null;
            const savedTo = Number.isFinite(hydrated.ui?.to_min) ? hydrated.ui.to_min : null;
            setTimeRangesByStudy((previous) => ({
              ...previous,
              tmc: {
                ...previous.tmc,
                activePeriods: ["WHOLE_DAY"],
                fromMin: null,
                toMin: null,
                periodRangeOverrides: savedIndividualPeriod
                  ? { [savedIndividualPeriod]: { from: savedFrom, to: savedTo } }
                  : previous.tmc.periodRangeOverrides,
              },
            }));
          }
        }
        const savedHeadings = hydrated.ui?.grid_heading_offset_by_pin_key;
        if (savedHeadings && typeof savedHeadings === "object") {
          const byId = {};
          hydrated.mapPins.forEach((p) => {
            const code = normalizeLocIndex(hydrated.labels[p.id] || p.locationKey || "");
            if (code && Number.isFinite(Number(savedHeadings[code]))) {
              byId[p.id] = Number(savedHeadings[code]);
            }
          });
          setGridHeadingOffsetByPinId(byId);
        } else {
          setGridHeadingOffsetByPinId({});
        }
        const savedLegs = hydrated.ui?.confirmed_legs_by_pin_key;
        if (savedLegs && typeof savedLegs === "object") {
          const byId = {};
          hydrated.mapPins.forEach((p) => {
            const code = normalizeLocIndex(hydrated.labels[p.id] || p.locationKey || "");
            const sides = code ? savedLegs[code] : null;
            if (Array.isArray(sides) && sides.length) {
              byId[p.id] = sides.map((s) => String(s || "").trim()).filter(Boolean);
            }
          });
          setConfirmedLegsByPinId(byId);
        } else {
          setConfirmedLegsByPinId({});
        }
        const savedNorth = hydrated.ui?.north_approach_by_pin_key;
        if (savedNorth && typeof savedNorth === "object") {
          const byId = {};
          hydrated.mapPins.forEach((p) => {
            const code = normalizeLocIndex(hydrated.labels[p.id] || p.locationKey || "");
            const side = code ? sanitizeNorthApproach(savedNorth[code]) : null;
            if (side && side !== "north") byId[p.id] = side;
          });
          setNorthApproachByPinId(byId);
        } else {
          setNorthApproachByPinId({});
        }
        setViewMode(allFlowStartViewMode(initialViewMode));
        const loadedOverrides = sanitizeCorridorOverrides(hydrated.ui?.corridor_overrides);
        setSavedCorridorOverrides(cloneCorridorOverrides(loadedOverrides));
        setDraftCorridorOverrides(cloneCorridorOverrides(loadedOverrides));
        setGlobalViewCellPositions(sanitizeGlobalViewLayout(hydrated.ui?.global_view_layout));
        restoreKmzDataProjects(hydrated.ui);
        setConnectionEditMode(false);
        setConnectionSel(emptyConnectionEdit());
        setHydratedFromDb(true);
        setLayoutReady(true);
        setSaveStatus("saved");
        window.setTimeout(() => {
          skipNextSaveRef.current = false;
        }, 0);
      } catch (err) {
        if (cancelled || err?.name === "CanceledError" || err?.code === "ERR_CANCELED") return;
        setHydratedFromDb(false);
        setLayoutReady(true);
        skipNextSaveRef.current = false;
      }
    })();
    return () => {
      cancelled = true;
      ac.abort();
    };
    // syncReleasedPinCodes is stable enough via closure; do not re-fetch/abort on identity churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId]);

  useEffect(() => {
    if (!layoutReady) return;
    onLayoutReady?.();
  }, [layoutReady, onLayoutReady]);

  const applyPeriodPreset = useCallback((nextPeriod) => {
    skipApplyPinDataRef.current = false;
    setActivePeriods([nextPeriod]);
    if (!availableTimes.length) return;
    if (nextPeriod === "WHOLE_DAY") {
      setFromMin(availableTimes[0]);
      setToMin(availableTimes[availableTimes.length - 1]);
      return;
    }
    const override = periodRangeOverrides[nextPeriod];
    const overrideIsAvailable = override
      && (override.from == null || availableTimes.includes(override.from))
      && (override.to == null || availableTimes.includes(override.to));
    if (overrideIsAvailable) {
      setFromMin(override.from);
      setToMin(override.to);
      return;
    }
    const range = automaticPeriodRanges[nextPeriod] || automaticPeriodRanges.AM;
    if (range.from != null && range.to != null) {
      setFromMin(range.from);
      setToMin(range.to);
      return;
    }
    setFromMin(null);
    setToMin(null);
  }, [availableTimes, automaticPeriodRanges, periodRangeOverrides]);

  // Fill From/To once interval times exist, and again if a saved minute is not in that list.
  useEffect(() => {
    if (!availableTimes.length) return;
    if (atrView) {
      const first = availableTimes[0];
      const last = availableTimes[availableTimes.length - 1];
      if (activePeriods.length !== 1 || activePeriods[0] !== "WHOLE_DAY") {
        setActivePeriods(["WHOLE_DAY"]);
      }
      if (fromMin !== first) setFromMin(first);
      if (toMin !== last) setToMin(last);
      return;
    }
    const periodId = activePeriods.includes("WHOLE_DAY") ? "WHOLE_DAY" : (activePeriods[0] || "AM");
    if (periodId !== "WHOLE_DAY") {
      const override = periodRangeOverrides[periodId];
      const overrideIsAvailable = override
        && (override.from == null || availableTimes.includes(override.from))
        && (override.to == null || availableTimes.includes(override.to));
      if (overrideIsAvailable) {
        if (override.from !== fromMin) setFromMin(override.from);
        if (override.to !== toMin) setToMin(override.to);
        return;
      }
      const range = automaticPeriodRanges[periodId];
      if (range?.from != null && range?.to != null) {
        if (range.from !== fromMin) setFromMin(range.from);
        if (range.to !== toMin) setToMin(range.to);
        return;
      }
      if (range) {
        if (fromMin != null) setFromMin(null);
        if (toMin != null) setToMin(null);
        return;
      }
    }
    const next = coerceFlowTimeWindow(fromMin, toMin, availableTimes, periodId);
    if (next.from !== fromMin) setFromMin(next.from);
    if (next.to !== toMin) setToMin(next.to);
  }, [atrView, availableTimes, automaticPeriodRanges, periodRangeOverrides, fromMin, toMin, activePeriods, setActivePeriods, setFromMin, setToMin]);

  const syncActivePeriodsFromRange = useCallback((from, to) => {
    setActivePeriods(activePeriodsForRange(from, to, availableTimes));
  }, [availableTimes]);

  const selectedPeriodId = atrView || activePeriods.includes("WHOLE_DAY")
    ? "WHOLE_DAY"
    : (activePeriods[0] || "AM");

  const periodRangeForRow = useCallback((periodId) => {
    if (selectedPeriodId === periodId) return { from: fromMin, to: toMin };
    if (periodId === "WHOLE_DAY") {
      return { from: availableTimes[0] ?? null, to: availableTimes[availableTimes.length - 1] ?? null };
    }
    const override = periodRangeOverrides[periodId];
    if (override
      && (override.from == null || availableTimes.includes(override.from))
      && (override.to == null || availableTimes.includes(override.to))) return override;
    if (periodId !== "WHOLE_DAY" && automaticPeriodRanges[periodId]) {
      return automaticPeriodRanges[periodId];
    }
    const preset = PERIOD_DEFAULTS[periodId] || PERIOD_DEFAULTS.AM;
    return availableTimes.length
      ? snapPeriodToAvailableTimes(preset.from, preset.to, availableTimes)
      : { from: null, to: null };
  }, [selectedPeriodId, availableTimes, fromMin, toMin, periodRangeOverrides, automaticPeriodRanges]);

  const handlePeriodBoundaryChange = useCallback((periodId, side, value) => {
    if (String(value ?? "") === "") {
      const currentRange = periodRangeForRow(periodId);
      const nextRange = { ...currentRange, [side]: null };
      skipApplyPinDataRef.current = false;
      setActivePeriods([periodId]);
      setPeriodRangeOverrides((previous) => ({ ...previous, [periodId]: nextRange }));
      setFromMin(nextRange.from);
      setToMin(nextRange.to);
      return;
    }
    const currentPeriodRange = periodRangeForRow(periodId);
    if (currentPeriodRange.from == null || currentPeriodRange.to == null) {
      const nextRange = { ...currentPeriodRange, [side]: Number(value) };
      // Choosing PM From moves the Noon boundary immediately, even while PM
      // To is still Select. Treat the chosen From as a temporary one-slot PM
      // range for boundary adjustment, then preserve the user's blank To.
      if (periodId === "PM" && side === "from") {
        const ranges = {
          AM: periodRangeForRow("AM"),
          NOON: periodRangeForRow("NOON"),
          PM: { ...nextRange, to: nextRange.to ?? Number(value) },
        };
        const adjustedRanges = adjustFlowPeriodRanges(ranges, periodId, side, value, availableTimes);
        const adjustedRange = adjustedRanges?.PM;
        if (adjustedRange?.from != null) {
          const nextRanges = {
            ...adjustedRanges,
            PM: { ...adjustedRange, to: currentPeriodRange.to },
          };
          skipApplyPinDataRef.current = false;
          setActivePeriods([periodId]);
          setPeriodRangeOverrides(nextRanges);
          setFromMin(nextRanges.PM.from);
          setToMin(nextRanges.PM.to);
          return;
        }
      }
      if (nextRange.from != null && nextRange.to != null) {
        const ranges = {
          AM: periodRangeForRow("AM"),
          NOON: periodRangeForRow("NOON"),
          PM: periodRangeForRow("PM"),
          [periodId]: nextRange,
        };
        const adjustedRanges = adjustFlowPeriodRanges(ranges, periodId, side, value, availableTimes);
        const adjustedRange = adjustedRanges?.[periodId];
        if (adjustedRange?.from != null || adjustedRange?.from === 0) {
          skipApplyPinDataRef.current = false;
          setActivePeriods([periodId]);
          setPeriodRangeOverrides(adjustedRanges);
          setFromMin(adjustedRange.from);
          setToMin(adjustedRange.to);
          return;
        }
      }
      skipApplyPinDataRef.current = false;
      setActivePeriods([periodId]);
      setPeriodRangeOverrides((previous) => ({ ...previous, [periodId]: nextRange }));
      setFromMin(nextRange.from);
      setToMin(nextRange.to);
      return;
    }
    const ranges = {
      AM: periodRangeForRow("AM"),
      NOON: periodRangeForRow("NOON"),
      PM: periodRangeForRow("PM"),
    };
    const nextRanges = adjustFlowPeriodRanges(ranges, periodId, side, value, availableTimes);
    if (!nextRanges) return;
    const selectedRange = nextRanges[periodId];
    if (!selectedRange?.from && selectedRange?.from !== 0) return;

    skipApplyPinDataRef.current = false;
    setActivePeriods([periodId]);
    setPeriodRangeOverrides(nextRanges);
    setFromMin(selectedRange.from);
    setToMin(selectedRange.to);
  }, [availableTimes, periodRangeForRow, setActivePeriods, setFromMin, setPeriodRangeOverrides, setToMin]);

  const handlePeriodFromChange = useCallback((periodId, value) => {
    handlePeriodBoundaryChange(periodId, "from", value);
  }, [handlePeriodBoundaryChange]);

  const handlePeriodToChange = useCallback((periodId, value) => {
    handlePeriodBoundaryChange(periodId, "to", value);
  }, [handlePeriodBoundaryChange]);

  const hasFlowCompareFiles = useMemo(() => {
    if (atrStudy) return true;
    return files.some((f) => {
      if (!isFlowCompareFile(f)) return false;
      const t = detectFlowType(f.file_name);
      return Boolean(t) && !isFlowCompareSkipType(t);
    });
  }, [files, atrStudy]);

  const vehicleClassAlert = useMemo(() => {
    if (!vehicleClassReady) return null;
    const rows = findMisspelledClassificationsInAllFlowFiles(tmcFiles);
    return formatMisspelledClassificationAlert(rows, { context: "allFlow" });
  }, [tmcFiles, vehicleClassReady]);

  useEffect(() => {
    setVehicleClassAlertDismissed(false);
  }, [projectId]);

  const fileLocIndexes = useMemo(() => extractLocIndexesFromFiles(tmcFiles), [tmcFiles]);

  const pinMatchName = useCallback((pinId) => {
    const edited = pinNameEdits[pinId];
    if (edited != null && String(edited).trim() !== "") return String(edited).trim();
    return String(labels[pinId] || "").trim();
  }, [pinNameEdits, labels]);

  const pinFileMapRef = useRef({});
  const reloadCellValues = useCallback((from, to) => {
    if (from == null || to == null) return;
    const map = pinFileMapRef.current;
    setCells((prev) => {
      const nc = { ...prev };
      nodeKeys.forEach((key) => {
        const file = map[key];
        const slots = nodeSlots[key] || [];
        if (!file) return;
        const computed = startSlotValues(file, from, to);
        const cellData = emptyCells(slots);
        slots.forEach((slotKey) => {
          const v = computed[slotKey];
          cellData[slotKey] = v === "null" ? "null" : String(v ?? "0");
        });
        nc[key] = cellData;
      });
      return nc;
    });
  }, [nodeKeys, nodeSlots]);

  const handleTypeToggle = useCallback((type, on) => {
    skipApplyPinDataRef.current = false;
    setSelectedTypes((prev) => {
      if (on) return prev.includes(type) ? prev : [...prev, type];
      return prev.filter((t) => t !== type);
    });
    // Loc edits belong to the previous mix. Drop them so every interval refreshes.
    setIterateAdjByPairKey({});
    // Clear slot values only — keep map pins, codes, and edited names.
    setCells({});
    setNodeSlots({});
    setNodeKeys([]);
  }, []);

  const handleAtrViewChange = useCallback((on) => {
    skipApplyPinDataRef.current = false;
    setAtrView(Boolean(on));
  }, []);

  const handleAtrVolumeToggle = useCallback((on) => {
    skipApplyPinDataRef.current = false;
    setIterateAdjByPairKey({});
    setAtrVolumeOn(Boolean(on));
  }, []);

  const handleAtrClassGroupsChange = useCallback((next) => {
    skipApplyPinDataRef.current = false;
    // Cars-only loc edits would keep 7:00 / 7:15 (and later clocks) on Cars after Select All.
    setIterateAdjByPairKey({});
    if (!(next || []).length) skipAtrClassDefaultRef.current = true;
    setAtrClassGroups(next);
  }, []);

  const handleFlowTypeSelection = useCallback((next) => {
    skipApplyPinDataRef.current = false;
    const list = Array.isArray(next) ? next.filter(Boolean) : [];
    setSelectedTypes(list);
    setIterateAdjByPairKey({});
    setCells({});
    setNodeSlots({});
    setNodeKeys([]);
  }, []);

  const hasTmc = Boolean(tmcFiles.length);
  const hasAtr = Boolean(Array.isArray(atrFiles) && atrFiles.length);
  const tmcTypeTabs = useMemo(() => splitTmcFlowTypes(types), [types]);
  const atrBikeKeys = useMemo(() => atrBikeClassKeys(atrClassKeys), [atrClassKeys]);
  const atrVehicleKeys = useMemo(() => atrVehicleClassKeys(atrClassKeys), [atrClassKeys]);
  const pedsAvailable = useMemo(() => hasPedsFlowData(tmcFiles), [tmcFiles]);
  const flowTypeTabs = useMemo(() => flowTypeTabStates({
    atrView,
    bikeCount: atrView ? atrBikeKeys.length : tmcTypeTabs.bikes.length,
    pedsAvailable,
  }), [atrView, atrBikeKeys, tmcTypeTabs, pedsAvailable]);
  const activeFlowTypeTab = activeFlowTypeTabId(flowTypeTabs, flowTypeTab);
  const flowTypeTabItems = activeFlowTypeTab === "bikes"
    ? bikeTabItems({
      atrView,
      bikeTypes: tmcTypeTabs.bikes,
      selectedTypes,
      atrBikeKeys,
      atrClassGroups,
      atrVolumeOn,
      pedsAvailable,
      pedsOn,
      onPedsChange: setPedsOn,
      onTypeToggle: handleTypeToggle,
      onAtrGroupsChange: handleAtrClassGroupsChange,
    })
    : [];
  /** Flow Type filter for the map. Edit data ignores this and lists every sheet. */
  const sheetFlowFilter = useMemo(() => ({
    tmcTypes: selectedTypes,
    pedsOn,
    atrVolumeOn,
    atrClasses,
  }), [selectedTypes, pedsOn, atrVolumeOn, atrClasses]);
  const globalViewTypes = useMemo(() => globalViewFlowTypes({
    tmcTypes: hasTmc ? types : [],
    atrStudy,
    hasTmc,
    hasAtr,
    atrClassKeys,
    atrClassGroups,
  }), [hasTmc, hasAtr, types, atrStudy, atrClassKeys, atrClassGroups]);
  const globalViewSelected = useMemo(() => globalViewSelectedFlowTypes({
    flowTypes: globalViewTypes,
    tmcSelected: selectedTypes,
    atrVolumeOn,
    atrClassGroups,
  }), [globalViewTypes, selectedTypes, atrVolumeOn, atrClassGroups]);
  const globalViewClassHint = useMemo(
    () => globalViewAtrClassHint({ atrClassKeys, atrClassGroups, atrVolumeOn }),
    [atrClassKeys, atrClassGroups, atrVolumeOn],
  );
  const handleUploadDaysChange = useCallback((next) => {
    skipApplyPinDataRef.current = false;
    const days = Array.isArray(next) ? next : [];
    if (filterStudy === "atr") setSelectedAtrDays(days);
    else setSelectedTmcDays(days);
    setPeriodRangeOverrides({});
    setFromMin(null);
    setToMin(null);
    setCells({});
    setNodeSlots({});
    setNodeKeys([]);
  }, [filterStudy, setFromMin, setPeriodRangeOverrides, setToMin]);

  useEffect(() => {
    if (!mapPins.length) return;
    if (skipApplyPinDataRef.current) return;
    if (!selectedTypes.length) {
      // No Types checked → pins stay on the map, but with empty TMC values.
      setCells({});
      setNodeSlots({});
      setNodeKeys([]);
    }
    // Slot values are filled from pinFileMap once the checked Types change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTypes.join("|")]);

  useEffect(() => {
    if (!populated || !nodeKeys.length) return;
    if (skipApplyPinDataRef.current) return;
    if (fromMin == null || toMin == null) {
      setCells({});
      setNodeSlots({});
      setNodeKeys([]);
      return;
    }
    reloadCellValues(fromMin, toMin);
  }, [fromMin, toMin, populated, nodeKeys.length, reloadCellValues]);

  const clearPinsOnly = () => {
    if (mapPins.length) {
      pushUndo({
        type: "clear",
        mapPins: mapPins.map((p) => ({ ...p })),
        cells: { ...cells },
        nodeSlots: { ...nodeSlots },
        nodeKeys: [...nodeKeys],
        labels: { ...labels },
        pinNameEdits: { ...pinNameEdits },
        selectedKeys: [...selectedKeys],
        releasedPinCodes: [...releasedPinCodesRef.current],
      });
    }
    allowEmptySaveRef.current = true;
    setHydratedFromDb(false);
    setMapPins([]);
    setCells({});
    setNodeSlots({});
    setNodeKeys([]);
    setLabels({});
    setPinNameEdits({});
    setPinGridArrowsById({});
    setGridHeadingOffsetByPinId({});
    setConfirmedLegsByPinId({});
    setNorthApproachByPinId({});
    setIterateAdjByPairKey({});
    setIterateBoundByPinId({});
    setSavedCorridorOverrides(cloneCorridorOverrides(EMPTY_CORRIDOR_OVERRIDES));
    setDraftCorridorOverrides(cloneCorridorOverrides(EMPTY_CORRIDOR_OVERRIDES));
    setGlobalViewCellPositions({});
    setConnectionEditMode(false);
    setConnectionSel(emptyConnectionEdit());
    setSelectedKeys([]);
    setIterateMode(viewMode === "map");
    iterateSelectionStashRef.current = [];
    syncReleasedPinCodes([]);
  };

  const pushPinMoveUndo = useCallback((pinId, from) => {
    if (!from) return;
    pushUndo({
      type: "move",
      pinId,
      lat: from.lat,
      lng: from.lng,
      inScope: from.inScope !== false,
    });
  }, [pushUndo]);

  const undoLast = useCallback(() => {
    const stack = undoStackRef.current;
    if (!stack.length) return;
    const entry = stack[stack.length - 1];
    undoStackRef.current = stack.slice(0, -1);
    syncCanUndo();

    if (entry.type === "clear") {
      setMapPins(entry.mapPins || []);
      setCells(entry.cells || {});
      setNodeSlots(entry.nodeSlots || {});
      setNodeKeys(entry.nodeKeys || []);
      setLabels(entry.labels || {});
      setPinNameEdits(entry.pinNameEdits || {});
      setSelectedKeys(entry.selectedKeys || []);
      syncReleasedPinCodes(entry.releasedPinCodes || []);
      return;
    }

    if (entry.type === "move") {
      setMapPins((prev) => prev.map((pin) => (
        pin.id === entry.pinId
          ? { ...pin, lat: entry.lat, lng: entry.lng, inScope: entry.inScope !== false }
          : pin
      )));
    }
  }, [syncCanUndo, syncReleasedPinCodes]);

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const deferredSelectedSet = useDeferredValue(selectedSet);

  // Always resolve files by loc code (001), not the display title — otherwise a
  // stale "… HT-001" edit breaks Cars matching and the info box falls back to
  // through-only All Flow slots.
  const pinFileMap = useMemo(() => {
    const map = {};
    mapPins.forEach((pin) => {
      const code = String(labels[pin.id] || "").trim();
      if (!code) return;
      const file = fileForPinName(code);
      if (file) map[pin.id] = file;
    });
    return map;
  }, [mapPins, labels, fileForPinName]);
  pinFileMapRef.current = pinFileMap;

  // Saved layouts set skipApplyPinDataRef so a later file refresh does not
  // wipe edited counts. Pins with no slots yet still need a fill, or a large
  // project stays yellow after Cars is already checked: the saved state
  // arrives before the counts, and the skip used to block every pin.
  const pinsMissingSlots = mapPins
    .filter((pin) => pin.inScope !== false && !(nodeSlots[pin.id]?.length))
    .map((pin) => pin.id)
    .join("|");

  useEffect(() => {
    if (fromMin == null || toMin == null || !mapPins.length) return;
    // Session spreadsheet edits must replace frozen layout counts, even when a
    // saved All Flow layout asked us not to refill pins from the files.
    const preserveSaved = skipApplyPinDataRef.current && editCount(editCache) === 0;
    const savedIds = savedSlotPinIdsRef.current;
    const slotsById = {};
    const cellsById = {};
    const drop = [];
    for (const pin of mapPins) {
      if (pin.inScope === false) continue;
      const name = (labels[pin.id] || "").trim();
      if (!name) continue;
      if (preserveSaved && savedIds?.has(pin.id) && nodeSlots[pin.id]?.length) continue;
      const file = pinFileMap[pin.id];
      if (flowFileAwaitingSeries(file)) continue;
      if (!file) {
        drop.push(pin.id);
        continue;
      }
      const slots = visibleSlotsForFile(file);
      const computed = startSlotValues(file, fromMin, toMin);
      const cellData = emptyCells(slots);
      slots.forEach((slotKey) => {
        const v = computed[slotKey];
        cellData[slotKey] = v === "null" ? "null" : String(v ?? "0");
      });
      slotsById[pin.id] = slots;
      cellsById[pin.id] = cellData;
    }
    if (!drop.length && !Object.keys(cellsById).length) return;
    const dropSet = new Set(drop);
    setNodeSlots((prev) => {
      const next = { ...prev };
      for (const id of drop) delete next[id];
      Object.assign(next, slotsById);
      return next;
    });
    setCells((prev) => {
      const next = { ...prev };
      for (const id of drop) delete next[id];
      Object.assign(next, cellsById);
      return next;
    });
    setNodeKeys((prev) => {
      const next = prev.filter((id) => !dropSet.has(id));
      for (const id of Object.keys(cellsById)) {
        if (!next.includes(id)) next.push(id);
      }
      return next;
    });
  }, [fromMin, toMin, mapPins, labels, pinFileMap, pinsMissingSlots, overlayCache]);

  // Geometry ignores the Flow Type checkboxes — union of every vehicle CSV for
  // the loc code — so a quiet bike approach cannot collapse a real T-junction.
  const pinGeometryFileMap = useMemo(() => {
    const map = {};
    mapPins.forEach((pin) => {
      const code = String(labels[pin.id] || "").trim();
      if (!code) return;
      const file = mergeFlowFiles(flowFilesForPin(filesByLoc, code, scopedFiles));
      if (file) map[pin.id] = file;
    });
    return map;
  }, [mapPins, labels, scopedFiles, filesByLoc]);

  // Leg volumes for matching a connection's two ends: every class that adds up,
  // whatever Flow Type is checked.
  const pinBalanceFileMap = useMemo(() => {
    const map = {};
    mapPins.forEach((pin) => {
      const code = String(labels[pin.id] || "").trim();
      if (!code) return;
      const file = balanceFlowFile(flowFilesForPin(filesByLoc, code, scopedFiles));
      if (file) map[pin.id] = file;
    });
    return map;
  }, [mapPins, labels, scopedFiles, filesByLoc]);

  const activeSidesByLocCode = useMemo(() => {
    const out = {};
    for (const pin of mapPins) {
      const code = pinLocCode(pin, labels);
      if (!code) continue;
      const file = pinFileMap[pin.id];
      const geometryFile = pinGeometryFileMap[pin.id] || file;
      out[code] = mergeActiveConnectionSides(
        connectionVolumeSides(
          file,
          geometryFile,
          fromMin,
          toMin,
          northApproachByPinId[pin.id],
        ),
        confirmedLegsByPinId[pin.id],
      );
    }
    return out;
  }, [
    mapPins,
    labels,
    pinFileMap,
    pinGeometryFileMap,
    fromMin,
    toMin,
    confirmedLegsByPinId,
    northApproachByPinId,
  ]);

  /**
   * Pairs exactly as the grid draws them (Google Directions + overrides).
   */
  const livePairsRef = useRef(null);
  const [drawnCorridorPairs, setDrawnCorridorPairs] = useState(null);
  /** Legs Iterate compares. Manual rotate does not rewrite these. */
  const [iterateCorridorPairs, setIterateCorridorPairs] = useState(null);
  const handleCorridorPairsChange = useCallback((pairs) => {
    const next = Array.isArray(pairs) ? pairs : null;
    livePairsRef.current = next;
    setDrawnCorridorPairs(next);
  }, []);
  const handleIterateCorridorPairsChange = useCallback((pairs) => {
    setIterateCorridorPairs(Array.isArray(pairs) ? pairs : null);
  }, []);
  const connectionPairs = useCallback(() => {
    const live = livePairsRef.current;
    if (Array.isArray(live)) return live;
    return effectiveCorridorNeighborPairs(mapPins, {
      corridorOverrides: draftCorridorOverrides,
      labels,
      pairs: [],
    });
  }, [mapPins, draftCorridorOverrides, labels]);

  const applyConnectionResult = useCallback((result, pairs, occupied) => {
    if (result.action !== "reassign" && result.action !== "add") return;
    const keepPin = pinByLocCode.get(result.keep);
    const nextPin = pinByLocCode.get(result.next);
    if (!keepPin || !nextPin) return;
    const destOcc = occupied?.[result.next] || {};
    if (isConnectionSideBlocked(result.toSide, destOcc)) return;
    const inferred = inferApproachSides(keepPin, nextPin);
    const toSide = result.toSide || inferred.toSide;
    if (isConnectionSideBlocked(toSide, destOcc)) return;
    const srcOcc = occupied?.[result.keep] || {};
    const srcActive = activeSidesByLocCode[result.keep] || null;
    let fromSide = result.fromSide || "";
    if (!fromSide) {
      if (result.action === "reassign") {
        fromSide = locApproachOnPair(pairs, result.oldA, result.oldB, result.keep, labels)
          || inferred.fromSide;
      } else {
        fromSide = pickFreeConnectionSide(srcOcc, inferred.fromSide, srcActive);
      }
    }
    if (!fromSide) return;
    if (result.action === "add" && isConnectionSideBlocked(fromSide, srcOcc)) return;
    const sides = { fromSide, toSide };
    const street = rememberedStreetForPair(
      draftCorridorOverrides,
      result.keep,
      result.next,
    ) || corridorStreetMemoryRef.current[locPairKey(result.keep, result.next)] || "";
    if (result.action === "reassign") {
      if (!result.oldA || !result.oldB) return;
      setDraftCorridorOverrides((prev) => (
        withReassignedPair(prev, result.oldA, result.oldB, result.keep, result.next, { ...sides, street })
      ));
    } else {
      setDraftCorridorOverrides((prev) => (
        withAddedPair(prev, { a: result.keep, b: result.next, ...sides, street })
      ));
    }
    setConnectionSel(connectionEditState(result));
  }, [pinByLocCode, labels, activeSidesByLocCode, draftCorridorOverrides]);

  const handleConnectionPinClick = useCallback((pinId) => {
    const pin = mapPins.find((p) => p.id === pinId);
    const code = pinLocCode(pin, labels);
    if (!code) return;

    const selected = connectionSel.selectedCodes || [];
    const keep = selected.length === 1 ? selected[0] : "";
    const nextKey = keep ? locPairKey(keep, code) : "";
    const pairs = connectionPairs();
    const alreadyLinked = Boolean(nextKey) && pairs.some((pair) => (
      locPairKey(pinLocCode(pair.a, labels), pinLocCode(pair.b, labels)) === nextKey
    ));
    const occupied = occupiedSidesByLocCode(pairs, labels);
    const result = prepareConnectionDestination(connectionSel, code, occupied[code] || {}, {
      existingKey: alreadyLinked ? nextKey : "",
      activeForDest: activeSidesByLocCode[code] || null,
    });
    if (result.action === "need_unselect" || result.action === "noop" || result.action === "need_from_side") return;

    if (result.action === "reassign" || result.action === "add") {
      applyConnectionResult(result, pairs, occupied);
      return;
    }

    setConnectionSel(connectionEditState(result));
  }, [mapPins, labels, connectionSel, connectionPairs, applyConnectionResult, activeSidesByLocCode]);

  const handleConnectionListPick = useCallback((pinId) => {
    const pin = mapPins.find((p) => p.id === pinId);
    const code = pinLocCode(pin, labels);
    if (!code) return;
    const selected = connectionSel.selectedCodes || [];
    if (selected.length === 0) {
      const pairs = connectionPairs();
      const occupied = occupiedSidesByLocCode(pairs, labels);
      const result = prepareConnectionOrigin(code, occupied[code] || {}, {
        activeForSource: activeSidesByLocCode[code] || null,
      });
      setConnectionSel(connectionEditState(result));
      return;
    }
    const result = selectPendingTarget(connectionSel, code);
    if (result.action === "need_unselect" || result.action === "noop" || result.action === "need_from_side") return;
    setConnectionSel(connectionEditState(result));
  }, [mapPins, labels, connectionSel, connectionPairs, activeSidesByLocCode]);

  const handleConnectionLegClick = useCallback((pinId, side) => {
    const pin = mapPins.find((p) => p.id === pinId);
    const code = pinLocCode(pin, labels);
    if (!code) return;
    const pairs = connectionPairs();
    const occupied = occupiedSidesByLocCode(pairs, labels);
    if (isConnectionSideBlocked(side, occupied[code] || {})) return;
    const selectedKey = connectionSel.selectedCorridorKey || "";
    const pairKey = selectedKey && codesOfCorridorKey(selectedKey).includes(code)
      ? selectedKey
      : "";
    const result = clickConnectionLeg(connectionSel, code, side, { pairKey });
    if (result.action === "need_from_side" || result.action === "noop") return;
    if (result.action === "pick_from_side" || result.action === "clear_from_side") {
      setConnectionSel(connectionEditState(result));
      return;
    }
    if (result.action === "relocate") {
      const hits = pairsForLocCode(pairs, code, labels);
      const pair = hits.find((row) => (
        locPairKey(pinLocCode(row.a, labels), pinLocCode(row.b, labels)) === result.selectedCorridorKey
      )) || hits[0];
      if (!pair) return;
      const remembered = corridorStreetMemoryRef.current[result.selectedCorridorKey]
        || rememberedStreetForPair(draftCorridorOverrides, pinLocCode(pair.a, labels), pinLocCode(pair.b, labels));
      const pairWithStreet = remembered && !pair.street ? { ...pair, street: remembered } : pair;
      setDraftCorridorOverrides((prev) => (
        withMovedConnectionSide(prev, pairWithStreet, labels, code, side)
      ));
      setConnectionSel(connectionEditState(result));
      return;
    }
    applyConnectionResult(result, pairs, occupied);
  }, [mapPins, labels, connectionSel, connectionPairs, draftCorridorOverrides, applyConnectionResult]);

  const pinDisplayNames = useMemo(() => {
    const map = {};
    mapPins.forEach((pin) => {
      const locName = String(labels[pin.id] || "").trim();
      const edited = pinNameEdits[pin.id];
      const editedTrim = edited != null ? String(edited).trim() : "";
      // Keep custom titles. Auto / file-stem titles stay as the location code
      // even when only one Flow Type is checked.
      if (editedTrim && !isAutoFlowPinLabel(editedTrim)) {
        map[pin.id] = editedTrim;
      } else {
        map[pin.id] = locName;
      }
    });
    return map;
  }, [mapPins, labels, pinNameEdits]);

  const buildChainSections = useCallback((orderedPins, boundByPinId, corridorPairs) => {
    const files = orderedPins.map((p) => (
      isAtrLocIndex(labels[p.id])
        ? atrFileForIterate(pinFileMap[p.id])
        : pinFileMap[p.id]
    ));
    const maps = files.map(buildIntervalMap);
    const minutes = unionMinutesInRange(maps, iterateFromMin, iterateToMin);

    const sections = [];
    const locationNotices = [];
    const boundNotices = [];
    const unlinkedPinIds = [];
    for (let i = 0; i < orderedPins.length - 1; i++) {
      const pinA = orderedPins[i];
      const pinB = orderedPins[i + 1];
      const locCodeA = normalizeLocIndex(labels[pinA.id]) || pinMatchName(pinA.id);
      const locCodeB = normalizeLocIndex(labels[pinB.id]) || pinMatchName(pinB.id);
      const headA = iterateLocHeader(locCodeA, pinDisplayNames[pinA.id] || pinMatchName(pinA.id));
      const headB = iterateLocHeader(locCodeB, pinDisplayNames[pinB.id] || pinMatchName(pinB.id));
      const physicalA = locApproachOnPair(corridorPairs, locCodeA, locCodeB, locCodeA, labels);
      const physicalB = locApproachOnPair(corridorPairs, locCodeA, locCodeB, locCodeB, labels);
      const sideA = iterateDisplaySide(physicalA, northApproachByPinId[pinA.id]) || physicalA;
      const sideB = iterateDisplaySide(physicalB, northApproachByPinId[pinB.id]) || physicalB;
      const boundsConnect = iterateChosenBoundsConnect(
        boundByPinId[pinA.id],
        boundByPinId[pinB.id],
        sideA,
        sideB,
      );
      if (!sideA || !sideB) {
        locationNotices.push(noDirectConnectionNotice(headA, headB));
        boundNotices.push(noDirectConnectionNotice(headA, headB));
        unlinkedPinIds.push(pinA.id, pinB.id);
      } else if (!boundsConnect) {
        boundNotices.push(noDirectConnectionNotice(headA, headB));
      }
      const atrA = isAtrLocIndex(labels[pinA.id]);
      const atrB = isAtrLocIndex(labels[pinB.id]);
      const streams = atrA && atrB
        ? atrIteratePanelSections(
          boundByPinId[pinA.id],
          boundByPinId[pinB.id],
          boundsConnect,
          sideA,
          sideB,
        )
        : iteratePanelSectionsForPair(
          boundByPinId[pinA.id],
          boundByPinId[pinB.id],
          boundsConnect,
          sideA,
          sideB,
          atrA,
          atrB,
        );
      for (const stream of streams) {
        const boundColA = stream.turnPair ? (stream.boundBySide?.[sideA] || stream.boundA) : stream.boundA;
        const boundColB = stream.turnPair ? (stream.boundBySide?.[sideB] || stream.boundB) : stream.boundB;
        const slots = stream.slotA
          ? { slotA: stream.slotA, slotB: stream.slotB }
          : (stream.mixedPair
            ? iterateMixedSlots(stream.boundA, stream.boundB, pinA, pinB, stream.useOppositeSlots)
            : iterateStreamSlots(boundColA, boundColB, pinA, pinB));
        const endA = iterateMacroEnd(boundColA, pinA, pinB);
        const rows = minutes.map((m) => {
          const hitA = maps[i][m];
          const hitB = maps[i + 1][m];
          const valsA = hitA ? intervalSlotValues(files[i], hitA.idx) : null;
          const valsB = hitB ? intervalSlotValues(files[i + 1], hitB.idx) : null;
          const valA = iterateSlotOrZero(valsA, slots.slotA);
          const valB = iterateSlotOrZero(valsB, slots.slotB);
          const cmp = flowCompare(valA, valB);
          return {
            label: iterateIntervalLabel(maps, m),
            segments: [{
              valA,
              valB,
              dif: iterateDisplayedDif(boundColA, boundColB, valA, valB, endA, stream.inSide),
              status: globalViewStatusForCmp(cmp),
            }],
          };
        });
        sections.push({
          title: stream.title,
          pairKey: locPairKey(locCodeA, locCodeB),
          sectionKey: stream.stream,
          segments: [{
            headA,
            headB,
            boundA: boundColA,
            boundB: boundColB,
            endA,
            inSide: stream.inSide || "",
            pinIdA: pinA.id,
            pinIdB: pinB.id,
            slotA: slots.slotA,
            slotB: slots.slotB,
          }],
          rows,
        });
      }
    }
    return { sections, locationNotices, boundNotices, unlinkedPinIds };
  }, [pinFileMap, labels, pinMatchName, pinDisplayNames, northApproachByPinId, iterateFromMin, iterateToMin]);

  const iterateChains = useMemo(() => {
    if (!iterateMode) return [];
    if (deferredSelectedSet.size < 2) return [];

    const selectedPins = mapPins.filter(
      (pin) => deferredSelectedSet.has(pin.id) && pinFileMap[pin.id],
    );
    if (selectedPins.length < 2) return [];

    let latMin = Infinity;
    let latMax = -Infinity;
    let lngMin = Infinity;
    let lngMax = -Infinity;
    for (const p of selectedPins) {
      latMin = Math.min(latMin, p.lat);
      latMax = Math.max(latMax, p.lat);
      lngMin = Math.min(lngMin, p.lng);
      lngMax = Math.max(lngMax, p.lng);
    }
    const horizontal = (lngMax - lngMin) >= (latMax - latMin);

    const geoOrdered = [...selectedPins].sort((a, b) => (
      horizontal ? (a.lng - b.lng) : (b.lat - a.lat)
    ));
    // Use the dashes drawn for every location. A pair picked in Iterate Mode
    // is connected only when that dash exists. Selecting 002 and 003 while
    // 001 sits between them is not a connection.
    const corridorPairs = iterateCorridorPairs ?? drawnCorridorPairs ?? [];
    const ordered = orderPinsByCorridorPairs(geoOrdered, corridorPairs) || geoOrdered;
    const boundByPinId = {};
    const pinDirs = ordered.map((p, idx) => {
      // A missing leg does not drop a bound. Another leg can still carry that
      // direction, so a 3-leg loc keeps NB, SB, EB, and WB.
      const bounds = ITER_BOUNDS;
      const neighbor = ordered[idx + 1] || ordered[idx - 1];
      const connectedPhysical = neighbor
        ? locApproachOnPair(
          corridorPairs,
          pinLocCode(p, labels),
          pinLocCode(neighbor, labels),
          pinLocCode(p, labels),
          labels,
        )
        : "";
      const neighborPhysical = neighbor
        ? locApproachOnPair(
          corridorPairs,
          pinLocCode(p, labels),
          pinLocCode(neighbor, labels),
          pinLocCode(neighbor, labels),
          labels,
        )
        : "";
      const connectedSide = iterateDisplaySide(connectedPhysical, northApproachByPinId[p.id]) || connectedPhysical;
      const neighborSide = iterateDisplaySide(neighborPhysical, northApproachByPinId[neighbor?.id]) || neighborPhysical;
      const connDefault = defaultBoundForConnection(connectedSide, neighborSide, connectedSide);
      const bound = sanitizeIterateBound(
        iterateBoundByPinId[p.id],
        bounds,
        connDefault || defaultIterateBoundFromConnection(connectedSide, bounds, horizontal),
      );
      boundByPinId[p.id] = bound;
      return {
        id: p.id,
        label: pinDisplayNames[p.id] || pinMatchName(p.id) || p.id,
        bound,
        bounds: bounds.length ? bounds : [bound],
      };
    });
    const built = buildChainSections(ordered, boundByPinId, corridorPairs);
    if (!built.sections.some((s) => s.rows.length)) return [];

    return [{
      key: ordered.map((p) => p.id).join("|"),
      horizontal,
      pinLabels: pinDirs.map((p) => p.label),
      pinDirs: pinDirs.map((pin) => ({
        ...pin,
        unlinked: built.unlinkedPinIds.includes(pin.id),
      })),
      sections: built.sections,
      locationNotices: built.locationNotices,
      boundNotices: built.boundNotices,
    }];
  }, [iterateMode, mapPins, pinFileMap, pinDisplayNames, pinMatchName, buildChainSections, deferredSelectedSet, effectiveCorridorOverrides, labels, iterateBoundByPinId, drawnCorridorPairs, iterateCorridorPairs, northApproachByPinId]);

  // Drop saved file-stem pin titles so the map chip shows the location code.
  useEffect(() => {
    if (!mapPins.length) return;
    setPinNameEdits((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const pin of mapPins) {
        const locName = String(labels[pin.id] || "").trim();
        const cur = next[pin.id];
        const curTrim = cur != null ? String(cur).trim() : "";
        if (curTrim && !isAutoFlowPinLabel(curTrim)) continue;
        if (curTrim && isAutoFlowPinLabel(curTrim)) {
          if (locName) {
            next[pin.id] = locName;
          } else {
            delete next[pin.id];
          }
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [mapPins, labels]);

  saveSnapshotRef.current = {
    projectId,
    mapPins,
    labels,
    pinDisplayNames,
    atrView,
    tmcDataProjectId,
    atrDataProjectId,
    // Hand edits live in the session cache only. A pin with edits is saved without its frozen counts.
    cells: withoutEditedPins(cells, labels, editCache),
    nodeSlots: withoutEditedPins(nodeSlots, labels, editCache),
    pinGridArrowsById,
    iterateAdjByPairKey,
    activePeriods,
    pedsOn,
    ui: {
      selected_types: selectedTypes,
      atr_volume_on: atrVolumeOn,
      atr_class_groups: sanitizeAtrClassGroups(atrClassGroups),
      from_min: fromMin,
      to_min: toMin,
      time_ranges_by_study: serializeAllFlowTimeRanges(timeRangesByStudy),
      view_mode: viewMode === "legs" ? "legs" : viewMode === "map" ? "map" : "global",
      selected_pin_keys: iteratePinKeysForState(
        iterateMode ? selectedKeys : iterateSelectionStashRef.current,
        labels,
      ),
      grid_heading_offset_by_pin_key: Object.fromEntries(
        Object.entries(gridHeadingOffsetByPinId)
          .map(([id, off]) => {
            const code = normalizeLocIndex(labels[id] || "") || String(labels[id] || "").trim();
            return code && Number.isFinite(Number(off)) ? [code, Number(off)] : null;
          })
          .filter(Boolean),
      ),
      confirmed_legs_by_pin_key: Object.fromEntries(
        Object.entries(confirmedLegsByPinId)
          .map(([id, sides]) => {
            const code = normalizeLocIndex(labels[id] || "") || String(labels[id] || "").trim();
            const list = Array.isArray(sides) ? sides.filter(Boolean) : [];
            return code && list.length ? [code, list] : null;
          })
          .filter(Boolean),
      ),
      north_approach_by_pin_key: Object.fromEntries(
        Object.entries(northApproachByPinId)
          .map(([id, side]) => {
            const code = normalizeLocIndex(labels[id] || "") || String(labels[id] || "").trim();
            const n = sanitizeNorthApproach(side);
            return code && n && n !== "north" ? [code, n] : null;
          })
          .filter(Boolean),
      ),
      corridor_overrides: sanitizeCorridorOverrides(savedCorridorOverrides),
      global_view_layout: sanitizeGlobalViewLayout(globalViewCellPositions),
      // The overlay KMZ's project is never saved. Only the study's own ATR project is.
      atr_data_project_id: (atrStudy && atrDataProjectId) || undefined,
    },
    atrStudy: Boolean(atrStudy),
  };

  const publishLiveNow = (opts = {}) => {
    if (applyingLiveRef.current) return;
    const snap = saveSnapshotRef.current;
    const pid = String(snap?.projectId || "").trim();
    if (!pid) return;
    // A new view tab hydrates the saved study pins only. Broadcasting that
    // snapshot would strip overlay pins off every other open tab.
    if (
      !opts.force
      && isViewTab
      && !liveAppliedRef.current
      && !pinsIncludeOverlay(snap.mapPins, snap.labels, snap.atrStudy)
    ) {
      return;
    }
    const livePayload = buildAllFlowStatePayload({
      pins: snap.mapPins,
      labels: snap.labels,
      pinDisplayNames: snap.pinDisplayNames,
      cells: snap.cells,
      nodeSlots: snap.nodeSlots,
      pinGridArrowsById: snap.pinGridArrowsById,
      iterateAdjByPairKey: snap.iterateAdjByPairKey,
      ui: {
        ...snap.ui,
        tmc_data_project_id: String(snap.tmcDataProjectId || "").trim() || undefined,
        atr_data_project_id: String(snap.atrDataProjectId || "").trim() || undefined,
        atr_view: Boolean(snap.atrView),
        active_periods: Array.isArray(snap.activePeriods) ? snap.activePeriods : undefined,
        peds_on: Boolean(snap.pedsOn),
      },
    });
    const liveFp = allFlowLiveFingerprint(livePayload);
    if (!liveFp) return;
    if (!opts.force && liveFp === lastLiveFpRef.current) return;
    lastLiveFpRef.current = liveFp;
    publishAllFlowLive(pid, livePayload, { senderId: liveTabIdRef.current });
  };

  const persistAllFlowNow = useCallback(async ({ keepalive = false } = {}) => {
    const snap = saveSnapshotRef.current;
    const pid = String(snap?.projectId || "").trim();
    if (!pid) return true;
    if (skipNextSaveRef.current || applyingLiveRef.current) return true;
    if (!snap.mapPins?.length && !allowEmptySaveRef.current) return true;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const payload = buildAllFlowStatePayload({
      pins: snap.mapPins,
      labels: snap.labels,
      pinDisplayNames: snap.pinDisplayNames,
      cells: snap.cells,
      nodeSlots: snap.nodeSlots,
      pinGridArrowsById: snap.pinGridArrowsById,
      iterateAdjByPairKey: snap.iterateAdjByPairKey,
      ui: snap.ui,
      atrStudy: snap.atrStudy,
    });
    writeBtAllFlowStateCache(pid, payload);
    publishLiveNow();
    if (keepalive) {
      const saved = await saveAllFlowState(pid, payload, { keepalive: true });
      if (saved?.ok === false) {
        setSaveStatus("error");
        return false;
      }
      allowEmptySaveRef.current = false;
      return true;
    }
    setSaveStatus("saving");
    try {
      await saveAllFlowState(pid, payload);
      allowEmptySaveRef.current = false;
      setSaveStatus("saved");
      return true;
    } catch {
      setSaveStatus("error");
      return false;
    }
  }, []);
  persistAllFlowNowRef.current = persistAllFlowNow;

  const handleCloseAllFlow = useCallback(async () => {
    if (closingAllFlowRef.current) return;
    closingAllFlowRef.current = true;
    try {
      let saved = await persistAllFlowNow();
      if (saved === false) saved = await persistAllFlowNow();
      if (saved === false) return;
      onClose?.();
      if (isViewTab) {
        void leaveAllFlowViewTab({ projectId, atrStudy });
        return;
      }
      if (isPage) void leaveAllFlowTab();
    } finally {
      closingAllFlowRef.current = false;
    }
  }, [atrStudy, isPage, isViewTab, onClose, persistAllFlowNow, projectId]);

  useEffect(() => {
    if (!open || isViewTab) return undefined;
    return startAllFlowViewHostResponder(projectId);
  }, [open, isViewTab, projectId]);

  applyLiveStateRef.current = (state) => {
    const fp = allFlowLiveFingerprint(state);
    if (!fp || fp === lastLiveFpRef.current) return;
    const snap = saveSnapshotRef.current;
    const currentLabels = snap?.labels || {};
    const omitOverlay = liveIncomingOmitsOverlayPins(
      mapPinsRef.current,
      currentLabels,
      state?.pins,
      snap?.atrStudy,
    );
    lastLiveFpRef.current = fp;
    liveAppliedRef.current = true;
    liveApplyGenRef.current += 1;
    const liveGen = liveApplyGenRef.current;
    applyingLiveRef.current = true;
    skipNextSaveRef.current = true;
    pendingLiveEndGenRef.current = liveGen;
    setLiveApplyTick((n) => n + 1);

    const hydrated = remapHydratedPinIds(
      hydrateAllFlowState(state),
      mapPinsRef.current,
      currentLabels,
    );
    const incomingPinsFp = allFlowLivePinsFingerprint(state?.pins);
    const currentPinsFp = allFlowLivePinsFingerprint(
      (mapPinsRef.current || []).map((p) => ({
        pin_key: pinPersistenceKey(p, currentLabels) || "",
        lat: p.lat,
        lng: p.lng,
        display_name: String(snap?.pinDisplayNames?.[p.id] || "").trim(),
      })),
    );
    if (!omitOverlay && hydrated?.mapPins?.length && incomingPinsFp !== currentPinsFp) {
      setMapPins(
        hydrated.mapPins.map((p) => ({
          ...p,
          locIndex: p.locIndex ?? hydrated.labels?.[p.id] ?? p.locationKey ?? null,
        })),
      );
      setLabels(hydrated.labels);
      setPinNameEdits(hydrated.pinNameEdits);
      setCells(hydrated.cells);
      setNodeSlots(hydrated.nodeSlots);
      setNodeKeys(hydrated.nodeKeys);
      setPinGridArrowsById(hydrated.pinGridArrowsById || {});
    }

    const ui = (hydrated && hydrated.ui) || (state?.ui && typeof state.ui === "object" ? state.ui : {}) || {};
    if (typeof ui.atr_view === "boolean") setAtrView(Boolean(ui.atr_view));
    if (Array.isArray(ui.selected_types)) {
      const remapped = remapSelectedFlowTypes(ui.selected_types, types);
      setSelectedTypes(remapped.length ? remapped : ui.selected_types);
    }
    if (typeof ui.atr_volume_on === "boolean") setAtrVolumeOn(ui.atr_volume_on);
    if (typeof ui.peds_on === "boolean") setPedsOn(ui.peds_on);
    if (Array.isArray(ui.atr_class_groups)) {
      skipAtrClassDefaultRef.current = true;
      setAtrClassGroups(sanitizeAtrClassGroups(ui.atr_class_groups));
    }
    if (ui.time_ranges_by_study && typeof ui.time_ranges_by_study === "object") {
      setTimeRangesByStudy((previous) => mergeAllFlowTimeRangeOverrides(ui.time_ranges_by_study, previous));
    }
    const study = ui.atr_view ? "atr" : "tmc";
    if (
      (Number.isFinite(ui.from_min) && Number.isFinite(ui.to_min))
      || (Array.isArray(ui.active_periods) && ui.active_periods.length)
    ) {
      setTimeRangesByStudy((previous) => ({
        ...previous,
        [study]: {
          ...previous[study],
          ...(Number.isFinite(ui.from_min) && Number.isFinite(ui.to_min)
            ? { fromMin: ui.from_min, toMin: ui.to_min }
            : {}),
          ...(Array.isArray(ui.active_periods) && ui.active_periods.length
            ? { activePeriods: ui.active_periods }
            : {}),
        },
      }));
    }
    const liveProjects = liveKmzDataProjects(ui);
    if (liveProjects.tmc) handleTmcDataProjectChange(liveProjects.tmc);
    if (liveProjects.atr) handleAtrDataProjectChange(liveProjects.atr);
    if (!omitOverlay) {
      setIterateAdjByPairKey(hydrated?.iterateAdjByPairKey || sanitizeIterateAdj(state?.iterate_adj_by_pair_key));
      const loadedOverrides = sanitizeCorridorOverrides(ui.corridor_overrides);
      setSavedCorridorOverrides(cloneCorridorOverrides(loadedOverrides));
      setDraftCorridorOverrides(cloneCorridorOverrides(loadedOverrides));
      setGlobalViewCellPositions(sanitizeGlobalViewLayout(ui.global_view_layout));
      const pinsForSel = hydrated?.mapPins?.length ? hydrated.mapPins : mapPinsRef.current;
      const labelsForSel = hydrated?.labels || currentLabels;
      const restoredSel = iteratePinIdsFromSavedKeys(
        Array.isArray(ui.selected_pin_keys) ? ui.selected_pin_keys : [],
        pinsForSel,
        labelsForSel,
      );
      iterateSelectionStashRef.current = restoredSel;
      if (iterateMode) setSelectedKeys(restoredSel);
    }
  };

  useEffect(() => {
    if (!open || !projectId) return undefined;
    const stop = subscribeAllFlowLive(projectId, (state) => {
      applyLiveStateRef.current(state);
    }, {
      senderId: liveTabIdRef.current,
      onRequest: () => {
        const snap = saveSnapshotRef.current;
        if (isViewTab && !pinsIncludeOverlay(snap?.mapPins, snap?.labels, snap?.atrStudy)) {
          return;
        }
        publishLiveNow({ force: true });
      },
    });
    if (isViewTab) {
      requestAllFlowLive(projectId, { senderId: liveTabIdRef.current });
    }
    return stop;
  }, [open, projectId, isViewTab]);

  // Debounced autosave whenever layout edits change.
  useEffect(() => {
    if (!open || !projectId) return undefined;
    if (skipNextSaveRef.current || applyingLiveRef.current) return undefined;
    // Opening clears pins before KMZ auto-pin / hydrate finishes — never persist
    // that empty snapshot or reopen loses Exact Location pins.
    if (!mapPins.length && !allowEmptySaveRef.current) return undefined;
    publishLiveNow();
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void persistAllFlowNow();
    }, 900);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [
    open,
    projectId,
    mapPins,
    labels,
    pinDisplayNames,
    cells,
    nodeSlots,
    pinGridArrowsById,
    gridHeadingOffsetByPinId,
    confirmedLegsByPinId,
    northApproachByPinId,
    savedCorridorOverrides,
    globalViewCellPositions,
    selectedTypes,
    atrVolumeOn,
    atrClassGroups,
    pedsOn,
    selectedKeys,
    iterateMode,
    fromMin,
    toMin,
    activePeriods,
    timeRangesByStudy,
    viewMode,
    iterateAdjByPairKey,
    atrView,
    tmcDataProjectId,
    atrDataProjectId,
    persistAllFlowNow,
  ]);

  useEffect(() => {
    const gen = pendingLiveEndGenRef.current;
    if (!gen || liveApplyGenRef.current !== gen) return;
    pendingLiveEndGenRef.current = 0;
    applyingLiveRef.current = false;
    skipNextSaveRef.current = false;
  }, [liveApplyTick]);

  const globalViewWasOpenRef = useRef(false);
  useEffect(() => {
    const on = shownViewMode === "global";
    if (on) {
      globalViewWasOpenRef.current = true;
      return undefined;
    }
    if (!globalViewWasOpenRef.current) return undefined;
    globalViewWasOpenRef.current = false;
    void persistAllFlowNow();
    return undefined;
  }, [shownViewMode, persistAllFlowNow]);

  useEffect(() => {
    const flush = () => {
      void persistAllFlowNowRef.current({ keepalive: true });
    };
    window.addEventListener("beforeunload", flush);
    return () => window.removeEventListener("beforeunload", flush);
  }, []);

  useEffect(() => {
    if (!connectionEditMode) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        if (selectedCorridorKey || selectedEndpointCodes.length) {
          setConnectionSel(emptyConnectionEdit());
          return;
        }
        exitConnectionEdit(true);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedCorridorKey) {
        const tag = String(e.target?.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;
        e.preventDefault();
        const [codeA, codeB] = selectedCorridorKey.split("|");
        const street = corridorStreetMemoryRef.current[selectedCorridorKey]
          || rememberedStreetForPair(draftCorridorOverrides, codeA, codeB);
        setDraftCorridorOverrides((prev) => withRemovedPair(prev, codeA, codeB, street));
        setConnectionSel(emptyConnectionEdit());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [connectionEditMode, selectedCorridorKey, selectedEndpointCodes.length, exitConnectionEdit, draftCorridorOverrides]);

  useEffect(() => {
    if (!iterateMode) setIterateAdjByPairKey({});
  }, [iterateMode]);

  /** "Save changes" in the spreadsheet: the edits show in All Flow only, nothing goes to the DB. */
  const handleSaveSheetChanges = useCallback((draft, dropSaved) => {
    skipApplyPinDataRef.current = false;
    writeStoredEdits(projectId, draft);
    setEditCache(draft);
    // Typed Iterate values would hide the counts that were just saved.
    setIterateAdjByPairKey({});
    if (Array.isArray(dropSaved) && dropSaved.length) {
      setSavedEdits((prev) => omitEditKeys(prev, dropSaved));
    }
  }, [projectId]);
  saveSheetRef.current = handleSaveSheetChanges;

  const handleEditDataClick = useCallback(() => {
    if (sheetTabToken) {
      focusAllFlowEditTab();
      postEditTab(sheetTabToken, { type: EDIT_TAB_FOCUS });
      return;
    }
    setSheetOpen(true);
  }, [sheetTabToken]);

  const handleOpenViewTab = useCallback((view) => {
    launchAllFlowViewTab(view, {
      projectId,
      files: [],
      loadAllLocations: true,
      atrStudy,
    });
  }, [atrStudy, projectId]);

  const handleOpenSheetInNewTab = useCallback((snapshot) => {
    sheetTabStopRef.current?.();
    const { token, stop } = launchEditTabFromAllFlow(
      editTabPayload({
        atrView,
        tmcFilesBase,
        atrFilesBase,
        savedEdits,
        snapshot,
        projectId,
        versionStudy: versionStudyLabel(atrStudy),
        flowFilter: sheetFlowFilter,
        d,
        theme,
      }),
      {
        onSave: (draft, dropSaved) => saveSheetRef.current?.(draft, dropSaved),
        onDraft: (draft, dropSaved) => saveSheetRef.current?.(draft, dropSaved),
        onClosed: () => {
          dropEditTabPayload(token);
          setSheetTabToken("");
          sheetTabStopRef.current = null;
        },
      },
    );
    sheetTabStopRef.current = () => {
      stop();
      dropEditTabPayload(token);
    };
    setSheetTabToken(token);
    setSheetOpen(false);
  }, [atrFilesBase, atrStudy, atrView, d, projectId, savedEdits, sheetFlowFilter, theme, tmcFilesBase]);

  useEffect(() => () => {
    sheetTabStopRef.current?.();
  }, []);

  const clearImportNotice = useCallback(() => setImportNotice(null), []);

  /** Import on the map header: the CSV counts become what All Flow shows. */
  const handleMainImport = useCallback(async (file) => {
    setImportNotice({ kind: "busy", text: IMPORTING_MESSAGE });
    const loaded = await importResultFromFile(file, { tmcFiles: tmcFilesBase, atrFiles: atrFilesBase || [] });
    if (loaded.ok) handleSaveSheetChanges(mergeEdits(editCache, loaded.changes), loaded.changes);
    setImportNotice({ kind: loaded.ok ? "ok" : "err", text: loaded.text });
  }, [atrFilesBase, editCache, handleSaveSheetChanges, tmcFilesBase]);

  /** Save on the map: overwrite deliverable counts after the confirm. */
  const handleSaveEdits = useCallback(async () => {
    const payload = editsForSave(editCache);
    if (!payload.length) return;
    setEditSaveBusy(true);
    setEditSaveError("");
    try {
      await saveAllFlowEdits(projectId, payload);
      skipApplyPinDataRef.current = false;
      setSavedEdits((prev) => ({ ...prev, ...editCache }));
      writeStoredEdits(projectId, {});
      setEditCache({});
      setAtrFiles(null);
      setEditSaveOpen(false);
      setImportNotice({ kind: "ok", text: DELIVERABLE_SAVED_MESSAGE });
    } catch (err) {
      const detail = err?.response?.data?.detail;
      const text = typeof detail === "string" && detail.trim() ? detail : "Could not save edited counts.";
      setEditSaveError(text);
      setImportNotice({ kind: "err", text });
    } finally {
      setEditSaveBusy(false);
    }
  }, [editCache, projectId]);

  const versionStudy = versionStudyLabel(atrStudy);
  const destinationPrefix = useMemo(
    () => buildBtDestinationPrefix(parseProjectInput(String(tmcDataProjectId || projectId || "").trim())),
    [projectId, tmcDataProjectId],
  );

  const editProjectRef = useRef(projectId);
  useEffect(() => {
    if (editProjectRef.current === projectId) return;
    editProjectRef.current = projectId;
    setEditCache(readStoredEdits(projectId));
    setSavedEdits({});
    setSheetOpen(false);
    setEditSaveOpen(false);
    setEditSaveError("");
  }, [projectId]);

  useEffect(() => {
    if (!open || !projectId) return undefined;
    let cancelled = false;
    fetchAllFlowEdits(projectId)
      .then((data) => {
        if (!cancelled) setSavedEdits(cacheFromSavedEdits(data?.edits));
      })
      .catch(() => {
        if (!cancelled) setSavedEdits({});
      });
    return () => { cancelled = true; };
  }, [open, projectId]);

  const handleIterateLocChange = useCallback((pairKey, section, minutesKey, side, raw, segment) => {
    const digits = sanitizeSignedDigitsInput(raw);
    setIterateAdjByPairKey((prev) => {
      const prevPair = prev[pairKey] || {};
      const prevSec = prevPair[section] || {};
      const prevRow = prevSec[minutesKey] || {};
      return {
        ...prev,
        [pairKey]: {
          ...prevPair,
          [section]: {
            ...prevSec,
            [minutesKey]: {
              ...prevRow,
              [side]: digits,
            },
          },
        },
      };
    });
  }, []);

  const handleIterateBoundChange = useCallback((pinId, bound) => {
    if (!pinId) return;
    setIterateBoundByPinId((prev) => ({ ...prev, [pinId]: bound }));
  }, []);

  if (!open) return null;

  const selectCls = `w-full rounded-lg border px-2.5 py-1.5 text-xs ${theme.input} ${theme.inputFocus} focus:outline-none focus:ring-2`;
  const btnGhost = d
    ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60"
    : "border-slate-300 text-slate-600 hover:bg-slate-100";

  const labelCls = `text-[10px] font-bold uppercase tracking-wider ${theme.textSub}`;

  const hasSheetData = atrView ? Boolean(atrFiles?.length) : tmcFiles.length > 0;
  const flowTypeChoices = atrView ? [ATR_VOLUME_TYPE] : atrIsTimeBasis ? [] : tmcTypeTabs.vehicles;
  const atrStatusNote = atrLoadError
    || (!atrDataProjectId
      ? "Upload the ATR KMZ. Its file name has the ATR project ID."
      : "")
    || (atrFiles && !atrFiles.length
      ? `No finished ALG report found for project ${atrDataProjectId}.`
      : "");
  // ATR study: TMC tools work once a TMC KMZ brings in TMC data. ATR Volume waits for the ATR KMZ.
  const tmcToolsLocked = atrStudy && !atrView && !tmcFiles.length;
  const atrVolumeLocked = atrView && !atrDataProjectId;
  const tmcLockNote = tmcNote || "Upload the TMC KMZ to use the TMC tools.";

  const sidebarFilters = (
    <fieldset disabled={tmcToolsLocked} className={`m-0 min-w-0 space-y-3 border-0 p-0 ${tmcToolsLocked ? "opacity-50" : ""}`}>
      <div className="flex flex-col gap-1.5">
        <span className={labelCls}>Time Period</span>
        <div className="space-y-1.5">
          {(atrView
            ? FLOW_COMPARE_PERIOD_OPTIONS.filter((p) => p.id === "WHOLE_DAY")
            : FLOW_COMPARE_PERIOD_OPTIONS).map((p) => {
            const range = periodRangeForRow(p.id);
            const selected = selectedPeriodId === p.id;
            if (atrView) {
              return (
                <div key={p.id} className="grid grid-cols-[56px_minmax(0,1fr)_8px_minmax(0,1fr)] items-center gap-1">
                  <span className={`col-span-4 text-[11px] font-medium ${d ? "text-slate-300" : "text-slate-700"}`}>
                    Whole Collection Hours
                  </span>
                  <span className={`col-span-4 px-2 text-[11px] font-medium ${d ? "text-slate-400" : "text-slate-500"}`}>
                    {range.from != null && range.to != null
                      ? `${minutesToHHMM(range.from)} – ${minutesToHHMM(range.to)}`
                      : "—"}
                  </span>
                </div>
              );
            }
            return (
              <div key={p.id} className="grid grid-cols-[56px_minmax(0,1fr)_8px_minmax(0,1fr)] items-center gap-1">
                <label className={`flex cursor-pointer items-center gap-1.5 text-[11px] font-medium ${d ? "text-slate-300" : "text-slate-700"}`}>
                  <input
                    type="radio"
                    name="all-flow-peak-period"
                    value={p.id}
                    checked={selected}
                    onChange={() => applyPeriodPreset(p.id)}
                    className="h-3.5 w-3.5 accent-blue-600"
                  />
                  <span>{p.id === "WHOLE_DAY" ? "Whole Collection Hours" : p.label}</span>
                </label>
                {p.id === "WHOLE_DAY" ? (
                  <span className={`col-span-3 ml-2 px-2 text-[11px] font-medium ${d ? "text-slate-400" : "text-slate-500"}`}>
                    {range.from != null && range.to != null
                      ? `${minutesToHHMM(range.from)} – ${minutesToHHMM(range.to)}`
                      : "—"}
                  </span>
                ) : (
                  <>
                    <select
                      aria-label={`${p.label} from`}
                      className={`${selectCls} min-w-0 px-2 py-1 text-[11px] shadow-sm`}
                      value={range.from ?? ""}
                      onChange={(e) => handlePeriodFromChange(p.id, e.target.value)}
                    >
                      <option value="">Select</option>
                      {availableTimes
                        .filter((time) => range.to == null || time <= range.to)
                        .map((time) => <option key={time} value={time}>{minutesToHHMM(time)}</option>)}
                    </select>
                    <span className={`text-center text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>–</span>
                    <select
                      aria-label={`${p.label} to`}
                      className={`${selectCls} min-w-0 px-2 py-1 text-[11px] shadow-sm`}
                      value={range.to ?? ""}
                      onChange={(e) => handlePeriodToChange(p.id, e.target.value)}
                    >
                      <option value="">Select</option>
                      {availableTimes
                        .filter((time) => range.from == null || time >= range.from)
                        .map((time) => <option key={time} value={time}>{minutesToHHMM(time)}</option>)}
                    </select>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {dayScope.showPicker || (isPage && !countDatesReady) ? (
        <div className="flex flex-col gap-1.5">
          {dayScope.showPicker ? (
            <UploadDayPicker
              days={dayScope.days}
              selectedDays={selectedUploadDays == null ? dayScope.days : selectedUploadDays}
              onChange={handleUploadDaysChange}
              theme={theme}
              d={d}
              label="Choose a date of collection"
              labelCls={labelCls}
              hint=""
            />
          ) : (
            <span className={labelCls}>Choose a date of collection</span>
          )}
          {isPage && !countDatesReady ? (
            <div
              aria-busy="true"
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold shadow-sm ${
                d ? "border-[#1e3052] text-slate-400" : "border-slate-300 text-slate-500"
              }`}
            >
              Loading dates…
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <span className={labelCls}>Flow Type</span>
        <FlowTypeTabs
          tabs={flowTypeTabs}
          active={activeFlowTypeTab}
          onChange={setFlowTypeTab}
          d={d}
        />
        {activeFlowTypeTab !== "vehicles" ? (
          <FlowTypeCheckList
            items={flowTypeTabItems}
            emptyText={atrView ? "No bike data found." : "No bike or pedestrian data found."}
            theme={theme}
            d={d}
          />
        ) : atrView && atrClassKeys.length ? (
          <>
            {atrStatusNote ? (
              <span className={`text-xs ${theme.textSub}`}>{atrStatusNote}</span>
            ) : null}
            <AtrClassFlowType
              classKeys={atrVehicleKeys}
              groups={atrClassGroups}
              onChange={handleAtrClassGroupsChange}
              volumeOn={atrVolumeOn}
              onVolumeChange={handleAtrVolumeToggle}
              disabled={atrVolumeLocked}
              d={d}
              theme={theme}
              selectCls={selectCls}
            />
          </>
        ) : (
        <div
          className={`grid grid-cols-2 gap-1.5 ${
            flowTypeChoices.length >= 4
              ? `max-h-[6.5rem] overflow-y-auto overscroll-contain pr-1 rounded-lg border p-1.5 ${
                  d ? "border-[#1e3052]/80" : "border-slate-200"
                }`
              : ""
          }`}
        >
          {flowTypeChoices.map((t) => {
            const checked = atrView ? atrVolumeOn : selectedTypes.includes(t);
            return (
              <label
                key={t}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-colors cursor-pointer ${
                  checked
                    ? d ? "border-blue-500/50 bg-blue-500/15 text-blue-200" : "border-blue-300 bg-blue-50 text-blue-700"
                    : d ? "border-[#1e3052] text-slate-400 hover:bg-[#1e3052]/40" : "border-slate-300 text-slate-500 hover:bg-slate-50"
                }`}
              >
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 shrink-0 rounded accent-blue-600"
                  checked={checked}
                  disabled={atrVolumeLocked}
                  onChange={(e) => (
                    atrView ? handleAtrVolumeToggle(e.target.checked) : handleTypeToggle(t, e.target.checked)
                  )}
                />
                <span className="truncate">{t}</span>
              </label>
            );
          })}
          {!atrView && !types.length && !tmcToolsLocked ? (
            <span className={`col-span-2 text-xs ${theme.textSub}`}>No vehicle types found in the uploaded CSVs.</span>
          ) : null}
          {atrView && atrStatusNote ? (
            <span className={`col-span-2 text-xs ${theme.textSub}`}>{atrStatusNote}</span>
          ) : null}
          {tmcToolsLocked ? (
            <span className={`col-span-2 text-xs ${theme.textSub}`}>{tmcLockNote}</span>
          ) : null}
        </div>
        )}
      </div>
    </fieldset>
  );

  const shell = (
    <>
      <div
        data-bt-flow-header="1"
        className={`relative z-40 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-5 py-4 shadow-sm ${theme.divider}`}
      >
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] rounded-t-2xl"
          style={{
            background: "linear-gradient(90deg, rgba(59,130,246,0.75), rgba(99,102,241,0.4) 45%, transparent 90%)",
          }}
          aria-hidden
        />
        <div className="relative z-30 flex min-w-0 items-center gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className={`text-base font-bold tracking-tight ${theme.text}`}>Flow Comparison</h2>
              {onToggleTheme ? (
                <ThemeModeToggle d={d} onToggle={onToggleTheme} compact />
              ) : null}
            </div>
            <p className={`mt-0.5 text-xs ${theme.textSub}`}>
              Project: <span className={`font-semibold ${theme.text}`}>{projectId || "—"}</span>
            </p>
            {collectionLabel || (projectId && saveStatus) ? (
              <p className={`mt-0.5 flex flex-wrap items-baseline gap-x-2 text-xs ${theme.textSub}`}>
                {collectionLabel ? (
                  <span>
                    Date of collection:{" "}
                    <span className={`font-semibold ${theme.text}`}>{collectionLabel}</span>
                  </span>
                ) : null}
                {projectId && saveStatus ? (
                  <span
                    className={`shrink-0 text-[11px] font-medium ${
                      saveStatus === "error"
                        ? "text-red-500"
                        : saveStatus === "saving"
                          ? (d ? "text-slate-400" : "text-slate-500")
                          : saveStatus === "saved"
                            ? (d ? "text-emerald-400" : "text-emerald-600")
                            : (d ? "text-slate-500" : "text-slate-400")
                    }`}
                    title={hydratedFromDb ? "Loaded saved All Flow layout" : "Autosaves pin moves, names, and slot values"}
                  >
                    {saveStatus === "saving"
                      ? "Saving…"
                      : saveStatus === "saved"
                        ? "Saved"
                        : saveStatus === "error"
                          ? "Save failed"
                          : ""}
                  </span>
                ) : null}
              </p>
            ) : null}
          </div>
        </div>
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-20 flex -translate-y-1/2 justify-center px-40 max-md:static max-md:z-auto max-md:translate-y-0 max-md:justify-start max-md:px-0 max-md:order-3 max-md:w-full">
          <div className="pointer-events-auto">
            <BtFlowMapToolbar
              theme={theme}
              d={d}
              toolsApiRef={gridMapToolsRef}
              viewMode={shownViewMode}
              lockViewMode={isViewTab ? shownViewMode : ""}
              onViewModeChange={handleViewModeChange}
              selectedCount={selectedKeys.length}
              onClearSelectedPins={handleClearSelectedPins}
              connectionEditMode={connectionEditMode}
              onConnectionEditModeChange={handleConnectionEditModeChange}
              connectionSelected={Boolean(selectedCorridorKey)}
              connectionDirty={!corridorOverridesEqual(draftCorridorOverrides, savedCorridorOverrides)}
              canResetConnections={hasCorridorOverrides(draftCorridorOverrides)}
              onRemoveConnection={handleRemoveSelectedConnection}
              onSaveConnections={handleSaveConnections}
              onCancelConnections={handleCancelConnections}
              onResetConnections={handleResetConnections}
              connectionHint={connectionEditHint(connectionSel)}
            />
          </div>
        </div>
        <div className="relative z-30 flex shrink-0 items-center gap-2">
          <AllFlowExportControl
            files={tmcFiles}
            atrFiles={Array.isArray(atrFiles) ? atrFiles : []}
            atrProjectId={atrDataProjectId}
            atrStudy={atrStudy}
            tmcEdits={tmcExportEdits}
            atrEdits={atrExportEdits}
            destinationPrefix={destinationPrefix}
            projectCode={projectId}
            theme={theme}
            d={d}
          />
          {hasSheetData ? (
            <>
              <AllFlowImportButton
                onFile={(file) => { void handleMainImport(file); }}
                busy={importNotice?.kind === "busy"}
                d={d}
              />
              <AllFlowEditBar
                count={editFieldCount(editCache)}
                onEdit={handleEditDataClick}
                onSave={() => { setEditSaveError(""); setEditSaveOpen(true); }}
                d={d}
              />
            </>
          ) : null}
          <FlowCompareHelp theme={theme} d={d} viewMode={shownViewMode} />
          <button
            type="button"
            onClick={() => { void handleCloseAllFlow(); }}
            className={`inline-flex items-center justify-center rounded-lg border px-2.5 py-1.5 shadow-sm transition-all hover:shadow ${btnGhost}`}
            aria-label={isPage ? "Close tab" : "Close"}
            title={isPage ? "Close tab" : "Close"}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {!vehicleClassAlertDismissed && vehicleClassAlert ? (
          <AllFlowVehicleClassAlert
            alert={vehicleClassAlert}
            theme={theme}
            d={d}
            onDismiss={() => setVehicleClassAlertDismissed(true)}
          />
        ) : null}
        {!hasFlowCompareFiles ? (
          <div className="flex flex-1 items-center justify-center px-5 py-10">
            <div className={`max-w-sm rounded-xl border px-5 py-6 text-center shadow-sm ${d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-slate-50"}`}>
              <p className={`text-sm font-semibold ${theme.text}`}>No locations found for Flow Compare</p>
              <p className={`mt-1 text-xs ${theme.textSub}`}>Upload manual-count CSVs and open Data Quality in Analytics first.</p>
            </div>
          </div>
        ) : !layoutReady ? (
          isPage ? (
            <div className="flex flex-1" aria-hidden />
          ) : (
            <AllFlowLoadProgress
              percent={82}
              label="Loading saved layout…"
              projectId={projectId}
              theme={theme}
              fillViewport={false}
            />
          )
        ) : (
          <BtFlowCompareMap
            key={mapSessionKey}
            pins={mapPins}
            setPins={setMapPins}
            cells={cells}
            nodeSlots={nodeSlots}
            labels={labels}
            pinDisplayNames={pinDisplayNames}
            setLabels={setLabels}
            setCells={setCells}
            setNodeSlots={setNodeSlots}
            setNodeKeys={setNodeKeys}
            selectedKeys={selectedKeys}
            toggleNodeSelection={toggleNodeSelection}
            onClearSelectedPins={handleClearSelectedPins}
            iterateMode={iterateMode}
            corridorOverrides={effectiveCorridorOverrides}
            connectionEditMode={connectionEditMode}
            selectedCorridorKey={selectedCorridorKey}
            pendingCreateCode={pendingCreateCode}
            selectedEndpointCodes={selectedEndpointCodes}
            pendingTargetCode={pendingTargetCode}
            pendingFromSide={pendingFromSide}
            onSelectCorridor={handleSelectCorridor}
            onRememberCorridorStreet={handleRememberCorridorStreet}
            onConnectionPinClick={handleConnectionPinClick}
            onConnectionUnselectPin={handleConnectionUnselectPin}
            onConnectionListPick={handleConnectionListPick}
            onConnectionLegClick={handleConnectionLegClick}
            onCorridorPairsChange={handleCorridorPairsChange}
            onIterateCorridorPairsChange={handleIterateCorridorPairsChange}
            activeSidesByLocCode={activeSidesByLocCode}
            onAddPin={handleAddPin}
            onRemovePin={handleRemovePin}
            onPinNameChange={handlePinNameChange}
            iteratePairs={iterateChains}
            iterateAdjByPairKey={iterateAdjByPairKey}
            onIterateLocChange={handleIterateLocChange}
            onIterateBoundChange={handleIterateBoundChange}
            iterateBoundByPinId={iterateBoundByPinId}
            onRequestClear={() => setShowClearConfirm(true)}
            canClear={mapPins.length > 0}
            onRequestUndo={undoLast}
            canUndo={canUndo}
            onPinMoveCommit={pushPinMoveUndo}
            projectId={projectId}
            fileLocIndexes={fileLocIndexes}
            fillViewport={isPage}
            sidebarFilters={sidebarFilters}
            pinFileMap={pinFileMap}
            pinGeometryFileMap={pinGeometryFileMap}
            pinBalanceFileMap={pinBalanceFileMap}
            files={files}
            selectedTypes={globalViewSelected}
            atrClassHint={globalViewClassHint}
            flowTypeSelected={flowTypeIsSelected({
              atrView,
              volumeOn: atrVolumeOn,
              classes: atrClasses,
              selectedTypes,
            })}
            fromMin={fromMin}
            toMin={toMin}
            pinGridArrowsById={pinGridArrowsById}
            setPinGridArrowsById={setPinGridArrowsById}
            gridHeadingOffsetByPinId={gridHeadingOffsetByPinId}
            setGridHeadingOffsetByPinId={setGridHeadingOffsetByPinId}
            confirmedLegsByPinId={confirmedLegsByPinId}
            setConfirmedLegsByPinId={setConfirmedLegsByPinId}
            northApproachByPinId={northApproachByPinId}
            setNorthApproachByPinId={setNorthApproachByPinId}
            gridMapToolsRef={gridMapToolsRef}
            viewMode={shownViewMode}
            countPeriod={selectedPeriodId}
            countDays={selectedUploadDays}
            onGlobalViewCorridorOverridesChange={handleGlobalViewCorridorOverrides}
            globalViewCellPositions={globalViewCellPositions}
            onGlobalViewLayoutChange={handleGlobalViewLayoutChange}
            skipAutoPinAll={hydratedFromDb}
            atrView={atrView}
            onAtrViewChange={handleAtrViewChange}
            onAtrDataProjectChange={handleAtrDataProjectChange}
            atrStudy={atrStudy}
            onSkipAtrKmz={handleCloseAllFlow}
            onTmcDataProjectChange={handleTmcDataProjectChange}
            onOpenViewTab={handleOpenViewTab}
            theme={isPage ? canvasTheme : theme}
            d={isPage ? true : d}
            shellTheme={theme}
            shellD={d}
          />
        )}
      </div>

      {sheetOpen ? (
        <AllFlowSheetModal
          atrStudy={atrView}
          tmcFilesBase={tmcFilesBase}
          atrFilesBase={atrFilesBase}
          savedEdits={savedEdits}
          initialEdits={editCache}
          projectId={projectId}
          versionStudy={versionStudy}
          flowFilter={sheetFlowFilter}
          onSaveChanges={handleSaveSheetChanges}
          onLiveChanges={handleSaveSheetChanges}
          onOpenInNewTab={handleOpenSheetInNewTab}
          onNotice={setImportNotice}
          onClose={() => setSheetOpen(false)}
          d={d}
          theme={theme}
        />
      ) : null}
      <AllFlowImportNotice notice={importNotice} onDismiss={clearImportNotice} d={d} />
      {editSaveOpen ? (
        <AllFlowEditSaveModal
          busy={editSaveBusy}
          error={editSaveError}
          onConfirm={() => { void handleSaveEdits(); }}
          onCancel={() => { if (!editSaveBusy) setEditSaveOpen(false); }}
          d={d}
          theme={theme}
        />
      ) : null}
      {showClearConfirm && (
        <ClearConfirmModal
          d={d}
          theme={theme}
          onCancel={() => setShowClearConfirm(false)}
          onConfirm={() => {
            setShowClearConfirm(false);
            clearPinsOnly();
          }}
        />
      )}
    </>
  );

  if (isPage) {
    return (
      <div
        className={`flex min-h-0 flex-col overflow-hidden ${theme.bg}`}
        style={visualViewportFillStyle(viewport)}
      >
        {shell}
      </div>
    );
  }

  return (
    <div
      className="z-[60] flex items-center justify-center overflow-hidden p-4 sm:p-6"
      style={{
        ...visualViewportFillStyle(viewport),
        background: "rgba(0,0,0,0.6)",
        backdropFilter: "blur(3px)",
      }}
    >
      <div
        className={`flex w-full max-w-[1600px] flex-col overflow-hidden rounded-2xl border shadow-2xl ${theme.card}`}
        style={visualViewportModalStyle(viewport)}
        onClick={(e) => e.stopPropagation()}
      >
        {shell}
      </div>
    </div>
  );
}
