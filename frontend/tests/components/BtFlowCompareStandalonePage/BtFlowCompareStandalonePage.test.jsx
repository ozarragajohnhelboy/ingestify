// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { BtFlowCompareStandalonePage } from "@/components/BtFlowCompareStandalonePage.jsx";

const loadBtAllFlowFiles = vi.fn();

vi.mock("@/lib/btFlowCompareLaunch.js", () => ({
  loadBtAllFlowFiles: (...args) => loadBtAllFlowFiles(...args),
}));

vi.mock("@/components/BtFlowCompare.jsx", () => ({
  BtFlowCompareModal: ({ onLayoutReady }) => {
    queueMicrotask(() => onLayoutReady?.());
    return <div data-testid="all-flow-modal">All Flow ready</div>;
  },
}));

describe("BtFlowCompareStandalonePage", () => {
  afterEach(() => {
    cleanup();
    loadBtAllFlowFiles.mockReset();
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
