import axios from "axios";
import { waitForJob } from "./jobs.js";
import { getCreatedBy } from "./ad.js";

const api = axios.create({
  baseURL: "/api",
  timeout: 600000,
});

// Attach X-Created-By header when an AD user has been resolved.
api.interceptors.request.use((config) => {
  const user = getCreatedBy();
  if (user) config.headers["X-Created-By"] = user;
  return config;
});

function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

function applyMovementFields(form, movementOverride) {
  if (!movementOverride) return;
  const parts = movementOverride.split("/");
  if (parts.length === 2) {
    form.append("movement_dir_1", parts[0]);
    form.append("movement_dir_2", parts[1]);
  } else {
    form.append("movement_override", movementOverride);
  }
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isTransientAxiosError(err) {
  const status = err?.response?.status;
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  // Retry network-layer failures that have no HTTP response.
  return Boolean(err?.code) && !status;
}

export async function processMetrocountBulk(files, projectRef, requestId, movementOverride, options = {}) {
  const {
    maxAttempts = 3,
    initialBackoffMs = 300,
  } = options;

  const form = new FormData();
  for (const file of files || []) {
    form.append("files", file);
  }
  if (projectRef) form.append("project_ref", projectRef);
  applyMovementFields(form, movementOverride);

  let attempt = 0;
  while (attempt < maxAttempts) {
    try {
      const { data } = await api.post("/metrocount/process/bulk", form, {
        headers: { ...correlationHeaders(requestId) },
      });
      return data;
    } catch (err) {
      attempt += 1;
      if (attempt >= maxAttempts || !isTransientAxiosError(err)) {
        throw err;
      }
      const delayMs = initialBackoffMs * (2 ** (attempt - 1));
      await sleep(delayMs + Math.floor(Math.random() * 120));
    }
  }

  throw new Error("MetroCount bulk upload exhausted retries");
}

export async function processMetrocountBulkAsync(files, projectRef, requestId, movementOverride, options = {}) {
  const {
    maxAttempts = 4,
    initialBackoffMs = 500,
  } = options;

  const form = new FormData();
  for (const file of files || []) {
    form.append("files", file);
  }
  if (projectRef) form.append("project_ref", projectRef);
  applyMovementFields(form, movementOverride);

  let attempt = 0;
  while (attempt < maxAttempts) {
    try {
      const { data } = await api.post("/metrocount/process/bulk/async", form, {
        headers: { ...correlationHeaders(requestId) },
      });
      return data;
    } catch (err) {
      attempt += 1;
      if (attempt >= maxAttempts || !isTransientAxiosError(err)) {
        throw err;
      }
      const delayMs = initialBackoffMs * (2 ** (attempt - 1));
      await sleep(delayMs + Math.floor(Math.random() * 180));
    }
  }

  throw new Error("MetroCount async bulk upload exhausted retries");
}

export async function processMetrocountTxt(file, projectRef, requestId, movementOverride) {
  const form = new FormData();
  form.append("file", file);
  if (projectRef) form.append("project_ref", projectRef);
  applyMovementFields(form, movementOverride);
  const { data } = await api.post("/metrocount/process/async", form, {
    headers: { ...correlationHeaders(requestId) },
  });
  const status = await waitForJob(data.job_id, requestId);
  return status.result || {};
}

export async function checkMetrocountExisting(fileNames, projectRef, requestId, fileHashes = null) {
  const payload = {
    file_names: fileNames,
    project_ref: projectRef || null,
    file_hashes: fileHashes || null,
  };
  let attempt = 0;
  const maxAttempts = 3;
  const initialBackoffMs = 250;
  while (attempt < maxAttempts) {
    try {
      const { data } = await api.post("/metrocount/existing", payload, {
        headers: { ...correlationHeaders(requestId) },
      });
      return data;
    } catch (err) {
      attempt += 1;
      if (attempt >= maxAttempts || !isTransientAxiosError(err)) {
        throw err;
      }
      const delayMs = initialBackoffMs * (2 ** (attempt - 1));
      await sleep(delayMs + Math.floor(Math.random() * 120));
    }
  }

  throw new Error("MetroCount existing-file check exhausted retries");
}

export async function validateMetrocountBulk(files, requestId, options = {}) {
  const {
    maxAttempts = 2,
    initialBackoffMs = 250,
  } = options;

  const form = new FormData();
  for (const file of files || []) {
    form.append("files", file);
  }

  let attempt = 0;
  while (attempt < maxAttempts) {
    try {
      const { data } = await api.post("/metrocount/validate/bulk", form, {
        headers: { ...correlationHeaders(requestId) },
      });
      return data;
    } catch (err) {
      attempt += 1;
      if (attempt >= maxAttempts || !isTransientAxiosError(err)) {
        throw err;
      }
      const delayMs = initialBackoffMs * (2 ** (attempt - 1));
      await sleep(delayMs + Math.floor(Math.random() * 120));
    }
  }

  throw new Error("MetroCount pre-upload validation exhausted retries");
}
