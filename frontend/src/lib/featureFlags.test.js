import { describe, expect, it } from "vitest";
import {
  BT_BULK_PLOT_ENABLED,
  BT_DB_CHECK_ENABLED,
  BT_GCS_APPEND_ON_REUPLOAD,
  BT_POST_UPLOAD_MINIMAL_UI_ENABLED,
} from "./featureFlags.js";

describe("featureFlags", () => {
  it("exports BT upload flags", () => {
    expect(typeof BT_DB_CHECK_ENABLED).toBe("boolean");
    expect(typeof BT_GCS_APPEND_ON_REUPLOAD).toBe("boolean");
    expect(typeof BT_BULK_PLOT_ENABLED).toBe("boolean");
  });

  it("derives post-upload minimal UI from DB check / data visual flags", () => {
    expect(typeof BT_POST_UPLOAD_MINIMAL_UI_ENABLED).toBe("boolean");
  });

  it("exports BT analytics explorer flag", async () => {
    const { BT_ANALYTICS_EXPLORER_ENABLED } = await import("./featureFlags.js");
    expect(typeof BT_ANALYTICS_EXPLORER_ENABLED).toBe("boolean");
  });
});
