import { api } from "./client.js";

export async function fetchAppInfo() {
  const { data } = await api.get("/ops/app-info");
  return data;
}
