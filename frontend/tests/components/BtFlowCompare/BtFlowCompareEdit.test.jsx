// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BtFlowCompareModal } from "@/components/BtFlowCompare.jsx";
import { fetchBtAtrFlow, saveAllFlowEdits } from "@/api/ops.js";
import { readStoredEdits } from "@/lib/allFlowEditCache.js";
import { DELIVERABLE_SAVED_MESSAGE, SAVED_MESSAGE } from "@/components/AllFlowEditActions.jsx";
import { tmcFileCsv } from "@/lib/allFlowExport.js";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/components/BtFlowCompareMap.jsx", () => ({
  default: (props) => {
    const pin = props.pins?.[0];
    return (
      <div data-testid="flow-compare-map">
        <button type="button" onClick={() => props.onAddPin(34.07, -118.02, { code: "001", locationKey: "loc-001" })}>
          add pin
        </button>
        <button type="button" onClick={() => props.onAddPin(34.08, -118.03, { code: "a001", locationKey: "atr:a001" })}>
          add atr pin
        </button>
        <button type="button" onClick={() => props.onAtrViewChange?.(!props.atrView)}>
          ATR/ADT view
        </button>
        <span data-testid="st">{pin ? props.cells?.[pin.id]?.ST ?? "" : ""}</span>
        <span data-testid="slot-edit">{String(Boolean(props.onSlotEdit))}</span>
        <span data-testid="gv-actions">{String(Boolean(props.globalViewEditActions))}</span>
        {props.sidebarFilters}
      </div>
    );
  },
  FlowCompareHelp: () => null,
}));

vi.mock("@/api/ops.js", () => ({
  fetchAllFlowState: vi.fn(() => Promise.resolve({ state: null })),
  saveAllFlowState: vi.fn(() => Promise.resolve({ ok: true })),
  fetchBtAtrFlow: vi.fn(() => Promise.resolve({ ok: true, files: [] })),
  fetchAllFlowEdits: vi.fn(() => Promise.resolve({ edits: [] })),
  saveAllFlowEdits: vi.fn(() => Promise.resolve({ ok: true, edits: [] })),
}));

vi.mock("@/lib/visualViewportBox.js", () => ({
  useVisualViewportBox: () => ({ width: 1200, height: 800, offsetTop: 0, offsetLeft: 0 }),
  visualViewportFillStyle: () => ({}),
  visualViewportModalStyle: () => ({}),
}));

const theme = getUploadTheme(false);

const carsFile = {
  file_name: "26-010051 Cars-001.csv",
  object_name: "Flowed/CSV/26-010051 Cars-001.csv",
  movements: ["NL", "NT", "NR"],
  intervals: ["5/13/2026 7:00", "5/13/2026 7:15"],
  series: { NL: { values: [1, 1] }, NT: { values: [3, 3] }, NR: { values: [1, 1] } },
};

function renderCompare() {
  return render(
    <BtFlowCompareModal
      open
      onClose={() => {}}
      result={{ files: [carsFile] }}
      projectId="26-010051"
      theme={theme}
      d={false}
      variant="page"
    />,
  );
}

async function addPinWithCounts() {
  fireEvent.click(await screen.findByRole("checkbox", { name: "Cars" }));
  fireEvent.click(await screen.findByRole("button", { name: "add pin" }));
  await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("10"));
}

function openSheet() {
  fireEvent.click(screen.getByRole("button", { name: /Edit data/ }));
  return screen.getByRole("dialog", { name: "Edit data" });
}

function typeCell(dialog, label, value) {
  const cell = within(dialog).getByRole("textbox", { name: label });
  fireEvent.change(cell, { target: { value } });
  fireEvent.blur(cell);
}

