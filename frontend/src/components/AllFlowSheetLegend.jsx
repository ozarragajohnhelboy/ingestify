/** Cell colors of the spreadsheet. The grid and the legend read the same tones. */
export function editedTone(d) {
  return d ? "bg-amber-400/20 text-amber-100" : "bg-amber-100 text-amber-900";
}

export function lockedTone(d) {
  return d ? "bg-slate-500/20 text-slate-400" : "bg-slate-200 text-slate-500";
}

function Swatch({ tone, border, label, testId }) {
  return (
    <span className="inline-flex items-center gap-1.5" data-testid={testId}>
      <span className={`inline-block h-3.5 w-5 rounded-sm border ${border} ${tone}`} aria-hidden />
      <span>{label}</span>
    </span>
  );
}

/** What the cell colors mean on the sheet. */
export function AllFlowSheetLegend({ d, theme }) {
  const border = d ? "border-[#1e3052]" : "border-slate-300";
  return (
    <div
      className={`flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 px-4 pb-2 text-[11px] ${theme.textSub}`}
      aria-label="Legend"
      role="group"
    >
      <span className="font-semibold">Legend</span>
      <Swatch testId="legend-edited" tone={editedTone(d)} border={border} label="Edited" />
      <Swatch
        testId="legend-editable"
        tone={d ? "bg-transparent" : "bg-white"}
        border={border}
        label="Editable, not changed"
      />
      <Swatch
        testId="legend-locked"
        tone={lockedTone(d)}
        border={border}
        label="Calculated, cannot be edited"
      />
    </div>
  );
}

export default AllFlowSheetLegend;
