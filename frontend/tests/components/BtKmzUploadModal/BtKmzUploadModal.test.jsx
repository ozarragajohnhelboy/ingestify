// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { BtKmzUploadModal } from "@/components/BtKmzUploadModal.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/lib/btFlowCompareLaunch.js", () => ({
  openBtFlowCompareStandaloneTab: vi.fn(),
  uploadAndPlotKmz: vi.fn(),
  validateKmzPick: vi.fn(() => ({ file: null })),
}));

const theme = getUploadTheme(false);

describe("BtKmzUploadModal", () => {
  afterEach(() => cleanup());

  it("asks for a KMZ and does not offer a location-list upload", () => {
    render(
      <BtKmzUploadModal
        projectId="26-450017"
        files={[]}
        onClose={() => {}}
        theme={theme}
        d={false}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Add a KMZ map for All Flow" })).toBeTruthy();
    expect(screen.getByText("Drop KMZ here, or click to browse")).toBeTruthy();
    expect(screen.queryByText(/location list/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /upload location list instead/i })).toBeNull();
  });

  it("portals above the file-explorer burger stacking context", () => {
    render(
      <BtKmzUploadModal
        projectId="26-450017"
        files={[]}
        onClose={() => {}}
        theme={theme}
        d={false}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Add a KMZ map for All Flow" });
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.className).toMatch(/z-\[100]/);
  });
});
