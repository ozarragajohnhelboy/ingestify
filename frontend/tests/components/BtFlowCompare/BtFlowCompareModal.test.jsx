// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BtFlowCompareModal } from "@/components/BtFlowCompare.jsx";
import { fetchAllFlowState, fetchBtAtrFlow } from "@/api/ops.js";
import { leaveAllFlowTab } from "@/lib/ingestifyTabs.js";
import { leaveAllFlowViewTab } from "@/lib/allFlowViewTab.js";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/components/BtFlowCompareMap.jsx", () => ({
  default: ({ sidebarFilters, atrView, onAtrViewChange, flowTypeSelected, onSkipAtrKmz, iterateMode }) => (
    <div
      data-testid="flow-compare-map"
      data-flow-type-selected={flowTypeSelected ? "yes" : "no"}
      data-iterate-mode={iterateMode ? "on" : "off"}
    >
      <button type="button" onClick={() => onAtrViewChange?.(!atrView)}>
        ATR/ADT view
      </button>
      <button type="button" onClick={() => onSkipAtrKmz?.()}>Not now</button>
      {sidebarFilters}
    </div>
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

vi.mock("@/lib/allFlowViewTab.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    leaveAllFlowViewTab: vi.fn(() => Promise.resolve("closed")),
    startAllFlowViewHostResponder: () => () => {},
  };
});

vi.mock("@/lib/visualViewportBox.js", () => ({
  useVisualViewportBox: () => ({ width: 1200, height: 800, offsetTop: 0, offsetLeft: 0 }),
  visualViewportFillStyle: () => ({}),
  visualViewportModalStyle: () => ({}),
}));

const theme = getUploadTheme(false);

const misspelledFlowResult = {
  files: [
    {
      file_name: "26-450017 Biks-001.csv",
      object_name: "Flowed/csv/26-450017/001/26-450017 Biks-001.csv",
      movements: ["NL", "NT"],
      intervals: [{ label: "1/21/2026 7:00", NL: "1", NT: "0" }],
    },
  ],
};

