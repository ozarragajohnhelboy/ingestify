/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from "vitest";
import {
  bumpExportVersion,
  defaultVersionFilename,
  hasExportedVersion,
  peekExportVersion,
  versionStudyLabel,
} from "../../../src/lib/allFlowEditExport.js";

describe("allFlowEditExport", () => {
  it("defaults the version filename and increments per project and study", () => {
    expect(versionStudyLabel(false)).toBe("TMC");
    expect(versionStudyLabel(true)).toBe("ATR");
    expect(defaultVersionFilename("26-120066", "TMC", 1)).toBe("26-120066 TMC all flow version 1.csv");
    expect(defaultVersionFilename("26-770145", "ATR", 1)).toBe("26-770145 ATR all flow version 1.csv");
    expect(peekExportVersion("26-120066", "TMC")).toBe(1);
    expect(hasExportedVersion("26-120066", "TMC")).toBe(false);
    expect(bumpExportVersion("26-120066", "TMC")).toBe(1);
    expect(hasExportedVersion("26-120066", "TMC")).toBe(true);
    expect(hasExportedVersion("26-120066", "ATR")).toBe(false);
    expect(peekExportVersion("26-120066", "TMC")).toBe(2);
    expect(peekExportVersion("26-120066", "ATR")).toBe(1);
    expect(peekExportVersion("26-999999", "TMC")).toBe(1);
  });
});
