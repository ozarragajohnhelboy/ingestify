import { describe, expect, it, vi } from "vitest";

vi.mock("@/api/jobs.js", () => ({
  listFailedJobs: vi.fn(),
}));

import { listFailedJobs } from "@/api/jobs.js";
import { buildFailedJobsBanner } from "@/lib/failedJobsAlert.js";

describe("buildFailedJobsBanner", () => {
  it("returns null when no failed jobs", async () => {
    listFailedJobs.mockResolvedValueOnce({ jobs: [] });
    expect(await buildFailedJobsBanner("upload_plot")).toBeNull();
  });

  it("summarizes failed jobs", async () => {
    listFailedJobs.mockResolvedValueOnce({
      jobs: [{ job_id: "job-1", error: "timeout" }],
    });
    const banner = await buildFailedJobsBanner("upload_plot");
    expect(banner.summary).toMatch(/1 failed BT upload plot/);
    expect(banner.technical).toContain("job-1");
    expect(banner.technical).toContain("timeout");
  });

  it("omits error suffix when job has no error text", async () => {
    listFailedJobs.mockResolvedValueOnce({
      jobs: [{ job_id: "job-2" }],
    });
    const banner = await buildFailedJobsBanner("trj_ingest");
    expect(banner.summary).toMatch(/TRJ ingest/);
    expect(banner.technical).toBe("• job-2");
  });

  it("uses raw job type label when unknown", async () => {
    listFailedJobs.mockResolvedValueOnce({
      jobs: [{ job_id: "job-x", error: "boom" }],
    });
    const banner = await buildFailedJobsBanner("custom_job");
    expect(banner.summary).toMatch(/custom_job/);
  });

  it("forwards the project id so unrelated-project failures are excluded", async () => {
    listFailedJobs.mockResolvedValueOnce({ jobs: [] });
    await buildFailedJobsBanner("trj_ingest", { projectId: "25-360104" });
    expect(listFailedJobs).toHaveBeenCalledWith("trj_ingest", 10, "25-360104");
  });

  it("truncates long job lists", async () => {
    listFailedJobs.mockResolvedValueOnce({
      jobs: Array.from({ length: 6 }, (_, i) => ({ job_id: `job-${i}` })),
    });
    const banner = await buildFailedJobsBanner("metrocount_process");
    expect(banner.technical).toMatch(/and 1 more/);
  });
});
