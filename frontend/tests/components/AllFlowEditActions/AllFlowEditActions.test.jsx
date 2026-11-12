// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AllFlowEditBar, AllFlowEditDataButton, AllFlowImportNotice } from "@/components/AllFlowEditActions.jsx";

afterEach(() => {
  cleanup();
});

describe("AllFlowEditDataButton", () => {
  it("opens the spreadsheet and shows how many cells are edited", () => {
    const onClick = vi.fn();
    const { rerender } = render(<AllFlowEditDataButton count={0} onClick={onClick} d={false} />);
    expect(screen.queryByTestId("edit-data-count")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Edit data/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(<AllFlowEditDataButton count={3} onClick={onClick} d={false} />);
    expect(screen.getByTestId("edit-data-count").textContent).toBe("3");
  });
});

describe("AllFlowEditBar", () => {
  it("shows Save next to Edit data only after there are saved changes", () => {
    const onEdit = vi.fn();
    const onSave = vi.fn();
    const { rerender } = render(<AllFlowEditBar count={0} onEdit={onEdit} onSave={onSave} d={false} />);
    expect(screen.getByRole("button", { name: /Edit data/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^save$/i })).toBeNull();
    rerender(<AllFlowEditBar count={2} onEdit={onEdit} onSave={onSave} d={false} />);
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe("AllFlowImportNotice", () => {
  it("tells the user when import succeeded or failed", () => {
    const { rerender } = render(
      <AllFlowImportNotice notice={{ kind: "err", text: "Import failed. No matching counts." }} d={false} />,
    );
    expect(screen.getByRole("alert").textContent).toMatch(/Import failed/);
    rerender(
      <AllFlowImportNotice notice={{ kind: "ok", text: "Import succeeded. 2 matching counts applied." }} d={false} />,
    );
    expect(screen.getByRole("status").textContent).toMatch(/Import succeeded/);
    fireEvent.click(screen.getByRole("button", { name: /^dismiss$/i }));
  });
});
