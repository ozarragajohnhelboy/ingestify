import { api } from "./client.js";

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
    timeout: 60000,
    signal,
  });
  return data;
}

/** Project-wide BT files for All Flow (all location indexes), not explorer-filtered. */
export async function fetchBtAllFlow(projectId) {
  const { data } = await api.get("/ops/bt-all-flow", {
    params: { project_id: projectId },
    timeout: 120000,
  });
  return data;
}

export async function fetchMcRawFile(transId) {
  const { data } = await api.get(`/ops/metrocount/raw-file/${encodeURIComponent(transId)}`);
  return data;
}
