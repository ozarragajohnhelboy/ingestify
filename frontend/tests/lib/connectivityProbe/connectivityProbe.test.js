import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  browserReportsOnline,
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
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (id) => clearInterval(id),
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

  it("startUploadConnectivityWatch fires onLost when browser goes offline", async () => {
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({ onLost, intervalMs: 10_000 });
    navigator.onLine = false;
    window.addEventListener.mock.calls.find(([event]) => event === "offline")?.[1]();
    expect(onLost).toHaveBeenCalledTimes(1);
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
    fetch
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ status: 204 });
    const onLost = vi.fn();
    const stop = startUploadConnectivityWatch({
      onLost,
      intervalMs: 10_000,
      probeTimeoutMs: 50,
      failuresBeforeLost: 2,
    });
    await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(onLost).not.toHaveBeenCalled();
    stop();
  });
});
