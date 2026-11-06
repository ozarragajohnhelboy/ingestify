import { useEffect, useMemo, useRef, useState } from "react";
import McAnalytics from "./McAnalytics.jsx";
import TrjAnalytics from "./TrjAnalytics.jsx";
import AnalyticsAlgReport from "./AnalyticsAlgReport.jsx";
import AnalyticsSearchForm from "./AnalyticsSearchForm.jsx";
import { BtDataVisualPanel } from "./BtDataVisual.jsx";
import SegmentedTabs from "./SegmentedTabs.jsx";
import { fetchUnifiedAnalytics, fetchProjectLocations } from "../api/ops.js";
import { fetchTrjAnalyticsRows, validateTrjJobTransData } from "../api/upload.js";
import { DELIVERABLE_ANALYTICS_EXPLORER_ENABLED } from "../lib/featureFlags.js";
import { METROCOUNT_NO_PROJECT_ID } from "../lib/uploadConstants.js";
import {
  analyticsLocationOptions,
  buildTrjAnalyticsRows,
  locationExistsInOptions,
  mergeTrjValidationWithAnalytics,
} from "../lib/trjAnalyticsRows.js";
import { sanitizeTrjIdInput, buildBtDestinationPrefix, parseProjectInput } from "../lib/uploadClassification.js";
import { startBtCatalogSeriesHydration } from "../lib/btDataVisualLoad.js";
import {
  buildUploadSnapshots,
  filterFilesAsOfSnapshot,
  formatUploadedAt,
  uploadedAtEpoch,
} from "../lib/uploadHistory.js";
import {
  buildDeliverableMcAnalyticsRows,
  buildDeliverableTrjAnalyticsRows,
} from "../lib/deliverableAnalyticsRows.js";

function apiErrorDetail(err) {
  const detail = err?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail.trim();
  if (Array.isArray(detail) && detail.length) {
    const first = detail[0];
    if (typeof first === "string") return first;
    if (first && typeof first === "object" && first.msg) return String(first.msg);
  }
  return "";
}

function isRequestCanceled(err) {
  return err?.code === "ERR_CANCELED" || err?.name === "CanceledError" || err?.name === "AbortError";
}

function toGeneralWarning(err, fallback) {
  if (isRequestCanceled(err)) return "";
  const status = err?.response?.status;
  const detail = apiErrorDetail(err);
  if (status === 404) return detail || fallback;
  if (status === 400) return detail || "Please check the values entered and try again.";
  return detail || "Something went wrong loading analytics. Please try again.";
}

function searchOverridesLocationId(overrides) {
  // Ignore DOM/React events from onClick={onSearch} mistaken wiring.
  if (!overrides || typeof overrides !== "object" || "nativeEvent" in overrides) {
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(overrides, "locationId")) {
    return undefined;
  }
  return overrides.locationId;
}

const TAB_META = {
  metrocount: { id: "metrocount", label: "Metrocount", badge: "MC" },
  trj: { id: "trj", label: "TRJ", badge: "TRJ" },
  bt: { id: "bt", label: "BT", badge: "BT" },
  deliverable: { id: "deliverable", label: "Deliverable", badge: "DLV" },
};

