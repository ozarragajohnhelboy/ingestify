// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BtFlowMapToolbar } from "@/components/BtFlowMapToolbar.jsx";
import { BT_FLOW_GRID_VIEW_ENABLED } from "@/lib/featureFlags.js";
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

describe("BtFlowMapToolbar edit connections", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows Save, Cancel, Remove, and Reset in a menu under Edit Connections", () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const onRemove = vi.fn();
    const onReset = vi.fn();
    render(
      <BtFlowMapToolbar
        theme={theme}
        d={false}
        viewMode="legs"
        connectionEditMode
        connectionSelected
        connectionDirty
        canResetConnections
        onSaveConnections={onSave}
        onCancelConnections={onCancel}
        onRemoveConnection={onRemove}
        onResetConnections={onReset}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: /map tools/i });
    expect(toolbar.textContent).not.toMatch(/Reset to auto/);
    expect(screen.getByRole("menu", { name: /edit diagram connections/i }).textContent).toMatch(
      /click a dashed line to select both locations/i,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /^save$/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^cancel$/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^remove$/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /reset to auto/i }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("toggles Edit Connections from the toolbar", () => {
    const onToggle = vi.fn();
    render(
      <BtFlowMapToolbar
        theme={theme}
        d={false}
        viewMode="legs"
        onConnectionEditModeChange={onToggle}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /edit connections/i }));
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("hides Edit Connections on the main map", () => {
    render(
      <BtFlowMapToolbar
        theme={theme}
        d={false}
        viewMode="map"
        connectionEditMode
      />,
    );
    expect(screen.queryByRole("button", { name: /edit connections/i })).toBeNull();
    expect(screen.queryByRole("menu", { name: /edit diagram connections/i })).toBeNull();
  });
});

describe("BtFlowMapToolbar Grid view flag", () => {
  afterEach(() => {
    cleanup();
  });

  it("hides the Grid view button while the flag is off", () => {
    render(
      <BtFlowMapToolbar
        theme={theme}
        d={false}
        viewMode="map"
      />,
    );
    if (BT_FLOW_GRID_VIEW_ENABLED) {
      expect(screen.getByRole("button", { name: /grid view/i })).toBeTruthy();
      return;
    }
    expect(screen.queryByRole("button", { name: /grid view/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /view whole map/i })).toBeNull();
    expect(screen.getByRole("button", { name: /global view/i })).toBeTruthy();
  });
});
