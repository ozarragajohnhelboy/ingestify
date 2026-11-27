import { useEffect, useMemo, useState } from "react";
import AlgClassReport from "./AlgClassReport.jsx";
import AlgColumnsPanel from "./AlgColumnsPanel.jsx";
import { ALG_REPORT_COLUMN_GROUPS, algVisibleColumnKeys } from "../lib/algReportColumns.js";
import { algGroupStart, algGroupStyle } from "../lib/algReportGroupStyles.js";
import SegmentedTabs from "./SegmentedTabs.jsx";
import {
  algDifference,
  algLocationList,
  algLocationMatchingExplorer,
  algPercentage,
  formatAlgIntervalStart,
  hasManualCount,
  originalAlgorithmCount,
  rowsForAlgLocation,
  savedManualCounts,
} from "../lib/algReportBatch.js";
import { ALG_CLASS_KEYS, savedAlgClassState } from "../lib/algClassReportData.js";

function headCls(d) {
  return `min-w-[3.5rem] border-b border-r ${d ? "border-slate-700" : "border-slate-300"} px-2 py-2 text-center text-xs font-semibold uppercase tracking-wider ${
    d ? "text-slate-400" : "text-slate-500"
  }`;
}

function cellCls(d) {
  return `border-b border-r ${d ? "border-slate-700" : "border-slate-300"} px-2 py-1.5 text-center tabular-nums`;
}

/** Column headers of one category: tinted in the category's color, with a thick rule before the first. */
function MovementHeads({ group, movements, d }) {
  return movements.map((movement, position) => (
    <th
      key={`${group}-${movement}`}
      className={`min-w-[3.5rem] border-b border-r ${d ? "border-slate-700" : "border-slate-300"} px-2 py-2 text-center text-xs font-semibold uppercase tracking-wider ${algGroupStyle(group, d).sub} ${algGroupStart(group, position, d)}`}
    >
      {movement}
    </th>
  ));
}

/** A value cell of one category: its faint tint, plus the thick rule on the category's first column. */
function groupCellCls(group, position, d) {
  return `${cellCls(d)} ${algGroupStyle(group, d).cell} ${algGroupStart(group, position, d)}`;
}

