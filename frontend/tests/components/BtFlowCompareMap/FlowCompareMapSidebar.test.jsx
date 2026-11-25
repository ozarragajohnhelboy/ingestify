// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@react-google-maps/api", () => ({
  GoogleMap: () => null,
  Marker: () => null,
  useJsApiLoader: () => ({ isLoaded: false, loadError: null }),
}));

vi.stubGlobal("ResizeObserver", class {
  observe() {}
  disconnect() {}
});

const { FlowCompareMapSidebar } = await import("@/components/BtFlowCompareMap.jsx");

const theme = getUploadTheme(false);

function renderSidebar(props = {}) {
  return render(
    <FlowCompareMapSidebar
      theme={theme}
      d={false}
      sidebarFilters={<p>Time Period</p>}
      {...props}
    />,
  );
}

describe("FlowCompareMapSidebar", () => {
  afterEach(() => cleanup());

  it("shrinks the left tools panel and keeps the expand arrow visible", () => {
    renderSidebar();
    const panel = screen.getByRole("region", { name: "Tools" });
    expect(panel).toBeTruthy();
    expect(panel.className).toMatch(/\bz-20\b/);
    expect(panel.className).not.toMatch(/overflow-x-hidden/);
    expect(screen.getByText("Time Period")).toBeTruthy();
    const shrink = screen.getByRole("button", { name: "Shrink tools panel" });
    expect(shrink.className).toMatch(/opacity-0/);
    expect(shrink.className).toMatch(/group-hover\/tools:opacity-100/);
    fireEvent.click(shrink);
    expect(screen.queryByText("Time Period")).toBeNull();
    const expand = screen.getByRole("button", { name: "Expand tools panel" });
    expect(expand.className).toMatch(/opacity-100/);
    expect(expand.className).toMatch(/h-11/);
    fireEvent.click(expand);
    expect(screen.getByText("Time Period")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Shrink tools panel" })).toBeTruthy();
  });
});
