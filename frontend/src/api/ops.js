import { api } from "./client.js";
import {
  readBtProjectLocationsCache,
  writeBtProjectLocationsCache,
} from "../lib/btDataVisualLoad.js";
import { withAtrLocIdentity } from "../lib/flowCompareCore.js";

export async function fetchAppInfo() {
  const { data } = await api.get("/ops/app-info");
  return data;
}

export async function fetchUnifiedAnalytics(payload, signal) {
  const { data } = await api.post("/ops/analytics-search", payload, {
    timeout: 120000,
    signal,
  });
  return data;
}

export async function fetchProjectLocations(projectId, signal) {
  const { data } = await api.get("/ops/project-locations", {
    params: { project_id: projectId },
    timeout: 120000,
    signal,
  });
  return data;
}

function withAtrIdentity(payload) {
  return payload ? { ...payload, locations: withAtrLocIdentity(payload.locations) } : payload;
}

/** Cache-first project locations (localStorage) for instant All Flow map / street preview. ATR pins come back as a001. */
export async function fetchProjectLocationsCached(projectId, signal) {
  const pid = String(projectId || "").trim();
  if (!pid) return { project_id: "", locations: [] };
  const cached = readBtProjectLocationsCache(pid);
  if (cached) {
    void fetchProjectLocations(pid)
      .then((fresh) => {
        if (fresh?.locations?.length) writeBtProjectLocationsCache(pid, fresh);
      })
      .catch(() => {});
    return withAtrIdentity(cached);
  }
  const data = await fetchProjectLocations(pid, signal);
  if (data?.locations?.length) writeBtProjectLocationsCache(pid, data);
  return withAtrIdentity(data);
}

/** Project-wide BT files for All Flow (all location indexes), not explorer-filtered. */
export async function fetchBtAllFlow(projectId) {
  const { data } = await api.get("/ops/bt-all-flow", {
    params: { project_id: projectId },
    timeout: 120000,
  });
  return data;
}

/** ATR/ADT through-volumes read from the project's TRJ uploads (one file per a00N). */
export async function fetchBtAtrFlow(projectId) {
  const { data } = await api.get("/ops/bt-atr-flow", {
    params: { project_id: projectId },
    timeout: 120000,
  });
  return data;
}

/** Finished ALG report for the selected TRJ upload run, or latest per location when omitted. */
export async function fetchProjectAlgReport(projectId, runTransId = "") {
  const { data } = await api.get("/ops/alg-report-saved", {
    params: { project_id: projectId, ...(runTransId ? { run_trans_id: runTransId } : {}) },
    timeout: 120000,
  });
  return data;
}

/** Saved All Flow layout from dim_loc.payload (pins / arrows / renames / slot overrides). */
export async function fetchAllFlowState(projectId, signal) {
  const { data } = await api.get("/ops/all-flow-state", {
    params: { project_id: projectId },
    timeout: 60000,
    signal,
  });
  return data;
}

/** Persist All Flow layout into each location's dim_loc.payload. */
export async function saveAllFlowState(projectId, state, { modifiedBy, keepalive = false } = {}) {
  const body = {
    project_id: projectId,
    state: state || {},
    modified_by: modifiedBy || undefined,
  };
  if (keepalive && typeof fetch === "function") {
    const token = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("bt_jwt") : null;
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      const response = await fetch("/api/ops/all-flow-state", {
        method: "PUT",
        headers,
        body: JSON.stringify(body),
        keepalive: true,
      });
      if (!response.ok) return { ok: false };
    } catch {
      return { ok: false };
    }
    return { ok: true };
  }
  const { data } = await api.put("/ops/all-flow-state", body, {
    timeout: 60000,
  });
  return data;
}

/** TMC overlay counts from All Flow Save. ATR counts come back on the ALG fetch. */
export async function fetchAllFlowEdits(projectId, signal) {
  const { data } = await api.get("/ops/all-flow-edits", {
    params: { project_id: projectId },
    timeout: 60000,
    signal,
  });
  return data;
}

/** Overwrite deliverable counts with the All Flow working copy. */
export async function saveAllFlowEdits(projectId, edits, { createdBy } = {}) {
  const { data } = await api.put("/ops/all-flow-edits", {
    project_id: projectId,
    edits: edits || [],
    created_by: createdBy || undefined,
  }, {
    timeout: 120000,
  });
  return data;
}

export async function fetchMcRawFile(transId) {
  const { data } = await api.get(`/ops/metrocount/raw-file/${encodeURIComponent(transId)}`);
  return data;
}
