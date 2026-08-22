/**
 * Utilities for handling scrollable date distribution charts.
 * When date ranges exceed the scroll threshold, the chart becomes horizontally scrollable
 * instead of responsive, providing better UX for large date ranges.
 */

/** Keep ~14 days visible without scroll; wider ranges scroll horizontally. */
export const DATE_DISTRIBUTION_SCROLL_THRESHOLD = 14;

/** Width (px) per date slot in the scrollable chart. */
export const DATE_DISTRIBUTION_SLOT_WIDTH = 48;

/**
 * Determines if the date distribution chart needs horizontal scrolling.
 * @param {string} timeMode - The current time mode ("raw" or "aggregated")
 * @param {number} dateCount - Number of unique dates in the data
 * @returns {boolean} True if the chart should be scrollable
 */
export function shouldDateDistributionScroll(timeMode, dateCount) {
  return timeMode === "raw" && dateCount > DATE_DISTRIBUTION_SCROLL_THRESHOLD;
}

/**
 * Calculates the pixel width for a scrollable date distribution chart.
 * @param {boolean} needsScroll - Whether scrolling is needed
 * @param {number} dateCount - Number of unique dates in the data
 * @returns {number|null} Width in pixels, or null if not scrollable
 */
export function calculateDateDistributionChartWidth(needsScroll, dateCount) {
  if (!needsScroll) return null;
  return Math.max(320, 72 + dateCount * DATE_DISTRIBUTION_SLOT_WIDTH);
}

/**
 * Determines if the scroll container needs to be displayed and calculates chart dimensions.
 * @param {string} timeMode - The current time mode ("raw" or "aggregated")
 * @param {number} dateCount - Number of unique dates in the data
 * @returns {object} Object with { needsScroll: boolean, chartWidth: number|null }
 */
export function getDateDistributionScrollConfig(timeMode, dateCount) {
  const needsScroll = shouldDateDistributionScroll(timeMode, dateCount);
  const chartWidth = calculateDateDistributionChartWidth(needsScroll, dateCount);
  return { needsScroll, chartWidth };
}
