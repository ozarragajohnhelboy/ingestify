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

describe("IntersectionSchematic ATR leg letters", () => {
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
