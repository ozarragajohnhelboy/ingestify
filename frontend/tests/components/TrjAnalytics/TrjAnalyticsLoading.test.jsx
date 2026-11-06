// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import TrjAnalytics from "@/components/TrjAnalytics.jsx";

afterEach(cleanup);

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
