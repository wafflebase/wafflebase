import { createRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MobileEditPanel, type MobileEditPanelHandle } from "./mobile-edit-panel";

function mount(initialValue = "", cellRef = "A1") {
  const props = {
    cellRef,
    initialValue,
    session: 1,
    onCommit: vi.fn(),
    onCommitAndNext: vi.fn().mockResolvedValue(true),
    onCancel: vi.fn(),
    onValueChange: vi.fn(),
  };
  const handle = createRef<MobileEditPanelHandle>();
  const view = render(<MobileEditPanel ref={handle} {...props} />);
  const field = screen.getByRole<HTMLTextAreaElement>("textbox");
  const type = (value: string, caret = value.length) => {
    fireEvent.change(field, { target: { value } });
    field.setSelectionRange(caret, caret);
  };
  const tap = (reference: string) => {
    let taken = false;
    act(() => {
      taken = handle.current!.insertReference(reference);
    });
    return taken;
  };
  return { ...view, props, handle, field, type, tap };
}

describe("MobileEditPanel", () => {
  it("types what was typed", () => {
    const { field } = mount();
    expect(field).toHaveAttribute("autocorrect", "off");
    expect(field).toHaveAttribute("autocapitalize", "off");
    expect(field).toHaveAttribute("spellcheck", "false");
    expect(field).toHaveAttribute("enterkeyhint", "next");
  });

  it("commits and asks for the next row on Return", () => {
    const { field, type, props } = mount();
    type("12");
    const event = new InputEvent("beforeinput", {
      inputType: "insertLineBreak",
      cancelable: true,
    });
    act(() => void field.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(props.onCommitAndNext).toHaveBeenCalledWith("12");
    expect(props.onCommit).not.toHaveBeenCalled();
  });

  it("keeps the same field, and so the keyboard, on the next cell", () => {
    const { rerender, props, field, type } = mount("1");
    type("changed");
    rerender(
      <MobileEditPanel
        {...props}
        session={2}
        cellRef="A2"
        initialValue="second"
      />,
    );
    expect(screen.getByRole("textbox", { name: "Edit cell A2" })).toBe(field);
    expect(field).toHaveValue("second");
    expect(field).toHaveFocus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 6]);
  });

  it("keeps what is typed while the next cell is still opening", async () => {
    const { field, type, props, rerender, handle } = mount();
    const pressReturn = () =>
      fireEvent(
        field,
        new InputEvent("beforeinput", {
          inputType: "insertLineBreak",
          bubbles: true,
          cancelable: true,
        }),
      );
    const open = (session: number, initialValue = "") =>
      rerender(
        <MobileEditPanel
          ref={handle}
          {...props}
          session={session}
          initialValue={initialValue}
        />,
      );
    type("345");
    pressReturn();
    // The commit is still running, and the user is two values ahead of it.
    type("678");
    pressReturn();
    type("9");
    expect(props.onCommitAndNext.mock.calls).toEqual([["345"]]);

    open(2, "old");
    expect(props.onCommitAndNext.mock.calls).toEqual([["345"], ["678"]]);
    open(3, "old");
    expect(field.value).toBe("9");
    // The next key goes on from there: nothing is selected to be replaced.
    expect(field.selectionStart).toBe(1);
    expect(props.onValueChange).toHaveBeenLastCalledWith("9");
  });

  it("puts a rejected value back", async () => {
    const { field, type, props } = mount();
    props.onCommitAndNext.mockResolvedValue(false);
    type("bad");
    await act(async () => {
      fireEvent(
        field,
        new InputEvent("beforeinput", {
          inputType: "insertLineBreak",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(field.value).toBe("bad");
  });

  it("keeps what was typed ahead of a rejected value", async () => {
    const { field, type, props, rerender } = mount();
    const pressReturn = () =>
      fireEvent(
        field,
        new InputEvent("beforeinput", {
          inputType: "insertLineBreak",
          bubbles: true,
          cancelable: true,
        }),
      );
    const open = (session: number) =>
      rerender(<MobileEditPanel {...props} session={session} />);
    let settle: (advanced: boolean) => void = () => {};
    props.onCommitAndNext.mockReturnValueOnce(
      new Promise<boolean>((resolve) => (settle = resolve)),
    );
    type("bad");
    pressReturn();
    type("2");
    pressReturn();
    type("3");
    await act(async () => settle(false));
    expect(field.value).toBe("bad");

    // Corrected, the rest follows it down the column.
    type("1");
    pressReturn();
    open(2);
    open(3);
    expect(props.onCommitAndNext.mock.calls).toEqual([["bad"], ["1"], ["2"]]);
    expect(field.value).toBe("3");
  });

  it("inserts a line break from its own button", () => {
    const { field, type, props } = mount();
    type("ab", 1);
    fireEvent.click(screen.getByRole("button", { name: "New line" }));
    expect(field).toHaveValue("a\nb");
    expect(field.selectionStart).toBe(2);
    expect(props.onValueChange).toHaveBeenLastCalledWith("a\nb");
  });

  it("shows the formula keys only for a formula", () => {
    const { field, type } = mount();
    expect(screen.queryByRole("toolbar")).toBeNull();
    type("=");
    fireEvent.click(screen.getByRole("button", { name: "SUM" }));
    expect(field).toHaveValue("=SUM(");
    expect(field.selectionStart).toBe(5);
    type("=SUM(A1");
    fireEvent.click(screen.getByRole("button", { name: ")" }));
    expect(field).toHaveValue("=SUM(A1)");
  });

  it("keeps focus in the field when a key is pressed", () => {
    const { type } = mount();
    type("=");
    // `fireEvent` returns false when the default was prevented.
    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "(" }))).toBe(
      false,
    );
  });

  it("takes a tapped cell while the formula waits for a reference", () => {
    const { field, type, tap } = mount();
    type("=SUM(");
    expect(tap("B2")).toBe(true);
    expect(field).toHaveValue("=SUM(B2");
    // A second tap corrects the first.
    expect(tap("C3")).toBe(true);
    expect(field).toHaveValue("=SUM(C3");
    fireEvent.click(screen.getByRole("button", { name: ":" }));
    expect(tap("D4")).toBe(true);
    expect(field).toHaveValue("=SUM(C3:D4");
  });

  it("lets a tap leave the cell otherwise", () => {
    const { field, type, tap } = mount();
    type("text");
    expect(tap("B2")).toBe(false);
    type("=A1+B2");
    expect(tap("C3")).toBe(false);
    type("=SUM(A1)");
    expect(tap("C3")).toBe(false);
    expect(field).toHaveValue("=SUM(A1)");
  });

  it("starts a formula from a browsed function", () => {
    const { field, handle } = mount("12");
    act(() => handle.current!.insertFunction("MAX"));
    expect(field).toHaveValue("=MAX(");
    act(() => handle.current!.insertFunction("MIN"));
    expect(field).toHaveValue("=MAX(MIN(");
  });

  it("cancels on Escape and commits on Confirm", () => {
    const { field, type, props } = mount();
    type("x");
    fireEvent.click(screen.getByRole("button", { name: "Confirm editing" }));
    expect(props.onCommit).toHaveBeenCalledWith("x");
    fireEvent.keyDown(field, { key: "Escape" });
    expect(props.onCancel).toHaveBeenCalled();
  });
});
