// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import AlgVolumeEditPanel from "../../../src/components/AlgVolumeEditPanel.jsx";
import { getUploadTheme } from "../../../src/lib/uploadTheme.js";

afterEach(cleanup);

const intervals = [0, 15].map((minute) => ({
  interval_start: `2026-10-14T07:${String(minute).padStart(2, "0")}:00`,
  movement_counts: { NT: 31, ST: 9 },
}));

function mount(props = {}) {
  const handlers = { onApply: vi.fn(), onUndo: vi.fn(), onDraftChange: vi.fn() };
  render(
    <AlgVolumeEditPanel
      intervals={intervals}
      movements={["NT", "ST"]}
      d
      theme={getUploadTheme(true)}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

function fillMove(percentage = "50") {
  fireEvent.change(screen.getByLabelText("Direction"), { target: { value: "NT" } });
  fireEvent.change(screen.getByLabelText("Apply edits to"), { target: { value: "ST" } });
  fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: percentage } });
}

it("applies a Move edit and clears the draft so the table preview ends", () => {
  const { onApply, onDraftChange } = mount();
  fillMove();
  expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "move", direction: "NT", target: "ST", percentage: "50" }));
  expect(screen.getByText(/NT 62 → 30 · ST 18 → 50/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Apply edits" }));
  expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ mode: "move", direction: "NT", target: "ST", percentage: 50 }));
  expect(screen.getByLabelText("Direction").value).toBe("");
  expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ direction: "", target: "" }));
});

it("limits the end time to the start time onward and sends the time range", () => {
  const { onApply } = mount();
  fireEvent.change(screen.getByLabelText("Time range start"), { target: { value: "2026-10-14T07:15" } });
  const endOptions = [...screen.getByLabelText("Time range end").options].map((option) => option.value);
  expect(endOptions).toEqual(["", "2026-10-14T07:15"]);
  fillMove();
  fireEvent.click(screen.getByRole("button", { name: "Apply edits" }));
  expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ startTime: "2026-10-14T07:15", endTime: "" }));
});

it("Adjust raises or lowers one direction and hides Apply edits to", () => {
  const { onApply } = mount();
  fireEvent.click(screen.getByRole("button", { name: "Adjust" }));
  expect(screen.queryByLabelText("Apply edits to")).toBeNull();
  fireEvent.change(screen.getByLabelText("Direction"), { target: { value: "ST" } });
  fireEvent.change(screen.getByLabelText("Percentage"), { target: { value: "-50" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply edits" }));
  expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ mode: "adjust", direction: "ST", target: null, percentage: -50 }));
});

it("blocks invalid percentages and lists and undoes applied edits", () => {
  const { onUndo } = mount({ appliedEdits: [{ mode: "move", direction: "NT", target: "ST", percentage: 10 }] });
  expect(screen.getByText("Moved 10% of NT into ST.")).toBeTruthy();
  fillMove("101");
  expect(screen.getByRole("button", { name: "Apply edits" }).disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toMatch(/0 to 100/);
  fireEvent.click(screen.getByRole("button", { name: "Undo edits" }));
  expect(onUndo).toHaveBeenCalled();
});

it("clears the table preview when the panel closes", () => {
  const { onDraftChange } = mount();
  cleanup();
  expect(onDraftChange).toHaveBeenLastCalledWith(null);
});
