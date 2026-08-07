import { api } from "./client.js";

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
  return Boolean(err?.code) && !status;
}

function isAbortError(err) {
  if (!err) return false;
  if (err.name === "AbortError" || err.name === "CanceledError") return true;
  const code = String(err.code || "").toUpperCase();
  return code === "ERR_CANCELED" || code === "ABORT_ERR";
}

/** Sync bulk MetroCount ingest (ingestify InsertPubSub). */
export async function processMetrocountBulk(files, projectRef, requestId, movementOverride, options = {}) {
  const {
    maxAttempts = 4,
    initialBackoffMs = 500,
    forceNewVersion = false,
    signal = null,
    /** Fail-fast timeout for a single attempt (ms). Null keeps the shared API default. */
    timeout = null,
  } = options;

  const form = new FormData();
  // Append scalar fields before files so multipart parsers always see them.
  if (forceNewVersion) form.append("force_new_version", "true");
  if (projectRef) form.append("project_ref", projectRef);
  applyMovementFields(form, movementOverride);
  for (const file of files || []) {
    form.append("files", file);
  }

  let attempt = 0;
  while (attempt < maxAttempts) {
    if (signal?.aborted) {
      const aborted = new Error("MetroCount upload aborted.");
      aborted.code = "ERR_CANCELED";
      aborted.name = "CanceledError";
      throw aborted;
    }
    try {
      const requestConfig = {
        headers: { ...correlationHeaders(requestId) },
        signal: signal || undefined,
      };
      if (timeout != null) requestConfig.timeout = timeout;
      const { data } = await api.post("/metrocount/process/bulk", form, requestConfig);
      return data;
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
      attempt += 1;
      if (attempt >= maxAttempts || !isTransientAxiosError(err)) {
        throw err;
      }
      const delayMs = initialBackoffMs * (2 ** (attempt - 1));
      await sleep(delayMs + Math.floor(Math.random() * 180));
    }
  }

  throw new Error("MetroCount bulk upload exhausted retries");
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
