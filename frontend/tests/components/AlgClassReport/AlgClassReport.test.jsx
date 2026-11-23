// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import AlgClassReport from "@/components/AlgClassReport.jsx";

const theme = { text: "", textSub: "", textMuted: "", cardInner: "" };

const location = {
  location_id: "006",
  source_intervals: [
    { interval_start: "2026-10-15T06:30:00", class_counts: { NT: { FHWA2: 8 } } },
  ],
  class_sheets: [{
    sheetName: "NT",
    dates: ["2026-10-15"],
    intervals: ["2026-10-15T06:30", "2026-10-15T06:45"],
    manualCounts: { "2026-10-15T06:30": { FHWA2: 9 } },
  }],
};

function renderReport(props = {}) {
  return render(
    <AlgClassReport location={location} decisions={{}} onDecide={vi.fn()} d={false} theme={theme} border="" {...props} />,
  );
}

describe("AlgClassReport", () => {
  afterEach(cleanup);

  it("shows one table for each Class sheet with its TIME rows", () => {
    renderReport();
    expect(screen.getByRole("region", { name: "NT class report" })).toBeTruthy();
    expect(screen.getByText("10/15/2026 6:30")).toBeTruthy();
    expect(screen.getByText("10/15/2026 6:45")).toBeTruthy();
  });

  it("offers Use manual counts and Leave as is only on a row that has manual counts", () => {
    const onDecide = vi.fn();
    renderReport({ onDecide });
    expect(screen.queryByLabelText("Use manual counts for 10/15/2026 6:45")).toBeNull();
    fireEvent.click(screen.getByLabelText("Use manual counts for 10/15/2026 6:30"));
    expect(onDecide).toHaveBeenCalledWith("NT", expect.objectContaining({ key: "2026-10-15T06:30:00" }), "accepted");
  });

  it("marks the decided row", () => {
    renderReport({ decisions: { "006|NT|2026-10-15T06:30:00": "rejected" } });
    expect(screen.getByLabelText("Leave as is for 10/15/2026 6:30").getAttribute("aria-pressed")).toBe("true");
  });

  it("shows Difference and Percentage for all 13 classes", () => {
    renderReport();
    expect(screen.getByRole("columnheader", { name: "Algorithm Counts" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Manual Counts" })).toBeTruthy();
    expect(screen.getAllByText("FHWA1").length).toBe(4);
    expect(screen.getAllByText("FHWA13").length).toBe(4);
    expect(screen.getByRole("columnheader", { name: "Difference" }).colSpan).toBe(13);
    expect(screen.getByRole("columnheader", { name: "Percentage" }).colSpan).toBe(13);
    const cells = screen.getByText("10/15/2026 6:30").closest("tr").cells;
    expect(cells[28].textContent).toBe("1");
    expect(cells[41].textContent).toBe("11.1%");
    expect(screen.getByTitle("Difference 1 · Percentage 11.1%").textContent).toBe("9");
  });

  it("leaves missing manual comparisons blank and handles zero and negative differences", () => {
    renderReport({ location: {
      ...location,
      source_intervals: [{ interval_start: "2026-10-15T06:30:00", class_counts: { NT: { FHWA1: 4, FHWA2: 12 } } }],
      class_sheets: [{ ...location.class_sheets[0], manualCounts: { "2026-10-15T06:30": { FHWA1: 0, FHWA2: 9 } } }],
    } });
    const cells = screen.getByText("10/15/2026 6:30").closest("tr").cells;
    expect(cells[27].textContent).toBe("-4");
    expect(cells[40].textContent).toBe("");
    expect(cells[28].textContent).toBe("-3");
    expect(cells[41].textContent).toBe("-33.3%");
    expect(cells[29].textContent).toBe("");
    expect(cells[42].textContent).toBe("");
    const emptyCells = screen.getByText("10/15/2026 6:45").closest("tr").cells;
    expect(Array.from(emptyCells).slice(27, 53).every((cell) => cell.textContent === "")).toBe(true);
  });

  it.each(["accepted", "rejected"])("preserves the original comparison after a row is %s", (decision) => {
    renderReport({ decisions: { "006|NT|2026-10-15T06:30:00": decision } });
    const cells = screen.getByText("10/15/2026 6:30").closest("tr").cells;
    expect(cells[2].textContent).toBe(decision === "accepted" ? "9" : "8");
    expect(cells[28].textContent).toBe("1");
    expect(cells[41].textContent).toBe("11.1%");
  });

  it("highlights a row that still needs a review decision", () => {
    renderReport();
    expect(screen.getByText("10/15/2026 6:30").closest("tr").className).toContain("bg-yellow-100");
    expect(screen.getByText("10/15/2026 6:45").closest("tr").className).not.toContain("bg-yellow-100");

    cleanup();
    renderReport({ decisions: { "006|NT|2026-10-15T06:30:00": "accepted" } });
    expect(screen.getByText("10/15/2026 6:30").closest("tr").className).not.toContain("bg-yellow-100");
  });

  it("hides and restores each column group without hiding Time or review actions", () => {
    renderReport();
    for (const label of ["Algorithm Counts", "Manual Counts", "Difference", "Percentage"]) {
      const toggle = screen.getByRole("button", { name: `${label} columns` });
      expect(toggle.getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-pressed")).toBe("false");
      expect(screen.queryByRole("columnheader", { name: label })).toBeNull();
    }
    const row = screen.getByText("10/15/2026 6:30").closest("tr");
    expect(row.cells.length).toBe(2);
    expect(screen.getByLabelText("Use manual counts for 10/15/2026 6:30")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset columns" }));
    expect(row.cells.length).toBe(54);
  });

  it("filters class ranges independently and retains filters in full-screen mode", () => {
    renderReport();
    fireEvent.change(screen.getByLabelText("Difference FHWA to"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Difference FHWA from"), { target: { value: "2" } });
    expect(screen.getByRole("columnheader", { name: "Difference" }).colSpan).toBe(2);
    expect(screen.getByRole("columnheader", { name: "Algorithm Counts" }).colSpan).toBe(13);
    expect(screen.queryByTitle("Difference FHWA1")).toBeNull();
    expect(screen.getByTitle("Difference FHWA2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Maximize" }));
    expect(screen.getByLabelText("Difference FHWA from").value).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Difference columns" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("columnheader", { name: "Difference" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Difference columns" }));
    expect(screen.getByRole("columnheader", { name: "Difference" }).colSpan).toBe(2);
  });

  it("accepts integer FHWA limits, repairs reversed ranges, and restores cleared inputs on blur", () => {
    renderReport();
    const from = screen.getByLabelText("Difference FHWA from");
    const to = screen.getByLabelText("Difference FHWA to");
    fireEvent.change(to, { target: { value: "3" } });
    fireEvent.change(from, { target: { value: "5" } });
    expect(to.value).toBe("5");
    expect(screen.getByRole("columnheader", { name: "Difference" }).colSpan).toBe(1);
    fireEvent.change(from, { target: { value: "" } });
    fireEvent.blur(from);
    expect(from.value).toBe("5");
    fireEvent.change(to, { target: { value: "99" } });
    fireEvent.blur(to);
    expect(to.value).toBe("13");
    fireEvent.change(from, { target: { value: "2.5" } });
    fireEvent.blur(from);
    expect(from.value).toBe("5");
  });

  it("filters to rows with manual counts and restores every row when unchecked", () => {
    renderReport();
    const checkbox = screen.getByRole("checkbox", { name: "Show rows with manual counts only" });
    expect(screen.getByText("10/15/2026 6:45")).toBeTruthy();

    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(screen.getByText("10/15/2026 6:30")).toBeTruthy();
    expect(screen.getByLabelText("Use manual counts for 10/15/2026 6:30")).toBeTruthy();
    expect(screen.queryByText("10/15/2026 6:45")).toBeNull();

    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    expect(screen.getByText("10/15/2026 6:45")).toBeTruthy();
  });

  it("hides the filter and shows every row in saved-report view", () => {
    const view = renderReport();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show rows with manual counts only" }));
    expect(screen.queryByText("10/15/2026 6:45")).toBeNull();

    view.rerender(
      <AlgClassReport
        location={location}
        decisions={{}}
        onDecide={vi.fn()}
        readOnly
        showManualCountsFilter={false}
        d={false}
        theme={theme}
        border=""
      />,
    );

    expect(screen.queryByRole("checkbox", { name: "Show rows with manual counts only" })).toBeNull();
    expect(screen.getByText("10/15/2026 6:30")).toBeTruthy();
    expect(screen.getByText("10/15/2026 6:45")).toBeTruthy();
  });

  it("applies the selected action to every class row with a manual count", () => {
    const onDecideAll = vi.fn();
    renderReport({ onDecideAll });
    fireEvent.click(screen.getByRole("button", { name: "Use all manual counts" }));
    expect(onDecideAll).toHaveBeenCalledWith("accepted");
    fireEvent.click(screen.getByRole("button", { name: "Leave all as is" }));
    expect(onDecideAll).toHaveBeenCalledWith("rejected");
  });

  it("locks review buttons on a saved report", () => {
    renderReport({ readOnly: true });
    expect(screen.getByLabelText("Use manual counts for 10/15/2026 6:30").disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Use all manual counts" })).toBeNull();
  });

  it("maximizes to the full screen and closes back to normal", () => {
    renderReport();
    fireEvent.click(screen.getByRole("button", { name: "Maximize" }));
    expect(screen.getByRole("dialog", { name: "Class report, full screen" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Maximize" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so when the file has no Class sheets", () => {
    renderReport({ location: { location_id: "006", class_sheets: [] } });
    expect(screen.getByText(/No Class sheets/)).toBeTruthy();
  });
});
