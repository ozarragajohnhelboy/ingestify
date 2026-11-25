import { useCallback, useEffect, useState } from "react";
import { fetchProjectAlgReport } from "../api/ops.js";
import { fetchTrjAnalyticsRows } from "../api/upload.js";
import { buildTrjAnalyticsRows, locationIndexesMatch } from "../lib/trjAnalyticsRows.js";
import { AlgAllFlowButton, ModifiedReportButton } from "./AlgAllFlowButton.jsx";
import { AlgReportSavedTable } from "./AlgReportSavedTable.jsx";

function errorText(error) {
  return error?.response?.data?.detail || error?.message || "Could not load the ALG report.";
}

/** Reads the finished ALG report of a project. A failed read leaves `report` null. */
function useProjectAlgReport(projectId) {
  const [state, setState] = useState({ report: null, loading: false, error: "" });
  const load = useCallback(async () => {
    const project = String(projectId || "").trim();
    if (!project) {
      setState({ report: null, loading: false, error: "" });
      return null;
    }
    setState({ report: null, loading: true, error: "" });
    try {
      const report = await fetchProjectAlgReport(project);
      setState({ report, loading: false, error: "" });
      return report;
    } catch (error) {
      setState({ report: null, loading: false, error: errorText(error) });
      return null;
    }
  }, [projectId]);
  useEffect(() => {
    load();
  }, [load]);
  return { ...state, reload: load };
}

function ViewButton({ open, loading, onClick, d }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      disabled={loading}
      onClick={onClick}
      className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 sm:text-sm ${
        d
          ? "border-blue-500/50 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20"
          : "border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100"
      }`}
    >
      {open ? "Hide ALG Report" : "ALG Report"}
    </button>
  );
}

function AlgReportBody({ report, loading, error, d, theme, locationId }) {
  if (loading) return <p className={`text-sm ${theme.textSub}`}>Loading ALG report…</p>;
  if (error) return <p role="alert" className={`text-sm ${theme.textSub}`}>{error}</p>;
  if (!report?.found) {
    return <p className={`text-sm ${theme.textSub}`}>No finished ALG report for this project yet.</p>;
  }
  return <AlgReportSavedTable report={report} locationId={locationId} d={d} theme={theme} />;
}

/**
 * Analytics TRJ tab: view the latest finished ALG report (read-only) and open All Flow.
 * Upload and review stay on the upload page.
 */
export default function AnalyticsAlgReport({
  projectId,
  locationId = "",
  d,
  theme,
}) {
  const { report, loading, error, reload } = useProjectAlgReport(projectId);
  const [open, setOpen] = useState(false);
  const latestLocationReport = (report?.locations || []).find((item) => locationIndexesMatch(item?.location_id, locationId));
  const latestAlgRunId = latestLocationReport?.run_trans_id || "";
  const [latestRawData, setLatestRawData] = useState({ runId: "", rows: [], source: null, loading: false });

  useEffect(() => {
    if (!report?.found || !projectId || !locationId || !latestAlgRunId) {
      setLatestRawData({ runId: "", rows: [], source: null, loading: false });
      return undefined;
    }
    let active = true;
    setLatestRawData({ runId: latestAlgRunId, rows: [], source: null, loading: true });
    fetchTrjAnalyticsRows({
      project_id: projectId,
      location_id: locationId,
      run_trans_id: latestAlgRunId,
    }).then((source) => {
      if (!active) return;
      setLatestRawData({
        runId: latestAlgRunId,
        rows: buildTrjAnalyticsRows(source),
        source,
        loading: false,
      });
    }).catch(() => {
      if (active) setLatestRawData({ runId: latestAlgRunId, rows: [], source: null, loading: false });
    });
    return () => {
      active = false;
    };
  }, [latestAlgRunId, locationId, projectId, report?.found]);

  const toggle = () => {
    if (!open) reload();
    setOpen((prev) => !prev);
  };

  return (
    <div className={`rounded-2xl border p-3 sm:p-4 ${theme.cardInner}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>ALG Report</span>
        <ViewButton open={open} loading={loading} onClick={toggle} d={d} />
        <AlgAllFlowButton projectId={projectId} ready={Boolean(report?.found)} d={d} />
        {report?.found ? (
          <ModifiedReportButton
            disabled={latestRawData.loading || latestRawData.runId !== latestAlgRunId || !latestRawData.rows.length}
            d={d}
            projectId={projectId}
            locationIds={[locationId].filter(Boolean)}
            analyticsRows={latestRawData.rows}
            validationResult={latestRawData.source}
            analyticsSource={latestRawData.source}
            savedAlgLocations={report.locations || []}
          />
        ) : null}
      </div>
      {open ? (
        <div className="mt-3" aria-live="polite">
          <AlgReportBody report={report} locationId={locationId} loading={loading} error={error} d={d} theme={theme} />
        </div>
      ) : null}
    </div>
  );
}
