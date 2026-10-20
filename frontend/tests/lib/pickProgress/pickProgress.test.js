import { afterEach, describe, expect, it } from "vitest";
import {
  PICK_PROGRESS_PAINT_EVERY,
  createPickProgressReporter,
  formatFilesProcessedLabel,
  formatFilesRenderedLabel,
} from "@/lib/pickProgress.js";

describe("pick progress labels", () => {
  it("describes files read and files drawn", () => {
    expect(formatFilesProcessedLabel(0)).toBe("Reading files…");
    expect(formatFilesProcessedLabel(1)).toBe("Processing 1 file…");
    expect(formatFilesProcessedLabel(1280)).toBe("Processing 1,280 files…");
    expect(formatFilesRenderedLabel(40, 1280)).toBe("Rendering 40 of 1,280 files…");
    expect(formatFilesRenderedLabel("nope", undefined)).toBe("Rendering 0 of 0 files…");
    expect(formatFilesRenderedLabel(10, 2)).toBe("Rendering 10 of 10 files…");
    expect(formatFilesProcessedLabel("nope")).toBe("Reading files…");
  });
});

describe("yieldForPaint", () => {
  it("falls back to setTimeout when requestAnimationFrame is unavailable", async () => {
    const original = globalThis.requestAnimationFrame;
    // @ts-expect-error test shim
    globalThis.requestAnimationFrame = undefined;
    const { yieldForPaint } = await import("@/lib/pickProgress.js");
    await yieldForPaint();
    globalThis.requestAnimationFrame = original;
  });
});

describe("createPickProgressReporter", () => {
  const originalFrame = globalThis.requestAnimationFrame;

  afterEach(() => {
    globalThis.requestAnimationFrame = originalFrame;
  });

  it("paints the first file and then every interval", async () => {
    globalThis.requestAnimationFrame = (callback) => {
      callback();
      return 1;
    };
    const counts = [];
    const onFile = createPickProgressReporter((processed) => counts.push(processed));
    for (let index = 0; index < PICK_PROGRESS_PAINT_EVERY + 1; index += 1) {
      await onFile();
    }
    expect(counts).toEqual([1, PICK_PROGRESS_PAINT_EVERY]);
  });
});
