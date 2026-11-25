import { useState } from "react";
import AlgColumnsPanel from "./AlgColumnsPanel.jsx";
import { AllFlowClassPreview } from "./AllFlowClassPreview.jsx";
import { CLASS_COLUMN_GROUPS } from "../lib/allFlowClassView.js";

function drawerToggleClass(collapsed, d) {
  const size = collapsed
    ? "h-11 w-8 text-lg opacity-100"
    : "h-9 w-7 text-base opacity-0 group-hover/classpanel:opacity-100 group-hover/hit:opacity-100 hover:opacity-100 focus-visible:opacity-100";
  const tone = d
    ? "border-[#1e3052] bg-[#0e1829] text-slate-200"
    : "border-slate-200 bg-white text-slate-700";
  return `flex items-center justify-center rounded-md border font-bold shadow-md transition-opacity ${size} ${tone}`;
}

/**
 * Right side of a class direction sheet: the Columns panel (Algorithm Counts, Manual
 * Counts, Difference, Percentage) and the Editing Panel under it. View filters only.
 * While an edit is being typed, the Edit panel preview sits in this drawer and the
 * drawer grows; the sheet does not gain extra columns. The shrink arrow sits on the
 * sheet scrollbar at mid-height and shows on hover. Same control in the modal and tab.
 */
export function AllFlowClassGroupPanel({ keys, filters, onFiltersChange, children, preview, sheet, previewScrollRef, d, theme }) {
  const [collapsed, setCollapsed] = useState(false);
  if (!keys.length) return null;
  const keysByGroup = Object.fromEntries(CLASS_COLUMN_GROUPS.map((group) => [group.id, keys]));
  const border = d ? "border-[#1e3052]" : "border-slate-200";
  const openWidth = preview ? "w-[44rem]" : "w-[26rem]";
  return (
    <aside
      aria-label="Class columns panel"
      className={`group/classpanel relative z-20 flex shrink-0 flex-col border-l ${border} ${
        collapsed ? "w-10" : openWidth
      }`}
    >
      <div
        className={`pointer-events-auto absolute inset-y-0 z-40 flex items-center justify-center ${
          collapsed ? "left-0 w-10" : "group/hit left-0 w-5 -translate-x-1/2"
        }`}
      >
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand class columns panel" : "Shrink class columns panel"}
          title={collapsed ? "Expand class columns panel" : "Shrink class columns panel"}
          onClick={() => setCollapsed((on) => !on)}
          className={drawerToggleClass(collapsed, d)}
        >
          {collapsed ? "‹" : "›"}
        </button>
      </div>
      <div className={`flex min-h-0 flex-1 ${collapsed ? "hidden" : ""}`} aria-hidden={collapsed}>
          <AllFlowClassPreview sheet={sheet} preview={preview} scrollRef={previewScrollRef} d={d} theme={theme} />
          <div className="flex w-[26rem] shrink-0 flex-col gap-2 overflow-y-auto p-2">
          <AlgColumnsPanel
            filters={filters}
            onChange={onFiltersChange}
            keysByGroup={keysByGroup}
            kind="Class"
            d={d}
            theme={theme}
          />
          {children}
        </div>
      </div>
    </aside>
  );
}

export default AllFlowClassGroupPanel;
