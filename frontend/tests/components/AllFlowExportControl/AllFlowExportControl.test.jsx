// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AllFlowExportControl } from "@/components/AllFlowExportControl.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";
import { exportBtCsvBundle, exportTrjReport, fetchCsvExportGroups } from "@/api/upload.js";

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

  it("sends the edited TMC cells with the raw CSV export, and nothing when there are none", async () => {
    const objectName = "Flowed/CSV/26-450017 Cars-001.csv";
    vi.mocked(fetchCsvExportGroups).mockResolvedValue({
      groups: [{ type_code: "BT-CARS", label: "Cars", file_count: 1, object_names: [objectName] }],
    });
    vi.mocked(exportBtCsvBundle).mockResolvedValue({ filename: "x.zip", skippedCount: 0 });
    const edits = { [objectName]: [{ interval: "5/13/2026 7:00", movement: "NT", value: 8 }] };
    const view = renderExport({ files: [{ object_name: objectName }], tmcEdits: edits });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Cars/ }));
    fireEvent.click(screen.getByRole("button", { name: "Export Selected" }));
    await waitFor(() => expect(exportBtCsvBundle).toHaveBeenCalledTimes(1));
    expect(vi.mocked(exportBtCsvBundle).mock.calls[0][0].edits_by_object).toEqual(edits);

    view.unmount();
    vi.mocked(exportBtCsvBundle).mockClear();
    renderExport({ files: [{ object_name: objectName }], tmcEdits: {} });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Cars/ }));
    fireEvent.click(screen.getByRole("button", { name: "Export Selected" }));
    await waitFor(() => expect(exportBtCsvBundle).toHaveBeenCalledTimes(1));
    expect(vi.mocked(exportBtCsvBundle).mock.calls[0][0]).not.toHaveProperty("edits_by_object");
  });

  it("sends the edited ATR volume and class cells with the ALG export, per location", async () => {
    const loc001 = [
      { interval: "5/5/2026 7:00", movement: "NT", class_key: "", value: 40 },
      { interval: "5/5/2026 7:00", movement: "NT", class_key: "FHWA2", value: 12 },
    ];
    const loc002 = [{ interval: "5/5/2026 7:15", movement: "ST", class_key: "", value: 9 }];
    renderExport({
      atrStudy: true,
      atrFiles: [
        { loc_index: "a001", location_id: "001", trans_id: "run-1", class_keys: ["FHWA2"] },
        { loc_index: "a002", location_id: "002", trans_id: "run-2", class_keys: ["FHWA5"] },
      ],
      atrEdits: { "001": loc001, "002": loc002 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Volume/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Class/ }));
    fireEvent.click(screen.getByRole("button", { name: "Export Selected" }));
    await waitFor(() => expect(exportTrjReport).toHaveBeenCalledTimes(4));
    expect(exportTrjReport).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "volume", location_id: "001", edits: loc001 }),
      undefined,
      expect.any(Object),
    );
    expect(exportTrjReport).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "class", location_id: "001", edits: loc001 }),
      undefined,
      expect.any(Object),
    );
    expect(exportTrjReport).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "volume", location_id: "002", edits: loc002 }),
      undefined,
      expect.any(Object),
    );
    expect(exportTrjReport).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "class", location_id: "002", edits: loc002 }),
      undefined,
      expect.any(Object),
    );
  });

  it("does not send ATR edits when there are none", async () => {
    renderExport({
      atrStudy: true,
      atrFiles: [{ loc_index: "a001", location_id: "001", trans_id: "run-1" }],
      atrEdits: {},
    });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Volume/ }));
    fireEvent.click(screen.getByRole("button", { name: "Export Selected" }));
    await waitFor(() => expect(exportTrjReport).toHaveBeenCalledTimes(1));
    expect(vi.mocked(exportTrjReport).mock.calls[0][0]).not.toHaveProperty("edits");
  });
});