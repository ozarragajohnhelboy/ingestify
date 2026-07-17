import { describe, expect, it } from "vitest";
import {
  RAW_UPLOAD_STEP,
  buildRawUploadProgress,
  rawUploadFileTypeLabel,
  resolveRawUploadStep,
} from "../../../src/lib/rawUploadBreadcrumbs.js";

describe("rawUploadFileTypeLabel", () => {
  it("uses uploader-facing type names", () => {
    expect(rawUploadFileTypeLabel("bt")).toBe("Manual counts");
    expect(rawUploadFileTypeLabel("metrocount")).toBe("Tube counts");
    expect(rawUploadFileTypeLabel("trj")).toBe("Trajectory");
  });
});

describe("resolveRawUploadStep", () => {
  it("is choose on the home picker", () => {
    expect(resolveRawUploadStep({ showHomeUpload: true, uploadTab: "bt" })).toBe(
      RAW_UPLOAD_STEP.CHOOSE
    );
  });

  it("is uploading while a transfer runs", () => {
    expect(
      resolveRawUploadStep({
        showHomeUpload: false,
        uploadTab: "bt",
        loading: true,
      })
    ).toBe(RAW_UPLOAD_STEP.UPLOADING);
  });

  it("is done when a result exists", () => {
    expect(
      resolveRawUploadStep({
        showHomeUpload: false,
        uploadTab: "metrocount",
        hasResult: true,
      })
    ).toBe(RAW_UPLOAD_STEP.DONE);
  });

  it("is prepare when configuring an upload", () => {
    expect(
      resolveRawUploadStep({
        showHomeUpload: false,
        uploadTab: "trj",
      })
    ).toBe(RAW_UPLOAD_STEP.PREPARE);
  });
});

describe("buildRawUploadProgress", () => {
  it("always returns four steps", () => {
    const progress = buildRawUploadProgress({
      showHomeUpload: true,
      uploadTab: "bt",
    });
    expect(progress.steps).toHaveLength(4);
    expect(progress.steps.map((s) => s.id)).toEqual([
      "choose",
      "prepare",
      "uploading",
      "done",
    ]);
    expect(progress.activeIndex).toBe(0);
    expect(progress.steps[0].status).toBe("current");
    expect(progress.fileTypeLabel).toBeNull();
  });

  it("marks prior steps complete while preparing tube counts", () => {
    const progress = buildRawUploadProgress({
      showHomeUpload: false,
      uploadTab: "metrocount",
    });
    expect(progress.fileTypeLabel).toBe("Tube counts");
    expect(progress.activeIndex).toBe(1);
    expect(progress.steps[0].status).toBe("complete");
    expect(progress.steps[0].clickable).toBe(true);
    expect(progress.steps[1].status).toBe("current");
    expect(progress.steps[1].label).toBe("Review & set up");
    expect(progress.steps[2].status).toBe("upcoming");
  });

  it("uses Processing for trajectory uploads", () => {
    const progress = buildRawUploadProgress({
      showHomeUpload: false,
      uploadTab: "trj",
      loading: true,
      isTrjUpload: true,
    });
    expect(progress.steps[2].label).toBe("Processing");
    expect(progress.steps[2].status).toBe("current");
  });

  it("uses Uploading for manual counts", () => {
    const progress = buildRawUploadProgress({
      showHomeUpload: false,
      uploadTab: "bt",
      loading: true,
    });
    expect(progress.steps[2].label).toBe("Uploading");
  });

  it("ends on Finished after upload", () => {
    const progress = buildRawUploadProgress({
      showHomeUpload: false,
      uploadTab: "bt",
      hasResult: true,
    });
    expect(progress.activeIndex).toBe(3);
    expect(progress.steps[3].label).toBe("Finished");
    expect(progress.steps[3].status).toBe("current");
    expect(progress.steps.slice(0, 3).every((s) => s.status === "complete")).toBe(true);
  });
});
