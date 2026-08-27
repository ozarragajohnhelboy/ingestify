/**

 * Standard Statistics-per-Day layout: three periods and three peak hours.

 * Peak-hour selection uses sliding 60-minute windows on the interval grid

 * (e.g. 7:30–8:30, 8:15–9:15) that fit fully inside each period.

 * The peak window is chosen from TOTAL traffic and applied to all bounds.

 * PHF applies to peak blocks only, not period blocks.

 */

/** Shown when a peak-hours block has no interval data in its period. */
export const DAILY_PEAK_NO_DATA_NOTE = "N/A";

/** User-facing period labels (12–10, 10–2, 2–12). Bounds use exclusive end at 10 AM / 2 PM / midnight. */
export const DAILY_PEAK_BLOCKS = [

  { key: "amPeriod", label: "AM Period", note: "12 AM – 10 AM", start: 0, end: 10 * 60, kind: "period" },

  { key: "amPeak", label: "AM Peak", note: "12 AM – 10 AM", start: 0, end: 10 * 60, kind: "peak" },

  { key: "noonPeriod", label: "Noon Period", note: "10 AM – 2 PM", start: 10 * 60, end: 14 * 60, kind: "period" },

  { key: "noonPeak", label: "Noon Peak", note: "10 AM – 2 PM", start: 10 * 60, end: 14 * 60, kind: "peak" },

  { key: "pmPeriod", label: "PM Period", note: "2 PM – 12 AM", start: 14 * 60, end: 24 * 60, kind: "period" },

  { key: "pmPeak", label: "PM Peak", note: "2 PM – 12 AM", start: 14 * 60, end: 24 * 60, kind: "peak" },

];

/** ATR mode: no noon; fixed period windows; peaks use best hour within each period (like TMC). */
export const ATR_DAILY_PEAK_BLOCKS = [
  { key: "amPeriod", label: "AM Period", note: "7 – 9 AM", start: 7 * 60, end: 9 * 60, kind: "period" },
  { key: "pmPeriod", label: "PM Period", note: "4 – 6 PM", start: 16 * 60, end: 18 * 60, kind: "period" },
  { key: "amPeak", label: "AM Peak", note: "7 – 9 AM", start: 7 * 60, end: 9 * 60, kind: "peak" },
  { key: "pmPeak", label: "PM Peak", note: "4 – 6 PM", start: 16 * 60, end: 18 * 60, kind: "peak" },
];

export function dailyPeakBlocksForMode(mode = "tmc") {
  return mode === "atr" ? ATR_DAILY_PEAK_BLOCKS : DAILY_PEAK_BLOCKS;
}

/**
 * Legend totals for Statistics-per-Day charts — period and peak blocks.
 * Uses each block's note (time range) and TOTAL column volume from the table.
 */
export function buildDailyPeakLegendPeaks(blocks, blockDefs) {
  const byKey = Object.fromEntries((blocks || []).map((b) => [b.key, b]));
  const entryFor = (blk) => {
    if (!blk?.covered) return null;
    const total = blk?.cols?.TOTAL;
    if (total?.volume == null) return null;
    return { hour: blk.note, vol: total.volume };
  };
  return Object.fromEntries(
    (blockDefs || []).map((def) => [def.key, entryFor(byKey[def.key])]),
  );
}

/** Legend rows for Statistics-per-Day charts: [blockKey, label]. */
export function dailyPeakLegendItems(mode = "tmc") {
  if (mode === "atr") {
    return [
      ["amPeriod", "AM period"],
      ["pmPeriod", "PM period"],
      ["amPeak", "AM peak"],
      ["pmPeak", "PM peak"],
    ];
  }
  return [
    ["amPeriod", "AM period"],
    ["amPeak", "AM peak"],
    ["noonPeriod", "Noon period"],
    ["noonPeak", "Noon peak"],
    ["pmPeriod", "PM period"],
    ["pmPeak", "PM peak"],
  ];
}



export const DAILY_PEAK_BLOCK_KEYS = DAILY_PEAK_BLOCKS.map((b) => b.key);

export const DAILY_PERIOD_BLOCK_KEYS = DAILY_PEAK_BLOCKS.filter((b) => b.kind === "period").map((b) => b.key);

