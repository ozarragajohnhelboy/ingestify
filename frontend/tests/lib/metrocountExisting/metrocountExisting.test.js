import { describe, expect, it } from "vitest";
import {
  filterMetrocountBucketItems,
  metrocountExistingRowFromCheck,
  metrocountExistingRowIsUnchanged,
  metrocountExistingScopeKeys,
} from "@/hooks/metrocountUpload.js";

describe("metrocountExistingRowFromCheck", () => {
  it("preserves matched_file_name and stores upload_hash", () => {
    const row = metrocountExistingRowFromCheck(
      {
        file_name: "40185 S.txt",
        matched_file_name: "403186 S.txt",
        filename_conflict: false,
        changes_found: false,
        stored_file_hash: "abc",
      },
      "abc",
      "NO_PROJ_ID",
    );
    expect(row.matched_file_name).toBe("403186 S.txt");
    expect(row.upload_hash).toBe("abc");
    expect(row.changes_found).toBe(false);
  });

  it("marks content changes when incoming hash differs", () => {
    const row = metrocountExistingRowFromCheck(
      {
        file_name: "site.txt",
        filename_conflict: true,
        changes_found: false,
        stored_file_hash: "old",
      },
      "new",
      "26-430064",
    );
    expect(row.changes_found).toBe(true);
    expect(metrocountExistingRowIsUnchanged(row)).toBe(false);
  });
});

describe("metrocountExistingScopeKeys", () => {
  it("skips unchanged filename and content scopes but keeps changed content", () => {
    const keys = metrocountExistingScopeKeys([
      {
        project_ref: "NO_PROJ_ID",
        file_name: "40185 S.txt",
        upload_hash: "hash-a",
        changes_found: false,
      },
      {
        project_ref: "NO_PROJ_ID",
        file_name: "381000131.PRN",
        upload_hash: "hash-b",
        changes_found: true,
      },
    ]);

    expect(keys.has("NO_PROJ_ID:40185 s.txt")).toBe(true);
    expect(keys.has("NO_PROJ_ID:hash:hash-a")).toBe(true);
    expect(keys.has("NO_PROJ_ID:381000131.prn")).toBe(false);
    expect(keys.has("NO_PROJ_ID:hash:hash-b")).toBe(false);
  });
});

describe("filterMetrocountBucketItems", () => {
  it("skips queue items by filename or matching content hash scope", () => {
    const skipScopeKeys = new Set(["NO_PROJ_ID:40185 s.txt", "NO_PROJ_ID:hash:shared"]);
    const uploadHashByFileName = new Map([
      ["40185 s.txt", "shared"],
      ["40185 copy.txt", "shared"],
    ]);
    const items = [
      { relativePath: "40185 S.txt", file: { name: "40185 S.txt" } },
      { relativePath: "40185 Copy.txt", file: { name: "40185 Copy.txt" } },
      { relativePath: "Changed.PRN", file: { name: "Changed.PRN" } },
    ];

    const { items: kept, userSkipped } = filterMetrocountBucketItems(
      items,
      "",
      true,
      skipScopeKeys,
      uploadHashByFileName,
    );

    expect(kept).toHaveLength(1);
    expect(kept[0].file.name).toBe("Changed.PRN");
    expect(userSkipped).toHaveLength(2);
  });
});