function AlgorithmCell({ row, movement, position, d }) {
  const manualValue = row.manual?.[movement];
  const accepted = row.interval?.review_decision === "accepted" && hasManualCount({ manualValue });
  const finalValue = row.interval?.movement_counts?.[movement] ?? 0;
  const cls = groupCellCls("algorithm", position, d);
  if (!accepted) return <td className={cls}>{finalValue}</td>;
  return (
    <td className={cls}>
      <div className="flex flex-col items-center">
        <span>{finalValue}</span>
        <span className={`mt-0.5 text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>
          Original: {originalAlgorithmCount(row.interval, movement)}
        </span>
      </div>
    </td>
  );
}

function DifferenceCell({ row, movement, position, d }) {
  const difference = algDifference(row.manual?.[movement], originalAlgorithmCount(row.interval, movement));
  const off = difference !== "" && difference !== 0;
  const tone = off ? (d ? "font-semibold text-rose-300" : "font-semibold text-rose-700") : "";
  return <td className={`${groupCellCls("difference", position, d)} ${tone}`}>{difference}</td>;
}

function PercentageCell({ row, movement, position, d }) {
  const percent = algPercentage(row.manual?.[movement], originalAlgorithmCount(row.interval, movement));
  const off = percent !== "" && percent !== "0%";
  const tone = off ? (d ? "font-semibold text-rose-300" : "font-semibold text-rose-700") : "";
  return <td className={`${groupCellCls("percentage", position, d)} ${tone}`}>{percent}</td>;
}

function ReviewCell({ row, d }) {
  const decision = row.interval?.review_decision;
  const label = decision === "accepted" ? "Accepted" : decision === "rejected" ? "Rejected" : "";
  const tone = decision === "accepted"
    ? (d ? "text-emerald-300" : "text-emerald-700")
    : (d ? "text-rose-300" : "text-rose-700");
  return (
    <td className={`border-b ${d ? "border-slate-700" : "border-slate-300"} px-3 py-1.5 text-center text-xs font-semibold ${tone}`}>
      {hasManualCount(row.manual) ? label : ""}
    </td>
  );
}

function SavedRow({ row, columns, d }) {
  return (
    <tr>
      <td className={`${cellCls(d)} font-mono text-xs`}>{formatAlgIntervalStart(row.key)}</td>
      {columns.algorithm.map((movement, position) => <AlgorithmCell key={`a-${movement}`} row={row} movement={movement} position={position} d={d} />)}
      {columns.manual.map((movement, position) => (
        <td key={`m-${movement}`} className={groupCellCls("manual", position, d)}>{row.manual?.[movement] ?? ""}</td>
      ))}
      {columns.difference.map((movement, position) => <DifferenceCell key={`d-${movement}`} row={row} movement={movement} position={position} d={d} />)}
      {columns.percentage.map((movement, position) => <PercentageCell key={`p-${movement}`} row={row} movement={movement} position={position} d={d} />)}
      <ReviewCell row={row} d={d} />
    </tr>
  );
}

function SavedTable({ location, d, theme, filters }) {
  const movements = location.movements || [];
  const columns = Object.fromEntries(ALG_REPORT_COLUMN_GROUPS.map(({ id }) => [id, algVisibleColumnKeys(filters, id, movements)]));
  const rows = useMemo(
    () => rowsForAlgLocation(location.intervals, savedManualCounts(location)),
    [location],
  );
  return (
    <div className={`max-h-[700px] overflow-auto rounded-lg border ${d ? "border-slate-700" : "border-slate-300"}`}>
      {/* border-separate keeps the header rules (and each category's colors) on the sticky header while scrolling. */}
      <table className={`w-max min-w-full border-separate border-spacing-0 text-sm ${theme.text}`}>
        <thead className={`sticky top-0 z-10 ${theme.cardInner}`}>
          <tr>
            <th rowSpan={2} className={headCls(d)}>TIME</th>
            {ALG_REPORT_COLUMN_GROUPS.filter(({ id }) => columns[id].length).map(({ id, label }) => (
              <th
                key={id}
                colSpan={columns[id].length}
                className={`border-r ${d ? "border-slate-700" : "border-slate-300"} px-2 py-2 text-center text-xs font-bold uppercase tracking-wider ${algGroupStyle(id, d).band} ${algGroupStyle(id, d).start}`}
              >
                {label}
              </th>
            ))}
            <th rowSpan={2} className={headCls(d)}>Review</th>
          </tr>
          <tr>
            {ALG_REPORT_COLUMN_GROUPS.map(({ id }) => <MovementHeads key={id} group={id} movements={columns[id]} d={d} />)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => <SavedRow key={row.key} row={row} columns={columns} d={d} />)}
        </tbody>
      </table>
    </div>
  );
}

/** Read-only view of a finished ALG report: one table per location, picked from a dropdown. */
export function AlgReportSavedTable({ report, d, theme, locationId = "" }) {
  const locations = algLocationList(report);
  const [pickedId, setPickedId] = useState("");
  const [activeTab, setActiveTab] = useState("volume");
  const [volumeFilters, setVolumeFilters] = useState({});
  const [classFilters, setClassFilters] = useState({});
  useEffect(() => {
    setPickedId("");
  }, [locationId]);
  const location = algLocationMatchingExplorer(locations, pickedId || locationId);
  const hasClassData = Boolean(location?.class_intervals?.length);
  const savedClassState = useMemo(
    () => (location ? savedAlgClassState(location) : null),
    [location],
  );
  const savedClassLocation = useMemo(
    () => (location && savedClassState
      ? { ...location, class_sheets: savedClassState.classSheets }
      : null),
    [location, savedClassState],
  );
  useEffect(() => {
    setActiveTab("volume");
  }, [location?.location_id]);

  if (!location) {
    return locationId ? (
      <p className={`text-sm ${theme.textSub}`}>No finished ALG report for this location yet.</p>
    ) : null;
  }
  return (
    <div className="space-y-3">
      <div className="grid items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div className="space-y-3">
      <label className={`flex max-w-xs flex-col gap-1 text-sm ${theme.text}`}>
        <span className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>Location</span>
        <select
          aria-label="ALG report location"
          value={location.location_id}
          onChange={(event) => setPickedId(event.target.value)}
          className={`rounded-lg border px-2 py-1.5 text-sm outline-none ${
            d ? "border-[#2b4b76] bg-[#081423] text-slate-100" : "border-[#c5d0de] bg-[#f4f7fb] text-slate-800"
          }`}
        >
          {locations.map((item) => (
            <option key={item.location_id} value={item.location_id}>{item.location_id}</option>
          ))}
        </select>
      </label>
      {hasClassData ? (
        <SegmentedTabs
          tabs={[
            { id: "volume", label: "Volume" },
            { id: "class", label: "Class" },
          ]}
          activeId={activeTab}
          onChange={setActiveTab}
          d={d}
        />
      ) : null}
      </div>
      <AlgColumnsPanel
        filters={hasClassData && activeTab === "class" ? classFilters : volumeFilters}
        onChange={hasClassData && activeTab === "class" ? setClassFilters : setVolumeFilters}
        keysByGroup={Object.fromEntries(ALG_REPORT_COLUMN_GROUPS.map(({ id }) => [id, hasClassData && activeTab === "class" ? ALG_CLASS_KEYS : location.movements || []]))}
        kind={hasClassData && activeTab === "class" ? "Class" : "Volume"}
        d={d} theme={theme}
      />
      </div>
      {hasClassData && activeTab === "class" ? (
        <AlgClassReport
          location={savedClassLocation}
          decisions={savedClassState?.decisions || {}}
          onDecide={() => {}}
          readOnly
          showManualCountsFilter={false}
          columnFilters={classFilters}
          onColumnFiltersChange={setClassFilters}
          showColumnsPanel={false}
          d={d}
          theme={theme}
          border={d ? "border-slate-700" : "border-slate-300"}
        />
      ) : (
        <SavedTable location={location} d={d} theme={theme} filters={volumeFilters} />
      )}
    </div>
  );
}
