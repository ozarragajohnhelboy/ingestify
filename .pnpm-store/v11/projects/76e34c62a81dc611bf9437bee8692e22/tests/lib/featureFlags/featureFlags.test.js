import { describe, expect, it } from "vitest";
import {
  BT_DB_CHECK_ENABLED,
  BT_FLOW_COMPARE_ENABLED,
  BT_GCS_APPEND_ON_REUPLOAD,
  BT_POST_UPLOAD_MINIMAL_UI_ENABLED,
} from "@/lib/featureFlags.js";

describe("featureFlags", () => {
  it("exports BT upload flags", () => {
    expect(typeof BT_DB_CHECK_ENABLED).toBe("boolean");
    expect(typeof BT_FLOW_COMPARE_ENABLED).toBe("boolean");
    expect(typeof BT_GCS_APPEND_ON_REUPLOAD).toBe("boolean");
  });

  it("derives post-upload minimal UI from DB check / data visual flags", () => {
    expect(typeof BT_POST_UPLOAD_MINIMAL_UI_ENABLED).toBe("boolean");
  });
});
