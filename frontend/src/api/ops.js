import { api } from "./client.js";

export async function fetchAppInfo() {
  const { data } = await api.get("/ops/app-info");
  return data;
}

export async function fetchUnifiedAnalytics(payload) {
  const { data } = await api.post("/ops/analytics-search", payload, { timeout: 120000 });
  return data;
}

export async function fetchBtAnalytics(payload) {
  const { data } = await api.post("/ops/bt-analytics-search", payload, { timeout: 120000 });
  return data;
}
