import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client.js";
import { waitForJob } from "./jobs.js";

vi.mock("./client.js", () => ({
  api: {
    get: vi.fn(),
  },
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("waitForJob connection loss handling", () => {
  it("fails before polling when the browser is offline and failOnOffline is enabled", async () => {
    vi.stubGlobal("navigator", { onLine: false });

    await expect(
      waitForJob("job-offline", "request-1", 1000, 1, {
        resilient: true,
        failOnOffline: true,
      })
    ).rejects.toMatchObject({
      code: "JOB_CONNECTION_LOST",
      jobId: "job-offline",
    });
    expect(api.get).not.toHaveBeenCalled();
  });

  it("fails on network poll errors when failOnNetworkError is enabled", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    api.get.mockRejectedValueOnce(Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" }));

    await expect(
      waitForJob("job-network", "request-2", 1000, 1, {
        resilient: true,
        failOnNetworkError: true,
      })
    ).rejects.toMatchObject({
      code: "JOB_CONNECTION_LOST",
      jobId: "job-network",
    });
  });

  it("fails on missing jobs when failOnNotFound is enabled", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    api.get.mockRejectedValueOnce({ response: { status: 404 } });

    await expect(
      waitForJob("job-missing", "request-3", 1000, 1, {
        resilient: true,
        failOnNotFound: true,
      })
    ).rejects.toMatchObject({
      code: "JOB_NOT_FOUND",
      jobId: "job-missing",
    });
  });

  it("aborts the wait without polling when the signal is already aborted", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    const controller = new AbortController();
    controller.abort();

    await expect(
      waitForJob("job-aborted", "request-4", 1000, 1, {
        resilient: true,
        signal: controller.signal,
      })
    ).rejects.toMatchObject({
      code: "JOB_WAIT_ABORTED",
      jobId: "job-aborted",
    });
    expect(api.get).not.toHaveBeenCalled();
  });

  it("stops polling once the signal aborts mid-wait", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    const controller = new AbortController();
    api.get.mockImplementation(async () => {
      controller.abort();
      const err = new Error("canceled");
      err.code = "ERR_CANCELED";
      throw err;
    });

    await expect(
      waitForJob("job-mid", "request-5", 1000, 1, {
        resilient: true,
        signal: controller.signal,
      })
    ).rejects.toMatchObject({
      code: "JOB_WAIT_ABORTED",
      jobId: "job-mid",
    });
    expect(api.get).toHaveBeenCalledTimes(1);
  });
});
