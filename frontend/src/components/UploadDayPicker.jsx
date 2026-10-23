import { useEffect, useRef, useState } from "react";
import {
  formatUploadDayLabel,
  toggleUploadDay,
} from "../lib/uploadDayScope.js";

/**
 * Multi-day dropdown for project-folder uploads (Day 1 / Day 2 / …).
 * Hidden by the caller when `inspectUploadDayScope(files).showPicker` is false.
 */
export function UploadDayPicker({
  days = [],
  selectedDays = [],
  onChange,
  theme,
  d,
  labelCls,
  label = "Days",
  compact = false,
  hint = "Includes each day's subfolders.",
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const selected = Array.isArray(selectedDays) ? selectedDays : [];
  const allSelected = days.length > 0 && selected.length === days.length;
  const badge = !days.length
    ? "—"
    : allSelected
      ? "All"
      : selected.length === 0
        ? "None"
        : selected.length === 1
          ? formatUploadDayLabel(selected[0])
          : `${selected.length}/${days.length}`;

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  if (!days.length) return null;

  const panelCls = d
    ? "border-[#1e3052] bg-[#0b1730] text-slate-200"
    : "border-slate-200 bg-white text-slate-700";
  const btnCls = d
    ? "border-[#1e3052] bg-[#0b1730] text-slate-200 hover:bg-[#1e3052]/50"
    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50";

  const button = (
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold shadow-sm ${btnCls}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Days"
        title={hint}
      >
        <span className="truncate">{badge}</span>
        <span className={`text-[10px] ${theme?.textSub || ""}`} aria-hidden>
          {open ? "▲" : "▼"}
        </span>
      </button>
  );

  return (
    <div ref={rootRef} className={`relative ${compact ? "w-36" : "flex flex-col gap-1.5"}`}>
      {compact ? null : (
        <span className={labelCls}>
          {label === "Days" && selected.length > 1 ? "Days (added together)" : label}
        </span>
      )}
      {compact || !hint ? null : (
        <p className={`max-w-[16rem] text-[10px] leading-snug ${theme?.textSub || (d ? "text-slate-400" : "text-slate-500")}`}>
          {hint}
        </p>
      )}
      {button}
      {open ? (
        <div
          className={`absolute left-0 right-0 top-full z-[80] mt-1 overflow-hidden rounded-lg border shadow-lg ${panelCls}`}
          role="listbox"
          aria-multiselectable="true"
        >
          <div className={`flex gap-1 border-b px-2 py-1.5 ${d ? "border-[#1e3052]" : "border-slate-200"}`}>
            <button
              type="button"
              className={`flex-1 rounded-md px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${
                allSelected
                  ? "bg-blue-600 text-white"
                  : d ? "text-slate-300 hover:bg-[#1e3052]/70" : "text-slate-600 hover:bg-slate-100"
              }`}
              onClick={() => onChange?.([...days])}
            >
              Select all
            </button>
            <button
              type="button"
              className={`flex-1 rounded-md px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${
                selected.length === 0
                  ? "bg-blue-600 text-white"
                  : d ? "text-slate-300 hover:bg-[#1e3052]/70" : "text-slate-600 hover:bg-slate-100"
              }`}
              onClick={() => onChange?.([])}
            >
              Clear all
            </button>
          </div>
          <ul className="max-h-40 overflow-y-auto py-1">
            {days.map((day) => {
              const checked = selected.includes(day);
              return (
                <li key={day}>
                  <label
                    className={`flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-xs font-semibold ${
                      checked
                        ? d ? "bg-blue-500/15 text-blue-200" : "bg-blue-50 text-blue-700"
                        : d ? "text-slate-300 hover:bg-[#1e3052]/50" : "text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 shrink-0 rounded accent-blue-600"
                      checked={checked}
                      onChange={() => onChange?.(toggleUploadDay(selected, day))}
                    />
                    <span className="truncate">{formatUploadDayLabel(day)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
