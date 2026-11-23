// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AlgReportSavedTable } from "@/components/AlgReportSavedTable.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

const interval = {
  interval_start: "2026-09-23T09:00:00",
  movement_counts: { NT: 8, ST: 20 },
  original_algorithm_counts: { NT: 8, ST: 20 },
  manual_counts: { NT: 10, ST: 25 },
  review_decision: "rejected",
};
const report = { locations: [{
  location_id: "001", movements: ["NT", "ST"], intervals: [interval],
  class_intervals: [{ ...interval, movement: "NT", original_class_counts: { FHWA2: 8 }, manual_class_counts: { FHWA2: 10 } }],
}, {
  location_id: "002", movements: ["ET", "WT"], intervals: [{ ...interval, movement_counts: { ET: 3, WT: 4 }, manual_counts: { ET: 6, WT: 8 } }],
}] };

describe("ALG saved report columns", () => {
  afterEach(cleanup);

  it("toggles directions independently without shifting the values they compare", () => {
    render(<AlgReportSavedTable report={report} d={false} theme={getUploadTheme(false)} />);
    fireEvent.click(screen.getByLabelText("Algorithm Counts ST visibility"));
    fireEvent.click(screen.getByLabelText("Difference NT visibility"));
    fireEvent.click(screen.getByRole("button", { name: "Manual Counts columns" }));
    const row = screen.getByText("09/23/2026 9:00").closest("tr");
    expect(Array.from(row.cells).map(cell => cell.textContent)).toEqual(["09/23/2026 9:00", "8", "5", "20%", "20%", "Rejected"]);
    expect(screen.getByRole("columnheader", { name: "Difference" }).colSpan).toBe(1);
    expect(screen.queryByRole("columnheader", { name: "Manual Counts" })).toBeNull();
    expect(screen.queryByLabelText("Difference FHWA from")).toBeNull();
  });

  it("preserves separate Volume and Class settings across tabs", () => {
    render(<AlgReportSavedTable report={report} d={false} theme={getUploadTheme(false)} />);
    fireEvent.click(screen.getByRole("button", { name: "Difference columns" }));
    fireEvent.click(screen.getByRole("tab", { name: "Class" }));
    expect(screen.getByRole("columnheader", { name: "Difference" }).colSpan).toBe(13);
    fireEvent.change(screen.getByLabelText("Manual Counts FHWA to"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("tab", { name: "Volume" }));
    expect(screen.queryByRole("columnheader", { name: "Difference" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Class" }));
    expect(screen.getByRole("columnheader", { name: "Manual Counts" }).colSpan).toBe(3);
    expect(screen.getByRole("columnheader", { name: "Difference" }).colSpan).toBe(13);
  });

  it("uses available directions after changing locations and resets all visibility controls", () => {
    render(<AlgReportSavedTable report={report} d theme={getUploadTheme(true)} />);
    fireEvent.click(screen.getByLabelText("Difference ST visibility"));
    fireEvent.change(screen.getByLabelText("ALG report location"), { target: { value: "002" } });
    expect(screen.getByRole("columnheader", { name: "Difference" }).colSpan).toBe(2);
    expect(screen.getByLabelText("Difference ET visibility").getAttribute("aria-pressed")).toBe("true");
    for (const label of ["Algorithm Counts", "Manual Counts", "Difference", "Percentage"]) {
      fireEvent.click(screen.getByRole("button", { name: `${label} columns` }));
    }
    expect(within(screen.getByRole("table")).getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["TIME", "Review"]);
    fireEvent.click(screen.getByRole("button", { name: "Reset columns" }));
    expect(screen.getByRole("columnheader", { name: "Percentage" }).colSpan).toBe(2);
  });
});