describe("BtFlowCompareModal spreadsheet edits", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.mocked(saveAllFlowEdits).mockClear();
    vi.mocked(fetchBtAtrFlow).mockReset();
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({ ok: true, files: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows Edit data in the All Flow header, with no In/Out edit", async () => {
    renderCompare();
    await addPinWithCounts();
    expect(screen.getByRole("button", { name: /Edit data/ })).toBeTruthy();
    expect(screen.getByTestId("slot-edit").textContent).toBe("false");
    expect(screen.getByTestId("gv-actions").textContent).toBe("false");
    expect(screen.queryByRole("button", { name: /^reset$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^save$/i })).toBeNull();
  });

  it("puts Import and Edit data in the header row of Export, and Import is always active", async () => {
    renderCompare();
    await addPinWithCounts();
    const edit = screen.getByRole("button", { name: /Edit data/ });
    const header = edit.closest('[class*="z-30"]');
    expect(within(header).getByRole("button", { name: /^export$/i })).toBeTruthy();
    const importButton = within(header).getByRole("button", { name: /^import$/i });
    expect(importButton.disabled).toBe(false);
  });

  it("Import of the original export succeeds and restores All Flow after Save", async () => {
    renderCompare();
    await addPinWithCounts();
    const dialog = openSheet();
    typeCell(dialog, "5/13/2026 7:00 NT", "8");
    fireEvent.click(within(dialog).getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("15"));
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    fireEvent.click(within(screen.getByRole("dialog", { name: /are you sure/i })).getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^save$/i })).toBeNull());
    expect(screen.getByTestId("st").textContent).toBe("15");

    const csv = tmcFileCsv(carsFile);
    const input = screen.getByTestId("main-import-input");
    await act(async () => {
      fireEvent.change(input, { target: { files: [{ name: "original.csv", text: async () => csv }] } });
    });
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Import succeeded/));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("10"));
  });

  it("Import on the map applies an edited file to All Flow without opening the spreadsheet", async () => {
    renderCompare();
    await addPinWithCounts();
    const csv = tmcFileCsv({ ...carsFile, series: { ...carsFile.series, NT: { values: [8, 3] } } });
    const input = screen.getByTestId("main-import-input");
    await act(async () => {
      fireEvent.change(input, { target: { files: [{ name: "version.csv", text: async () => csv }] } });
    });
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("15"));
    expect(screen.queryByRole("dialog", { name: "Edit data" })).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/Import succeeded/);
    expect(screen.getByTestId("edit-data-count").textContent).toBe("1");
    expect(saveAllFlowEdits).not.toHaveBeenCalled();
  });

  it("shows Importing while a CSV is read, then the template error", async () => {
    renderCompare();
    await addPinWithCounts();
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const input = screen.getByTestId("main-import-input");
    await act(async () => {
      fireEvent.change(input, { target: { files: [{ name: "wrong.csv", text: () => pending }] } });
    });
    expect(screen.getByRole("status").textContent).toMatch(/Importing/);
    expect(screen.getByRole("button", { name: /importing/i }).disabled).toBe(true);
    await act(async () => { release("nothing useful"); });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/does not match the Edit data export template/));
    expect(screen.getByRole("button", { name: /^import$/i }).disabled).toBe(false);
  });

  it("opens the spreadsheet with Export next to Import, then Undo, Redo, Reset, and Save changes", async () => {
    renderCompare();
    await addPinWithCounts();
    const dialog = openSheet();
    const labels = within(dialog).getAllByRole("button").map((button) => button.textContent.trim());
    expect(labels.slice(0, 6)).toEqual(["Export", "Import", "Undo", "Redo", "Reset", "Save changes"]);
    expect(within(dialog).queryByRole("button", { name: /Save edits/ })).toBeNull();
    expect(within(dialog).getByRole("tab", { name: "Cars" })).toBeTruthy();
  });

  it("Save changes shows the edit in All Flow only, then Save appears next to Edit data", async () => {
    renderCompare();
    await addPinWithCounts();
    const dialog = openSheet();
    typeCell(dialog, "5/13/2026 7:00 NT", "8");
    fireEvent.click(within(dialog).getByRole("button", { name: /^save changes$/i }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit data" })).toBeNull());
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(SAVED_MESSAGE));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("15"));
    expect(saveAllFlowEdits).not.toHaveBeenCalled();
    expect(Object.keys(readStoredEdits("26-010051"))).toHaveLength(1);
    expect(screen.getByTestId("edit-data-count").textContent).toBe("1");
    expect(screen.getByRole("button", { name: /^save$/i })).toBeTruthy();
  });

  it("Reset applies to All Flow without Save changes", async () => {
    renderCompare();
    await addPinWithCounts();
    const dialog = openSheet();
    typeCell(dialog, "5/13/2026 7:00 NT", "8");
    fireEvent.click(within(dialog).getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("15"));

    const again = openSheet();
    fireEvent.click(within(again).getByRole("button", { name: /^reset$/i }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("10"));
    expect(screen.getByRole("dialog", { name: "Edit data" })).toBeTruthy();
    expect(readStoredEdits("26-010051")).toEqual({});
    expect(screen.queryByTestId("edit-data-count")).toBeNull();
    expect(screen.queryByRole("button", { name: /^save$/i })).toBeNull();
  });

  it("closing without saving drops the typed edit after a confirm", async () => {
    renderCompare();
    await addPinWithCounts();
    const dialog = openSheet();
    typeCell(dialog, "5/13/2026 7:00 NT", "8");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    const ask = screen.getByRole("dialog", { name: /discard unsaved changes/i });
    expect(ask.textContent).toMatch(/save changes/i);
    fireEvent.click(within(ask).getByRole("button", { name: /^discard$/i }));
    expect(screen.queryByRole("dialog", { name: "Edit data" })).toBeNull();
    expect(screen.getByTestId("st").textContent).toBe("10");
    expect(readStoredEdits("26-010051")).toEqual({});
  });

  it("Save next to Edit data asks first, then writes the edits and clears the working copy", async () => {
    renderCompare();
    await addPinWithCounts();
    const dialog = openSheet();
    typeCell(dialog, "5/13/2026 7:00 NT", "8");
    fireEvent.click(within(dialog).getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^save$/i })).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    const confirm = screen.getByRole("dialog", { name: /are you sure you want to save the changes/i });
    fireEvent.click(within(confirm).getByRole("button", { name: /^cancel$/i }));
    expect(saveAllFlowEdits).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    fireEvent.click(within(screen.getByRole("dialog", { name: /are you sure/i })).getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(saveAllFlowEdits).toHaveBeenCalledTimes(1));
    const [, edits] = vi.mocked(saveAllFlowEdits).mock.calls[0];
    expect(edits).toEqual([expect.objectContaining({ study: "tmc", loc: "001", movement: "NT", value: 8 })]);
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(DELIVERABLE_SAVED_MESSAGE));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^save$/i })).toBeNull());
    expect(readStoredEdits("26-010051")).toEqual({});
    expect(screen.getByTestId("st").textContent).toBe("15");
  });

  it("restores saved changes when the project opens again in the same tab", async () => {
    const first = renderCompare();
    await addPinWithCounts();
    const dialog = openSheet();
    typeCell(dialog, "5/13/2026 7:00 NT", "8");
    fireEvent.click(within(dialog).getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("15"));
    first.unmount();

    renderCompare();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Cars" }));
    fireEvent.click(await screen.findByRole("button", { name: "add pin" }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("15"));
    expect(screen.getByTestId("edit-data-count").textContent).toBe("1");
  });

  it("Save changes shows an ATR volume Totals edit on All Flow", async () => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({
      ok: true,
      files: [{
        file_name: "26-770145 Volume-a001",
        loc_index: "a001",
        location_id: "001",
        source: "alg_report",
        movements: ["NT", "ST"],
        intervals: ["5/13/2026 7:00", "5/13/2026 7:15"],
        series: { NT: { values: [4, 6] }, ST: { values: [1, 2] } },
      }],
    });
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{ files: [] }}
        projectId="26-770145"
        theme={theme}
        d={false}
        variant="page"
        atrStudy
      />,
    );
    await screen.findByRole("checkbox", { name: "Volume" });
    fireEvent.click(screen.getByRole("button", { name: "add atr pin" }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("10"));
    const dialog = openSheet();
    typeCell(dialog, "5/13/2026 7:00 NT", "20");
    fireEvent.click(within(dialog).getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit data" })).toBeNull());
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("26"));
    expect(saveAllFlowEdits).not.toHaveBeenCalled();
  });

  it.each([
    ["26-770145", "a001", "001"],
    ["26-240035", "a004", "004"],
  ])("ATR class %s: Edit data counts typed class cells, not the volume mirror", async (projectId, loc, locationId) => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({
      ok: true,
      files: [{
        file_name: `${projectId} Class-${loc}`,
        loc_index: loc,
        location_id: locationId,
        source: "alg_report",
        movements: ["NT", "ST"],
        intervals: ["5/13/2026 7:00", "5/13/2026 7:15"],
        series: { NT: { values: [10, 12] }, ST: { values: [5, 6] } },
        class_keys: ["FHWA2", "FHWA3"],
        class_series: {
          NT: { FHWA2: { values: [7, 8] }, FHWA3: { values: [3, 4] } },
          ST: { FHWA2: { values: [5, 6] }, FHWA3: { values: [0, 0] } },
        },
      }],
    });
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{ files: [] }}
        projectId={projectId}
        theme={theme}
        d={false}
        variant="page"
        atrStudy
      />,
    );
    await screen.findByRole("checkbox", { name: "Volume" });
    const dialog = openSheet();
    typeCell(dialog, "5/13/2026 7:00 FHWA2", "17");
    fireEvent.click(within(dialog).getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit data" })).toBeNull());
    expect(Object.keys(readStoredEdits(projectId))).toHaveLength(2);
    expect(screen.getByTestId("edit-data-count").textContent).toBe("1");

    const again = openSheet();
    typeCell(again, "5/13/2026 7:15 FHWA3", "9");
    fireEvent.click(within(again).getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit data" })).toBeNull());
    expect(Object.keys(readStoredEdits(projectId))).toHaveLength(4);
    expect(screen.getByTestId("edit-data-count").textContent).toBe("2");
  });

  it.each([
    ["26-010051", "001", "26-770145", "a001"],
    ["26-430168", "015", "26-240035", "a004"],
  ])("TMC %s with ATR class overlay: Edit data counts both studies without doubling ATR", async (tmcProject, tmcLoc, atrProject, atrLoc) => {
    const tmc = {
      ...carsFile,
      file_name: `${tmcProject} Cars-${tmcLoc}.csv`,
      object_name: `Flowed/CSV/${tmcProject} Cars-${tmcLoc}.csv`,
    };
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({
      ok: true,
      files: [{
        file_name: `${atrProject} Class-${atrLoc}`,
        loc_index: atrLoc,
        location_id: atrLoc.replace(/^a/, ""),
        source: "alg_report",
        movements: ["NT", "ST"],
        intervals: ["5/13/2026 7:00", "5/13/2026 7:15"],
        series: { NT: { values: [10, 12] }, ST: { values: [5, 6] } },
        class_keys: ["FHWA2", "FHWA3"],
        class_series: {
          NT: { FHWA2: { values: [7, 8] }, FHWA3: { values: [3, 4] } },
          ST: { FHWA2: { values: [5, 6] }, FHWA3: { values: [0, 0] } },
        },
      }],
    });
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{ files: [tmc] }}
        projectId={atrProject}
        theme={theme}
        d={false}
        variant="page"
        atrStudy
      />,
    );
    await screen.findByRole("checkbox", { name: "Volume" });
    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Cars" }));
    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));
    await screen.findByRole("checkbox", { name: "Volume" });
    const dialog = openSheet();
    typeCell(dialog, "5/13/2026 7:00 FHWA2", "17");
    fireEvent.click(within(dialog).getByRole("tab", { name: "TMC" }));
    typeCell(dialog, "5/13/2026 7:00 NT", "8");
    fireEvent.click(within(dialog).getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit data" })).toBeNull());
    expect(Object.keys(readStoredEdits(atrProject))).toHaveLength(3);
    expect(screen.getByTestId("edit-data-count").textContent).toBe("2");
  });
});
