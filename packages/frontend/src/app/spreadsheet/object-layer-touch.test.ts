import { describe, expect, it, vi } from "vitest";
import type { PointerEvent as ReactPointerEvent } from "react";
import { SHEET_PAN_THROUGH_ATTR } from "@/hooks/use-mobile-sheet-gestures";
import {
  handleObjectTouchDown,
  objectTouchProps,
} from "./object-layer-utils";

function pointerDown(pointerType: string) {
  return {
    pointerType,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as ReactPointerEvent<HTMLElement> & {
    preventDefault: ReturnType<typeof vi.fn>;
    stopPropagation: ReturnType<typeof vi.fn>;
  };
}

describe("handleObjectTouchDown", () => {
  it("leaves a mouse press to the object's own move", () => {
    const onMoveStart = vi.fn();
    const e = pointerDown("mouse");
    expect(
      handleObjectTouchDown(e, { selected: false, readOnly: false, onMoveStart }),
    ).toBe(false);
    expect(onMoveStart).not.toHaveBeenCalled();
  });

  it("does not grab an unselected object under a finger", () => {
    const onMoveStart = vi.fn();
    const e = pointerDown("touch");
    expect(
      handleObjectTouchDown(e, { selected: false, readOnly: false, onMoveStart }),
    ).toBe(true);
    expect(onMoveStart).not.toHaveBeenCalled();
    // Not cancelled, so the tap still produces the click that selects it.
    expect(e.preventDefault).not.toHaveBeenCalled();
    // Kept from the cell menu trigger around the layer.
    expect(e.stopPropagation).toHaveBeenCalled();
  });

  it("moves an object that is already selected", () => {
    const onMoveStart = vi.fn();
    const e = pointerDown("touch");
    handleObjectTouchDown(e, { selected: true, readOnly: false, onMoveStart });
    expect(onMoveStart).toHaveBeenCalledWith(e);
  });

  it("never moves a read-only object", () => {
    const onMoveStart = vi.fn();
    handleObjectTouchDown(pointerDown("pen"), {
      selected: true,
      readOnly: true,
      onMoveStart,
    });
    expect(onMoveStart).not.toHaveBeenCalled();
  });
});

describe("objectTouchProps", () => {
  it("lets swipes pan through every object but the movable selected one", () => {
    expect(objectTouchProps(false, false)).toEqual({
      [SHEET_PAN_THROUGH_ATTR]: "",
    });
    expect(objectTouchProps(true, true)).toEqual({
      [SHEET_PAN_THROUGH_ATTR]: "",
    });
    expect(objectTouchProps(true, false)).toEqual({});
  });
});