describe("BtFlowCompareModal vehicle class alert", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows the vehicle class warning for misspelled files and hides it after Dismiss", async () => {
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={misspelledFlowResult}
        projectId=""
        theme={theme}
        d={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });
    expect(screen.getByText(/unknown or misspelled vehicle class/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /dismiss vehicle class warning/i }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("does not show the alert when vehicle classes are valid", async () => {
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{
          files: [
            {
              file_name: "26-450017 Bikes-001.csv",
              object_name: "Flowed/csv/26-450017/001/26-450017 Bikes-001.csv",
              movements: ["NL", "NT"],
              intervals: [{ label: "1/21/2026 7:00", NL: "1", NT: "0" }],
            },
          ],
        }}
        projectId=""
        theme={theme}
        d={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("flow-compare-map")).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("BtFlowCompareModal collection dates", () => {
  afterEach(() => {
    cleanup();
  });

  const countedFile = {
    file_name: "26-010051 Cars-001.csv",
    object_name: "Flowed/CSV/26-010051 Cars-001.csv",
    movements: ["NL"],
    intervals: ["5/13/2026 7:00", "5/14/2026 7:00"],
    series: { NL: { values: [1, 2] } },
  };

  it("shows a loading row until the date list arrives", async () => {
    render(
      <BtFlowCompareModal
        open
        result={{ files: [countedFile] }}
        projectId="26-010051"
        theme={theme}
        d={false}
        variant="page"
        countDatesReady={false}
      />,
    );

    expect(await screen.findByText("Loading dates…")).toBeTruthy();
    expect(screen.getByText("Choose a date of collection")).toBeTruthy();
  });

  it("hides the loading row once the date list is ready", async () => {
    const files = [countedFile];
    files.countDates = ["5/13/2026 12:00", "5/14/2026 12:00"];
    render(
      <BtFlowCompareModal
        open
        result={{ files }}
        projectId="26-010051"
        theme={theme}
        d={false}
        variant="page"
        countDatesReady
      />,
    );

    expect(await screen.findByText("Choose a date of collection")).toBeTruthy();
    expect(screen.queryByText("Loading dates…")).toBeNull();
  });
});

describe("BtFlowCompareModal ATR/ADT view", () => {
  afterEach(() => {
    cleanup();
  });

  const carsFile = {
    file_name: "26-010051 Cars-001.csv",
    object_name: "Flowed/CSV/26-010051 Cars-001.csv",
    movements: ["NL"],
    intervals: ["5/13/2026 7:00"],
    series: { NL: { values: [1] } },
  };

  it("shows only the Volume checkbox in the ATR/ADT view and the TMC types in the TMC view", async () => {
    render(
      <BtFlowCompareModal
        open
        result={{ files: [carsFile] }}
        projectId="26-010051"
        theme={theme}
        d={false}
      />,
    );

    expect(await screen.findByRole("checkbox", { name: "Cars" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Volume" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));

    expect(await screen.findByRole("checkbox", { name: "Volume" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Cars" })).toBeNull();
    expect(screen.getByText("Time Period")).toBeTruthy();
    expect(screen.getByLabelText("AM from")).toBeTruthy();
    expect(screen.getByLabelText("AM to")).toBeTruthy();
    expect(await screen.findByText(/Upload the ATR KMZ/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));
    expect(await screen.findByRole("checkbox", { name: "Cars" })).toBeTruthy();
  });

  it("keeps the ATR Volume checkbox off until the ATR KMZ names a project", async () => {
    render(
      <BtFlowCompareModal
        open
        result={{ files: [carsFile] }}
        projectId="26-010051"
        theme={theme}
        d={false}
      />,
    );

    await screen.findByRole("checkbox", { name: "Cars" });
    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));
    const volume = await screen.findByRole("checkbox", { name: "Volume" });
    expect(volume.disabled).toBe(true);
  });
});

describe("BtFlowCompareModal ATR study", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(fetchBtAtrFlow).mockClear();
  });

  const alg = {
    file_name: "26-770145 Volume-a001",
    object_name: "26-770145/a001/trj-volume",
    loc_index: "a001",
    source: "alg_report",
    movements: ["NT", "ST"],
    intervals: ["5/5/2026 7:00", "5/5/2026 7:15"],
    series: { NT: { values: [4, 6] }, ST: { values: [1, 2] } },
  };

  it("opens in the ATR view and reads the ALG volume of the open project without BT files", async () => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({ ok: true, files: [alg] });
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

    const volume = await screen.findByRole("checkbox", { name: "Volume" });
    expect(volume.disabled).toBe(false);
    expect(screen.getByTestId("flow-compare-map").getAttribute("data-flow-type-selected")).toBe("yes");
    expect(screen.queryByText(/No locations found for Flow Compare/i)).toBeNull();
    await waitFor(() => expect(fetchBtAtrFlow).toHaveBeenCalledWith("26-770145"));
    // From and To list the ALG counts' times, since there is no TMC data to take them from.
    await waitFor(() => expect(screen.getAllByRole("option").length).toBeGreaterThan(0));
  });

  it("locks the TMC tools until a TMC KMZ brings in BT data", async () => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({ ok: true, files: [alg] });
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

    await screen.findByRole("checkbox", { name: "Volume" });
    expect(screen.getByTestId("flow-compare-map").getAttribute("data-flow-type-selected")).toBe("yes");
    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));

    expect(await screen.findByText(/Upload the TMC KMZ to use the TMC tools/i)).toBeTruthy();
    expect(screen.getByTestId("flow-compare-map").getAttribute("data-flow-type-selected")).toBe("no");
    expect(screen.queryByRole("checkbox", { name: "Volume" })).toBeNull();
    expect(screen.getByText("Time Period").closest("fieldset").disabled).toBe(true);
  });

  it("keeps the ALG times after switching to the TMC tools", async () => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({ ok: true, files: [alg] });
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

    await waitFor(() => expect(screen.getAllByRole("option").length).toBeGreaterThan(0));
    const timesBefore = screen.getAllByRole("option").map((option) => option.textContent);
    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));
    expect(await screen.findByText(/Upload the TMC KMZ to use the TMC tools/i)).toBeTruthy();
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(timesBefore);
    expect(fetchBtAtrFlow).toHaveBeenCalledTimes(1);
  });

  it("keeps TMC time edits out of ATR and restores each view's own times", async () => {
    vi.mocked(fetchAllFlowState).mockResolvedValueOnce({
      state: {
        version: 1,
        pins: [{ pin_key: "atr:a001", loc_index: "a001", code: "a001", location_key: "atr:a001", lat: 29.9, lng: -95.1 }],
        ui: { from_min: 7 * 60, to_min: 7 * 60 + 30, active_periods: ["AM"] },
      },
    });
    const atrIntervals = Array.from({ length: 96 }, (_, index) => {
      const minutes = index * 15;
      return `5/5/2026 ${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
    });
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({
      ok: true,
      files: [{
        ...alg,
        intervals: atrIntervals,
        series: { NT: { values: atrIntervals.map(() => 4) }, ST: { values: atrIntervals.map(() => 1) } },
      }],
    });
    const tmcIntervals = Array.from({ length: 48 }, (_, index) => {
      const minutes = 7 * 60 + index * 15;
      return `5/5/2026 ${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
    });
    const tmcFile = {
      file_name: "26-990001 Cars-001.csv",
      object_name: "Flowed/CSV/26-990001 Cars-001.csv",
      loc_index: "001",
      movements: ["NL"],
      intervals: tmcIntervals,
      series: { NL: { values: tmcIntervals.map(() => 1) } },
    };
    render(
      <BtFlowCompareModal
        open
        result={{ files: [tmcFile] }}
        projectId="26-990001"
        theme={theme}
        d={false}
        atrStudy
      />,
    );

    await screen.findByRole("checkbox", { name: "Volume" });
    await waitFor(() => {
      expect(screen.getByLabelText("AM from").value).toBe("0");
      expect(screen.getByLabelText("AM to").value).toBe(String(9 * 60 + 45));
    });

    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));
    await screen.findByRole("checkbox", { name: "Cars" });
    await waitFor(() => {
      expect(screen.getByLabelText("AM from").value).toBe(String(7 * 60));
      expect(screen.getByLabelText("AM to").value).toBe(String(7 * 60 + 30));
    });
    fireEvent.change(screen.getByLabelText("AM to"), { target: { value: String(10 * 60) } });
    expect(screen.getByLabelText("Noon from").value).toBe(String(10 * 60 + 15));

    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));
    await screen.findByRole("checkbox", { name: "Volume" });
    await waitFor(() => {
      expect(screen.getByLabelText("AM from").value).toBe("0");
      expect(screen.getByLabelText("AM to").value).toBe(String(9 * 60 + 45));
    });

    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));
    await screen.findByRole("checkbox", { name: "Cars" });
    await waitFor(() => expect(screen.getByLabelText("AM to").value).toBe(String(10 * 60)));
  });

  it("shows why the TMC data did not load", async () => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({ ok: true, files: [alg] });
    render(
      <BtFlowCompareModal
        open
        result={{ files: [] }}
        projectId="26-770145"
        theme={theme}
        d={false}
        atrStudy
        tmcNote="No data found for this project."
      />,
    );

    await screen.findByRole("checkbox", { name: "Volume" });
    fireEvent.click(screen.getByRole("button", { name: "ATR/ADT view" }));
    expect(await screen.findByText("No data found for this project.")).toBeTruthy();
  });

  it("does not bring back the TMC overlay or its project when All Flow is reopened", async () => {
    vi.mocked(fetchBtAtrFlow).mockResolvedValue({ ok: true, files: [alg] });
    vi.mocked(fetchAllFlowState).mockResolvedValueOnce({
      state: {
        version: 1,
        pins: [
          { pin_key: "001", loc_index: "001", code: "001", lat: 29.9, lng: -95.1 },
          { pin_key: "atr:a001", loc_index: "a001", code: "a001", location_key: "atr:a001", lat: 29.91, lng: -95.1 },
        ],
        ui: { tmc_data_project_id: "26-450017", atr_data_project_id: "26-770145" },
      },
    });
    const onTmcDataProjectChange = vi.fn();
    render(
      <BtFlowCompareModal
        open
        result={{ files: [] }}
        projectId="26-770145"
        theme={theme}
        d={false}
        atrStudy
        onTmcDataProjectChange={onTmcDataProjectChange}
      />,
    );

    await screen.findByRole("checkbox", { name: "Volume" });
    await waitFor(() => expect(fetchAllFlowState).toHaveBeenCalled());
    expect(onTmcDataProjectChange).not.toHaveBeenCalledWith("26-450017");
  });
});

