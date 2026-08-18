import { describe, expect, it } from "vitest";
import { chunkPlotItems, DEFAULT_PLOT_BULK_MAX_ITEMS } from "@/lib/plotBulkChunks.js";

describe("chunkPlotItems", () => {
  it("uses the raised default batch size of 100", () => {
    expect(DEFAULT_PLOT_BULK_MAX_ITEMS).toBe(100);
  });

  it("uses default chunk size", () => {
    const items = Array.from({ length: 106 }, (_, i) => ({ id: i }));
    const chunks = chunkPlotItems(items);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(DEFAULT_PLOT_BULK_MAX_ITEMS);
    expect(chunks[1]).toHaveLength(6);
  });

  it("respects custom chunk size", () => {
    const items = [1, 2, 3, 4, 5];
    expect(chunkPlotItems(items, 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("returns empty for empty input", () => {
    expect(chunkPlotItems([])).toEqual([]);
    expect(chunkPlotItems(null)).toEqual([]);
  });

  it("falls back to default size for invalid chunk sizes", () => {
    const items = Array.from({ length: 3 }, (_, i) => ({ id: i }));
    expect(chunkPlotItems(items, 0)).toEqual([items]);
    expect(chunkPlotItems(items, Number.NaN)).toEqual([items]);
    // Negative sizes floor to a non-positive number, then clamp to 1.
    expect(chunkPlotItems(items, -5)).toEqual([[{ id: 0 }], [{ id: 1 }], [{ id: 2 }]]);
  });
});
