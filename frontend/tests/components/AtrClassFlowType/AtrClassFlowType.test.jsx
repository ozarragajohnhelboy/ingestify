// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import AtrClassFlowType from "@/components/AtrClassFlowType.jsx";

const theme = { textSub: "" };

function renderPicker(props = {}) {
  const onChange = vi.fn();
  const onVolumeChange = vi.fn();
  render(
    <AtrClassFlowType
      classKeys={["FHWA1", "FHWA2", "FHWA5"]}
      groups={[]}
      onChange={onChange}
      volumeOn={false}
      onVolumeChange={onVolumeChange}
      d={false}
      theme={theme}
      selectCls=""
      {...props}
    />,
  );
  return { onChange, onVolumeChange };
}

describe("AtrClassFlowType", () => {
  afterEach(cleanup);

  it("lists Volume and each undeclared class, with two-digit class numbers readable", () => {
    renderPicker({ classKeys: ["FHWA1", "FHWA10", "FHWA13"] });
    expect(screen.getByLabelText("Volume")).toBeTruthy();
    expect(screen.getByLabelText("Class 1")).toBeTruthy();
    expect(screen.getByText("Class 10")).toBeTruthy();
    expect(screen.getByText("Class 13")).toBeTruthy();
    expect(screen.getByLabelText("Declare checked classes as").textContent).not.toMatch(/Volume/);
    expect(screen.getByRole("option", { name: "Buses" })).toBeTruthy();
  });

  it("hides classes that are already declared so another vehicle can use the rest", () => {
    const groups = [{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: true }];
    const { onChange } = renderPicker({ groups });
    expect(screen.queryByLabelText("Class 1")).toBeNull();
    expect(screen.queryByLabelText("Class 2")).toBeNull();
    expect(screen.getByLabelText("Class 5")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Class 5"));
    fireEvent.change(screen.getByLabelText("Declare checked classes as"), { target: { value: "HT" } });
    fireEvent.click(screen.getByRole("button", { name: "Declare" }));
    expect(onChange).toHaveBeenCalledWith([
      { label: "Cars", classes: ["FHWA1", "FHWA2"], on: true },
      { label: "HT", classes: ["FHWA5"], on: true },
    ]);
  });

  it("declares the checked classes as the chosen group", () => {
    const { onChange } = renderPicker();
    expect(screen.getByRole("button", { name: "Declare" }).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Class 1"));
    fireEvent.click(screen.getByLabelText("Class 2"));
    fireEvent.change(screen.getByLabelText("Declare checked classes as"), { target: { value: "Cars" } });
    fireEvent.click(screen.getByRole("button", { name: "Declare" }));
    expect(onChange).toHaveBeenCalledWith([{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: true }]);
  });

  it("disables class choices while Volume is on, and Volume while classes are checked", () => {
    const { onVolumeChange } = renderPicker({ volumeOn: true });
    expect(screen.getByLabelText("Class 1").disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Declare" }).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Volume"));
    expect(onVolumeChange).toHaveBeenCalledWith(false);

    cleanup();
    renderPicker({ volumeOn: false });
    fireEvent.click(screen.getByLabelText("Class 1"));
    expect(screen.getByLabelText("Volume").disabled).toBe(true);
  });

  it("resets declared groups and turns Volume back on", () => {
    const groups = [{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: true }];
    const { onChange, onVolumeChange } = renderPicker({ groups });
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(onChange).toHaveBeenCalledWith([]);
    expect(onVolumeChange).toHaveBeenCalledWith(true);
  });

  it("shows the declared groups with their classes, and can hide or remove one", () => {
    const groups = [{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: true }];
    const { onChange } = renderPicker({ groups });
    expect(screen.getByText("Class 1, 2")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Show Cars"));
    expect(onChange).toHaveBeenLastCalledWith([{ label: "Cars", classes: ["FHWA1", "FHWA2"], on: false }]);
    fireEvent.click(screen.getByLabelText("Remove Cars"));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});
