// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BtFlowCompareModal } from "@/components/BtFlowCompare.jsx";
import { fetchBtAtrFlow } from "@/api/ops.js";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/components/BtFlowCompareMap.jsx", () => ({
  default: (props) => {
    const [a, b] = props.pins || [];
    const rows = (props.iteratePairs || []).flatMap((chain) => (
      (chain.sections || []).flatMap((section) => section.rows || [])
    ));
    const first = rows[0]?.segments?.[0];
    const section = props.iteratePairs?.[0]?.sections?.[0];
    const adj = props.iterateAdjByPairKey?.[section?.pairKey]?.[section?.sectionKey]?.["420"]?.a;
    const addPin = (code, lng) => props.onAddPin(34.07, lng, {
      code,
      locationKey: /^a/.test(code) ? `atr:${code}` : `loc-${code}`,
    });
    return (
      <div data-testid="flow-compare-map">
        {["001", "002", "003", "007", "a001", "a002"].map((code, index) => (
          <button key={code} type="button" onClick={() => addPin(code, -118.02 + index * 0.01)}>
            {`add pin ${code}`}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            props.toggleNodeSelection(a.id, true);
            props.toggleNodeSelection(b.id, true);
            props.onIterateCorridorPairsChange([{ a, b, approachA: "east", approachB: "west" }]);
          }}
        >
          start iterate
        </button>
        <button
          type="button"
          onClick={() => props.onIterateLocChange(section.pairKey, section.sectionKey, "420", "a", "99", section.segments[0])}
        >
          type iterate value
        </button>
        <span data-testid="iterate-adj">{adj ?? ""}</span>
        <span data-testid="iterate-a">{first ? String(first.valA) : ""}</span>
        <span data-testid="iterate-b">{first ? String(first.valB) : ""}</span>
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
const INTERVALS = ["5/13/2026 7:00", "5/13/2026 7:15"];
const TMC_MOVEMENTS = ["NL", "NT", "NR", "SL", "ST", "SR"];
const ATR_MOVEMENTS = ["NT", "ST", "ET", "WT"];

function flat(movements, value) {
  return Object.fromEntries(movements.map((movement) => [movement, { values: [value, value] }]));
}

/** Two TMC locations whose every movement holds the same count. */
function tmcPair(first, second) {
  return [first, second].map(([loc, value]) => ({
    file_name: `26-010051 Cars-${loc}.csv`,
    object_name: `Flowed/CSV/26-010051 Cars-${loc}.csv`,
    movements: TMC_MOVEMENTS,
    intervals: INTERVALS,
    series: flat(TMC_MOVEMENTS, value),
  }));
}

function atrFile(loc, value) {
  return {
    file_name: `26-770145 Volume-${loc}`,
    loc_index: loc,
    location_id: loc.replace(/^a/, ""),
    source: "alg_report",
    movements: ATR_MOVEMENTS,
    intervals: INTERVALS,
    series: flat(ATR_MOVEMENTS, value),
  };
}

function typeCell(dialog, label, value) {
  const cell = within(dialog).getByRole("textbox", { name: label });
  fireEvent.change(cell, { target: { value } });
  fireEvent.blur(cell);
}

async function startIterate(codes) {
  fireEvent.click(screen.getByRole("button", { name: /^map view$/i }));
  for (const code of codes) fireEvent.click(await screen.findByRole("button", { name: `add pin ${code}` }));
  fireEvent.click(screen.getByRole("button", { name: "start iterate" }));
  // Map View keeps Iterate on. Switching away and back restores the selection
  // and flushes deferred iterate rows the way the old Iterate Mode toggle did.
  fireEvent.click(screen.getByRole("button", { name: /grid view/i }));
  fireEvent.click(screen.getByRole("button", { name: /^map view$/i }));
  await waitFor(() => expect(screen.getByTestId("iterate-a").textContent).not.toBe(""));
}

function saveEdit(movements) {
  fireEvent.click(screen.getByRole("button", { name: /Edit data/ }));
  const dialog = screen.getByRole("dialog", { name: "Edit data" });
  for (const movement of movements) typeCell(dialog, `5/13/2026 7:00 ${movement}`, "40");
  fireEvent.click(within(dialog).getByRole("button", { name: /^save changes$/i }));
}

function typeEdit(movements) {
  fireEvent.click(screen.getByRole("button", { name: /Edit data/ }));
  const dialog = screen.getByRole("dialog", { name: "Edit data" });
  for (const movement of movements) typeCell(dialog, `5/13/2026 7:00 ${movement}`, "40");
}

describe("Save changes reaches Iterate mode", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.mocked(fetchBtAtrFlow).mockReset();
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({ ok: true, files: [] });
  });
  afterEach(() => cleanup());

  it.each([
    [["001", "002"], [3, 4]],
    [["003", "007"], [5, 6]],
  ])("TMC locations %j: Iterate rows read the edited counts", async (codes, [valueA, valueB]) => {
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{ files: tmcPair([codes[0], valueA], [codes[1], valueB]) }}
        projectId="26-010051"
        theme={theme}
        d={false}
        variant="page"
      />,
    );
    fireEvent.click(await screen.findByRole("checkbox", { name: "Cars" }));
    await startIterate(codes);
    const before = screen.getByTestId("iterate-a").textContent;

    saveEdit(TMC_MOVEMENTS);
    await waitFor(() => expect(screen.getByTestId("iterate-a").textContent).not.toBe(before));
  });

  it("a typed Iterate value is dropped when Save changes lands, so the saved count shows", async () => {
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{ files: tmcPair(["001", 3], ["002", 4]) }}
        projectId="26-010051"
        theme={theme}
        d={false}
        variant="page"
      />,
    );
    fireEvent.click(await screen.findByRole("checkbox", { name: "Cars" }));
    await startIterate(["001", "002"]);
    fireEvent.click(screen.getByRole("button", { name: "type iterate value" }));
    await waitFor(() => expect(screen.getByTestId("iterate-adj").textContent).toBe("99"));

    saveEdit(TMC_MOVEMENTS);
    await waitFor(() => expect(screen.getByTestId("iterate-adj").textContent).toBe(""));
  });

  it("ATR locations: Iterate rows read the edited counts", async () => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({ ok: true, files: [atrFile("a001", 3), atrFile("a002", 4)] });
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
    await startIterate(["a001", "a002"]);
    const before = screen.getByTestId("iterate-a").textContent;

    saveEdit(ATR_MOVEMENTS);
    await waitFor(() => expect(screen.getByTestId("iterate-a").textContent).not.toBe(before));
  });

  it.each([
    [["001", "002"]],
    [["003", "007"]],
  ])("TMC locations %j: Iterate rows read typed counts before Save changes", async (codes) => {
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{ files: tmcPair([codes[0], 3], [codes[1], 4]) }}
        projectId="26-010051"
        theme={theme}
        d={false}
        variant="page"
      />,
    );
    fireEvent.click(await screen.findByRole("checkbox", { name: "Cars" }));
    await startIterate(codes);
    const before = screen.getByTestId("iterate-a").textContent;

    typeEdit(TMC_MOVEMENTS);
    await waitFor(() => expect(screen.getByTestId("iterate-a").textContent).not.toBe(before));
    expect(screen.getByRole("dialog", { name: "Edit data" })).toBeTruthy();
  });
});
