// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import TrjAnalytics from "@/components/TrjAnalytics.jsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderAnalytics(props) {
  return render(<TrjAnalytics d analyticsRows={[]} showLocationFilter {...props} />);
}

describe("TrjAnalytics while rows are still loading", () => {
  it("shows the loading text, not 'No data', on a multi-location upload", () => {
    renderAnalytics({ analyticsLoading: true, locationIds: ["001", "002"] });
    expect(screen.getByText("Loading analytics data...")).toBeTruthy();
    expect(screen.queryByText("No data matches the current filters.")).toBeNull();
  });

  it("shows the same loading text on a second loc set", () => {
    renderAnalytics({ analyticsLoading: true, locationIds: ["004", "005", "006"] });
    expect(screen.getByText("Loading analytics data...")).toBeTruthy();
  });

  it("shows the loading text on a single-location upload", () => {
    renderAnalytics({ analyticsLoading: true, locationIds: ["001"] });
    expect(screen.getByText("Loading analytics data...")).toBeTruthy();
  });
});

describe("TrjAnalytics Volume Over Time movement visibility", () => {
  it("resets the movement selection to All when the location changes", () => {
    vi.stubGlobal("ResizeObserver", class ResizeObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
    });

    const rows = [
      { interval_start: "2026-01-01T08:00:00", movement: "NT", count_value: 2, loc_index: "001" },
      { interval_start: "2026-01-01T08:15:00", movement: "ST", count_value: 3, loc_index: "001" },
      { interval_start: "2026-01-01T08:00:00", movement: "ET", count_value: 4, loc_index: "002" },
      { interval_start: "2026-01-01T08:15:00", movement: "WT", count_value: 5, loc_index: "002" },
    ];
    const analyticsSource = {
      run_trans_id: "run-1",
      results: [{ file_name: "all.trj", rows }],
    };

    const { container } = renderAnalytics({
      analyticsRows: [{ id: "all", fileName: "All TRJ files", kind: "volume", rows }],
      analyticsSource,
      locationIds: ["001", "002"],
    });

    const allVolumeButton = container.querySelector('button[title="Hide total volume"]');
    expect(allVolumeButton).not.toBeNull();

    fireEvent.click(allVolumeButton);
    fireEvent.click(container.querySelector('button[title="Show NT"]'));
    expect(container.querySelector('button[title="Hide NT"]')).not.toBeNull();

    const locationSelect = [...container.querySelectorAll("select")].find((select) => (
      [...select.options].some((option) => option.value === "001")
      && [...select.options].some((option) => option.value === "002")
    ));
    fireEvent.change(locationSelect, { target: { value: "002" } });

    expect(container.querySelector('button[title="Hide total volume"]')).not.toBeNull();
    expect(container.querySelector('button[title="Show ET"]')).not.toBeNull();
    expect(container.querySelector('button[title="Show WT"]')).not.toBeNull();
  });
});
