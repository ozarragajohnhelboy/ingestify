// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AtrKmzGateModal } from "@/components/AtrKmzGateModal.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

const theme = getUploadTheme(false);
const kmz = new File(["<kml/>"], "26-770145 ATR Google Map.kmz");

function renderGate(props = {}) {
  return render(
    <AtrKmzGateModal
      onFile={props.onFile || (() => {})}
      onSkip={props.onSkip || (() => {})}
      theme={theme}
      d={false}
      projectId="26-770145"
      {...props}
    />,
  );
}

describe("AtrKmzGateModal", () => {
  afterEach(() => cleanup());

  it("asks for the ATR KMZ with the matching project ID", () => {
    renderGate();
    expect(screen.getByRole("dialog", { name: "Upload the ATR KMZ" })).toBeTruthy();
    expect(screen.getByText("Please upload the ATR KMZ file with the same Project ID.")).toBeTruthy();
    expect(screen.getByText(/same project ID required — 26-770145/)).toBeTruthy();
  });

  it("lets the user click a KMZ, then upload it", () => {
    const onFile = vi.fn();
    const { container } = renderGate({ onFile });
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [kmz] } });
    expect(onFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Upload ATR KMZ" }));
    expect(onFile).toHaveBeenCalledWith(kmz);
  });

  it("lets the user drop a KMZ, then upload it", () => {
    const onFile = vi.fn();
    renderGate({ onFile });
    fireEvent.drop(screen.getByRole("button", { name: /Drop KMZ here/ }), {
      dataTransfer: { files: [kmz] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload ATR KMZ" }));
    expect(onFile).toHaveBeenCalledWith(kmz);
  });

  it("Not now tells All Flow to close so the gate can show on the next open", () => {
    const onSkip = vi.fn();
    renderGate({ onSkip });
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onSkip).toHaveBeenCalled();
  });

  it("locks both buttons while the file uploads and shows the result text", () => {
    renderGate({ busy: true, status: "No point placemarks.", onFile: () => {}, onSkip: () => {} });
    expect(screen.getByRole("button", { name: "Not now" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /Uploading/ }).disabled).toBe(true);
    expect(screen.getByText("No point placemarks.")).toBeTruthy();
  });

  it("clears a previous invalid notice when a valid KMZ is chosen", () => {
    const onPick = vi.fn();
    const { container } = renderGate({
      status: 'That file is not a KMZ/KML map (expected ".kmz" or ".kml").',
      onPick,
    });
    expect(screen.getByText(/not a KMZ\/KML map/i)).toBeTruthy();
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [kmz] } });
    expect(onPick).toHaveBeenCalledWith(kmz);
    expect(screen.queryByText(/not a KMZ\/KML map/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Upload ATR KMZ" }).disabled).toBe(false);
  });

  it("shows only the current file's error after a new pick", () => {
    const { container } = renderGate({
      status: 'That file is not a KMZ/KML map (expected ".kmz" or ".kml").',
    });
    fireEvent.change(container.querySelector("input[type=file]"), {
      target: { files: [new File(["x"], "notes.txt")] },
    });
    expect(screen.getByRole("status").textContent).toMatch(/not a KMZ\/KML map/i);
    expect(screen.getByRole("button", { name: "Upload ATR KMZ" }).disabled).toBe(true);
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [kmz] } });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("26-770145 ATR Google Map.kmz")).toBeTruthy();
  });

  it("rejects a KMZ name with two project IDs and blocks upload", () => {
    const dual = new File(["<kml/>"], "26-770145 26-240035 ATR Google Map.kmz");
    const { container } = renderGate();
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [dual] } });
    expect(screen.getByRole("status").textContent).toMatch(/more than one project ID/i);
    expect(screen.getByRole("button", { name: "Upload ATR KMZ" }).disabled).toBe(true);
  });
});
