import { useEffect, useMemo, useState } from "react";
import McAnalytics from "./McAnalytics.jsx";
import TrjAnalytics from "./TrjAnalytics.jsx";
import AnalyticsSearchForm from "./AnalyticsSearchForm.jsx";
import { BtDataVisualPanel } from "./BtDataVisual.jsx";
import SegmentedTabs from "./SegmentedTabs.jsx";
import { fetchUnifiedAnalytics } from "../api/ops.js";
import { METROCOUNT_NO_PROJECT_ID } from "../lib/uploadConstants.js";
import { buildTrjAnalyticsRows } from "../lib/trjAnalyticsRows.js";
import { sanitizeTrjIdInput } from "../lib/uploadClassification.js";

const TAB_META = {
  metrocount: { id: "metrocount", label: "Metrocount", badge: "MC" },
  trj: { id: "trj", label: "TRJ", badge: "TRJ" },
  bt: { id: "bt", label: "BT", badge: "BT" },
};

export default function UnifiedAnalyticsDashboard({ d, theme }) {
  const [projectId, setProjectId] = useState("");
  const [projectIdNotApplicable, setProjectIdNotApplicable] = useState(false);
  const [locationId, setLocationId] = useState("");
  const [activeTab, setActiveTab] = useState("metrocount");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const metrocountRows = useMemo(() => {
    const files = (Array.isArray(result?.metrocount?.files) ? result.metrocount.files : [])
      .filter((file) => Array.isArray(file.rows) && file.rows.length > 0);
    return files.map((file, index) => {
      const rows = Array.isArray(file.rows) ? file.rows : [];
      const transId = file.trans_id || null;
      const createdAt = file.created_at || null;
      const hasClassTypes = rows.some((row) => Array.isArray(row.types) && row.types.length > 0);
      const resolvedKind = String(file.kind || "").toLowerCase();
      const resolvedProjectId = String(result?.project_id || "").trim();
      const resolvedLocationId = String(file.loc_index || result?.location_id || "").trim();
      return {
        id: `mc-${transId || index}`,
        transId,
        fileName: file.file_name || `Metrocount file ${index + 1}`,
        createdAt,
        kind: resolvedKind === "class" || resolvedKind === "volume"
          ? resolvedKind.toUpperCase()
          : (hasClassTypes ? "CLASS" : "VOLUME"),
        projectId: resolvedProjectId,
        projectCode: resolvedProjectId,
        project_id: resolvedProjectId,
        locIndex: resolvedLocationId,
        loc_index: resolvedLocationId,
        location_id: resolvedLocationId,
        rows: rows.map((row) => ({
          ...row,
          __sourceTransId: transId,
          __uploadCreatedAt: createdAt,
          __sourceFileName: file.file_name || "",
        })),
        run_trans_id: transId,
        source_trans_id: transId,
        validation_report: file.validation_report || null,
        raw_text: file.raw_text || null,
      };
    });
  }, [result]);

  const trjAnalyticsRows = useMemo(() => {
    return buildTrjAnalyticsRows(result?.trj);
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

  function onProjectIdInput(value) {
    setProjectId(sanitizeTrjIdInput(value));
  }

  function onLocationIdInput(value) {
    setLocationId(sanitizeTrjIdInput(value));
  }

  async function onSearch() {
    const pid = projectIdNotApplicable
      ? METROCOUNT_NO_PROJECT_ID
      : sanitizeTrjIdInput(projectId).trim();
    const lid = sanitizeTrjIdInput(locationId).trim();
    if (!pid || !lid) {
      setError("Project ID and Location / Custom ID are required.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const payload = await fetchUnifiedAnalytics({
        project_id: pid,
        location_id: lid,
        // Keep explorer aligned with the unified analytics backend:
        // include all direction files so Metrocount rows are not dropped by
        // narrow recent-file limits when source records exist.
        include_all_direction_files: true,
      });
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
      <AnalyticsSearchForm
        projectId={projectId}
        projectIdNotApplicable={projectIdNotApplicable}
        locationId={locationId}
        onProjectIdChange={onProjectIdInput}
        onProjectIdNotApplicableChange={setProjectIdNotApplicable}
        onLocationIdChange={onLocationIdInput}
        onSearch={onSearch}
        loading={loading}
        d={d}
        theme={theme}
        projectPlaceholder="26-360050 or 26-NYS72"
        locationLabel="Location / Custom ID"
        locationPlaceholder="001"
      />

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
              <SegmentedTabs
                tabs={availableTabs.map((tabId) => {
                  const tab = TAB_META[tabId];
                  return { id: tab.id, label: tab.label, badge: tab.badge };
                })}
                activeId={activeTab}
                onChange={setActiveTab}
                d={d}
              />
            ) : (
              <p className={`text-sm ${theme.textSub}`}>No source-file analytics found for this project/location.</p>
            )}
          </div>

          {activeTab === "metrocount" && availableTabs.includes("metrocount") ? (
            metrocountRows.length > 0 ? (
              <McAnalytics
                key={`${result?.project_id || "p"}-${result?.location_id || "l"}`}
                analyticsRows={metrocountRows}
                d={d}
              />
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
