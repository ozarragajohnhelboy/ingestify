import { useEffect, useId, useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
import {
  ALG_CLASS_KEYS,
  algClassDecisionKey,
  algClassDisplayCount,
  algClassSections,
} from "../lib/algClassReportData.js";
import { algDifference, algPercentage, hasManualCount } from "../lib/algReportBatch.js";
import {
  ALG_CLASS_ADJUST_FORMULA,
  algClassDirectionOptions,
  algClassDraftIsAdjust,
  algClassDraftPercentage,
  algClassDraftPreviews,
  algClassEditCoversMovement,
  algClassEditPreview,
  algClassRowInRange,
} from "../lib/algClassPercentageEdit.js";
import AlgReviewAllButtons from "./AlgReviewAllButtons.jsx";
import AlgManualCountsCheckbox from "./AlgManualCountsCheckbox.jsx";
import AlgColumnsPanel, { algPanelColors } from "./AlgColumnsPanel.jsx";
import { algGroupStart, algGroupStyle, algPreviewStart } from "../lib/algReportGroupStyles.js";
import { ALG_REPORT_COLUMN_GROUPS, algEditingColumnFilters, algVisibleColumnKeys } from "../lib/algReportColumns.js";

const CLASS_KEYS_BY_GROUP = Object.fromEntries(ALG_REPORT_COLUMN_GROUPS.map(({ id }) => [id, ALG_CLASS_KEYS]));

function cellText(value) {
  if (value === "" || value == null) return "";
  return typeof value === "number" ? value.toLocaleString() : value;
}

function decisionButtonClass(active, tone, d) {
  if (active) return tone === "accept" ? "border-emerald-600 bg-emerald-600 text-white" : "border-rose-600 bg-rose-600 text-white";
  if (tone === "accept") {
    return d
      ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
      : "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100";
  }
  return d
    ? "border-rose-500/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
    : "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100";
}

function DecisionButtons({ row, decision, onDecide, readOnly, d }) {
  if (!hasManualCount(row.manualCounts)) return null;
  const buttons = [
    { id: "accepted", tone: "accept", idle: "Use manual counts", done: "Manual counts used" },
    { id: "rejected", tone: "reject", idle: "Leave as is", done: "Left as is" },
  ];
  return (
    <div className="flex items-center justify-center gap-0.5">
      {buttons.map((button) => (
        <button
          key={button.id}
          type="button"
          disabled={readOnly}
          aria-label={`${button.idle} for ${row.dateTime}`}
          aria-pressed={decision === button.id}
          onClick={() => onDecide(row, button.id)}
          className={`rounded border px-1 py-0.5 text-[8px] font-semibold leading-tight transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${decisionButtonClass(decision === button.id, button.tone, d)}`}
        >
          {decision === button.id ? button.done : button.idle}
        </button>
      ))}
    </div>
  );
}

export function previewTone(d) {
  return d ? "bg-sky-500/10" : "bg-sky-50";
}

/** Edited class names and cells. Stronger than the yellow of a row that still needs a review decision. */
export function editedTone(d) {
  return d ? "bg-amber-400/30 text-amber-100" : "bg-yellow-200 text-yellow-950";
}

/** The classes the applied edits of one row (time) changed. */
function rowEditedClassKeys(row) {
  return new Set((row.appliedClassEdits || []).flatMap((edit) => [edit.basis_class, edit.target_class].filter(Boolean)));
}

function ClassHeader({ border, theme, columns, editedClassKeys, preview, d }) {
  const group = `border-b border-r ${border} px-1 py-1 text-center text-[9px] font-semibold uppercase tracking-wider ${theme.textMuted}`;
  const previewSub = `min-w-[3.75rem] border-b border-r ${border} px-1 py-0.5 text-center text-[8px] font-semibold ${previewTone(d)}`;
  return (
    <thead className={`sticky top-0 z-10 ${theme.cardInner}`}>
      <tr>
        <th rowSpan={2} className={`sticky left-0 z-20 min-w-[6.5rem] ${theme.cardInner} ${group}`}>TIME</th>
        {ALG_REPORT_COLUMN_GROUPS.filter(({ id }) => columns[id].length).map(({ id, label }) => (
          <th
            key={id}
            colSpan={columns[id].length}
            className={`border-r ${border} px-1 py-1 text-center text-[9px] font-bold uppercase tracking-wider ${algGroupStyle(id, d).band} ${algGroupStyle(id, d).start}`}
          >
            {label}
          </th>
        ))}
        {preview ? (
          <th colSpan={preview.adjust ? 2 : 3} aria-label="Edit panel" className={`${group} ${previewTone(d)} ${algPreviewStart(d)}`}>
            <span className="inline-flex items-center gap-1.5">
              Edit panel
              <span
                title={preview.adjust ? "Percentage the class changes by" : "Percentage being moved"}
                className={`rounded px-1 text-[9px] font-bold normal-case tracking-normal ${d ? "bg-amber-400/25 text-amber-100" : "bg-yellow-200 text-yellow-950"}`}
              >
                {preview.percentLabel}
              </span>
            </span>
          </th>
        ) : (
          <th rowSpan={2} className={`sticky right-0 z-20 min-w-[10rem] ${theme.cardInner} border-b border-l ${border} px-1 py-1 text-center text-[9px] font-semibold uppercase tracking-wider ${theme.textMuted}`}>Action</th>
        )}
      </tr>
      <tr>
        {ALG_REPORT_COLUMN_GROUPS.flatMap(({ id, label }) => columns[id].map((classKey, position) => (
          <th
            key={`${id}-${classKey}`}
            title={`${label} ${classKey}`}
            className={`min-w-[2.4rem] border-b border-r ${border} px-0.5 py-0.5 text-center text-[8px] font-semibold ${
              id === "algorithm" && editedClassKeys.has(classKey)
                ? editedTone(d)
                : algGroupStyle(id, d).sub
            } ${algGroupStart(id, position, d)}`}
          >
            {classKey}
          </th>
        )))}
        {preview?.adjust ? (
          <>
            <th
              title={`${preview.basisClass || "Class"} after the edit: Algorithm Counts plus or minus the counts changed`}
              className={`${previewSub} ${theme.textMuted} ${algPreviewStart(d)}`}
            >
              {preview.basisClass || "---"}
            </th>
            <th
              title={`${preview.percentLabel} of ${preview.basisClass || "the class"}, rounded to the nearest whole count`}
              className={`${previewSub} ${theme.textMuted}`}
            >
              Counts changed
            </th>
          </>
        ) : preview ? (
          <>
            <th
              title={`${preview.basisClass || "Class"} after the edit: Algorithm Counts minus the counts moved`}
              className={`${previewSub} ${d ? "text-rose-300" : "text-rose-700"} ${algPreviewStart(d)}`}
            >
              {preview.basisClass || "---"} −
            </th>
            <th
              title={`${preview.targetClass || "Apply edits to"} after the edit: Algorithm Counts plus the counts moved`}
              className={`${previewSub} ${d ? "text-emerald-300" : "text-emerald-700"}`}
            >
              {preview.targetClass || "---"} +
            </th>
            <th
              title={`${preview.percentLabel} of ${preview.basisClass || "the class"}, rounded to the nearest whole count`}
              className={`${previewSub} ${theme.textMuted}`}
            >
              Counts moved
            </th>
          </>
        ) : null}
      </tr>
    </thead>
  );
}

function classManualHover(manualValue, algorithmValue) {
  const difference = algDifference(manualValue, algorithmValue);
  if (difference === "") return "";
  const percent = algPercentage(manualValue, algorithmValue);
  return percent === "" ? `Difference ${difference}` : `Difference ${difference} · Percentage ${percent}`;
}

function pendingRowClass(pending, d) {
  if (!pending) return "";
  return d ? "bg-amber-300/15" : "bg-yellow-100";
}

export function signedCount(delta) {
  return delta > 0 ? `+${cellText(delta)}` : `−${cellText(-delta)}`;
}

/** A count the draft edit changes, written as a sum: old count (muted), the change, then the new count (e.g. 81 −8 = 73). */
export function ChangedCount({ before, after, delta, d }) {
  if (after === "" || after == null) return "";
  if (!delta) return cellText(after);
  const muted = d ? "text-slate-500" : "text-slate-400";
  const deltaTone = delta > 0
    ? (d ? "text-emerald-300" : "text-emerald-600")
    : (d ? "text-rose-300" : "text-rose-600");
  return (
    <span className="inline-flex items-baseline justify-center gap-1 whitespace-nowrap">
      <span className={muted}>{cellText(before)}</span>
      <span className={`font-bold ${deltaTone}`}>{signedCount(delta)}</span>
      <span className={muted}>=</span>
      <span className="font-bold">{cellText(after)}</span>
    </span>
  );
}

function changeTitle(classKey, before, after, delta) {
  if (!classKey || !delta) return undefined;
  return `${classKey}: ${cellText(before)} ${signedCount(delta)} = ${cellText(after)}`;
}

function PreviewCells({ result, row, preview, cell, d }) {
  const tone = `${cell} ${previewTone(d)}`;
  const start = (index) => (index === 0 ? algPreviewStart(d) : "");
  if (!result) {
    return Array.from({ length: preview.adjust ? 2 : 3 }, (_, index) => <td key={index} className={`${tone} ${start(index)}`} />);
  }
  // `change` is the basis class's signed change ("" until the edit is complete); a Move target gains the opposite.
  const change = typeof result.change === "number" ? result.change : 0;
  const changes = [{ classKey: preview.basisClass, before: row.counts[preview.basisClass], after: result.basis, delta: change }];
  if (!preview.adjust) {
    changes.push({ classKey: preview.targetClass, before: row.counts[preview.targetClass], after: result.target, delta: -change });
  }
  let total = "";
  if (result.change !== "") {
    if (!change) total = "0";
    else total = preview.adjust ? signedCount(change) : cellText(-change);
  }
  return (
    <>
      {changes.map(({ classKey, before, after, delta }, index) => (
        <td key={index} className={`${tone} ${start(index)}`} title={changeTitle(classKey, before, after, delta)}>
          <ChangedCount before={before} after={after} delta={delta} d={d} />
        </td>
      ))}
      <td className={`${tone} font-semibold`}>{total}</td>
    </>
  );
}

function ClassRow({ row, sheetName, decision, onDecide, readOnly, d, theme, border, columns, preview }) {
  const editedClassKeys = rowEditedClassKeys(row);
  const cell = `border-b border-r ${border} px-0.5 py-1 text-center tabular-nums text-[9px]`;
  // While previewing, review decisions are hidden: Apply edits clears them and edits the TRJ counts.
  const pending = !preview && hasManualCount(row.manualCounts) && !decision;
  // Frozen cells need opaque backgrounds so scrolling counts cannot show through.
  const frozenBackground = pending ? (d ? "bg-[#2d3028]" : "bg-yellow-100") : theme.cardInner;
  // Difference and Percentage compare with the Algorithm count as shown, so "Manual counts used" updates them too.
  const shownCount = (classKey) => (preview ? row.counts[classKey] : algClassDisplayCount(row, classKey, decision));
  return (
    <tr className={pendingRowClass(pending, d)}>
      <td className={`sticky left-0 z-[1] ${frozenBackground} whitespace-nowrap border-b border-r ${border} px-1 py-1 text-center font-mono text-[9px]`}>{row.dateTime}</td>
      {columns.algorithm.map((classKey, position) => (
        <td
          key={`alg-${classKey}`}
          className={`${cell} ${editedClassKeys.has(classKey) ? editedTone(d) : algGroupStyle("algorithm", d).cell} ${algGroupStart("algorithm", position, d)}`}
        >
          {cellText(shownCount(classKey))}
        </td>
      ))}
      {columns.manual.map((classKey, position) => (
        <td
          key={`manual-${classKey}`}
          className={`${cell} ${algGroupStyle("manual", d).cell} ${algGroupStart("manual", position, d)}`}
          title={classManualHover(row.manualCounts[classKey], shownCount(classKey))}
        >
          {cellText(row.manualCounts[classKey])}
        </td>
      ))}
      {columns.difference.map((classKey, position) => (
        <td key={`difference-${classKey}`} className={`${cell} ${algGroupStyle("difference", d).cell} ${algGroupStart("difference", position, d)}`}>
          {cellText(algDifference(row.manualCounts[classKey], shownCount(classKey)))}
        </td>
      ))}
      {columns.percentage.map((classKey, position) => (
        <td key={`percentage-${classKey}`} className={`${cell} ${algGroupStyle("percentage", d).cell} ${algGroupStart("percentage", position, d)}`}>
          {algPercentage(row.manualCounts[classKey], shownCount(classKey))}
        </td>
      ))}
      {preview ? (
        <PreviewCells result={preview.rowPreview(sheetName, row)} row={row} preview={preview} cell={cell} d={d} />
      ) : (
        <td className={`sticky right-0 z-[1] ${frozenBackground} border-b border-l ${border} px-0.5 py-0.5`}>
          <DecisionButtons row={row} decision={decision} onDecide={onDecide} readOnly={readOnly} d={d} />
        </td>
      )}
    </tr>
  );
}

function ClassSheetTable({ section, locationId, decisions, onDecide, readOnly, d, theme, border, heightCls, columns, preview }) {
  const { editedClassKeys } = section;
  return (
    <div className={`${heightCls} overflow-auto rounded-lg border ${border}`}>
      <table className={`w-max min-w-full border-separate border-spacing-0 ${theme.text}`}>
        <ClassHeader border={border} theme={theme} columns={columns} editedClassKeys={editedClassKeys} preview={preview} d={d} />
        <tbody>
          {section.rows.map((row) => (
            <ClassRow
              key={row.key}
              row={row}
              sheetName={section.sheetName}
              preview={preview}
              decision={decisions[algClassDecisionKey(locationId, section.sheetName, row.key)]}
              onDecide={(target, next) => onDecide(section.sheetName, target, next)}
              readOnly={readOnly}
              d={d}
              theme={theme}
              columns={columns}
              border={border}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function emptyFilterText(manualOnly, nonZeroOnly, inRange) {
  const kinds = [manualOnly ? "manual counts" : "", nonZeroOnly ? "non-zero counts" : ""].filter(Boolean).join(" and ");
  return `No class rows${kinds ? ` with ${kinds}` : ""} ${inRange ? "in the selected time range" : "to show"}.`;
}

/**
 * Whether any count shown on the row is not 0: the visible Algorithm and Manual Counts columns and the
 * EDIT PANEL. With neither group visible, all its Algorithm Counts are checked.
 */
function rowHasNonZeroCount(row, sheetName, { columns, preview, decision }) {
  const algorithmCount = (classKey) => (preview ? row.counts[classKey] : algClassDisplayCount(row, classKey, decision));
  const algorithmKeys = columns.algorithm.length || columns.manual.length ? columns.algorithm : ALG_CLASS_KEYS;
  const counts = [
    ...algorithmKeys.map(algorithmCount),
    ...columns.manual.map((classKey) => row.manualCounts[classKey]),
  ];
  if (preview) {
    const result = preview.rowPreview(sheetName, row);
    counts.push(row.counts[preview.basisClass], row.counts[preview.targetClass], result?.basis, result?.target);
  }
  return counts.some((count) => Number(count || 0) !== 0);
}

function ClassSections({ sections, location, heightCls, showManualCountsOnly, showNonZeroOnly, showManualCountsFilter, ...tableProps }) {
  const manualOnly = showManualCountsFilter && showManualCountsOnly;
  const nonZeroOnly = showManualCountsFilter && showNonZeroOnly;
  const inRange = tableProps.preview?.inRange;
  const filtering = manualOnly || nonZeroOnly || Boolean(inRange);
  const { columns, preview, decisions } = tableProps;
  const coversSection = tableProps.preview?.coversSection;
  const shownSections = coversSection ? sections.filter(coversSection) : sections;
  const visibleSections = filtering
    ? shownSections.map((section) => ({
      ...section,
      rows: section.rows.filter((row) => (
        (!manualOnly || hasManualCount(row.manualCounts))
        && (!inRange || inRange(row))
        && (!nonZeroOnly || rowHasNonZeroCount(row, section.sheetName, {
          columns,
          preview,
          decision: decisions[algClassDecisionKey(location.location_id, section.sheetName, row.key)],
        }))
      )),
    })).filter((section) => section.rows.length > 0)
    : shownSections;

  if (filtering && !visibleSections.length) {
    return (
      <p className={`py-6 text-center text-sm ${tableProps.theme.textSub}`}>
        {emptyFilterText(manualOnly, nonZeroOnly, inRange)}
      </p>
    );
  }

  return (
    <div className="space-y-5">
      {visibleSections.map((section) => (
        <section key={section.sheetName} aria-label={`${section.sheetName} class report`}>
          <h3 className={`mb-1.5 text-xs font-bold uppercase tracking-wider ${tableProps.theme.text}`}>{section.sheetName}</h3>
          {section.rows.length ? (
            <ClassSheetTable section={section} locationId={location.location_id} heightCls={heightCls} {...tableProps} />
          ) : (
            <p className={`py-6 text-center text-sm ${tableProps.theme.textSub}`}>
              No TIME rows were found in the {section.sheetName} sheet.
            </p>
          )}
        </section>
      ))}
    </div>
  );
}

function MaximizeButton({ label, onClick, d }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
        d
          ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
          : "border-slate-300 text-slate-600 hover:border-slate-400"
      }`}
    >
      {label}
    </button>
  );
}

function rangePhrase(startLabel, endLabel) {
  if (!startLabel && !endLabel) return "";
  if (!endLabel) return `from ${startLabel} onward`;
  if (!startLabel) return `up to ${endLabel}`;
  return startLabel === endLabel ? `at ${startLabel} only` : `from ${startLabel} to ${endLabel}`;
}

function editRangeText(startLabel, endLabel, inDirection) {
  return `Applies ${rangePhrase(startLabel, endLabel) || "to all times"}${inDirection}.`;
}

/** Fixed (non-editable) marker showing whether a class is reduced or increased by the edit. */
export function SignBadge({ sign, label, d }) {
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

const EDIT_MODES = [
  { id: "move", label: "Move", title: "Move part of one class into another class" },
  { id: "adjust", label: "Adjust", title: "Raise or lower one class by a percentage" },
];

function signedPercent(percentage) {
  if (percentage > 0) return `+${percentage}%`;
  if (percentage < 0) return `−${-percentage}%`;
  return "0%";
}

function adjustNote(basisClass, percentage, rangeText) {
  if (percentage === 0) return `0% leaves ${basisClass} unchanged.`;
  const verb = percentage < 0 ? "Lowers" : "Raises";
  return `${verb} ${basisClass} by ${Math.abs(percentage)}%, rounded to the nearest whole count. No other class changes. ${rangeText}`;
}

/**
 * Edits Algorithm Counts for the chosen time range, rounded to the nearest whole count. Two modes:
 * Move takes a percentage (0–100) of one FHWA class and adds it to another;
 * Adjust raises or lowers one class by a signed percentage (any number; it never goes below 0) and changes no other class.
 * When the location has more than one direction, the Direction dropdown can limit the edit to one of them (All by default).
 * `onDraftChange` receives the edit being typed (or null once the panel closes) so the
 * class table can preview it before Apply edits. `appliedEdits` are the location's applied
 * edits of both modes, oldest first; each is listed under the panel and Undo removes the last one.
 */
export function ClassEditingPanel({ sections, onApply, onUndo, onDraftChange, appliedEdits = [], readOnly, d, theme }) {
  const id = useId();
  const [mode, setMode] = useState("move");
  const [pickedDirection, setPickedDirection] = useState("");
  const [basisClass, setBasisClass] = useState("");
  const [targetClass, setTargetClass] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [percentage, setPercentage] = useState("");
  const [undone, setUndone] = useState(false);
  const hasEdits = appliedEdits.length > 0;
  const adjust = mode === "adjust";
  const directions = algClassDirectionOptions(sections);
  const multipleDirections = directions.length > 1;
  // Blank means every direction.
  const direction = multipleDirections && directions.some((option) => option.id === pickedDirection) ? pickedDirection : "";

  useEffect(() => {
    onDraftChange?.({ mode, direction, basisClass, targetClass: adjust ? "" : targetClass, startTime, endTime, percentage });
  }, [onDraftChange, mode, direction, adjust, basisClass, targetClass, startTime, endTime, percentage]);
  useEffect(() => () => onDraftChange?.(null), [onDraftChange]);
  const { border, input } = algPanelColors(d);
  const times = [...new Set(sections.flatMap((section) => section.rows.map((row) => row.key)))].sort();
  const labelByTime = new Map(sections.flatMap((section) => section.rows.map((row) => [row.key, row.dateTime])));
  const timeLabel = (time) => (time ? labelByTime.get(time) || time : "");
  // The end can never be earlier than the chosen start.
  const endTimes = startTime ? times.filter((time) => time >= startTime) : times;
  const numberPercentage = algClassDraftPercentage({ mode, percentage });
  const percentageValid = numberPercentage !== null;
  const bothClasses = Boolean(basisClass && targetClass);
  const sameClass = bothClasses && basisClass === targetClass;
  const classesValid = adjust ? Boolean(basisClass) : bothClasses && !sameClass;
  const valid = !readOnly && classesValid && percentageValid && !(startTime && endTime && startTime > endTime);
  const dirty = Boolean(direction || basisClass || (!adjust && targetClass) || startTime || endTime || percentage !== "");
  // Only worth saying when there is more than one direction.
  const inDirection = (id) => {
    if (id) return ` in ${directions.find((option) => option.id === id)?.label || id}`;
    return multipleDirections ? " in all directions" : "";
  };
  const rangeText = editRangeText(timeLabel(startTime), timeLabel(endTime), inDirection(direction));

  let note;
  if (adjust) {
    if (!basisClass) note = "Pick the class to raise or lower.";
    else if (percentage === "") note = `Enter a percentage: a negative number lowers ${basisClass}, a positive number raises it.`;
    else if (!percentageValid) note = "Enter a number for the percentage.";
    else note = adjustNote(basisClass, numberPercentage, rangeText);
  } else if (!bothClasses) note = "Pick the class to take counts from (−) and the class to add them to (+).";
  else if (sameClass) note = "Pick two different FHWA classes.";
  else if (percentage === "") note = `Enter a percentage from 0 to 100 to move part of ${basisClass} into ${targetClass}.`;
  else if (!percentageValid) note = "The percentage must be from 0 to 100.";
  else note = `Moves ${numberPercentage}% of ${basisClass} into ${targetClass}, rounded to the nearest whole count: ${basisClass} goes down and ${targetClass} goes up by the same number. ${rangeText}`;

  const changeStart = (value) => {
    setStartTime(value);
    if (value && endTime && endTime < value) setEndTime("");
  };

  // The percentage means something different in each mode, so switching clears it (and Apply edits to).
  const changeMode = (next) => {
    if (next === mode) return;
    setMode(next);
    setTargetClass("");
    setPercentage("");
  };

  // Clearing the draft also ends the table's EDIT PANEL preview.
  const clearDraft = () => {
    setBasisClass("");
    setTargetClass("");
    setStartTime("");
    setEndTime("");
    setPercentage("");
  };

  const cancel = () => {
    clearDraft();
    setPickedDirection("");
  };

  // The mode and direction stay after Apply edits so several edits of the same kind can follow each other.
  const apply = (event) => {
    event.preventDefault();
    if (!valid) return;
    onApply({
      direction,
      basisClass,
      targetClass: adjust ? "" : targetClass,
      startTime,
      endTime,
      percentage: numberPercentage,
      formula: adjust ? ALG_CLASS_ADJUST_FORMULA : "+",
    });
    clearDraft();
    setUndone(false);
  };

  const appliedEditText = (edit) => {
    const range = rangePhrase(timeLabel(edit.startTime), timeLabel(edit.endTime));
    const when = `${inDirection(edit.direction)}${range ? `, ${range}` : ""}`;
    if (algClassDraftIsAdjust(edit)) {
      const verb = edit.percentage < 0 ? "Lowered" : "Raised";
      return `${verb} ${edit.basisClass} by ${Math.abs(edit.percentage)}%${when}.`;
    }
    return `Moved ${edit.percentage}% of ${edit.basisClass} into ${edit.targetClass}${when}.`;
  };

  const label = `text-xs font-semibold ${theme.text}`;
  const control = `w-full rounded border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50 ${border} ${input}`;
  const classOptions = [
    <option key="none" value="">---</option>,
    ...ALG_CLASS_KEYS.map((key) => <option key={key} value={key}>{key}</option>),
  ];

  return (
    <form
      onSubmit={apply}
      aria-label="Editing Panel"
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
                disabled={readOnly}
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
          disabled={!hasEdits || readOnly}
          className="text-xs font-semibold text-blue-500 hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50"
        >
          Undo edits
        </button>
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_1.25rem] items-center gap-x-2 gap-y-1.5">
        {multipleDirections ? (
          <>
            <label htmlFor={`${id}-direction`} className={label}>Direction</label>
            <select id={`${id}-direction`} value={direction} onChange={(event) => setPickedDirection(event.target.value)} className={control} disabled={readOnly}>
              <option value="">All</option>
              {directions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
            <span aria-hidden="true" />
          </>
        ) : null}

        <label htmlFor={`${id}-basis`} className={label}>Class</label>
        <select id={`${id}-basis`} value={basisClass} onChange={(event) => setBasisClass(event.target.value)} className={control} disabled={readOnly}>
          {classOptions}
        </select>
        {adjust ? <span aria-hidden="true" /> : <SignBadge sign="-" label={`${basisClass || "Class"} goes down`} d={d} />}

        <span className={`${label} self-start pt-1`}>Time range</span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <select aria-label="Time range start" title="Start time" value={startTime} onChange={(event) => changeStart(event.target.value)} className={control} disabled={readOnly}>
            <option value="">Earliest time</option>
            {times.map((time) => <option key={time} value={time}>{timeLabel(time)}</option>)}
          </select>
          <select aria-label="Time range end" title="End time" value={endTime} onChange={(event) => setEndTime(event.target.value)} className={control} disabled={readOnly}>
            <option value="">Latest time</option>
            {endTimes.map((time) => <option key={time} value={time}>{timeLabel(time)}</option>)}
          </select>
        </div>
        <span aria-hidden="true" />

        {adjust ? null : (
          <>
            <label htmlFor={`${id}-target`} className={label}>Apply edits to</label>
            <select id={`${id}-target`} value={targetClass} onChange={(event) => setTargetClass(event.target.value)} className={control} disabled={readOnly}>
              {classOptions}
            </select>
            <SignBadge sign="+" label={`${targetClass || "Apply edits to"} goes up`} d={d} />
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
          value={percentage}
          onChange={(event) => setPercentage(event.target.value)}
          className={control}
          disabled={readOnly}
        />
        <span className={`text-center text-xs font-semibold ${theme.text}`} aria-hidden="true">%</span>
      </div>
      <p className={`mt-2 text-[11px] italic ${theme.textSub}`} aria-live="polite">{note}</p>
      {hasEdits ? (
        <ul aria-label="Applied edits" className={`mt-1 space-y-0.5 text-[11px] ${d ? "text-emerald-400" : "text-emerald-700"}`}>
          {appliedEdits.map((edit, index) => <li key={index}>{appliedEditText(edit)}</li>)}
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
            onClick={cancel}
            disabled={readOnly}
            className="text-xs font-semibold text-blue-500 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

function ClassToolbar({
  sections,
  readOnly,
  onDecideAll,
  maximizeLabel,
  onMaximize,
  d,
  leading,
  showManualCountsOnly,
  onShowManualCountsOnlyChange,
  showNonZeroOnly,
  onShowNonZeroOnlyChange,
  showManualCountsFilter,
  previewing,
}) {
  const canDecideAll = Boolean(onDecideAll)
    && !readOnly
    && !previewing
    && sections.some((section) => section.rows.some((row) => hasManualCount(row.manualCounts)));
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      {leading}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {showManualCountsFilter ? (
          <>
            <AlgManualCountsCheckbox
              checked={showNonZeroOnly}
              onChange={onShowNonZeroOnlyChange}
              label="Show non-zero counts only"
              d={d}
            />
            <AlgManualCountsCheckbox
              checked={showManualCountsOnly}
              onChange={onShowManualCountsOnlyChange}
              d={d}
            />
          </>
        ) : null}
        {canDecideAll ? (
          <AlgReviewAllButtons
            disabled={readOnly}
            onAcceptAll={() => onDecideAll("accepted")}
            onRejectAll={() => onDecideAll("rejected")}
            d={d}
          />
        ) : null}
        <MaximizeButton label={maximizeLabel} onClick={onMaximize} d={d} />
      </div>
    </div>
  );
}

/**
 * Class tab of the ALG report: one table per Class sheet (movement) of the selected location.
 * While `previewEdit` (the Editing Panel's draft) has a class picked, only Algorithm Counts and
 * an EDIT PANEL group (class −, apply-to +, counts moved) are shown, so the analyst sees the
 * edit before Apply edits. The Columns panel can turn the other groups on during the preview.
 */
export default function AlgClassReport({
  location,
  decisions,
  onDecide,
  onDecideAll,
  readOnly = false,
  showManualCountsFilter = true,
  columnFilters,
  onColumnFiltersChange,
  showColumnsPanel = true,
  previewEdit = null,
  editingPanel = null,
  onMaximizedChange,
  d,
  theme,
  border,
}) {
  const [maximized, setMaximized] = useState(false);
  // The caller hides its own Editing Panel while maximized; this view shows `editingPanel` instead.
  useEffect(() => {
    onMaximizedChange?.(maximized);
  }, [maximized, onMaximizedChange]);
  useEffect(() => () => onMaximizedChange?.(false), [onMaximizedChange]);
  const [showManualCountsOnly, setShowManualCountsOnly] = useState(false);
  const [showNonZeroOnly, setShowNonZeroOnly] = useState(false);
  const [localColumnFilters, setLocalColumnFilters] = useState({});
  const filters = columnFilters ?? localColumnFilters;
  const setFilters = onColumnFiltersChange ?? setLocalColumnFilters;
  const preview = useMemo(() => {
    if (!algClassDraftPreviews(previewEdit)) return null;
    const adjust = algClassDraftIsAdjust(previewEdit);
    const percentage = algClassDraftPercentage(previewEdit);
    const { startTime = "", endTime = "" } = previewEdit;
    let percentLabel = "—%";
    if (percentage !== null) percentLabel = adjust ? signedPercent(percentage) : `${percentage}%`;
    return {
      adjust,
      basisClass: previewEdit.basisClass,
      targetClass: adjust ? "" : previewEdit.targetClass,
      percentLabel,
      rowPreview: algClassEditPreview(location, previewEdit),
      // Only the rows the edit will touch are shown while a time range is chosen.
      inRange: startTime || endTime ? (row) => algClassRowInRange(row, startTime, endTime) : null,
      // Likewise only the direction the edit will touch.
      coversSection: (section) => algClassEditCoversMovement(previewEdit, section.trjMovement),
    };
  }, [location, previewEdit]);
  const shownFilters = preview ? algEditingColumnFilters(filters) : filters;
  const columns = Object.fromEntries(ALG_REPORT_COLUMN_GROUPS.map(({ id }) => [
    id, algVisibleColumnKeys(shownFilters, id, ALG_CLASS_KEYS),
  ]));
  // Each direction highlights only its own edited class names; each row highlights only its own edited cells.
  const sections = useMemo(() => algClassSections(location).map((section) => ({
    ...section,
    editedClassKeys: new Set(section.rows.flatMap((row) => [...rowEditedClassKeys(row)])),
  })), [location]);

  useEffect(() => {
    if (!maximized) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setMaximized(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [maximized]);

  if (!sections.length) {
    return <p className={`py-8 text-center text-sm ${theme.textSub}`}>No Class sheets were found in this ALG report file.</p>;
  }
  const shared = {
    sections,
    location,
    decisions,
    onDecide,
    readOnly,
    d,
    theme,
    border,
    showManualCountsOnly,
    showNonZeroOnly,
    showManualCountsFilter,
    columns,
    preview,
  };
  const toolbar = {
    sections,
    readOnly,
    onDecideAll,
    d,
    showManualCountsOnly,
    onShowManualCountsOnlyChange: setShowManualCountsOnly,
    showNonZeroOnly,
    onShowNonZeroOnlyChange: setShowNonZeroOnly,
    showManualCountsFilter,
    previewing: Boolean(preview),
  };
  if (!maximized) {
    return (
      <div>
        {showColumnsPanel ? <div className="mb-3"><AlgColumnsPanel filters={filters} onChange={setFilters} keysByGroup={CLASS_KEYS_BY_GROUP} kind="Class" editing={Boolean(preview)} d={d} theme={theme} /></div> : null}
        <ClassToolbar
          {...toolbar}
          maximizeLabel="Maximize"
          onMaximize={() => setMaximized(true)}
          leading={(
            <span className={`text-[11px] ${theme.textSub}`}>
              {preview
                ? "Preview: EDIT PANEL shows the counts after the edit. Apply edits updates Algorithm Counts."
                : "Difference = Manual − Algorithm. Percentage = Difference / Manual."}
            </span>
          )}
        />
        <ClassSections {...shared} heightCls="max-h-[700px]" />
      </div>
    );
  }
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Class report, full screen"
      className={`fixed inset-0 z-[110] flex flex-col gap-3 overflow-hidden p-4 ${theme.card}`}
    >
      <ClassToolbar
        {...toolbar}
        maximizeLabel="Close"
        onMaximize={() => setMaximized(false)}
        leading={<h2 className={`text-base font-bold ${theme.text}`}>Class report · {location.location_id}</h2>}
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className={`mb-3 ${editingPanel ? "grid min-w-0 items-stretch gap-3 xl:grid-cols-[repeat(2,minmax(0,29rem))]" : ""}`}>
          <AlgColumnsPanel filters={filters} onChange={setFilters} keysByGroup={CLASS_KEYS_BY_GROUP} kind="Class" editing={Boolean(preview)} d={d} theme={theme} />
          {editingPanel}
        </div>
        <ClassSections {...shared} heightCls="max-h-[calc(100vh-8rem)]" />
      </div>
    </div>
  );
}