export const DAILY_PEAK_HOUR_BLOCK_KEYS = DAILY_PEAK_BLOCKS.filter((b) => b.kind === "peak").map((b) => b.key);



export function focusPeakBlockKeyForPeriod(periodId, mode = "tmc") {

  if (periodId === "AM") return "amPeak";

  if (periodId === "PM") return "pmPeak";

  if (periodId === "NOON") return mode === "atr" ? null : "noonPeak";

  return null;

}

/** Block keys shown for a peak-hours period filter (null = all blocks). */
export function peakBlockKeysForPeriod(periodId, mode = "tmc") {
  if (!periodId || periodId === "ALL") return null;
  if (periodId === "AM") return ["amPeriod", "amPeak"];
  if (periodId === "NOON") return mode === "atr" ? [] : ["noonPeriod", "noonPeak"];
  if (periodId === "PM") return ["pmPeriod", "pmPeak"];
  return null;
}

export function filterPeakBlocksByPeriod(blocks, periodId, mode = "tmc") {
  const keys = peakBlockKeysForPeriod(periodId, mode);
  if (!keys) return blocks || [];
  const allowed = new Set(keys);
  return (blocks || []).filter((block) => allowed.has(block.key));
}

export function dailyPeakLegendItemsForPeriod(periodId, mode = "tmc") {
  const items = dailyPeakLegendItems(mode);
  const keys = peakBlockKeysForPeriod(periodId, mode);
  if (!keys) return items;
  const allowed = new Set(keys);
  return items.filter(([key]) => allowed.has(key));
}



export function peakWindowSlots(intervalMinutes = 15) {

  const mins = Number(intervalMinutes) || 15;

  return Math.max(1, Math.round(60 / mins));

}



/** Period-style note, e.g. "9 AM – 10 AM". */

export function formatDailyBlockNote(startMin, endMin) {

  const fmt = (minutes) => {

    const total = ((Number(minutes) % (24 * 60)) + (24 * 60)) % (24 * 60);

    const h = Math.floor(total / 60);

    const m = total % 60;

    const period = h < 12 ? "AM" : "PM";

    const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;

    if (m === 0) return `${h12} ${period}`;

    return `${h12}:${String(m).padStart(2, "0")} ${period}`;

  };

  return `${fmt(startMin)} – ${fmt(endMin)}`;

}



/** Label for peak hour: interval start through +60 minutes (full hour for users). */

export function formatPeakHourRangeFromSlots(

  bestStart,

  windowSlots,

  { labels = [], slotMinutes = 15, formatMinute = null } = {},

) {

  const startMin = bestStart * slotMinutes;

  const endMin = startMin + windowSlots * slotMinutes;

  if (formatMinute) {

    const start = formatMinute(startMin);

    const end = formatMinute(endMin);

    return start === end ? start : `${start} – ${end}`;

  }

  const startLabel = labels[bestStart];

  if (startLabel) {

    const endLabel = labels[bestStart + windowSlots];

    if (endLabel) return `${startLabel} – ${endLabel}`;

    return startLabel;

  }

  return formatDailyBlockNote(startMin, endMin);

}



function sumSlotRange(arr, startSlot, endSlot) {

  let volume = 0;

  for (let s = startSlot; s < endSlot; s += 1) volume += arr[s] ?? 0;

  return volume;

}



function findPeakWindowStartSlot(arr, block, slotMinutes = 15) {

  const startSlot = block.start / slotMinutes;

  const windowSlots = peakWindowSlots(slotMinutes);

  const windowMinutes = windowSlots * slotMinutes;

  const lastStartSlot = (block.end - windowMinutes) / slotMinutes;



  let bestSum = -1;

  let bestStart = -1;

  for (let s = startSlot; s <= lastStartSlot; s += 1) {

    let sum = 0;

    for (let i = 0; i < windowSlots; i += 1) sum += arr[s + i] ?? 0;

    if (sum > bestSum || (sum === bestSum && s > bestStart)) {

      bestSum = sum;

      bestStart = s;

    }

  }

  if (bestStart < 0 || bestSum <= 0) return null;

  return bestStart;

}



