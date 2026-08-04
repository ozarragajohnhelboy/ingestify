import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  allStudyTypeGroups,
  deliverableStudyTypeCascaderLabel,
  resolveStudyGroupName,
} from "../lib/deliverableStudyTypes.js";

function ChevronDown({ className = "" }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={`h-4 w-4 shrink-0 opacity-60 ${className}`} aria-hidden>
      <path
        fillRule="evenodd"
        d="M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.25a.75.75 0 01-1.06 0L5.21 8.29a.75.75 0 01.02-1.08z"
        clipRule="evenodd"
      />
    </svg>
  );
}

/**
 * Study type picker — select a study name only.
 * On upload, detect auto-picks the matching parser within that study's group.
 */
export function DeliverableStudyTypeSelect({
  studyTypeId,
  onStudyTypeChange,
  inputCls,
  labelMutedCls,
  disabled = false,
  layout = "stacked",
}) {
  const listboxId = useId();
  const rootRef = useRef(null);
  const dialogRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");

  const groups = useMemo(() => allStudyTypeGroups(), []);
  const selectedStudy = resolveStudyGroupName(studyTypeId);
  const triggerLabel = selectedStudy ? deliverableStudyTypeCascaderLabel(selectedStudy) : "";

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((group) => group.study.toLowerCase().includes(q));
  }, [filter, groups]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) setFilter("");
  }, [open]);

  const labelCls = `mb-1 block text-[10px] font-semibold uppercase tracking-wider ${labelMutedCls}`;
  const itemCls =
    "flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-slate-100 dark:hover:bg-slate-800";
  const selectedItemCls = "bg-blue-50 font-medium text-blue-700 dark:bg-blue-950/50 dark:text-blue-300";

  const pickStudy = (study) => {
    onStudyTypeChange(study);
    setOpen(false);
  };

  const pickerDialog = open
    ? createPortal(
        <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 sm:p-6">
          <button
            type="button"
            className="absolute inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            aria-label="Close study type picker"
            onClick={() => setOpen(false)}
          />
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${listboxId}-dialog-title`}
            className="relative z-[1] flex w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            style={{ maxHeight: "min(85vh, 36rem)" }}
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-700">
              <div>
                <h3 id={`${listboxId}-dialog-title`} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Choose study type
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  The matching parser is detected automatically from the file
                </p>
              </div>
              <button
                type="button"
                className="rounded-md px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                onClick={() => setOpen(false)}
              >
                Close
              </button>
            </div>

            <div className="shrink-0 border-b border-slate-200 px-3 py-2 dark:border-slate-700">
              <input
                type="search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Filter study types…"
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 dark:border-slate-600 dark:bg-slate-950 dark:focus:ring-blue-950"
                autoFocus
              />
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-1">
              {filtered.length ? (
                filtered.map((group) => {
                  const selected = group.study === selectedStudy;
                  const parserCount = group.parserIds.length;
                  return (
                    <button
                      key={group.study}
                      type="button"
                      className={`${itemCls} ${selected ? selectedItemCls : ""}`}
                      onClick={() => pickStudy(group.study)}
                    >
                      <span className="truncate">{group.study}</span>
                      {parserCount > 1 ? (
                        <span className="shrink-0 text-[10px] tabular-nums uppercase tracking-wide text-slate-400">
                          auto · {parserCount}
                        </span>
                      ) : null}
                    </button>
                  );
                })
              ) : (
                <p className="px-2 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                  No matching study types
                </p>
              )}
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  const field = (
    <div className="min-w-0" ref={rootRef}>
      <label className={labelCls} htmlFor={`${listboxId}-trigger`}>
        Study type <span className="text-red-400">*</span>
      </label>
      <button
        id={`${listboxId}-trigger`}
        type="button"
        className={`${inputCls} flex w-full items-center justify-between gap-2 text-left`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!disabled) setOpen((value) => !value);
        }}
      >
        <span className={`truncate ${triggerLabel ? "" : "opacity-60"}`}>
          {triggerLabel || "Select study type"}
        </span>
        <ChevronDown />
      </button>
      {pickerDialog}
    </div>
  );

  if (layout === "inline") {
    return field;
  }

  return <div className="max-w-md">{field}</div>;
}
