import { describe, expect, it } from "vitest";
import {
  buildBtDestinationPrefix,
  isDecimalLocationIdInput,
  isBtFlowedCsvPath,
  isNumericProjectIdInput,
  parseProjectInput,
  sanitizeDecimalLocationIdInput,
  resolveBtManualCountCsvScope,
  sanitizeProjectIdInput,
} from "@/lib/uploadClassification.js";

describe("sanitizeProjectIdInput", () => {
  it("keeps digits and hyphens only", () => {
    expect(sanitizeProjectIdInput("26-430064x")).toBe("26-430064");
  });
});

describe("TRJ decimal location id helpers", () => {
  it("keeps decimal digits only while preserving leading zeroes", () => {
    expect(sanitizeDecimalLocationIdInput("!00A1-2#")).toBe("0012");
  });

  it("accepts decimal digit values only", () => {
    expect(isDecimalLocationIdInput("001")).toBe(true);
    expect(isDecimalLocationIdInput("360050")).toBe(true);
    expect(isDecimalLocationIdInput("!@#@!#!")).toBe(false);
    expect(isDecimalLocationIdInput("12.5")).toBe(false);
  });
});

describe("parseProjectInput", () => {
  it("parses project with location extension", () => {
    expect(parseProjectInput("26-430064-001")).toEqual(["26-430064", "001"]);
  });

  it("rejects invalid project id", () => {
    expect(parseProjectInput("bad")).toBeNull();
  });
});

describe("isNumericProjectIdInput", () => {
  it("accepts YY-NNNNNN", () => {
    expect(isNumericProjectIdInput("26-430064")).toBe(true);
  });
});

describe("buildBtDestinationPrefix", () => {
  it("builds moved-from-storage path", () => {
    expect(buildBtDestinationPrefix(["26-430064"])).toBe("moved-from-storage/26-430064");
  });
});

describe("isBtFlowedCsvPath", () => {
  it("matches Flowed/csv csv paths", () => {
    expect(isBtFlowedCsvPath("26-430064/Flowed/csv/Cars/file.csv")).toBe(true);
  });

  it("rejects non-csv under Flowed", () => {
    expect(isBtFlowedCsvPath("26-430064/Flowed/notes/readme.txt")).toBe(false);
  });
});

describe("resolveBtManualCountCsvScope", () => {
  it("prefers flowed scope when Flowed/csv present", () => {
    expect(
      resolveBtManualCountCsvScope([
        "26-430064/Flowed/csv/Cars/a.csv",
        "26-430064/other.csv",
      ])
    ).toBe("flowed");
  });

  it("falls back to all-csv", () => {
    expect(resolveBtManualCountCsvScope(["26-430064/Manual-counts/Cars/a.csv"])).toBe("all-csv");
  });
});
