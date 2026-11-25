import { useEffect, useRef, useState } from "react";
import { CLASS_SHEET_ROW_BOX } from "../lib/allFlowClassView.js";
import { allFlowEditKey } from "../lib/allFlowEditCache.js";
import { sanitizeDigitsInput } from "../lib/textChars.js";
import { editedTone, lockedTone } from "./AllFlowSheetLegend.jsx";

function cellKey(sheet, rowIndex, colIndex) {
  const ref = sheet.columns[colIndex]?.ref;
  return ref ? allFlowEditKey({ ...ref, interval: sheet.rows[rowIndex].interval }) : "";
}

function columnId(column) {
  return column.group ? `${column.group}:${column.label}` : column.label;
}

/** Width of one count column on a class sheet; wide sheets scroll sideways instead of squeezing. */
const COLUMN_REM = 3.25;

function cellLabel(row, column) {
  if (column.group && column.group !== "algorithm") return `${row.interval} ${column.groupLabel} ${column.label}`;
  return `${row.interval} ${column.label}`;
}

function headerGroups(columns) {
  if (!columns.some((column) => column.group)) return null;
  const groups = [];
  for (const column of columns) {
    const last = groups[groups.length - 1];
    if (last && last.id === column.group) last.count += 1;
    else groups.push({ id: column.group, label: column.groupLabel || "", count: 1 });
  }
  return groups;
}

/** One thicker right edge between column groups, not on every FHWA column. */
function isGroupSplit(columns, index, hasTotal) {
  const column = columns[index];
  if (!column?.group) return false;
  const next = columns[index + 1];
  return next ? next.group !== column.group : Boolean(hasTotal);
}

function gridLine(border, split, splitColor) {
  return split
    ? `border-b ${border} border-r-2 ${splitColor}`
    : `border-b border-r ${border}`;
}

function moveFocus(table, rowIndex, colIndex) {
  const next = table?.querySelector(`[data-cell="${rowIndex}:${colIndex}"]`);
  if (next) {
    next.focus();
    next.select?.();
  }
}

function EditableCell({ value, edited, label, cellId, onCommit, onMove, align, d }) {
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
      className={`h-full w-full min-w-0 px-1 py-1 ${align} text-[11px] outline-none focus:ring-2 focus:ring-inset focus:ring-blue-500 ${tone}`}
    />
  );
}

/**
 * One sheet in a spreadsheet look: row numbers, the template header rows, then
 * the counts. Computed cells (Total, Totals sheet of a class study) are text.
 */
