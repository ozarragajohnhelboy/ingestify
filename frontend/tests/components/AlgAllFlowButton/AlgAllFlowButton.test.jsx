// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AlgAllFlowButton } from "@/components/AlgAllFlowButton.jsx";

const openBtFlowCompareStandaloneTab = vi.fn();

vi.mock("@/lib/btFlowCompareLaunch.js", () => ({
  openBtFlowCompareStandaloneTab: (...args) => openBtFlowCompareStandaloneTab(...args),
}));

describe("AlgAllFlowButton", () => {
  afterEach(() => {
    cleanup();
    openBtFlowCompareStandaloneTab.mockReset();
  });

  it("opens All Flow as an ATR study for the TRJ project", () => {
    render(<AlgAllFlowButton projectId=" 26-770145 " ready d={false} />);
    fireEvent.click(screen.getByRole("button", { name: "All Flow" }));
    expect(openBtFlowCompareStandaloneTab).toHaveBeenCalledWith({
      projectId: "26-770145",
      atrStudy: true,
    });
  });

  it("stays off until an ALG report is finished", () => {
    render(<AlgAllFlowButton projectId="26-770145" ready={false} d={false} />);
    const button = screen.getByRole("button", { name: "All Flow" });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(openBtFlowCompareStandaloneTab).not.toHaveBeenCalled();
  });

  it("stays off without a project ID", () => {
    render(<AlgAllFlowButton projectId="" ready d={false} />);
    expect(screen.getByRole("button", { name: "All Flow" }).disabled).toBe(true);
  });
});
