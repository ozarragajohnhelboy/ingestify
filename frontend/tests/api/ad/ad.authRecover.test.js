// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { recoverAuthAfter401, tokenNeedsRefresh } from "@/api/ad.js";

function makeJwt(expSecFromNow) {
  const payload = {
    username: "tester",
    exp: Math.floor(Date.now() / 1000) + expSecFromNow,
  };
  const json = btoa(JSON.stringify(payload)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return `eyJhbGciOiJub25lIn0.${json}.sig`;
}

describe("tokenNeedsRefresh", () => {
  it("is true when expiry is under one hour away", () => {
    expect(tokenNeedsRefresh(makeJwt(10 * 60))).toBe(true);
  });

  it("is true for an already-expired token", () => {
    expect(tokenNeedsRefresh(makeJwt(-60))).toBe(true);
  });

  it("is false when expiry is far away", () => {
    expect(tokenNeedsRefresh(makeJwt(8 * 60 * 60))).toBe(false);
  });
});

describe("recoverAuthAfter401", () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns true after a successful refresh and stores the new token", async () => {
    sessionStorage.setItem("bt_jwt", "old-token");
    vi.stubGlobal("fetch", vi.fn());
    const { default: axios } = await import("axios");
    vi.spyOn(axios, "post").mockResolvedValue({ data: { token: "new-token", user: { username: "t" } } });

    await expect(recoverAuthAfter401()).resolves.toBe(true);
    expect(sessionStorage.getItem("bt_jwt")).toBe("new-token");
  });

  it("coalesces overlapping recoveries into one refresh call", async () => {
    sessionStorage.setItem("bt_jwt", "old-token");
    const { default: axios } = await import("axios");
    let resolvePost;
    const post = vi.spyOn(axios, "post").mockImplementation(
      () => new Promise((resolve) => {
        resolvePost = resolve;
      }),
    );

    const first = recoverAuthAfter401();
    const second = recoverAuthAfter401();
    resolvePost({ data: { token: "new-token", user: { username: "t" } } });
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
