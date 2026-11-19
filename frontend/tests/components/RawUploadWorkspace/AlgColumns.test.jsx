// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import RawUploadWorkspace from "@/components/RawUploadWorkspace.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/components/TrjAnalytics.jsx", () => ({ default: () => null }));
vi.mock("@/components/McAnalytics.jsx", () => ({ default: () => null }));
vi.mock("@/components/UnifiedAnalyticsDashboard.jsx", () => ({ default: () => null }));
vi.mock("@/components/BtDataVisual.jsx", () => ({ BtDataVisualPanel: () => null }));

const interval = {
  interval_start: "2026-09-23T09:00:00",
  movement_counts: { NT: 8, ST: 20 },
  original_algorithm_counts: { NT: 8, ST: 20 },
  manual_counts: { NT: 10, ST: 25 },
  review_decision: "rejected",
};
const saved = { found: true, locations: [{
  location_id: "001", movements: ["NT", "ST"], intervals: [interval],
  class_intervals: [{ ...interval, movement: "NT", original_class_counts: { FHWA2: 8 }, manual_class_counts: { FHWA2: 10 } }],
}] };

function openReport() {
  render(<RawUploadWorkspace u={{
    isTrjUpload: true, postUploadMinimalUi: true, selectedUploadType: { label: "TRJ" },
    result: {}, projectId: "26-240035", locationIds: ["001"],
    theme: getUploadTheme(false), d: false, algReportSavedResult: saved,
  }} trjResultTab="results" />);
  fireEvent.click(screen.getByRole("button", { name: "ALG Report", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "View ALG Report", exact: true }));
}

describe("Raw upload ALG columns", () => {
  afterEach(cleanup);
  it("filters directions independently without changing the original comparison indexes", () => {
    openReport();
    fireEvent.click(screen.getByLabelText("Algorithm Counts ST visibility"));
    fireEvent.click(screen.getByLabelText("Manual Counts NT visibility"));
    fireEvent.click(screen.getByLabelText("Difference NT visibility"));
    fireEvent.click(screen.getByLabelText("Percentage NT visibility"));
    const row = screen.getByText("09/23/2026 9:00").closest("tr");
    expect(Array.from(row.cells).map(cell => cell.textContent)).toEqual(["09/23/2026 9:00", "8", "25", "5", "20%"]);
    fireEvent.click(screen.getByRole("button", { name: "Difference columns" }));
    expect(screen.queryByRole("columnheader", { name: "Difference" })).toBeNull();
    expect(row.cells.length).toBe(4);
  });

  it("keeps Volume and Class filters separate when changing tabs", () => {
    openReport();
    fireEvent.click(screen.getByRole("button", { name: "Percentage columns" }));
    fireEvent.click(screen.getByRole("tab", { name: "Class", exact: true }));
    expect(screen.getByRole("columnheader", { name: "Percentage" }).colSpan).toBe(13);
    fireEvent.change(screen.getByLabelText("Algorithm Counts FHWA to"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("tab", { name: "Volume", exact: true }));
    expect(screen.queryByRole("columnheader", { name: "Percentage" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Class", exact: true }));
    expect(screen.getByRole("columnheader", { name: "Algorithm Counts" }).colSpan).toBe(3);
  });

  it("shows individual eye controls for every available Volume direction", () => {
    const multiDirection = {
      found: true,
      locations: [{
        ...saved.locations[0],
        movements: ["NT", "ST", "NR", "NL"],
        intervals: [{
          ...interval,
          movement_counts: { NT: 8, ST: 20, NR: 4, NL: 6 },
          manual_counts: { NT: 10, ST: 25, NR: 5, NL: 8 },
        }],
      }],
    };
    render(<RawUploadWorkspace u={{
      isTrjUpload: true, postUploadMinimalUi: true, selectedUploadType: { label: "TRJ" },
      result: {}, projectId: "26-240035", locationIds: ["001"],
      theme: getUploadTheme(false), d: false, algReportSavedResult: multiDirection,
    }} trjResultTab="results" />);
    fireEvent.click(screen.getByRole("button", { name: "ALG Report", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "View ALG Report", exact: true }));

    for (const direction of ["NT", "ST", "NR", "NL"]) {
      expect(screen.getByLabelText(`Algorithm Counts ${direction} visibility`)).toBeTruthy();
    }
    fireEvent.click(screen.getByLabelText("Algorithm Counts ST visibility"));
    fireEvent.click(screen.getByLabelText("Algorithm Counts NL visibility"));
    expect(screen.getByRole("columnheader", { name: "Algorithm Counts" }).colSpan).toBe(2);
    const row = screen.getByText("09/23/2026 9:00").closest("tr");
    expect(Array.from(row.cells).slice(1, 3).map((cell) => cell.textContent)).toEqual(["8", "4"]);

    fireEvent.click(screen.getByLabelText("Algorithm Counts NT visibility"));
    fireEvent.click(screen.getByLabelText("Algorithm Counts NR visibility"));
    const groupToggle = screen.getByRole("button", { name: "Algorithm Counts columns" });
    expect(groupToggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("columnheader", { name: "Algorithm Counts" })).toBeNull();
    fireEvent.click(groupToggle);
    expect(groupToggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("columnheader", { name: "Algorithm Counts" }).colSpan).toBe(4);
    for (const direction of ["NT", "ST", "NR", "NL"]) {
      expect(screen.getByLabelText(`Algorithm Counts ${direction} visibility`).getAttribute("aria-pressed")).toBe("true");
    }
  });
});
