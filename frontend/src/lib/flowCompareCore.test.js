import { describe, expect, it } from "vitest";
import {
  detectFlowType,
  fileMatchesPinName,
  flowCompare,
  nextPinCode,
  recyclePinCode,
  resolveFileForPin,
  takeNextPinCode,
} from "./flowCompareCore.js";

describe("flowCompareCore", () => {
  it("detects flow types from filenames", () => {
    expect(detectFlowType("26-450017 Cars-001(3).csv")).toBe("Cars");
    expect(detectFlowType("26-450017 Bikes-002(3).csv")).toBe("Bikes");
    expect(detectFlowType("26-450017 Class 3-001.csv")).toBe("Class 3");
    expect(detectFlowType("26-450017 unknown.csv")).toBeNull();
  });

  it("matches pin names to BT file labels", () => {
    expect(fileMatchesPinName("26-450017 Cars-001(3).csv", "001")).toBe(true);
    expect(fileMatchesPinName("26-450017 Cars-002(3).csv", "001")).toBe(false);
  });

  it("resolves files for a pin name and type", () => {
    const files = [
      { file_name: "26-450017 Cars-001(3).csv", movements: ["NL", "NT"] },
      { file_name: "26-450017 Bikes-001(3).csv", movements: ["NL"] },
    ];
    expect(resolveFileForPin("001", "Cars", files)).toBe("26-450017 Cars-001(3).csv");
  });

  it("computes flow comparison text", () => {
    expect(flowCompare("100", "120").text).toBe("20% | 20 | -17%");
  });

  it("auto-increments pin codes", () => {
    expect(nextPinCode({})).toBe("001");
    expect(nextPinCode({ a: "001", b: "002" })).toBe("003");
  });

  it("reuses deleted pin codes before allocating new ones", () => {
    expect(takeNextPinCode({ a: "001", c: "003" }, ["002"])).toEqual({
      code: "002",
      remaining: [],
    });
    expect(recyclePinCode(["003"], "002")).toEqual(["002", "003"]);
    expect(takeNextPinCode({}, ["001", "002"])).toEqual({
      code: "001",
      remaining: ["002"],
    });
  });
});
