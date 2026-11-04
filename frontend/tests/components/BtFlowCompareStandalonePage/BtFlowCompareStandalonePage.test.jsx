// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BtFlowCompareStandalonePage } from "@/components/BtFlowCompareStandalonePage.jsx";
import { writeBtAllFlowFilesCache } from "@/lib/btDataVisualLoad.js";

const loadBtAllFlowFiles = vi.fn();

vi.mock("@/lib/btFlowCompareLaunch.js", () => ({
  loadBtAllFlowFiles: (...args) => loadBtAllFlowFiles(...args),
}));

vi.mock("@/components/BtFlowCompare.jsx", () => ({
  BtFlowCompareModal: ({ onLayoutReady, result, vehicleClassReady, atrStudy, onTmcDataProjectChange, tmcNote }) => {
    queueMicrotask(() => onLayoutReady?.());
    const count = result?.files?.[0]?.series?.NB?.values?.[0];
    return (
      <div data-testid="all-flow-modal">
        All Flow ready
        <span data-testid="atr-study">{atrStudy ? "yes" : "no"}</span>
        <span data-testid="tmc-note">{tmcNote || ""}</span>
        <button type="button" onClick={() => onTmcDataProjectChange?.("26-770146")}>
          TMC KMZ uploaded
        </button>
        <span data-testid="first-count">{count ?? "none"}</span>
        <span data-testid="class-ready">{vehicleClassReady ? "yes" : "no"}</span>
        <span data-testid="file-name">{result?.files?.[0]?.file_name || ""}</span>
      </div>
    );
  },
}));

