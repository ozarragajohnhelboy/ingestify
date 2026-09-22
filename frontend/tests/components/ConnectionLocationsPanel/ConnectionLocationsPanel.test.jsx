// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConnectionLocationsPanel } from "@/components/ConnectionLocationsPanel.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

const theme = getUploadTheme(false);
const pins = [
  { id: "a", locIndex: "001" },
  { id: "b", locIndex: "040" },
  { id: "c", locIndex: "099" },
];
const labels = { a: "001", b: "040", c: "099" };

describe("ConnectionLocationsPanel", () => {
  afterEach(() => {
    cleanup();
  });

  it("lists locations with N S E W and no Pick button", () => {
    render(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={[]}
        theme={theme}
        d={false}
      />,
    );
    expect(screen.getByText("Loc 001")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "N" }).length).toBe(3);
    expect(screen.getAllByRole("button", { name: "S" }).length).toBe(3);
    expect(screen.queryByText(/^pick$/i)).toBeNull();
    expect(screen.queryByText(/^connect$/i)).toBeNull();
  });

  it("selects a destination card, then a free leg, and disables occupied legs", () => {
    const onPick = vi.fn();
    const onUnselect = vi.fn();
    const onPickLeg = vi.fn();
    const { rerender } = render(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001", "040"]}
        occupiedByCode={{ "001": { east: true }, "040": { west: true }, "099": { north: true } }}
        onPickPin={onPick}
        onUnselectPin={onUnselect}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    expect(screen.getByText(/unselect one location/i)).toBeTruthy();
    const loc040 = screen.getByText("Loc 040").closest("div");
    fireEvent.click(loc040.querySelector("button"));
    expect(onUnselect).toHaveBeenCalledWith("b");

    rerender(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        occupiedByCode={{ "001": { east: true }, "040": { west: true }, "099": { north: true } }}
        onPickPin={onPick}
        onUnselectPin={onUnselect}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    fireEvent.click(screen.getByText("Loc 099"));
    expect(onPick).toHaveBeenCalledWith("c");
    expect(onPickLeg).not.toHaveBeenCalled();

    rerender(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        pendingTargetCode="099"
        occupiedByCode={{ "001": { east: true }, "040": { west: true }, "099": { north: true } }}
        onPickPin={onPick}
        onUnselectPin={onUnselect}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    const loc099 = screen.getByText("Loc 099").closest("div")?.parentElement;
    const nBtn = [...loc099.querySelectorAll("button")].find((el) => el.textContent === "N");
    const sBtn = [...loc099.querySelectorAll("button")].find((el) => el.textContent === "S");
    expect(nBtn.disabled).toBe(true);
    expect(sBtn.disabled).toBe(false);
    fireEvent.click(sBtn);
    expect(onPickLeg).toHaveBeenCalledWith("c", "south");
  });

  it("lets the user pick a free source leg before the destination card", () => {
    const onPick = vi.fn();
    const onPickLeg = vi.fn();
    const { rerender } = render(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        pendingCreateCode="001"
        occupiedByCode={{ "001": { east: true }, "040": { west: true } }}
        onPickPin={onPick}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    expect(screen.getByText(/source leg/i)).toBeTruthy();
    const loc001 = screen.getByText("Loc 001").closest("div")?.parentElement;
    const nBtn = [...loc001.querySelectorAll("button")].find((el) => el.textContent === "N");
    const eBtn = [...loc001.querySelectorAll("button")].find((el) => el.textContent === "E");
    expect(eBtn.disabled).toBe(true);
    expect(nBtn.disabled).toBe(false);
    fireEvent.click(screen.getByText("Loc 040"));
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(nBtn);
    expect(onPickLeg).toHaveBeenCalledWith("a", "north");

    rerender(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        pendingCreateCode="001"
        pendingFromSide="north"
        occupiedByCode={{ "001": { east: true }, "040": { west: true } }}
        onPickPin={onPick}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    fireEvent.click(screen.getByText("Loc 040"));
    expect(onPick).toHaveBeenCalledWith("b");
  });

  it("clears search after the source leg is picked so destinations are visible", () => {
    const onPick = vi.fn();
    const onPickLeg = vi.fn();
    const { rerender } = render(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        pendingCreateCode="001"
        occupiedByCode={{}}
        onPickPin={onPick}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    fireEvent.change(screen.getByLabelText("Find a location"), { target: { value: "001" } });
    expect(screen.queryByText("Loc 040")).toBeNull();

    rerender(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        pendingCreateCode="001"
        pendingFromSide="north"
        occupiedByCode={{}}
        onPickPin={onPick}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    expect(screen.getByLabelText("Find a location").value).toBe("");
    expect(screen.getByText("Loc 040")).toBeTruthy();
  });

  it("keeps source legs clickable after the source leg is chosen", () => {
    const onPickLeg = vi.fn();
    render(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        pendingCreateCode="001"
        pendingFromSide="north"
        occupiedByCode={{ "001": { east: true } }}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    const loc001 = screen.getByText("Loc 001").closest("div")?.parentElement;
    const westBtn = [...loc001.querySelectorAll("button")].find((el) => el.textContent === "W");
    expect(westBtn.disabled).toBe(false);
    fireEvent.click(westBtn);
    expect(onPickLeg).toHaveBeenCalledWith("a", "west");
  });

  it("lets vacant dest legs be clicked after search without picking the dest card first", () => {
    const onPick = vi.fn();
    const onPickLeg = vi.fn();
    const { rerender } = render(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        pendingCreateCode="001"
        pendingFromSide="north"
        occupiedByCode={{ "001": { east: true }, "040": { west: true } }}
        onPickPin={onPick}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    fireEvent.change(screen.getByLabelText("Find a location"), { target: { value: "040" } });
    const loc040 = screen.getByText("Loc 040").closest("div")?.parentElement;
    const nBtn = [...loc040.querySelectorAll("button")].find((el) => el.textContent === "N");
    const wBtn = [...loc040.querySelectorAll("button")].find((el) => el.textContent === "W");
    expect(wBtn.disabled).toBe(true);
    expect(nBtn.disabled).toBe(false);
    fireEvent.click(nBtn);
    expect(onPickLeg).toHaveBeenCalledWith("b", "north");
    expect(onPick).not.toHaveBeenCalled();

    rerender(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        pendingCreateCode="001"
        pendingFromSide="north"
        pendingTargetCode="040"
        occupiedByCode={{ "001": { east: true }, "040": { west: true } }}
        onPickPin={onPick}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    expect(screen.getByLabelText("Find a location").value).toBe("040");
    expect(screen.getByText("Loc 040")).toBeTruthy();
    expect(screen.queryByText("Loc 099")).toBeNull();
  });

  it("does not let a zero-count dest leg be clicked when that arm is disabled", () => {
    const onPickLeg = vi.fn();
    render(
      <ConnectionLocationsPanel
        pins={pins}
        labels={labels}
        selectedCodes={["001"]}
        pendingCreateCode="001"
        pendingFromSide="north"
        occupiedByCode={{ "001": { east: true }, "040": { west: true } }}
        activeByCode={{ "040": { north: true, east: true, west: true } }}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    const loc040 = screen.getByText("Loc 040").closest("div")?.parentElement;
    const nBtn = [...loc040.querySelectorAll("button")].find((el) => el.textContent === "N");
    const sBtn = [...loc040.querySelectorAll("button")].find((el) => el.textContent === "S");
    const wBtn = [...loc040.querySelectorAll("button")].find((el) => el.textContent === "W");
    expect(wBtn.disabled).toBe(true);
    expect(nBtn.disabled).toBe(false);
    expect(sBtn.disabled).toBe(true);
    fireEvent.click(sBtn);
    expect(onPickLeg).not.toHaveBeenCalled();
    fireEvent.click(nBtn);
    expect(onPickLeg).toHaveBeenCalledWith("b", "north");
  });

  it("lets a vacant counted leg be clicked before the location card is selected", () => {
    const onPickLeg = vi.fn();
    const locPins = [
      { id: "p17", locIndex: "017" },
      { id: "p18", locIndex: "018" },
    ];
    const locLabels = { p17: "017", p18: "018" };
    render(
      <ConnectionLocationsPanel
        pins={locPins}
        labels={locLabels}
        selectedCodes={[]}
        occupiedByCode={{ "017": { west: true }, "018": { north: true, east: true } }}
        activeByCode={{
          "017": { north: true, south: true, east: true, west: true },
          "018": { north: true, east: true, west: true },
        }}
        onPickLeg={onPickLeg}
        theme={theme}
        d={false}
      />,
    );
    const loc017 = screen.getByText("Loc 017").closest("div")?.parentElement;
    const eBtn = [...loc017.querySelectorAll("button")].find((el) => el.textContent === "E");
    const wBtn017 = [...loc017.querySelectorAll("button")].find((el) => el.textContent === "W");
    expect(wBtn017.disabled).toBe(true);
    expect(eBtn.disabled).toBe(false);
    fireEvent.click(eBtn);
    expect(onPickLeg).toHaveBeenCalledWith("p17", "east");

    const loc018 = screen.getByText("Loc 018").closest("div")?.parentElement;
    const wBtn018 = [...loc018.querySelectorAll("button")].find((el) => el.textContent === "W");
    const sBtn018 = [...loc018.querySelectorAll("button")].find((el) => el.textContent === "S");
    expect(wBtn018.disabled).toBe(false);
    expect(sBtn018.disabled).toBe(true);
    fireEvent.click(wBtn018);
    expect(onPickLeg).toHaveBeenCalledWith("p18", "west");
  });
});
