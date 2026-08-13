import { afterEach, describe, expect, it, vi } from "vitest";
import * as uploadClassification from "../../../src/lib/uploadClassification.js";
import {
  HOME_UPLOAD_TARGET,
  inferHomeProjectId,
  isMetrocountTubeFilename,
  routeHomeUpload,
} from "../../../src/lib/homeUploadRouter.js";

vi.mock("../../../src/hooks/metrocountUpload.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    detectMetrocountKind: vi.fn(async (file) => {
      const text = await file.slice(0, 256).text();
      if (text.includes("*BEGIN") || /^\d{6}\s+\d{4}\s+[12]\s+/m.test(text)) return "class";
      if (text.toLowerCase().includes("event list report")) return "volume";
      return "unknown";
    }),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isMetrocountTubeFilename", () => {
  it("matches tube-count txt/prn naming patterns", () => {
    expect(isMetrocountTubeFilename("00011394.txt")).toBe(true);
    expect(isMetrocountTubeFilename("00011394 E.txt")).toBe(true);
    expect(isMetrocountTubeFilename("00011394 EB.txt")).toBe(true);
    expect(isMetrocountTubeFilename("00011394.prn")).toBe(true);
    expect(isMetrocountTubeFilename("folder/00011394 EB.txt")).toBe(true);
    expect(isMetrocountTubeFilename("00011394_EB.txt")).toBe(true);
    expect(isMetrocountTubeFilename("00011394-EB.prn")).toBe(true);
    expect(isMetrocountTubeFilename("00011394 W_corrupted.txt")).toBe(true);
    expect(isMetrocountTubeFilename("00011394_corrupted.txt")).toBe(true);
  });

  it("rejects BT-style and non-tube names", () => {
    expect(isMetrocountTubeFilename("notes.txt")).toBe(false);
    expect(isMetrocountTubeFilename("26-360050 report.txt")).toBe(false);
    expect(isMetrocountTubeFilename("readme.txt")).toBe(false);
    expect(isMetrocountTubeFilename("11394.txt")).toBe(false);
    expect(isMetrocountTubeFilename("00011394 ABC.txt")).toBe(false);
    expect(isMetrocountTubeFilename("")).toBe(false);
  });
});

