// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AllFlowVehicleClassAlert } from "@/components/AllFlowVehicleClassAlert.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

describe("AllFlowVehicleClassAlert", () => {
  const theme = getUploadTheme(false);
  const alert = {
    summary: "Some files use an unknown or misspelled vehicle class.",
    categories: [{ name: "Unknown vehicle class", items: ["Loc 001: Biks (expected Bikes)"] }],
    technical: "Expected Bikes",
  };

  it("renders nothing when alert is null", () => {
    const { container } = render(
      <AllFlowVehicleClassAlert alert={null} theme={theme} d={false} onDismiss={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders the warning and dismisses on button click", () => {
    const onDismiss = vi.fn();
    render(
      <AllFlowVehicleClassAlert alert={alert} theme={theme} d={false} onDismiss={onDismiss} />,
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText(/unknown or misspelled vehicle class/i)).toBeTruthy();
    expect(screen.getByText(/Loc 001: Biks/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /dismiss vehicle class warning/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
