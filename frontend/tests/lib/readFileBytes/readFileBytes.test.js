import { describe, expect, it, vi } from "vitest";
import { readFileSlice } from "@/lib/readFileBytes.js";

describe("readFileSlice", () => {
  it("retries when the browser reports the file is missing, then reads the fresh file", async () => {
    const missing = Object.assign(
      new Error("A requested file or directory could not be found at the time an operation was processed."),
      { name: "NotFoundError" },
    );
    const fresh = new File(["abcd"], "a.csv");
    const stale = {
      size: 4,
      slice: () => ({
        size: 4,
        arrayBuffer: vi.fn(async () => {
          throw missing;
        }),
      }),
    };

    const bytes = new Uint8Array(await readFileSlice(stale, 0, 4, { reread: async () => fresh }));

    expect(new TextDecoder().decode(bytes)).toBe("abcd");
  });
});