describe("BtFlowCompareModal default view", () => {
  afterEach(() => {
    cleanup();
  });

  const flowFile = (projectId, loc) => ({
    file_name: `${projectId} Cars-${loc}.csv`,
    object_name: `Flowed/CSV/${projectId} Cars-${loc}.csv`,
    movements: ["NL"],
    intervals: ["5/13/2026 7:00"],
    series: { NL: { values: [1] } },
  });

  it.each([
    ["map", "26-010051", "001"],
    ["legs", "26-430168", "015"],
  ])("opens on Global View even when the saved layout was %s", async (savedView, projectId, loc) => {
    vi.mocked(fetchAllFlowState).mockResolvedValueOnce({
      state: {
        version: 1,
        pins: [{ pin_key: loc, loc_index: loc, code: loc, lat: 34.07, lng: -118.02 }],
        ui: { view_mode: savedView },
      },
    });
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{ files: [flowFile(projectId, loc)] }}
        projectId={projectId}
        theme={theme}
        d={false}
      />,
    );
    await waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
    expect(screen.getByRole("button", { name: /^global view$/i }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^map view$/i }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("flow-compare-map").getAttribute("data-iterate-mode")).toBe("off");
  });

  it.each([
    ["map", "26-010051", "001", /^map view$/i],
    ["legs", "26-430168", "015", /^grid view$/i],
  ])("keeps a %s view-child tab on that canvas after hydrate", async (view, projectId, loc, name) => {
    vi.mocked(fetchAllFlowState).mockResolvedValueOnce({
      state: {
        version: 1,
        pins: [{ pin_key: loc, loc_index: loc, code: loc, lat: 34.07, lng: -118.02 }],
        ui: { view_mode: "global" },
      },
    });
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{ files: [flowFile(projectId, loc)] }}
        projectId={projectId}
        theme={theme}
        d={false}
        variant="page"
        initialViewMode={view}
      />,
    );
    await waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
    expect(screen.getByRole("button", { name }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: /^global view$/i })).toBeNull();
    if (view === "map") {
      expect(screen.queryByRole("button", { name: /grid view/i })).toBeNull();
    } else {
      expect(screen.queryByRole("button", { name: /^map view$/i })).toBeNull();
    }
    expect(screen.getByTestId("flow-compare-map").getAttribute("data-iterate-mode")).toBe(
      view === "map" ? "on" : "off",
    );
  });
});

