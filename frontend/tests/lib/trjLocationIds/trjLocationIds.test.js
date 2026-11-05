import { describe, expect, it } from "vitest";
import {
  cloudFolderCountsFromDetect,
  cloudTrjFolderPaths,
  locationIdsFromFolderPaths,
  locationIdsFromText,
  localTrjFolderPaths,
  sameLocationIds,
  TRJ_ALG_LOCATION_MATCH_NOTE,
} from "../../../src/lib/trjLocationIds.js";

describe("ALG location match reminder", () => {
  it("tells the user to match location IDs to the ALG report for Spotcheck and All Flow", () => {
    expect(TRJ_ALG_LOCATION_MATCH_NOTE).toBe(
      "Ensure location IDs with the location IDs of ALG report (for Spotcheck / All Flow).",
    );
  });
});

describe("location IDs in text", () => {
  it("reads 3-digit and 6-digit numbers", () => {
    expect(locationIdsFromText("ATR 001")).toEqual(["001"]);
    expect(locationIdsFromText("site_123456_cam")).toEqual(["123456"]);
    expect(locationIdsFromText("001 and 002")).toEqual(["001", "002"]);
  });

  it("does not take the project code or longer numbers as an ID", () => {
    expect(locationIdsFromText("26-770145")).toEqual([]);
    expect(locationIdsFromText("20260505")).toEqual([]);
    expect(locationIdsFromText("1234")).toEqual([]);
    expect(locationIdsFromText("")).toEqual([]);
  });

  it("takes the location suffix of a project code", () => {
    expect(locationIdsFromText("26-770145-001")).toEqual(["001"]);
    expect(locationIdsFromText("26-770145-7")).toEqual(["007"]);
  });
});

describe("location IDs in folder paths", () => {
  it("reads the deepest folder name that has an ID, for any folder shape", () => {
    expect(locationIdsFromFolderPaths([
      "26-770145/ATR 002/day1",
      "26-770145/001",
      "Project 26-770145/Camera_010",
    ])).toEqual(["001", "002", "010"]);
  });

  it("returns nothing when no folder has an ID", () => {
    expect(locationIdsFromFolderPaths(["26-770145", "videos/may"])).toEqual([]);
    expect(locationIdsFromFolderPaths(null)).toEqual([]);
  });

  it("uses the folders of the picked local .trj files, with the picked root folder", () => {
    const items = [
      { relativePath: "26-770145/001/a.trj" },
      { relativePath: "26-770145/002/b.trj" },
      { relativePath: "26-770145/002/notes.txt" },
    ];
    const paths = localTrjFolderPaths(items, "26-770145");
    expect(paths).toEqual(["26-770145/001", "26-770145/002"]);
    expect(locationIdsFromFolderPaths(paths)).toEqual(["001", "002"]);
  });

  it("adds the picked root folder when file paths do not include it", () => {
    expect(localTrjFolderPaths([{ relativePath: "a.trj" }], "ATR 003")).toEqual(["ATR 003"]);
    expect(localTrjFolderPaths([{ relativePath: "sub/a.trj" }], "ATR 003")).toEqual(["ATR 003/sub"]);
  });

  it("reads nested local location folders under the picked project", () => {
    const paths = localTrjFolderPaths(
      [{ relativePath: "videos/004/a.trj" }, { relativePath: "batch/day1/005/b.trj" }],
      "26-770145",
    );
    expect(paths).toEqual(["26-770145/videos/004", "26-770145/batch/day1/005"]);
    expect(locationIdsFromFolderPaths(paths)).toEqual(["004", "005"]);
  });

  it("uses cloud folders and their sub-folders", () => {
    const paths = cloudTrjFolderPaths(["TRJ/26-770145"], [{ folder: "001" }, { folder: "002" }]);
    expect(locationIdsFromFolderPaths(paths)).toEqual(["001", "002"]);
  });

  it("reads a location ID from the 2nd or 3rd folder under the project", () => {
    expect(locationIdsFromFolderPaths([
      "26-770145/videos/004",
      "26-770145/batch/day1/005",
    ])).toEqual(["004", "005"]);
    const nested = cloudTrjFolderPaths(
      ["moved-from-storage/26-770145"],
      [{ folder: "videos/004_trajectories" }, { folder: "batch/day1/005 trajectories" }],
    );
    expect(locationIdsFromFolderPaths(nested)).toEqual(["004", "005"]);
  });

  it("reads location IDs from detect child folders, not from the project folder name", () => {
    const counts = cloudFolderCountsFromDetect({
      folder_counts: [
        { folder: "004_trajectories", trj_file_count: 53 },
        { folder: "005 trajectories", trj_file_count: 53 },
      ],
      trj_file_count: 316,
    }, "moved-from-storage/26-770145");
    expect(locationIdsFromFolderPaths(cloudTrjFolderPaths(["moved-from-storage/26-770145"], counts)))
      .toEqual(["004", "005"]);
  });

  it("falls back to the selected folder name when detect has no child folders", () => {
    expect(cloudFolderCountsFromDetect({ trj_file_count: 3 }, "moved-from-storage/26-770145"))
      .toEqual([{ folder: "26-770145", trj_file_count: 3 }]);
    expect(locationIdsFromFolderPaths(["moved-from-storage/26-770145"])).toEqual([]);
  });

  it("tells whether the IDs were changed", () => {
    expect(sameLocationIds(["001", "002"], ["001", "002"])).toBe(true);
    expect(sameLocationIds(["001", "002"], ["001", "003"])).toBe(false);
    expect(sameLocationIds([""], [])).toBe(false);
  });
});
