import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useViewerEscape } from "../viewer-keys";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("useViewerEscape", () => {
  it("leaves the viewer on Esc", () => {
    const onClose = vi.fn();
    renderHook(() => useViewerEscape(onClose));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves Esc to an open overlay, a text field and an IME", () => {
    const onClose = vi.fn();
    renderHook(() => useViewerEscape(onClose));

    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "Escape" });

    fireEvent.keyDown(document.body, { key: "Escape", isComposing: true });

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-state", "open");
    document.body.appendChild(dialog);
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("ignores a modified Esc and stays inert without a destination", () => {
    const onClose = vi.fn();
    const { rerender } = renderHook(({ cb }) => useViewerEscape(cb), {
      initialProps: { cb: onClose as (() => void) | undefined },
    });
    fireEvent.keyDown(document.body, { key: "Escape", shiftKey: true });
    rerender({ cb: undefined });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });
});