describe("routeHomeUpload", () => {
  it("rejects empty selection", async () => {
    const result = await routeHomeUpload([]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("empty");
  });

  it("rejects ignore-only selection", async () => {
    const junk = new File([""], ".DS_Store");
    const result = await routeHomeUpload([{ file: junk, relativePath: junk.name }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("unsupported");
  });

  it("rejects mixed BT, metrocount, and TRJ together", async () => {
    const csv = new File(["a,b"], "26-360050-001.csv", { type: "text/csv" });
    const txt = new File(["x"], "00011394.txt", { type: "text/plain" });
    const trj = new File(["trj"], "a.trj");
    const result = await routeHomeUpload([
      { file: csv, relativePath: csv.name },
      { file: txt, relativePath: txt.name },
      { file: trj, relativePath: trj.name },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("mixed");
      expect(result.message).toMatch(/one source type/i);
      expect(result.kinds).toEqual(expect.arrayContaining(["bt", "metrocount", "trj"]));
    }
  });

  it("rejects mixed BT and metrocount", async () => {
    const csv = new File(["a,b"], "26-360050-001.csv", { type: "text/csv" });
    const txt = new File(["x"], "00011394.txt", { type: "text/plain" });
    const result = await routeHomeUpload([
      { file: csv, relativePath: csv.name },
      { file: txt, relativePath: txt.name },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("mixed");
      expect(result.message).toMatch(/Tube counts .* with BT Manual counts/i);
    }
  });

  it("rejects mixed BT and TRJ", async () => {
    const csv = new File(["a,b"], "26-360050-001.csv", { type: "text/csv" });
    const trj = new File(["trj"], "a.trj");
    const result = await routeHomeUpload([
      { file: csv, relativePath: csv.name },
      { file: trj, relativePath: trj.name },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("mixed");
      expect(result.message).toMatch(/BT Manual counts with TRJ/i);
    }
  });

  it("rejects empty selection when items lack file handles", async () => {
    const result = await routeHomeUpload([{ relativePath: "a.csv" }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("empty");
  });

  it("rejects mixed trj and metrocount", async () => {
    const trj = new File(["trj"], "a.trj");
    const txt = new File(["x"], "00011394.txt");
    const result = await routeHomeUpload([
      { file: trj, relativePath: trj.name },
      { file: txt, relativePath: txt.name },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("mixed");
  });

  it("routes metrocount by tube filename and prn extension", async () => {
    const txt = new File(["*BEGIN"], "00011394.txt", { type: "text/plain" });
    const prn = new File(["data"], "site.prn");
    const txtResult = await routeHomeUpload([{ file: txt, relativePath: txt.name }]);
    const prnResult = await routeHomeUpload([{ file: prn, relativePath: `dir/${prn.name}` }]);
    expect(txtResult.ok).toBe(true);
    expect(prnResult.ok).toBe(true);
    if (txtResult.ok) {
      expect(txtResult.target).toBe(HOME_UPLOAD_TARGET.METROCOUNT);
      expect(txtResult.files).toHaveLength(1);
      expect(txtResult.pickMode).toBe("files");
    }
    if (prnResult.ok) {
      expect(prnResult.target).toBe("metrocount");
      expect(prnResult.rootName).toBe("dir");
    }
  });

  it("routes compact Peek class PRN names like 32333W2.PRN to metrocount", async () => {
    const file = new File(["class prn"], "32333W2.PRN");
    const result = await routeHomeUpload([{ file, relativePath: file.name }]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target).toBe(HOME_UPLOAD_TARGET.METROCOUNT);
      expect(result.files).toHaveLength(1);
    }
  });

  it("routes tube-named corrupted fixtures to metrocount without content sniff", async () => {
    const { detectMetrocountKind } = await import("../../../src/hooks/metrocountUpload.js");
    const sniff = vi.mocked(detectMetrocountKind);
    sniff.mockClear();
    const corrupt = new File([new Uint8Array([0, 1, 2, 255])], "00011394 W_corrupted.txt", {
      type: "text/plain",
    });
    const result = await routeHomeUpload([{ file: corrupt, relativePath: corrupt.name }]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target).toBe(HOME_UPLOAD_TARGET.METROCOUNT);
      expect(result.files).toHaveLength(1);
    }
    expect(sniff).not.toHaveBeenCalled();
  });

  it("routes ambiguous metrocount txt by content sniff", async () => {
    const txt = new File(["*BEGIN class data"], "notes.txt", { type: "text/plain" });
    const result = await routeHomeUpload([{ file: txt, relativePath: txt.name }]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.target).toBe("metrocount");
  });

  it("routes ambiguous non-metrocount txt to BT", async () => {
    const txt = new File(["plain notes"], "notes.txt", { type: "text/plain" });
    const result = await routeHomeUpload([{ file: txt, relativePath: txt.name }]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target).toBe("bt");
      expect(result.pickMode).toBe("files");
    }
  });

  it("routes BT folder trees in folder pick mode", async () => {
    const csv = new File(["a,b"], "26-360050 Cars-001.csv", { type: "text/csv" });
    const result = await routeHomeUpload([{ file: csv, relativePath: `Project/${csv.name}` }]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target).toBe("bt");
      expect(result.pickMode).toBe("folder");
      expect(result.rootName).toBe("Project");
    }
  });

  it("routes trj-only folders and filters non-trj companions when only trj kind wins", async () => {
    const trj = new File(["trj"], "sample.trj", { type: "application/octet-stream" });
    const result = await routeHomeUpload([{ file: trj, relativePath: `folder/${trj.name}` }]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target).toBe("trj");
      expect(result.rootName).toBe("folder");
      expect(result.items).toHaveLength(1);
    }
  });

  it("labels multi-file flat selections", async () => {
    const a = new File(["a"], "26-360050-001.csv");
    const b = new File(["b"], "26-360050-002.csv");
    const result = await routeHomeUpload([
      { file: a, relativePath: a.name },
      { file: b, relativePath: b.name },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rootName).toBe("2 files");
  });

  it("ignores system junk beside valid metrocount files", async () => {
    const txt = new File(["*BEGIN"], "00011394.txt");
    const junk = new File([""], "Thumbs.db");
    const result = await routeHomeUpload([
      { file: txt, relativePath: txt.name },
      { file: junk, relativePath: junk.name },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target).toBe("metrocount");
      expect(result.items).toHaveLength(1);
    }
  });

  it("routes volume-like ambiguous txt to metrocount", async () => {
    const txt = new File(["Event List Report\nColumn Legend:"], "log.txt");
    const result = await routeHomeUpload([{ file: txt, relativePath: txt.name }]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.target).toBe("metrocount");
  });

  it("rejects when filtering leaves no files for the selected upload type", async () => {
    const realGetExtension = uploadClassification.getExtension;
    let calls = 0;
    vi.spyOn(uploadClassification, "getExtension").mockImplementation((fileName) => {
      calls += 1;
      // Classify as metrocount (.prn), then fail the post-target extension filter.
      return calls === 1 ? ".prn" : ".csv";
    });
    const file = new File(["data"], "site.prn");
    const result = await routeHomeUpload([{ file, relativePath: file.name }]);
    expect(realGetExtension(file.name)).toBe(".prn");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("unsupported");
      expect(result.message).toMatch(/No valid files remained after filtering/i);
    }
  });
});

describe("inferHomeProjectId", () => {
  it("returns dominant project code from BT files", () => {
    const items = [
      { file: new File(["a"], "26-360050 Cars-001.csv"), relativePath: "26-360050 Cars-001.csv" },
      { file: new File(["b"], "26-360050 Cars-002.csv"), relativePath: "26-360050 Cars-002.csv" },
      { file: new File(["c"], "26-999999 Cars-001.csv"), relativePath: "26-999999 Cars-001.csv" },
    ];
    expect(inferHomeProjectId(items)).toBe("26-360050");
  });

  it("returns empty when no project codes exist", () => {
    expect(inferHomeProjectId([{ file: new File(["x"], "notes.txt"), relativePath: "notes.txt" }])).toBe("");
  });
});
