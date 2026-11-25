import { CLASS_SHEET_ROW_BOX, classPreviewHeaders, classPreviewRow } from "../lib/allFlowClassView.js";

function signedCount(delta) {
  return delta > 0 ? `+${delta}` : `−${-delta}`;
}

function PreviewCount({ before, after, delta, d }) {
  if (after === "" || after == null) return "";
  if (!delta) return String(after);
  const muted = d ? "text-slate-500" : "text-slate-400";
  const deltaTone = delta > 0
    ? (d ? "text-emerald-300" : "text-emerald-600")
    : (d ? "text-rose-300" : "text-rose-600");
  return (
    <span className="inline-flex h-full items-center justify-center gap-0.5 overflow-hidden whitespace-nowrap text-[10px]">
      <span className={muted}>{before}</span>
      <span className={`font-bold ${deltaTone}`}>{signedCount(delta)}</span>
      <span className={muted}>=</span>
      <span className="font-bold">{after}</span>
    </span>
  );
}

function isPreviewChange(value) {
  return Boolean(value) && typeof value === "object" && "after" in value;
}

/**
 * Live Edit panel preview of the unapplied draft. No TIME column — the sheet already
 * has that. Header and body rows use the same row box as the class sheet so each
 * interval lines up with Algorithm Counts. The sheet owns vertical scroll.
 */
export function AllFlowClassPreview({ sheet, preview, scrollRef, d, theme }) {
  if (!preview || !sheet) return null;
  const headers = classPreviewHeaders(preview);
  const border = d ? "border-[#1e3052]" : "border-slate-300";
  const head = d ? "bg-[#12203a] text-slate-100" : "bg-slate-200 text-slate-800";
  const fill = d ? "bg-[#132536]" : "bg-sky-50";
  const line = `border-b border-r ${border}`;
  const groupHead = `px-0.5 ${CLASS_SHEET_ROW_BOX} text-center text-[9px] font-semibold uppercase tracking-wider ${head}`;
  return (
    <section
      aria-label="Edit panel"
      className={`flex min-h-0 w-[18rem] shrink-0 flex-col border-r ${border} ${fill}`}
    >
      <div
        ref={scrollRef}
        data-testid="edit-preview-scroll"
        className="min-h-0 flex-1 overflow-y-hidden overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <table className={`w-full table-fixed border-separate border-spacing-0 border-l border-t text-[11px] ${border} ${theme.text}`}>
          <thead className="sticky top-0 z-10">
            {sheet.meta.map((entry) => (
              <tr key={entry[0]}>
                <td className={`${line} px-1.5 ${CLASS_SHEET_ROW_BOX} text-left text-[11px] ${d ? "bg-[#0b1730]" : "bg-white"}`} colSpan={headers.length}>
                  <span className="invisible whitespace-nowrap">{entry[1]}</span>
                </td>
              </tr>
            ))}
            <tr>
              <td colSpan={headers.length} className={`${line} ${groupHead}`}>
                <span className="inline-flex h-full items-center justify-center gap-1.5 overflow-hidden whitespace-nowrap">
                  Edit panel
                  <span
                    className={`rounded px-1 text-[9px] font-bold normal-case tracking-normal ${
                      d ? "bg-amber-400/25 text-amber-100" : "bg-yellow-200 text-yellow-950"
                    }`}
                  >
                    {preview.percentLabel}
                  </span>
                </span>
              </td>
            </tr>
            <tr>
              {headers.map((label) => (
                <th key={label} className={`${line} px-0.5 ${CLASS_SHEET_ROW_BOX} overflow-hidden text-center text-[10px] font-bold ${head}`}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, rowIndex) => (
              <tr key={`${row.interval}|${rowIndex}`}>
                {classPreviewRow(preview, rowIndex).map((value, index) => (
                  <td
                    key={headers[index]}
                    aria-label={`${row.interval} Edit panel ${headers[index]}`}
                    className={`${line} px-1 ${CLASS_SHEET_ROW_BOX} overflow-hidden text-center text-[11px] tabular-nums`}
                  >
                    {isPreviewChange(value)
                      ? <PreviewCount before={value.before} after={value.after} delta={value.delta} d={d} />
                      : value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default AllFlowClassPreview;
