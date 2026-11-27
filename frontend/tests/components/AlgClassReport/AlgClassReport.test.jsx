// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import AlgClassReport, { ClassEditingPanel } from "@/components/AlgClassReport.jsx";
import { applyAlgClassPercentageEdit } from "@/lib/algClassPercentageEdit.js";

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

  function renderPanel(props = {}) {
    return render(
      <ClassEditingPanel sections={[]} onApply={vi.fn()} onUndo={vi.fn()} readOnly={false} d={false} theme={theme} {...props} />,
    );
  }

  function pickClasses(basis = "FHWA3", target = "FHWA2") {
    fireEvent.change(screen.getByLabelText("Class"), { target: { value: basis } });
    fireEvent.change(screen.getByLabelText("Apply edits to"), { target: { value: target } });
  }

  it("applies a whole-count percentage edit from the editing panel", () => {
    const onApplyClassEdit = vi.fn();
    const onUndo = vi.fn();
    const onDraftChange = vi.fn();
    const earlierEdit = { basisClass: "FHWA1", targetClass: "FHWA2", startTime: "", endTime: "", percentage: 50, formula: "+" };
    renderPanel({ onApply: onApplyClassEdit, onUndo, onDraftChange, appliedEdits: [earlierEdit] });
    expect(screen.getByRole("form", { name: "Editing Panel" })).toBeTruthy();
    expect(screen.queryByLabelText("Formula")).toBeNull();
    expect(screen.queryByLabelText("Decimal")).toBeNull();
    expect(screen.getByLabelText("Class").value).toBe("");
    expect(screen.getByLabelText("Apply edits to").value).toBe("");
    expect(screen.getByLabelText("Class").options[0].textContent).toBe("---");
    expect(screen.getByRole("button", { name: "Apply edits" }).disabled).toBe(true);
    expect(screen.getByText("%")).toBeTruthy();

    pickClasses();
    expect(screen.getByRole("img", { name: "FHWA3 goes down" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "FHWA2 goes up" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "10" } });
    expect(screen.getByText(
      "Moves 10% of FHWA3 into FHWA2, rounded to the nearest whole count: FHWA3 goes down and FHWA2 goes up by the same number. Applies to all times.",
    )).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move" }).getAttribute("aria-pressed")).toBe("true");
    expect(onDraftChange).toHaveBeenLastCalledWith({
      mode: "move", direction: "", basisClass: "FHWA3", targetClass: "FHWA2", startTime: "", endTime: "", percentage: "10",
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply edits" }));

    expect(onApplyClassEdit).toHaveBeenCalledWith({
      direction: "",
      basisClass: "FHWA3",
      targetClass: "FHWA2",
      startTime: "",
      endTime: "",
      percentage: 10,
      formula: "+",
    });
    expect(screen.getByText("Moved 50% of FHWA1 into FHWA2.")).toBeTruthy();
    expect(screen.getByLabelText("Class").value).toBe("");
    expect(onDraftChange).toHaveBeenLastCalledWith({
      mode: "move", direction: "", basisClass: "", targetClass: "", startTime: "", endTime: "", percentage: "",
    });
    fireEvent.click(screen.getByRole("button", { name: "Undo edits" }));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(screen.getByText("The last edit was undone.")).toBeTruthy();
  });

  it("adjusts one class by a signed percentage without Apply edits to or the − and + badges", () => {
    const onApply = vi.fn();
    const onDraftChange = vi.fn();
    renderPanel({ onApply, onDraftChange });
    pickClasses("FHWA2", "FHWA3");
    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "50" } });

    fireEvent.click(screen.getByRole("button", { name: "Adjust" }));
    expect(screen.getByRole("button", { name: "Adjust" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByLabelText("Apply edits to")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    // Switching modes keeps the class but clears the percentage, which means something else in Adjust.
    expect(screen.getByLabelText("Class").value).toBe("FHWA2");
    expect(screen.getByLabelText("Percentage").value).toBe("");
    expect(screen.getByLabelText("Time range start")).toBeTruthy();
    expect(screen.getByLabelText("Time range end")).toBeTruthy();
    expect(screen.getByText(/a negative number lowers FHWA2, a positive number raises it/)).toBeTruthy();

    const apply = screen.getByRole("button", { name: "Apply edits" });
    // Any percentage works in Adjust, however large.
    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "600" } });
    expect(apply.disabled).toBe(false);
    expect(screen.getByText(/^Raises FHWA2 by 600%/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "-50" } });
    expect(screen.getByText(
      "Lowers FHWA2 by 50%, rounded to the nearest whole count. No other class changes. Applies to all times.",
    )).toBeTruthy();
    expect(onDraftChange).toHaveBeenLastCalledWith({
      mode: "adjust", direction: "", basisClass: "FHWA2", targetClass: "", startTime: "", endTime: "", percentage: "-50",
    });
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalledWith({
      direction: "", basisClass: "FHWA2", targetClass: "", startTime: "", endTime: "", percentage: -50, formula: "adjust",
    });
    // The mode stays on Adjust for the next edit.
    expect(screen.getByRole("button", { name: "Adjust" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Class").value).toBe("");

    fireEvent.change(screen.getByLabelText("Class"), { target: { value: "FHWA5" } });
    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "20" } });
    expect(screen.getByText(/^Raises FHWA5 by 20%/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(screen.getByLabelText("Apply edits to").value).toBe("");
    expect(screen.getByRole("img", { name: "FHWA5 goes down" })).toBeTruthy();
  });

  it("offers Direction only when there is more than one, and All by default", () => {
    const section = (trjMovement, sheetName = trjMovement) => ({ sheetName, trjMovement, rows: [] });
    const view = renderPanel({ sections: [section("NT")] });
    expect(screen.queryByLabelText("Direction")).toBeNull();
    view.unmount();

    // Any direction names work, and the options show the sheet names.
    renderPanel({ sections: [section("NT", "ET"), section("ST", "WT"), section("NL"), section("SR")] });
    const direction = screen.getByLabelText("Direction");
    expect(direction.value).toBe("");
    expect(Array.from(direction.options).map((option) => [option.value, option.textContent])).toEqual([
      ["", "All"], ["NT", "ET"], ["ST", "WT"], ["NL", "NL"], ["SR", "SR"],
    ]);
  });

  it.each(["move", "adjust"])("limits a %s edit to the chosen direction and keeps it for the next edit", (mode) => {
    const onApply = vi.fn();
    const onDraftChange = vi.fn();
    const sections = [{ sheetName: "NT", rows: [] }, { sheetName: "ST", rows: [] }];
    const all = { direction: "", basisClass: "FHWA3", targetClass: "FHWA2", startTime: "", endTime: "", percentage: 5, formula: "+" };
    const oneEdit = { ...all, direction: "ST" };
    renderPanel({ sections, onApply, onDraftChange, appliedEdits: [all, oneEdit] });
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Moved 5% of FHWA3 into FHWA2 in all directions.",
      "Moved 5% of FHWA3 into FHWA2 in ST.",
    ]);

    if (mode === "adjust") {
      fireEvent.click(screen.getByRole("button", { name: "Adjust" }));
      fireEvent.change(screen.getByLabelText("Class"), { target: { value: "FHWA3" } });
    } else pickClasses();
    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "10" } });
    expect(screen.getByText(/Applies to all times in all directions\.$/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Direction"), { target: { value: "ST" } });
    expect(screen.getByText(/Applies to all times in ST\.$/)).toBeTruthy();
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ mode, direction: "ST" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply edits" }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ direction: "ST", basisClass: "FHWA3", percentage: 10 }));

    expect(screen.getByLabelText("Direction").value).toBe("ST");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Direction").value).toBe("");
  });

  it("previews and highlights only the direction the edit touches", () => {
    const twoWay = {
      ...location,
      source_intervals: [{
        interval_start: "2026-10-15T06:30:00",
        class_counts: { NT: { FHWA2: 8, FHWA3: 10 }, ST: { FHWA2: 8, FHWA3: 10 } },
      }],
      class_sheets: ["NT", "ST"].map((sheetName) => ({ ...location.class_sheets[0], sheetName })),
    };
    const draft = { mode: "move", direction: "ST", basisClass: "FHWA3", targetClass: "FHWA2", startTime: "", endTime: "", percentage: "50" };
    const view = renderReport({ location: twoWay, previewEdit: draft });
    expect(screen.queryByRole("region", { name: "NT class report" })).toBeNull();
    expect(screen.getByRole("region", { name: "ST class report" })).toBeTruthy();
    view.unmount();

    renderReport({ location: applyAlgClassPercentageEdit(twoWay, { ...draft, percentage: 50, formula: "+" }) });
    const highlighted = (name) => within(screen.getByRole("region", { name })).getByTitle("Algorithm Counts FHWA3").className.includes("bg-yellow-200");
    expect(highlighted("NT class report")).toBe(false);
    expect(highlighted("ST class report")).toBe(true);
  });

  it("lists every applied edit, one line each, and drops the last line on undo", () => {
    const sections = [{
      sheetName: "NT",
      rows: ["04:00", "04:45"].map((time) => ({ key: `2026-09-23T${time}:00`, dateTime: `9/23/2026 ${time.replace(/^0/, "")}` })),
    }];
    const first = { basisClass: "FHWA1", targetClass: "FHWA2", startTime: "", endTime: "", percentage: 50, formula: "+" };
    const second = {
      basisClass: "FHWA3", targetClass: "FHWA4", startTime: "2026-09-23T04:00:00", endTime: "2026-09-23T04:45:00", percentage: 20, formula: "+",
    };
    const view = renderPanel({ sections, appliedEdits: [first] });
    expect(screen.getByRole("list", { name: "Applied edits" }).textContent).toBe("Moved 50% of FHWA1 into FHWA2.");

    view.rerender(
      <ClassEditingPanel sections={sections} onApply={vi.fn()} onUndo={vi.fn()} appliedEdits={[first, second]} readOnly={false} d={false} theme={theme} />,
    );
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Moved 50% of FHWA1 into FHWA2.",
      "Moved 20% of FHWA3 into FHWA4, from 9/23/2026 4:00 to 9/23/2026 4:45.",
    ]);

    // Move and Adjust edits share one list, in the order they were applied.
    const lowered = { basisClass: "FHWA2", targetClass: "", startTime: "", endTime: "", percentage: -50, formula: "adjust" };
    const raised = { ...lowered, basisClass: "FHWA5", startTime: "2026-09-23T04:45:00", percentage: 20 };
    view.rerender(
      <ClassEditingPanel sections={sections} onApply={vi.fn()} onUndo={vi.fn()} appliedEdits={[first, second, lowered, raised]} readOnly={false} d={false} theme={theme} />,
    );
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Moved 50% of FHWA1 into FHWA2.",
      "Moved 20% of FHWA3 into FHWA4, from 9/23/2026 4:00 to 9/23/2026 4:45.",
      "Lowered FHWA2 by 50%.",
      "Raised FHWA5 by 20%, from 9/23/2026 4:45 onward.",
    ]);

    view.rerender(
      <ClassEditingPanel sections={sections} onApply={vi.fn()} onUndo={vi.fn()} appliedEdits={[]} readOnly={false} d={false} theme={theme} />,
    );
    expect(screen.queryByRole("list", { name: "Applied edits" })).toBeNull();
  });

  it("cancels the draft edit and clears the preview when the panel closes", () => {
    const onDraftChange = vi.fn();
    const view = renderPanel({ onDraftChange });
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    pickClasses();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Class").value).toBe("");
    expect(screen.getByLabelText("Apply edits to").value).toBe("");
    expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ basisClass: "", targetClass: "" }));
    view.unmount();
    expect(onDraftChange).toHaveBeenLastCalledWith(null);
  });

  it("keeps the editing panel's end times at or after the chosen start", () => {
    const sections = [{
      sheetName: "NT",
      rows: ["06:00", "06:15", "06:30", "06:45"].map((time) => ({
        key: `2026-09-23T${time}:00`,
        dateTime: `9/23/2026 ${time.replace(/^0/, "")}`,
      })),
    }];
    renderPanel({ sections });
    pickClasses();
    const start = screen.getByLabelText("Time range start");
    const end = screen.getByLabelText("Time range end");
    const endOptions = () => Array.from(end.options).map((option) => option.textContent);

    fireEvent.change(end, { target: { value: "2026-09-23T06:15:00" } });
    fireEvent.change(start, { target: { value: "2026-09-23T06:30:00" } });
    expect(endOptions()).toEqual(["Latest time", "9/23/2026 6:30", "9/23/2026 6:45"]);
    expect(end.value).toBe("");

    fireEvent.change(end, { target: { value: "2026-09-23T06:45:00" } });
    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "5" } });
    expect(screen.getByText(/Applies from 9\/23\/2026 6:30 to 9\/23\/2026 6:45\./)).toBeTruthy();
  });

  it("disables Apply edits until both classes differ and the percentage is 0 to 100", () => {
    renderPanel();
    const apply = screen.getByRole("button", { name: "Apply edits" });
    expect(screen.getByRole("button", { name: "Undo edits" }).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "20" } });
    expect(apply.disabled).toBe(true);
    expect(screen.getByText("Pick the class to take counts from (−) and the class to add them to (+).")).toBeTruthy();
    pickClasses();
    expect(apply.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "150" } });
    expect(apply.disabled).toBe(true);
    expect(screen.getByText("The percentage must be from 0 to 100.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Apply edits to"), { target: { value: "FHWA3" } });
    expect(apply.disabled).toBe(true);
    expect(screen.getByText("Pick two different FHWA classes.")).toBeTruthy();
  });

  it("previews the draft edit in EDIT PANEL columns and shows only Algorithm Counts", () => {
    const counted = {
      ...location,
      source_intervals: [{ interval_start: "2026-10-15T06:30:00", class_counts: { NT: { FHWA2: 8, FHWA3: 31 } } }],
    };
    const draft = { basisClass: "FHWA3", targetClass: "FHWA2", startTime: "", endTime: "", percentage: "5" };
    const view = renderReport({ location: counted, previewEdit: draft });

    expect(screen.getByRole("columnheader", { name: "Algorithm Counts" }).colSpan).toBe(13);
    for (const label of ["Manual Counts", "Difference", "Percentage", "Action"]) {
      expect(screen.queryByRole("columnheader", { name: label })).toBeNull();
    }
    const editPanel = screen.getByRole("columnheader", { name: "Edit panel" });
    expect(editPanel.colSpan).toBe(3);
    expect(editPanel.textContent).toContain("5%");
    expect(screen.getByRole("columnheader", { name: "FHWA3 −" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "FHWA2 +" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Counts moved" })).toBeTruthy();
    expect(screen.getByText(/^Preview: EDIT PANEL shows the counts after the edit/)).toBeTruthy();

    const row = screen.getByText("10/15/2026 6:30").closest("tr");
    expect(row.cells.length).toBe(17);
    expect([row.cells[2].textContent, row.cells[3].textContent]).toEqual(["8", "31"]);
    // Each changed class reads as a sum: old count (muted, not struck out), the signed change, then the new count.
    const [basisCell, targetCell, movedCell] = Array.from(row.cells).slice(14);
    expect(basisCell.textContent).toBe("31−2=29");
    expect(basisCell.title).toBe("FHWA3: 31 −2 = 29");
    expect(within(basisCell).getByText("31").className).toContain("text-slate-400");
    expect(within(basisCell).getByText("−2").className).toContain("text-rose-600");
    expect(within(basisCell).getByText("29").className).toContain("font-bold");
    expect(targetCell.textContent).toBe("8+2=10");
    expect(targetCell.title).toBe("FHWA2: 8 +2 = 10");
    expect(within(targetCell).getByText("+2").className).toContain("text-emerald-600");
    expect(row.querySelector("s")).toBeNull();
    expect(movedCell.textContent).toBe("2");
    expect(row.className).not.toContain("bg-yellow-100");
    expect(screen.queryByLabelText("Use manual counts for 10/15/2026 6:30")).toBeNull();

    view.rerender(
      <AlgClassReport
        location={counted}
        decisions={{}}
        onDecide={vi.fn()}
        previewEdit={{ ...draft, startTime: "2026-10-15T06:45:00" }}
        d={false}
        theme={theme}
        border=""
      />,
    );
    // Only rows inside the chosen time range stay visible while previewing.
    expect(screen.queryByText("10/15/2026 6:30")).toBeNull();
    const inside = screen.getByText("10/15/2026 6:45").closest("tr");
    // Nothing moves out of an empty class, so the counts show plainly with no change.
    expect(Array.from(inside.cells).slice(14).map((cell) => cell.textContent)).toEqual(["0", "0", "0"]);

    view.rerender(
      <AlgClassReport
        location={counted}
        decisions={{}}
        onDecide={vi.fn()}
        previewEdit={{ ...draft, startTime: "2026-10-16T00:00:00" }}
        d={false}
        theme={theme}
        border=""
      />,
    );
    expect(screen.getByText("No class rows in the selected time range.")).toBeTruthy();

    view.rerender(
      <AlgClassReport location={counted} decisions={{}} onDecide={vi.fn()} previewEdit={null} d={false} theme={theme} border="" />,
    );
    expect(screen.queryByRole("columnheader", { name: "Edit panel" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Manual Counts" })).toBeTruthy();
    expect(screen.getByLabelText("Use manual counts for 10/15/2026 6:30")).toBeTruthy();
  });

  it("turns the other column groups off while previewing, lets them be shown, and restores them after", () => {
    const draft = { mode: "move", basisClass: "FHWA3", targetClass: "FHWA2", startTime: "", endTime: "", percentage: "5" };
    const report = (previewEdit) => (
      <AlgClassReport location={location} decisions={{}} onDecide={vi.fn()} previewEdit={previewEdit} d={false} theme={theme} border="" />
    );
    const eye = (label) => screen.getByRole("button", { name: `${label} columns` });
    const shown = () => ["Algorithm Counts", "Manual Counts", "Difference", "Percentage"].filter((label) => {
      const header = Boolean(screen.queryByRole("columnheader", { name: label }));
      expect(eye(label).getAttribute("aria-pressed")).toBe(String(header));
      return header;
    });
    const view = render(report(null));
    // The normal choice (Percentage and Algorithm Counts hidden) is left alone by editing.
    fireEvent.click(eye("Percentage"));
    fireEvent.click(eye("Algorithm Counts"));
    expect(shown()).toEqual(["Manual Counts", "Difference"]);

    view.rerender(report(draft));
    expect(shown()).toEqual(["Algorithm Counts"]);
    expect(screen.getByLabelText("Manual Counts FHWA from").disabled).toBe(true);
    fireEvent.click(eye("Manual Counts"));
    fireEvent.click(eye("Percentage"));
    expect(shown()).toEqual(["Algorithm Counts", "Manual Counts", "Percentage"]);
    expect(screen.getByRole("columnheader", { name: "Edit panel" })).toBeTruthy();
    expect(screen.getByLabelText("Manual Counts FHWA from").disabled).toBe(false);
    const row = screen.getByText("10/15/2026 6:30").closest("tr");
    expect(row.cells.length).toBe(1 + 13 * 3 + 3);
    expect(row.cells[15].textContent).toBe("9");

    view.rerender(report(null));
    expect(shown()).toEqual(["Manual Counts", "Difference"]);
    fireEvent.click(screen.getByRole("button", { name: "Reset columns" }));
    expect(shown()).toHaveLength(4);
    view.rerender(report(draft));
    expect(shown()).toEqual(["Algorithm Counts"]);
  });

  it("shows only rows with a non-zero count in the columns shown", () => {
    const counted = {
      ...location,
      source_intervals: [
        { interval_start: "2026-10-15T06:30:00", class_counts: { NT: { FHWA2: 8 } } },
        { interval_start: "2026-10-15T06:45:00", class_counts: { NT: { FHWA5: 1 } } },
      ],
      class_sheets: [{ ...location.class_sheets[0], intervals: ["2026-10-15T06:30", "2026-10-15T06:45", "2026-10-15T07:00"] }],
    };
    const times = () => ["6:30", "6:45", "7:00"].filter((time) => screen.queryByText(`10/15/2026 ${time}`));
    const view = renderReport({ location: counted });
    expect(times()).toEqual(["6:30", "6:45", "7:00"]);
    fireEvent.click(screen.getByLabelText("Show non-zero counts only"));
    expect(times()).toEqual(["6:30", "6:45"]);

    // Only the visible classes count: FHWA5 alone leaves the row with 5s, and the manual 9 is in FHWA2.
    for (const group of ["Algorithm Counts", "Manual Counts"]) {
      fireEvent.change(screen.getByLabelText(`${group} FHWA from`), { target: { value: "5" } });
      fireEvent.change(screen.getByLabelText(`${group} FHWA to`), { target: { value: "6" } });
    }
    expect(times()).toEqual(["6:45"]);

    // While previewing, the EDIT PANEL's classes are shown too.
    const draft = { mode: "move", basisClass: "FHWA2", targetClass: "FHWA3", startTime: "", endTime: "", percentage: "50" };
    const rerender = (previewEdit) => view.rerender(
      <AlgClassReport location={counted} decisions={{}} onDecide={vi.fn()} previewEdit={previewEdit} d={false} theme={theme} border="" />,
    );
    rerender(draft);
    expect(times()).toEqual(["6:30", "6:45"]);
    rerender({ ...draft, startTime: "2026-10-15T07:00:00" });
    expect(screen.getByText("No class rows with non-zero counts in the selected time range.")).toBeTruthy();
  });

  it("previews an Adjust draft in two EDIT PANEL columns: the class and its signed change", () => {
    const counted = {
      ...location,
      source_intervals: [{ interval_start: "2026-10-15T06:30:00", class_counts: { NT: { FHWA2: 8, FHWA3: 31 } } }],
    };
    renderReport({
      location: counted,
      previewEdit: { mode: "adjust", basisClass: "FHWA3", targetClass: "", startTime: "", endTime: "", percentage: "-50" },
    });

    const editPanel = screen.getByRole("columnheader", { name: "Edit panel" });
    expect(editPanel.colSpan).toBe(2);
    expect(editPanel.textContent).toContain("−50%");
    // FHWA3 heads both its Algorithm Counts column and the EDIT PANEL column, which has no − or + mark.
    const classHeaders = screen.getAllByRole("columnheader", { name: "FHWA3" });
    expect(classHeaders).toHaveLength(2);
    expect(classHeaders[1].title).toMatch(/^FHWA3 after the edit/);
    expect(screen.getByRole("columnheader", { name: "Counts changed" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Counts moved" })).toBeNull();

    const row = screen.getByText("10/15/2026 6:30").closest("tr");
    expect(row.cells.length).toBe(16);
    const [classCell, changedCell] = Array.from(row.cells).slice(14);
    // 50% of 31 is 15.5, which rounds to 16 removed.
    expect(classCell.textContent).toBe("31−16=15");
    expect(classCell.title).toBe("FHWA3: 31 −16 = 15");
    expect(changedCell.textContent).toBe("−16");
  });

  it("previews a half-picked draft with a blank class and no counts moved", () => {
    renderReport({ previewEdit: { basisClass: "FHWA2", targetClass: "", startTime: "", endTime: "", percentage: "" } });
    expect(screen.getByRole("columnheader", { name: "Edit panel" }).textContent).toContain("—%");
    expect(screen.getByRole("columnheader", { name: "--- +" })).toBeTruthy();
    const row = screen.getByText("10/15/2026 6:30").closest("tr");
    expect(Array.from(row.cells).slice(14).map((cell) => cell.textContent)).toEqual(["8", "", ""]);
  });

  it("updates Algorithm Counts and highlights the edited FHWA columns", () => {
    const editedLocation = applyAlgClassPercentageEdit({
      ...location,
      source_intervals: [{
        interval_start: "2026-10-15T06:30:00",
        class_counts: { NT: { FHWA2: 8, FHWA3: 31 } },
      }],
    }, {
      basisClass: "FHWA3",
      targetClass: "FHWA2",
      percentage: 5,
      formula: "+",
    });
    renderReport({ location: editedLocation });

    const cells = screen.getByText("10/15/2026 6:30").closest("tr").cells;
    expect(cells[2].textContent).toBe("10");
    expect(cells[3].textContent).toBe("29");
    expect(cells[28].textContent).toBe("-1");
    expect(cells[41].textContent).toBe("-11%");
    expect(screen.getByTitle("Algorithm Counts FHWA2").className).toContain("bg-yellow-200");
    expect(cells[2].className).toContain("bg-yellow-200");
    expect(cells[3].className).toContain("bg-yellow-200");
  });

  it("highlights only the cells in each edit's time range, adding to earlier edits", () => {
    const times = ["06:30", "06:45", "07:00", "07:15"].map((time) => `2026-10-15T${time}:00`);
    const base = {
      ...location,
      source_intervals: times.map((interval_start) => ({ interval_start, class_counts: { NT: { FHWA2: 8, FHWA3: 30 } } })),
      class_sheets: [{ ...location.class_sheets[0], intervals: times, manualCounts: {} }],
    };
    const move = { basisClass: "FHWA3", targetClass: "FHWA2", percentage: 50, formula: "+", startTime: times[0], endTime: times[1] };
    const adjust = { basisClass: "FHWA5", targetClass: "", percentage: 20, formula: "adjust", startTime: times[3], endTime: times[3] };
    // The FHWA numbers highlighted on each row's Algorithm Counts (cell 1 is FHWA1).
    const highlighted = () => ["6:30", "6:45", "7:00", "7:15"].map((time) => (
      Array.from(screen.getByText(`10/15/2026 ${time}`).closest("tr").cells)
        .flatMap((cell, index) => (cell.className.includes("bg-yellow-200") ? [index] : []))
    ));
    const header = (classKey) => screen.getByTitle(`Algorithm Counts ${classKey}`).className.includes("bg-yellow-200");
    const report = (edits) => (
      <AlgClassReport
        location={edits.reduce(applyAlgClassPercentageEdit, base)}
        decisions={{}}
        onDecide={vi.fn()}
        d={false}
        theme={theme}
        border=""
      />
    );
    const view = render(report([move]));
    expect(highlighted()).toEqual([[2, 3], [2, 3], [], []]);
    expect([header("FHWA2"), header("FHWA3"), header("FHWA5")]).toEqual([true, true, false]);

    view.rerender(report([move, adjust]));
    expect(highlighted()).toEqual([[2, 3], [2, 3], [], [5]]);
    expect(header("FHWA5")).toBe(true);

    // Undoing the last edit keeps the first one highlighted.
    view.rerender(report([move]));
    expect(highlighted()).toEqual([[2, 3], [2, 3], [], []]);
    expect(header("FHWA5")).toBe(false);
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
    expect(cells[41].textContent).toBe("11%");
    expect(screen.getByTitle("Difference 1 · Percentage 11%").textContent).toBe("9");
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
    expect(cells[41].textContent).toBe("-33%");
    expect(cells[29].textContent).toBe("");
    expect(cells[42].textContent).toBe("");
    const emptyCells = screen.getByText("10/15/2026 6:45").closest("tr").cells;
    expect(Array.from(emptyCells).slice(27, 53).every((cell) => cell.textContent === "")).toBe(true);
  });

  it.each([
    ["accepted", "9", "0", "0%"],
    ["rejected", "8", "1", "11%"],
  ])("compares Difference and Percentage with the shown Algorithm count after a row is %s", (decision, algorithm, difference, percentage) => {
    renderReport({ decisions: { "006|NT|2026-10-15T06:30:00": decision } });
    const cells = screen.getByText("10/15/2026 6:30").closest("tr").cells;
    expect(cells[2].textContent).toBe(algorithm);
    expect(cells[28].textContent).toBe(difference);
    expect(cells[41].textContent).toBe(percentage);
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
