import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  allFlowStandaloneHref,
  openBtFlowCompareStandaloneTab,
  readBtFlowCompareStandaloneToken,
  consumeBtFlowCompareStandaloneData,
  applyBtFlowCompareAuth,
  latestBtAllFlowFiles,
  uploadAndPlotKmz,
  uploadAndPlotAtrKmz,
  validateKmzPick,
  kmzFileNameIsAtr,
  kmzFileNameIsTmc,
  validateAtrKmzPick,
  pickAtrKmz,
  kmzToolbarUploadLocked,
  skipAtrStudyKmzGate,
  overlayKmzConfirmCopy,
  kmzStatusIsMultiProjectIdFlag,
  kmzToolbarStatusClass,
} from "@/lib/btFlowCompareLaunch.js";

const fetchUploadLimits = vi.fn();
const executeResumableUpload = vi.fn();
const settleBulkPlotItems = vi.fn();
const fetchProjectLocations = vi.fn();
let connectivityWatchOnLost = null;

vi.mock("@/api/upload.js", () => ({
  fetchUploadLimits: (...args) => fetchUploadLimits(...args),
  settleBulkPlotItems: (...args) => settleBulkPlotItems(...args),
}));

vi.mock("@/lib/executeResumableUpload.js", () => ({
  newRequestId: () => "req-test",
  executeResumableUpload: (...args) => executeResumableUpload(...args),
}));

vi.mock("@/api/ops.js", () => ({
  fetchProjectLocations: (...args) => fetchProjectLocations(...args),
  fetchBtAllFlow: vi.fn(),
}));

vi.mock("@/lib/connectivityProbe.js", () => ({
  startUploadConnectivityWatch: ({ onLost }) => {
    connectivityWatchOnLost = onLost;
    return () => {
      connectivityWatchOnLost = null;
    };
  },
}));

function fakeFile(name) {
  return { name, size: 10 };
}

describe("validateKmzPick", () => {
  it("rejects non-KMZ files", () => {
    const result = validateKmzPick(fakeFile("26-450017 Locations List.xlsx"), "26-450017");
    expect(result.file).toBeNull();
    expect(result.errorKind).toBe("not_kmz");
  });

  it("rejects project mismatch", () => {
    const result = validateKmzPick(fakeFile("26-999999 TMC Google Map.kmz"), "26-450017");
    expect(result.file).toBeNull();
    expect(result.errorKind).toBe("project_mismatch");
  });

  it("rejects missing project id in filename", () => {
    const result = validateKmzPick(fakeFile("TMC Google Map.kmz"), "26-450017");
    expect(result.file).toBeNull();
    expect(result.errorKind).toBe("missing_project");
  });

  it("accepts matching KMZ/KML", () => {
    const kmz = fakeFile("26-450017 TMC Google Map.kmz");
    expect(validateKmzPick(kmz, "26-450017").file).toBe(kmz);
    const kml = fakeFile("26-450017 map.kml");
    expect(validateKmzPick(kml, "26-450017").file).toBe(kml);
  });

  it("rejects a KMZ whose name has two project IDs, even when one matches", () => {
    const kmz = fakeFile("26-450017 26-999999 TMC Google Map.kmz");
    const result = validateKmzPick(kmz, "26-450017");
    expect(result.file).toBeNull();
    expect(result.errorKind).toBe("multiple_project_ids");
    expect(result.error).toMatch(/more than one project ID/i);
    expect(result.projectIds).toEqual(["26-450017", "26-999999"]);
    const atr = pickAtrKmz(fakeFile("26-770145 26-240035 ATR Google Map.kmz"), "26-240035", true);
    expect(atr.file).toBeNull();
    expect(atr.errorKind).toBe("multiple_project_ids");
    expect(atr.error).toMatch(/26-770145/);
    expect(atr.error).toMatch(/26-240035/);
  });

  it("skips project-id rules for an overlay KMZ", () => {
    const other = fakeFile("26-999999 TMC Google Map.kmz");
    expect(validateKmzPick(other, "26-450017", { matchProjectId: false }).file).toBe(other);
    expect(validateKmzPick(fakeFile("26-770146 TMC Google Map.kmz"), "26-770145", { matchProjectId: false }).file)
      .toBeTruthy();
    const unnamed = fakeFile("TMC Google Map.kmz");
    expect(validateKmzPick(unnamed, "26-450017", { matchProjectId: false }).file).toBe(unnamed);
    expect(validateKmzPick(fakeFile("notes.xlsx"), "26-450017", { matchProjectId: false }).errorKind).toBe("not_kmz");
    const dual = validateKmzPick(
      fakeFile("26-450017 26-999999 TMC Google Map.kmz"),
      "26-111111",
      { matchProjectId: false },
    );
    expect(dual.file).toBeNull();
    expect(dual.errorKind).toBe("multiple_project_ids");
  });

  it("rejects an ATR KMZ on the TMC upload for two loc sets", () => {
    expect(kmzFileNameIsAtr("26-770145 ATR Google Map.kmz")).toBe(true);
    expect(kmzFileNameIsAtr("26-480104_ATR Google Map.kmz")).toBe(true);
    expect(kmzFileNameIsAtr("26-450017 TMC Google Map.kmz")).toBe(false);
    const overlay = validateKmzPick(
      fakeFile("26-770145 ATR Google Map.kmz"),
      "26-770145",
      { matchProjectId: false },
    );
    expect(overlay.file).toBeNull();
    expect(overlay.errorKind).toBe("wrong_study");
    expect(overlay.error).toMatch(/ATR KMZ/i);
    const other = validateKmzPick(fakeFile("26-450017 ATR stations.kml"), "26-450017");
    expect(other.file).toBeNull();
    expect(other.errorKind).toBe("wrong_study");
    expect(kmzToolbarStatusClass(overlay.error, true)).toMatch(/amber/);
    expect(validateKmzPick(fakeFile("26-450017 TMC Google Map.kmz"), "26-450017").file).toBeTruthy();
  });
});

