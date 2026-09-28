// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { BtFlowCompareStandalonePage } from "@/components/BtFlowCompareStandalonePage.jsx";

const loadBtAllFlowFiles = vi.fn();

vi.mock("@/lib/btFlowCompareLaunch.js", () => ({
  loadBtAllFlowFiles: (...args) => loadBtAllFlowFiles(...args),
}));

vi.mock("@/components/BtFlowCompare.jsx", () => ({
  BtFlowCompareModal: ({ onLayoutReady, result }) => {
    queueMicrotask(() => onLayoutReady?.());
    const count = result?.files?.[0]?.series?.NB?.values?.[0];
    return (
      <div data-testid="all-flow-modal">
        All Flow ready
        <span data-testid="first-count">{count ?? "none"}</span>
      </div>
    );
  },
}));

describe("BtFlowCompareStandalonePage", () => {
  afterEach(() => {
    cleanup();
    loadBtAllFlowFiles.mockReset();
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

  it("shows an error when the project has no BT files", async () => {
    loadBtAllFlowFiles.mockResolvedValue([]);
    render(
      <BtFlowCompareStandalonePage projectId="26-450017" files={[]} loadAllLocations />,
    );

    await waitFor(() => {
      expect(screen.getByText(/No BT files found/i)).toBeTruthy();
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
