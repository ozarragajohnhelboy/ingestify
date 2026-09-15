import { describe, expect, it } from "vitest";
import {
  headingFromRotatePointer,
  rotatePreviewMoved,
  rotatePreviewTransform,
  ROTATE_SHADOW_OPACITY,
  setRotatePreviewEls,
} from "../../../src/lib/legRotatePreview.js";

describe("legRotatePreview", () => {
  it("keeps heading when the pointer angle does not change", () => {
    // atan2(10, 10) = 45° — same as startPointerAngle.
    expect(headingFromRotatePointer(12, 45, 20, 20, 10, 10)).toBe(12);
  });

  it("adds the pointer-angle delta to the start heading", () => {
    // Pointer due east of origin (0°) vs start at north (-90°) → +90°.
    expect(headingFromRotatePointer(0, -90, 20, 10, 10, 10)).toBe(90);
  });

  it("builds a CSS rotate for the shadow overlay", () => {
    expect(rotatePreviewTransform(-30)).toBe("rotate(-30deg)");
    expect(rotatePreviewTransform(undefined)).toBe("rotate(0deg)");
  });

  it("treats tiny pointer noise as not moved", () => {
    expect(rotatePreviewMoved(10, 10.2)).toBe(false);
    expect(rotatePreviewMoved(10, 11)).toBe(true);
  });

  it("keeps the ghost copy at 30%", () => {
    expect(ROTATE_SHADOW_OPACITY).toBe(0.3);
  });

  it("shows the shadow without a render", () => {
    const shadow = { style: {} };
    setRotatePreviewEls(shadow, 15);
    expect(shadow.style.display).toBe("block");
    expect(shadow.style.transform).toBe("rotate(15deg)");
    setRotatePreviewEls(shadow, null);
    expect(shadow.style.display).toBe("none");
  });
});
