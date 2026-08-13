import { describe, expect, it } from "vitest";
import {
  isAsciiIdentifierInput,
  isDigitsInput,
  isFilenameTokenInput,
  isPureAscii,
  isUnicodeIdentifierInput,
  sanitizeAsciiIdentifierInput,
  sanitizeDigitsInput,
  sanitizeFilenameTokenInput,
  sanitizeSignedDigitsInput,
  sanitizeUnicodeIdentifierInput,
  toSearchableToken,
} from "../../../src/lib/textChars.js";
import {
  isNumericProjectIdInput,
  isTrjIdInput,
  parseProjectInput,
  sanitizeProjectIdInput,
  sanitizeTrjIdInput,
} from "../../../src/lib/uploadClassification.js";

describe("textChars", () => {
  it("strips ñ from typed ASCII identifiers", () => {
    expect(sanitizeAsciiIdentifierInput("señor-01")).toBe("SEOR-01");
    expect(isAsciiIdentifierInput("CAÑADA-123")).toBe(false);
  });

  it("keeps ñ in Unicode identifier and filename token inputs", () => {
    expect(sanitizeUnicodeIdentifierInput("26-caña123")).toBe("26-CAÑA123");
    expect(sanitizeProjectIdInput("26-caña123")).toBe("26-CAÑA123");
    expect(sanitizeTrjIdInput("loc-ño")).toBe("LOC-ÑO");
    expect(isUnicodeIdentifierInput("CAÑADA-123")).toBe(true);
    expect(isTrjIdInput("CAÑADA-123")).toBe(true);
    expect(sanitizeFilenameTokenInput("Niños-data", "._")).toBe("NIÑOS-DATA");
    expect(isFilenameTokenInput("Niños.csv", "._")).toBe(true);
  });

  it("accepts Unicode project ids with YY prefix", () => {
    expect(isNumericProjectIdInput("26-CAÑA123")).toBe(true);
    expect(parseProjectInput("26-CAÑA123")).toEqual(["26-CAÑA123"]);
  });

  it("preserves ñ in searchable tokens", () => {
    expect(toSearchableToken("Niños.csv")).toBe("niños csv");
  });

  it("still strips symbols from typed identifiers", () => {
    expect(sanitizeTrjIdInput("loc-01!")).toBe("LOC-01");
    expect(sanitizeAsciiIdentifierInput("26-nys720x!")).toBe("26-NYS720X");
  });

  it("detects pure ASCII", () => {
    expect(isPureAscii("Main St")).toBe(true);
    expect(isPureAscii("Calle Niño")).toBe(false);
  });

  it("sanitizes digit-only inputs", () => {
    expect(sanitizeDigitsInput("12a3ñ4")).toBe("1234");
    expect(sanitizeSignedDigitsInput("-12a3")).toBe("-123");
    expect(isDigitsInput("001")).toBe(true);
    expect(isDigitsInput("12a")).toBe(false);
  });
});
