// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AllFlowEditBar, AllFlowEditDataButton, AllFlowImportButton, AllFlowImportNotice, IMPORT_ERR_NOTICE_MS, IMPORT_OK_NOTICE_MS, IMPORTING_MESSAGE } from "@/components/AllFlowEditActions.jsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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

  it("tells the user import is still reading the file", () => {
    render(<AllFlowImportNotice notice={{ kind: "busy", text: IMPORTING_MESSAGE }} d={false} />);
    expect(screen.getByRole("status").textContent).toBe(IMPORTING_MESSAGE);
    expect(screen.queryByRole("button", { name: /^dismiss$/i })).toBeNull();
  });

  it.each([
    ["ok", IMPORT_OK_NOTICE_MS],
    ["err", IMPORT_ERR_NOTICE_MS],
  ])("clears a %s notice on time and still has Dismiss", (kind, ms) => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(
      <AllFlowImportNotice
        notice={{ kind, text: kind === "ok" ? "Import succeeded." : "Import failed." }}
        onDismiss={onDismiss}
        d={false}
      />,
    );
    expect(screen.getByRole("button", { name: /^dismiss$/i })).toBeTruthy();
    vi.advanceTimersByTime(ms - 1);
    expect(onDismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("does not auto-dismiss Importing", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(
      <AllFlowImportNotice notice={{ kind: "busy", text: IMPORTING_MESSAGE }} onDismiss={onDismiss} d={false} />,
    );
    vi.advanceTimersByTime(IMPORT_ERR_NOTICE_MS);
    expect(onDismiss).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});

describe("AllFlowImportButton", () => {
  it("shows Importing and blocks a second pick while busy", () => {
    const onFile = vi.fn();
    const { rerender } = render(<AllFlowImportButton onFile={onFile} d={false} busy />);
    const busyBtn = screen.getByRole("button", { name: IMPORTING_MESSAGE });
    expect(busyBtn.disabled).toBe(true);
    fireEvent.click(busyBtn);
    expect(onFile).not.toHaveBeenCalled();
    rerender(<AllFlowImportButton onFile={onFile} d={false} />);
    expect(screen.getByRole("button", { name: /^import$/i }).disabled).toBe(false);
  });
});
