import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ANALYTICS_DAYS_OF_WEEK,
  ALL_WEEKDAYS,
  availableWeekdaysFromDateKeys,
  ANALYTICS_FILTERS_BUTTON_LABEL,
  formatAnalyticsDateLabel,
  formatAnalyticsAllDatesLabel,
  isAllWeekdays,
  isAnalyticsDateFilterScoped,
  pruneSelectedWeekdays,
  toggleAnalyticsWeekday,
  shouldResetWeekdaysWhenDateFilterOpens,
  weekdayForAnalyticsDateFilter,
} from "../../lib/analyticsDateFilter.js";
import { beginWindowScrollLock, usePreserveWindowScrollCallback } from "../../lib/preserveWindowScroll.js";
import ScalableAnalyticsDateSelect from "./ScalableAnalyticsDateSelect.jsx";
import {
  allowedIntervalPresets,
  clampCustomIntervalMinutes,
  intervalFilterActive,
  intervalFilterBadge,
  intervalMinutesToPreset,
  isCustomIntervalValue,
  MAX_CUSTOM_INTERVAL_MINUTES,
  parseIntervalMinutes,
  sanitizeCustomIntervalInput,
} from "../../lib/analyticsIntervalFilter.js";
import ScrollableAnalyticsSelect from "./ScrollableAnalyticsSelect.jsx";