export function AllFlowSheetGrid({ sheet, draft, onCommit, scrollRef, onScroll, d }) {
  const tableRef = useRef(null);
  if (!sheet) return null;
  const border = d ? "border-[#1e3052]" : "border-slate-300";
  const gutter = d ? "bg-[#0b1730] text-slate-400" : "bg-slate-100 text-slate-500";
  const head = d ? "bg-[#12203a] text-slate-100" : "bg-slate-200 text-slate-800";
  const plain = d ? "text-slate-100" : "text-slate-900";
  const muted = lockedTone(d);
  const width = 1 + sheet.columns.length + (sheet.rowTotalHeader ? 1 : 0);
  const metaCount = sheet.meta.length;
  const groups = headerGroups(sheet.columns);
  const headerRows = groups ? 2 : 1;
  const headerRow = metaCount + headerRows;
  const hasTotal = Boolean(sheet.rowTotalHeader);
  // Class sheets center the counts so 13 narrow FHWA columns stay readable.
  const align = sheet.kind === "atr-class-direction" ? "text-center" : "text-right";
  // Separate borders keep the sticky header solid; collapsed borders let scrolled rows show through.
  const splitColor = d ? "border-r-slate-400" : "border-r-slate-500";
  const line = gridLine(border, false);
  const frozen = "sticky left-0 z-[1]";
  const frozenTime = `sticky left-8 z-[1] ${d ? "bg-[#0b1730]" : "bg-white"}`;
  const wide = sheet.kind === "atr-class-direction";
  const rowBox = wide ? CLASS_SHEET_ROW_BOX : "py-1";
  const cellCls = `${line} px-1 ${rowBox} ${align} text-[11px] tabular-nums`;
  const groupHead = `px-0.5 ${rowBox} text-center text-[9px] font-semibold uppercase tracking-wider ${head}`;
  const edge = (index) => gridLine(border, isGroupSplit(sheet.columns, index, hasTotal), splitColor);
  const tableStyle = wide
    ? { width: `${2 + 7.5 + sheet.columns.length * COLUMN_REM + (hasTotal ? 3 : 0)}rem`, minWidth: "100%" }
    : undefined;

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className={`relative z-0 min-h-0 min-w-0 w-full flex-1 overflow-y-auto ${wide ? "overflow-x-auto" : "overflow-x-hidden"}`}
      data-testid="sheet-scroll"
    >
      <table
        className={`${wide ? "" : "w-full"} table-fixed border-separate border-spacing-0 border-l border-t text-[11px] ${border} ${plain}`}
        style={tableStyle}
        data-testid="sheet-grid"
        ref={tableRef}
      >
        <colgroup>
          <col className="w-8" />
          <col className="w-[7.5rem]" />
          {sheet.columns.map((column) => (
            <col key={columnId(column)} style={wide ? { width: `${COLUMN_REM}rem` } : undefined} />
          ))}
          {sheet.rowTotalHeader ? <col className="w-12" /> : null}
        </colgroup>
        <thead className="sticky top-0 z-20" data-testid="sheet-head">
          {sheet.meta.map((entry, index) => (
            <tr key={entry[0]}>
              <td className={`${line} ${frozen} ${gutter} px-1 ${rowBox} text-center text-[10px]`}>{index + 1}</td>
              <td className={`${line} ${frozenTime} px-1.5 ${rowBox} text-left text-[11px] font-semibold`}>{entry[0]}</td>
              <td className={`${line} px-1.5 ${rowBox} text-left text-[11px] ${d ? "bg-[#0b1730]" : "bg-white"}`} colSpan={Math.max(1, width - 1)}>{entry[1]}</td>
            </tr>
          ))}
          {groups ? (
            <tr data-testid="sheet-group-head">
              <td className={`${line} ${frozen} ${gutter} px-1 ${rowBox} text-center text-[10px]`}>{metaCount + 1}</td>
              <td className={`${line} sticky left-8 z-[1] px-1.5 ${rowBox} ${head}`} />
              {groups.map((group, index) => (
                <td
                  key={group.id}
                  colSpan={group.count}
                  className={`${gridLine(border, index < groups.length - 1 || hasTotal, splitColor)} ${groupHead}`}
                >
                  {group.label}
                </td>
              ))}
              {sheet.rowTotalHeader ? <td className={`${line} px-1 ${rowBox} ${head}`} /> : null}
            </tr>
          ) : null}
          <tr data-testid="sheet-col-head">
            <td className={`${line} ${frozen} ${gutter} px-1 ${rowBox} text-center text-[10px]`}>{headerRow}</td>
            <td className={`${line} sticky left-8 z-[1] px-1.5 ${rowBox} text-left text-[11px] font-bold ${head}`}>{sheet.timeHeader}</td>
            {sheet.columns.map((column, index) => (
              <td key={columnId(column)} className={`${edge(index)} px-0.5 ${rowBox} text-center text-[10px] font-bold ${wide ? "" : "leading-tight"} ${head}`}>
                {column.label}
              </td>
            ))}
            {sheet.rowTotalHeader ? (
              <td className={`${line} px-1 ${rowBox} text-center text-[10px] font-bold ${head}`}>{sheet.rowTotalHeader}</td>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((row, rowIndex) => (
            <tr key={`${row.interval}|${rowIndex}`}>
              <td className={`${line} ${frozen} ${gutter} px-1 ${rowBox} text-center text-[10px]`}>{headerRow + rowIndex + 1}</td>
              <td className={`${line} ${frozenTime} px-1 ${rowBox} text-left text-[11px] whitespace-nowrap overflow-hidden text-ellipsis`}>{row.interval}</td>
              {sheet.columns.map((column, colIndex) => {
                const editable = column.editable && row.editable;
                const value = row.values[colIndex];
                const label = cellLabel(row, column);
                if (!editable) {
                  const tone = column.group ? plain : muted;
                  return <td key={columnId(column)} aria-label={label} className={`${edge(colIndex)} px-1 ${rowBox} ${align} text-[11px] tabular-nums ${tone}`}>{value}</td>;
                }
                const key = cellKey(sheet, rowIndex, colIndex);
                return (
                  <td key={columnId(column)} className={`${edge(colIndex)} p-0 overflow-hidden ${wide ? "h-7" : ""}`}>
                    <EditableCell
                      value={value}
                      edited={Boolean(draft && Object.prototype.hasOwnProperty.call(draft, key))}
                      label={label}
                      cellId={`${rowIndex}:${colIndex}`}
                      onCommit={(raw) => onCommit(sheet, rowIndex, colIndex, raw)}
                      onMove={(step) => moveFocus(tableRef.current, rowIndex + step, colIndex)}
                      align={align}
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
              <td className={`${line} ${frozen} ${gutter} px-1 ${rowBox} text-center text-[10px]`}>
                {headerRow + sheet.rows.length + 1}
              </td>
              <td className={`${line} sticky left-8 z-[1] px-1.5 ${rowBox} text-left text-[11px] font-bold ${head}`}>Total</td>
              {sheet.summary.map((value, index) => (
                <td key={sheet.columns[index].label} className={`${edge(index)} px-1 ${rowBox} ${align} text-[11px] tabular-nums font-bold ${head}`}>{value}</td>
              ))}
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export default AllFlowSheetGrid;
