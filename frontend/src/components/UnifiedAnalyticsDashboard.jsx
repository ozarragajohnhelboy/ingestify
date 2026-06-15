import { useEffect, useMemo, useState } from "react";
import McAnalytics from "./McAnalytics.jsx";
import TrjAnalytics from "./TrjAnalytics.jsx";
import { BtDataVisualPanel } from "./BtDataVisual.jsx";
import { fetchUnifiedAnalytics } from "../api/ops.js";

const TAB_META = {
  metrocount: { id: "metrocount", label: "Metrocount", badge: "MC" },
  trj: { id: "trj", label: "TRJ", badge: "TRJ" },
  bt: { id: "bt", label: "BT", badge: "BT" },
};

export default function UnifiedAnalyticsDashboard({ d, theme }) {
  const [projectId, setProjectId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [activeTab, setActiveTab] = useState("metrocount");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const metrocountRows = useMemo(() => {
    const files = Array.isArray(result?.metrocount?.files) ? result.metrocount.files : [];
    return files.map((file, index) => {
      const rows = Array.isArray(file.rows) ? file.rows : [];
      const hasClassTypes = rows.some((row) => Array.isArray(row.types) && row.types.length > 0);
      const resolvedKind = String(file.kind || "").toLowerCase();
      return {
        id: `mc-${file.trans_id || index}`,
        fileName: file.file_name || `Metrocount file ${index + 1}`,
        kind: resolvedKind === "class" || resolvedKind === "volume"
          ? resolvedKind.toUpperCase()
          : (hasClassTypes ? "CLASS" : "VOLUME"),
        projectId: result?.project_id || "",
        locIndex: file.loc_index || result?.location_id || "",
        rows,
        validation_report: null,
      };
    });
  }, [result]);

  const trjAnalyticsRows = useMemo(() => {
    const payload = result?.trj;
    const files = Array.isArray(payload?.results) ? payload.results : [];
    const rows = files
      .filter((file) => Array.isArray(file.rows) && file.rows.length > 0)
      .map((file, index) => ({
        id: `trj-${file.trans_id || index}`,
        fileName: file.file_name || `TRJ file ${index + 1}`,
        kind: "volume",
        rows: file.rows || [],
        run_trans_id: payload?.run_trans_id || null,
        source_trans_id: file.trans_id || null,
      }));
    return rows;
  }, [result]);

  const availableTabs = useMemo(() => {
    const serverTabs = Array.isArray(result?.available_upload_types)
      ? result.available_upload_types.filter((tab) => tab in TAB_META)
      : [];
    if (serverTabs.length > 0) return serverTabs;

    const fallback = [];
    if (metrocountRows.length > 0) fallback.push("metrocount");
    if (trjAnalyticsRows.length > 0) fallback.push("trj");
    if (result?.bt && !result.bt?.error) fallback.push("bt");
    return fallback;
  }, [result, metrocountRows, trjAnalyticsRows]);

  useEffect(() => {
    if (!availableTabs.length) return;
    if (!availableTabs.includes(activeTab)) {
      setActiveTab(availableTabs[0]);
    }
  }, [activeTab, availableTabs]);

  async function onSearch() {
    const pid = String(projectId || "").trim();
    const lid = String(locationId || "").trim();
    if (!pid || !lid) {
      setError("Project ID and Location ID are required.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const payload = await fetchUnifiedAnalytics({ project_id: pid, location_id: lid });
      setResult(payload);
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || "Failed to load analytics.");
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className={`rounded-2xl border p-5 sm:p-6 ${d ? "border-[#27446f] bg-gradient-to-br from-[#0a1525] via-[#101e33] to-[#0a1525]" : "border-blue-100 bg-gradient-to-br from-white via-blue-50/70 to-white"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className={`text-base sm:text-lg font-bold ${theme.text}`}>Data Analytics Explorer</h2>
            <p className={`text-xs sm:text-sm mt-1 ${theme.textSub}`}>
              Search by project id and location id:
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-1">
            <p className={`text-xs font-semibold uppercase tracking-wider mb-1 ${theme.textMuted}`}>Project ID</p>
            <input
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void onSearch();
              }}
              className={`w-full rounded-xl border px-3 py-2.5 text-sm transition-colors ${
                d ? "bg-[#081423] border-[#2b4b76] text-slate-100 focus:border-sky-500/70" : "bg-white border-slate-300 text-slate-900 focus:border-blue-500"
              }`}
              placeholder="26-430064"
            />
          </div>
          <div className="sm:col-span-1">
            <p className={`text-xs font-semibold uppercase tracking-wider mb-1 ${theme.textMuted}`}>Location ID</p>
            <input
              value={locationId}
              onChange={(event) => setLocationId(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void onSearch();
              }}
              className={`w-full rounded-xl border px-3 py-2.5 text-sm transition-colors ${
                d ? "bg-[#081423] border-[#2b4b76] text-slate-100 focus:border-sky-500/70" : "bg-white border-slate-300 text-slate-900 focus:border-blue-500"
              }`}
              placeholder="001"
            />
          </div>
          <div className="sm:col-span-1 flex items-end">
            <button
              type="button"
              onClick={onSearch}
              disabled={loading}
              className={`w-full rounded-xl px-4 py-2.5 text-sm font-semibold transition-all ${
                loading ? theme.btnDisabled : theme.btn
              }`}
            >
              {loading ? "Searching..." : "Search Analytics"}
            </button>
          </div>
        </div>
      </div>

      {error ? (
        <div className={`rounded-xl border px-3 py-2 text-sm ${d ? "border-red-700/50 bg-red-950/20 text-red-300" : "border-red-200 bg-red-50 text-red-700"}`}>
          {error}
        </div>
      ) : null}

      {result ? (
        <>
          <div className={`rounded-2xl border p-3 sm:p-4 ${theme.cardInner}`}>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>Resolved</span>
              <span className={`rounded-lg border px-2 py-1 text-xs ${d ? "border-[#2a4a73] bg-[#0b1a2e] text-slate-200" : "border-slate-200 bg-white text-slate-700"}`}>
                Project: {result.project_id}
              </span>
              <span className={`rounded-lg border px-2 py-1 text-xs ${d ? "border-[#2a4a73] bg-[#0b1a2e] text-slate-200" : "border-slate-200 bg-white text-slate-700"}`}>
                Location: {result.location_id}
              </span>
              <span className={`rounded-lg border px-2 py-1 text-xs ${d ? "border-[#2a4a73] bg-[#0b1a2e] text-slate-200" : "border-slate-200 bg-white text-slate-700"}`}>
                Sources: {Array.isArray(result.available_sources) && result.available_sources.length ? result.available_sources.join(", ") : "none"}
              </span>
            </div>

            {availableTabs.length > 0 ? (
              <div className={`flex rounded-xl border overflow-hidden ${theme.card}`}>
                {availableTabs.map((tabId) => {
                  const tab = TAB_META[tabId];
                  const active = activeTab === tabId;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={`flex-1 text-xs sm:text-sm font-semibold py-2.5 px-3 transition-colors ${
                        active
                          ? d
                            ? "bg-sky-500/20 text-sky-300"
                            : "bg-blue-50 text-blue-700"
                          : d
                            ? "text-slate-400 hover:text-slate-200"
                            : "text-slate-500 hover:text-slate-700"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 justify-center">
                        <span className={`rounded-md px-1.5 py-0.5 text-[10px] ${active ? (d ? "bg-sky-500/30" : "bg-blue-100") : (d ? "bg-[#142640]" : "bg-slate-100")}`}>
                          {tab.badge}
                        </span>
                        {tab.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className={`text-sm ${theme.textSub}`}>No source-file analytics found for this project/location.</p>
            )}
          </div>

          {activeTab === "metrocount" && availableTabs.includes("metrocount") ? (
            metrocountRows.length > 0 ? (
              <McAnalytics analyticsRows={metrocountRows} d={d} />
            ) : (
              <p className={`text-sm ${theme.textSub}`}>No Metrocount DB rows found for this project/location.</p>
            )
          ) : null}

          {activeTab === "trj" && availableTabs.includes("trj") ? (
            trjAnalyticsRows.length > 0 ? (
              <TrjAnalytics analyticsRows={trjAnalyticsRows} d={d} validationResult={result.trj} />
            ) : (
              <p className={`text-sm ${theme.textSub}`}>No TRJ DB rows found for this project/location.</p>
            )
          ) : null}

          {activeTab === "bt" && availableTabs.includes("bt") ? (
            <BtDataVisualPanel
              projectId={result.project_id}
              result={result.bt}
              loading={false}
              error={result.bt?.error || null}
              dbCheckLoading={false}
              dbCheckHasIssues={false}
              onClose={() => {}}
              onRecheck={onSearch}
              theme={theme}
              d={d}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}
