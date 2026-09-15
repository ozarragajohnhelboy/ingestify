import { describe, expect, it } from "vitest";
import {
  overlayDivPixelStyle,
  overlayPaneHasPanTransform,
  panTransformIsActive,
} from "../../../src/lib/mapLatLngOverlay.js";

describe("mapLatLngOverlay", () => {
  it("treats identity / empty transforms as settled (long-drag rebase)", () => {
    expect(panTransformIsActive("")).toBe(false);
    expect(panTransformIsActive("none")).toBe(false);
    expect(panTransformIsActive("matrix(1, 0, 0, 1, 0, 0)")).toBe(false);
    expect(panTransformIsActive("translate(0px, 0px)")).toBe(false);
  });

  it("detects an in-progress CSS pan translate", () => {
    expect(panTransformIsActive("matrix(1, 0, 0, 1, 180, -64)")).toBe(true);
    expect(panTransformIsActive("translate(-40px, 12px)")).toBe(true);
    expect(panTransformIsActive("matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 90, 20, 0, 1)")).toBe(true);
  });

  it("reads the pan transform from the overlay pane or an ancestor", () => {
    const pane = { style: { transform: "matrix(1, 0, 0, 1, 40, 0)" } };
    expect(overlayPaneHasPanTransform(pane, () => "none")).toBe(true);
    expect(overlayPaneHasPanTransform({ style: { transform: "none" } }, () => "none")).toBe(false);
    const child = { style: { transform: "none" }, parentElement: pane };
    expect(overlayPaneHasPanTransform(child, () => "none")).toBe(true);
  });

  it("offsets div-pixel coordinates for the overlay container", () => {
    expect(overlayDivPixelStyle({ x: 100, y: 40 }, { x: -50, y: -52 })).toEqual({
      left: "50px",
      top: "-12px",
    });
  });

  it("returns null when the projection point is missing", () => {
    expect(overlayDivPixelStyle(null, { x: 0, y: 0 })).toBeNull();
    expect(overlayDivPixelStyle({ x: NaN, y: 1 })).toBeNull();
  });
});
