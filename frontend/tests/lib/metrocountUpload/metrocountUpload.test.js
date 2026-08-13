import { describe, expect, it } from "vitest";
import {
  detectMetrocountKindFromLines,
  isTwoTubeVolumeContent,
  looksLikeClassPrn,
  movementFromMcFilename,
} from "../../../src/lib/metrocountKind.js";
import {
  computeMetrocountPlan,
  detectMetrocountKind,
  kindBadgeLabel,
} from "../../../src/hooks/metrocountUpload.js";

const CLASS_COUNTS = "0000 0005 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000";
const CLASS_PRN_LINES = [
  "000000032333 000000032333 01 0100 111725 2400 111725 0060 02 1 100    24   200",
  "0000 0000 0000 0000 0000 0000 0000 0000 0000 30000000",
  "'                    '                    '",
  "02 13        0001 0002 0003 0004 0005 0006 0007 0008 0009 0010 0011 0012 0013",
  "01 01        0001",
  "00 00",
  `01 01 3 0100 ${CLASS_COUNTS}`,
];

const VOLUME_PRN_LINES = [
  "040.ew.sa.pd va39xmfx0000 01 0000 102725 2400 102725 0060 02 2 100    54   210",
  "0000 0000 0000 0000 0000 0000 0000 0000 0000 24000000",
  "'                    '                    'sells station road",
  "01 02        0001 0002",
  "00 00",
  "01 01 2 0100 0001 0001",
];

const NUMERIC_VOLUME_HEADER = [
  "311000099    311000099    01 0000 081225 2345 081325 0015 00 1 100    192  000",
  "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
  "01 01 0 2400 0001",
];

describe("looksLikeClassPrn", () => {
  it("detects 13-bin headers and hourly class rows", () => {
    expect(looksLikeClassPrn(CLASS_PRN_LINES)).toBe(true);
    expect(looksLikeClassPrn([`01 01 3 0700 ${CLASS_COUNTS}`])).toBe(true);
    expect(looksLikeClassPrn([])).toBe(false);
    expect(looksLikeClassPrn(null)).toBe(false);
    expect(looksLikeClassPrn(VOLUME_PRN_LINES)).toBe(false);
  });
});

describe("isTwoTubeVolumeContent", () => {
  it("accepts two-tube headers and volume rows, but not class PRN", () => {
    expect(isTwoTubeVolumeContent(VOLUME_PRN_LINES)).toBe(true);
    expect(isTwoTubeVolumeContent(NUMERIC_VOLUME_HEADER)).toBe(true);
    expect(isTwoTubeVolumeContent(["01 01 0 0100 0003"])).toBe(true);
    expect(isTwoTubeVolumeContent([null, "01 01 2 0100 0001 0001"])).toBe(true);
    expect(isTwoTubeVolumeContent(CLASS_PRN_LINES)).toBe(false);
    expect(isTwoTubeVolumeContent(["not a metrocount file"])).toBe(false);
    expect(isTwoTubeVolumeContent(undefined)).toBe(false);
    expect(isTwoTubeVolumeContent(["01 0000 081225"])).toBe(false);
    expect(isTwoTubeVolumeContent([
      "01 0000 102725 2400 102725 0060",
      "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
    ])).toBe(true);
  });
});

describe("detectMetrocountKindFromLines", () => {
  it("classifies class TXT, class PRN, volume PRN, and event-list volume", () => {
    expect(detectMetrocountKindFromLines([])).toBe("unknown");
    expect(detectMetrocountKindFromLines(null)).toBe("unknown");
    expect(detectMetrocountKindFromLines([null, "", "*BEGIN 66 01 00011394 0060"])).toBe("class");
    expect(detectMetrocountKindFromLines(["251117 0100 1 0001 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000"])).toBe("class");
    expect(detectMetrocountKindFromLines(CLASS_PRN_LINES)).toBe("class");
    expect(detectMetrocountKindFromLines(VOLUME_PRN_LINES)).toBe("volume");
    expect(detectMetrocountKindFromLines(["Event List Report"])).toBe("volume");
    expect(detectMetrocountKindFromLines(["Column Legend: Date,Time,A,B"])).toBe("volume");
    expect(detectMetrocountKindFromLines(["hello world"])).toBe("unknown");
  });
});

describe("movementFromMcFilename", () => {
  it("reads spaced, dashed, and compact Peek bounds", () => {
    expect(movementFromMcFilename("00032333 W.txt")).toBe("WT");
    expect(movementFromMcFilename("00011394_EB.txt")).toBe("ET");
    expect(movementFromMcFilename("32333W2.PRN")).toBe("WT");
    expect(movementFromMcFilename("32333WB2.PRN")).toBe("WT");
    expect(movementFromMcFilename("00032333 XX.txt")).toBeNull();
    expect(movementFromMcFilename("11394E1.prn")).toBe("ET");
    expect(movementFromMcFilename("19284N.PRN")).toBe("NT");
    expect(movementFromMcFilename("19284S.PRN")).toBe("ST");
    expect(movementFromMcFilename("00032333.PRN")).toBeNull();
    expect(movementFromMcFilename("")).toBeNull();
    expect(movementFromMcFilename("folder/notes.prn")).toBeNull();
    expect(movementFromMcFilename("00032333 _.txt")).toBeNull();
  });
});

describe("detectMetrocountKind", () => {
  it("reads class PRN files through the upload helper", async () => {
    await expect(detectMetrocountKind(new File([CLASS_PRN_LINES.join("\n")], "32333W2.PRN"))).resolves.toBe("class");
    await expect(detectMetrocountKind(new File([VOLUME_PRN_LINES.join("\n")], "00018040.prn"))).resolves.toBe("volume");
    await expect(detectMetrocountKind(new File([""], "empty.prn"))).resolves.toBe("unknown");
  });
});

describe("kindBadgeLabel", () => {
  it("labels class, volume, and unknown kinds", () => {
    expect(kindBadgeLabel("class")).toBe("CLASS");
    expect(kindBadgeLabel("volume")).toBe("VOLUME");
    expect(kindBadgeLabel("unknown")).toBe("UNKNOWN");
  });
});

describe("computeMetrocountPlan", () => {
  it("does not require movement choice for compact Peek class PRN names", () => {
    const file = new File([CLASS_PRN_LINES.join("\n")], "32333W2.PRN");
    const { tasks } = computeMetrocountPlan([
      { file, relativePath: "32333W2.PRN", mcKind: "class" },
    ]);
    expect(tasks[0].fileMovement).toBe("WT");
    expect(tasks[0].requiresMovementChoice).toBe(false);
  });

  it("requires a class movement pair when the filename has no bound", () => {
    const file = new File([CLASS_PRN_LINES.join("\n")], "00032333.PRN");
    const { tasks } = computeMetrocountPlan([
      { file, relativePath: "00032333.PRN", mcKind: "class" },
    ]);
    expect(tasks[0].fileMovement).toBeNull();
    expect(tasks[0].requiresMovementChoice).toBe(true);
  });
});
