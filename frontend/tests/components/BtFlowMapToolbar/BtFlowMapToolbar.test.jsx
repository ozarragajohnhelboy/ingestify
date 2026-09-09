// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BtFlowMapToolbar } from "@/components/BtFlowMapToolbar.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

const theme = getUploadTheme(false);

describe("BtFlowMapToolbar clear selected pins", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows Clear selected pins on the main map after Iterate pins are selected", () => {
    const onClear = vi.fn();
    render(
      <BtFlowMapToolbar
        theme={theme}
        d={false}
        viewMode="map"
        iterateMode
        selectedCount={2}
        onClearSelectedPins={onClear}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /clear selected pins/i }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("hides Clear selected pins when no pins are selected", () => {
    render(
      <BtFlowMapToolbar
        theme={theme}
        d={false}
        viewMode="map"
        iterateMode
        selectedCount={0}
      />,
    );
    expect(screen.queryByRole("button", { name: /clear selected pins/i })).toBeNull();
  });

  it("does not show Clear selected pins in Grid view", () => {
    render(
      <BtFlowMapToolbar
        theme={theme}
        d={false}
        viewMode="legs"
        iterateMode
        selectedCount={3}
        onClearSelectedPins={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: /clear selected pins/i })).toBeNull();
  });
});
