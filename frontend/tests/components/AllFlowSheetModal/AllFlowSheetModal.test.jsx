// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RESET_MESSAGE, SAVE_FAILED_MESSAGE, SAVED_MESSAGE, SAVING_MESSAGE } from "@/components/AllFlowEditActions.jsx";
import { AllFlowSheetModal } from "@/components/AllFlowSheetModal.jsx";
import { downloadCsv } from "@/lib/allFlowEditExport.js";
import { tmcFileCsv } from "@/lib/allFlowExport.js";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/lib/allFlowEditExport.js", async (importOriginal) => ({
  ...(await importOriginal()),
  downloadCsv: vi.fn(),
}));

const theme = getUploadTheme(false);
const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15"];

function cars(loc, values = [3, 4]) {
  return {
    file_name: `26-120066 Cars-${loc}.csv`,
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values } },
  };
}

function trucks(loc) {
  return {
    file_name: `26-120066 Trucks-${loc}.csv`,
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values: [1, 2] } },
  };
}

function atrClass(loc, id) {
  return {
    loc_index: loc,
    location_id: id,
    file_name: `26-770145 Class-${loc}`,
    class_keys: ["FHWA2", "FHWA3"],
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values: [10, 12] } },
    class_series: { NT: { FHWA2: { values: [7, 8] }, FHWA3: { values: [3, 4] } } },
  };
}

function atrVolume(loc, id) {
  return {
    loc_index: loc,
    location_id: id,
    file_name: `26-770145 Volume-${loc}`,
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values: [10, 12] } },
  };
}

