import { useEffect, useMemo, useState } from "react";
import McAnalytics from "./McAnalytics.jsx";
import TrjAnalytics from "./TrjAnalytics.jsx";
import AnalyticsSearchForm from "./AnalyticsSearchForm.jsx";
import { BtDataVisualPanel } from "./BtDataVisual.jsx";
import SegmentedTabs from "./SegmentedTabs.jsx";
import { fetchUnifiedAnalytics, fetchProjectLocations } from "../api/ops.js";
import { validateTrjJobTransData } from "../api/upload.js";
import { METROCOUNT_NO_PROJECT_ID } from "../lib/uploadConstants.js";
import { buildTrjAnalyticsRows } from "../lib/trjAnalyticsRows.js";
import { sanitizeTrjIdInput } from "../lib/uploadClassification.js";
import {
  buildUploadSnapshots,
  filterFilesAsOfSnapshot,
  formatUploadedAt,
  uploadedAtEpoch,
} from "../lib/uploadHistory.js";

function toGeneralWarning(err, fallback) {
  const status = err?.response?.status;
  if (status === 404) return fallback;
  if (status === 400) return "Please check the values entered and try again.";
  return "Something went wrong loading analytics. Please try again.";
}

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
  // "Uploaded At" history selections (null = latest upload).
  const [mcUploadedAt, setMcUploadedAt] = useState(null);
  const [btUploadedAt, setBtUploadedAt] = useState(null);
  const [trjRunSwitching, setTrjRunSwitching] = useState(false);
  const [locationOptions, setLocationOptions] = useState([]);
  const [locationOptionsLoading, setLocationOptionsLoading] = useState(false);
  const [locationOptionsProjectId, setLocationOptionsProjectId] = useState("");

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

  // ── Upload history ("Uploaded At") per source ───────────────────────────────
  const mcSnapshots = useMemo(
    () => buildUploadSnapshots(metrocountRows.map((row) => row.createdAt)),
    [metrocountRows],
  );
  const mcSelectedUploadedAt = mcUploadedAt && mcSnapshots.some((s) => s.value === mcUploadedAt)
    ? mcUploadedAt
    : (mcSnapshots[0]?.value ?? "");
  const mcVisibleRows = useMemo(() => {
    if (!mcSnapshots.length) return metrocountRows;
    const snapshot = mcSnapshots.find((s) => s.value === mcSelectedUploadedAt) || mcSnapshots[0];
    return filterFilesAsOfSnapshot(metrocountRows, {
      nameOf: (row) => row.fileName,
      createdAtOf: (row) => row.createdAt,
      snapshotEpoch: snapshot.epoch,
    });
  }, [metrocountRows, mcSnapshots, mcSelectedUploadedAt]);

  const btFiles = useMemo(
    () => (Array.isArray(result?.bt?.files) ? result.bt.files : []),
    [result],
  );
  const btSnapshots = useMemo(
    () => buildUploadSnapshots(btFiles.map((file) => file.created_at)),
    [btFiles],
  );
  const btSelectedUploadedAt = btUploadedAt && btSnapshots.some((s) => s.value === btUploadedAt)
    ? btUploadedAt
    : (btSnapshots[0]?.value ?? "");
  const btVisibleResult = useMemo(() => {
    if (!result?.bt || !btSnapshots.length) return result?.bt;
    const snapshot = btSnapshots.find((s) => s.value === btSelectedUploadedAt) || btSnapshots[0];
    return {
      ...result.bt,
      files: filterFilesAsOfSnapshot(btFiles, {
        nameOf: (file) => file.file_name,
        createdAtOf: (file) => file.created_at,
        snapshotEpoch: snapshot.epoch,
        // BT GCS re-uploads only: Cars-001(10)/(11) → keep one version per snapshot.
        // Do not enable for MetroCount/PRN or TRJ.
        collapseGcsAppend: true,
      }),
    };
  }, [result, btFiles, btSnapshots, btSelectedUploadedAt]);

  const trjRuns = useMemo(() => {
    const runs = Array.isArray(result?.trj?.available_runs)
      ? result.trj.available_runs.filter((run) => run?.run_trans_id)
      : [];
    const currentRunId = result?.trj?.run_trans_id;
    if (currentRunId && !runs.some((run) => run.run_trans_id === currentRunId)) {
      runs.push({ run_trans_id: currentRunId, created_at: result?.trj?.run_created_at || null });
    }
    return [...runs].sort((a, b) => uploadedAtEpoch(b.created_at) - uploadedAtEpoch(a.created_at));
  }, [result]);

  async function onSelectTrjRun(runTransId) {
    if (!result || trjRunSwitching || runTransId === result?.trj?.run_trans_id) return;
    setTrjRunSwitching(true);
    try {
      const trj = await validateTrjJobTransData({
        project_id: result.project_id,
        location_id: result.location_id,
        run_trans_id: runTransId,
      });
      setResult((prev) => (prev ? { ...prev, trj } : prev));
    } catch (err) {
      window.alert(toGeneralWarning(err, "The selected upload could not be found."));
    } finally {
      setTrjRunSwitching(false);
    }
  }

  const uploadHistory = (() => {
    if (!result) return null;
    if (activeTab === "metrocount" && mcSnapshots.length > 1) {
      return {
        badge: TAB_META.metrocount.badge,
        value: mcSelectedUploadedAt,
        options: mcSnapshots.map((s) => ({ value: s.value, label: s.label })),
        onChange: setMcUploadedAt,
        busy: false,
      };
    }
    if (activeTab === "trj" && trjRuns.length > 1) {
      return {
        badge: TAB_META.trj.badge,
        value: result?.trj?.run_trans_id || "",
        options: trjRuns.map((run) => ({
          value: run.run_trans_id,
          label: formatUploadedAt(run.created_at),
        })),
        onChange: onSelectTrjRun,
        busy: trjRunSwitching,
      };
    }
    if (activeTab === "bt" && btSnapshots.length > 1) {
      return {
        badge: TAB_META.bt.badge,
        value: btSelectedUploadedAt,
        options: btSnapshots.map((s) => ({ value: s.value, label: s.label })),
        onChange: setBtUploadedAt,
        busy: false,
      };
    }
    return null;
  })();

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
    const sanitized = sanitizeTrjIdInput(value);
    setProjectId(sanitized);
    if (sanitized.trim() !== locationOptionsProjectId) {
      setLocationOptions([]);
      setLocationOptionsProjectId("");
    }
  }

  function onProjectIdNotApplicableInput(checked) {
    setProjectIdNotApplicable(checked);
    setLocationOptions([]);
    setLocationOptionsProjectId("");
  }

  function onLocationIdInput(value) {
    setLocationId(sanitizeTrjIdInput(value));
  }

  async function onSearch() {
    const pid = projectIdNotApplicable
      ? METROCOUNT_NO_PROJECT_ID
      : sanitizeTrjIdInput(projectId).trim();
    const lid = sanitizeTrjIdInput(locationId).trim();
    if (!pid) {
      setError("Project ID is required.");
      return;
    }
    if (!lid) {
      if (projectIdNotApplicable) {
        setError("Location / Custom ID is required.");
        return;
      }
      setLoading(true);
      setError("");
      setLocationOptionsLoading(true);
      try {
        const payload = await fetchProjectLocations(pid);
        const options = Array.isArray(payload?.locations) ? payload.locations : [];
        if (!options.length) {
          setError(`No location IDs were found for project "${pid}".`);
          setLocationOptions([]);
          setLocationOptionsProjectId("");
          return;
        }
        setLocationOptions(options);
        setLocationOptionsProjectId(pid);
      } catch (err) {
        setError(toGeneralWarning(err, `No location IDs were found for project "${pid}".`));
      } finally {
        setLoading(false);
        setLocationOptionsLoading(false);
      }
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
      setMcUploadedAt(null);
      setBtUploadedAt(null);
    } catch (err) {
      setError(toGeneralWarning(err, "No analytics were found for this project/location."));
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  function onSelectLocationOption(locIndex) {
    setLocationId(sanitizeTrjIdInput(locIndex));
  }

  return (
    <section className="space-y-4">
      <AnalyticsSearchForm
        projectId={projectId}
        projectIdNotApplicable={projectIdNotApplicable}
        locationId={locationId}
        onProjectIdChange={onProjectIdInput}
        onProjectIdNotApplicableChange={onProjectIdNotApplicableInput}
        onLocationIdChange={onLocationIdInput}
        onSearch={onSearch}
        loading={loading}
        d={d}
        theme={theme}
        projectPlaceholder="26-360050 or 26-NYS72"
        locationLabel="Location / Custom ID"
        locationPlaceholder="001"
        buttonLabel={locationOptionsLoading ? "Loading Locations..." : "Search Analytics"}
      />

      {locationOptions.length > 0 ? (
        <div className={`rounded-2xl border p-3 sm:p-4 ${theme.cardInner}`}>
          <p className={`text-xs font-semibold uppercase tracking-wider mb-2 ${theme.textMuted}`}>
            {locationOptions.length} location ID{locationOptions.length === 1 ? "" : "s"} found for this project — select one to apply
          </p>
          <select
            value={locationOptions.some((loc) => loc.loc_index === locationId) ? locationId : ""}
            onChange={(event) => {
              if (event.target.value) onSelectLocationOption(event.target.value);
            }}
            className={`w-full sm:w-72 rounded-xl border px-3 py-2.5 text-sm outline-none transition-colors ${
              d ? "bg-[#081423] border-[#2b4b76] text-slate-100 focus:border-sky-500/70" : "bg-white border-slate-300 text-slate-900 focus:border-blue-500"
            }`}
          >
            <option value="" disabled>
              Select a Location ID…
            </option>
            {locationOptions.map((loc) => (
              <option key={loc.loc_id || loc.loc_index} value={loc.loc_index}>
                {loc.loc_index}{loc.address_label ? ` — ${loc.address_label}` : ""}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {error ? (
        <div className={`rounded-xl border px-3 py-2 text-sm ${d ? "border-red-700/50 bg-red-950/20 text-red-300" : "border-red-200 bg-red-50 text-red-700"}`}>
          {error}
        </div>
      ) : null}

      {result ? (
        <>
          {uploadHistory ? (
            <div className={`rounded-2xl border p-3 sm:p-4 ${theme.cardInner}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>
                  Uploaded At
                </span>
                <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${d ? "border-sky-700/50 bg-sky-900/30 text-sky-300" : "border-sky-200 bg-sky-50 text-sky-700"}`}>
                  {uploadHistory.badge}
                </span>
                <select
                  value={uploadHistory.value}
                  onChange={(event) => uploadHistory.onChange(event.target.value)}
                  disabled={uploadHistory.busy}
                  className={`rounded-lg border px-2 py-1.5 text-xs font-medium outline-none transition-colors ${
                    d ? "bg-[#081423] border-[#2b4b76] text-slate-100 focus:border-sky-500/70" : "bg-white border-slate-300 text-slate-900 focus:border-blue-500"
                  } ${uploadHistory.busy ? "opacity-60" : ""}`}
                >
                  {uploadHistory.options.map((option, index) => (
                    <option key={option.value} value={option.value}>
                      {option.label}{index === 0 ? " (latest)" : ""}
                    </option>
                  ))}
                </select>
                <span className={`text-xs ${theme.textSub}`}>
                  {uploadHistory.busy
                    ? "Loading selected upload…"
                    : `${uploadHistory.options.length} uploads found — pick one to view its analytics.`}
                </span>
              </div>
            </div>
          ) : null}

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
            mcVisibleRows.length > 0 ? (
              <McAnalytics
                key={`${result?.project_id || "p"}-${result?.location_id || "l"}-${mcSelectedUploadedAt || "latest"}`}
                analyticsRows={mcVisibleRows}
                d={d}
              />
            ) : (
              <p className={`text-sm ${theme.textSub}`}>No Metrocount DB rows found for this project/location.</p>
            )
          ) : null}

          {activeTab === "trj" && availableTabs.includes("trj") ? (
            trjAnalyticsRows.length > 0 ? (
              <TrjAnalytics
                key={result?.trj?.run_trans_id || "latest"}
                analyticsRows={trjAnalyticsRows}
                d={d}
                validationResult={result.trj}
              />
            ) : (
              <p className={`text-sm ${theme.textSub}`}>No TRJ DB rows found for this project/location.</p>
            )
          ) : null}

          {activeTab === "bt" && availableTabs.includes("bt") ? (
            <BtDataVisualPanel
              projectId={result.project_id}
              result={btVisibleResult}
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
