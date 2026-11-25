// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModifiedReportButton } from "../src/components/AlgAllFlowButton.jsx";
import { ModifiedReportTable } from "../src/components/TrjAnalytics.jsx";

vi.mock("../src/components/TrjAnalytics.jsx", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, default: () => null };
});

afterEach(cleanup);

describe("ModifiedReportButton", () => {
  it("shows the Modification Report label and tooltip", () => {
    render(<ModifiedReportButton />);

    const button = screen.getByRole("button", { name: "Modification Report" });
    expect(button.getAttribute("title")).toBe("Open Modification Report");
  });

  it("opens the report and closes it with Escape", () => {
    render(<ModifiedReportButton />);

    fireEvent.click(screen.getByRole("button", { name: "Modification Report" }));
    expect(screen.getByRole("dialog", { name: "Modification Report" })).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Modification Report" })).toBeNull();
  });
});

describe("ModifiedReportTable", () => {
  const group = {
    locationId: "101",
    columns: [
      { label: "9:00 AM", ts: "2026-11-25T09:00:00" },
      { label: "9:15 AM", ts: "2026-11-25T09:15:00" },
    ],
    countsByClass: { FHWA1: [100, 200] },
    modifiedCountsByClass: { FHWA1: [107, 200] },
  };

  it("shows algorithm counts, differences, and filters unchanged rows", () => {
    const { rerender } = render(
      <ModifiedReportTable group={group} classKeys={["FHWA1"]} changeOnly={false} />,
    );

    expect(screen.getByRole("columnheader", { name: "Algorithm Counts" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Difference" })).toBeTruthy();
    expect(screen.getByTitle("Original count").textContent).toBe("100");
    expect(screen.getByTitle("Modified count").textContent).toBe("107");
    expect(screen.getByLabelText("FHWA1 difference: 7").textContent).toBe("+7");
    expect(screen.getByLabelText("FHWA1 difference: 0").textContent).toBe("");

    rerender(<ModifiedReportTable group={group} classKeys={["FHWA1"]} changeOnly />);
    expect(screen.getByText("9:00 AM")).toBeTruthy();
    expect(screen.queryByText("9:15 AM")).toBeNull();
  });
});
