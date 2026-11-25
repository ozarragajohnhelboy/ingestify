import { Minus, Plus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { algPanelColors } from "./AlgColumnsPanel.jsx";
import { classEditNote, classEditOptions, classEditRangeText } from "../lib/allFlowClassEdit.js";
import { algClassDraftPercentage } from "../lib/algClassPercentageEdit.js";

const MODES = [
  { id: "move", label: "Move", title: "Move part of one class into another class" },
  { id: "adjust", label: "Adjust", title: "Raise or lower one class by a percentage" },
];

const BLANK = { basisClass: "", targetClass: "", startIndex: "", endIndex: "", percentage: "" };

function SignBadge({ sign, label, d }) {
  const Icon = sign === "-" ? Minus : Plus;
  const tone = sign === "-"
    ? (d ? "bg-rose-500/20 text-rose-300" : "bg-rose-100 text-rose-700")
    : (d ? "bg-emerald-500/20 text-emerald-300" : "bg-emerald-100 text-emerald-700");
  return (
    <span role="img" aria-label={label} title={label} className={`inline-flex h-5 w-5 items-center justify-center rounded-full ${tone}`}>
      <Icon size={13} strokeWidth={3} aria-hidden="true" />
    </span>
  );
}

function ClassSelect({ id, value, onChange, options, className }) {
  return (
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={className}>
      <option value="">---</option>
      {options.map((key) => <option key={key} value={key}>{key}</option>)}
    </select>
  );
}

function TimeSelect({ label, blank, value, onChange, rows, from = 0, className }) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={className}>
      <option value="">{blank}</option>
      {rows.map((row, index) => (index >= from ? <option key={index} value={index}>{row.interval}</option> : null))}
    </select>
  );
}

function timeLabel(sheet, index) {
  if (index === "" || index == null) return "";
  return sheet.rows[Number(index)]?.interval || "";
}

/**
 * Editing Panel of a class direction sheet. Labels and field order match the
 * Ingestify ALG Editing Panel. Apply still edits this direction only.
 */
export function AllFlowClassEditPanel({ sheet, onApply, onUndo, onDraftChange, canUndo, d, theme }) {
  const id = useId();
  const [mode, setMode] = useState("move");
  const [draft, setDraft] = useState(BLANK);
  const [message, setMessage] = useState("");
  const { border, input } = algPanelColors(d);
  const options = classEditOptions(sheet);
  const adjust = mode === "adjust";
  const edit = { ...draft, mode, targetClass: adjust ? "" : draft.targetClass };
  useEffect(() => {
    onDraftChange?.(edit);
  }, [onDraftChange, mode, adjust, draft.basisClass, draft.targetClass, draft.startIndex, draft.endIndex, draft.percentage]);
  useEffect(() => () => onDraftChange?.(null), [onDraftChange]);
  if (!options.length) return null;
  const rangeText = classEditRangeText(timeLabel(sheet, draft.startIndex), timeLabel(sheet, draft.endIndex));
  const note = classEditNote(edit, rangeText);
  const complete = Boolean(draft.basisClass) && algClassDraftPercentage(edit) !== null
    && (adjust || (draft.targetClass && draft.targetClass !== draft.basisClass));
  const dirty = Boolean(draft.basisClass || (!adjust && draft.targetClass) || draft.startIndex || draft.endIndex || draft.percentage !== "");
  const set = (patch) => { setMessage(""); setDraft((prev) => ({ ...prev, ...patch })); };
  const changeStart = (value) => set({
    startIndex: value,
    ...(value !== "" && draft.endIndex !== "" && Number(draft.endIndex) < Number(value) ? { endIndex: "" } : {}),
  });
  const clearDraft = () => { setMessage(""); setDraft(BLANK); };
  const changeMode = (next) => {
    if (next === mode) return;
    setMode(next);
    setMessage("");
    setDraft((prev) => ({ ...prev, targetClass: "", percentage: "" }));
  };
  const apply = (event) => {
    event.preventDefault();
    if (!complete) return;
    const applied = onApply(edit);
    setMessage(applied === false ? "No count changed." : "");
    if (applied !== false) setDraft(BLANK);
  };
  const label = `text-xs font-semibold ${theme.text}`;
  const control = `w-full min-w-0 rounded border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50 ${border} ${input}`;
  const startFrom = draft.startIndex === "" ? 0 : Number(draft.startIndex);

  return (
    <form onSubmit={apply} aria-label="Editing Panel" className={`rounded-xl border p-2 ${border} ${theme.cardInner}`}>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>Editing panel</h3>
          <div role="group" aria-label="Edit mode" className={`inline-flex overflow-hidden rounded border ${border}`}>
            {MODES.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={mode === option.id}
                title={option.title}
                onClick={() => changeMode(option.id)}
                className={`px-2 py-0.5 text-[11px] font-semibold ${
                  mode === option.id ? "bg-blue-900 text-white" : theme.textSub
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className="text-xs font-semibold text-blue-500 hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50"
        >
          Undo edits
        </button>
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_1.25rem] items-center gap-x-2 gap-y-1.5">
        <label htmlFor={`${id}-basis`} className={label}>Class</label>
        <ClassSelect id={`${id}-basis`} value={draft.basisClass} onChange={(basisClass) => set({ basisClass })} options={options} className={control} />
        {adjust ? <span aria-hidden="true" /> : <SignBadge sign="-" label={`${draft.basisClass || "Class"} goes down`} d={d} />}

        <span className={`${label} self-start pt-1`}>Time range</span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <TimeSelect label="Time range start" blank="Earliest time" value={draft.startIndex} onChange={changeStart} rows={sheet.rows} className={control} />
          <TimeSelect label="Time range end" blank="Latest time" value={draft.endIndex} onChange={(endIndex) => set({ endIndex })} rows={sheet.rows} from={startFrom} className={control} />
        </div>
        <span aria-hidden="true" />

        {adjust ? null : (
          <>
            <label htmlFor={`${id}-target`} className={label}>Apply edits to</label>
            <ClassSelect id={`${id}-target`} value={draft.targetClass} onChange={(targetClass) => set({ targetClass })} options={options} className={control} />
            <SignBadge sign="+" label={`${draft.targetClass || "Apply edits to"} goes up`} d={d} />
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
          onChange={(event) => set({ percentage: event.target.value })}
          className={control}
        />
        <span className={`text-center text-xs font-semibold ${theme.text}`} aria-hidden="true">%</span>
      </div>
      <p className={`mt-2 text-[11px] italic ${theme.textSub}`} aria-live="polite">{message || note}</p>
      <div className="mt-2 flex items-center gap-3">
        <button
          type="submit"
          disabled={!complete}
          className="rounded bg-blue-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Apply edits
        </button>
        {dirty ? (
          <button
            type="button"
            onClick={clearDraft}
            className="text-xs font-semibold text-blue-500 hover:underline"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

export default AllFlowClassEditPanel;