export default function UnifiedAnalyticsDashboard({ d, theme, active = true }) {
  const [projectId, setProjectId] = useState("");
  const [projectIdNotApplicable, setProjectIdNotApplicable] = useState(false);
  const [locationId, setLocationId] = useState("");
  const [sourceScope, setSourceScope] = useState("raw");
  const [activeTab, setActiveTab] = useState("metrocount");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  // "Uploaded At" history selections (null = latest upload).
  const [mcUploadedAt, setMcUploadedAt] = useState(null);
  const [btUploadedAt, setBtUploadedAt] = useState(null);
  const [dlvUploadedAt, setDlvUploadedAt] = useState(null);
  const [trjRunSwitching, setTrjRunSwitching] = useState(false);
  const [locationOptions, setLocationOptions] = useState([]);
  const [locationOptionsLoading, setLocationOptionsLoading] = useState(false);
  const [locationOptionsProjectId, setLocationOptionsProjectId] = useState("");
  const searchAbortRef = useRef(null);
  const btSeriesGenRef = useRef(0);
  const [btHydratedFiles, setBtHydratedFiles] = useState(null);
  const [btSeriesLoading, setBtSeriesLoading] = useState(false);
  const [btSeriesLoadingPercent, setBtSeriesLoadingPercent] = useState(0);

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

  const deliverableFiles = useMemo(() => {
    if (!DELIVERABLE_ANALYTICS_EXPLORER_ENABLED) return [];
    return Array.isArray(result?.deliverable?.files) ? result.deliverable.files : [];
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

  const btFiles = useMemo(() => {
    const base = Array.isArray(result?.bt?.files) ? result.bt.files : [];
    if (btHydratedFiles?.length) return btHydratedFiles;
    return base;
  }, [result, btHydratedFiles]);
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
        // Key by full object path so Day 3 / Day 4 same basenames stay separate.
        // Basename-only keys were collapsing multi-day CSVs into 3 files flat under 001.
        nameOf: (file) => file.object_name || file.file_name,
        createdAtOf: (file) => file.created_at,
        snapshotEpoch: snapshot.epoch,
        // BT GCS re-uploads only: …/Cars-001(10).csv vs (11) → keep one per path.
        // Do not enable for MetroCount/PRN or TRJ.
        collapseGcsAppend: true,
      }),
    };
  }, [result, btFiles, btSnapshots, btSelectedUploadedAt]);

  const dlvSnapshots = useMemo(
    () => buildUploadSnapshots(deliverableFiles.map((file) => file.created_at)),
    [deliverableFiles],
  );
  const dlvSelectedUploadedAt = dlvUploadedAt && dlvSnapshots.some((s) => s.value === dlvUploadedAt)
    ? dlvUploadedAt
    : (dlvSnapshots[0]?.value ?? "");
  const dlvVisibleFiles = useMemo(() => {
    if (!dlvSnapshots.length) return deliverableFiles;
    const snapshot = dlvSnapshots.find((s) => s.value === dlvSelectedUploadedAt) || dlvSnapshots[0];
    return filterFilesAsOfSnapshot(deliverableFiles, {
      nameOf: (file) => file.file_name || file.trans_id,
      createdAtOf: (file) => file.created_at,
      snapshotEpoch: snapshot.epoch,
    });
  }, [deliverableFiles, dlvSnapshots, dlvSelectedUploadedAt]);

  const deliverableMcRows = useMemo(() => {
    if (!DELIVERABLE_ANALYTICS_EXPLORER_ENABLED) return [];
    return buildDeliverableMcAnalyticsRows(dlvVisibleFiles, {
      projectId: result?.project_id,
      locationId: result?.location_id,
    });
  }, [dlvVisibleFiles, result?.project_id, result?.location_id]);

  const deliverableTrjRows = useMemo(() => {
    if (!DELIVERABLE_ANALYTICS_EXPLORER_ENABLED) return [];
    return buildDeliverableTrjAnalyticsRows(dlvVisibleFiles, {
      projectId: result?.project_id,
      locationId: result?.location_id,
    });
  }, [dlvVisibleFiles, result?.project_id, result?.location_id]);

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
      const withRows = trj?.analytics_rows_included
        ? trj
        : mergeTrjValidationWithAnalytics(
            trj,
            await fetchTrjAnalyticsRows({
              project_id: result.project_id,
              location_id: result.location_id,
              run_trans_id: runTransId || trj?.run_trans_id,
              file_count: trj?.files_checked,
            }),
          );
      setResult((prev) => (prev ? { ...prev, trj: withRows } : prev));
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
    if (activeTab === "deliverable" && dlvSnapshots.length > 1) {
      return {
        badge: TAB_META.deliverable.badge,
        value: dlvSelectedUploadedAt,
        options: dlvSnapshots.map((s) => ({ value: s.value, label: s.label })),
        onChange: setDlvUploadedAt,
        busy: false,
      };
    }
    return null;
  })();

  const availableTabs = useMemo(() => {
    const serverTabs = Array.isArray(result?.available_upload_types)
      ? result.available_upload_types.filter(
          (tab) => tab in TAB_META && (tab !== "deliverable" || DELIVERABLE_ANALYTICS_EXPLORER_ENABLED),
        )
      : [];
    if (serverTabs.length > 0) return serverTabs;

    const fallback = [];
    if (metrocountRows.length > 0) fallback.push("metrocount");
    if (trjAnalyticsRows.length > 0) fallback.push("trj");
    if (result?.bt && !result.bt?.error) fallback.push("bt");
    if (DELIVERABLE_ANALYTICS_EXPLORER_ENABLED && deliverableFiles.length > 0) fallback.push("deliverable");
    return fallback;
  }, [result, metrocountRows, trjAnalyticsRows, deliverableFiles.length]);

  useEffect(() => {
    if (!availableTabs.length) return;
    if (!availableTabs.includes(activeTab)) {
      setActiveTab(availableTabs[0]);
    }
  }, [activeTab, availableTabs]);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const catalog = result?.bt?.files;
    if (!result?.project_id || !Array.isArray(catalog) || !catalog.length) {
      setBtHydratedFiles(null);
      setBtSeriesLoading(false);
      setBtSeriesLoadingPercent(0);
      return undefined;
    }
    const projectSegments = parseProjectInput(result.project_id);
    const destinationPrefix = buildBtDestinationPrefix(projectSegments);
    if (!destinationPrefix) return undefined;
    const projectCode =
      projectSegments?.length > 0
        ? projectSegments.join("-")
        : String(result.project_id || "").trim();

    setBtSeriesLoading(true);
    setBtSeriesLoadingPercent(0);
    setBtHydratedFiles(catalog);

    const { promise, gen } = startBtCatalogSeriesHydration({
      catalogFiles: catalog,
      projectCode,
      destinationPrefix,
      genRef: btSeriesGenRef,
      requestIdPrefix: "explorer",
      onProgress: (progress) => {
        if (gen !== btSeriesGenRef.current) return;
        setBtSeriesLoadingPercent(Math.max(0, Math.min(100, Number(progress?.percent) || 0)));
      },
      onBatch: (merged) => {
        if (gen !== btSeriesGenRef.current) return;
        setBtHydratedFiles([...merged]);
      },
    });

    void promise
      .catch(() => {})
      .finally(() => {
        if (gen === btSeriesGenRef.current) {
          setBtSeriesLoading(false);
          setBtSeriesLoadingPercent(100);
        }
      });

    return () => {
      btSeriesGenRef.current += 1;
    };
  }, [result?.project_id, result?.location_id, result?.bt?.files]);

  function onProjectIdInput(value) {
    const sanitized = sanitizeTrjIdInput(value);
    setProjectId(sanitized);
    const nextPid = sanitized.trim();
    if (!nextPid || (locationOptionsProjectId && nextPid !== locationOptionsProjectId)) {
      setLocationId("");
      setLocationOptions([]);
      setLocationOptionsProjectId("");
    }
  }

  function onProjectIdNotApplicableInput(checked) {
    setProjectIdNotApplicable(checked);
    setLocationId("");
    setLocationOptions([]);
    setLocationOptionsProjectId("");
  }

  function onLocationIdInput(value) {
    setLocationId(sanitizeTrjIdInput(value));
  }

  function onSourceScopeChange(next) {
    const scope = next === "deliverable" ? "deliverable" : "raw";
    if (scope === sourceScope) return;
    setSourceScope(scope);
    setResult(null);
    setError("");
    setActiveTab(scope === "deliverable" ? "deliverable" : "metrocount");
    setMcUploadedAt(null);
    setBtUploadedAt(null);
    setDlvUploadedAt(null);
  }

  function onClear() {
    searchAbortRef.current?.abort();
    btSeriesGenRef.current += 1;
    setBtHydratedFiles(null);
    setBtSeriesLoading(false);
    setBtSeriesLoadingPercent(0);
    setProjectId("");
    setProjectIdNotApplicable(false);
    setLocationId("");
    setLocationOptions([]);
    setLocationOptionsProjectId("");
    setResult(null);
    setError("");
    setActiveTab(sourceScope === "deliverable" ? "deliverable" : "metrocount");
    setMcUploadedAt(null);
    setBtUploadedAt(null);
    setDlvUploadedAt(null);
    setLoading(false);
    setLocationOptionsLoading(false);
  }

  async function onSearch(overrides = {}) {
    const pid = projectIdNotApplicable
      ? METROCOUNT_NO_PROJECT_ID
      : sanitizeTrjIdInput(projectId).trim();
    const overrideLid = searchOverridesLocationId(overrides);
    const lid = sanitizeTrjIdInput(
      overrideLid !== undefined ? overrideLid : locationId
    ).trim();
    const pidLabel = projectIdNotApplicable ? "this project" : `project "${pid}"`;
    if (!pid) {
      setError("Project ID is required.");
      return;
    }

    searchAbortRef.current?.abort();
    btSeriesGenRef.current += 1;
    setBtHydratedFiles(null);
    setBtSeriesLoading(false);
    setBtSeriesLoadingPercent(0);
    const controller = new AbortController();
    searchAbortRef.current = controller;

    if (!lid) {
      setLoading(true);
      setError("");
      setLocationOptionsLoading(true);
      try {
        const payload = await fetchProjectLocations(pid, controller.signal);
        if (controller.signal.aborted) return;
        const options = analyticsLocationOptions(payload?.locations);
        if (!options.length) {
          setError(`No location IDs were found for ${pidLabel}.`);
          setLocationOptions([]);
          setLocationOptionsProjectId("");
          return;
        }
        setLocationOptions(options);
        setLocationOptionsProjectId(pid);
      } catch (err) {
        if (isRequestCanceled(err) || controller.signal.aborted) return;
        setError(toGeneralWarning(err, `No location IDs were found for ${pidLabel}.`));
      } finally {
        if (searchAbortRef.current === controller) {
          setLoading(false);
          setLocationOptionsLoading(false);
        }
      }
      return;
    }

    setLoading(true);
    setError("");
    try {
      // Validate location belongs to this project before the heavy analytics-search.
      // Mismatched IDs used to feel "stuck" on Searching while waiting on that path.
      let options = [];
      setLocationOptionsLoading(true);
      try {
        const payload = await fetchProjectLocations(pid, controller.signal);
        if (controller.signal.aborted) return;
        options = analyticsLocationOptions(payload?.locations);
        if (options.length) setLocationOptions(options);
        setLocationOptionsProjectId(pid);
      } finally {
        if (searchAbortRef.current === controller) {
          setLocationOptionsLoading(false);
        }
      }

      if (!options.length) {
        setError(`No location IDs were found for ${pidLabel}.`);
        setResult(null);
        return;
      }
      if (!locationExistsInOptions(options, lid)) {
        setError(`Location ID '${lid}' was not found for ${pidLabel}.`);
        setResult(null);
        return;
      }

      const payload = await fetchUnifiedAnalytics(
        {
          project_id: pid,
          location_id: lid,
          source_scope: sourceScope,
          // Keep explorer aligned with the unified analytics backend:
          // include all direction files so Metrocount rows are not dropped by
          // narrow recent-file limits when source records exist.
          include_all_direction_files: true,
        },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setResult(payload);
      setMcUploadedAt(null);
      setBtUploadedAt(null);
      setDlvUploadedAt(null);
      const types = Array.isArray(payload?.available_upload_types) ? payload.available_upload_types : [];
      if (sourceScope === "deliverable") {
        setActiveTab("deliverable");
      } else if (types.length && !types.includes(activeTab)) {
        setActiveTab(types[0]);
      }
    } catch (err) {
      if (isRequestCanceled(err) || controller.signal.aborted) return;
      setError(toGeneralWarning(err, "No analytics were found for this project/location."));
      setResult(null);
    } finally {
      if (searchAbortRef.current === controller) {
        setLoading(false);
        setLocationOptionsLoading(false);
      }
    }
  }

  function onSelectLocationOption(locIndex) {
    const lid = sanitizeTrjIdInput(locIndex);
    setLocationId(lid);
    void onSearch({ locationId: lid });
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
        onClear={onClear}
        loading={loading}
        d={d}
        theme={theme}
        projectPlaceholder="26-360050 or 26-NYS72"
        locationLabel="Location / Custom ID"
        locationPlaceholder="001"
        buttonLabel={
          loading
            ? locationOptionsLoading
              ? "Loading Locations..."
              : "Searching..."
            : "Search Analytics"
        }
        locationOptions={locationOptions}
        onSelectLocationOption={onSelectLocationOption}
        sourceScope={sourceScope}
        onSourceScopeChange={onSourceScopeChange}
        showSourceScope={DELIVERABLE_ANALYTICS_EXPLORER_ENABLED}
        notice={
          DELIVERABLE_ANALYTICS_EXPLORER_ENABLED
            ? sourceScope === "deliverable"
              ? "Searching uploaded final deliverable data only."
              : "Searching raw source uploads only (MC / TRJ / BT)."
            : "Review and analyze data extracted directly from uploaded source files. This view does not reflect uploaded final deliverable data."
        }
      />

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
                    d ? "bg-[#081423] border-[#2b4b76] text-slate-100 focus:border-sky-500/70" : "bg-[#f4f7fb] border-[#c5d0de] text-slate-800 focus:border-blue-500"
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

          {availableTabs.length > 1 ? (
            <div className={`rounded-2xl border p-3 sm:p-4 ${theme.cardInner}`}>
              <SegmentedTabs
                tabs={availableTabs.map((tabId) => {
                  const tab = TAB_META[tabId];
                  return { id: tab.id, label: tab.label, badge: tab.badge };
                })}
                activeId={activeTab}
                onChange={setActiveTab}
                d={d}
              />
            </div>
          ) : null}

          {availableTabs.length === 0 ? (
            <div className={`rounded-2xl border p-3 sm:p-4 ${theme.cardInner}`}>
              <p className={`text-sm ${theme.textSub}`}>
                {sourceScope === "deliverable"
                  ? "No deliverable analytics found for this project/location."
                  : "No raw files found for this project/location."}
              </p>
            </div>
          ) : null}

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
            <AnalyticsAlgReport
              projectId={result.project_id}
              locationId={result.location_id}
              runTransId={result?.trj?.run_trans_id || ""}
              d={d}
              theme={theme}
            />
          ) : null}

          {activeTab === "trj" && availableTabs.includes("trj") ? (
            trjAnalyticsRows.length > 0 ? (
              <TrjAnalytics
                key={result?.trj?.run_trans_id || "latest"}
                analyticsRows={trjAnalyticsRows}
                d={d}
                validationResult={result.trj}
                projectId={result.project_id}
                locationId={result.location_id}
              />
            ) : (
              <p className={`text-sm ${theme.textSub}`}>No TRJ DB rows found for this project/location.</p>
            )
          ) : null}

          {activeTab === "bt" && availableTabs.includes("bt") ? (
            <BtDataVisualPanel
              projectId={result.project_id}
              destinationPrefix={buildBtDestinationPrefix(parseProjectInput(result.project_id))}
              result={btVisibleResult}
              loading={btSeriesLoading}
              loadingPercent={btSeriesLoadingPercent}
              error={result.bt?.error || null}
              onRecheck={onSearch}
              theme={theme}
              d={d}
              active={active}
            />
          ) : null}

          {activeTab === "deliverable" && availableTabs.includes("deliverable") ? (
            deliverableMcRows.length > 0 || deliverableTrjRows.length > 0 ? (
              <div className="space-y-8">
                {deliverableMcRows.length > 0 ? (
                  <McAnalytics
                    key={`dlv-vol-${result?.project_id || "p"}-${result?.location_id || "l"}-${dlvSelectedUploadedAt || "latest"}`}
                    analyticsRows={deliverableMcRows}
                    d={d}
                    variant="deliverable"
                  />
                ) : null}
                {deliverableTrjRows.length > 0 ? (
                  <div className="space-y-3">
                    {deliverableMcRows.length > 0 ? (
                      <h4 className={`text-xs font-bold uppercase tracking-wider ${theme.textMuted}`}>
                        Speed analytics
                      </h4>
                    ) : null}
                    <TrjAnalytics
                      key={`dlv-spd-${result?.project_id || "p"}-${result?.location_id || "l"}-${dlvSelectedUploadedAt || "latest"}`}
                      analyticsRows={deliverableTrjRows}
                      d={d}
                      variant="deliverable"
                    />
                  </div>
                ) : null}
              </div>
            ) : (
              <p className={`text-sm ${theme.textSub}`}>
                No plottable volume, class, or speed intervals found for this deliverable upload.
              </p>
            )
          ) : null}
        </>
      ) : null}
    </section>
  );
}
