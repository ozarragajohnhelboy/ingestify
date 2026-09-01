import { useEffect, useRef, useState } from "react";
import { usePreserveWindowScrollCallback, scrollContainerItemIntoView } from "../../lib/preserveWindowScroll.js";

/**
 * Compact dropdown with a capped visible list height — avoids rendering thousands
 * of native `<option>` nodes when a series has months of intervals.
 */
export default function ScrollableAnalyticsSelect({
  label,
  value,
  options = [],
  onChange,
  d = false,
  className = "",
  maxVisible = 10,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const selected = options.find((opt) => String(opt.value) === String(value));
  const notifyChange = usePreserveWindowScrollCallback(onChange);

  useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const id = window.requestAnimationFrame(() => {
      const selectedEl = listRef.current?.querySelector('[aria-selected="true"]');
      scrollContainerItemIntoView(listRef.current, selectedEl, { block: "center" });
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, value]);

  const triggerCls = d
    ? "bg-slate-900/70 border-slate-600 text-slate-100"
    : "bg-white border-slate-300 text-slate-900";
  const menuCls = d
    ? "bg-slate-900 border-slate-600 shadow-lg shadow-black/40"
    : "bg-white border-slate-300 shadow-lg";
  const labelCls = d ? "text-slate-400" : "text-slate-500";
  const maxHeightPx = maxVisible * 32;

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`}>
      {label ? (
        <label className={`block text-[10px] font-semibold mb-1 ${labelCls}`}>{label}</label>
      ) : null}
      <button
        type="button"
        disabled={disabled || !options.length}
        onClick={() => setOpen((openNow) => !openNow)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] disabled:opacity-50 ${triggerCls}`}
      >
        <span className="truncate">{selected?.label ?? "Select…"}</span>
        <span className={`text-[10px] shrink-0 ${labelCls}`}>{open ? "▲" : "▼"}</span>
      </button>
      {open ? (
        <ul
          ref={listRef}
          role="listbox"
          className={`absolute z-30 mt-1 left-0 right-0 overflow-y-auto rounded-lg border py-1 themed-scroll ${d ? "themed-scroll--dark" : "themed-scroll--light"} ${menuCls}`}
          style={{ maxHeight: `${maxHeightPx}px` }}
        >
          {options.map((opt) => {
            const active = String(opt.value) === String(value);
            const optionCls = active
              ? d
                ? "bg-sky-900/40 text-sky-200"
                : "bg-blue-50 text-blue-700"
              : d
                ? "text-slate-200 hover:bg-slate-800"
                : "text-slate-900 hover:bg-slate-100";
            return (
              <li key={String(opt.value)}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    notifyChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-[11px] truncate ${optionCls}`}
                >
                  {opt.label}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
