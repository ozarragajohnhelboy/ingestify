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
    fireEvent.click(all);
    expect(onBoundSelect).toHaveBeenLastCalledWith(null, null);
  });
});
