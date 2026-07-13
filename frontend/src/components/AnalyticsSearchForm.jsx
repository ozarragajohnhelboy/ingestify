import { useEffect, useRef, useState } from "react";

function LocationOptionsDropdown({ d, theme, locationId, locationOptions, onSelectLocationOption }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const selected = locationOptions.find((loc) => loc.loc_index === locationId);

  return (
    <div className="relative mt-2" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm transition-colors ${
          d ? "bg-[#081423] border-[#2b4b76] text-slate-100 focus:border-sky-500/70" : "bg-white border-slate-300 text-slate-900 focus:border-blue-500"
        }`}
      >
        <span className={`truncate ${selected ? "" : theme.textSub}`}>
          {selected
            ? `${selected.loc_index}${selected.address_label ? ` — ${selected.address_label}` : ""}`
            : `${locationOptions.length} location${locationOptions.length === 1 ? "" : "s"} found — select one…`}
        </span>
        <svg
          className={`h-4 w-4 flex-shrink-0 transition-transform ${open ? "rotate-180" : ""} ${theme.textSub}`}
          viewBox="0 0 20 20"
          fill="currentColor"
        >
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
        </svg>
      </button>
      {open ? (
        <ul
          className={`absolute z-20 mt-1 w-full max-h-[180px] overflow-y-auto rounded-xl border text-sm shadow-lg ${
            d ? "bg-[#0b1a2e] border-[#2b4b76]" : "bg-white border-slate-300"
          }`}
        >
          {locationOptions.map((loc) => (
            <li key={loc.loc_id || loc.loc_index}>
              <button
                type="button"
                onClick={() => {
                  onSelectLocationOption?.(loc.loc_index);
                  setOpen(false);
                }}
                className={`w-full truncate px-3 py-2 text-left transition-colors ${
                  loc.loc_index === locationId
                    ? (d ? "bg-sky-900/40 text-sky-200" : "bg-blue-50 text-blue-700")
                    : (d ? "text-slate-100 hover:bg-[#122a45]" : "text-slate-900 hover:bg-slate-50")
                }`}
              >
                {loc.loc_index}{loc.address_label ? ` — ${loc.address_label}` : ""}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export default function AnalyticsSearchForm({
  projectId,
  projectIdNotApplicable = false,
  locationId = "",
  onProjectIdChange,
  onProjectIdNotApplicableChange,
  onLocationIdChange,
  onSearch,
  loading,
  d,
  theme,
  showLocationId = true,
  title = "Data Analytics Explorer",
  subtitle = "Search by project id and location/custom id:",
  projectPlaceholder = "26-430064",
  locationLabel = "Location ID",
  locationPlaceholder = "001",
  buttonLabel = "Search Analytics",
  locationOptions = [],
  onSelectLocationOption,
  notice = null,
}) {
  const resolvedSubtitle = showLocationId
    ? subtitle
    : "Search by project id:";

  return (
    <div className={`rounded-2xl border p-5 sm:p-6 ${d ? "border-[#27446f] bg-gradient-to-br from-[#0a1525] via-[#101e33] to-[#0a1525]" : "border-blue-100 bg-gradient-to-br from-white via-blue-50/70 to-white"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 className={`text-base sm:text-lg font-bold ${theme.text}`}>{title}</h2>
          {notice ? (
            <p className={`text-xs mt-1 italic ${theme.textMuted}`}>{notice}</p>
          ) : null}
          <p className={`text-xs sm:text-sm mt-2 ${theme.textSub}`}>{resolvedSubtitle}</p>
        </div>
      </div>

      <div className={`grid grid-cols-1 gap-3 ${showLocationId ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        <div className="sm:col-span-1">
          <p className={`text-xs font-semibold uppercase tracking-wider mb-1 ${theme.textMuted}`}>Project ID</p>
          <input
            value={projectIdNotApplicable ? "" : projectId}
            onChange={(event) => onProjectIdChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void onSearch();
            }}
            className={`w-full rounded-xl border px-3 py-2.5 text-sm transition-colors ${
              d ? "bg-[#081423] border-[#2b4b76] text-slate-100 focus:border-sky-500/70" : "bg-white border-slate-300 text-slate-900 focus:border-blue-500"
            }`}
            placeholder={projectIdNotApplicable ? "" : projectPlaceholder}
            disabled={projectIdNotApplicable}
          />
          <label className={`mt-2 inline-flex items-center gap-2 text-xs font-medium ${d ? "text-slate-300" : "text-slate-600"}`}>
            <input
              type="checkbox"
              checked={Boolean(projectIdNotApplicable)}
              onChange={(event) => onProjectIdNotApplicableChange?.(event.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            No Project ID applicable
          </label>
        </div>
        {showLocationId ? (
          <div className="sm:col-span-1">
            <p className={`text-xs font-semibold uppercase tracking-wider mb-1 ${theme.textMuted}`}>{locationLabel}</p>
            <input
              value={locationId}
              onChange={(event) => onLocationIdChange?.(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void onSearch();
              }}
              className={`w-full rounded-xl border px-3 py-2.5 text-sm transition-colors ${
                d ? "bg-[#081423] border-[#2b4b76] text-slate-100 focus:border-sky-500/70" : "bg-white border-slate-300 text-slate-900 focus:border-blue-500"
              }`}
              placeholder={locationPlaceholder}
            />
            {locationOptions.length > 0 ? (
              <LocationOptionsDropdown
                d={d}
                theme={theme}
                locationId={locationId}
                locationOptions={locationOptions}
                onSelectLocationOption={onSelectLocationOption}
              />
            ) : null}
          </div>
        ) : null}
        <div className="sm:col-span-1 flex flex-col">
          <p className="hidden sm:block text-xs font-semibold uppercase tracking-wider mb-1 invisible" aria-hidden="true">&nbsp;</p>
          <button
            type="button"
            onClick={onSearch}
            disabled={loading}
            className={`w-full rounded-xl px-4 py-2.5 text-sm font-semibold transition-all ${
              loading ? theme.btnDisabled : theme.btn
            }`}
          >
            {loading ? "Searching..." : buttonLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