describe("kmzToolbarUploadLocked", () => {
  it("locks the study KMZ in tools and leaves the overlay KMZ open", () => {
    expect(kmzToolbarUploadLocked(true, "atr")).toBe(true);
    expect(kmzToolbarUploadLocked(true, "tmc")).toBe(false);
    expect(kmzToolbarUploadLocked(false, "tmc")).toBe(true);
    expect(kmzToolbarUploadLocked(false, "atr")).toBe(false);
  });
});

describe("skipAtrStudyKmzGate", () => {
  it("closes All Flow so the next All Flow click can ask for the ATR KMZ again", () => {
    const closeAllFlow = vi.fn();
    skipAtrStudyKmzGate(closeAllFlow);
    expect(closeAllFlow).toHaveBeenCalledTimes(1);
    skipAtrStudyKmzGate(null);
  });
});

describe("overlayKmzConfirmCopy", () => {
  it("asks the user to confirm the overlay KMZ", () => {
    expect(overlayKmzConfirmCopy("tmc").title).toMatch(/TMC KMZ/i);
    expect(overlayKmzConfirmCopy("atr").title).toMatch(/ATR KMZ/i);
    expect(overlayKmzConfirmCopy("tmc").action).toMatch(/upload/i);
  });

  it("rejects an overlay KMZ whose name has two project IDs", () => {
    const tmc = validateKmzPick(
      fakeFile("26-770145 26-450017 TMC Google Map.kmz"),
      "26-770145",
      { matchProjectId: false },
    );
    expect(tmc.file).toBeNull();
    expect(tmc.errorKind).toBe("multiple_project_ids");
    expect(tmc.error).toMatch(/more than one project ID/i);
    expect(kmzStatusIsMultiProjectIdFlag(tmc.error)).toBe(true);
    const atr = pickAtrKmz(fakeFile("26-450017 26-770145 ATR Google Map.kmz"), "26-450017", false);
    expect(atr.file).toBeNull();
    expect(atr.errorKind).toBe("multiple_project_ids");
    expect(kmzToolbarStatusClass(tmc.error, true)).toMatch(/amber/);
    expect(kmzToolbarStatusClass("TMC pins (3 pins).", true)).toMatch(/emerald/);
  });
});