describe("BtFlowCompareStandalonePage", () => {
  afterEach(() => {
    cleanup();
    loadBtAllFlowFiles.mockReset();
    localStorage.clear();
  });

  it("keeps loaded counts when a focus refresh returns a stub list", async () => {
    const withCounts = [{
      object_name: "26-450017/Cars-001.csv",
      file_name: "Cars-001.csv",
      series: { NB: { values: [7] } },
    }];
    const stub = [{
      object_name: "26-450017/Cars-001.csv",
      file_name: "Cars-001.csv",
      series: {},
      _stub: true,
    }];
    loadBtAllFlowFiles.mockResolvedValueOnce(withCounts);
    render(
      <BtFlowCompareStandalonePage projectId="26-450017" files={[]} loadAllLocations />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("first-count").textContent).toBe("7");
    });

    await new Promise((resolve) => setTimeout(resolve, 1600));
    loadBtAllFlowFiles.mockResolvedValue(stub);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => {
      expect(loadBtAllFlowFiles).toHaveBeenCalledTimes(2);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.getByTestId("first-count").textContent).toBe("7");
  });

  it("shows a progress bar while project files are loading", () => {
    loadBtAllFlowFiles.mockReturnValue(new Promise(() => {}));
    render(
      <BtFlowCompareStandalonePage projectId="26-450017" files={[]} loadAllLocations />,
    );

    const bar = screen.getByRole("progressbar");
    expect(bar).toBeTruthy();
    expect(screen.getByText(/Loading project files/i)).toBeTruthy();
    expect(screen.getByText(/26-450017/)).toBeTruthy();
  });

  it("hides the progress bar after files and layout are ready", async () => {
    loadBtAllFlowFiles.mockResolvedValue([
      { file_name: "26-450017 Cars-001.csv" },
    ]);
    render(
      <BtFlowCompareStandalonePage projectId="26-450017" files={[]} loadAllLocations />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("all-flow-modal")).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.queryByRole("progressbar")).toBeNull();
    });
  });

  it("does not bring the progress overlay back after a background file refresh", async () => {
    loadBtAllFlowFiles.mockResolvedValue([
      { file_name: "26-450017 Cars-001.csv" },
    ]);
    render(
      <BtFlowCompareStandalonePage projectId="26-450017" files={[]} loadAllLocations />,
    );

    await waitFor(() => {
      expect(screen.queryByRole("progressbar")).toBeNull();
    });

    await new Promise((resolve) => setTimeout(resolve, 1600));
    loadBtAllFlowFiles.mockClear();
    loadBtAllFlowFiles.mockResolvedValue([
      { file_name: "26-450017 Cars-002.csv" },
    ]);
    window.dispatchEvent(new Event("focus"));

    await waitFor(() => {
      expect(loadBtAllFlowFiles).toHaveBeenCalled();
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByTestId("all-flow-modal")).toBeTruthy();
  });

  it("holds the vehicle-class check until the cached list is replaced", async () => {
    writeBtAllFlowFilesCache("26-450017", [{
      object_name: "Flowed/CSV/26-450017/001/26-450017 cas-001(4).csv",
      file_name: "26-450017 cas-001(4).csv",
      created_at: "2026-07-13T00:00:00.000Z",
      movements: [],
      intervals: [],
      series: {},
    }]);
    let resolveLoad = () => {};
    loadBtAllFlowFiles.mockReturnValue(new Promise((resolve) => {
      resolveLoad = resolve;
    }));
    render(
      <BtFlowCompareStandalonePage projectId="26-450017" files={[]} loadAllLocations />,
    );

    expect(screen.getByTestId("class-ready").textContent).toBe("no");
    expect(screen.getByTestId("file-name").textContent).toMatch(/cas-001/);

    resolveLoad([{
      object_name: "Flowed/CSV/26-450017/001/26-450017 Cars-001.csv",
      file_name: "26-450017 Cars-001.csv",
      created_at: "2026-07-14T00:00:00.000Z",
    }]);

    await waitFor(() => {
      expect(screen.getByTestId("class-ready").textContent).toBe("yes");
    });
    expect(screen.getByTestId("file-name").textContent).toMatch(/Cars-001/);
  });

  it("opens an ATR study without loading BT files", async () => {
    render(
      <BtFlowCompareStandalonePage projectId="26-770145" files={[]} atrStudy />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("all-flow-modal")).toBeTruthy();
    });
    expect(screen.getByTestId("atr-study").textContent).toBe("yes");
    expect(loadBtAllFlowFiles).not.toHaveBeenCalled();
    expect(screen.queryByText(/No data found for this project/i)).toBeNull();
  });

  it("loads the BT files of the TMC project named by the TMC KMZ in an ATR study", async () => {
    loadBtAllFlowFiles.mockResolvedValue([
      { file_name: "26-770146 Cars-001.csv", series: { NB: { values: [9] } } },
    ]);
    render(
      <BtFlowCompareStandalonePage projectId="26-770145" files={[]} atrStudy />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("all-flow-modal")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "TMC KMZ uploaded" }));

    await waitFor(() => {
      expect(loadBtAllFlowFiles).toHaveBeenCalled();
    });
    expect(loadBtAllFlowFiles.mock.calls[0][0]).toBe("26-770146");
    await waitFor(() => {
      expect(screen.getByTestId("first-count").textContent).toBe("9");
    });
  });

  it("keeps an ATR study open and explains it when the TMC project has no BT files", async () => {
    loadBtAllFlowFiles.mockResolvedValue([]);
    render(
      <BtFlowCompareStandalonePage projectId="26-770145" files={[]} atrStudy />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("all-flow-modal")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "TMC KMZ uploaded" }));

    await waitFor(() => {
      expect(screen.getByTestId("tmc-note").textContent).toBe("No data found for this project.");
    });
    expect(screen.getByTestId("all-flow-modal")).toBeTruthy();
  });

  it("shows an error when the project has no BT files", async () => {
    loadBtAllFlowFiles.mockResolvedValue([]);
    render(
      <BtFlowCompareStandalonePage projectId="26-450017" files={[]} loadAllLocations />,
    );

    await waitFor(() => {
      expect(screen.getByText("No data found for this project.")).toBeTruthy();
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
