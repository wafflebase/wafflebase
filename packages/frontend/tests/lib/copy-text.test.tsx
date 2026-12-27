import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { copyText } from "@wafflebase/core/clipboard";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/** What reached the clipboard through `execCommand('copy')`. */
let copied: string | null = null;

/**
 * jsdom has no `execCommand`. Like a browser, this one fires `copy` where the
 * selection is and takes what a listener put in `clipboardData`.
 */
function stubExecCommand(allowed = true) {
  const execCommand = vi.fn((command: string) => {
    if (command !== "copy" || !allowed) return false;
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed) return false;
    const event = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        setData: (_type: string, value: string) => {
          copied = value;
        },
      },
    });
    selection.anchorNode!.dispatchEvent(event);
    return true;
  });
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: execCommand,
  });
  return execCommand;
}

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });
}

beforeEach(() => {
  copied = null;
  setClipboard(undefined);
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "execCommand");
  Reflect.deleteProperty(navigator, "clipboard");
  document.body.innerHTML = "";
});

describe("copyText", () => {
  it("prefers the Clipboard API and passes its refusal on", async () => {
    const execCommand = stubExecCommand();
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    setClipboard({ writeText });
    await expect(copyText("a")).rejects.toThrow("denied");
    expect(writeText).toHaveBeenCalledWith("a");
    expect(execCommand).not.toHaveBeenCalled();
  });

  it("copies exact text in an insecure context", async () => {
    stubExecCommand();
    await copyText("a\tb\n  c\n");
    expect(copied).toBe("a\tb\n  c\n");
  });

  it("rejects when the browser refuses", async () => {
    stubExecCommand(false);
    await expect(copyText("a")).rejects.toThrow();
  });

  it("rejects when there is no execCommand either", async () => {
    await expect(copyText("a")).rejects.toThrow();
  });

  it("keeps an editor's own copy handler out of it", async () => {
    stubExecCommand();
    const onCopy = vi.fn();
    document.addEventListener("copy", onCopy);
    await copyText("a");
    document.removeEventListener("copy", onCopy);
    expect(onCopy).not.toHaveBeenCalled();
    expect(copied).toBe("a");
  });

  it("restores the focus, the selection and the DOM", async () => {
    stubExecCommand();
    document.body.innerHTML = "<p>hello world</p><button>b</button>";
    const textNode = document.querySelector("p")!.firstChild!;
    const button = document.querySelector("button")!;
    button.focus();
    document.getSelection()!.setBaseAndExtent(textNode, 1, textNode, 4);
    const before = document.body.innerHTML;

    await copyText("a");

    expect(document.activeElement).toBe(button);
    expect(document.getSelection()!.toString()).toBe("ell");
    expect(document.body.innerHTML).toBe(before);
  });

  it("restores the caret of a focused text field", async () => {
    stubExecCommand();
    document.body.innerHTML = '<input value="hello" />';
    const input = document.querySelector("input")!;
    input.focus();
    input.setSelectionRange(1, 3);
    await copyText("a");
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
  });

  it("works inside a dialog, whose focus trap keeps the focus", async () => {
    stubExecCommand();
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Share</DialogTitle>
          <button onClick={() => void copyText("https://x.example/s/1")}>
            Copy link
          </button>
        </DialogContent>
      </Dialog>,
    );
    const button = screen.getByRole("button", { name: "Copy link" });
    button.focus();
    fireEvent.click(button);
    expect(copied).toBe("https://x.example/s/1");
    expect(document.activeElement).toBe(button);
  });
});
