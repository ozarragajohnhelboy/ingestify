// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { InlineEditableCount } from "@/components/InlineEditableCount.jsx";

describe("InlineEditableCount", () => {
  afterEach(cleanup);

  it("does not commit when blur leaves the count unchanged", () => {
    const onCommit = vi.fn();
    render(
      <InlineEditableCount
        text="40"
        editable
        onCommit={onCommit}
        ariaLabel="a001 at 7:00 am"
      />,
    );
    const input = screen.getByLabelText("a001 at 7:00 am");
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("commits an edited count on blur", () => {
    const onCommit = vi.fn();
    render(
      <InlineEditableCount
        text="40"
        editable
        onCommit={onCommit}
        ariaLabel="a004 at 8:00 am"
      />,
    );
    const input = screen.getByLabelText("a004 at 8:00 am");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "52" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith("52");
  });
});
