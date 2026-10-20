// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import HomeUploadPage from "@/components/HomeUploadPage.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

vi.mock("@/lib/folderPicker.js", () => {
  const oneFile = async (_transfer, options) => {
    await options.onFile();
    return [{ file: new File(["a"], "26-430064 Cars-001.csv"), relativePath: "Day/26-430064 Cars-001.csv" }];
  };
  return {
    planDataTransfer: (transfer) => ({ planned: [], fallbackFiles: [], transfer }),
    collectPlannedDrop: oneFile,
    collectItemsFromDataTransfer: oneFile,
    collectFilesFromDirectoryHandle: vi.fn(),
    fileItemsFromFileList: async (list) => list,
    folderReadErrorMessage: (err, fallback) => err?.message || fallback,
    folderReadFailureSummary: (_unreadable, name) => `Could not read "${name}".`,
    pickMultipleLocalFiles: vi.fn(async () => undefined),
  };
});

vi.mock("@/lib/homeUploadRouter.js", () => ({
  routeHomeUpload: () => new Promise(() => {}),
}));

describe("HomeUploadPage pick progress", () => {
  it("shows how many files have been processed while a drop is read", async () => {
    const originalFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (callback) => {
      callback();
      return 1;
    };
    try {
      render(
        <HomeUploadPage
          d={false}
          theme={getUploadTheme(false)}
          onCloudSelect={() => {}}
          onLocalRouted={() => new Promise(() => {})}
        />,
      );
      const zone = screen.getByRole("button", { name: "Choose upload source" });
      fireEvent.drop(zone, { dataTransfer: { files: [], items: [] } });
      expect((await screen.findByRole("status")).textContent).toMatch(/Processing 1 file/);
    } finally {
      globalThis.requestAnimationFrame = originalFrame;
    }
  });
});
