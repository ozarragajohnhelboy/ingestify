import { api } from "./client.js";

function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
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
export async function listFailedJobs(jobType, limit = 25) {
  const params = { limit };
  if (jobType) params.job_type = jobType;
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
    if (typeof options.shouldAbort === "function" && options.shouldAbort()) {
      const abortErr = new Error("MetroCount upload retry requested.");
      abortErr.code = "MC_RETRY_ABORT";
      throw abortErr;
    }
    try {
      const { data } = await api.get(`/jobs/${jobId}`, {
        headers: correlationHeaders(requestId),
      });
      if (options.onUpdate) options.onUpdate(data);
      if (data.status === "completed" || data.status === "failed" || data.status === "canceled") {
        return data;
      }
    } catch (err) {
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
