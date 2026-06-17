import { useEffect, useState } from "react";
import AnalyticsSearchForm from "./AnalyticsSearchForm.jsx";
import { BtDataVisualPanel } from "./BtDataVisual.jsx";
import { fetchBtAnalytics } from "../api/ops.js";

export default function BtAnalyticsExplorer({
  d,
  theme,
  initialProjectId = "",
}) {
  const [projectId, setProjectId] = useState(initialProjectId);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  useEffect(() => {
    setProjectId(initialProjectId);
  }, [initialProjectId]);

  async function onSearch() {
    const pid = String(projectId || "").trim();
    if (!pid) {
      setError("Project ID is required.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const payload = await fetchBtAnalytics({ project_id: pid });
      const btError = payload?.bt?.error;
      const hasBt = Array.isArray(payload?.bt?.files) && payload.bt.files.length > 0;
      if (btError && !hasBt) {
        setError(btError);
        setResult(null);
        return;
      }
      if (!hasBt) {
        setError("No BT CSV data found for this project.");
        setResult(null);
        return;
      }
      setResult(payload);
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || "Failed to load BT analytics.");
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="space-y-4">
      <AnalyticsSearchForm
        projectId={projectId}
        onProjectIdChange={setProjectId}
        onSearch={onSearch}
        loading={loading}
        d={d}
        theme={theme}
        showLocationId={false}
        title="View processed BT data"
        subtitle="Search any project that already has BT CSV records in the database."
        buttonLabel="Search"
      />

      {error ? (
        <div className={`rounded-xl border px-3 py-2 text-sm ${d ? "border-red-700/50 bg-red-950/20 text-red-300" : "border-red-200 bg-red-50 text-red-700"}`}>
          {error}
        </div>
      ) : null}

      {result ? (
        <div className={`rounded-2xl border p-3 sm:p-4 ${theme.cardInner}`}>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>Resolved</span>
            <span className={`rounded-lg border px-2 py-1 text-xs ${d ? "border-[#2a4a73] bg-[#0b1a2e] text-slate-200" : "border-slate-200 bg-white text-slate-700"}`}>
              Project: {result.project_id}
            </span>
            <span className={`rounded-lg border px-2 py-1 text-xs ${d ? "border-[#2a4a73] bg-[#0b1a2e] text-slate-200" : "border-slate-200 bg-white text-slate-700"}`}>
              Files: {result.bt?.files?.length || 0}
            </span>
          </div>

          <BtDataVisualPanel
            projectId={result.project_id}
            result={result.bt}
            loading={false}
            error={result.bt?.error || null}
            dbCheckLoading={false}
            dbCheckHasIssues={false}
            onClose={() => setResult(null)}
            onRecheck={onSearch}
            theme={theme}
            d={d}
          />
        </div>
      ) : null}
    </section>
  );
}
