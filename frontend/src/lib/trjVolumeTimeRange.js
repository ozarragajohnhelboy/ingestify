/** Start/End date options for TRJ analytics date-range filter. */

import { formatAnalyticsDateLabel } from "./analyticsDateFilter.js";
import {
  btFromTimeOptions,
  btRangeAfterFromChange,
  btRangeAfterToChange,
  btToTimeOptions,
} from "./btTimeRange.js";

/**
 * Build dropdown options for the analytics date range (one entry per calendar day).
 */
export function buildTrjDateRangeOptions(availableDates = []) {
  if (!Array.isArray(availableDates) || !availableDates.length) return [];
  return availableDates.map((dateKey, index) => ({
    value: index,
    label: formatAnalyticsDateLabel(dateKey),
    dateKey,
  }));
}

export function trjDateFromOptions(options = []) {
  return btFromTimeOptions(options);
}

export function trjDateToOptions(options = [], startIndex = 0) {
  return btToTimeOptions(options, startIndex);
}

export function trjDateStartFromIndex(availableDates, index) {
  if (!Array.isArray(availableDates) || !availableDates.length) return "";
  const lastIdx = availableDates.length - 1;
  const start = Math.max(0, Math.min(Number(index) || 0, lastIdx));
  return start > 0 ? (availableDates[start] ?? "") : "";
}

export function trjDateEndFromIndex(availableDates, index) {
  if (!Array.isArray(availableDates) || !availableDates.length) return "";
  const lastIdx = availableDates.length - 1;
  const end = Math.max(0, Math.min(Number(index) || 0, lastIdx));
  return end < lastIdx ? (availableDates[end] ?? "") : "";
}

export function trjDateRangeAfterFromChange(value, currentEndIndex, availableDates) {
  const last = Math.max(availableDates?.length || 0, 0);
  const { start, end } = btRangeAfterFromChange(value, currentEndIndex, last);
  return {
    startIndex: start,
    endIndex: end,
    startDate: trjDateStartFromIndex(availableDates, start),
    endDate: trjDateEndFromIndex(availableDates, end),
  };
}

export function trjDateRangeAfterToChange(value, currentStartIndex, availableDates) {
  const last = Math.max(availableDates?.length || 0, 0);
  const { start, end } = btRangeAfterToChange(value, currentStartIndex, last);
  return {
    startIndex: start,
    endIndex: end,
    startDate: trjDateStartFromIndex(availableDates, start),
    endDate: trjDateEndFromIndex(availableDates, end),
  };
}
