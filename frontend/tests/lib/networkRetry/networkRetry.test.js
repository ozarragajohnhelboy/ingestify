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
  withNetworkRetryWindow,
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
});
