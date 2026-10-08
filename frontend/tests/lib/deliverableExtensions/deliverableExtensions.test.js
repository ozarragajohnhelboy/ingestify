import { describe, expect, it } from "vitest";
import {
  DELIVERABLE_ALLOWED_EXTENSIONS,
  DELIVERABLE_FILE_ACCEPT,
  deliverableExtensionError,
  deliverableFileExtension,
  isAllowedDeliverableExtension,
} from "@/lib/deliverableExtensions.js";

describe("deliverableExtensions", () => {
  it("exports allowlist and accept string for file input", () => {
    expect(DELIVERABLE_ALLOWED_EXTENSIONS).toEqual([
      ".csv",
      ".prn",
      ".xls",
      ".xlsx",
      ".xlsm",
    ]);
    expect(DELIVERABLE_FILE_ACCEPT).toContain(".xlsx");
    expect(DELIVERABLE_FILE_ACCEPT).not.toContain(".pdf");
  });

  it("reads extension case-insensitively", () => {
    expect(deliverableFileExtension("report.XLSX")).toBe(".xlsx");
    expect(deliverableFileExtension("noext")).toBe("");
    expect(deliverableFileExtension("")).toBe("");
  });

  it("accepts allowed extensions", () => {
    expect(isAllowedDeliverableExtension("counts.csv")).toBe(true);
    expect(isAllowedDeliverableExtension("photo.JPG")).toBe(false);
    expect(isAllowedDeliverableExtension("malware.exe")).toBe(false);
    expect(isAllowedDeliverableExtension("")).toBeFalsy();
  });

  it("returns user-facing extension errors", () => {
    expect(deliverableExtensionError("")).toBe("Each file must have a filename.");
    expect(deliverableExtensionError("good.xlsx")).toBeNull();
    expect(deliverableExtensionError("bad.exe")).toMatch(/not a supported file type/i);
    expect(deliverableExtensionError("bad.exe")).toContain("bad.exe");
    expect(deliverableExtensionError("README")).toMatch(/no extension/);
  });
});