function renderModal(props = {}) {
  const handlers = { onSaveChanges: vi.fn(), onClose: vi.fn() };
  render(
    <AllFlowSheetModal
      atrStudy={false}
      tmcFilesBase={[cars("001"), trucks("001"), cars("014", [20, 30])]}
      atrFilesBase={null}
      savedEdits={{}}
      initialEdits={{}}
      projectId="26-120066"
      versionStudy="TMC"
      d={false}
      theme={theme}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

function typeCell(label, value) {
  const cell = screen.getByRole("textbox", { name: label });
  fireEvent.change(cell, { target: { value } });
  fireEvent.blur(cell);
}

describe("AllFlowSheetModal", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.mocked(downloadCsv).mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("TMC: one sheet per vehicle type of the picked location, on any loc", () => {
    renderModal();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Cars", "Trucks"]);
    const picker = screen.getByRole("combobox", { name: "Location" });
    expect([...picker.options].map((option) => option.textContent)).toEqual(["001", "014"]);
    fireEvent.change(picker, { target: { value: "014" } });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Cars"]);
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("20");
    expect(screen.getByText("Unit Type:")).toBeTruthy();
    expect(screen.getByText("Location:")).toBeTruthy();
    expect(screen.getByText("Edit the counts of each vehicle type. Each sheet is one vehicle type.")).toBeTruthy();
    expect(screen.queryByText(/Every sheet is one vehicle type/)).toBeNull();
  });

  it("hides TMC types that are not on the Flow Type sidebar, including with ATR overlay", () => {
    renderModal({
      tmcFilesBase: [
        cars("001"),
        trucks("001"),
        {
          file_name: "26-120066 Peds_Peds-001.csv",
          intervals: INTERVALS,
          movements: ["NT"],
          series: { NT: { values: [1, 1] } },
        },
      ],
      atrFilesBase: [atrVolume("a001", "001")],
    });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["TMC", "ATR", "Cars", "Trucks"]);
    expect(screen.queryByRole("tab", { name: "Peds_Peds" })).toBeNull();
  });

  it("TMC: a typed cell updates the sheet, Reset brings the upload back", async () => {
    const { onSaveChanges } = renderModal();
    typeCell("5/5/2026 7:00 NT", "9");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("9");
    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("3"));
    expect(screen.getByRole("status").textContent).toMatch(RESET_MESSAGE);
    expect(onSaveChanges).toHaveBeenCalledWith({}, []);
  });

  it("Undo and Redo step through the edits one at a time", () => {
    renderModal();
    const undo = screen.getByRole("button", { name: /^undo$/i });
    const redo = screen.getByRole("button", { name: /^redo$/i });
    expect(undo.disabled).toBe(true);
    expect(redo.disabled).toBe(true);

    typeCell("5/5/2026 7:00 NT", "9");
    typeCell("5/5/2026 7:15 NT", "8");
    expect(undo.disabled).toBe(false);

    fireEvent.click(undo);
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:15 NT" }).value).toBe("4");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("9");
    expect(redo.disabled).toBe(false);

    fireEvent.click(undo);
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("3");
    expect(undo.disabled).toBe(true);

    fireEvent.click(redo);
    fireEvent.click(redo);
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("9");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:15 NT" }).value).toBe("8");
    expect(redo.disabled).toBe(true);
  });

  it("a new edit after Undo drops the redo steps, and Reset can be undone", async () => {
    renderModal();
    typeCell("5/5/2026 7:00 NT", "9");
    fireEvent.click(screen.getByRole("button", { name: /^undo$/i }));
    typeCell("5/5/2026 7:15 NT", "6");
    expect(screen.getByRole("button", { name: /^redo$/i }).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "5/5/2026 7:15 NT" }).value).toBe("4"));
    fireEvent.click(screen.getByRole("button", { name: /^undo$/i }));
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:15 NT" }).value).toBe("6");
  });

  it("shows a legend for the cell colors, and edited cells use the edited color", () => {
    renderModal();
    const legend = screen.getByRole("group", { name: "Legend" });
    expect(within(legend).getByText("Edited")).toBeTruthy();
    expect(within(legend).getByText("Editable, not changed")).toBeTruthy();
    expect(within(legend).getByText("Calculated, cannot be edited")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).className).not.toMatch(/amber/);
    typeCell("5/5/2026 7:00 NT", "9");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).className).toMatch(/amber/);
    expect(within(legend).getByTestId("legend-edited").querySelector("span").className).toMatch(/amber/);
  });

  it("puts the labelled Location picker below the header buttons", () => {
    renderModal();
    const picker = screen.getByLabelText("Location");
    expect(picker.tagName).toBe("SELECT");
    const header = screen.getByRole("button", { name: "Close" }).closest("div.border-b");
    expect(header.contains(picker)).toBe(false);
    expect(header.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("rejects text and puts the old number back", () => {
    renderModal();
    typeCell("5/5/2026 7:00 NT", "abc");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("3");
    expect(screen.getByRole("button", { name: /^reset$/i }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /^undo$/i }).disabled).toBe(true);
  });

  it("strips letters and special characters while typing, and keeps digits", () => {
    renderModal();
    const cell = screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" });
    fireEvent.change(cell, { target: { value: "12a#-3.5" } });
    expect(cell.value).toBe("1235");
  });

  it("Save changes hands the draft to the view and closes", async () => {
    const onNotice = vi.fn();
    const { onSaveChanges, onClose } = renderModal({ onNotice });
    typeCell("5/5/2026 7:15 NT", "8");
    fireEvent.click(screen.getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaveChanges).toHaveBeenCalledTimes(1);
    const draft = onSaveChanges.mock.calls[0][0];
    expect(Object.values(draft)).toEqual([
      expect.objectContaining({ study: "tmc", loc: "001", movement: "NT", interval: INTERVALS[1], value: 8, original: 4 }),
    ]);
    expect(onNotice).toHaveBeenCalledWith({ kind: "ok", text: SAVED_MESSAGE });
  });

  it("pushes typed counts to All Flow before Save changes, on more than one loc", async () => {
    const onLiveChanges = vi.fn();
    const { onSaveChanges } = renderModal({ onLiveChanges });
    expect(onLiveChanges).not.toHaveBeenCalled();
    typeCell("5/5/2026 7:00 NT", "40");
    await waitFor(() => expect(onLiveChanges).toHaveBeenCalledTimes(1));
    expect(onSaveChanges).not.toHaveBeenCalled();
    expect(Object.values(onLiveChanges.mock.calls[0][0])).toEqual([
      expect.objectContaining({ study: "tmc", loc: "001", movement: "NT", value: 40 }),
    ]);

    fireEvent.change(screen.getByRole("combobox", { name: "Location" }), { target: { value: "014" } });
    typeCell("5/5/2026 7:00 NT", "21");
    await waitFor(() => expect(onLiveChanges).toHaveBeenCalledTimes(2));
    expect(onSaveChanges).not.toHaveBeenCalled();
    expect(Object.values(onLiveChanges.mock.calls[1][0])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ study: "tmc", loc: "001", movement: "NT", value: 40 }),
        expect.objectContaining({ study: "tmc", loc: "014", movement: "NT", value: 21 }),
      ]),
    );
  });

  it("has no A B C column letters and opens the sheet in a new tab", () => {
    const onOpenInNewTab = vi.fn();
    renderModal({ onOpenInNewTab });
    const grid = screen.getByTestId("sheet-grid");
    expect(within(grid).queryByText("A")).toBeNull();
    expect(within(grid).queryByText("B")).toBeNull();
    expect(grid.className).toMatch(/table-fixed/);
    expect(grid.className).not.toMatch(/min-w-max/);
    expect(screen.getByTestId("sheet-scroll").className).toMatch(/overflow-x-hidden/);
    expect(screen.getByTestId("sheet-head").className).toMatch(/sticky/);
    expect(screen.getByTestId("sheet-col-head").textContent).toMatch(/TIME/);
    expect(screen.getByRole("dialog", { name: "Edit data" }).getAttribute("data-expanded")).toBe("false");
    typeCell("5/5/2026 7:00 NT", "9");
    fireEvent.click(screen.getByRole("button", { name: "Open in new tab" }));
    expect(onOpenInNewTab).toHaveBeenCalledTimes(1);
    const snapshot = onOpenInNewTab.mock.calls[0][0];
    expect(snapshot.locKey).toBe("001");
    expect(Object.values(snapshot.draft)).toEqual([
      expect.objectContaining({ loc: "001", movement: "NT", interval: INTERVALS[0], value: 9 }),
    ]);
  });

  it("keeps the sheet open in a tab after Save changes, on more than one loc", async () => {
    const handlers = renderModal({
      mode: "tab",
      tmcFilesBase: [cars("001"), cars("014", [20, 30])],
    });
    expect(screen.getByRole("dialog", { name: "Edit data" }).getAttribute("data-expanded")).toBe("true");
    expect(screen.queryByRole("button", { name: "Open in new tab" })).toBeNull();
    typeCell("5/5/2026 7:00 NT", "9");
    fireEvent.click(screen.getByRole("button", { name: /^save changes$/i }));
    expect(screen.getByRole("button", { name: SAVING_MESSAGE }).disabled).toBe(true);
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(SAVED_MESSAGE));
    expect(handlers.onSaveChanges).toHaveBeenCalledTimes(1);
    expect(handlers.onClose).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("combobox", { name: "Location" }), { target: { value: "014" } });
    typeCell("5/5/2026 7:00 NT", "21");
    fireEvent.click(screen.getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(handlers.onSaveChanges).toHaveBeenCalledTimes(2));
    expect(handlers.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close tab" }));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    typeCell("5/5/2026 7:15 NT", "22");
    fireEvent.click(screen.getByRole("button", { name: "Close tab" }));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(within(screen.getByRole("dialog", { name: /discard unsaved changes/i })).getByRole("button", { name: /^discard$/i }));
    expect(handlers.onClose).toHaveBeenCalledTimes(2);
  });

  it("Reset applies empty counts without Save changes, in the modal and in a tab", async () => {
    const modal = renderModal();
    typeCell("5/5/2026 7:00 NT", "9");
    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    await waitFor(() => expect(modal.onSaveChanges).toHaveBeenCalledWith({}, []));
    expect(modal.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(modal.onClose).toHaveBeenCalledTimes(1);

    cleanup();
    const tab = renderModal({
      mode: "tab",
      tmcFilesBase: [cars("001"), cars("014", [20, 30])],
    });
    typeCell("5/5/2026 7:00 NT", "9");
    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    await waitFor(() => expect(tab.onSaveChanges).toHaveBeenCalledWith({}, []));
    fireEvent.change(screen.getByRole("combobox", { name: "Location" }), { target: { value: "014" } });
    typeCell("5/5/2026 7:00 NT", "21");
    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    await waitFor(() => expect(tab.onSaveChanges).toHaveBeenCalledTimes(2));
    expect(tab.onSaveChanges.mock.calls[1]).toEqual([{}, []]);
    expect(tab.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close tab" }));
    expect(tab.onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps typed counts when Reset cannot apply to All Flow", async () => {
    const onSaveChanges = vi.fn(() => Promise.reject(new Error("offline")));
    renderModal({ mode: "tab", onSaveChanges });
    typeCell("5/5/2026 7:00 NT", "9");
    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(SAVE_FAILED_MESSAGE));
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("9");
    expect(onSaveChanges).toHaveBeenCalledWith({}, []);
  });

  it("shows a failed Save changes notice when All Flow does not take the draft", async () => {
    const onSaveChanges = vi.fn(() => Promise.reject(new Error("offline")));
    renderModal({ mode: "tab", onSaveChanges });
    typeCell("5/5/2026 7:00 NT", "9");
    fireEvent.click(screen.getByRole("button", { name: /^save changes$/i }));
    expect(screen.getByRole("button", { name: SAVING_MESSAGE })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(SAVE_FAILED_MESSAGE));
    expect(screen.getByRole("button", { name: /^save changes$/i }).disabled).toBe(false);
  });

  it("exports every sheet as CSV, then allows Import", async () => {
    renderModal();
    expect(screen.getByRole("button", { name: /^import$/i }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
    const dialog = screen.getByRole("dialog", { name: "Export" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^export$/i }));
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const [filename, text] = vi.mocked(downloadCsv).mock.calls[0];
    expect(filename).toMatch(/\.csv$/);
    expect(text).toContain(tmcFileCsv(cars("001")));
    expect(text).toContain("Unit Type:,Trucks");
    expect(text).toContain("Location:,014");
    expect(screen.getByRole("button", { name: /^import$/i }).disabled).toBe(false);
  });

  it("tells the user when an import worked or failed", async () => {
    renderModal();
    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Export" })).getByRole("button", { name: /^export$/i }));
    const input = document.querySelector("input[type='file']");

    await act(async () => {
      fireEvent.change(input, { target: { files: [{ name: "notes.csv", text: async () => "nothing useful" }] } });
    });
    expect(screen.getByRole("alert").textContent).toMatch(/Import failed/);
    fireEvent.click(screen.getByRole("button", { name: /^dismiss$/i }));

    const csv = tmcFileCsv({ ...cars("001"), series: { NT: { values: [9, 4] } } });
    await act(async () => {
      fireEvent.change(input, { target: { files: [{ name: "version.csv", text: async () => csv }] } });
    });
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Import succeeded. 2 matching counts applied/));
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("9");
  });

  it("shows Importing until the CSV is read, then the result", async () => {
    renderModal();
    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Export" })).getByRole("button", { name: /^export$/i }));
    const input = document.querySelector("input[type='file']");
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    await act(async () => {
      fireEvent.change(input, { target: { files: [{ name: "notes.csv", text: () => pending }] } });
    });
    expect(screen.getByRole("status").textContent).toMatch(/Importing/);
    expect(screen.getByRole("button", { name: /importing/i }).disabled).toBe(true);
    await act(async () => { release("nothing useful"); });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/does not match the Edit data export template/));
    expect(screen.getByRole("button", { name: /^import$/i }).disabled).toBe(false);
  });

  it("asks before closing with unsaved edits", () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    typeCell("5/5/2026 7:00 NT", "9");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    const ask = screen.getByRole("dialog", { name: /discard unsaved changes/i });
    expect(ask.textContent).toMatch(/save changes/i);
    fireEvent.click(within(ask).getByRole("button", { name: /^cancel$/i }));
    expect(screen.getByRole("dialog", { name: "Edit data" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("9");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: /discard unsaved changes/i })).getByRole("button", { name: /^discard$/i }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("Discard restores All Flow to the counts from before this edit, on more than one loc", async () => {
    const onLiveChanges = vi.fn();
    const { onClose } = renderModal({ onLiveChanges });
    typeCell("5/5/2026 7:00 NT", "40");
    await waitFor(() => expect(onLiveChanges).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: /discard unsaved changes/i })).getByRole("button", { name: /^discard$/i }));
    expect(onLiveChanges).toHaveBeenLastCalledWith({}, []);
    expect(onClose).toHaveBeenCalledTimes(1);

    cleanup();
    const atrLive = vi.fn();
    renderModal({
      onLiveChanges: atrLive,
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: [atrVolume("a001", "001"), atrVolume("a003", "003")],
      versionStudy: "ATR",
      projectId: "26-770145",
    });
    typeCell("5/5/2026 7:15 NT", "55");
    await waitFor(() => expect(atrLive).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: /discard unsaved changes/i })).getByRole("button", { name: /^discard$/i }));
    expect(atrLive).toHaveBeenLastCalledWith({}, []);
  });

  it("ATR class: direction sheets are editable and Totals is computed text", () => {
    renderModal({
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: [atrClass("a003", "003"), atrClass("a004", "004")],
      versionStudy: "ATR",
      projectId: "26-770145",
    });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["NT", "Totals"]);
    expect(screen.getByText("Edit the class counts of this direction. Totals will automatically adjust based on the class value.")).toBeTruthy();
    expect(screen.queryByText(/FHWA class counts/)).toBeNull();
    const picker = screen.getByRole("combobox", { name: "Location" });
    expect(picker.value).toBe("a003");
    expect([...picker.options].map((option) => option.textContent)).toEqual(["a003", "a004"]);
    expect(screen.getByText("26-770145-003")).toBeTruthy();
    typeCell("5/5/2026 7:00 FHWA2", "17");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" }).value).toBe("17");

    fireEvent.click(screen.getByRole("tab", { name: "Totals" }));
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.getByText(/^Totals are the sum of .* cannot be edited/i)).toBeTruthy();
    const grid = screen.getByTestId("sheet-grid");
    expect(within(grid).getByText("20")).toBeTruthy();
  });

  it("lets the user pick TMC or ATR when exporting a combined study", () => {
    renderModal({
      atrStudy: true,
      tmcFilesBase: [cars("001")],
      atrFilesBase: [atrVolume("a001", "001")],
      versionStudy: "ATR",
      projectId: "26-240035",
    });
    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
    const dialog = screen.getByRole("dialog", { name: "Export" });
    expect(within(dialog).getByRole("radio", { name: "ATR" }).checked).toBe(true);
    expect(within(dialog).getByRole("radio", { name: "TMC" }).checked).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: /^export$/i }));
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const atrText = vi.mocked(downloadCsv).mock.calls[0][1];
    expect(atrText).toContain("26-240035-001");
    expect(atrText).not.toContain("Unit Type:");

    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
    const again = screen.getByRole("dialog", { name: "Export" });
    fireEvent.click(within(again).getByRole("radio", { name: "TMC" }));
    fireEvent.click(within(again).getByRole("button", { name: /^export$/i }));
    expect(downloadCsv).toHaveBeenCalledTimes(2);
    const tmcText = vi.mocked(downloadCsv).mock.calls[1][1];
    expect(tmcText).toContain("Unit Type:,Cars");
    expect(tmcText).not.toContain("26-240035-001");
  });

  it("shows TMC and ATR study tabs when both studies have files, starting on the outer view", () => {
    renderModal({
      atrStudy: true,
      tmcFilesBase: [cars("001")],
      atrFilesBase: [atrVolume("a001", "001")],
      versionStudy: "ATR",
      projectId: "26-240035",
    });
    const study = screen.getByRole("tablist", { name: "Study" });
    expect([...within(study).getAllByRole("tab")].map((tab) => tab.textContent)).toEqual(["TMC", "ATR"]);
    expect(within(study).getByRole("tab", { name: "ATR" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("combobox", { name: "Location" }).value).toBe("a001");
    expect(screen.getByText("26-240035-001")).toBeTruthy();
    fireEvent.click(within(study).getByRole("tab", { name: "TMC" }));
    expect(screen.getByRole("combobox", { name: "Location" }).value).toBe("001");
    expect(screen.getByRole("tab", { name: "Cars" })).toBeTruthy();
  });

  it("ATR volume: the Totals sheet is editable", () => {
    renderModal({
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: [atrVolume("a003", "003"), atrVolume("a004", "004")],
      versionStudy: "ATR",
      projectId: "26-770145",
    });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Totals"]);
    typeCell("5/5/2026 7:15 NT", "50");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:15 NT" }).value).toBe("50");
    expect(within(screen.getByTestId("sheet-grid")).getByText("60")).toBeTruthy();
  });

  it("TMC: Edit data keeps every type even when Flow Type has one type checked", () => {
    renderModal({
      tmcFilesBase: [cars("001"), trucks("001"), cars("014", [20, 30])],
      flowFilter: { tmcTypes: ["Trucks"], pedsOn: false, atrVolumeOn: true, atrClasses: [] },
    });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Cars", "Trucks"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Location" }), { target: { value: "014" } });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Cars"]);
    cleanup();
    renderModal({
      tmcFilesBase: [cars("001"), trucks("001")],
      flowFilter: { tmcTypes: ["Trucks"], pedsOn: false, atrVolumeOn: true, atrClasses: [] },
    });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Cars", "Trucks"]);
  });

  it("ATR class: Edit data keeps every class and Totals even when Flow Type checks one class", () => {
    renderModal({
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: [atrClass("a001", "001")],
      versionStudy: "ATR",
      projectId: "26-770145",
      flowFilter: { tmcTypes: [], pedsOn: false, atrVolumeOn: false, atrClasses: ["FHWA2"] },
    });
    expect(screen.getByRole("tab", { name: "Totals" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA3" })).toBeTruthy();
  });

  it("ATR class: Volume checked in Flow Type still shows the class direction sheets", () => {
    renderModal({
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: [atrClass("a001", "001")],
      versionStudy: "ATR",
      projectId: "26-770145",
      flowFilter: { tmcTypes: [], pedsOn: false, atrVolumeOn: true, atrClasses: [] },
    });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["NT", "Totals"]);
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" })).toBeTruthy();
  });

  it("ATR volume: Edit data still shows Totals when Volume is unchecked", () => {
    renderModal({
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: [atrVolume("a003", "003")],
      versionStudy: "ATR",
      projectId: "26-770145",
      flowFilter: { tmcTypes: [], pedsOn: false, atrVolumeOn: false, atrClasses: [] },
    });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Totals"]);
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 NT" }).value).toBe("10");
  });

  it("class sheet: the Columns panel shows the manual counts and filters without losing edits", () => {
    renderModal({
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: [{ ...atrClass("a001", "001"), manual_class_series: { NT: { FHWA2: { values: [9, null] } } } }],
      versionStudy: "ATR",
      projectId: "26-770145",
    });
    const panel = screen.getByRole("complementary", { name: "Class columns panel" });
    for (const name of ["Algorithm Counts", "Manual Counts", "Difference", "Percentage"]) {
      expect(within(panel).getByRole("button", { name: `${name} columns` })).toBeTruthy();
    }
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" }).value).toBe("7");
    expect(screen.getByLabelText("5/5/2026 7:00 Manual Counts FHWA2").textContent).toBe("9");
    expect(screen.getByLabelText("5/5/2026 7:15 Manual Counts FHWA2").textContent).toBe("");
    expect(screen.getByLabelText("5/5/2026 7:00 Manual Counts FHWA2").className).not.toMatch(/bg-slate-200/);
    expect(screen.getByLabelText("5/5/2026 7:00 Difference FHWA2").className).not.toMatch(/bg-slate-200/);
    const groupHead = screen.getByTestId("sheet-group-head");
    expect(within(groupHead).getByText("Algorithm Counts").className).toContain("border-r-2");
    expect(within(groupHead).getByText("Manual Counts").className).toContain("border-r-2");
    const colHead = screen.getByTestId("sheet-col-head");
    expect(within(colHead).getAllByText("FHWA3")[0].className).toContain("border-r-2");
    expect(within(colHead).getAllByText("FHWA2")[0].className).not.toContain("border-r-2");
    expect(screen.getByLabelText("5/5/2026 7:00 Difference FHWA2").textContent).toBe("2");
    expect(screen.getByLabelText("5/5/2026 7:00 Percentage FHWA2").textContent).toBe("22.2%");
    expect(screen.getByLabelText("5/5/2026 7:15 Difference FHWA2").textContent).toBe("");
    typeCell("5/5/2026 7:00 FHWA2", "8");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" }).value).toBe("8");
    expect(screen.getByLabelText("5/5/2026 7:00 Difference FHWA2").textContent).toBe("1");
    expect(screen.getByLabelText("5/5/2026 7:00 Percentage FHWA2").textContent).toBe("11.1%");
    fireEvent.change(within(panel).getByLabelText("Algorithm Counts FHWA from"), { target: { value: "3" } });
    expect(screen.queryByRole("textbox", { name: "5/5/2026 7:00 FHWA2" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA3" })).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Difference columns" }));
    expect(screen.queryByLabelText("5/5/2026 7:00 Difference FHWA2")).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Reset columns" }));
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" }).value).toBe("8");
    expect(screen.getByLabelText("5/5/2026 7:00 Difference FHWA2").textContent).toBe("1");
  });

  it("class sheet: an algorithm edit at a time with a manual count stays after Save changes", async () => {
    const files = [{ ...atrClass("a001", "001"), manual_class_series: { NT: { FHWA2: { values: [9, null] } } } }];
    const props = {
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: files,
      versionStudy: "ATR",
      projectId: "26-770145",
    };
    const { onSaveChanges } = renderModal(props);
    typeCell("5/5/2026 7:00 FHWA2", "40");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" }).value).toBe("40");
    expect(screen.getByLabelText("5/5/2026 7:00 Difference FHWA2").textContent).toBe("-31");
    expect(screen.getByLabelText("5/5/2026 7:00 Percentage FHWA2").textContent).toBe("-344.4%");
    fireEvent.click(screen.getByRole("button", { name: /^save changes$/i }));
    await waitFor(() => expect(onSaveChanges).toHaveBeenCalled());
    const draft = onSaveChanges.mock.calls[0][0];
    cleanup();
    renderModal({ ...props, initialEdits: draft });
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" }).value).toBe("40");
    expect(screen.getByLabelText("5/5/2026 7:00 Manual Counts FHWA2").textContent).toBe("9");
    expect(screen.getByLabelText("5/5/2026 7:00 Difference FHWA2").textContent).toBe("-31");
    expect(screen.getByLabelText("5/5/2026 7:00 Percentage FHWA2").textContent).toBe("-344.4%");
  });

  it("class sheet: shrinks the right panel in the modal and in a tab", () => {
    const props = {
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: [atrClass("a001", "001"), atrClass("a014", "014")],
      versionStudy: "ATR",
      projectId: "26-770145",
    };
    renderModal(props);
    expect(screen.getByRole("form", { name: "Editing Panel" })).toBeTruthy();
    const shrink = screen.getByRole("button", { name: "Shrink class columns panel" });
    expect(shrink.className).toMatch(/opacity-0/);
    fireEvent.change(within(screen.getByRole("form", { name: "Editing Panel" })).getByLabelText("Class"), { target: { value: "FHWA2" } });
    fireEvent.click(shrink);
    expect(screen.queryByRole("form", { name: "Editing Panel" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset columns" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand class columns panel" }));
    expect(within(screen.getByRole("form", { name: "Editing Panel" })).getByLabelText("Class").value).toBe("FHWA2");
    cleanup();
    renderModal({ ...props, mode: "tab" });
    fireEvent.click(screen.getByRole("button", { name: "Shrink class columns panel" }));
    expect(screen.queryByRole("form", { name: "Editing Panel" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Location" }), { target: { value: "a014" } });
    expect(screen.getByRole("button", { name: "Expand class columns panel" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Expand class columns panel" }));
    expect(screen.getByRole("form", { name: "Editing Panel" })).toBeTruthy();
  });

  it("class sheet: the Editing Panel moves counts, undoes, and stays off TMC sheets", () => {
    renderModal({
      atrStudy: true,
      tmcFilesBase: [],
      atrFilesBase: [atrClass("a001", "001")],
      versionStudy: "ATR",
      projectId: "26-770145",
    });
    const form = screen.getByRole("form", { name: "Editing Panel" });
    fireEvent.change(within(form).getByLabelText("Class"), { target: { value: "FHWA2" } });
    fireEvent.change(within(form).getByLabelText("Apply edits to"), { target: { value: "FHWA3" } });
    fireEvent.change(within(form).getByLabelText("Percentage"), { target: { value: "50" } });
    fireEvent.change(within(form).getByLabelText("Time range end"), { target: { value: "0" } });
    const groupHead = screen.getByTestId("sheet-group-head");
    expect(within(groupHead).queryByText("Edit panel")).toBeNull();
    expect(within(groupHead).getByText("Manual Counts")).toBeTruthy();
    const preview = screen.getByRole("region", { name: "Edit panel" });
    expect(within(preview).getByText("50%")).toBeTruthy();
    expect(screen.getByTestId("edit-preview-scroll").className).toMatch(/overflow-y-hidden/);
    expect(screen.getByRole("complementary", { name: "Class columns panel" }).className).toMatch(/w-\[44rem\]/);
    expect(within(preview).queryByText("TIME")).toBeNull();
    expect(screen.getByLabelText("5/5/2026 7:00 Edit panel Counts moved").className).toMatch(/\bh-7\b/);
    expect(screen.getByLabelText("5/5/2026 7:00 Difference FHWA2").className).toMatch(/\bh-7\b/);
    const previewBox = screen.getByTestId("edit-preview-scroll");
    const sheetBox = screen.getByTestId("sheet-scroll");
    fireEvent.wheel(previewBox, { deltaY: 48 });
    expect(sheetBox.scrollTop).toBe(48);
    expect(previewBox.scrollTop).toBe(48);
    sheetBox.scrollTop = 96;
    fireEvent.scroll(sheetBox);
    expect(previewBox.scrollTop).toBe(96);
    expect(screen.getByLabelText("5/5/2026 7:00 Edit panel Counts moved").textContent).toBe("4");
    expect(screen.getByLabelText("5/5/2026 7:15 Edit panel Counts moved").textContent).toBe("");
    fireEvent.click(within(form).getByRole("button", { name: "Apply edits" }));
    expect(screen.queryByRole("region", { name: "Edit panel" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Class columns panel" }).className).toMatch(/w-\[26rem\]/);
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" }).value).toBe("3");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA3" }).value).toBe("7");
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:15 FHWA2" }).value).toBe("8");
    fireEvent.click(within(form).getByRole("button", { name: "Undo edits" }));
    expect(screen.getByRole("textbox", { name: "5/5/2026 7:00 FHWA2" }).value).toBe("7");
    cleanup();
    renderModal();
    expect(screen.queryByRole("form", { name: "Editing Panel" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Class columns panel" })).toBeNull();
  });
});
