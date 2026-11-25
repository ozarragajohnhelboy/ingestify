// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { BtFlowCompareModal } from "@/components/BtFlowCompare.jsx";
import { fetchBtAtrFlow } from "@/api/ops.js";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/components/BtFlowCompareMap.jsx", () => ({
  default: ({ sidebarFilters }) => (
    <div data-testid="flow-compare-map">{sidebarFilters}</div>
  ),
  FlowCompareHelp: () => null,
}));

vi.mock("@/api/ops.js", () => ({
  fetchAllFlowState: vi.fn(() => Promise.resolve({ state: null })),
  saveAllFlowState: vi.fn(() => Promise.resolve({ ok: true })),
  fetchBtAtrFlow: vi.fn(() => Promise.resolve({ ok: true, files: [] })),
  fetchAllFlowEdits: vi.fn(() => Promise.resolve({ edits: [] })),
  saveAllFlowEdits: vi.fn(() => Promise.resolve({ ok: true, edits: [] })),
}));

vi.mock("@/lib/ingestifyTabs.js", () => ({
  leaveAllFlowTab: vi.fn(() => Promise.resolve("closed")),
}));

vi.mock("@/lib/visualViewportBox.js", () => ({
  useVisualViewportBox: () => ({ width: 1200, height: 800, offsetTop: 0, offsetLeft: 0 }),
  visualViewportFillStyle: () => ({}),
  visualViewportModalStyle: () => ({}),
}));

const theme = getUploadTheme(false);

function tmcFile(project, type, loc) {
  return {
    file_name: `${project} ${type}-${loc}.csv`,
    object_name: `Flowed/CSV/${project} ${type}-${loc}.csv`,
    movements: ["NL"],
    intervals: ["5/13/2026 7:00"],
    series: { NL: { values: [1] } },
  };
}

function renderTmc(project, loc, types) {
  render(
    <BtFlowCompareModal
      open
      result={{ files: types.map((type) => tmcFile(project, type, loc)) }}
      projectId={project}
      theme={theme}
      d={false}
    />,
  );
}

const tab = (name) => screen.getByRole("tab", { name });

describe("BtFlowCompareModal Flow Type tabs", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(fetchBtAtrFlow).mockReset();
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({ ok: true, files: [] });
  });

  it.each([
    ["26-010051", "001"],
    ["26-430168", "015"],
  ])("TMC %s: Vehicles keeps every type except Bikes and Pedestrians", async (project, loc) => {
    renderTmc(project, loc, ["Cars", "HT", "Bikes", "Peds"]);
    expect(await screen.findByRole("checkbox", { name: "Cars" })).toBeTruthy();
    expect(screen.getAllByRole("tab").map((item) => item.textContent)).toEqual(["Vehicles", "Bikes and Pedestrians"]);
    expect(screen.getByRole("checkbox", { name: "HT" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Bikes" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Peds" })).toBeNull();
    expect(screen.queryByText(/added together/i)).toBeNull();
  });

  it("TMC: the Bikes and Pedestrians tab holds the Bikes box and the Peds box", async () => {
    renderTmc("26-010051", "001", ["Cars", "Bikes", "Peds"]);
    await screen.findByRole("checkbox", { name: "Cars" });

    fireEvent.click(tab("Bikes and Pedestrians"));
    expect(screen.getByRole("checkbox", { name: "Bikes" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Cars" })).toBeNull();
    const peds = screen.getByRole("checkbox", { name: "Peds" });
    expect(peds.checked).toBe(false);
    fireEvent.click(peds);
    expect(screen.getByRole("checkbox", { name: "Peds" }).checked).toBe(true);
    expect(screen.getByRole("checkbox", { name: "Bikes" })).toBeTruthy();

    fireEvent.click(tab("Vehicles"));
    expect(screen.getByRole("checkbox", { name: "Cars" })).toBeTruthy();
  });

  it.each([
    ["26-010051", "001"],
    ["26-430168", "015"],
  ])("TMC %s: Peds-only data opens Bikes and Pedestrians with the Peds box", async (project, loc) => {
    renderTmc(project, loc, ["Cars", "Peds"]);
    await screen.findByRole("checkbox", { name: "Cars" });
    expect(tab("Bikes and Pedestrians").disabled).toBe(false);
    fireEvent.click(tab("Bikes and Pedestrians"));
    expect(screen.getByRole("checkbox", { name: "Peds" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Bikes" })).toBeNull();
  });

  it.each([
    ["26-010051", "001"],
    ["26-430168", "015"],
  ])("TMC %s: Bikes and Pedestrians are disabled when the study has no such data", async (project, loc) => {
    renderTmc(project, loc, ["Cars"]);
    await screen.findByRole("checkbox", { name: "Cars" });
    expect(tab("Bikes and Pedestrians").disabled).toBe(true);
    expect(screen.queryByRole("tab", { name: "Pedestrians" })).toBeNull();
    expect(tab("Vehicles").disabled).toBe(false);
  });

  it("ATR volume: Volume sits on Vehicles, Bikes is disabled, and Pedestrians is gone", async () => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({
      ok: true,
      files: [{
        file_name: "26-770145 Volume-a001",
        loc_index: "a001",
        source: "alg_report",
        movements: ["NT"],
        intervals: ["5/5/2026 7:00"],
        series: { NT: { values: [4] } },
      }],
    });
    render(
      <BtFlowCompareModal
        open
        result={{ files: [] }}
        projectId="26-770145"
        theme={theme}
        d={false}
        atrStudy
      />,
    );
    expect(await screen.findByRole("checkbox", { name: "Volume" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Pedestrians" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Bikes and Pedestrians" })).toBeNull();
    expect(tab("Bikes").disabled).toBe(true);
    expect(screen.queryByText(/added together/i)).toBeNull();
  });

  it.each([
    ["26-770145", ["FHWA1", "FHWA2", "FHWA4"]],
    ["26-240035", ["FHWA2", "FHWA3", "FHWA5"]],
  ])("ATR class %s: Vehicles lists the classes, the combine list has no Bikes, Pedestrians is gone", async (project, keys) => {
    const classSeries = Object.fromEntries(keys.map((key) => [key, { values: [1] }]));
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({
      ok: true,
      files: [{
        file_name: `${project} Class-a001`,
        loc_index: "a001",
        source: "alg_report",
        movements: ["NT"],
        intervals: ["5/5/2026 7:00"],
        series: { NT: { values: [3] } },
        class_keys: keys,
        class_series: { NT: classSeries },
      }],
    });
    render(
      <BtFlowCompareModal
        open
        result={{ files: [] }}
        projectId={project}
        theme={theme}
        d={false}
        atrStudy
      />,
    );
    const combine = await screen.findByLabelText("Declare checked classes as");
    expect([...within(combine).getAllByRole("option")].map((option) => option.textContent))
      .toEqual(["Cars", "Buses", "Duals", "HT", "TTST"]);
    expect(screen.queryByRole("tab", { name: "Pedestrians" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Peds" })).toBeNull();
    expect(tab("Bikes").disabled).toBe(true);
    expect(screen.queryByText(/added together/i)).toBeNull();
  });
});
