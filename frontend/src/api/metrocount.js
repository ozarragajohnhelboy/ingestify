import axios from "axios";
import { waitForJob } from "./jobs.js";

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
  if (movementOverride) {
    const parts = movementOverride.split("/");
    if (parts.length === 2) {
      form.append("movement_dir_1", parts[0]);
      form.append("movement_dir_2", parts[1]);
    } else {
      form.append("movement_override", movementOverride);
    }
  }
  const { data } = await api.post("/metrocount/process/async", form, {
    headers: { ...correlationHeaders(requestId) },
  });
  const status = await waitForJob(data.job_id, requestId);
  return status.result || {};
}

export async function checkMetrocountExisting(fileNames, projectRef, requestId) {
  const payload = {
    file_names: fileNames,
    project_ref: projectRef || null,
  };
  const { data } = await api.post("/metrocount/existing", payload, {
    headers: { ...correlationHeaders(requestId) },
  });
  return data;
}