export function AnalyticsFilterSection({ d, title, badge, children, compact = false }) {
  if (compact) {
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[9px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>
            {title}
          </span>
          {badge ? (
            <span className={`text-[9px] font-mono font-semibold truncate ${d ? "text-blue-400" : "text-blue-500"}`}>
              {badge}
            </span>
          ) : null}
        </div>
        {children}
      </div>
    );
  }

  return (
    <div className={`p-2.5 rounded-lg border space-y-2 h-full ${
      d ? "bg-slate-800/40 border-slate-700/60" : "bg-slate-50 border-slate-200"
    }`}>
      <div className={`flex items-center justify-between pb-1.5 border-b ${
        d ? "border-slate-700/60" : "border-slate-200"
      }`}>
        <span className={`text-[10px] font-bold uppercase tracking-widest ${d ? "text-slate-400" : "text-slate-500"}`}>
          {title}
        </span>
        {badge ? (
          <span className={`text-[10px] font-mono font-semibold ${d ? "text-blue-400" : "text-blue-500"}`}>
            {badge}
          </span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export function AnalyticsFiltersToggle({ d, open, onToggle, activeCount = 0, className = "" }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {activeCount > 0 ? (
        <span className="text-[9px] min-w-[18px] h-[18px] flex items-center justify-center px-1.5 rounded-full bg-blue-600 text-white font-bold">
          {activeCount}
        </span>
      ) : null}
      <button
        type="button"
        onClick={onToggle}
        className={`text-[11px] px-3 py-1.5 rounded-lg border font-semibold transition-all flex items-center gap-1.5 ${
          open
            ? "bg-blue-600 border-blue-500 text-white"
            : d
              ? "bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700"
              : "bg-white border-slate-300 text-slate-600 hover:bg-slate-50"
        }`}
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
        </svg>
        <span>{ANALYTICS_FILTERS_BUTTON_LABEL}</span>
      </button>
    </div>
  );
}

/** Compact popover menu attached to the Filters button. */
export function AnalyticsFiltersMenu({
  d,
  open,
  onToggle,
  activeCount = 0,
  onReset,
  children,
  className = "",
}) {
  const rootRef = useRef(null);
  const preserveReset = usePreserveWindowScrollCallback(onReset);

  useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) onToggle(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") onToggle(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onToggle]);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <AnalyticsFiltersToggle
        d={d}
        open={open}
        onToggle={() => onToggle(!open)}
        activeCount={activeCount}
      />
      {open ? (
        <div
          onPointerDownCapture={beginWindowScrollLock}
          className={`absolute right-0 top-full mt-1.5 z-30 w-80 rounded-lg border shadow-lg p-2.5 space-y-2.5 ${
            d ? "bg-slate-900 border-slate-700" : "bg-white border-slate-200"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className={`text-[9px] font-bold uppercase tracking-wider ${d ? "text-blue-400" : "text-blue-600"}`}>
              Filters
            </span>
            {onReset ? (
              <button
                type="button"
                onClick={preserveReset}
                className={`text-[9px] px-1.5 py-0.5 rounded border font-semibold transition-colors ${
                  d ? "border-slate-700 text-slate-400 hover:text-red-400"
                    : "border-slate-300 text-slate-500 hover:text-red-600"
                }`}
              >
                Reset
              </button>
            ) : null}
          </div>
          {children}
        </div>
      ) : null}
    </div>
  );
}

export function AnalyticsDateFilterField({
  availableDates = [],
  value = "all",
  onChange,
  d = false,
  compact = false,
}) {
  if (!availableDates.length) return null;

  const badge = value === "all"
    ? formatAnalyticsAllDatesLabel(availableDates.length)
    : formatAnalyticsDateLabel(value);

  return (
    <AnalyticsFilterSection d={d} title="Date" badge={badge} compact={compact}>
      <ScalableAnalyticsDateSelect
        availableDates={availableDates}
        value={value}
        onChange={onChange}
        d={d}
        compact={compact}
        className="w-full"
      />
    </AnalyticsFilterSection>
  );
}

export function AnalyticsDayOfWeekFilterField({
  selectedDays = ALL_WEEKDAYS,
  onChange,
  d = false,
  compact = true,
  availableWeekdays = null,
  lockedWeekday = null,
}) {
  const available = availableWeekdays instanceof Set
    ? availableWeekdays
    : availableWeekdays == null
      ? null
      : new Set(availableWeekdays);
  const dateLocked = lockedWeekday != null;
  const dayEnabled = (dayValue) => {
    if (dateLocked) return dayValue === lockedWeekday;
    return available == null ? true : available.has(dayValue);
  };
  const enabledSelected = (selectedDays || []).filter(dayEnabled);
  const allEnabledDays = available == null
    ? ALL_WEEKDAYS
    : ALL_WEEKDAYS.filter((day) => available.has(day));
  const badge = dateLocked
    ? ANALYTICS_DAYS_OF_WEEK.find((day) => day.value === lockedWeekday)?.full ?? "1/1"
    : available == null
      ? (isAllWeekdays(selectedDays) ? "All" : `${selectedDays.length}/7`)
      : (enabledSelected.length === allEnabledDays.length && allEnabledDays.length > 0
        ? "All"
        : `${enabledSelected.length}/${allEnabledDays.length || 7}`);

  const presetActive = (days) => {
    const next = days.filter(dayEnabled);
    return JSON.stringify([...next].sort()) === JSON.stringify([...enabledSelected].sort());
  };

  return (
    <AnalyticsFilterSection d={d} title="Day of Week" badge={badge} compact={compact}>
      <div className="flex gap-1 mb-1.5 flex-wrap">
        {[
          { label: "Weekdays", days: [1, 2, 3, 4, 5] },
          { label: "Weekend", days: [0, 6] },
          { label: "All", days: ALL_WEEKDAYS },
        ].map(({ label, days }) => {
          const next = days.filter(dayEnabled);
          const active = presetActive(days);
          const disabled = dateLocked || next.length === 0;
          return (
            <button
              key={label}
              type="button"
              disabled={disabled}
              onClick={() => !disabled && onChange?.(next)}
              className={`text-[9px] flex-1 min-w-[3.5rem] py-1 rounded-md border font-bold transition-all ${
                disabled
                  ? d
                    ? "border-slate-800 text-slate-600 cursor-not-allowed opacity-50"
                    : "border-slate-200 text-slate-300 cursor-not-allowed opacity-50"
                  : active
                    ? "bg-blue-600 border-blue-500 text-white"
                    : d
                      ? "border-slate-700 text-slate-400 hover:text-slate-200"
                      : "border-slate-300 text-slate-500 hover:text-slate-700"
              }`}
            >
              {label}
            </button>
          );
        })}
        <button
          type="button"
          disabled={dateLocked}
          onClick={() => !dateLocked && onChange?.([])}
          className={`text-[9px] flex-1 min-w-[4.5rem] py-1 rounded-md border font-bold transition-all ${
            dateLocked
              ? d
                ? "border-slate-800 text-slate-600 cursor-not-allowed opacity-50"
                : "border-slate-200 text-slate-300 cursor-not-allowed opacity-50"
              : enabledSelected.length === 0
              ? "bg-blue-600 border-blue-500 text-white"
              : d
                ? "border-slate-700 text-slate-400 hover:text-slate-200"
                : "border-slate-300 text-slate-500 hover:text-slate-700"
          }`}
        >
          Unselect all
        </button>
      </div>
      <div className="flex gap-1">
        {ANALYTICS_DAYS_OF_WEEK.map((day) => {
          const enabled = dayEnabled(day.value);
          const active = dateLocked
            ? day.value === lockedWeekday
            : enabled && selectedDays.includes(day.value);
          return (
            <button
              key={day.value}
              type="button"
              title={
                dateLocked && day.value !== lockedWeekday
                  ? `${day.full} (select All dates to change day of week)`
                  : enabled
                    ? day.full
                    : `${day.full} (no data)`
              }
              disabled={!enabled}
              onClick={() => !dateLocked && enabled && onChange?.(toggleAnalyticsWeekday(selectedDays, day.value))}
              className={`flex-1 h-7 rounded border text-[9px] font-bold transition-all ${
                !enabled
                  ? d
                    ? "bg-slate-900/40 border-slate-800 text-slate-600 cursor-not-allowed opacity-45"
                    : "bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed opacity-45"
                  : active
                    ? "bg-blue-600 border-blue-500 text-white"
                    : d
                      ? "bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200"
                      : "bg-white border-slate-200 text-slate-500 hover:bg-slate-100"
              }`}
            >
              {day.label}
            </button>
          );
        })}
      </div>
    </AnalyticsFilterSection>
  );
}

export function AnalyticsIntervalFilterField({
  value = "15m",
  onChange,
  minIntervalMinutes = 15,
  d = false,
  compact = true,
}) {
  const minMinutes = Math.max(1, Number(minIntervalMinutes) || 15);
  const presets = allowedIntervalPresets(minMinutes);
  const customSelected = isCustomIntervalValue(value);
  const [customOpen, setCustomOpen] = useState(customSelected);
  const [customUnit, setCustomUnit] = useState("min");
  const [customVal, setCustomVal] = useState(minMinutes);

  useEffect(() => {
    if (!customSelected) return;
    const mins = Math.max(minMinutes, parseIntervalMinutes(value, minMinutes));
    if (mins >= 60 && mins % 60 === 0) {
      setCustomUnit("hr");
      setCustomVal(mins / 60);
    } else {
      setCustomUnit("min");
      setCustomVal(mins);
    }
    setCustomOpen(true);
  }, [customSelected, value, minMinutes]);

  const customMinValue = customUnit === "hr"
    ? Math.max(1, Math.ceil(minMinutes / 60))
    : minMinutes;
  const customMaxValue = customUnit === "hr" ? 24 : MAX_CUSTOM_INTERVAL_MINUTES;
  const customValEmpty = customVal === "" || customVal == null;
  const customValNumber = customValEmpty ? NaN : Number(customVal);
  const customApplyDisabled = customValEmpty || !Number.isFinite(customValNumber);
  const showCustom = customSelected || customOpen;
  const badge = intervalFilterBadge(value, minMinutes);

  const selectPreset = (preset) => {
    setCustomOpen(false);
    onChange?.(preset);
  };

  const handleCustomValChange = (raw) => {
    const next = sanitizeCustomIntervalInput(raw, { max: customMaxValue });
    if (next === null) return;
    setCustomVal(next);
  };

  const handleUnitChange = (nextUnit) => {
    if (customValEmpty) {
      setCustomUnit(nextUnit);
      return;
    }
    const currentMins = customUnit === "hr" ? customValNumber * 60 : customValNumber;
    if (nextUnit === "hr") {
      const hours = Math.round(currentMins / 60) || 1;
      setCustomVal(Math.min(24, Math.max(1, hours)));
    } else {
      setCustomVal(clampCustomIntervalMinutes(currentMins || minMinutes, 1));
    }
    setCustomUnit(nextUnit);
  };

  const applyCustom = () => {
    if (customApplyDisabled) return;
    const rawMins = customUnit === "hr" ? customValNumber * 60 : customValNumber;
    const mins = clampCustomIntervalMinutes(rawMins, minMinutes);
    onChange?.(intervalMinutesToPreset(mins));
  };

  const chipOn = "text-[9px] flex-1 min-w-[2.5rem] py-1 rounded-md border font-bold transition-all bg-blue-600 border-blue-500 text-white";
  const chipOff = `text-[9px] flex-1 min-w-[2.5rem] py-1 rounded-md border font-bold transition-all ${
    d ? "border-slate-700 text-slate-400 hover:text-slate-200" : "border-slate-300 text-slate-500 hover:text-slate-700"
  }`;

  return (
    <AnalyticsFilterSection d={d} title="Interval" badge={badge} compact={compact}>
      <div className="flex gap-1 flex-wrap">
        {presets.map((opt) => (
          <button
            key={opt.value}
            type="button"
            title={opt.hint}
            onClick={() => selectPreset(opt.value)}
            className={!showCustom && value === opt.value ? chipOn : chipOff}
          >
            {opt.label}
          </button>
        ))}
        <button
          type="button"
          title="Custom interval"
          onClick={() => setCustomOpen((open) => !open)}
          className={customSelected || customOpen ? chipOn : chipOff}
        >
          Custom
        </button>
      </div>
      {showCustom ? (
        <div className={`mt-1.5 flex items-center gap-1.5 px-2 py-1 rounded-md border ${
          d ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-300"
        }`}>
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            min={customMinValue}
            max={customMaxValue}
            value={customValEmpty ? "" : String(customVal)}
            onChange={(e) => handleCustomValChange(e.target.value)}
            className={`w-12 text-[10px] text-center font-mono bg-transparent border-0 outline-none font-semibold ${
              d ? "text-slate-100" : "text-slate-800"
            }`}
            aria-label="Custom interval"
          />
          <select
            value={customUnit}
            onChange={(e) => handleUnitChange(e.target.value)}
            className={`text-[10px] bg-transparent border-0 outline-none font-semibold cursor-pointer ${
              d ? "text-slate-300" : "text-slate-600"
            }`}
          >
            <option value="min">min</option>
            <option value="hr">hr</option>
          </select>
          <button
            type="button"
            disabled={customApplyDisabled}
            onClick={applyCustom}
            className={`text-[10px] px-2 py-0.5 rounded font-bold transition-colors ${
              customApplyDisabled
                ? d
                  ? "bg-slate-700 text-slate-500 cursor-not-allowed"
                  : "bg-slate-200 text-slate-400 cursor-not-allowed"
                : "bg-blue-600 hover:bg-blue-500 text-white"
            }`}
          >
            Apply
          </button>
        </div>
      ) : null}
    </AnalyticsFilterSection>
  );
}

/** Shared Date + Day-of-week + Interval fields used by BT, TRJ, and MetroCount. */
export function AnalyticsDateAndDayFilters({
  d,
  availableDates = [],
  dateFilter = "all",
  onDateChange,
  selectedDays = ALL_WEEKDAYS,
  onDaysChange,
  timeInterval = null,
  onTimeIntervalChange,
  minIntervalMinutes = 15,
  dateRangeFromOptions = null,
  dateRangeToOptions = null,
  dateRangeStartIndex = 0,
  dateRangeEndIndex = 0,
  onDateRangeFromChange = null,
  onDateRangeToChange = null,
  onDateRangeReset = null,
  dateRangeActive = false,
}) {
  const availableWeekdays = useMemo(
    () => availableWeekdaysFromDateKeys(availableDates),
    [availableDates],
  );
  const lockedWeekday = useMemo(
    () => weekdayForAnalyticsDateFilter(dateFilter),
    [dateFilter],
  );
  const prevDateFilterRef = useRef(dateFilter);
  const preserveDateChange = usePreserveWindowScrollCallback(onDateChange);
  const preserveDaysChange = usePreserveWindowScrollCallback(onDaysChange);
  const preserveTimeChange = usePreserveWindowScrollCallback(onTimeIntervalChange);
  const preserveFromChange = usePreserveWindowScrollCallback(onDateRangeFromChange);
  const preserveToChange = usePreserveWindowScrollCallback(onDateRangeToChange);
  const preserveRangeReset = usePreserveWindowScrollCallback(onDateRangeReset);

  useLayoutEffect(() => {
    const prevDateFilter = prevDateFilterRef.current;
    prevDateFilterRef.current = dateFilter;
    if (!onDaysChange) return;
    if (shouldResetWeekdaysWhenDateFilterOpens(prevDateFilter, dateFilter)) {
      onDaysChange(ALL_WEEKDAYS);
    }
  }, [dateFilter, onDaysChange]);

  useLayoutEffect(() => {
    if (!onDaysChange || lockedWeekday != null) return;
    const next = pruneSelectedWeekdays(selectedDays, availableWeekdays);
    if (next !== selectedDays) onDaysChange(next);
  }, [availableWeekdays, selectedDays, onDaysChange, lockedWeekday]);

  useLayoutEffect(() => {
    if (!onDaysChange || lockedWeekday == null) return;
    const locked = [lockedWeekday];
    const current = Array.isArray(selectedDays) ? selectedDays : ALL_WEEKDAYS;
    if (current.length !== 1 || current[0] !== lockedWeekday) onDaysChange(locked);
  }, [lockedWeekday, selectedDays, onDaysChange]);

  return (
    <>
      <AnalyticsDateFilterField
        availableDates={availableDates}
        value={dateFilter}
        onChange={preserveDateChange}
        d={d}
        compact
      />
      {onDateRangeFromChange && onDateRangeToChange ? (
        <AnalyticsDateRangeFilterFields
          d={d}
          compact
          dateFilter={dateFilter}
          fromOptions={dateRangeFromOptions ?? []}
          toOptions={dateRangeToOptions ?? []}
          startIndex={dateRangeStartIndex}
          endIndex={dateRangeEndIndex}
          onFromChange={preserveFromChange}
          onToChange={preserveToChange}
          onReset={preserveRangeReset}
          rangeActive={dateRangeActive}
        />
      ) : null}
      <AnalyticsDayOfWeekFilterField
        selectedDays={selectedDays}
        onChange={preserveDaysChange}
        d={d}
        compact
        availableWeekdays={availableWeekdays}
        lockedWeekday={lockedWeekday}
      />
      {onTimeIntervalChange ? (
        <AnalyticsIntervalFilterField
          value={timeInterval ?? intervalMinutesToPreset(minIntervalMinutes)}
          onChange={preserveTimeChange}
          minIntervalMinutes={minIntervalMinutes}
          d={d}
          compact
        />
      ) : null}
    </>
  );
}

/** Start/End date range — shared across TRJ analytics when Date is set to All. */
export function AnalyticsDateRangeFilterFields({
  d,
  compact = false,
  dateFilter = "all",
  fromOptions = [],
  toOptions = [],
  startIndex = 0,
  endIndex = 0,
  onFromChange,
  onToChange,
  onReset,
  rangeActive = false,
}) {
  if (dateFilter !== "all") return null;
  if (!fromOptions.length || fromOptions.length + toOptions.length <= 1) return null;

  return (
    <AnalyticsFilterSection d={d} title="Date range" compact={compact}>
      <div className="flex flex-wrap items-end gap-2">
        <ScrollableAnalyticsSelect
          label="Start"
          value={startIndex}
          options={fromOptions}
          onChange={onFromChange}
          d={d}
          maxVisible={12}
          className="w-full min-w-[9.5rem] flex-1"
        />
        <ScrollableAnalyticsSelect
          label="End"
          value={endIndex}
          options={toOptions}
          onChange={onToChange}
          d={d}
          maxVisible={12}
          className="w-full min-w-[9.5rem] flex-1"
        />
        {rangeActive && onReset ? (
          <button
            type="button"
            onClick={onReset}
            className={`text-[10px] px-2 py-1.5 rounded-lg border font-medium ${
              d
                ? "border-slate-600 text-slate-300 hover:bg-slate-800/60"
                : "border-slate-300 text-slate-600 hover:bg-slate-50"
            }`}
          >
            Full range
          </button>
        ) : null}
      </div>
    </AnalyticsFilterSection>
  );
}

export function analyticsFilterActiveCount(
  dateFilter,
  selectedDays,
  availableDates = null,
  timeInterval = null,
  minIntervalMinutes = 15,
  dateRangeActive = false,
) {
  const available = availableDates == null
    ? null
    : availableWeekdaysFromDateKeys(availableDates);
  let daysFiltered = !isAnalyticsDateFilterScoped(dateFilter) && !isAllWeekdays(selectedDays);
  if (available && !isAnalyticsDateFilterScoped(dateFilter)) {
    const enabled = ALL_WEEKDAYS.filter((d) => available.has(d));
    const selected = [...new Set((selectedDays || []).filter((d) => available.has(d)))].sort((a, b) => a - b);
    const allEnabled = [...enabled].sort((a, b) => a - b);
    daysFiltered = selected.length === 0
      ? enabled.length > 0
      : JSON.stringify(selected) !== JSON.stringify(allEnabled);
  }
  return [
    dateFilter !== "all",
    daysFiltered,
    intervalFilterActive(timeInterval, minIntervalMinutes),
    dateRangeActive,
  ].filter(Boolean).length;
}

/** @deprecated Use AnalyticsDateRangeFilterFields */
export const AnalyticsTimeRangeFilterFields = AnalyticsDateRangeFilterFields;
