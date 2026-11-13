import { useEffect, useRef, useState } from "react";
import { allFlowEditKey } from "../lib/allFlowEditCache.js";
import { sanitizeDigitsInput } from "../lib/textChars.js";
import { editedTone, lockedTone } from "./AllFlowSheetLegend.jsx";

function cellKey(sheet, rowIndex, colIndex) {
  const ref = sheet.columns[colIndex]?.ref;
  return ref ? allFlowEditKey({ ...ref, interval: sheet.rows[rowIndex].interval }) : "";
}

function moveFocus(table, rowIndex, colIndex) {
  const next = table?.querySelector(`[data-cell="${rowIndex}:${colIndex}"]`);
  if (next) {
    next.focus();
    next.select?.();
  }
}

function EditableCell({ value, edited, label, cellId, onCommit, onMove, d }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText(String(value));
  }, [value]);

  const commit = () => {
    if (text.trim() === String(value)) return;
    if (onCommit(text) === false) setText(String(value));
  };

  const tone = edited
    ? editedTone(d)
    : (d ? "bg-transparent text-slate-100" : "bg-transparent text-slate-900");

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      data-cell={cellId}
      aria-label={label}
      value={text}
      onChange={(event) => setText(sanitizeDigitsInput(event.target.value))}
      onBlur={commit}
      onFocus={(event) => event.target.select()}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === "ArrowDown") {
          event.preventDefault();
          commit();
          onMove(1);
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          commit();
          onMove(-1);
        } else if (event.key === "Escape") {
          setText(String(value));
          event.currentTarget.blur();
        }
      }}
      className={`h-full w-full min-w-0 px-1 py-1 text-right text-[11px] outline-none focus:ring-2 focus:ring-inset focus:ring-blue-500 ${tone}`}
    />
  );
}

/**
 * One sheet in a spreadsheet look: row numbers, the template header rows, then
 * the counts. Computed cells (Total, Totals sheet of a class study) are text.
 */
export function AllFlowSheetGrid({ sheet, draft, onCommit, d }) {
  const tableRef = useRef(null);
  if (!sheet) return null;
  const border = d ? "border-[#1e3052]" : "border-slate-300";
  const gutter = d ? "bg-[#0b1730] text-slate-400" : "bg-slate-100 text-slate-500";
  const head = d ? "bg-[#12203a] text-slate-100" : "bg-slate-200 text-slate-800";
  const plain = d ? "text-slate-100" : "text-slate-900";
  const muted = lockedTone(d);
  const width = 1 + sheet.columns.length + (sheet.rowTotalHeader ? 1 : 0);
  const metaCount = sheet.meta.length;
  const headerRow = metaCount + 1;
  const cellCls = `border px-1 py-1 text-right text-[11px] tabular-nums ${border}`;

  return (
    <div className="min-h-0 min-w-0 w-full flex-1 overflow-x-hidden overflow-y-auto" data-testid="sheet-scroll">
      <table className={`w-full table-fixed border-collapse text-[11px] ${plain}`} data-testid="sheet-grid" ref={tableRef}>
        <colgroup>
          <col className="w-8" />
          <col className="w-[7.5rem]" />
          {sheet.columns.map((column) => (
            <col key={column.label} />
          ))}
          {sheet.rowTotalHeader ? <col className="w-12" /> : null}
        </colgroup>
        <thead className={`sticky top-0 z-10 ${d ? "bg-[#0b1730]" : "bg-slate-100"}`} data-testid="sheet-head">
          {sheet.meta.map((entry, index) => (
            <tr key={entry[0]}>
              <td className={`border ${border} ${gutter} px-1 py-1 text-center text-[10px]`}>{index + 1}</td>
              <td className={`border px-1.5 py-1 text-left text-[11px] font-semibold ${border} ${d ? "bg-[#0b1730]" : "bg-white"}`}>{entry[0]}</td>
              <td className={`border px-1.5 py-1 text-left text-[11px] ${border} ${d ? "bg-[#0b1730]" : "bg-white"}`} colSpan={Math.max(1, width - 1)}>{entry[1]}</td>
            </tr>
          ))}
          <tr data-testid="sheet-col-head">
            <td className={`border ${border} ${gutter} px-1 py-1 text-center text-[10px]`}>{headerRow}</td>
            <td className={`border px-1.5 py-1 text-left text-[11px] font-bold ${border} ${head}`}>{sheet.timeHeader}</td>
            {sheet.columns.map((column) => (
              <td key={column.label} className={`border px-0.5 py-1 text-center text-[10px] font-bold leading-tight ${border} ${head}`}>
                {column.label}
              </td>
            ))}
            {sheet.rowTotalHeader ? (
              <td className={`border px-1 py-1 text-center text-[10px] font-bold ${border} ${head}`}>{sheet.rowTotalHeader}</td>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((row, rowIndex) => (
            <tr key={`${row.interval}|${rowIndex}`}>
              <td className={`border ${border} ${gutter} px-1 py-1 text-center text-[10px]`}>{headerRow + rowIndex + 1}</td>
              <td className={`border px-1 py-1 text-left text-[11px] whitespace-nowrap overflow-hidden text-ellipsis ${border}`}>{row.interval}</td>
              {sheet.columns.map((column, colIndex) => {
                const editable = column.editable && row.editable;
                const value = row.values[colIndex];
                if (!editable) {
                  return <td key={column.label} className={`${cellCls} ${muted}`}>{value}</td>;
                }
                const key = cellKey(sheet, rowIndex, colIndex);
                return (
                  <td key={column.label} className={`border p-0 ${border} overflow-hidden`}>
                    <EditableCell
                      value={value}
                      edited={Boolean(draft && Object.prototype.hasOwnProperty.call(draft, key))}
                      label={`${row.interval} ${column.label}`}
                      cellId={`${rowIndex}:${colIndex}`}
                      onCommit={(raw) => onCommit(sheet, rowIndex, colIndex, raw)}
                      onMove={(step) => moveFocus(tableRef.current, rowIndex + step, colIndex)}
                      d={d}
                    />
                  </td>
                );
              })}
              {sheet.rowTotalHeader ? (
                <td className={`${cellCls} ${muted} font-semibold`}>{row.rowTotal}</td>
              ) : null}
            </tr>
          ))}
          {sheet.summary ? (
            <tr>
              <td className={`border ${border} ${gutter} px-1 py-1 text-center text-[10px]`}>
                {headerRow + sheet.rows.length + 1}
              </td>
              <td className={`border px-1.5 py-1 text-left text-[11px] font-bold ${border} ${head}`}>Total</td>
              {sheet.summary.map((value, index) => (
                <td key={sheet.columns[index].label} className={`${cellCls} font-bold ${head}`}>{value}</td>
              ))}
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export default AllFlowSheetGrid;