function computeDailyPeakBlockColInWindow(

  arr,

  peakStartSlot,

  windowSlots,

  {

    slotMinutes = 15,

    labels = [],

    nativeSlotMinutes = slotMinutes,

    formatPeakLabel = null,

  } = {},

) {

  let sum = 0;

  let peakSubHour = 0;

  for (let i = 0; i < windowSlots; i += 1) {

    const v = arr[peakStartSlot + i] ?? 0;

    sum += v;

    peakSubHour = Math.max(peakSubHour, v);

  }

  const subHourFactor = nativeSlotMinutes < 60 && 60 % nativeSlotMinutes === 0

    ? 60 / nativeSlotMinutes

    : null;

  const phf = subHourFactor && peakSubHour > 0

    ? Number((sum / (subHourFactor * peakSubHour)).toFixed(3))

    : null;

  const peakStartMinutes = peakStartSlot * slotMinutes;

  const peakHour = formatPeakLabel

    ? formatPeakLabel(peakStartSlot, labels, windowSlots)

    : formatPeakHourRangeFromSlots(peakStartSlot, windowSlots, { labels, slotMinutes });



  return {

    volume: sum,

    peakHour,

    peakVolume: sum,

    peakStart: peakStartSlot,

    peakStartMinutes,

    phf,

  };

}



function emptyPeakCol() {

  return {

    volume: null,

    peakHour: null,

    peakVolume: null,

    peakStart: null,

    peakStartMinutes: null,

    phf: null,

  };

}



/**

 * Column stats for one daily block over a slot array.

 * Period blocks report volume only; peak blocks add sliding peak hour + PHF.

 */

export function computeDailyPeakBlockCol(

  arr,

  block,

  {

    slotMinutes = 15,

    labels = [],

    nativeSlotMinutes = slotMinutes,

    formatPeakLabel = null,

    fixedPeakStartSlot = null,

  } = {},

) {

  const startSlot = block.start / slotMinutes;

  const endSlot = block.end / slotMinutes;

  const volume = sumSlotRange(arr, startSlot, endSlot);



  if (block.kind === "period") {

    return {

      volume,

      peakHour: null,

      peakVolume: null,

      peakStart: null,

      peakStartMinutes: null,

      phf: null,

    };

  }



  const windowSlots = peakWindowSlots(slotMinutes);

  const peakStartSlot = fixedPeakStartSlot ?? findPeakWindowStartSlot(arr, block, slotMinutes);

  if (peakStartSlot == null) {

    return {

      volume: null,

      peakHour: null,

      peakVolume: null,

      peakStart: null,

      peakStartMinutes: null,

      phf: null,

    };

  }



  return computeDailyPeakBlockColInWindow(arr, peakStartSlot, windowSlots, {

    slotMinutes,

    labels,

    nativeSlotMinutes,

    formatPeakLabel,

  });

}



/**

 * Build all column stats for one block. Peak blocks use TOTAL to pick the window,

 * then apply that same window to every bound.

 */

