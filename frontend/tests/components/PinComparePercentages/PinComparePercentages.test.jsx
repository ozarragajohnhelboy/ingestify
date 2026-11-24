// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PinComparePercentages } from "@/components/PinComparePercentages.jsx";

function partner(partnerId, partnerLabel, bound, text) {
  return {
    partnerId,
    partnerLabel,
    direction: "h",
    axisLabel: "W↔E",
    badges: [
      {
        id: `${partnerId}-${bound}`,
        aPinId: "pin-001",
        bPinId: partnerId,
        boundLabel: bound,
        cmp: { text, tone: "near" },
      },
    ],
  };
}

describe("PinComparePercentages", () => {
  afterEach(() => cleanup());

  it("collapses Compare with Loc for a TMC neighbor and keeps the list scrollable", () => {
    render(
      <PinComparePercentages
        pinId="pin-001"
        pinLabel="001"
        comparisonGroups={[partner("pin-014", "014", "EB", "5% | +12 | -5%")]}
      />,
    );
    const toggle = screen.getByRole("button", { name: /compare with loc 014/i });
    expect(screen.getByTestId("traffic-flow-compare-list").className).toMatch(/overflow-y-auto/);
    expect(screen.getByText("5% | +12 | -5%")).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByTestId("traffic-flow-compare-list")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText("EB")).toBeTruthy();
  });

  it("lists each connected loc when a pin has more than one partner", () => {
    render(
      <PinComparePercentages
        pinId="pin-a001"
        pinLabel="a001"
        comparisonGroups={[
          partner("pin-a002", "a002", "NB", "2% | +4 | -2%"),
          partner("pin-003", "003", "EB", "8% | -10 | 9%"),
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: /compare \(2 partners\)/i })).toBeTruthy();
    expect(screen.getByText(/loc a002/i)).toBeTruthy();
    expect(screen.getByText(/loc 003/i)).toBeTruthy();
    expect(screen.getByText("2% | +4 | -2%")).toBeTruthy();
    expect(screen.getByText("8% | -10 | 9%")).toBeTruthy();
  });
});
