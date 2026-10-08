import { describe, expect, it } from "vitest";
import {
  EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE,
  emptyUniversalManualTemplateMessageFromText,
} from "@/lib/deliverableManualTemplateValidation.js";

describe("emptyUniversalManualTemplateMessageFromText", () => {
  it("flags an unfilled universal template", () => {
    const text = [
      "Project ID:,",
      "Location ID:,",
      "",
      "date,time,direction,count",
    ].join("\n");
    expect(emptyUniversalManualTemplateMessageFromText(text)).toBe(
      EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE,
    );
  });

  it("accepts a template with one plottable row", () => {
    const text = [
      "Project ID:,",
      "Location ID:,",
      "",
      "date,time,direction,count",
      "2025-06-10,07:00,NBL,12",
    ].join("\n");
    expect(emptyUniversalManualTemplateMessageFromText(text)).toBeNull();
  });

  it("ignores non-template csv files", () => {
    expect(emptyUniversalManualTemplateMessageFromText("a,b\n1,2\n")).toBeNull();
  });

  it("skips example rows and quoted csv cells", () => {
    const text = [
      "Project ID:,",
      "Location ID:,",
      "",
      "date,time,direction,count",
      "EXAMPLE,07:00,NBL,99",
      '"2025-06-10","07:00","NBL","12"',
    ].join("\n");
    expect(emptyUniversalManualTemplateMessageFromText(text)).toBeNull();
  });
});
