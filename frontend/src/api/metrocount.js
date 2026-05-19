import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  timeout: 600000,
});

function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

export async function processMetrocountTxt(file, projectRef, requestId, movementOverride) {
  const form = new FormData();
  form.append("file", file);
  if (projectRef) form.append("project_ref", projectRef);
  if (movementOverride) form.append("movement_override", movementOverride);
  const { data } = await api.post("/metrocount/process", form, {
    headers: { ...correlationHeaders(requestId) },
  });
  return data;
}
