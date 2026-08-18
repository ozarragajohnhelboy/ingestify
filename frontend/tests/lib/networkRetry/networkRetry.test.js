import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const probeUploadConnectivity = vi.fn(async () => true);

vi.mock("@/lib/connectivityProbe.js", () => ({
  probeUploadConnectivity: (...args) => probeUploadConnectivity(...args),
  browserReportsOnline: () =>
    typeof navigator === "undefined" || navigator.onLine !== false,
}));

import {
  NETWORK_RETRY_WINDOW_MS,
  formatNetworkWaitRemaining,
  isRetryableNetworkError,
  retryDelayMsFromError,
  withNetworkRetryWindow,
  withTransientStatusRetry,
} from "@/lib/networkRetry.js";

describe("networkRetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    probeUploadConnectivity.mockReset();
    probeUploadConnectivity.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("formats remaining time as m:ss", () => {
    expect(formatNetworkWaitRemaining(5 * 60 * 1000)).toBe("5:00");
    expect(formatNetworkWaitRemaining(90_500)).toBe("1:30");
    expect(formatNetworkWaitRemaining(0)).toBe("0:00");
  });

  it("detects retryable axios/fetch network errors", () => {
    expect(isRetryableNetworkError({ code: "ERR_NETWORK" })).toBe(true);
    expect(isRetryableNetworkError({ response: { status: 503 } })).toBe(true);
    expect(isRetryableNetworkError({ response: { status: 429 } })).toBe(true);
    expect(isRetryableNetworkError({ name: "AbortError" })).toBe(false);
    expect(isRetryableNetworkError({ response: { status: 400 } })).toBe(false);
  });

  it("retries until success within the window", async () => {
    let calls = 0;
    const waiting = [];
    const promise = withNetworkRetryWindow(
      async () => {
        calls += 1;
        if (calls < 3) throw new TypeError("Failed to fetch");
        return "ok";
      },
      {
        onWaiting: (state) => waiting.push(state),
      }
    );

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("ok");
    expect(calls).toBe(3);
    expect(waiting.some((state) => state.waiting)).toBe(true);
    expect(waiting.at(-1)).toEqual({ waiting: false, remainingMs: NETWORK_RETRY_WINDOW_MS });
  });

  it("times out after the reconnect window and surfaces retryable error code", async () => {
    probeUploadConnectivity.mockResolvedValue(false);
    const promise = withNetworkRetryWindow(async () => {
      throw new TypeError("Failed to fetch");
    });

    const assertion = expect(promise).rejects.toMatchObject({
      code: "NETWORK_RETRY_TIMEOUT",
      message: expect.stringMatching(/60 seconds|unavailable/i),
    });

    await vi.advanceTimersByTimeAsync(NETWORK_RETRY_WINDOW_MS + 5000);
    await assertion;
  });

  it("resumes promptly once connectivity probe succeeds", async () => {
    let calls = 0;
    probeUploadConnectivity.mockResolvedValue(false);

    const promise = withNetworkRetryWindow(async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("Failed to fetch");
      return "ok";
    });

    await vi.advanceTimersByTimeAsync(500);
    probeUploadConnectivity.mockResolvedValue(true);
    await vi.advanceTimersByTimeAsync(2500);
    await expect(promise).resolves.toBe("ok");
    expect(calls).toBe(2);
  });

  it("computes 429 backoff from Retry-After or exponential delay", () => {
    expect(retryDelayMsFromError({ response: { headers: { "retry-after": "2" } } }, 0)).toBe(2000);
    expect(retryDelayMsFromError({ response: { headers: { "Retry-After": "1500" } } }, 0)).toBe(1500);
    expect(retryDelayMsFromError({}, 0, { baseMs: 400, maxMs: 8000 })).toBe(400);
    expect(retryDelayMsFromError({}, 3, { baseMs: 400, maxMs: 8000 })).toBe(3200);
    expect(retryDelayMsFromError({}, 10, { baseMs: 400, maxMs: 8000 })).toBe(8000);
  });

  it("retries transient HTTP statuses without probing connectivity", async () => {
    let calls = 0;
    const waiting = [];
    const promise = withTransientStatusRetry(
      async () => {
        calls += 1;
        if (calls < 3) {
          const err = new Error("Too many requests");
          err.response = { status: 429, headers: { "retry-after": "1" } };
          throw err;
        }
        return "session";
      },
      { onWaiting: (state) => waiting.push(state) },
    );

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("session");
    expect(calls).toBe(3);
    expect(waiting.some((state) => state.waiting)).toBe(true);
    expect(probeUploadConnectivity).not.toHaveBeenCalled();
  });

  it("does not retry non-transient HTTP errors", async () => {
    const err = new Error("bad request");
    err.response = { status: 400 };
    await expect(withTransientStatusRetry(async () => {
      throw err;
    })).rejects.toBe(err);
  });
});
