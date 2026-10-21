import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/client.js", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

import { api } from "@/api/client.js";
import { waitForDeliverableUploadJob } from "@/api/deliverable.js";

describe("waitForDeliverableUploadJob", () => {
  beforeEach(() => {
    api.get.mockReset();
  });

  it("returns saved rows after a status poll 404s", async () => {
    const missing = Object.assign(new Error("Request failed with status code 404"), {
      response: { status: 404, data: { detail: "Upload job not found or expired." } },
    });
    api.get
      .mockRejectedValueOnce(missing)
      .mockResolvedValueOnce({
        data: {
          status: "completed",
          registered: [{ ok: true, uploaded_filename: "26-100004-036_Class.xlsx" }],
          request_id: "req-1",
          total_files: 1,
        },
      });

    const result = await waitForDeliverableUploadJob("job-1", "req-1", {
      pollMs: 0,
      missingJobRetries: 2,
    });

    expect(result.registered).toEqual([
      { ok: true, uploaded_filename: "26-100004-036_Class.xlsx" },
    ]);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("stops after repeated missing-job responses", async () => {
    const missing = Object.assign(new Error("Request failed with status code 404"), {
      response: { status: 404, data: { detail: "Upload job not found or expired." } },
    });
    api.get.mockRejectedValue(missing);

    await expect(
      waitForDeliverableUploadJob("job-1", "req-1", { pollMs: 0, missingJobRetries: 1 })
    ).rejects.toThrow(/status code 404/);
    expect(api.get).toHaveBeenCalledTimes(2);
  });
});
