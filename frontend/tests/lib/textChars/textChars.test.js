import { describe, expect, it } from "vitest";
import {
  isAsciiIdentifierInput,
  isFilenameTokenInput,
  isPureAscii,
  sanitizeAsciiIdentifierInput,
  sanitizeFilenameTokenInput,
  toSearchableToken,
} from "../../../src/lib/textChars.js";
import {
  isTrjIdInput,
  sanitizeProjectIdInput,
  sanitizeTrjIdInput,
} from "../../../src/lib/uploadClassification.js";

describe("textChars", () => {
  it("strips ñ from typed ASCII identifiers", () => {
    expect(sanitizeAsciiIdentifierInput("señor-01")).toBe("SEOR-01");
    expect(sanitizeProjectIdInput("26-caña123")).toBe("26-CAA123");
    expect(sanitizeTrjIdInput("loc-ño")).toBe("LOC-O");
  });

  it("keeps ñ in filename token sanitization", () => {
    expect(sanitizeFilenameTokenInput("Niños-data", "._")).toBe("NIÑOS-DATA");
    expect(isFilenameTokenInput("Niños.csv", "._")).toBe(true);
  });

  it("rejects ñ in typed identifier validation", () => {
    expect(isAsciiIdentifierInput("CAÑADA-123")).toBe(false);
    expect(isTrjIdInput("CAÑADA-123")).toBe(false);
  });

  it("preserves ñ in searchable tokens", () => {
    expect(toSearchableToken("Niños.csv")).toBe("niños csv");
  });

  it("still strips symbols from ASCII identifiers", () => {
    expect(sanitizeAsciiIdentifierInput("26-nys720x!")).toBe("26-NYS720X");
    expect(sanitizeTrjIdInput("loc-01!")).toBe("LOC-01");
  });

  it("detects pure ASCII", () => {
    expect(isPureAscii("Main St")).toBe(true);
    expect(isPureAscii("Calle Niño")).toBe(false);
  });
});
