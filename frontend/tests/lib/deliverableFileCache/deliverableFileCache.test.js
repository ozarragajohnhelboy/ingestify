import { describe, expect, it } from "vitest";
import {
  deliverableFileReadError,
  deliverableFileReadStatus,
  getCachedDeliverableFile,
  invalidateDeliverableFileCache,
  warmDeliverableFile,
  warmDeliverableFiles,
} from "@/lib/deliverableFileCache.js";

describe("deliverableFileCache", () => {
  it("reads each file only once", async () => {
    let reads = 0;
    const source = new File([new TextEncoder().encode("cached-once")], "once.txt", {
      type: "text/plain",
    });
    source.arrayBuffer = async () => {
      reads += 1;
      return new TextEncoder().encode("cached-once").buffer;
    };

    const first = await warmDeliverableFile(source);
    const second = await getCachedDeliverableFile(source);

    expect(reads).toBe(1);
    expect(second).toBe(first);
    expect(deliverableFileReadStatus(source)).toBe("ready");
  });

  it("records read errors and allows invalidate", async () => {
    const source = new File([new TextEncoder().encode("x")], "bad.txt");
    source.arrayBuffer = async () => {
      throw new Error("share offline");
    };
    await expect(warmDeliverableFile(source)).rejects.toThrow("share offline");
    expect(deliverableFileReadStatus(source)).toBe("error");
    expect(deliverableFileReadError(source)).toBe("share offline");
    invalidateDeliverableFileCache(source);
    expect(deliverableFileReadStatus(source)).toBe("pending");
  });

  it("warms a batch with limited concurrency", async () => {
    const files = [
      new File([new TextEncoder().encode("a")], "a.txt"),
      new File([new TextEncoder().encode("b")], "b.txt"),
    ];
    await warmDeliverableFiles(files, { concurrency: 1 });
    expect(files.every((file) => deliverableFileReadStatus(file) === "ready")).toBe(true);
  });
});