describe("validateAtrKmzPick", () => {
  it("rejects non-KMZ files", () => {
    const result = validateAtrKmzPick(fakeFile("26-770145 Counts.xlsx"));
    expect(result.file).toBeNull();
    expect(result.errorKind).toBe("not_kmz");
  });

  it("does not use TMC project-id filename rules", () => {
    const file = fakeFile("26-770145 ATR Google Map.kmz");
    expect(validateKmzPick(file, "26-770146").errorKind).toBe("wrong_study");
    expect(validateAtrKmzPick(file).file).toBe(file);
    expect(validateAtrKmzPick(fakeFile("ATR stations.kml")).file).toBeTruthy();
    expect(validateAtrKmzPick(file, "26-770146").file).toBe(file);
  });

  it("rejects a TMC KMZ on the ATR upload for two loc sets", () => {
    expect(kmzFileNameIsTmc("26-450017 TMC Google Map.kmz")).toBe(true);
    expect(kmzFileNameIsTmc("26-770145 ATR Google Map.kmz")).toBe(false);
    const overlay = validateAtrKmzPick(fakeFile("26-450017 TMC Google Map.kmz"), "26-450017");
    expect(overlay.file).toBeNull();
    expect(overlay.errorKind).toBe("wrong_study");
    expect(overlay.error).toMatch(/TMC KMZ/i);
    const other = pickAtrKmz(fakeFile("26-770145 TMC Google Map.kmz"), "26-770145", false);
    expect(other.file).toBeNull();
    expect(other.errorKind).toBe("wrong_study");
    expect(kmzToolbarStatusClass(overlay.error, true)).toMatch(/amber/);
    expect(validateAtrKmzPick(fakeFile("26-770145 ATR Google Map.kmz")).file).toBeTruthy();
  });
});

describe("pickAtrKmz", () => {
  it("takes an ATR KMZ named for the TRJ project in an ATR study", () => {
    const file = fakeFile("26-770145 ATR Google Map.kmz");
    expect(pickAtrKmz(file, "26-770145", true).file).toBe(file);
  });

  it("rejects an ATR KMZ of another project in an ATR study", () => {
    const result = pickAtrKmz(fakeFile("26-770146 ATR Google Map.kmz"), "26-770145", true);
    expect(result.file).toBeNull();
    expect(result.errorKind).toBe("project_mismatch");
    expect(result.error).toMatch(/26-770146/);
    expect(result.error).toMatch(/26-770145/);
  });

  it("rejects an ATR KMZ with no project ID in an ATR study", () => {
    const result = pickAtrKmz(fakeFile("ATR stations.kmz"), "26-770145", true);
    expect(result.file).toBeNull();
    expect(result.errorKind).toBe("missing_project");
  });

  it("keeps accepting an ATR KMZ outside an ATR study", () => {
    const file = fakeFile("26-770146 ATR Google Map.kmz");
    expect(pickAtrKmz(file, "26-770145", false).file).toBe(file);
    const other = fakeFile("26-450017 ATR Google Map.kmz");
    expect(pickAtrKmz(other, "26-770145", false).file).toBe(other);
  });
});

describe("latestBtAllFlowFiles", () => {
  it("keeps only the newest GCS-append version per logical file", () => {
    const files = [
      { file_name: "26-450017 Cars-001(11).csv", created_at: "2026-07-14T03:28:00+08:00" },
      { file_name: "26-450017 Cars-001(10).csv", created_at: "2026-07-13T02:00:00+08:00" },
      { file_name: "26-450017 Cars-002(11).csv", created_at: "2026-07-14T03:28:05+08:00" },
    ];
    const latest = latestBtAllFlowFiles(files);
    expect(latest.map((f) => f.file_name)).toEqual([
      "26-450017 Cars-001(11).csv",
      "26-450017 Cars-002(11).csv",
    ]);
  });

  it("keeps a misspelled class file beside its corrected sibling", () => {
    const files = [
      {
        file_name: "26-450017 Crs-002.csv",
        object_name: "Flowed/csv/26-450017/002/26-450017 Crs-002.csv",
        movements: ["NL", "NT"],
        created_at: "2026-07-13T02:00:00+08:00",
      },
      {
        file_name: "26-450017 Cars-002.csv",
        object_name: "Flowed/csv/26-450017/002/26-450017 Cars-002.csv",
        movements: ["NL", "NT"],
        created_at: "2026-07-14T03:28:00+08:00",
      },
      {
        file_name: "26-450017 Biks-003.csv",
        object_name: "Flowed/csv/26-450017/003/26-450017 Biks-003.csv",
        movements: ["NL", "NT"],
        created_at: "2026-07-14T03:28:05+08:00",
      },
    ];
    const latest = latestBtAllFlowFiles(files);
    expect(latest.map((f) => f.file_name)).toEqual([
      "26-450017 Crs-002.csv",
      "26-450017 Cars-002.csv",
      "26-450017 Biks-003.csv",
    ]);
  });
});

