// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AlgReportModal from "@/components/AlgReportModal.jsx";

vi.mock("@/lib/algReportFile.js", () => ({
  readAlgReportFile: async () => {
    throw new Error('Movement mismatch: Class movements "NT", "ST" are not present in the Volume sheet (ET, WT).');
  },
}));

describe("AlgReportModal", () => {
  it("shows the filename with a workbook validation error", async () => {
    const { container } = render(
      <AlgReportModal
        d={false}
        theme={{ card: "", text: "", textSub: "", textMuted: "" }}
        locationIds={["006"]}
        onClose={vi.fn()}
      />,
    );
    const input = container.querySelector('input[type="file"]');
    const file = new File(["workbook"], "26-770145-006.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    fireEvent.change(input, { target: { files: [file] } });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("26-770145-006.xlsx:");
    expect(alert.textContent).toContain('Class movements "NT", "ST"');
  });
});
