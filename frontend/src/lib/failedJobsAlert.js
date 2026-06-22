import { listFailedJobs } from "../api/jobs.js";

const JOB_TYPE_LABELS = {
  upload_plot: "BT upload plot",
  trj_ingest: "TRJ ingest",
  metrocount_process: "MetroCount",
};

/**
 * After a flow finishes, surface any other failed async jobs of the same type.
 * Returns a banner payload or null.
 */
export async function buildFailedJobsBanner(jobType, { limit = 10, projectId = "" } = {}) {
  const { jobs } = await listFailedJobs(jobType, limit, projectId);
  if (!jobs?.length) return null;

  const label = JOB_TYPE_LABELS[jobType] || jobType;
  const lines = jobs.slice(0, 5).map((j) => {
    const err = j.error ? `: ${j.error}` : "";
    return `• ${j.job_id}${err}`;
  });
  const extra = jobs.length > 5 ? `\n…and ${jobs.length - 5} more.` : "";

  return {
    summary: `${jobs.length} failed ${label} job(s) need attention.`,
    technical: `${lines.join("\n")}${extra}`,
  };
}
