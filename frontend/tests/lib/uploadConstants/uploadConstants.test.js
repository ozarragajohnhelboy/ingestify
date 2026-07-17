import { describe, expect, it } from "vitest";
import {
  METROCOUNT_NO_PROJECT_ID,
  isMetrocountLocationOnlyGroup,
  metrocountProjectDisplayLabel,
  metrocountUploadContentScopeKey,
  metrocountUploadScopeKey,
  resolveMetrocountProjectRef,
} from "@/lib/uploadConstants.js";

describe("resolveMetrocountProjectRef", () => {
  it("uses NO_PROJ_ID when not applicable", () => {
    expect(resolveMetrocountProjectRef("", true)).toBe(METROCOUNT_NO_PROJECT_ID);
  });

  it("uses trimmed project id", () => {
    expect(resolveMetrocountProjectRef(" 26-430064 ")).toBe("26-430064");
  });

  it("falls back when project id is blank", () => {
    expect(resolveMetrocountProjectRef("   ")).toBe(METROCOUNT_NO_PROJECT_ID);
  });
});

describe("metrocountUploadContentScopeKey", () => {
  it("scopes unchanged content by project and hash", () => {
    expect(metrocountUploadContentScopeKey("NO_PROJ_ID", "AbC123")).toBe("NO_PROJ_ID:hash:abc123");
  });

  it("returns empty without hash", () => {
    expect(metrocountUploadContentScopeKey("26-430064", "")).toBe("");
    expect(metrocountUploadContentScopeKey("", "   ")).toBe("");
  });

  it("falls back to NO_PROJ_ID when project ref blank", () => {
    expect(metrocountUploadContentScopeKey("  ", "abc")).toBe(`${METROCOUNT_NO_PROJECT_ID}:hash:abc`);
  });
});

describe("metrocountUploadScopeKey", () => {
  it("scopes by project and lowercase filename", () => {
    expect(metrocountUploadScopeKey("26-430064", "Site.TXT")).toBe("26-430064:site.txt");
  });

  it("returns empty string without filename", () => {
    expect(metrocountUploadScopeKey("26-430064", "")).toBe("");
  });

  it("falls back to NO_PROJ_ID when project blank", () => {
    expect(metrocountUploadScopeKey("", "A.TXT")).toBe(`${METROCOUNT_NO_PROJECT_ID}:a.txt`);
  });
});

describe("metrocount display helpers", () => {
  it("detects location-only group", () => {
    expect(isMetrocountLocationOnlyGroup("", true)).toBe(true);
    expect(isMetrocountLocationOnlyGroup("", false)).toBe(true);
    expect(isMetrocountLocationOnlyGroup(null)).toBe(true);
    expect(isMetrocountLocationOnlyGroup("26-430064")).toBe(false);
  });

  it("labels location-only uploads", () => {
    expect(metrocountProjectDisplayLabel("", true)).toBe("Location only");
    expect(metrocountProjectDisplayLabel("", false)).toBe("Location only");
    expect(metrocountProjectDisplayLabel("26-430064")).toBe("26-430064");
    expect(metrocountProjectDisplayLabel(" 26-1 ", false)).toBe("26-1");
  });
});
