import { describe, expect, it } from "vitest";
import {
  buildUploadTokenGuardKey,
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

  it("respects scoped upload token counts for repeated typo tokens at one location", () => {
    const guardKey = buildUploadTokenGuardKey({
      sourceFolder: "Day 1 CSV",
      loc: "001",
      token: "S Bikesdfgs",
    });
    const counts = new Map([[guardKey, 2]]);
    expect(resolveBtClassificationToken("S Bikesdfgs", { uploadTokenCounts: counts, uploadTokenGuardKey: guardKey })).toMatchObject({
      status: "custom",
      displayName: "S Bikesdfgs",
    });
  });

  it("still flags repeated typo tokens when they appear across day folders", () => {
    const day1Key = buildUploadTokenGuardKey({
      sourceFolder: "Day 1 CSV",
      loc: "001",
      token: "S Bikesdfgs",
    });
    const day2Key = buildUploadTokenGuardKey({
      sourceFolder: "Day 2 CSV",
      loc: "001",
      token: "S Bikesdfgs",
    });
    const counts = new Map([[day1Key, 1], [day2Key, 1]]);
    expect(resolveBtClassificationToken("S Bikesdfgs", { uploadTokenCounts: counts, uploadTokenGuardKey: day1Key })).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "S Bikes",
    });
    expect(resolveBtClassificationToken("S Bikesdfgs", { uploadTokenCounts: counts, uploadTokenGuardKey: day2Key })).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "S Bikes",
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
