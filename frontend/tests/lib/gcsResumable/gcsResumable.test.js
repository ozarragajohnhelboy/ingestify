import { afterEach, describe, expect, it, vi } from "vitest";
import { mapPool, uploadFileResumable } from "@/lib/gcsResumable.js";

describe("mapPool", () => {
  it("returns an empty array for empty input", async () => {
    await expect(mapPool([], 2, async () => 1)).resolves.toEqual([]);
  });

  it("runs workers with a concurrency cap and preserves order", async () => {
    let inflight = 0;
    let maxInflight = 0;
    const items = [1, 2, 3, 4, 5];
    const results = await mapPool(items, 2, async (item) => {
      inflight += 1;
      maxInflight = Math.max(maxInflight, inflight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inflight -= 1;
      return item * 10;
    });
    expect(results).toEqual([10, 20, 30, 40, 50]);
    expect(maxInflight).toBeLessThanOrEqual(2);
  });
});

describe("uploadFileResumable", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("retries transient HTTP statuses then completes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const file = new File([new Uint8Array(8)], "a.bin");

    await uploadFileResumable("https://example.test/upload", file, { chunkSize: 8 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries GCS 429 responses then completes", async () => {
    const file = new File([new Uint8Array(8)], "a.bin");
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return new Response("slow down", {
            status: 429,
            headers: { "Retry-After": "0" },
          });
        }
        return new Response(null, { status: 200 });
      }),
    );

    await uploadFileResumable("https://example.test/upload", file, { chunkSize: 8 });
    expect(calls).toBe(2);
  });

  it("uses Retry-After values above 99 as milliseconds", async () => {
    const file = new File([new Uint8Array(8)], "a.bin");
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return new Response("slow down", {
            status: 429,
            headers: { "Retry-After": "120" },
          });
        }
        return new Response(null, { status: 200 });
      }),
    );

    await uploadFileResumable("https://example.test/upload", file, { chunkSize: 8 });
    expect(calls).toBe(2);
  });

  it("uploads empty files with a zero-byte PUT", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const onProgress = vi.fn();

    await uploadFileResumable("https://example.test/upload", new File([], "empty.bin"), { onProgress });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.test/upload",
      expect.objectContaining({
        method: "PUT",
        headers: expect.objectContaining({
          "Content-Length": "0",
          "Content-Range": "bytes */0",
        }),
      }),
    );
    expect(onProgress).toHaveBeenCalledWith(0, 0);
  });

  it("sends a file in one PUT when it fits in a single chunk", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const file = new File([new Uint8Array(100)], "one.bin");

    await uploadFileResumable("https://example.test/upload", file);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.test/upload",
      expect.objectContaining({
        headers: expect.objectContaining({
          "Content-Length": "100",
          "Content-Range": "bytes 0-99/100",
        }),
      }),
    );
  });

  it("resumes after a 308 partial upload response", async () => {
    const file = new File([new Uint8Array(16)], "chunked.bin");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 308, headers: { Range: "bytes=0-7" } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await uploadFileResumable("https://example.test/upload", file, { chunkSize: 8 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].headers["Content-Range"]).toBe("bytes 8-15/16");
  });

  it("surfaces transient GCS HTTP statuses as server errors after retries", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("bad gateway", { status: 502 })),
    );

    const promise = uploadFileResumable(
      "https://example.test/upload",
      new File([new Uint8Array(4)], "a.bin"),
      { chunkSize: 4 },
    );
    const assertion = expect(promise).rejects.toThrow(/HTTP 502/i);
    await vi.runAllTimersAsync();
    await assertion;
    vi.useRealTimers();
  });

  it("surfaces a 429 error after retry budget is exhausted", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("rate limited", { status: 429, headers: { "Retry-After": "0" } })),
    );

    const promise = uploadFileResumable(
      "https://example.test/upload",
      new File([new Uint8Array(4)], "a.bin"),
      { chunkSize: 4 },
    );
    const assertion = expect(promise).rejects.toThrow(/HTTP 429/i);
    await vi.runAllTimersAsync();
    await assertion;
    vi.useRealTimers();
  });

  it("throws when an empty upload receives a non-success response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 400 })));

    await expect(
      uploadFileResumable("https://example.test/upload", new File([], "empty.bin")),
    ).rejects.toThrow(/HTTP 400/i);
  });

  it("throws NETWORK_INTERRUPTED when fetch fails with a network-shaped error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await expect(
      uploadFileResumable("https://example.test/upload", new File([new Uint8Array(4)], "a.bin"), {
        chunkSize: 4,
      }),
    ).rejects.toMatchObject({
      code: "NETWORK_INTERRUPTED",
      message: expect.stringMatching(/Network interruption detected/i),
    });
  });

  it("advances offset when 308 Range header is not bytes=0-N", async () => {
    const file = new File([new Uint8Array(16)], "chunked.bin");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 308, headers: { Range: "bytes=7-7" } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await uploadFileResumable("https://example.test/upload", file, { chunkSize: 8 });

    expect(fetchMock.mock.calls[1][1].headers["Content-Range"]).toBe("bytes 8-15/16");
  });

  it("rethrows non-network fetch failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("boom");
      }),
    );

    await expect(
      uploadFileResumable("https://example.test/upload", new File([new Uint8Array(4)], "a.bin"), {
        chunkSize: 4,
      }),
    ).rejects.toThrow("boom");
  });

  it("accepts HTTP 201 as a successful chunk completion", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const file = new File([new Uint8Array(8)], "one.bin");

    await uploadFileResumable("https://example.test/upload", file, { chunkSize: 8 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("advances offset when GCS returns 308 without a Range header", async () => {
    const file = new File([new Uint8Array(16)], "chunked.bin");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 308 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await uploadFileResumable("https://example.test/upload", file, { chunkSize: 8 });

    expect(fetchMock.mock.calls[1][1].headers["Content-Range"]).toBe("bytes 8-15/16");
  });
});
