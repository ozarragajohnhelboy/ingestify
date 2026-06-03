import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  timeout: 30000,
});

export async function fetchAppInfo() {
  const { data } = await api.get("/ops/app-info");
  return data;
}
