import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  browserReportsOnline,
  confirmNoInternetConnection,
  probeInternetConnectivity,
  probeUploadConnectivity,
  startUploadConnectivityWatch,
} from "@/lib/connectivityProbe.js";

describe("connectivityProbe", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("sessionStorage", {
      getItem: vi.fn(() => ""),
    });
    vi.stubGlobal("window", {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("browserReportsOnline respects navigator.onLine", () => {
    navigator.onLine = false;
    expect(browserReportsOnline()).toBe(false);
    navigator.onLine = true;
    expect(browserReportsOnline()).toBe(true);
  });

  it("probeUploadConnectivity returns false when browser is offline", async () => {
    navigator.onLine = false;
    await expect(probeUploadConnectivity()).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("probeUploadConnectivity returns true when /api/health responds", async () => {
    fetch.mockResolvedValue({ status: 200 });
    await expect(probeUploadConnectivity()).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/health\?probe=/),
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("probeUploadConnectivity sends the bearer token when present", async () => {
    sessionStorage.getItem.mockReturnValue("jwt-token");
    fetch.mockResolvedValue({ status: 401 });
    await expect(probeUploadConnectivity()).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/health\?probe=/),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer jwt-token" }),
      }),
    );
  });

  it("probeUploadConnectivity returns false when fetch throws", async () => {
    fetch.mockRejectedValue(new Error("network down"));
    await expect(probeUploadConnectivity()).resolves.toBe(false);
  });

  it("probeUploadConnectivity falls back to navigator state when fetch is unavailable", async () => {
    vi.stubGlobal("fetch", undefined);
    await expect(probeUploadConnectivity()).resolves.toBe(true);
    navigator.onLine = false;
    await expect(probeUploadConnectivity()).resolves.toBe(false);
  });

  it("probeUploadConnectivity works without AbortController support", async () => {
    vi.stubGlobal("AbortController", undefined);
    fetch.mockResolvedValue({ status: 204 });
    await expect(probeUploadConnectivity(5)).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/health\?probe=/),
      expect.objectContaining({ signal: undefined }),
    );
  });

  it("probeInternetConnectivity returns true when any public endpoint succeeds", async () => {
    fetch.mockResolvedValue({});
    await expect(probeInternetConnectivity()).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/www\.gstatic\.com\/generate_204/),
      expect.objectContaining({ mode: "no-cors" }),
    );
  });

  it("probeInternetConnectivity returns false when all endpoints fail", async () => {
    fetch.mockRejectedValue(new Error("offline"));
    await expect(probeInternetConnectivity()).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("probeInternetConnectivity returns false when fetch is unavailable", async () => {
    vi.stubGlobal("fetch", undefined);
    await expect(probeInternetConnectivity()).resolves.toBe(false);
  });

  it("confirmNoInternetConnection is true when the browser reports offline", async () => {
    navigator.onLine = false;
    await expect(confirmNoInternetConnection()).resolves.toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("startUploadConnectivityWatch fires onLost when browser goes offline", async () => {
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({ onLost, intervalMs: 10_000 });
    navigator.onLine = false;
    window.addEventListener.mock.calls.find(([event]) => event === "offline")?.[1]();
    await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1));
    stop();
  });

  it("startUploadConnectivityWatch ignores offline events while internet probes still succeed", async () => {
    fetch.mockResolvedValue({});
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({ onLost, intervalMs: 10_000 });
    navigator.onLine = true;
    window.addEventListener.mock.calls.find(([event]) => event === "offline")?.[1]();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onLost).not.toHaveBeenCalled();
    stop();
  });

  it("startUploadConnectivityWatch can probe public internet endpoints", async () => {
    fetch.mockRejectedValue(new Error("offline"));
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({
      onLost,
      intervalMs: 10_000,
      probeTimeoutMs: 50,
      failuresBeforeLost: 1,
      probe: "internet",
    });
    await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/www\.gstatic\.com\/generate_204/),
      expect.objectContaining({ mode: "no-cors" }),
    );
    stop();
  });

  it("startUploadConnectivityWatch can probe /api/health instead of the public internet", async () => {
    fetch.mockRejectedValue(new Error("offline"));
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({
      onLost,
      intervalMs: 10_000,
      probeTimeoutMs: 50,
      failuresBeforeLost: 1,
      probe: "app",
    });
    await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/health\?probe=/),
      expect.any(Object),
    );
    stop();
  });

  it("startUploadConnectivityWatch resets failure count after a successful probe", async () => {
    vi.useFakeTimers();
    fetch
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ status: 204 });
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({
      onLost,
      intervalMs: 100,
      probeTimeoutMs: 50,
      failuresBeforeLost: 2,
      probe: "app",
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(onLost).not.toHaveBeenCalled();
    stop();
    vi.useRealTimers();
  });

  it("startUploadConnectivityWatch chains probes and clears the timer on stop", async () => {
    vi.useFakeTimers();
    fetch.mockResolvedValue({ status: 204 });
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({ onLost, intervalMs: 100, probeTimeoutMs: 50, probe: "app" });

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(onLost).not.toHaveBeenCalled();

    stop();
    vi.useRealTimers();
  });

  it("startUploadConnectivityWatch fires onLost once even if callback throws", async () => {
    const onLost = vi.fn(() => {
      throw new Error("listener crash");
    });
    const stop = startUploadConnectivityWatch({ onLost, intervalMs: 10_000 });

    navigator.onLine = false;
    const offlineListener = window.addEventListener.mock.calls.find(
      ([event]) => event === "offline",
    )?.[1];
    offlineListener?.();
    offlineListener?.();

    await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1));
    stop();
  });

  it("startUploadConnectivityWatch detects offline during a periodic check", async () => {
    vi.useFakeTimers();
    fetch.mockResolvedValue({ status: 204 });
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({ onLost, intervalMs: 100, probeTimeoutMs: 50, probe: "app" });

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    navigator.onLine = false;
    await vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1));

    stop();
    vi.useRealTimers();
  });

  it("startUploadConnectivityWatch reschedules while a probe is still running", async () => {
    vi.useRealTimers();
    let resolveSlowProbe;
    fetch
      .mockResolvedValueOnce({ status: 204 })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSlowProbe = resolve;
          }),
      )
      .mockResolvedValue({ status: 204 });
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({
      onLost,
      intervalMs: 30,
      probeTimeoutMs: 5000,
      probe: "app",
      failuresBeforeLost: 99,
    });

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => {
      setTimeout(resolve, 45);
    });
    expect(fetch.mock.calls.length).toBe(2);

    resolveSlowProbe?.({ status: 204 });
    await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(onLost).not.toHaveBeenCalled();

    stop();
  });

  it("exports debounced upload watch timing constants", async () => {
    const mod = await import("@/lib/connectivityProbe.js");
    expect(mod.UPLOAD_CONNECTIVITY_WATCH_INTERVAL_MS).toBeGreaterThanOrEqual(1000);
    expect(mod.UPLOAD_CONNECTIVITY_PROBE_TIMEOUT_MS).toBeGreaterThanOrEqual(1000);
    expect(mod.UPLOAD_CONNECTIVITY_FAILURES_BEFORE_LOST).toBeGreaterThanOrEqual(2);
  });

  it("startUploadConnectivityWatch with periodicProbe false does not poll /api/health", async () => {
    fetch.mockRejectedValue(new Error("offline"));
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({
      onLost,
      periodicProbe: false,
      intervalMs: 50,
      probeTimeoutMs: 50,
      failuresBeforeLost: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(fetch).not.toHaveBeenCalled();
    expect(onLost).not.toHaveBeenCalled();
    navigator.onLine = false;
    window.addEventListener.mock.calls.find(([event]) => event === "offline")?.[1]();
    await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1));
    stop();
  });

  it("startUploadConnectivityWatch defaults to app probe with debounced failures", async () => {
    fetch.mockRejectedValue(new Error("offline"));
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({
      onLost,
      intervalMs: 50,
      probeTimeoutMs: 50,
      failuresBeforeLost: 3,
    });
    await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(onLost).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/health\?probe=/),
      expect.any(Object),
    );
    stop();
  });

  it("startUploadConnectivityWatch reschedules when a periodic check overlaps an in-flight probe", async () => {
    vi.useFakeTimers();
    let resolveProbe;
    fetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveProbe = resolve;
        }),
    );
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({
      onLost,
      intervalMs: 50,
      probeTimeoutMs: 5000,
      probe: "app",
    });

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(50);
    expect(fetch).toHaveBeenCalledTimes(1);

    resolveProbe?.({ status: 204 });
    await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(onLost).not.toHaveBeenCalled();
    stop();
    vi.useRealTimers();
  });

  it("startUploadConnectivityWatch does not fire onLost when only /api/health fails but internet works", async () => {
    fetch.mockImplementation((url) => {
      if (String(url).includes("/api/health")) {
        return Promise.reject(new Error("backend busy"));
      }
      return Promise.resolve({});
    });
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({
      onLost,
      intervalMs: 50,
      probeTimeoutMs: 50,
      failuresBeforeLost: 2,
    });
    await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(4));
    expect(onLost).not.toHaveBeenCalled();
    stop();
  });
});
