// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ApproachSummaryTable } from "@/components/ApproachSummaryTable.jsx";

const FROM = 7 * 60;
const TO = 7 * 60;

function mockFile(seriesByMv) {
  const movements = Object.keys(seriesByMv);
  return {
    file_name: "Cars-001.csv",
    movements,
    intervals: ["01/01/2024 07:00"],
    series: Object.fromEntries(
      movements.map((mv) => [mv, { values: [seriesByMv[mv]] }]),
    ),
  };
}

describe("ApproachSummaryTable figure bound toggle", () => {
  afterEach(() => {
    cleanup();
  });

  it("clears the bound on a second click so arrows can hide", () => {
    const onBoundSelect = vi.fn();
    const file = mockFile({
      NT: 12, NL: 4, NR: 3, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    render(
      <ApproachSummaryTable
        file={file}
        fromMin={FROM}
        toMin={TO}
        d={false}
        onBoundSelect={onBoundSelect}
        showFigureLegend
      />,
    );
    const nb = screen.getByRole("button", { name: "NB" });
    fireEvent.click(nb);
    expect(onBoundSelect).toHaveBeenLastCalledWith("north", "NB");
    fireEvent.click(nb);
    expect(onBoundSelect).toHaveBeenLastCalledWith(null, null);
  });

  it("adds an All bound that reveals every approach and toggles off", () => {
    const onBoundSelect = vi.fn();
    const file = mockFile({
      NT: 12, NL: 4, NR: 3, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    render(
      <ApproachSummaryTable
        file={file}
        fromMin={FROM}
        toMin={TO}
        d={false}
        onBoundSelect={onBoundSelect}
        showFigureLegend
      />,
    );
    const all = screen.getByRole("button", { name: "All" });
    fireEvent.click(all);
    expect(onBoundSelect).toHaveBeenLastCalledWith("all", "ALL");
    const allLegend = screen.getByTestId("figure-legend-turns");
    expect(allLegend.className).toMatch(/grid-cols-2/);
    expect(allLegend.textContent).toMatch(/Left Turn/);
    expect(allLegend.textContent).toMatch(/Through/);
    fireEvent.click(all);
    expect(onBoundSelect).toHaveBeenLastCalledWith(null, null);
  });

  it("puts All bound tables two per row on more than one loc set", () => {
    const onBoundSelect = vi.fn();
    const fourWay = mockFile({
      NT: 12, NL: 4, NR: 3, NU: 0,
      ST: 8, SL: 1, SR: 2, SU: 0,
      ET: 5, EL: 1, ER: 1, EU: 0,
      WT: 6, WL: 2, WR: 1, WU: 0,
    });
    const northSouth = mockFile({
      NT: 20, NL: 2, NR: 1,
      ST: 15, SL: 3, SR: 2,
    });
    const { rerender } = render(
      <ApproachSummaryTable
        file={fourWay}
        fromMin={FROM}
        toMin={TO}
        d={false}
        onBoundSelect={onBoundSelect}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    const fourWayGrid = screen.getByTestId("bound-all-tables");
    expect(fourWayGrid.className).toMatch(/grid-cols-2/);
    expect(fourWayGrid.querySelectorAll("table")).toHaveLength(4);

    rerender(
      <ApproachSummaryTable
        file={northSouth}
        fromMin={FROM}
        toMin={TO}
        d={false}
        onBoundSelect={onBoundSelect}
      />,
    );
    const nsGrid = screen.getByTestId("bound-all-tables");
    expect(nsGrid.className).toMatch(/grid-cols-2/);
    expect(nsGrid.querySelectorAll("table")).toHaveLength(2);
  });

  it("tells the user to click a bound on first open, on more than one loc set", () => {
    const fileA = mockFile({
      NT: 12, NL: 4, NR: 3, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
    });
    const fileB = mockFile({
      ST: 9, SL: 2, SR: 1, SU: 0,
      NT: 1, NL: 1, NR: 1, NU: 0,
    });
    const { rerender } = render(
      <ApproachSummaryTable
        file={fileA}
        fromMin={FROM}
        toMin={TO}
        d={false}
        onBoundSelect={vi.fn()}
        showFigureLegend
      />,
    );
    expect(screen.getByTestId("bound-select-hint").textContent).toMatch(/Click the bound buttons to view the traffic flow count data/);
    fireEvent.click(screen.getByRole("button", { name: "NB" }));
    expect(screen.queryByTestId("bound-select-hint")).toBeNull();

    rerender(
      <ApproachSummaryTable
        file={fileB}
        fromMin={FROM}
        toMin={TO}
        d={false}
        onBoundSelect={vi.fn()}
        showFigureLegend
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "SB" }));
    fireEvent.click(screen.getByRole("button", { name: "SB" }));
    expect(screen.getByTestId("bound-select-hint").textContent).toMatch(/bound buttons/i);
  });

  it("puts figure-legend turns two per row on more than one loc set", () => {
    const fileA = mockFile({
      NT: 12, NL: 4, NR: 3, NU: 0,
      ST: 0, SL: 0, SR: 0, SU: 0,
      ET: 0, EL: 0, ER: 0, EU: 0,
      WT: 0, WL: 0, WR: 0, WU: 0,
    });
    const fileB = mockFile({
      ST: 9, SL: 2, SR: 1, SU: 0,
      NT: 1, NL: 1, NR: 1, NU: 0,
    });
    const { rerender } = render(
      <ApproachSummaryTable
        file={fileA}
        fromMin={FROM}
        toMin={TO}
        d={false}
        onBoundSelect={vi.fn()}
        showFigureLegend
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "NB" }));
    const northLegend = screen.getByTestId("figure-legend-turns");
    expect(northLegend.className).toMatch(/grid-cols-2/);
    expect(northLegend.querySelectorAll("li")).toHaveLength(4);

    rerender(
      <ApproachSummaryTable
        file={fileB}
        fromMin={FROM}
        toMin={TO}
        d={false}
        onBoundSelect={vi.fn()}
        showFigureLegend
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "SB" }));
    const southLegend = screen.getByTestId("figure-legend-turns");
    expect(southLegend.className).toMatch(/grid-cols-2/);
    expect(southLegend.querySelectorAll("li")).toHaveLength(4);
  });
});
