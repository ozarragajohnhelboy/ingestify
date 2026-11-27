import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { ALG_REPORT_COLUMN_GROUPS, algColumnRange, algEditingColumnFilters, algToggleColumnKey } from "../lib/algReportColumns.js";
import { algGroupStyle } from "../lib/algReportGroupStyles.js";

function FhwaInput({ value, onChange, ...props }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return <input {...props} type="number" min={1} max={13} step={1} value={draft}
    onChange={(event) => {
      setDraft(event.target.value);
      const number = event.target.valueAsNumber;
      if (Number.isInteger(number) && number >= 1 && number <= 13) onChange(`FHWA${number}`);
    }}
    onBlur={() => {
      const number = Number(draft);
      if (draft !== "" && Number.isInteger(number)) {
        const clamped = Math.min(13, Math.max(1, number));
        setDraft(String(clamped));
        onChange(`FHWA${clamped}`);
      } else setDraft(String(value));
    }}
  />;
}

/** Border and input colors shared by the ALG side panels (Columns panel, Editing Panel). */
export function algPanelColors(d) {
  return {
    border: d ? "border-[#2b4b76]" : "border-[#c5d0de]",
    input: d ? "bg-[#081423] text-slate-100" : "bg-[#f4f7fb] text-slate-800",
  };
}

/**
 * Controls presentation only; review, totals and saved data use the complete report.
 * While `editing` (a class edit is being previewed) the eyes show and change what the preview displays.
 */
export default function AlgColumnsPanel({ filters, onChange, keysByGroup, kind, editing = false, d, theme }) {
  const { border, input } = algPanelColors(d);
  const shownFilters = editing ? algEditingColumnFilters(filters) : filters;
  const visibleKey = editing ? "editVisible" : "visible";
  return (
    <section aria-label={`${kind} columns panel`} className={`w-full max-w-[29rem] rounded-xl border p-2 ${border} ${theme.cardInner}`}>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <h3 className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>Columns panel</h3>
        <button type="button" onClick={() => onChange({})} className="text-xs font-semibold text-blue-500 hover:underline">Reset columns</button>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {ALG_REPORT_COLUMN_GROUPS.map(({ id, label }) => {
          const filter = shownFilters[id] || {};
          const keys = keysByGroup[id] || [];
          const directionsVisible = keys.some((key) => !filter.hiddenKeys?.includes(key));
          const visible = filter.visible !== false && (kind === "Class" || !keys.length || directionsVisible);
          const Icon = visible ? Eye : EyeOff;
          return (
            // The colored left rule matches the category's color in the report table.
            <div key={id} className={`min-w-0 rounded-lg border p-1.5 ${border} ${algGroupStyle(id, d).start}`}>
              <button
                type="button"
                aria-label={`${label} columns`}
                aria-pressed={visible}
                title={`${visible ? "Hide" : "Show"} ${label}`}
                onClick={() => onChange((current) => ({
                  ...current,
                  [id]: {
                    ...current[id],
                    [visibleKey]: !visible,
                    ...(kind === "Volume" && !visible ? { hiddenKeys: [] } : {}),
                  },
                }))}
                className={`mb-1 flex w-full items-center justify-between gap-2 rounded text-left text-xs font-semibold ${visible ? theme.text : theme.textMuted}`}
              >
                {label}<Icon size={17} className="shrink-0" aria-hidden="true" />
              </button>
              {kind === "Class" ? (
                <div className="grid grid-cols-2 gap-2">
                  {["from", "to"].map((edge) => {
                    const value = keys.includes(filter[edge]) ? filter[edge] : keys[edge === "from" ? 0 : keys.length - 1];
                    const caption = `FHWA ${edge}`;
                    const change = (next) => onChange((current) => algColumnRange(current, id, keys, edge, next));
                    return (
                      <label key={edge} className={`flex min-w-0 flex-col gap-1 text-[11px] ${theme.textSub}`}>
                        {caption}
                        <FhwaInput
                          aria-label={`${label} ${caption}`}
                          value={Number((value || "FHWA1").replace("FHWA", ""))}
                          disabled={!visible}
                          onChange={change}
                          className={`w-full rounded border px-2 py-1 text-xs disabled:opacity-50 ${border} ${input}`}
                        />
                      </label>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {keys.map((key) => {
                    const directionVisible = visible && !filter.hiddenKeys?.includes(key);
                    const DirectionIcon = directionVisible ? Eye : EyeOff;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-label={`${label} ${key} visibility`}
                        aria-pressed={directionVisible}
                        title={`${directionVisible ? "Hide" : "Show"} ${key}`}
                        disabled={!visible}
                        onClick={() => onChange((current) => algToggleColumnKey(current, id, key))}
                        className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${border} ${directionVisible ? theme.text : theme.textMuted}`}
                      >
                        {key}<DirectionIcon size={14} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
