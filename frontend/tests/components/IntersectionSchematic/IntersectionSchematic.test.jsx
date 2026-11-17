// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { IntersectionSchematic } from "@/components/IntersectionSchematic.jsx";

afterEach(cleanup);

function renderAtr({ axis, northApproach = null, onSetNorthApproach = vi.fn(), slotValues = {} }) {
  render(
    <IntersectionSchematic
      locCode="a001"
      sides={axis === "ew" ? ["east", "west"] : ["north", "south"]}
      throughAxis={axis}
      slotValues={slotValues}
      northApproach={northApproach}
      onSetNorthApproach={onSetNorthApproach}
      d={false}
    />,
  );
  return onSetNorthApproach;
}

function pickLetter(onLeg, letter) {
  fireEvent.click(screen.getByLabelText(new RegExp(`^${onLeg} — click to set`)));
  fireEvent.click(screen.getByLabelText(`Set this leg to ${letter}`));
}

describe("IntersectionSchematic slot editing", () => {
  const slotValues = { NL: "798", NT: "401", EL: "572", ET: "557", ST: "430", SL: "435", WT: "539", WL: "946" };

  function renderSlots(props = {}) {
    const onSlotCommit = vi.fn();
    render(
      <IntersectionSchematic
        locCode="001"
        sides={["north", "south", "east", "west"]}
        layer="slots"
        slotValues={slotValues}
        onSlotCommit={onSlotCommit}
        d={false}
        {...props}
      />,
    );
    return onSlotCommit;
  }

  it("keeps the chips as plain numbers without a commit handler", () => {
    renderSlots({ onSlotCommit: null });
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  });

  it("commits a typed total for the slot, and ignores a blur with no change", () => {
    const onCommit = renderSlots();
    const box = screen.getByLabelText("Edit NL in");
    fireEvent.focus(box);
    fireEvent.blur(box);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "900" } });
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenCalledWith("NL", "900");
  });

  it("drops the draft on Escape", () => {
    const onCommit = renderSlots();
    const box = screen.getByLabelText("Edit NT out");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "1" } });
    fireEvent.keyDown(box, { key: "Escape" });
    fireEvent.blur(box);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("writes to the slot that holds the count after North is relabeled", () => {
    // East is labeled North, so the chip drawn at EL shows the original NL count.
    const onCommit = renderSlots({ northApproach: "east" });
    const box = screen.getByLabelText("Edit EL in");
    expect(box.value).toBe("798");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "801" } });
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenCalledWith("NL", "801");
  });

  it("leaves a null or empty chip read only", () => {
    renderSlots({ slotValues: { NL: "null", NT: "" } });
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  });
});

describe("IntersectionSchematic ATR leg letters", () => {
  it("shows only N/E/S/W choices when a compass picker is open, on two loc sets", () => {
    renderAtr({ axis: "ns" });
    fireEvent.click(screen.getByLabelText(/^N — click to set/));
    expect(screen.getByLabelText("Set this leg to N")).toBeTruthy();
    expect(screen.getByLabelText("Set this leg to W")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^N — click to set/ })).toBeNull();
    cleanup();
    render(
      <IntersectionSchematic
        locCode="001"
        sides={["north", "south", "east", "west"]}
        onSetNorthApproach={() => {}}
        d={false}
      />,
    );
    fireEvent.click(screen.getByLabelText(/^W — click to set/));
    expect(screen.getByLabelText("Set this leg to E")).toBeTruthy();
    expect(screen.getByLabelText("Set this leg to S")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^W — click to set/ })).toBeNull();
  });

  it("lets a north–south ATR leg be relabeled like a TMC leg, and the other end follows", () => {
    const onSet = renderAtr({ axis: "ns" });
    pickLetter("N", "W");
    // North arm becomes W, so east is the physical approach labeled North.
    expect(onSet).toHaveBeenCalledWith("east");
  });

  it("lets an east–west ATR leg become North or South on another project", () => {
    const onSet = renderAtr({ axis: "ew" });
    pickLetter("W", "N");
    expect(onSet).toHaveBeenCalledWith("west");
    cleanup();
    const onSetSouth = renderAtr({ axis: "ew" });
    pickLetter("W", "S");
    expect(onSetSouth).toHaveBeenCalledWith("east");
  });

  it("shows the relabeled letters on both ATR ends", () => {
    renderAtr({ axis: "ew", northApproach: "west" });
    expect(screen.getByLabelText(/^N — click to set/)).toBeTruthy();
    expect(screen.getByLabelText(/^S — click to set/)).toBeTruthy();
  });

  it("moves the report's N/S volumes onto the relabeled east–west ends", () => {
    // Report is north–south. The drawn road is east–west with West labeled North.
    const { container } = render(
      <IntersectionSchematic
        locCode="a001"
        sides={["east", "west"]}
        throughAxis="ew"
        slotValues={{ NL: "11", NT: "22", SL: "33", ST: "44", WL: "0", WT: "0", EL: "0", ET: "0" }}
        northApproach="west"
        onSetNorthApproach={() => {}}
        d={false}
      />,
    );
    const shown = [...container.querySelectorAll("text")].map((node) => node.textContent);
    for (const value of ["11", "22", "33", "44"]) expect(shown).toContain(value);
  });
});
