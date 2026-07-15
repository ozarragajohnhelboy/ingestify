import { describe, expect, it } from "vitest";
import {
  buildUploadSnapshots,
  displayUploadFileName,
  filterFilesAsOfSnapshot,
  formatUploadedAt,
  logicalUploadFileName,
  uploadedAtEpoch,
} from "@/lib/uploadHistory.js";

describe("formatUploadedAt", () => {
  it("renders timestamps in GMT+8", () => {
    // 14:14 UTC == 22:14 GMT+8
    expect(formatUploadedAt("2026-07-09T14:14:00+00:00")).toBe("Jul 9, 2026 10:14 PM GMT+8");
  });

  it("rolls the date forward across midnight GMT+8", () => {
    expect(formatUploadedAt("2026-07-09T19:30:00+00:00")).toBe("Jul 10, 2026 3:30 AM GMT+8");
  });

  it("falls back for missing or invalid values", () => {
    expect(formatUploadedAt(null)).toBe("Unknown upload time");
    expect(formatUploadedAt("not-a-date")).toBe("not-a-date");
  });
});

describe("logicalUploadFileName", () => {
  it("strips GCS append suffixes from the stem", () => {
    expect(logicalUploadFileName("26-450017 Cars-001(11).csv")).toBe("26-450017 Cars-001.csv");
    expect(logicalUploadFileName("26-450017 Cars-001(10).csv")).toBe("26-450017 Cars-001.csv");
    expect(logicalUploadFileName("Manual-counts/Cars/Cars-001(2).csv")).toBe(
      "Manual-counts/Cars/Cars-001.csv",
    );
  });

  it("leaves non-appended names unchanged", () => {
    expect(logicalUploadFileName("26-450017 Cars-001.csv")).toBe("26-450017 Cars-001.csv");
  });

  it("displayUploadFileName matches logicalUploadFileName for UI labels", () => {
    expect(displayUploadFileName("26-510022 Bikes-001(16).csv")).toBe("26-510022 Bikes-001.csv");
  });
});

describe("buildUploadSnapshots", () => {
  it("collapses same-minute uploads into the newest timestamp", () => {
    const snapshots = buildUploadSnapshots([
      "2026-07-09T14:14:05+00:00",
      "2026-07-09T14:14:40+00:00",
      "2026-07-09T14:12:00+00:00",
    ]);
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0].value).toBe("2026-07-09T14:14:40+00:00");
    expect(snapshots[1].value).toBe("2026-07-09T14:12:00+00:00");
  });

  it("sorts snapshots newest first and skips blanks", () => {
    const snapshots = buildUploadSnapshots([
      null,
      "2026-07-08T01:00:00+00:00",
      "2026-07-09T01:00:00+00:00",
    ]);
    expect(snapshots.map((s) => s.value)).toEqual([
      "2026-07-09T01:00:00+00:00",
      "2026-07-08T01:00:00+00:00",
    ]);
  });
});

