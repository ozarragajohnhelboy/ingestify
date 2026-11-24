function tabCls(active, disabled, d) {
  const base = "min-w-0 truncate rounded-lg border px-2 py-1 text-[11px] font-semibold shadow-sm transition-colors";
  if (disabled) {
    return `${base} cursor-not-allowed opacity-45 ${
      d ? "border-[#1e3052] text-slate-500" : "border-slate-200 text-slate-400"
    }`;
  }
  if (active) {
    return `${base} ${d ? "border-blue-500/50 bg-blue-500/15 text-blue-200" : "border-blue-300 bg-blue-50 text-blue-700"}`;
  }
  return `${base} ${
    d ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/40" : "border-slate-300 text-slate-600 hover:bg-slate-50"
  }`;
}

/** Vehicles / Bikes (and Pedestrians on TMC) switch. A tab with no data is disabled. */
export function FlowTypeTabs({ tabs, active, onChange, d }) {
  return (
    <div role="tablist" aria-label="Flow Type groups" className="grid grid-cols-2 gap-1">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === active}
          disabled={tab.disabled}
          title={tab.disabled ? `No ${tab.label.toLowerCase()} data` : tab.label}
          onClick={() => onChange(tab.id)}
          className={tabCls(tab.id === active, tab.disabled, d)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/** Checkbox rows for the Bikes tab (TMC also lists Peds here). */
export function FlowTypeCheckList({ items, emptyText = "", theme, d }) {
  if (!items.length) {
    return emptyText ? <span className={`text-xs ${theme.textSub}`}>{emptyText}</span> : null;
  }
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {items.map((item) => (
        <label
          key={item.id}
          className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-colors ${
            item.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
          } ${
            item.checked
              ? d ? "border-blue-500/50 bg-blue-500/15 text-blue-200" : "border-blue-300 bg-blue-50 text-blue-700"
              : d ? "border-[#1e3052] text-slate-400 hover:bg-[#1e3052]/40" : "border-slate-300 text-slate-500 hover:bg-slate-50"
          }`}
        >
          <input
            type="checkbox"
            className="h-3.5 w-3.5 shrink-0 rounded accent-blue-600"
            checked={item.checked}
            disabled={item.disabled}
            onChange={(event) => item.onChange(event.target.checked)}
          />
          <span className="truncate">{item.label}</span>
        </label>
      ))}
    </div>
  );
}
