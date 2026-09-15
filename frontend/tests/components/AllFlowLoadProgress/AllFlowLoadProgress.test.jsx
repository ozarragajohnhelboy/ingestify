// @vitest-environment jsdom
import { describe, expect, it, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AllFlowLoadProgress } from "@/components/AllFlowLoadProgress.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

const theme = getUploadTheme(true);

describe("AllFlowLoadProgress", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders a determinate progress bar with the current percent", () => {
    render(
      <AllFlowLoadProgress
        percent={42.8}
        label="Loading project files…"
        projectId="26-450017"
        theme={theme}
      />,
    );
    const bar = screen.getByRole("progressbar", { name: "Loading project files…" });
    expect(bar.getAttribute("aria-valuenow")).toBe("43");
    expect(screen.getByText(/43%/)).toBeTruthy();
  });
});
