import { afterEach, describe, expect, it, vi } from "vitest";
import { mapPool, uploadFileResumable } from "@/lib/gcsResumable.js";

describe("mapPool", () => {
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
});
