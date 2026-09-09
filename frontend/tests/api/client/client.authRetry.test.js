// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { isRetriableUnauthorized, retryAfterAuthRecover } from "@/api/client.js";

vi.mock("@/api/ad.js", () => ({
  recoverAuthAfter401: vi.fn(),
}));

describe("api auth retry", () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("retries a 401 after auth recover and attaches the new token", async () => {
    const { recoverAuthAfter401 } = await import("@/api/ad.js");
    recoverAuthAfter401.mockResolvedValue(true);
    sessionStorage.setItem("bt_jwt", "fresh-token");

    const request = vi.fn().mockResolvedValue({ ok: true });
    const error = {
      response: { status: 401 },
      config: { headers: { Authorization: "Bearer stale-token" }, url: "/upload/validate-csvs" },
    };

    await expect(retryAfterAuthRecover(error, request)).resolves.toEqual({ ok: true });
    expect(error.config._authRetry).toBe(true);
    expect(error.config.headers.Authorization).toBe("Bearer fresh-token");
    expect(request).toHaveBeenCalledWith(error.config);
    expect(sessionStorage.getItem("bt_jwt")).toBe("fresh-token");
  });

  it("does not retry a 401 that already recovered once", () => {
    expect(isRetriableUnauthorized({
      response: { status: 401 },
      config: { _authRetry: true },
    })).toBe(false);
  });

  it("drops the JWT only when recover fails and the token is still the one that failed", async () => {
    const { recoverAuthAfter401 } = await import("@/api/ad.js");
    recoverAuthAfter401.mockResolvedValue(false);
    sessionStorage.setItem("bt_jwt", "stale-token");

    const error = {
      response: { status: 401 },
      config: { headers: { Authorization: "Bearer stale-token" } },
    };

    await expect(retryAfterAuthRecover(error, vi.fn())).rejects.toBe(error);
    expect(sessionStorage.getItem("bt_jwt")).toBeNull();
  });
});
