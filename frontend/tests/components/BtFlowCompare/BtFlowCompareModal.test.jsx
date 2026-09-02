// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BtFlowCompareModal } from "@/components/BtFlowCompare.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/components/BtFlowCompareMap.jsx", () => ({
  default: () => <div data-testid="flow-compare-map" />,
  FlowCompareHelp: () => null,
}));

vi.mock("@/api/ops.js", () => ({
  fetchAllFlowState: vi.fn(() => Promise.resolve({ state: null })),
  saveAllFlowState: vi.fn(() => Promise.resolve({ ok: true })),
}));

vi.mock("@/lib/visualViewportBox.js", () => ({
  useVisualViewportBox: () => ({ width: 1200, height: 800, offsetTop: 0, offsetLeft: 0 }),
  visualViewportFillStyle: () => ({}),
  visualViewportModalStyle: () => ({}),
}));

const theme = getUploadTheme(false);

const misspelledFlowResult = {
  files: [
    {
      file_name: "26-450017 Biks-001.csv",
      object_name: "Flowed/csv/26-450017/001/26-450017 Biks-001.csv",
      movements: ["NL", "NT"],
      intervals: [{ label: "1/21/2026 7:00", NL: "1", NT: "0" }],
    },
  ],
};

describe("BtFlowCompareModal vehicle class alert", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows the vehicle class warning for misspelled files and hides it after Dismiss", async () => {
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={misspelledFlowResult}
        projectId=""
        theme={theme}
        d={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });
    expect(screen.getByText(/unknown or misspelled vehicle class/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /dismiss vehicle class warning/i }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("does not show the alert when vehicle classes are valid", async () => {
    render(
      <BtFlowCompareModal
        open
        onClose={() => {}}
        result={{
          files: [
            {
              file_name: "26-450017 Bikes-001.csv",
              object_name: "Flowed/csv/26-450017/001/26-450017 Bikes-001.csv",
              movements: ["NL", "NT"],
              intervals: [{ label: "1/21/2026 7:00", NL: "1", NT: "0" }],
            },
          ],
        }}
        projectId=""
        theme={theme}
        d={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("flow-compare-map")).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
