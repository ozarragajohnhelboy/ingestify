import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ANALYTICS_DATE_PAGE_SIZE,
  ANALYTICS_DATE_SEARCH_THRESHOLD,
  buildAnalyticsDateOptions,
  filterAnalyticsDateOptions,
  formatAnalyticsAllDatesLabel,
  formatAnalyticsDateLabel,
  summarizeAnalyticsDates,
  visibleCountForSelectedAnalyticsDate,
} from "../../lib/analyticsDateFilter.js";
import {
  holdWindowScrollLock,
  releaseWindowScrollLock,
  scrollContainerItemIntoView,
} from "../../lib/preserveWindowScroll.js";

/**
 * Date picker that stays responsive with large date lists (search + scroll to load more).
 */
export default function ScalableAnalyticsDateSelect({
  availableDates = [],
  value = "all",
  onChange,
  d = false,
  className = "",
  compact = false,
  id,
}) {
  const useSearchable = availableDates.length >= ANALYTICS_DATE_SEARCH_THRESHOLD;
  const dateOptions = useMemo(() => buildAnalyticsDateOptions(availableDates), [availableDates]);
  const dateSummary = useMemo(() => summarizeAnalyticsDates(availableDates), [availableDates]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(ANALYTICS_DATE_PAGE_SIZE);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const loadMoreRef = useRef(null);
  const searchRef = useRef(null);

  const filteredResult = useMemo(
    () => filterAnalyticsDateOptions(dateOptions, query, { visibleCount }),
    [dateOptions, query, visibleCount],
  );
  const visibleCountForValue = useCallback(
    (nextValue = value) => visibleCountForSelectedAnalyticsDate(dateOptions, nextValue),
    [dateOptions, value],
  );

  const resetListView = useCallback(() => {
    setVisibleCount(ANALYTICS_DATE_PAGE_SIZE);
    setQuery("");
    if (listRef.current) listRef.current.scrollTop = 0;
  }, []);

  const closeDropdown = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && rootRef.current?.contains(active)) {
      active.blur();
    }
    setOpen(false);
    resetListView();
    releaseWindowScrollLock();
  }, [resetListView]);

  useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) closeDropdown();
    };
    const onKey = (e) => {
      if (e.key === "Escape") closeDropdown();
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, closeDropdown]);

  useEffect(() => {
    if (!open || !useSearchable) return undefined;
    const id = window.requestAnimationFrame(() => {
      searchRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, useSearchable]);

  useLayoutEffect(() => {
    if (!open || !useSearchable) return;
    if (String(query || "").trim()) return;
    const selectedEl = listRef.current?.querySelector('[aria-selected="true"]');
    scrollContainerItemIntoView(listRef.current, selectedEl, { block: "center" });
  }, [open, useSearchable, value, query]);

  useEffect(() => {
    setOpen(false);
    resetListView();
  }, [availableDates, resetListView]);

  useEffect(() => {
    const searching = Boolean(String(query || "").trim());
    setVisibleCount(searching ? ANALYTICS_DATE_PAGE_SIZE : visibleCountForValue());
    if (searching && listRef.current) listRef.current.scrollTop = 0;
  }, [query, visibleCountForValue]);

  useEffect(() => {
    if (!open || !useSearchable || !filteredResult.hasMore) return undefined;

    const root = listRef.current;
    const sentinel = loadMoreRef.current;
    if (!root || !sentinel) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisibleCount((current) => Math.min(current + ANALYTICS_DATE_PAGE_SIZE, filteredResult.total));
      },
      { root, rootMargin: "0px", threshold: 0.1 },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [open, useSearchable, filteredResult.hasMore, filteredResult.total, query, visibleCount]);

  if (!availableDates.length) return null;

  const selectCls = compact
    ? `w-full text-[10px] rounded-md border px-2 py-1 font-medium outline-none ${
        d ? "bg-slate-800 border-slate-700 text-slate-100" : "bg-white border-slate-300 text-slate-800"
      }`
    : `text-xs rounded-lg border px-2 py-1 min-w-0 max-w-[220px] truncate outline-none ${
        d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"
      }`;

  const allDatesLabel = formatAnalyticsAllDatesLabel(dateSummary.total);

  if (!useSearchable) {
    return (
      <select
        id={id}
        value={value}
        onPointerDown={holdWindowScrollLock}
        onBlur={releaseWindowScrollLock}
        onChange={(e) => {
          onChange?.(e.target.value);
          releaseWindowScrollLock();
        }}
        className={`${selectCls} ${className}`}
      >
        <option value="all">{allDatesLabel}</option>
        {dateOptions.map(({ dayKey, label }) => (
          <option key={dayKey} value={dayKey}>
            {label}
          </option>
        ))}
      </select>
    );
  }

  const {
    items: filteredOptions,
    total,
    loadedCount,
    truncated,
    hasMore,
    hasQuery,
  } = filteredResult;
  const displayValue = value === "all" ? allDatesLabel : formatAnalyticsDateLabel(value);
  const muted = d ? "text-slate-500" : "text-slate-400";

  const pickDate = (dayKey) => {
    onChange?.(dayKey);
    closeDropdown();
  };

  const listFooter = (() => {
    if (!filteredOptions.length) return null;
    if (truncated) {
      return (
        <p className={`px-3 py-2 text-[10px] border-t ${d ? "border-slate-700 text-slate-400" : "border-slate-200 text-slate-500"}`}>
          Showing {loadedCount} of {total} matching date{total === 1 ? "" : "s"}.
          {hasMore ? " Scroll for more." : null}
          {hasQuery && hasMore ? " Refine your search if needed." : null}
          {!hasQuery && hasMore ? " Or search to jump to a date." : null}
        </p>
      );
    }
    if (hasQuery) {
      return (
        <p className={`px-3 py-2 text-[10px] border-t ${d ? "border-slate-700 text-slate-500" : "border-slate-200 text-slate-400"}`}>
          {total} match{total === 1 ? "" : "es"}
        </p>
      );
    }
    return null;
  })();

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`} onPointerDownCapture={holdWindowScrollLock}>
      <button
        id={id}
        type="button"
        onClick={() => {
          if (open) closeDropdown();
          else {
            holdWindowScrollLock();
            setVisibleCount(visibleCountForValue());
            setOpen(true);
          }
        }}
        className={`${selectCls} text-left flex items-center justify-between gap-2`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={value === "all" ? dateSummary.rangeLabel : displayValue}
      >
        <span className="truncate">{displayValue}</span>
        <span className={`shrink-0 text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>▾</span>
      </button>
      {open ? (
        <div
          className={`absolute left-0 right-0 top-full mt-1 z-40 rounded-lg border shadow-lg overflow-hidden ${
            d ? "bg-slate-900 border-slate-700" : "bg-white border-slate-200"
          }`}
          role="listbox"
        >
          <div className={`px-3 py-2 border-b space-y-0.5 ${d ? "border-slate-700 bg-slate-800/50" : "border-slate-200 bg-slate-50"}`}>
            <p className={`text-[10px] font-semibold ${d ? "text-slate-200" : "text-slate-700"}`}>
              {dateSummary.total} date{dateSummary.total === 1 ? "" : "s"} in file
            </p>
            {dateSummary.rangeLabel ? (
              <p className={`text-[9px] ${muted}`}>{dateSummary.rangeLabel}</p>
            ) : null}
          </div>
          <div className={`p-2 border-b ${d ? "border-slate-700" : "border-slate-200"}`}>
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search all dates…"
              className={`w-full text-[11px] rounded-md border px-2 py-1 outline-none ${
                d ? "bg-slate-800 border-slate-600 text-slate-100 placeholder:text-slate-500" : "bg-white border-slate-300 text-slate-800"
              }`}
            />
          </div>
          <div
            ref={listRef}
            className={`relative max-h-48 overflow-y-auto themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"}`}
          >
            <button
              type="button"
              role="option"
              aria-selected={value === "all"}
              onClick={() => pickDate("all")}
              className={`w-full text-left px-3 py-1.5 text-[11px] font-medium ${
                value === "all"
                  ? d ? "bg-blue-600/30 text-blue-200" : "bg-blue-50 text-blue-700"
                  : d ? "text-slate-200 hover:bg-slate-800" : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              {allDatesLabel}
            </button>
            {filteredOptions.map(({ dayKey, label }) => (
              <button
                key={dayKey}
                type="button"
                role="option"
                aria-selected={value === dayKey}
                onClick={() => pickDate(dayKey)}
                className={`w-full text-left px-3 py-1.5 text-[11px] ${
                  value === dayKey
                    ? d ? "bg-blue-600/30 text-blue-200 font-semibold" : "bg-blue-50 text-blue-700 font-semibold"
                    : d ? "text-slate-200 hover:bg-slate-800" : "text-slate-700 hover:bg-slate-50"
                }`}
              >
                {label}
              </button>
            ))}
            {hasMore ? <div ref={loadMoreRef} className="h-1" aria-hidden="true" /> : null}
            {!filteredOptions.length ? (
              <p className={`px-3 py-2 text-[10px] ${muted}`}>
                No matching dates in this file
              </p>
            ) : null}
          </div>
          {listFooter}
        </div>
      ) : null}
    </div>
  );
}