export function computeDailyPeakBlockCols(

  slotsByCol,

  colIds,

  blockDef,

  options = {},

) {

  const { slotMinutes = 15 } = options;



  if (blockDef.kind === "period") {

    const cols = {};

    for (const colId of colIds) {

      cols[colId] = computeDailyPeakBlockCol(slotsByCol[colId], blockDef, options);

    }

    return {

      cols,

      note: blockDef.note,

      peakStart: null,

      peakStartMinutes: null,

    };

  }



  const windowSlots = peakWindowSlots(slotMinutes);

  const startSlot = blockDef.start / slotMinutes;

  const endSlot = blockDef.end / slotMinutes;

  const emptyArr = new Array(Math.ceil((24 * 60) / slotMinutes)).fill(0);



  // ATR fixed peaks: volume = full static window; note stays static; PHF from best hour inside window.

  if (blockDef.fixedWindow) {

    const totalArr = slotsByCol.TOTAL;

    const sharedStart = totalArr ? findPeakWindowStartSlot(totalArr, blockDef, slotMinutes) : null;

    const cols = {};

    for (const colId of colIds) {

      const arr = slotsByCol[colId] ?? emptyArr;

      const volume = sumSlotRange(arr, startSlot, endSlot);

      if (sharedStart == null) {

        cols[colId] = {

          volume,

          peakHour: null,

          peakVolume: null,

          peakStart: null,

          peakStartMinutes: null,

          phf: null,

        };

        continue;

      }

      const windowCol = computeDailyPeakBlockColInWindow(

        arr,

        sharedStart,

        windowSlots,

        { ...options, formatPeakLabel: null },

      );

      cols[colId] = {

        volume,

        peakHour: null,

        peakVolume: windowCol.peakVolume,

        peakStart: sharedStart,

        peakStartMinutes: sharedStart * slotMinutes,

        phf: windowCol.phf,

      };

    }



    return {

      cols,

      note: blockDef.note,

      peakStart: sharedStart,

      peakStartMinutes: sharedStart != null ? sharedStart * slotMinutes : null,

    };

  }



  const totalArr = slotsByCol.TOTAL;

  const sharedStart = totalArr ? findPeakWindowStartSlot(totalArr, blockDef, slotMinutes) : null;



  if (sharedStart == null) {

    const cols = Object.fromEntries(colIds.map((colId) => [colId, emptyPeakCol()]));

    return {

      cols,

      note: "—",

      peakStart: null,

      peakStartMinutes: null,

    };

  }



  const cols = {};

  for (const colId of colIds) {

    cols[colId] = computeDailyPeakBlockColInWindow(

      slotsByCol[colId] ?? emptyArr,

      sharedStart,

      windowSlots,

      {

        ...options,

        formatPeakLabel: colId === "TOTAL" ? options.formatPeakLabel : null,

      },

    );

  }



  const peakStartMinutes = sharedStart * slotMinutes;

  const note = formatDailyBlockNote(

    peakStartMinutes,

    peakStartMinutes + windowSlots * slotMinutes,

  );



  return {

    cols,

    note,

    peakStart: sharedStart,

    peakStartMinutes,

  };

}



/** Whether a slot/minute belongs to a period block's full range. */

export function minuteInPeriodBlock(minute, block) {

  return minute != null && minute >= block.start && minute < block.end;

}



/** Whether a slot/minute belongs to a peak block's computed peak-hour window. */

export function minuteInPeakHourWindow(minute, peakStartMinutes, windowMinutes) {

  return peakStartMinutes != null

    && minute != null

    && minute >= peakStartMinutes

    && minute < peakStartMinutes + windowMinutes;

}



/** Build chart `wins` tags for one interval slot. */

export function dailyPeakWinsForMinute(minute, blocksByKey, windowMinutes) {

  const wins = [];

  Object.entries(blocksByKey || {}).forEach(([key, block]) => {

    if (block?.kind === "period" && minuteInPeriodBlock(minute, block)) wins.push(key);

  });

  Object.entries(blocksByKey || {}).forEach(([key, block]) => {

    if (block?.kind !== "peak") return;

    const peakStart = block?.peakStartMinutes ?? block?.cols?.TOTAL?.peakStartMinutes;

    // ATR fixed peaks: highlight the full static window; TMC: highlight computed peak hour.

    if (block.fixedWindow) {

      if (minuteInPeriodBlock(minute, block)) wins.push(key);

      return;

    }

    if (minuteInPeakHourWindow(minute, peakStart, windowMinutes)) wins.push(key);

  });

  return wins;

}



/** Build chart `wins` tags for one slot index on a fixed grid. */

export function dailyPeakWinsForSlot(slot, blocks, windowSlots) {

  const wins = [];

  blocks.forEach((block) => {
    const key = block.key;

    if (block.kind === "period") {

      const startSlot = block.startSlot ?? block.start / 15;

      const endSlot = block.endSlot ?? block.end / 15;

      if (slot >= startSlot && slot < endSlot) wins.push(key);

      return;

    }

    if (block.kind !== "peak") return;

    if (block.fixedWindow) {

      const startSlot = block.startSlot ?? block.start / 15;

      const endSlot = block.endSlot ?? block.end / 15;

      if (slot >= startSlot && slot < endSlot) wins.push(key);

      return;

    }

    const peakStart = block?.peakStart ?? block?.cols?.TOTAL?.peakStart;

    if (peakStart != null && slot >= peakStart && slot < peakStart + windowSlots) wins.push(key);

  });

  return wins;

}


