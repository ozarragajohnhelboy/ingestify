// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AllFlowEditTabPage } from "@/components/AllFlowEditTabPage.jsx";
import { leaveAllFlowEditTab, readAllFlowEditTabContext } from "@/lib/allFlowEditTab.js";

vi.mock("@/lib/allFlowEditTab.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    leaveAllFlowEditTab: vi.fn(() => Promise.resolve("home")),
    readAllFlowEditTabContext: vi.fn(() => ({
      token: "ed-1",
      projectId: "26-120066",
      atrStudy: false,
    })),
  };
});

describe("AllFlowEditTabPage", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(leaveAllFlowEditTab).mockClear();
  });

  it("Close tab leaves to All Flow for that project while the host is missing", () => {
    render(<AllFlowEditTabPage token="ed-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Close tab" }));
    expect(leaveAllFlowEditTab).toHaveBeenCalledWith("ed-1", {
      projectId: "26-120066",
      atrStudy: false,
    });

    cleanup();
    vi.mocked(readAllFlowEditTabContext).mockReturnValue({
      token: "ed-2",
      projectId: "26-770145",
      atrStudy: true,
    });
    render(<AllFlowEditTabPage token="ed-2" />);
    fireEvent.click(screen.getByRole("button", { name: "Close tab" }));
    expect(leaveAllFlowEditTab).toHaveBeenCalledWith("ed-2", {
      projectId: "26-770145",
      atrStudy: true,
    });
  });
});
