// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BtFlowCompareLauncher } from "@/components/BtFlowCompareLauncher.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

const fetchProjectLocations = vi.fn();
const openBtFlowCompareStandaloneTab = vi.fn(() => true);

vi.mock("@/api/ops.js", () => ({
  fetchProjectLocations: (...args) => fetchProjectLocations(...args),
}));

vi.mock("@/lib/btFlowCompareLaunch.js", () => ({
  openBtFlowCompareStandaloneTab: (...args) => openBtFlowCompareStandaloneTab(...args),
  prefetchBtAllFlowSession: vi.fn(),
}));

vi.mock("@/components/BtLocationsListUploadModal.jsx", () => ({
  BtLocationsListUploadModal: () => <div>Upload locations</div>,
}));

const theme = getUploadTheme(false);

describe("BtFlowCompareLauncher", () => {
  afterEach(() => {
    cleanup();
    fetchProjectLocations.mockReset();
    openBtFlowCompareStandaloneTab.mockReset();
    openBtFlowCompareStandaloneTab.mockReturnValue(true);
  });

  it("shows an enabled All Flow button while readiness is still loading", () => {
    fetchProjectLocations.mockReturnValue(new Promise(() => {}));
    render(
      <BtFlowCompareLauncher projectId="26-450017" files={[]} theme={theme} d={false} />,
    );

    const btn = screen.getByRole("button", { name: "All Flow" });
    expect(btn).toBeTruthy();
    expect(btn.disabled).toBe(false);
    expect(screen.queryByText("All Flow…")).toBeNull();

    fireEvent.click(btn);
    expect(openBtFlowCompareStandaloneTab).toHaveBeenCalledTimes(1);
    expect(openBtFlowCompareStandaloneTab).toHaveBeenCalledWith({
      projectId: "26-450017",
      files: [],
      loadAllLocations: true,
    });
  });

  it("opens the upload modal when the project has no KMZ or locations list", async () => {
    fetchProjectLocations.mockResolvedValue({ locations: [] });
    render(
      <BtFlowCompareLauncher projectId="26-450017" files={[]} theme={theme} d={false} />,
    );

    await waitFor(() => {
      expect(fetchProjectLocations).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: "All Flow" }));
    expect(openBtFlowCompareStandaloneTab).not.toHaveBeenCalled();
    expect(screen.getByText("Upload locations")).toBeTruthy();
  });

  it("opens the All Flow tab once locations are ready", async () => {
    fetchProjectLocations.mockResolvedValue({
      locations: [{ loc_index: "TMC-001", lat: 1, lng: 2 }],
    });
    render(
      <BtFlowCompareLauncher projectId="26-450017" files={[{ file_name: "a.csv" }]} theme={theme} d={false} />,
    );

    await waitFor(() => {
      expect(fetchProjectLocations).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: "All Flow" }));
    expect(openBtFlowCompareStandaloneTab).toHaveBeenCalledWith({
      projectId: "26-450017",
      files: [{ file_name: "a.csv" }],
      loadAllLocations: true,
    });
  });
});
