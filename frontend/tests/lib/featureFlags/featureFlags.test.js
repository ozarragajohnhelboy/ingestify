import { describe, expect, it } from "vitest";
import {
  BT_DB_CHECK_ENABLED,
  BT_DATA_VISUAL_ENABLED,
  BT_FLOW_COMPARE_ENABLED,
  BT_FLOW_STATUS_COLUMN_ENABLED,
  BT_FLOW_GRID_VIEW_ENABLED,
  BT_GCS_APPEND_ON_REUPLOAD,
  BT_POST_UPLOAD_MINIMAL_UI_ENABLED,
  DELIVERABLE_ANALYTICS_EXPLORER_ENABLED,
  DELIVERABLE_AUTODETECT_STUDY_TYPE_ENABLED,
  DELIVERABLE_EMBEDDED_IMAGE_WORKSHEET_BLACKLIST,
  DELIVERABLE_FALLBACK_AS_SUPPORTING_FILE_ENABLED,
  DELIVERABLE_SAVE_WORKSHEET_EMBEDDED_IMAGES_ENABLED,
  DELIVERABLE_ASYNC_RUST_UPLOAD_ENABLED,
  DELIVERABLE_UPLOAD_ENABLED,
  UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED,
  UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_PROVIDER,
  SIDEBAR_NAV_ENABLED,
  SIDEBAR_NAV_RETAIN_PAGE_ENABLED,
  SIDEBAR_NAV_TAB_DEFS,
  SIDEBAR_TAB_DATA_ANALYTICS_ENABLED,
  SIDEBAR_TAB_DELIVERABLE_ENABLED,
  SIDEBAR_TAB_RAW_FILES_ENABLED,
  TRJ_INGEST_ENGINE,
  TRJ_RUST_INGEST_ENABLED,
  resolveTrjIngestEngine,
  getEnabledSidebarNavTabs,
  isSidebarNavTabEnabled,
} from "@/lib/featureFlags.js";

describe("featureFlags", () => {
  it("exports BT upload flags", () => {
    expect(typeof BT_DB_CHECK_ENABLED).toBe("boolean");
    expect(typeof BT_FLOW_COMPARE_ENABLED).toBe("boolean");
    expect(typeof BT_FLOW_STATUS_COLUMN_ENABLED).toBe("boolean");
    expect(typeof BT_FLOW_GRID_VIEW_ENABLED).toBe("boolean");
    expect(BT_FLOW_GRID_VIEW_ENABLED).toBe(false);
    expect(typeof BT_GCS_APPEND_ON_REUPLOAD).toBe("boolean");
  });

  it("exports deliverable flags", () => {
    expect(typeof DELIVERABLE_UPLOAD_ENABLED).toBe("boolean");
    expect(typeof DELIVERABLE_ASYNC_RUST_UPLOAD_ENABLED).toBe("boolean");
    expect(DELIVERABLE_ASYNC_RUST_UPLOAD_ENABLED).toBe(true);
    expect(typeof DELIVERABLE_ANALYTICS_EXPLORER_ENABLED).toBe("boolean");
    expect(typeof DELIVERABLE_AUTODETECT_STUDY_TYPE_ENABLED).toBe("boolean");
    expect(typeof DELIVERABLE_FALLBACK_AS_SUPPORTING_FILE_ENABLED).toBe("boolean");
    expect(typeof DELIVERABLE_SAVE_WORKSHEET_EMBEDDED_IMAGES_ENABLED).toBe("boolean");
    expect(Array.isArray(DELIVERABLE_EMBEDDED_IMAGE_WORKSHEET_BLACKLIST)).toBe(true);
    expect(DELIVERABLE_AUTODETECT_STUDY_TYPE_ENABLED).toBe(true);
    expect(DELIVERABLE_FALLBACK_AS_SUPPORTING_FILE_ENABLED).toBe(false);
    expect(DELIVERABLE_SAVE_WORKSHEET_EMBEDDED_IMAGES_ENABLED).toBe(true);
  });

  it("uses one mailbox for unknown-template email", () => {
    expect(typeof UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED).toBe("boolean");
    expect(["gmail", "outlook"]).toContain(UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_PROVIDER);
  });

  it("derives post-upload minimal UI from DB check / data visual flags", () => {
    expect(typeof BT_POST_UPLOAD_MINIMAL_UI_ENABLED).toBe("boolean");
    expect(BT_POST_UPLOAD_MINIMAL_UI_ENABLED).toBe(
      Boolean(Number(BT_DB_CHECK_ENABLED) + Number(BT_DATA_VISUAL_ENABLED)),
    );
  });

  it("exposes sidebar master and per-tab flags", () => {
    expect(typeof SIDEBAR_NAV_ENABLED).toBe("boolean");
    expect(typeof SIDEBAR_NAV_RETAIN_PAGE_ENABLED).toBe("boolean");
    expect(typeof SIDEBAR_TAB_RAW_FILES_ENABLED).toBe("boolean");
    expect(typeof SIDEBAR_TAB_DELIVERABLE_ENABLED).toBe("boolean");
    expect(typeof SIDEBAR_TAB_DATA_ANALYTICS_ENABLED).toBe("boolean");
    expect(Array.isArray(SIDEBAR_NAV_TAB_DEFS)).toBe(true);
    expect(SIDEBAR_NAV_TAB_DEFS.every((tab) => tab.id && tab.label)).toBe(true);
  });

  it("resolves enabled sidebar tabs from registry", () => {
    const tabs = getEnabledSidebarNavTabs();
    if (!SIDEBAR_NAV_ENABLED) {
      expect(tabs).toEqual([]);
      expect(isSidebarNavTabEnabled("raw")).toBe(false);
      return;
    }
    expect(tabs.map((tab) => tab.id)).toEqual(
      SIDEBAR_NAV_TAB_DEFS.filter((tab) => isSidebarNavTabEnabled(tab.id)).map((tab) => tab.id),
    );
    expect(isSidebarNavTabEnabled("raw")).toBe(SIDEBAR_TAB_RAW_FILES_ENABLED);
    expect(isSidebarNavTabEnabled("deliverable")).toBe(SIDEBAR_TAB_DELIVERABLE_ENABLED);
    expect(isSidebarNavTabEnabled("analytics")).toBe(SIDEBAR_TAB_DATA_ANALYTICS_ENABLED);
    expect(isSidebarNavTabEnabled("missing")).toBe(false);
    if (!DELIVERABLE_UPLOAD_ENABLED) {
      expect(tabs.some((tab) => tab.id === "deliverable")).toBe(false);
    }
  });

  it("returns no tabs when sidebar master switch is forced off", () => {
    expect(getEnabledSidebarNavTabs(false)).toEqual([]);
    expect(isSidebarNavTabEnabled("raw", false)).toBe(false);
  });

  it("derives the TRJ ingest engine hint from the Rust flag", () => {
    expect(typeof TRJ_RUST_INGEST_ENABLED).toBe("boolean");
    expect(TRJ_INGEST_ENGINE).toBe(TRJ_RUST_INGEST_ENABLED ? "rust" : "python");
    expect(resolveTrjIngestEngine(true)).toBe("rust");
    expect(resolveTrjIngestEngine(false)).toBe("python");
  });
});
