import { useEffect, useId, useState } from "react";
import { algPanelColors } from "./AlgColumnsPanel.jsx";
import { SignBadge } from "./AlgClassReport.jsx";
import { applyVolumeEdit, validateVolumeEdit, volumeEditTimeKey } from "../lib/algVolumeEdit.js";
import { formatAlgIntervalStart } from "../lib/algReportBatch.js";

const EDIT_MODES = [
  { id: "move", label: "Move", title: "Move part of one direction into another direction" },
  { id: "adjust", label: "Adjust", title: "Raise or lower one direction by a percentage" },
];

const EMPTY_DRAFT = { direction: "", target: "", percentage: "", startTime: "", endTime: "" };

function rangePhrase(start, end) {
  if (!start && !end) return "";
  if (!end) return `from ${start} onward`;
  if (!start) return `up to ${end}`;
  return start === end ? `at ${start} only` : `from ${start} to ${end}`;
}

function editText(edit) {
  const range = rangePhrase(
    edit.startTime ? formatAlgIntervalStart(edit.startTime) : "",
    edit.endTime ? formatAlgIntervalStart(edit.endTime) : "",
  );
  const when = range ? `, ${range}` : "";
  if (edit.mode === "adjust") {
    const verb = edit.percentage < 0 ? "Lowered" : "Raised";
    return `${verb} ${edit.direction} by ${Math.abs(edit.percentage)}%${when}.`;
  }
  return `Moved ${edit.percentage}% of ${edit.direction} into ${edit.target}${when}.`;
}

const total = (rows, movement) => rows.reduce((sum, row) => sum + (row.movement_counts?.[movement] || 0), 0);

/**
 * Volume counterpart of the class Editing Panel: Move takes a percentage (0–100) of one
 * direction and adds it to another; Adjust raises or lowers one direction by a signed
 * percentage (never below 0). Edits stay a draft until the report is saved.
 */
