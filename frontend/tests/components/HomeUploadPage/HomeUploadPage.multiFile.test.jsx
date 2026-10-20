// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import HomeUploadPage from "@/components/HomeUploadPage.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

function renderPage(onLocalRouted) {
  return render(
    <HomeUploadPage
      d={false}
      theme={getUploadTheme(false)}
      onCloudSelect={() => {}}
      onLocalRouted={onLocalRouted}
    />,
  );
}

describe("HomeUploadPage multi-file csv selection", () => {
  it("routes every csv from the multi-file picker", async () => {
    const first = new File(["a"], "25-150018 Cars-001.csv", { type: "text/csv" });
    const second = new File(["b"], "25-150018 Cars-002.csv", { type: "text/csv" });
    vi.stubGlobal(
      "showOpenFilePicker",
      vi.fn(async () => [{ getFile: async () => first }, { getFile: async () => second }]),
    );
    const onLocalRouted = vi.fn(async () => {});
    try {
      renderPage(onLocalRouted);
      fireEvent.click(screen.getByRole("button", { name: "Choose upload source" }));
      fireEvent.click(screen.getByRole("button", { name: /Local files/i }));
      await waitFor(() => expect(onLocalRouted).toHaveBeenCalledTimes(1));
      const routed = onLocalRouted.mock.calls[0][0];
      expect(routed.target).toBe("bt");
      expect(routed.pickMode).toBe("files");
      expect(routed.items.map((item) => item.relativePath)).toEqual([
        "25-150018 Cars-001.csv",
        "25-150018 Cars-002.csv",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("routes every csv chosen from the file input", async () => {
    const files = [
      new File(["a"], "25-150018 Cars-001.csv", { type: "text/csv" }),
      new File(["b"], "25-150018 Cars-002.csv", { type: "text/csv" }),
      new File(["c"], "25-150018 Cars-003.csv", { type: "text/csv" }),
    ];
    const onLocalRouted = vi.fn(async () => {});
    const { container } = renderPage(onLocalRouted);
    const input = container.querySelector('input[type="file"]:not([webkitdirectory])');
    Object.defineProperty(input, "files", { configurable: true, value: files });
    fireEvent.change(input);
    await waitFor(() => expect(onLocalRouted).toHaveBeenCalledTimes(1));
    const routed = onLocalRouted.mock.calls[0][0];
    expect(routed.pickMode).toBe("files");
    expect(routed.items).toHaveLength(3);
    expect(routed.items.map((item) => item.relativePath)).toEqual(files.map((file) => file.name));
  });
});
