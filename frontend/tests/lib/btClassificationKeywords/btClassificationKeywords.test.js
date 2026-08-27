import { describe, expect, it } from "vitest";
import {
  isSingleKeywordClassificationToken,
  resolveBtClassificationToken,
} from "../../../src/lib/btClassificationKeywords.js";

describe("resolveBtClassificationToken", () => {
  it("treats direction-prefixed master keywords as valid custom classes", () => {
    expect(resolveBtClassificationToken("C Bikes")).toMatchObject({
      status: "custom",
      displayName: "C Bikes",
    });
    expect(resolveBtClassificationToken("R Bikes")).toMatchObject({
      status: "custom",
      displayName: "R Bikes",
    });
  });

  it("flags garbage suffixes and truncated direction-prefixed keywords", () => {
    expect(resolveBtClassificationToken("S Bikesdfgs")).toMatchObject({
      status: "misspelled",
      token: "S Bikesdfgs",
      suggestedDisplay: "S Bikes",
    });
    expect(resolveBtClassificationToken("S Bikessss")).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "S Bikes",
    });
    expect(resolveBtClassificationToken("S Bik")).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "S Bike",
    });
  });

  it("respects upload token counts for repeated typo tokens", () => {
    const counts = new Map([["S Bikesdfgs", 2]]);
    expect(resolveBtClassificationToken("S Bikesdfgs", { uploadTokenCounts: counts })).toMatchObject({
      status: "custom",
      displayName: "S Bikesdfgs",
    });
  });

  it("flags standalone garbage suffix keywords", () => {
    expect(resolveBtClassificationToken("Bikesdfgs")).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "Bikes",
    });
  });
});

describe("isSingleKeywordClassificationToken", () => {
  it("returns true only for one alnum word", () => {
    expect(isSingleKeywordClassificationToken("Bikes")).toBe(true);
    expect(isSingleKeywordClassificationToken("S Bikes")).toBe(false);
  });
});
