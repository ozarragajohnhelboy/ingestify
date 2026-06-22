import { api } from "./client.js";

function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

function browserIsOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function likelyNetworkPollError(err) {
  const msg = String(err?.message || "").toLowerCase();
  const code = String(err?.code || "").toUpperCase();
  return (
    code === "ERR_NETWORK" ||
    msg.includes("network error") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed")
  );
}

export function jobConnectionLostError(jobId) {
  const err = new Error("Internet connection lost while waiting for the job.");
  err.code = "JOB_CONNECTION_LOST";
  err.jobId = jobId;
  return err;
}

export function jobNotFoundError(jobId) {
  const err = new Error(`Async job not found: ${jobId}`);
  err.code = "JOB_NOT_FOUND";
  err.jobId = jobId;
  return err;
}

export function jobWaitAbortedError(jobId) {
  const err = new Error("Stopped waiting for the job.");
  err.code = "JOB_WAIT_ABORTED";
  err.jobId = jobId;
  return err;
}

function waitForJobViaSse(jobId, timeoutMs = 600000, options = {}) {
  return new Promise((resolve, reject) => {
    const source = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      source.close();
      reject(new Error(`Timed out waiting for job ${jobId}`));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      source.close();
    };

    source.addEventListener("status", (event) => {
      if (!options.onUpdate) return;
      try {
        options.onUpdate(JSON.parse(event.data));
      } catch {
        // Ignore malformed progress updates; terminal handling below still applies.
      }
    });

    source.addEventListener("done", (event) => {
      settled = true;
      cleanup();
      try {
        resolve(JSON.parse(event.data));
      } catch (err) {
        reject(new Error(`Invalid SSE payload for job ${jobId}: ${String(err)}`));
      }
    });

    source.addEventListener("error", (event) => {
      if (options.resilient && !event?.data) {
        return;
      }
      settled = true;
      cleanup();
      try {
        const payload = event?.data ? JSON.parse(event.data) : null;
        const detail = payload?.error || "SSE stream error";
        reject(new Error(detail));
      } catch {
        reject(new Error("SSE stream error"));
      }
    });

    source.onerror = () => {
      if (options.resilient && !settled) {
        return;
      }
      cleanup();
      reject(new Error("SSE disconnected"));
    };
  });
}

/**
 * @param {"upload_plot"|"trj_ingest"|"metrocount_process"} jobType
 * @param {number} [limit]
 */
export async function listFailedJobs(jobType, limit = 25, projectId = "") {
  const params = { limit };
  if (jobType) params.job_type = jobType;
  if (projectId) params.project_id = projectId;
  const { data } = await api.get("/jobs/failed", { params });
  return data;
}

export async function waitForJob(jobId, requestId, timeoutMs = 600000, pollIntervalMs = 1500, options = {}) {
  // Polling is the safest default across reverse proxies; SSE remains opt-in.
  if (options.useSse === true && !options.forcePolling && typeof EventSource !== "undefined") {
    try {
      return await waitForJobViaSse(jobId, timeoutMs, options);
    } catch {
      // Fall back to polling for environments where SSE is blocked/interrupted.
    }
  }

  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (options.signal?.aborted) {
      throw jobWaitAbortedError(jobId);
    }
    if (typeof options.shouldAbort === "function" && options.shouldAbort()) {
      const abortErr = new Error("MetroCount upload retry requested.");
      abortErr.code = "MC_RETRY_ABORT";
      throw abortErr;
    }
    if (options.failOnOffline && browserIsOffline()) {
      throw jobConnectionLostError(jobId);
    }
    try {
      const requestOptions = {
        headers: correlationHeaders(requestId),
      };
      if (options.signal) requestOptions.signal = options.signal;
      const pollRequestTimeoutMs = Number(options.pollRequestTimeoutMs);
      if (Number.isFinite(pollRequestTimeoutMs) && pollRequestTimeoutMs > 0) {
        requestOptions.timeout = pollRequestTimeoutMs;
      }
      const { data } = await api.get(`/jobs/${jobId}`, requestOptions);
      if (options.onUpdate) options.onUpdate(data);
      if (data.status === "completed" || data.status === "failed" || data.status === "canceled") {
        return data;
      }
    } catch (err) {
      if (options.signal?.aborted) {
        throw jobWaitAbortedError(jobId);
      }
      if (options.failOnNotFound && err?.response?.status === 404) {
        throw jobNotFoundError(jobId);
      }
      if (
        (options.failOnOffline && browserIsOffline()) ||
        (options.failOnNetworkError && likelyNetworkPollError(err))
      ) {
        throw jobConnectionLostError(jobId);
      }
      if (!options.resilient) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

export async function cancelJob(jobId, requestId, reason = "Canceled by user.") {
  const { data } = await api.post(
    `/jobs/${encodeURIComponent(jobId)}/cancel`,
    { reason },
    { headers: correlationHeaders(requestId), timeout: 30000 }
  );
  return data;
}

export async function abandonJobForRetry(jobId, requestId, reason = "Previous job abandoned for retry.") {
  const { data } = await api.post(
    `/jobs/${encodeURIComponent(jobId)}/abandon-for-retry`,
    { reason },
    { headers: correlationHeaders(requestId), timeout: 30000 }
  );
  return data;
}

export function cancelJobOnPageClose(jobId, requestId, reason = "Canceled because the app tab was closed.") {
  const cleanJobId = String(jobId || "").trim();
  if (!cleanJobId || typeof fetch === "undefined") return false;

  const headers = {
    "Content-Type": "application/json",
    ...correlationHeaders(requestId),
  };
  const token = sessionStorage.getItem("bt_jwt");
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    fetch(`/api/jobs/${encodeURIComponent(cleanJobId)}/cancel`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reason }),
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}
