import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  timeout: 600000,
});

function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

export async function waitForJob(jobId, requestId, timeoutMs = 600000, pollIntervalMs = 1500) {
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
