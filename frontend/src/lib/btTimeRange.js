/**
 * From/To interval-range rules for the BT Data Visual time filters.
 *
 * The two dropdowns are dependent: From must stay strictly before To. Keeping the
 * rules here (instead of inline in the panel) means the displayed value is always
 * the value that is actually applied to the chart — a stored index that went stale
 * after a file/direction switch is clamped instead of rendering an empty range.
 */

/** Clamp a stored From/To pair against the current interval count. */
export function clampBtTimeRange(fromIdx, toIdx, intervalCount) {
  const last = Math.max(Number(intervalCount || 0) - 1, 0);
  const start = Math.min(Math.max(fromIdx ?? 0, 0), Math.max(last - 1, 0));
  const end = Math.min(Math.max(toIdx ?? last, start + 1), last);
  return { start, end };
}

/** From never offers the last interval — there would be no valid To left. */
export function btFromTimeOptions(options = []) {
  return options.slice(0, -1);
}

/** To only offers intervals after the current From. */
export function btToTimeOptions(options = [], start = 0) {
  return options.filter((opt) => Number(opt.value) > start);
}

/**
 * New range after picking a From value. When the current To is no longer in the
 * refreshed To list, it resets to that list's first available option.
 */
export function btRangeAfterFromChange(value, currentTo, intervalCount) {
  const last = Math.max(Number(intervalCount || 0) - 1, 0);
  const start = Math.min(Math.max(Number(value), 0), Math.max(last - 1, 0));
  const to = currentTo ?? last;
  return { start, end: to <= start ? Math.min(start + 1, last) : to };
}

/**
 * New range after picking a To value. A From that is no longer valid resets to
 * the first available option.
 */
export function btRangeAfterToChange(value, currentFrom, intervalCount) {
  const last = Math.max(Number(intervalCount || 0) - 1, 0);
  const end = Math.max(Math.min(Number(value), last), Math.min(1, last));
  const from = currentFrom ?? 0;
  return { start: from >= end ? 0 : from, end };
}

/**
 * Brush on a From/To-sliced chart must use window-relative indices (0…n-1).
 * Map a traveller drag back onto the full interval series.
 */
export function mapSlicedBrushRange(windowStart, localStart, localEnd) {
  const offset = Math.max(0, Number(windowStart) || 0);
  const start = offset + Math.max(0, Number(localStart) || 0);
  const end = offset + Math.max(0, Number(localEnd) || 0);
  return { start, end: Math.max(start, end) };
}
