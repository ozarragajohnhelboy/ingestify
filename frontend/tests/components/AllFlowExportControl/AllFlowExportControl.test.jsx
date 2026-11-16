// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AllFlowExportControl } from "@/components/AllFlowExportControl.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";
import { exportTrjReport } from "@/api/upload.js";

vi.mock("@/api/upload.js", () => ({
  exportTrjReport: vi.fn(() => Promise.resolve()),
  formatApiError: (err) => err?.message || "export failed",
  fetchCsvExportGroups: vi.fn(() => Promise.resolve({ groups: [] })),
  exportBtCsvBundle: vi.fn(),
}));

const theme = getUploadTheme(false);

function renderExport(props = {}) {
  return render(
    <AllFlowExportControl
      files={props.files || []}
      atrFiles={props.atrFiles || []}
      atrProjectId={props.atrProjectId || "26-770145"}
      atrStudy={props.atrStudy}
      destinationPrefix="26-770145/"
      projectCode="26-770145"
      theme={theme}
      d={false}
      {...props}
    />,
  );
}

describe("AllFlowExportControl", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(exportTrjReport).mockClear();
  });

  it("exports ALG-style reports named with the saved location IDs", async () => {
    renderExport({
      atrStudy: true,
      atrFiles: [
        { loc_index: "a001", location_id: "001", trans_id: "run-1" },
        { loc_index: "a002", location_id: "002", trans_id: "run-2" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.queryByRole("checkbox", { name: /Class/ })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Volume/ }));
    fireEvent.click(screen.getByRole("button", { name: "Export Selected" }));
    await waitFor(() => expect(exportTrjReport).toHaveBeenCalledTimes(2));
    expect(exportTrjReport).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "volume",
        source: "alg_report",
        project_id: "26-770145",
        location_id: "001",
      }),
      undefined,
      expect.any(Object),
    );
    expect(exportTrjReport).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "volume",
        source: "alg_report",
        project_id: "26-770145",
        location_id: "002",
      }),
      undefined,
      expect.any(Object),
    );
  });

  it("lets the user pick ATR or TMC when the other study is overlaid", () => {
    renderExport({
      atrStudy: true,
      files: [{ object_name: "Flowed/CSV/26-450017 Cars-001.csv" }],
      atrFiles: [{ loc_index: "a001", location_id: "001", trans_id: "run-1" }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByRole("radio", { name: "ATR" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "TMC" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "TMC" }));
    expect(screen.getByText("Export by vehicle type")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "ATR" }));
    expect(screen.getByRole("checkbox", { name: /Volume/ })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Class/ })).toBeNull();
  });

  it("offers Volume and Class when the ATR study is class", () => {
    renderExport({
      atrStudy: true,
      files: [{ object_name: "Flowed/CSV/26-450017 Cars-001.csv" }],
      atrFiles: [
        { loc_index: "a001", location_id: "001", trans_id: "run-1", class_keys: ["FHWA2"] },
        { loc_index: "a002", location_id: "002", trans_id: "run-2", class_keys: ["FHWA5"] },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("radio", { name: "ATR" }));
    expect(screen.getByRole("checkbox", { name: /Volume/ })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Class/ })).toBeTruthy();
  });
});
