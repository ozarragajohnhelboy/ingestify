import { describe, expect, it } from "vitest";
import {
  DATE_DISTRIBUTION_SCROLL_THRESHOLD,
  DATE_DISTRIBUTION_SLOT_WIDTH,
  shouldDateDistributionScroll,
  calculateDateDistributionChartWidth,
  getDateDistributionScrollConfig,
} from "@/lib/dateDistributionScroll.js";

describe("dateDistributionScroll", () => {
  it("exports correct constants for scroll threshold and slot width", () => {
    expect(DATE_DISTRIBUTION_SCROLL_THRESHOLD).toBe(14);
    expect(DATE_DISTRIBUTION_SLOT_WIDTH).toBe(48);
  });

  describe("shouldDateDistributionScroll", () => {
    it("returns true only for raw mode when date count exceeds threshold", () => {
      expect(shouldDateDistributionScroll("raw", 15)).toBe(true);
      expect(shouldDateDistributionScroll("raw", 20)).toBe(true);
      expect(shouldDateDistributionScroll("raw", 100)).toBe(true);
    });

    it("returns false for raw mode when date count is at or below threshold", () => {
      expect(shouldDateDistributionScroll("raw", 14)).toBe(false);
      expect(shouldDateDistributionScroll("raw", 1)).toBe(false);
      expect(shouldDateDistributionScroll("raw", 0)).toBe(false);
    });

    it("returns false for aggregated mode regardless of date count", () => {
      expect(shouldDateDistributionScroll("aggregated", 15)).toBe(false);
      expect(shouldDateDistributionScroll("aggregated", 100)).toBe(false);
      expect(shouldDateDistributionScroll("aggregated", 1)).toBe(false);
    });

    it("returns false for other time modes regardless of date count", () => {
      expect(shouldDateDistributionScroll("other", 20)).toBe(false);
      expect(shouldDateDistributionScroll("unknown", 50)).toBe(false);
      expect(shouldDateDistributionScroll(null, 20)).toBe(false);
      expect(shouldDateDistributionScroll(undefined, 20)).toBe(false);
    });

    it("handles edge cases around the threshold boundary", () => {
      expect(shouldDateDistributionScroll("raw", DATE_DISTRIBUTION_SCROLL_THRESHOLD)).toBe(false);
      expect(shouldDateDistributionScroll("raw", DATE_DISTRIBUTION_SCROLL_THRESHOLD + 1)).toBe(true);
    });
  });

  describe("calculateDateDistributionChartWidth", () => {
    it("returns null when scrolling is not needed", () => {
      expect(calculateDateDistributionChartWidth(false, 10)).toBeNull();
      expect(calculateDateDistributionChartWidth(false, 14)).toBeNull();
      expect(calculateDateDistributionChartWidth(false, 50)).toBeNull();
    });

    it("calculates width based on date count when scrolling is needed", () => {
      // Width = 72 + (dateCount * 48), minimum 320
      expect(calculateDateDistributionChartWidth(true, 6)).toBe(72 + 6 * 48);
      expect(calculateDateDistributionChartWidth(true, 15)).toBe(72 + 15 * 48);
      expect(calculateDateDistributionChartWidth(true, 30)).toBe(72 + 30 * 48);
    });

    it("enforces a minimum width of 320px", () => {
      // For 1-5 dates, the formula would give less than 320
      expect(calculateDateDistributionChartWidth(true, 1)).toBe(320);
      expect(calculateDateDistributionChartWidth(true, 2)).toBe(320);
      expect(calculateDateDistributionChartWidth(true, 5)).toBe(320);
      // 6 dates: 72 + 6 * 48 = 360, which exceeds minimum
      expect(calculateDateDistributionChartWidth(true, 6)).toBe(360);
    });

    it("scales width appropriately for large date ranges", () => {
      const result100 = calculateDateDistributionChartWidth(true, 100);
      expect(result100).toBe(72 + 100 * 48);
      expect(result100).toBeGreaterThan(320);

      const result365 = calculateDateDistributionChartWidth(true, 365);
      expect(result365).toBe(72 + 365 * 48);
    });
  });

  describe("getDateDistributionScrollConfig", () => {
    it("returns proper config for raw mode below threshold", () => {
      const config = getDateDistributionScrollConfig("raw", 10);
      expect(config).toEqual({
        needsScroll: false,
        chartWidth: null,
      });
    });

    it("returns proper config for raw mode above threshold", () => {
      const config = getDateDistributionScrollConfig("raw", 20);
      expect(config).toEqual({
        needsScroll: true,
        chartWidth: 72 + 20 * 48,
      });
    });

    it("returns proper config for aggregated mode", () => {
      const config = getDateDistributionScrollConfig("aggregated", 20);
      expect(config).toEqual({
        needsScroll: false,
        chartWidth: null,
      });
    });

    it("handles edge case at threshold boundary", () => {
      const configAt = getDateDistributionScrollConfig("raw", 14);
      expect(configAt.needsScroll).toBe(false);
      expect(configAt.chartWidth).toBeNull();

      const configAbove = getDateDistributionScrollConfig("raw", 15);
      expect(configAbove.needsScroll).toBe(true);
      expect(configAbove.chartWidth).toBe(72 + 15 * 48);
    });

    it("integrates all calculations correctly for common scenarios", () => {
      // Small dataset in raw mode
      const smallRaw = getDateDistributionScrollConfig("raw", 5);
      expect(smallRaw.needsScroll).toBe(false);
      expect(smallRaw.chartWidth).toBeNull();

      // Large dataset in raw mode
      const largeRaw = getDateDistributionScrollConfig("raw", 30);
      expect(largeRaw.needsScroll).toBe(true);
      expect(largeRaw.chartWidth).toBe(72 + 30 * 48);

      // Any dataset in aggregated mode
      const agg = getDateDistributionScrollConfig("aggregated", 30);
      expect(agg.needsScroll).toBe(false);
      expect(agg.chartWidth).toBeNull();
    });

    it("handles invalid inputs gracefully", () => {
      const nullMode = getDateDistributionScrollConfig(null, 20);
      expect(nullMode.needsScroll).toBe(false);

      const undefinedMode = getDateDistributionScrollConfig(undefined, 20);
      expect(undefinedMode.needsScroll).toBe(false);

      const negativeCount = getDateDistributionScrollConfig("raw", -5);
      expect(negativeCount.needsScroll).toBe(false);

      const zeroCount = getDateDistributionScrollConfig("raw", 0);
      expect(zeroCount.needsScroll).toBe(false);
    });
  });

  describe("real-world scenarios", () => {
    it("handles a typical day-by-day study with <14 days", () => {
      const config = getDateDistributionScrollConfig("raw", 7);
      expect(config.needsScroll).toBe(false);
      expect(config.chartWidth).toBeNull();
    });

    it("handles a multi-week study with 2-3 weeks of data", () => {
      const twoWeeks = getDateDistributionScrollConfig("raw", 14);
      expect(twoWeeks.needsScroll).toBe(false);

      const threeWeeks = getDateDistributionScrollConfig("raw", 21);
      expect(threeWeeks.needsScroll).toBe(true);
      expect(threeWeeks.chartWidth).toBe(72 + 21 * 48);
    });

    it("handles a month-long study", () => {
      const month = getDateDistributionScrollConfig("raw", 30);
      expect(month.needsScroll).toBe(true);
      expect(month.chartWidth).toBe(72 + 30 * 48);
    });

    it("handles a full-year study", () => {
      const year = getDateDistributionScrollConfig("raw", 365);
      expect(year.needsScroll).toBe(true);
      expect(year.chartWidth).toBeGreaterThan(17000); // 72 + 365 * 48 = 17592
    });

    it("handles metrocount aggregated data (always no scroll)", () => {
      const metro = getDateDistributionScrollConfig("aggregated", 100);
      expect(metro.needsScroll).toBe(false);
      expect(metro.chartWidth).toBeNull();
    });
  });

  describe("threshold precision", () => {
    it("correctly identifies the exact transition point", () => {
      for (let i = 0; i <= DATE_DISTRIBUTION_SCROLL_THRESHOLD + 2; i++) {
        const result = shouldDateDistributionScroll("raw", i);
        if (i <= DATE_DISTRIBUTION_SCROLL_THRESHOLD) {
          expect(result).toBe(false);
        } else {
          expect(result).toBe(true);
        }
      }
    });
  });

  describe("width calculation precision", () => {
    it("produces consistent widths for the same inputs", () => {
      const width1 = calculateDateDistributionChartWidth(true, 25);
      const width2 = calculateDateDistributionChartWidth(true, 25);
      expect(width1).toBe(width2);
      expect(width1).toBe(72 + 25 * 48);
    });

    it("maintains minimum width guarantee", () => {
      for (let i = 1; i <= 10; i++) {
        const width = calculateDateDistributionChartWidth(true, i);
        expect(width).toBeGreaterThanOrEqual(320);
      }
    });
  });
});
