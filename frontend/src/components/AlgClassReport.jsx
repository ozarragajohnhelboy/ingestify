import { useEffect, useMemo, useState } from "react";
import {
  ALG_CLASS_KEYS,
  algClassDecisionKey,
  algClassDisplayCount,
  algClassSections,
} from "../lib/algClassReportData.js";
import { algDifference, algPercentage, hasManualCount } from "../lib/algReportBatch.js";
import AlgReviewAllButtons from "./AlgReviewAllButtons.jsx";
import AlgManualCountsCheckbox from "./AlgManualCountsCheckbox.jsx";
import AlgColumnsPanel from "./AlgColumnsPanel.jsx";
import { ALG_REPORT_COLUMN_GROUPS, algVisibleColumnKeys } from "../lib/algReportColumns.js";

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

function ClassHeader({ border, theme, columns }) {
  const group = `border-b border-r ${border} px-1 py-1 text-center text-[9px] font-semibold uppercase tracking-wider ${theme.textMuted}`;
  return (
    <thead className={`sticky top-0 z-10 ${theme.cardInner}`}>
      <tr>
        <th rowSpan={2} className={`sticky left-0 z-20 min-w-[6.5rem] ${theme.cardInner} ${group}`}>TIME</th>
        {ALG_REPORT_COLUMN_GROUPS.filter(({ id }) => columns[id].length).map(({ id, label }) => (
          <th key={id} colSpan={columns[id].length} className={group}>{label}</th>
        ))}
        <th rowSpan={2} className={`sticky right-0 z-20 min-w-[10rem] ${theme.cardInner} border-b border-l ${border} px-1 py-1 text-center text-[9px] font-semibold uppercase tracking-wider ${theme.textMuted}`}>Action</th>
      </tr>
      <tr>
        {ALG_REPORT_COLUMN_GROUPS.flatMap(({ id, label }) => columns[id].map((classKey) => (
          <th
            key={`${id}-${classKey}`}
            title={`${label} ${classKey}`}
            className={`min-w-[2.4rem] border-b border-r ${border} px-0.5 py-0.5 text-center text-[8px] font-semibold ${theme.textMuted}`}
          >
            {classKey}
          </th>
        )))}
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

function ClassRow({ row, decision, onDecide, readOnly, d, theme, border, columns }) {
  const cell = `border-b border-r ${border} px-0.5 py-1 text-center tabular-nums text-[9px]`;
  const pending = hasManualCount(row.manualCounts) && !decision;
  // Frozen cells need opaque backgrounds so scrolling counts cannot show through.
  const frozenBackground = pending ? (d ? "bg-[#2d3028]" : "bg-yellow-100") : theme.cardInner;
  return (
    <tr className={pendingRowClass(pending, d)}>
      <td className={`sticky left-0 z-[1] ${frozenBackground} whitespace-nowrap border-b border-r ${border} px-1 py-1 text-center font-mono text-[9px]`}>{row.dateTime}</td>
      {columns.algorithm.map((classKey) => (
        <td key={`alg-${classKey}`} className={cell}>{cellText(algClassDisplayCount(row, classKey, decision))}</td>
      ))}
      {columns.manual.map((classKey) => (
        <td
          key={`manual-${classKey}`}
          className={cell}
          title={classManualHover(row.manualCounts[classKey], row.counts[classKey])}
        >
          {cellText(row.manualCounts[classKey])}
        </td>
      ))}
      {columns.difference.map((classKey) => (
        <td key={`difference-${classKey}`} className={cell}>
          {cellText(algDifference(row.manualCounts[classKey], row.counts[classKey]))}
        </td>
      ))}
      {columns.percentage.map((classKey) => (
        <td key={`percentage-${classKey}`} className={cell}>
          {algPercentage(row.manualCounts[classKey], row.counts[classKey])}
        </td>
      ))}
      <td className={`sticky right-0 z-[1] ${frozenBackground} border-b border-l ${border} px-0.5 py-0.5`}>
        <DecisionButtons row={row} decision={decision} onDecide={onDecide} readOnly={readOnly} d={d} />
      </td>
    </tr>
  );
}

function ClassSheetTable({ section, locationId, decisions, onDecide, readOnly, d, theme, border, heightCls, columns }) {
  return (
    <div className={`${heightCls} overflow-auto rounded-lg border ${border}`}>
      <table className={`w-max min-w-full border-separate border-spacing-0 ${theme.text}`}>
        <ClassHeader border={border} theme={theme} columns={columns} />
        <tbody>
          {section.rows.map((row) => (
            <ClassRow
              key={row.key}
              row={row}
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

function ClassSections({ sections, location, heightCls, showManualCountsOnly, showManualCountsFilter, ...tableProps }) {
  const visibleSections = showManualCountsFilter && showManualCountsOnly
    ? sections.map((section) => ({
      ...section,
      rows: section.rows.filter((row) => hasManualCount(row.manualCounts)),
    })).filter((section) => section.rows.length > 0)
    : sections;

  if (showManualCountsFilter && showManualCountsOnly && !visibleSections.length) {
    return (
      <p className={`py-6 text-center text-sm ${tableProps.theme.textSub}`}>
        No class rows with manual counts to show.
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
  showManualCountsFilter,
}) {
  const canDecideAll = Boolean(onDecideAll)
    && !readOnly
    && sections.some((section) => section.rows.some((row) => hasManualCount(row.manualCounts)));
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      {leading}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {showManualCountsFilter ? (
          <AlgManualCountsCheckbox
            checked={showManualCountsOnly}
            onChange={onShowManualCountsOnlyChange}
            d={d}
          />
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

/** Class tab of the ALG report: one table per Class sheet (movement) of the selected location. */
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
  d,
  theme,
  border,
}) {
  const [maximized, setMaximized] = useState(false);
  const [showManualCountsOnly, setShowManualCountsOnly] = useState(false);
  const [localColumnFilters, setLocalColumnFilters] = useState({});
  const filters = columnFilters ?? localColumnFilters;
  const setFilters = onColumnFiltersChange ?? setLocalColumnFilters;
  const columns = Object.fromEntries(ALG_REPORT_COLUMN_GROUPS.map(({ id }) => [
    id, algVisibleColumnKeys(filters, id, ALG_CLASS_KEYS),
  ]));
  const sections = useMemo(() => algClassSections(location), [location]);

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
    showManualCountsFilter,
    columns,
  };
  const toolbar = {
    sections,
    readOnly,
    onDecideAll,
    d,
    showManualCountsOnly,
    onShowManualCountsOnlyChange: setShowManualCountsOnly,
    showManualCountsFilter,
  };
  if (!maximized) {
    return (
      <div>
        {showColumnsPanel ? <div className="mb-3"><AlgColumnsPanel filters={filters} onChange={setFilters} keysByGroup={CLASS_KEYS_BY_GROUP} kind="Class" d={d} theme={theme} /></div> : null}
        <ClassToolbar
          {...toolbar}
          maximizeLabel="Maximize"
          onMaximize={() => setMaximized(true)}
          leading={(
            <span className={`text-[11px] ${theme.textSub}`}>
              Difference = Manual − original Algorithm. Percentage = Difference / Manual.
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
        <div className="mb-3"><AlgColumnsPanel filters={filters} onChange={setFilters} keysByGroup={CLASS_KEYS_BY_GROUP} kind="Class" d={d} theme={theme} /></div>
        <ClassSections {...shared} heightCls="max-h-[calc(100vh-8rem)]" />
      </div>
    </div>
  );
}
