// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BtFlowCompareModal } from "@/components/BtFlowCompare.jsx";
import { fetchBtAtrFlow, saveAllFlowEdits } from "@/api/ops.js";
import { readStoredEdits } from "@/lib/allFlowEditCache.js";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/components/BtFlowCompareMap.jsx", () => ({
  default: (props) => {
    const pin = props.pins?.[0];
    const file = pin ? props.pinFileMap?.[pin.id] : null;
    return (
      <div data-testid="flow-compare-map">
        <button type="button" onClick={() => props.onAddPin(34.07, -118.02, { code: "001", locationKey: "loc-001" })}>
          add pin
        </button>
        <button type="button" onClick={() => props.onAddPin(34.07, -118.02, { code: "a001", locationKey: "loc-a001" })}>
          add atr pin
        </button>
        <button
          type="button"
          onClick={() => props.onSlotEdit({ pinId: pin.id, slotKey: "ST", raw: "20", fromMin: 0, toMin: 1440, file })}
        >
          edit slot
        </button>
        <button
          type="button"
          onClick={() => props.onSlotEdit({ pinId: pin.id, slotKey: "ST", raw: "10", fromMin: 0, toMin: 1440, file })}
        >
          edit back
        </button>
        <span data-testid="st">{pin ? props.cells?.[pin.id]?.ST ?? "" : ""}</span>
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

describe("BtFlowCompareModal hand-edited counts", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
  });

  it("shows an edit in the slot, keeps it in the cache, and Reset brings the upload back", async () => {
    renderCompare();
    await addPinWithCounts();
    expect(screen.queryByRole("button", { name: /Reset edits/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "edit slot" }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("20"));
    expect(Object.keys(readStoredEdits("26-010051")).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /Reset edits/ }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("10"));
    expect(readStoredEdits("26-010051")).toEqual({});
    expect(screen.queryByRole("button", { name: /Reset edits/ })).toBeNull();
  });

  it("drops the cache entries when the count is typed back to the upload value", async () => {
    renderCompare();
    await addPinWithCounts();
    fireEvent.click(screen.getByRole("button", { name: "edit slot" }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("20"));
    fireEvent.click(screen.getByRole("button", { name: "edit back" }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("10"));
    expect(readStoredEdits("26-010051")).toEqual({});
  });

  it("restores a saved edit when the project opens again in the same tab", async () => {
    const first = renderCompare();
    await addPinWithCounts();
    fireEvent.click(screen.getByRole("button", { name: "edit slot" }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("20"));
    first.unmount();

    renderCompare();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Cars" }));
    fireEvent.click(await screen.findByRole("button", { name: "add pin" }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("20"));
    expect(screen.getByRole("button", { name: /Reset edits/ })).toBeTruthy();
  });

  it("edits an ATR volume the same way", async () => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({
      ok: true,
      files: [{
        file_name: "26-770145 Volume-a001",
        loc_index: "a001",
        movements: ["NT"],
        intervals: ["5/5/2026 7:00", "5/5/2026 7:15"],
        series: { NT: { values: [4, 6] } },
        class_series: { NT: { FHWA2: { values: [3, 4] }, FHWA3: { values: [1, 2] } } },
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
        atrStudy
      />,
    );
    await screen.findByRole("checkbox", { name: "Volume" });
    fireEvent.click(await screen.findByRole("button", { name: "add atr pin" }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("10"));
    fireEvent.click(screen.getByRole("button", { name: "edit slot" }));
    await waitFor(() => expect(screen.getByTestId("st").textContent).toBe("20"));
    const stored = Object.values(readStoredEdits("26-770145"));
    expect(stored.some((entry) => entry.classKey === "")).toBe(true);
    expect(stored.some((entry) => entry.classKey === "FHWA2")).toBe(true);
  });

  it("does not touch the cache of another project", async () => {
    renderCompare();
    await addPinWithCounts();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "edit slot" }));
    });
    expect(readStoredEdits("26-999999")).toEqual({});
  });

  it("asks before Save and writes the working copy, then hides the buttons", async () => {
    renderCompare();
    await addPinWithCounts();
    fireEvent.click(screen.getByRole("button", { name: "edit slot" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Save edits/ })).toBeTruthy());
    expect(screen.queryByRole("dialog", { name: /are you sure you want to save the changes/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Save edits/ }));
    expect(screen.getByRole("dialog", { name: /are you sure you want to save the changes/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(saveAllFlowEdits).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Save edits/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Save edits/ }));
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(saveAllFlowEdits).toHaveBeenCalledTimes(1));
    const [, edits] = vi.mocked(saveAllFlowEdits).mock.calls[0];
    expect(edits.some((row) => row.study === "tmc" && row.loc === "001")).toBe(true);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Save edits/ })).toBeNull());
    expect(readStoredEdits("26-010051")).toEqual({});
    expect(screen.getByTestId("st").textContent).toBe("20");
  });
});
