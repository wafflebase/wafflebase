// @vitest-environment jsdom
/**
 * Escape layering in the comment popovers: an Escape the composer consumes
 * to close its `@` mention list must not also dismiss the popover, and an
 * Escape that cancels an IME composition must not dismiss it either. Only a
 * second, unconsumed Escape closes it.
 *
 * Covers both the sheets popover (document listener) and the docs popover
 * (window listener), plus the composer's Mod+Enter hint and
 * `aria-keyshortcuts`.
 */
import { describe, test, expect, afterEach, vi } from "vitest";
import { createElement as h, act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { ariaKeyShortcuts } from "@wafflebase/core/keymap";

import { CommentPopover } from "../../../src/app/spreadsheet/components/comments/CommentPopover.tsx";
import { DocsCommentPopover } from "../../../src/app/docs/comments/DocsCommentPopover.tsx";
import { CommentComposer } from "../../../src/components/comments/components/CommentComposer.tsx";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const MEMBERS = [
  { userId: "u1", username: "kim" },
  { userId: "u2", username: "bob" },
];
const ME = { userId: "u9", username: "me" };

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function render(ui: ReactElement): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(ui);
  });
  return host;
}

const nativeValueSetter = Object.getOwnPropertyDescriptor(
  HTMLTextAreaElement.prototype,
  "value",
)!.set!;

function type(ta: HTMLTextAreaElement, value: string) {
  act(() => {
    nativeValueSetter.call(ta, value);
    ta.selectionStart = value.length;
    ta.selectionEnd = value.length;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function key(target: Element, init: KeyboardEventInit) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  host = null;
});

function sheetsPopover(onClose: () => void) {
  return h(CommentPopover, {
    threads: [],
    currentUser: ME,
    members: MEMBERS,
    onAddThread: async () => {},
    onReply: async () => {},
    onResolve: async () => {},
    onEditComment: async () => {},
    onDeleteComment: async () => {},
    onClose,
  });
}

function docsPopover(onDismiss: () => void) {
  const now = Date.now();
  return h(DocsCommentPopover, {
    thread: {
      id: "t1",
      anchor: { kind: "docs-range", blockId: "b1", quotedText: "x" },
      resolved: false,
      createdAt: now,
      comments: [
        {
          id: "c1",
          author: { userId: "u2", username: "bob" },
          body: "hi",
          createdAt: now,
        },
      ],
    } as never,
    anchorRect: { x: 0, y: 0 },
    currentUser: ME as never,
    members: MEMBERS,
    onReply: () => {},
    onResolveToggle: () => {},
    onEdit: () => {},
    onDelete: () => {},
    onDismiss,
  });
}

describe("comment popover Escape", () => {
  test("sheets: Esc closes the mention list first, then the popover", () => {
    const onClose = vi.fn();
    const el = render(sheetsPopover(onClose));
    const ta = el.querySelector("textarea") as HTMLTextAreaElement;
    type(ta, "@k");
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();

    key(ta, { key: "Escape" });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    key(ta, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("sheets: an IME Escape does not close the popover", () => {
    const onClose = vi.fn();
    const el = render(sheetsPopover(onClose));
    const ta = el.querySelector("textarea") as HTMLTextAreaElement;
    key(ta, { key: "Escape", isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
  });

  test("docs: Esc closes the mention list first, then the popover", () => {
    const onDismiss = vi.fn();
    const el = render(docsPopover(onDismiss));
    const ta = el.querySelector("textarea") as HTMLTextAreaElement;
    expect(ta).not.toBeNull();
    type(ta, "@k");
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();

    key(ta, { key: "Escape" });
    expect(onDismiss).not.toHaveBeenCalled();

    key(ta, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test("docs: an IME Escape does not close the popover", () => {
    const onDismiss = vi.fn();
    const el = render(docsPopover(onDismiss));
    key(el.querySelector("textarea")!, { key: "Escape", isComposing: true });
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

describe("CommentComposer submit shortcut", () => {
  test("the submit button announces Mod+Enter", () => {
    const el = render(
      h(CommentComposer, { submitLabel: "Comment", onSubmit: () => {} }),
    );
    const submit = Array.from(el.querySelectorAll("button")).find(
      (b) => b.textContent === "Comment",
    )!;
    expect(submit.getAttribute("aria-keyshortcuts")).toBe(
      ariaKeyShortcuts("Mod+Enter"),
    );
  });
});
