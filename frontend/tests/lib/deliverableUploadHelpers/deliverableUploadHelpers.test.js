import { describe, expect, it } from "vitest";
import {
  deliverableProjectCodeForItem,
  isDeliverableQueueItemReady,
} from "@/lib/deliverableUploadHelpers.js";
import { NO_PROJECT_ID } from "@/lib/uploadConstants.js";

describe("isDeliverableQueueItemReady", () => {
  it("requires location id", () => {
    expect(isDeliverableQueueItemReady({ projectId: "26-360050", locationId: "" })).toBe(false);
    expect(
      isDeliverableQueueItemReady({
        projectId: "",
        locationId: "",
        projectIdNotApplicable: true,
      })
    ).toBe(false);
  });

  it("accepts valid project + location", () => {
    expect(
      isDeliverableQueueItemReady({ projectId: "26-360050", locationId: "001" })
    ).toBe(true);
  });

  it("accepts not-applicable project with location", () => {
    expect(
      isDeliverableQueueItemReady({
        projectId: "",
        locationId: "001",
        projectIdNotApplicable: true,
      })
    ).toBe(true);
  });

  it("rejects invalid project when applicable", () => {
    expect(
      isDeliverableQueueItemReady({ projectId: "bad", locationId: "001" })
    ).toBe(false);
  });
});

describe("deliverableProjectCodeForItem", () => {
  it("returns NO_PROJ_ID when not applicable", () => {
    expect(
      deliverableProjectCodeForItem({
        projectId: "26-360050",
        projectIdNotApplicable: true,
      })
    ).toBe(NO_PROJECT_ID);
  });

  it("returns trimmed project id when applicable", () => {
    expect(
      deliverableProjectCodeForItem({
        projectId: " 26-360050 ",
        projectIdNotApplicable: false,
      })
    ).toBe("26-360050");
  });

  it("falls back to NO_PROJ_ID when blank", () => {
    expect(deliverableProjectCodeForItem({ projectId: "  " })).toBe(NO_PROJECT_ID);
  });
});