describe("BtFlowCompareModal close control", () => {
  afterEach(() => {
    cleanup();
  });

  const carsFile = {
    file_name: "26-010051 Cars-001.csv",
    object_name: "Flowed/CSV/26-010051 Cars-001.csv",
    movements: ["NL"],
    intervals: ["5/13/2026 7:00"],
    series: { NL: { values: [1] } },
  };

  it("closes the All Flow tab when the ATR KMZ gate is skipped", async () => {
    vi.mocked(leaveAllFlowTab).mockClear();
    render(
      <BtFlowCompareModal
        open
        result={{ files: [] }}
        projectId="26-770145"
        theme={theme}
        d={false}
        variant="page"
        atrStudy
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => {
      expect(leaveAllFlowTab).toHaveBeenCalledTimes(1);
    });
  });

  it("closes the standalone All Flow tab from the X button", async () => {
    vi.mocked(leaveAllFlowTab).mockClear();
    render(
      <BtFlowCompareModal
        open
        result={{ files: [carsFile] }}
        projectId="26-010051"
        theme={theme}
        d={false}
        variant="page"
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Close tab" }));
    await waitFor(() => {
      expect(leaveAllFlowTab).toHaveBeenCalledTimes(1);
    });
  });

  it("closes a view-child tab against host All Flow, not Ingestify", async () => {
    vi.mocked(leaveAllFlowTab).mockClear();
    vi.mocked(leaveAllFlowViewTab).mockClear();
    render(
      <BtFlowCompareModal
        open
        result={{ files: [carsFile] }}
        projectId="26-010051"
        theme={theme}
        d={false}
        variant="page"
        initialViewMode="map"
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Close tab" }));
    await waitFor(() => {
      expect(leaveAllFlowViewTab).toHaveBeenCalledTimes(1);
    });
    expect(leaveAllFlowTab).not.toHaveBeenCalled();
    expect(leaveAllFlowViewTab.mock.calls[0][0]).toEqual({
      projectId: "26-010051",
      atrStudy: false,
    });
  });

  it("calls onClose from the X button next to How to use", async () => {
    const onClose = vi.fn();
    render(
      <BtFlowCompareModal
        open
        onClose={onClose}
        result={{ files: [carsFile] }}
        projectId="26-010051"
        theme={theme}
        d={false}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
