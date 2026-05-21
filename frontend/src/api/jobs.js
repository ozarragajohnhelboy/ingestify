import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  timeout: 600000,
});

function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

function waitForJobViaSse(jobId, timeoutMs = 600000) {
  return new Promise((resolve, reject) => {
    const source = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
    const timer = setTimeout(() => {
      source.close();
      reject(new Error(`Timed out waiting for job ${jobId}`));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      source.close();
    };

    source.addEventListener("done", (event) => {
      cleanup();
      try {
        resolve(JSON.parse(event.data));
      } catch (err) {
        reject(new Error(`Invalid SSE payload for job ${jobId}: ${String(err)}`));
      }
    });

    source.addEventListener("error", (event) => {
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

export async function waitForJob(jobId, requestId, timeoutMs = 600000, pollIntervalMs = 1500) {
  if (typeof EventSource !== "undefined") {
    try {
      return await waitForJobViaSse(jobId, timeoutMs);
    } catch {
      // Fall back to polling for environments where SSE is blocked/interrupted.
    }
  }

  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { data } = await api.get(`/jobs/${jobId}`, {
      headers: correlationHeaders(requestId),
    });
    if (data.status === "completed" || data.status === "failed") {
      return data;
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}
