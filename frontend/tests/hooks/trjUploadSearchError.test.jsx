// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browseGcs, searchTrjPaths } from "../../src/api/gcs.js";
import { useTrjUpload } from "../../src/hooks/TRJupload.js";
import { trjSearchStatusMessage } from "../../src/lib/trjSearchStatus.js";

vi.mock("../../src/api/gcs.js", () => ({
  browseGcs: vi.fn(),
  searchTrjPaths: vi.fn(),
}));

vi.mock("../../src/api/upload.js", () => ({
  checkTrjExisting: vi.fn(),
  detectTrjFiles: vi.fn(),
  fetchAlgReportIntervals: vi.fn(),
  fetchSavedAlgReport: vi.fn(),
  saveAlgReportIntervals: vi.fn(),
  fetchTrjAnalyticsRows: vi.fn(),
  ingestTrjFromGcs: vi.fn(),
  ingestTrjFromLocal: vi.fn(),
  validateTrjJobTransData: vi.fn(),
}));

const uploadProps = {
  d: false,
  theme: {},
  inputCls: "",
  labelCls: "",
  isDarkMode: false,
  setIsDarkMode: vi.fn(),
  activeUploadTab: "trj",
  onSwitchUploadTab: vi.fn(),
  selectedUploadType: "trj",
};

describe("TRJ folder search errors", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(browseGcs).mockResolvedValue({ folders: [], objects: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("ends on an error and leaves prior matches available for the results count", async () => {
    vi.mocked(searchTrjPaths)
      .mockResolvedValueOnce({
        matches: [{ kind: "folder", name: "26-430169", path: "moved-from-storage/26-430169/" }],
        next_page_token: "next-page",
      })
      .mockRejectedValueOnce(Object.assign(new Error("Request failed with status code 503"), {
        response: { status: 503 },
      }));

    const { result, unmount } = renderHook(() => useTrjUpload(uploadProps));
    act(() => result.current.onTrjSearchTermChange("26-430169"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(result.current.trjSearchLoading).toBe(false);
    expect(result.current.trjSearchResults).toHaveLength(1);
    expect(result.current.trjSearchStarted).toBe(true);
    expect(trjSearchStatusMessage({
      loading: result.current.trjSearchLoading,
      started: result.current.trjSearchStarted,
      stopped: result.current.trjSearchStopped,
      resultCount: result.current.trjSearchResults.length,
    })).toBe("1 matches found.");
    unmount();
  });

  it("ends on an error with no matches so the existing no-matches message can display", async () => {
    vi.mocked(searchTrjPaths)
      .mockResolvedValueOnce({ matches: [], next_page_token: "next-page" })
      .mockRejectedValueOnce(Object.assign(new Error("Request failed with status code 503"), {
        response: { status: 503 },
      }));

    const { result, unmount } = renderHook(() => useTrjUpload(uploadProps));
    act(() => result.current.onTrjSearchTermChange("not-a-project"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(result.current.trjSearchLoading).toBe(false);
    expect(result.current.trjSearchResults).toHaveLength(0);
    expect(result.current.trjSearchStarted).toBe(true);
    expect(trjSearchStatusMessage({
      loading: result.current.trjSearchLoading,
      started: result.current.trjSearchStarted,
      stopped: result.current.trjSearchStopped,
      resultCount: result.current.trjSearchResults.length,
    })).toBe("No matching TRJ files or folders found.");
    unmount();
  });
});
