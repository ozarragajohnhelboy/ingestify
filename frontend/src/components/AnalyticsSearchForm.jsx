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
}) {
  const resolvedSubtitle = showLocationId
    ? subtitle
    : "Search by project id:";

  return (
    <div className={`rounded-2xl border p-5 sm:p-6 ${d ? "border-[#27446f] bg-gradient-to-br from-[#0a1525] via-[#101e33] to-[#0a1525]" : "border-blue-100 bg-gradient-to-br from-white via-blue-50/70 to-white"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 className={`text-base sm:text-lg font-bold ${theme.text}`}>{title}</h2>
          <p className={`text-xs sm:text-sm mt-1 ${theme.textSub}`}>{resolvedSubtitle}</p>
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