describe("filterFilesAsOfSnapshot", () => {
  const files = [
    { name: "NB.csv", created_at: "2026-07-09T14:14:00+00:00" },
    { name: "SB.csv", created_at: "2026-07-09T14:14:30+00:00" },
    { name: "NB.csv", created_at: "2026-07-01T10:00:00+00:00" },
  ];
  const accessors = {
    nameOf: (f) => f.name,
    createdAtOf: (f) => f.created_at,
  };

  it("keeps the newest version per file with no snapshot bound", () => {
    const kept = filterFilesAsOfSnapshot(files, { ...accessors, snapshotEpoch: null });
    expect(kept).toHaveLength(2);
    expect(kept[0].created_at).toBe("2026-07-09T14:14:00+00:00");
    expect(kept[1].name).toBe("SB.csv");
  });

  it("returns the state as of an older snapshot", () => {
    const kept = filterFilesAsOfSnapshot(files, {
      ...accessors,
      snapshotEpoch: uploadedAtEpoch("2026-07-01T10:00:00+00:00"),
    });
    expect(kept).toHaveLength(1);
    expect(kept[0]).toEqual({ name: "NB.csv", created_at: "2026-07-01T10:00:00+00:00" });
  });

  it("drops files whose every version is newer than the snapshot", () => {
    const kept = filterFilesAsOfSnapshot(files, {
      ...accessors,
      snapshotEpoch: uploadedAtEpoch("2026-07-09T14:14:10+00:00"),
    });
    expect(kept.map((f) => f.name)).toEqual(["NB.csv"]);
    expect(kept[0].created_at).toBe("2026-07-09T14:14:00+00:00");
  });

  it("does not collapse GCS append versions by default (MC/PRN/TRJ untouched)", () => {
    const gcsFiles = [
      { name: "26-450017 Cars-001(11).csv", created_at: "2026-07-14T03:28:00+08:00" },
      { name: "26-450017 Cars-001(10).csv", created_at: "2026-07-13T02:00:00+08:00" },
    ];
    const latest = filterFilesAsOfSnapshot(gcsFiles, {
      ...accessors,
      snapshotEpoch: uploadedAtEpoch("2026-07-14T03:28:00+08:00"),
    });
    expect(latest.map((f) => f.name)).toEqual([
      "26-450017 Cars-001(11).csv",
      "26-450017 Cars-001(10).csv",
    ]);
  });

  it("collapses GCS append versions only when enabled (BT CSV)", () => {
    const gcsFiles = [
      { name: "26-450017 Cars-001(11).csv", created_at: "2026-07-14T03:28:00+08:00" },
      { name: "26-450017 Bikes-001(11).csv", created_at: "2026-07-14T03:28:05+08:00" },
      { name: "26-450017 Cars-001(10).csv", created_at: "2026-07-13T02:00:00+08:00" },
      { name: "26-450017 Bikes-001(10).csv", created_at: "2026-07-13T02:00:05+08:00" },
    ];
    const latest = filterFilesAsOfSnapshot(gcsFiles, {
      ...accessors,
      snapshotEpoch: uploadedAtEpoch("2026-07-14T03:28:05+08:00"),
      collapseGcsAppend: true,
    });
    expect(latest.map((f) => f.name)).toEqual([
      "26-450017 Cars-001(11).csv",
      "26-450017 Bikes-001(11).csv",
    ]);

    const older = filterFilesAsOfSnapshot(gcsFiles, {
      ...accessors,
      snapshotEpoch: uploadedAtEpoch("2026-07-13T02:00:05+08:00"),
      collapseGcsAppend: true,
    });
    expect(older.map((f) => f.name)).toEqual([
      "26-450017 Cars-001(10).csv",
      "26-450017 Bikes-001(10).csv",
    ]);
  });

  it("keeps same basename under different Day folders when keyed by object_name", () => {
    const gcsFiles = [
      {
        name: "Counted Data Day 3/CSV/Bikes/26-510022 Bikes-001(16).csv",
        created_at: "2026-07-15T10:00:00+08:00",
      },
      {
        name: "Counted Data Day 4/CSV/Bikes/26-510022 Bikes-001(16).csv",
        created_at: "2026-07-15T10:00:01+08:00",
      },
      {
        name: "Counted Data Day 3/CSV/Bikes/26-510022 Bikes-001(15).csv",
        created_at: "2026-07-14T10:00:00+08:00",
      },
    ];
    const latest = filterFilesAsOfSnapshot(gcsFiles, {
      ...accessors,
      snapshotEpoch: uploadedAtEpoch("2026-07-15T10:00:01+08:00"),
      collapseGcsAppend: true,
    });
    expect(latest.map((f) => f.name)).toEqual([
      "Counted Data Day 3/CSV/Bikes/26-510022 Bikes-001(16).csv",
      "Counted Data Day 4/CSV/Bikes/26-510022 Bikes-001(16).csv",
    ]);
  });
});