describe("uploadAndPlotKmz", () => {
  beforeEach(() => {
    fetchUploadLimits.mockReset();
    executeResumableUpload.mockReset();
    settleBulkPlotItems.mockReset();
    fetchProjectLocations.mockReset();
    fetchUploadLimits.mockResolvedValue({ max_concurrent_resumable: 1 });
    executeResumableUpload.mockResolvedValue({
      errorItems: [],
      plotItems: [{ object_name: "26-450017 TMC Google Map.kmz" }],
    });
    settleBulkPlotItems.mockResolvedValue({ plotted: 1, failures: [] });
    fetchProjectLocations.mockResolvedValue({
      locations: [{ loc_index: "TMC-001", lat: 1, lng: 2 }],
    });
  });

  it("passes an abort signal through upload and plot settlement", async () => {
    const file = fakeFile("26-450017 TMC Google Map.kmz");
    const result = await uploadAndPlotKmz(file, "26-450017");

    expect(result.ok).toBe(true);
    expect(executeResumableUpload).toHaveBeenCalledWith(
      expect.any(Array),
      expect.any(Object),
      "req-test",
      expect.stringContaining("26-450017"),
      expect.any(Function),
      "26-450017",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(settleBulkPlotItems).toHaveBeenCalledWith(
      expect.any(Array),
      expect.stringContaining("26-450017"),
      "26-450017",
      "req-test",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("aborts KMZ upload when connectivity watch reports a lost network", async () => {
    executeResumableUpload.mockImplementation(async (_rows, _limits, _requestId, _prefix, _progress, _project, options) => {
      connectivityWatchOnLost?.();
      expect(options?.signal?.aborted).toBe(true);
      const err = new DOMException("Aborted", "AbortError");
      throw err;
    });

    const result = await uploadAndPlotKmz(fakeFile("26-450017 TMC Google Map.kmz"), "26-450017");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Aborted|Failed to upload/i);
    expect(settleBulkPlotItems).not.toHaveBeenCalled();
  });

  it("plots ATR KMZ without requiring TMC coords in the overlay file", async () => {
    fetchProjectLocations.mockResolvedValue({
      locations: [
        { loc_index: "001", lat: 29.9655, lng: -95.284 },
        { loc_index: "a001", lat: 29.9697, lng: -95.2832 },
      ],
    });
    const result = await uploadAndPlotAtrKmz(fakeFile("26-770145 ATR Google Map.kmz"), "26-770146");
    expect(result.ok).toBe(true);
    expect(executeResumableUpload).toHaveBeenCalledWith(
      expect.any(Array),
      expect.any(Object),
      "req-test",
      expect.stringContaining("26-770146"),
      expect.any(Function),
      "26-770146",
      expect.objectContaining({
        plotItemExtra: { kmz_study: "ATR" },
      }),
    );
    expect(result.locations.some((loc) => loc.loc_index === "a001")).toBe(true);
  });

  it("does not treat ATR overlay coords as a successful TMC KMZ plot", async () => {
    fetchProjectLocations.mockResolvedValue({
      locations: [{ loc_index: "a001", lat: 29.9697, lng: -95.2832 }],
    });
    const result = await uploadAndPlotKmz(fakeFile("26-450017 TMC Google Map.kmz"), "26-450017");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/TMC pin coordinates/i);
  });

  it("uploads an overlay TMC KMZ whose filename is not the open project", async () => {
    const result = await uploadAndPlotKmz(
      fakeFile("26-450017 TMC Google Map.kmz"),
      "26-770145",
      { matchProjectId: false },
    );
    expect(result.ok).toBe(true);
    expect(executeResumableUpload).toHaveBeenCalled();
  });

  it("rejects a TMC KMZ of another project when the gate requires a match", async () => {
    const result = await uploadAndPlotKmz(fakeFile("26-450017 TMC Google Map.kmz"), "26-770145");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/26-450017/);
    expect(executeResumableUpload).not.toHaveBeenCalled();
  });
});

describe("btFlowCompareLaunch localStorage handoff", () => {
  const opened = [];
  /** @type {Map<string, string>} */
  let store;
  /** @type {Map<string, string>} */
  let sessionStore;

  beforeEach(() => {
    store = new Map();
    sessionStore = new Map();
    const makeStorage = (map) => ({
      get length() {
        return map.size;
      },
      key(i) {
        return [...map.keys()][i] ?? null;
      },
      getItem(key) {
        return map.has(key) ? map.get(key) : null;
      },
      setItem(key, value) {
        map.set(String(key), String(value));
      },
      removeItem(key) {
        map.delete(String(key));
      },
      clear() {
        map.clear();
      },
    });
    const fakeLocal = makeStorage(store);
    const fakeSession = makeStorage(sessionStore);
    opened.length = 0;
    vi.stubGlobal("window", {
      location: { href: "http://localhost/" },
      localStorage: fakeLocal,
      sessionStorage: fakeSession,
      open: (url) => {
        opened.push(url);
        return { closed: false };
      },
      alert: () => {},
    });
    vi.stubGlobal("localStorage", fakeLocal);
    vi.stubGlobal("sessionStorage", fakeSession);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stores payload + JWT so a noopener tab can restore auth and data", () => {
    sessionStorage.setItem("bt_jwt", "test-jwt-token");
    const ok = openBtFlowCompareStandaloneTab({
      projectId: "26-450017",
      files: [{ file_name: "26-450017 Cars-001.csv" }],
      loadAllLocations: true,
    });
    expect(ok).toBe(true);
    expect(opened).toHaveLength(1);

    const url = new URL(opened[0], "http://localhost/");
    expect(url.searchParams.get("btFlowCompare")).toBe("1");
    const token = readBtFlowCompareStandaloneToken(url.search);
    expect(token).toBeTruthy();

    // Simulate noopener tab: wipe session JWT, then consume + restore from handoff.
    sessionStorage.removeItem("bt_jwt");
    const data = consumeBtFlowCompareStandaloneData(token);
    expect(data).toEqual({
      projectId: "26-450017",
      files: [],
      loadAllLocations: true,
      atrStudy: false,
      authToken: "test-jwt-token",
    });
    const stored = JSON.parse(sessionStorage.getItem(`btFlowCompare:${token}`) || "{}");
    expect(stored.files).toEqual([]);
    expect(applyBtFlowCompareAuth(data.authToken)).toBe(true);
    expect(sessionStorage.getItem("bt_jwt")).toBe("test-jwt-token");
    // localStorage is one-shot; sessionStorage keeps a sticky copy for refresh/remount
    expect(localStorage.length).toBe(0);
    expect(consumeBtFlowCompareStandaloneData(token)).toEqual(data);
  });

  it("hands an ATR study to the new tab with no BT files", () => {
    const ok = openBtFlowCompareStandaloneTab({ projectId: "26-770145", atrStudy: true });
    expect(ok).toBe(true);

    const url = new URL(opened[0], "http://localhost/");
    const token = readBtFlowCompareStandaloneToken(url.search);
    const data = consumeBtFlowCompareStandaloneData(token);
    expect(data.projectId).toBe("26-770145");
    expect(data.atrStudy).toBe(true);
    expect(data.files).toEqual([]);
    expect(data.loadAllLocations).toBe(false);
  });

  it("builds a same-tab All Flow URL for more than one project", () => {
    const tmcHref = allFlowStandaloneHref({ projectId: "26-120066", loadAllLocations: true });
    const atrHref = allFlowStandaloneHref({ projectId: "26-770145", atrStudy: true, loadAllLocations: false });
    const tmcUrl = new URL(tmcHref, "http://localhost/");
    const atrUrl = new URL(atrHref, "http://localhost/");
    expect(tmcUrl.searchParams.get("btFlowCompare")).toBe("1");
    expect(consumeBtFlowCompareStandaloneData(readBtFlowCompareStandaloneToken(tmcUrl.search))).toEqual(
      expect.objectContaining({ projectId: "26-120066", loadAllLocations: true, atrStudy: false }),
    );
    expect(consumeBtFlowCompareStandaloneData(readBtFlowCompareStandaloneToken(atrUrl.search))).toEqual(
      expect.objectContaining({ projectId: "26-770145", loadAllLocations: false, atrStudy: true }),
    );
  });
});
