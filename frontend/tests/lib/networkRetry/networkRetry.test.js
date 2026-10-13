import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const probeUploadConnectivity = vi.fn(async () => true);

vi.mock("@/lib/connectivityProbe.js", () => ({
  probeUploadConnectivity: (...args) => probeUploadConnectivity(...args),
  browserReportsOnline: () =>
    typeof navigator === "undefined" || navigator.onLine !== false,
}));

import {
  NETWORK_RETRY_WINDOW_MS,
  createNetworkWaitProgressHandler,
  formatNetworkWaitRemaining,
  isNetworkInterruptionError,
  isRawUploadNetworkBanner,
  isRawUploadNetworkFailure,
  isRetryableNetworkError,
  isTransientHttpStatus,
  rawUploadNetworkPanelActive,
  retryDelayMsFromError,
  shouldBlockBtUploadWhileCsvValidating,
  shouldShowBtPreUploadValidationLoading,
  shouldShowBtPreUploadValidationReport,
  shouldShowRawUploadBannerAlert,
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

  it("flags transient HTTP statuses and interruption-shaped errors", () => {
    expect(isTransientHttpStatus(429)).toBe(true);
    expect(isTransientHttpStatus(500)).toBe(true);
    expect(isTransientHttpStatus(400)).toBe(false);
    expect(isNetworkInterruptionError({ code: "NETWORK_INTERRUPTED" })).toBe(true);
    expect(isNetworkInterruptionError({ response: { status: 503 } })).toBe(false);
    expect(isNetworkInterruptionError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkInterruptionError({ message: "connection reset by peer" })).toBe(true);
    expect(isNetworkInterruptionError(null)).toBe(false);
    expect(isRetryableNetworkError({ code: "ERR_NETWORK" })).toBe(true);
    expect(isRetryableNetworkError({ response: { status: 503 } })).toBe(true);
    expect(isRetryableNetworkError({ response: { status: 429 } })).toBe(true);
    expect(isRetryableNetworkError({ name: "AbortError" })).toBe(false);
    expect(isRetryableNetworkError({ response: { status: 400 } })).toBe(false);
    expect(isRetryableNetworkError({ retryable: true })).toBe(true);
    expect(isRetryableNetworkError({ response: { status: 200 } })).toBe(false);
  });

  it("skips progress updates when the wait state is not active", () => {
    const setUploadProgress = vi.fn();
    const onWaiting = createNetworkWaitProgressHandler(setUploadProgress);
    onWaiting({ waiting: false, remainingMs: 0 });
    expect(setUploadProgress).not.toHaveBeenCalled();
  });

  it("aborts the network retry window when the signal is already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      withNetworkRetryWindow(async () => "ok", { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("updates upload progress while waiting for network recovery", () => {
    const setUploadProgress = vi.fn((updater) => updater({ activeLabel: "Uploading", networkWaiting: false }));
    const onWaiting = createNetworkWaitProgressHandler(setUploadProgress);
    onWaiting({ waiting: true, remainingMs: 45_000 });
    expect(setUploadProgress).toHaveBeenCalled();
    const next = setUploadProgress.mock.calls.at(-1)[0]({ activeLabel: "Uploading" });
    expect(next.activeLabel).toMatch(/Waiting for connection/);
    expect(next.networkWaiting).toBe(true);
    onWaiting({ waiting: false, remainingMs: 0 });
  });

  it("exhausts transient status retries after max attempts", async () => {
    vi.useFakeTimers();
    const err = new Error("service unavailable");
    err.response = { status: 503 };
    let calls = 0;
    const promise = withTransientStatusRetry(
      async () => {
        calls += 1;
        throw err;
      },
      { maxAttempts: 2 },
    );
    const assertion = expect(promise).rejects.toBe(err);
    await vi.runAllTimersAsync();
    await assertion;
    expect(calls).toBe(2);
    vi.useRealTimers();
  });

  it("aborts transient retries when the signal is already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const err = new Error("service unavailable");
    err.response = { status: 503 };
    await expect(
      withTransientStatusRetry(async () => {
        throw err;
      }, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("aborts network retry waits when the signal is cancelled mid-backoff", async () => {
    const controller = new AbortController();
    const err = new Error("rate limited");
    err.response = { status: 429, headers: {} };
    const promise = withTransientStatusRetry(
      async () => {
        throw err;
      },
      { signal: controller.signal, maxAttempts: 5 },
    );
    await vi.advanceTimersByTimeAsync(50);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("treats generic fetch failures without a response as retryable", () => {
    expect(isRetryableNetworkError({ message: "Failed to fetch" })).toBe(true);
  });

  it("ignores network wait updates when upload progress is not initialized", () => {
    const setUploadProgress = vi.fn((updater) => updater(null));
    const onWaiting = createNetworkWaitProgressHandler(setUploadProgress);
    onWaiting({ waiting: true, remainingMs: 30_000 });
    expect(setUploadProgress.mock.calls[0][0](null)).toBeNull();
  });

  it("reads Retry-After from fetch-style header objects", () => {
    expect(
      retryDelayMsFromError({ response: { headers: { get: () => "3" } } }, 0),
    ).toBe(3000);
  });

  it("falls back to exponential backoff when Retry-After is not a number", () => {
    expect(
      retryDelayMsFromError({ response: { headers: { "retry-after": "soon" } } }, 2, {
        baseMs: 400,
        maxMs: 8000,
      }),
    ).toBe(1600);
    expect(retryDelayMsFromError({ response: { headers: {} } }, 1, { baseMs: 400, maxMs: 8000 })).toBe(
      800,
    );
  });

  it("throws last error when maxAttempts is zero", async () => {
    await expect(withTransientStatusRetry(async () => "unused", { maxAttempts: 0 })).rejects.toBeUndefined();
  });

  it("classifies raw upload network failures and banner copy", () => {
    expect(isRawUploadNetworkFailure({ code: "NETWORK_INTERRUPTED" })).toBe(true);
    expect(isRawUploadNetworkFailure({ code: "NETWORK_RETRY_TIMEOUT" })).toBe(false);
    expect(isRawUploadNetworkFailure({ code: "ERR_NETWORK" })).toBe(true);
    expect(isRawUploadNetworkFailure({ response: { status: 503 } })).toBe(false);
    expect(isRawUploadNetworkFailure({ response: { status: 400 } })).toBe(false);

    expect(isRawUploadNetworkBanner({ summary: "Network interruption detected" })).toBe(true);
    expect(isRawUploadNetworkBanner({ summary: "No internet connection" })).toBe(true);
    expect(isRawUploadNetworkBanner({ findings: ["connection lost"] })).toBe(true);
    expect(isRawUploadNetworkBanner({ summary: "All good" })).toBe(false);
    expect(isRawUploadNetworkBanner(null)).toBe(false);

    expect(rawUploadNetworkPanelActive({ networkInterruptionActive: true })).toBe(true);
    expect(rawUploadNetworkPanelActive({ networkRetryActive: true })).toBe(true);
    expect(rawUploadNetworkPanelActive({ metrocountNetworkIssueActive: true })).toBe(true);
    expect(rawUploadNetworkPanelActive({})).toBe(false);

    expect(shouldShowRawUploadBannerAlert({ bannerAlert: { summary: "x" } })).toBe(true);
    expect(shouldShowRawUploadBannerAlert({
      networkInterruptionActive: true,
      bannerAlert: { summary: "Network interruption detected" },
    })).toBe(false);
    expect(shouldShowRawUploadBannerAlert({
      networkInterruptionActive: true,
      bannerAlert: { summary: "CSV validation failed" },
    })).toBe(true);
    expect(shouldShowRawUploadBannerAlert({ bannerAlert: null })).toBe(false);

    expect(shouldShowBtPreUploadValidationLoading({
      isBtUpload: true,
      csvValidating: true,
      fileItems: [{}],
      btFolderValid: true,
      btFolderValidation: { plottableCsv: 2 },
    })).toBe(true);
    expect(shouldShowBtPreUploadValidationLoading({
      isBtUpload: true,
      csvValidating: true,
      fileItems: [{}],
      btFolderValid: true,
      btFolderValidation: { plottableCsv: 0 },
    })).toBe(false);
    expect(shouldShowBtPreUploadValidationLoading({
      isBtUpload: true,
      csvValidating: false,
      fileItems: [{}],
      btFolderValid: true,
      btFolderValidation: { plottableCsv: 2 },
    })).toBe(false);

    expect(shouldShowBtPreUploadValidationReport({
      isBtUpload: true,
      csvValidating: false,
      bannerAlert: { locationReport: { locations: [] } },
    })).toBe(true);
    expect(shouldShowBtPreUploadValidationReport({
      isBtUpload: true,
      csvValidating: true,
      bannerAlert: { locationReport: { locations: [] } },
    })).toBe(false);
    expect(shouldShowBtPreUploadValidationReport({
      isBtUpload: false,
      csvValidating: false,
      bannerAlert: { locationReport: { locations: [] } },
    })).toBe(false);

    expect(shouldShowBtPreUploadValidationLoading({
      isBtUpload: true,
      csvValidating: true,
      fileItems: [],
      btFolderValid: true,
      btFolderValidation: { plottableCsv: 2 },
    })).toBe(false);
    expect(shouldShowBtPreUploadValidationLoading({
      isBtUpload: true,
      csvValidating: true,
      fileItems: [],
      btPrecheckProgress: { done: 12, total: 400, label: "Reading selected folder…" },
    })).toBe(true);
    expect(shouldShowBtPreUploadValidationLoading({
      isBtUpload: true,
      csvValidating: true,
      fileItems: [{}],
      btFolderValid: false,
      btFolderValidation: { plottableCsv: 2 },
    })).toBe(false);
    expect(shouldShowBtPreUploadValidationLoading({
      isBtUpload: true,
      csvValidating: true,
      fileItems: [{}],
      btFolderValid: true,
    })).toBe(false);
    expect(shouldShowBtPreUploadValidationLoading({
      isBtUpload: false,
      csvValidating: true,
      fileItems: [{}],
      btFolderValid: true,
      btFolderValidation: { plottableCsv: 2 },
    })).toBe(false);

    expect(shouldBlockBtUploadWhileCsvValidating({
      isBtUpload: true,
      csvValidating: true,
    })).toBe(true);
    expect(shouldBlockBtUploadWhileCsvValidating({
      isBtUpload: true,
      csvValidating: false,
    })).toBe(false);
    expect(shouldBlockBtUploadWhileCsvValidating({
      isBtUpload: false,
      csvValidating: true,
    })).toBe(false);
  });
});