export default function AlgVolumeEditPanel({ intervals, movements, onApply, onUndo, onDraftChange, appliedEdits = [], disabled, d, theme }) {
  const id = useId();
  const { border, input } = algPanelColors(d);
  const [mode, setMode] = useState("move");
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [undone, setUndone] = useState(false);
  const adjust = mode === "adjust";

  // The table previews the draft in an EDIT PANEL column group, like the class table.
  useEffect(() => {
    onDraftChange?.({ ...draft, mode, target: adjust ? "" : draft.target });
  }, [onDraftChange, draft, mode, adjust]);
  useEffect(() => () => onDraftChange?.(null), [onDraftChange]);
  const hasEdits = appliedEdits.length > 0;
  const update = (key, value) => setDraft((current) => ({
    ...current,
    [key]: value,
    ...(key === "startTime" && value && current.endTime && current.endTime < value ? { endTime: "" } : {}),
  }));
  const times = [...new Set(intervals.map((row) => volumeEditTimeKey(row.interval_start)))].filter(Boolean).sort();
  const endTimes = draft.startTime ? times.filter((time) => time >= draft.startTime) : times;
  const edit = { ...draft, mode, target: adjust ? "" : draft.target };

  let validation = validateVolumeEdit(edit, movements);
  let preview = null;
  if (!validation) {
    try { preview = applyVolumeEdit(intervals, edit); } catch (error) { validation = error.message; }
  }
  const valid = !disabled && !validation;
  const dirty = Boolean(draft.direction || (!adjust && draft.target) || draft.startTime || draft.endTime || draft.percentage !== "");
  const percentageTyped = draft.percentage !== "";

  let note;
  if (adjust) {
    if (!draft.direction) note = "Pick the direction to raise or lower.";
    else if (!percentageTyped) note = `Enter a percentage: a negative number lowers ${draft.direction}, a positive number raises it.`;
    else note = validation || `${Number(draft.percentage) < 0 ? "Lowers" : "Raises"} ${draft.direction} by ${Math.abs(Number(draft.percentage))}%, rounded to the nearest whole count. No other direction changes.`;
  } else if (!draft.direction || !draft.target) note = "Pick the direction to take counts from (−) and the direction to add them to (+).";
  else if (!percentageTyped) note = `Enter a percentage from 0 to 100 to move part of ${draft.direction} into ${draft.target}.`;
  else note = validation || `Moves ${Number(draft.percentage)}% of ${draft.direction} into ${draft.target}, rounded to the nearest whole count.`;
  const showError = percentageTyped && Boolean(validation);

  const changeMode = (next) => {
    if (next === mode) return;
    setMode(next);
    setDraft((current) => ({ ...current, target: "", percentage: "" }));
  };

  const apply = (event) => {
    event.preventDefault();
    if (!valid) return;
    onApply({ ...edit, target: adjust ? null : edit.target, percentage: Number(draft.percentage) });
    // Like the class panel: the mode stays, the draft clears, which also ends the table's EDIT PANEL preview.
    setDraft(EMPTY_DRAFT);
    setUndone(false);
  };

  const label = `text-xs font-semibold ${theme.text}`;
  const control = `w-full rounded border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50 ${border} ${input}`;
  const directionOptions = (exclude) => [
    <option key="none" value="">---</option>,
    ...movements.filter((value) => value !== exclude).map((value) => <option key={value} value={value}>{value}</option>),
  ];

  return (
    <form
      onSubmit={apply}
      aria-label="Volume Editing Panel"
      className={`h-full w-full max-w-[29rem] rounded-xl border p-2 ${border} ${theme.cardInner}`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>Editing panel</h3>
          <div role="group" aria-label="Edit mode" className={`inline-flex overflow-hidden rounded border ${border}`}>
            {EDIT_MODES.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={mode === option.id}
                title={option.title}
                onClick={() => changeMode(option.id)}
                disabled={disabled}
                className={`px-2 py-0.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  mode === option.id
                    ? "bg-blue-900 text-white"
                    : `${theme.textSub} ${d ? "hover:bg-white/5" : "hover:bg-slate-100"}`
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            onUndo();
            setUndone(true);
          }}
          disabled={!hasEdits || disabled}
          className="text-xs font-semibold text-blue-500 hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50"
        >
          Undo edits
        </button>
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_1.25rem] items-center gap-x-2 gap-y-1.5">
        <label htmlFor={`${id}-direction`} className={label}>Direction</label>
        <select id={`${id}-direction`} value={draft.direction} onChange={(event) => update("direction", event.target.value)} className={control} disabled={disabled}>
          {directionOptions()}
        </select>
        {adjust ? <span aria-hidden="true" /> : <SignBadge sign="-" label={`${draft.direction || "Direction"} goes down`} d={d} />}

        <span className={`${label} self-start pt-1`}>Time range</span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <select aria-label="Time range start" title="Start time" value={draft.startTime} onChange={(event) => update("startTime", event.target.value)} className={control} disabled={disabled}>
            <option value="">Earliest time</option>
            {times.map((time) => <option key={time} value={time}>{formatAlgIntervalStart(time)}</option>)}
          </select>
          <select aria-label="Time range end" title="End time" value={draft.endTime} onChange={(event) => update("endTime", event.target.value)} className={control} disabled={disabled}>
            <option value="">Latest time</option>
            {endTimes.map((time) => <option key={time} value={time}>{formatAlgIntervalStart(time)}</option>)}
          </select>
        </div>
        <span aria-hidden="true" />

        {adjust ? null : (
          <>
            <label htmlFor={`${id}-target`} className={label}>Apply edits to</label>
            <select id={`${id}-target`} value={draft.target} onChange={(event) => update("target", event.target.value)} className={control} disabled={disabled}>
              {directionOptions(draft.direction)}
            </select>
            <SignBadge sign="+" label={`${draft.target || "Apply edits to"} goes up`} d={d} />
          </>
        )}

        <label htmlFor={`${id}-percentage`} className={label}>Percentage</label>
        <input
          id={`${id}-percentage`}
          type="number"
          min={adjust ? undefined : 0}
          max={adjust ? undefined : 100}
          step="any"
          placeholder={adjust ? "e.g. -50 or 20" : "0–100"}
          value={draft.percentage}
          onChange={(event) => update("percentage", event.target.value)}
          className={control}
          disabled={disabled}
        />
        <span className={`text-center text-xs font-semibold ${theme.text}`} aria-hidden="true">%</span>
      </div>
      <p
        className={`mt-2 text-[11px] italic ${showError ? "text-red-500" : theme.textSub}`}
        role={showError ? "alert" : undefined}
        aria-live="polite"
      >
        {note}
      </p>
      {preview ? (
        <p className={`mt-1 text-[11px] ${theme.textSub}`}>
          Totals: {movements.map((movement) => `${movement} ${total(intervals, movement)} → ${total(preview, movement)}`).join(" · ")}
        </p>
      ) : null}
      {hasEdits ? (
        <ul aria-label="Applied edits" className={`mt-1 space-y-0.5 text-[11px] ${d ? "text-emerald-400" : "text-emerald-700"}`}>
          {appliedEdits.map((applied, index) => <li key={index}>{editText(applied)}</li>)}
        </ul>
      ) : null}
      {undone ? <p className={`mt-1 text-[11px] ${theme.textSub}`} role="status">The last edit was undone.</p> : null}
      <div className="mt-2 flex items-center gap-3">
        <button
          type="submit"
          disabled={!valid}
          className="rounded bg-blue-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Apply edits
        </button>
        {dirty ? (
          <button
            type="button"
            onClick={() => setDraft(EMPTY_DRAFT)}
            disabled={disabled}
            className="text-xs font-semibold text-blue-500 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
