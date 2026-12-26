import { act, fireEvent, render, screen } from "@testing-library/react";
import { startTransition, Suspense, useState } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { shareFile, toastError } = vi.hoisted(() => ({
  shareFile: vi.fn<(workspaceId: string, file: File) => Promise<string>>(),
  toastError: vi.fn(),
}));
vi.mock("@/components/chat/share-file", async (importActual) => ({
  ...(await importActual<typeof import("@/components/chat/share-file")>()),
  shareFile,
}));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { Composer } from "@/components/chat/composer";

afterEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  shareFile.mockReset();
  toastError.mockReset();
});

/** Stores a draft as `draft-store.ts` writes it. */
function seed(key: string, text: string) {
  window.localStorage.setItem(key, JSON.stringify({ text, at: Date.now() }));
}

const box = () => screen.getByRole("textbox", { name: /message/i });
// With members to mention, the box is a combobox over the suggestion list.
const combo = () => screen.getByRole("combobox", { name: /message/i });

function type(text: string) {
  fireEvent.change(box(), { target: { value: text } });
}

describe("Composer", () => {
  it("sends the trimmed body on Enter and clears", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<Composer channelId="c1" onSend={onSend} placeholder="Message #general" />);
    type("  hello  ");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("hello");
    await vi.waitFor(() => expect(box()).toHaveValue(""));
  });

  it("clears at once and keeps text typed while a send is in flight", async () => {
    let resolve!: () => void;
    const onSend = vi.fn(
      () => new Promise<void>((r) => (resolve = r)),
    );
    render(<Composer channelId="c1" onSend={onSend} />);
    type("first");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("first");
    expect(box()).toHaveValue("");
    expect(window.localStorage.length).toBe(0);
    type("second thought");
    resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(box()).toHaveValue("second thought");
  });

  it("shows Send as primary only when there is something to send", () => {
    render(<Composer channelId="c1" onSend={vi.fn()} />);
    const send = screen.getByRole("button", { name: /send message/i });
    expect(send).not.toHaveClass("bg-primary");
    type("hello");
    expect(send).toHaveClass("bg-primary");
  });

  it("does not send on Shift+Enter, which is a newline", () => {
    const onSend = vi.fn();
    render(<Composer channelId="c1" onSend={onSend} />);
    type("hello");
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("does not send while an IME is composing", () => {
    const onSend = vi.fn();
    render(<Composer channelId="c1" onSend={onSend} />);
    type("안녕");
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    // Some browsers report composition only through keyCode 229.
    fireEvent.keyDown(box(), { key: "Enter", keyCode: 229 });
    fireEvent.compositionStart(box());
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.compositionEnd(box());
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("안녕");
  });

  it("does not send a blank body", () => {
    const onSend = vi.fn();
    render(<Composer channelId="c1" onSend={onSend} />);
    type("   ");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("restores the draft on remount", () => {
    const first = render(
      <Composer channelId="c1" userId={1} onSend={vi.fn()} />,
    );
    type("half a thought");
    first.unmount();
    render(<Composer channelId="c1" userId={1} onSend={vi.fn()} />);
    expect(box()).toHaveValue("half a thought");
  });

  it("keeps drafts apart per channel", () => {
    const first = render(
      <Composer channelId="c1" userId={1} onSend={vi.fn()} />,
    );
    type("for c1");
    first.unmount();
    render(<Composer channelId="c2" userId={1} onSend={vi.fn()} />);
    expect(box()).toHaveValue("");
  });

  it("never shows one user's draft to another in the same tab", () => {
    const first = render(
      <Composer channelId="c1" userId={1} onSend={vi.fn()} />,
    );
    type("private thought");
    first.unmount();
    const second = render(
      <Composer channelId="c1" userId={2} onSend={vi.fn()} />,
    );
    expect(box()).toHaveValue("");
    // The user resolving after the first render loads their own draft.
    second.rerender(<Composer channelId="c1" userId={1} onSend={vi.fn()} />);
    expect(box()).toHaveValue("private thought");
  });

  it("keeps text typed before the signed-in user resolves", () => {
    seed("wafflebase:chat-draft:1:c1", "an older draft");
    const view = render(<Composer channelId="c1" onSend={vi.fn()} />);
    type("typed while loading");
    view.rerender(<Composer channelId="c1" userId={1} onSend={vi.fn()} />);
    expect(box()).toHaveValue("typed while loading");
    // And it is now the user's draft, so it survives a remount.
    view.unmount();
    render(<Composer channelId="c1" userId={1} onSend={vi.fn()} />);
    expect(box()).toHaveValue("typed while loading");
  });

  it("touches storage only after a render commits, never while rendering", () => {
    // A server render runs the render body and no effects: what it wrote
    // is what a discarded render would have written.
    window.sessionStorage.setItem("wafflebase:chat-draft:c1", "legacy");
    seed("wafflebase:chat-draft:1:c1", "saved");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");
    try {
      const html = renderToString(
        <Composer channelId="c1" userId={1} onSend={vi.fn()} />,
      );
      expect(html).toContain("saved");
      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
    } finally {
      setItem.mockRestore();
      removeItem.mockRestore();
    }
    // Mounted for real, the old unkeyed draft is dropped.
    render(<Composer channelId="c1" userId={1} onSend={vi.fn()} />);
    expect(window.sessionStorage.getItem("wafflebase:chat-draft:c1")).toBeNull();
    expect(box()).toHaveValue("saved");
  });

  it("keeps picked mentions when a render switching drafts is discarded", async () => {
    // A transition that suspends throws its render away: the box stays on
    // c1, so the mention picked there must still expand when it is sent.
    const onSend = vi.fn().mockResolvedValue(undefined);
    const never = new Promise<never>(() => undefined);
    let switchTo!: (channelId: string) => void;
    function Suspends({ when }: { when: boolean }): null {
      if (when) throw never;
      return null;
    }
    function Host() {
      const [channelId, setChannelId] = useState("c1");
      switchTo = (next) => startTransition(() => setChannelId(next));
      return (
        <Suspense fallback={null}>
          <Composer
            channelId={channelId}
            userId={1}
            onSend={onSend}
            members={[{ userId: "2", username: "minji" }]}
          />
          <Suspends when={channelId !== "c1"} />
        </Suspense>
      );
    }
    render(<Host />);
    fireEvent.change(combo(), {
      target: { value: "hi @min", selectionStart: 7 },
    });
    fireEvent.mouseDown(await screen.findByRole("option", { name: /minji/ }));
    await act(async () => switchTo("c2"));
    expect(combo()).toHaveValue("hi @minji ");
    // Typing on renders afresh, reading the picked mentions again.
    fireEvent.change(combo(), {
      target: { value: "hi @minji !", selectionStart: 11 },
    });
    fireEvent.keyDown(combo(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("hi @[minji](2) !");
  });

  it("loads the stored draft when the user resolves on an empty box", () => {
    seed("wafflebase:chat-draft:1:c1", "saved");
    const view = render(<Composer channelId="c1" onSend={vi.fn()} />);
    view.rerender(<Composer channelId="c1" userId={1} onSend={vi.fn()} />);
    expect(box()).toHaveValue("saved");
  });

  describe("autoFocus", () => {
    const atEnd = () => {
      const ta = box() as HTMLTextAreaElement;
      return ta.selectionStart === ta.value.length &&
        ta.selectionEnd === ta.value.length;
    };

    it("puts the caret after a restored draft", () => {
      seed("wafflebase:chat-draft:1:c1", "half a thought");
      render(<Composer channelId="c1" userId={1} onSend={vi.fn()} autoFocus />);
      expect(box()).toHaveFocus();
      expect(box()).toHaveValue("half a thought");
      expect(atEnd()).toBe(true);
    });
  });

  it("measures the limit after picked mentions expand", async () => {
    render(
      <Composer
        channelId="c1"
        onSend={vi.fn()}
        members={[{ userId: "123456", username: "minji" }]}
      />,
    );
    // `@minji` (6) becomes `@[minji](123456)` (16) on send.
    const prefix = "x".repeat(4000 - 7);
    fireEvent.change(combo(), {
      target: { value: `${prefix} @min`, selectionStart: prefix.length + 5 },
    });
    fireEvent.mouseDown(await screen.findByRole("option", { name: /minji/ }));
    // As typed it is exactly the limit; as sent it is ten over.
    expect(screen.getByText(/characters over the/)).toHaveTextContent(
      "10 characters over the",
    );
    expect(screen.getByRole("button", { name: /send message/i })).toBeDisabled();
  });

  it("is disabled with its reason", () => {
    render(
      <Composer
        channelId="c1"
        onSend={vi.fn()}
        disabledReason="This channel is archived."
      />,
    );
    expect(box()).toBeDisabled();
    expect(screen.getByText("This channel is archived.")).toBeInTheDocument();
  });

  it("tokenizes a picked mention on send", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(
      <Composer
        channelId="c1"
        onSend={onSend}
        members={[{ userId: "2", username: "minji" }]}
      />,
    );
    fireEvent.change(combo(), {
      target: { value: "hi @min", selectionStart: 7 },
    });
    fireEvent.mouseDown(await screen.findByRole("option", { name: /minji/ }));
    fireEvent.keyDown(combo(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("hi @[minji](2)");
  });

  it("never hands a sent message back; the caller owns failure", async () => {
    let done!: () => void;
    const onSend = vi.fn(() => new Promise<void>((r) => (done = r)));
    render(<Composer channelId="c1" onSend={onSend} />);
    type("gone");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box()).toHaveValue("");
    expect(window.localStorage.length).toBe(0);
    done();
    await vi.waitFor(() => expect(box()).toHaveValue(""));
  });

  describe("ArrowUp in an empty box", () => {
    it("asks to edit the last message", () => {
      const onArrowUp = vi.fn();
      render(
        <Composer channelId="c1" onSend={vi.fn()} onArrowUpWhenEmpty={onArrowUp} />,
      );
      const notPrevented = fireEvent.keyDown(box(), { key: "ArrowUp" });
      expect(onArrowUp).toHaveBeenCalledTimes(1);
      expect(notPrevented).toBe(false);
    });

    it("leaves ArrowUp alone with text, a modifier, or an IME composition", () => {
      const onArrowUp = vi.fn();
      render(
        <Composer channelId="c1" onSend={vi.fn()} onArrowUpWhenEmpty={onArrowUp} />,
      );
      fireEvent.keyDown(box(), { key: "ArrowUp", shiftKey: true });
      fireEvent.keyDown(box(), { key: "ArrowUp", metaKey: true });
      fireEvent.keyDown(box(), { key: "ArrowUp", isComposing: true });
      type("x");
      fireEvent.keyDown(box(), { key: "ArrowUp" });
      expect(onArrowUp).not.toHaveBeenCalled();
    });

    it("moves through mention suggestions instead while the list is open", async () => {
      const onArrowUp = vi.fn();
      render(
        <Composer
          channelId="c1"
          onSend={vi.fn()}
          members={[{ userId: "2", username: "minji" }]}
          onArrowUpWhenEmpty={onArrowUp}
        />,
      );
      fireEvent.change(combo(), { target: { value: "@", selectionStart: 1 } });
      await screen.findByRole("listbox");
      fireEvent.keyDown(combo(), { key: "ArrowUp" });
      expect(onArrowUp).not.toHaveBeenCalled();
    });
  });

  describe("keyboard hint", () => {
    const hint = () => screen.getByText(/Enter to send · Shift\+Enter for new line/);

    it("shows only while focused with something typed", () => {
      render(<Composer channelId="c1" onSend={vi.fn()} />);
      expect(hint()).toHaveClass("invisible");
      fireEvent.focus(box());
      expect(hint()).toHaveClass("invisible");
      type("hello");
      expect(hint()).not.toHaveClass("invisible");
      fireEvent.blur(box());
      expect(hint()).toHaveClass("invisible");
    });

    it("is hidden on a coarse pointer", () => {
      render(<Composer channelId="c1" onSend={vi.fn()} />);
      expect(hint()).toHaveClass("pointer-coarse:hidden");
    });
  });

  it("says before sending that a mentioned bot will not answer now", async () => {
    const offline = {
      userId: "9",
      username: "helper",
      kind: "bot" as const,
      reach: {
        label: "Offline",
        tone: "muted" as const,
        notice: "helper is offline. It will pick this up when its host listens again.",
      },
    };
    render(<Composer channelId="c1" onSend={vi.fn()} members={[offline]} />);
    const notice = /helper is offline/;
    fireEvent.change(combo(), { target: { value: "hi @hel", selectionStart: 7 } });
    expect(screen.queryByText(notice)).toBeNull();
    fireEvent.mouseDown(await screen.findByRole("option", { name: /helper/ }));
    expect(screen.getByText(notice).closest("[aria-live='polite']")).toBeTruthy();
  });

  it("speaks for a DM's bot without a mention", () => {
    const theirs = {
      userId: "9",
      username: "helper",
      kind: "bot" as const,
      reach: {
        label: "Owner only",
        tone: "muted" as const,
        notice: "Only alex can give helper work, so it won't answer you.",
      },
    };
    render(
      <Composer channelId="c1" onSend={vi.fn()} members={[theirs]} addressedBots={["9"]} />,
    );
    expect(screen.getByText(/Only alex can give helper work/)).toBeTruthy();
  });
  describe("markdown", () => {
    it("inserts a newline on Enter inside an open fence", () => {
      const onSend = vi.fn();
      render(<Composer channelId="c1" onSend={onSend} />);
      type("```ts");
      const event = fireEvent.keyDown(box(), { key: "Enter" });
      expect(onSend).not.toHaveBeenCalled();
      // Not prevented: the textarea inserts the newline itself.
      expect(event).toBe(true);
    });

    it("sends on Enter after the closing fence", () => {
      const onSend = vi.fn();
      render(<Composer channelId="c1" onSend={onSend} />);
      type("```\nnpm i\n```");
      fireEvent.keyDown(box(), { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith("```\nnpm i\n```");
    });

    it("sends on Mod+Enter inside a fence", () => {
      const onSend = vi.fn();
      render(<Composer channelId="c1" onSend={onSend} />);
      type("```\nunfinished");
      fireEvent.keyDown(box(), { key: "Enter", metaKey: true });
      expect(onSend).toHaveBeenCalledWith("```\nunfinished");
    });

    it("never sends on an IME Enter inside a fence either", () => {
      const onSend = vi.fn();
      render(<Composer channelId="c1" onSend={onSend} />);
      type("```\n한");
      fireEvent.keyDown(box(), { key: "Enter", metaKey: true, isComposing: true });
      expect(onSend).not.toHaveBeenCalled();
    });

    it("explains Enter while the caret is in a fence", () => {
      render(<Composer channelId="c1" onSend={vi.fn()} />);
      fireEvent.focus(box());
      type("```\nx");
      fireEvent.select(box());
      expect(screen.getByText(/Enter for new line in code/)).toBeInTheDocument();
    });

    it("keeps the @ list closed inside code", () => {
      render(
        <Composer
          channelId="c1"
          onSend={vi.fn()}
          members={[{ userId: "2", username: "minji" }]}
        />,
      );
      fireEvent.change(combo(), {
        target: { value: "see `@min", selectionStart: 9 },
      });
      expect(screen.queryByRole("option")).toBeNull();
    });

    it("does not tokenize a picked mention retyped inside backticks", async () => {
      const onSend = vi.fn().mockResolvedValue(undefined);
      render(
        <Composer
          channelId="c1"
          onSend={onSend}
          members={[{ userId: "2", username: "minji" }]}
        />,
      );
      fireEvent.change(combo(), {
        target: { value: "hi @min", selectionStart: 7 },
      });
      fireEvent.mouseDown(await screen.findByRole("option", { name: /minji/ }));
      fireEvent.change(combo(), {
        target: { value: "hi @minji `@minji`", selectionStart: 18 },
      });
      fireEvent.keyDown(combo(), { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith("hi @[minji](2) `@minji`");
    });

    it.each([
      [{ key: "b", code: "KeyB" }, "*"],
      [{ key: "i", code: "KeyI" }, "_"],
      [{ key: "x", code: "KeyX", shiftKey: true }, "~"],
      [{ key: "e", code: "KeyE" }, "`"],
    ])("wraps the selection on %j", async (keys, marker) => {
      render(<Composer channelId="c1" onSend={vi.fn()} />);
      type("make this bold");
      const ta = box() as HTMLTextAreaElement;
      ta.setSelectionRange(5, 9);
      fireEvent.keyDown(ta, { ...keys, ctrlKey: true });
      expect(ta).toHaveValue(`make ${marker}this${marker} bold`);
    });

    it("fences a multi-line selection on Mod+E", () => {
      render(<Composer channelId="c1" onSend={vi.fn()} />);
      type("a\nb");
      const ta = box() as HTMLTextAreaElement;
      ta.setSelectionRange(0, 3);
      fireEvent.keyDown(ta, { key: "e", code: "KeyE", metaKey: true });
      expect(ta).toHaveValue("```\na\nb\n```");
    });

    it("keeps Mod+B from reaching an editor underneath", () => {
      const editorBold = vi.fn();
      document.addEventListener("keydown", editorBold);
      try {
        render(<Composer channelId="c1" onSend={vi.fn()} />);
        type("x");
        fireEvent.keyDown(box(), { key: "b", code: "KeyB", metaKey: true });
        expect(editorBold).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener("keydown", editorBold);
      }
    });
  });

  describe("Send button", () => {
    const send = () => screen.getByRole("button", { name: /send message/i });

    it("keeps focus in the box when clicked or tapped", () => {
      render(<Composer channelId="c1" onSend={vi.fn()} />);
      type("hello");
      // A default-prevented pointerdown never moves focus to the button.
      expect(fireEvent.pointerDown(send())).toBe(false);
    });

    it("hands focus back to the box when pressed from the keyboard", async () => {
      const onSend = vi.fn().mockResolvedValue(undefined);
      render(<Composer channelId="c1" onSend={onSend} />);
      type("hello");
      send().focus();
      fireEvent.click(send());
      expect(onSend).toHaveBeenCalledWith("hello");
      expect(box()).toHaveFocus();
      await vi.waitFor(() => expect(send()).toBeDisabled());
    });

    it("is primary only in the box last typed in when both hold drafts", () => {
      render(
        <>
          <Composer channelId="c1" onSend={vi.fn()} placeholder="Message" />
          <Composer channelId="c1:thread:r" onSend={vi.fn()} placeholder="Reply…" />
        </>,
      );
      const [channelBox, threadBox] = [
        screen.getByRole("textbox", { name: "Message" }),
        screen.getByRole("textbox", { name: "Reply…" }),
      ];
      fireEvent.change(channelBox, { target: { value: "one" } });
      fireEvent.change(threadBox, { target: { value: "two" } });
      const [channelSend, threadSend] = screen.getAllByRole("button", {
        name: /send message/i,
      });
      fireEvent.focus(threadBox);
      expect(threadSend).toHaveClass("bg-primary");
      expect(channelSend).not.toHaveClass("bg-primary");
      expect(channelSend).toBeEnabled();
      fireEvent.focus(channelBox);
      expect(channelSend).toHaveClass("bg-primary");
      expect(threadSend).not.toHaveClass("bg-primary");
    });
  });

  describe("height", () => {
    it("is one row while empty, whatever the placeholder", () => {
      render(<Composer channelId="c1" onSend={vi.fn()} />);
      type("a");
      type("");
      expect((box() as HTMLTextAreaElement).style.height).toBe("");
    });

    it("is measured again when the box's width changes", () => {
      let resized!: () => void;
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(cb: () => void) {
            resized = cb;
          }
          observe() {}
          disconnect() {}
        },
      );
      try {
        render(<Composer channelId="c1" onSend={vi.fn()} />);
        type("a long line that wraps once the column narrows");
        const ta = box() as HTMLTextAreaElement;
        let width = 400;
        Object.defineProperty(ta, "clientWidth", { get: () => width });
        Object.defineProperty(ta, "scrollHeight", {
          get: () => (width < 300 ? 56 : 36),
        });
        // A height-only resize (its own growth) is ignored.
        act(() => resized());
        expect(ta.style.height).not.toBe("56px");
        width = 200;
        act(() => resized());
        expect(ta.style.height).toBe("56px");
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("sharing files", () => {
    const paste = (data: { files?: File[]; text?: string }) =>
      fireEvent.paste(box(), {
        clipboardData: {
          files: data.files ?? [],
          getData: (type: string) => (type === "text/plain" ? (data.text ?? "") : ""),
        },
      });

    it("uploads a pasted file as a document and puts its URL in the box", async () => {
      shareFile.mockResolvedValueOnce("http://localhost:3000/f/doc-1");
      render(<Composer channelId="c1" onSend={vi.fn()} workspaceId="ws" />);
      type("look");
      const file = new File(["x"], "shot.png", { type: "image/png" });
      expect(paste({ files: [file] })).toBe(false);
      expect(shareFile).toHaveBeenCalledWith("ws", file);
      expect(screen.getByRole("status")).toHaveTextContent("Uploading shot.png…");
      await vi.waitFor(() =>
        expect(box()).toHaveValue("look http://localhost:3000/f/doc-1 "),
      );
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("says so when an upload fails, and leaves the box alone", async () => {
      shareFile.mockRejectedValueOnce(new Error("File is larger than the 25 MB limit"));
      render(<Composer channelId="c1" onSend={vi.fn()} workspaceId="ws" />);
      paste({ files: [new File(["x"], "big.png")] });
      await vi.waitFor(() =>
        expect(toastError).toHaveBeenCalledWith("File is larger than the 25 MB limit"),
      );
      expect(box()).toHaveValue("");
    });

    it("uploads a dropped file", async () => {
      shareFile.mockResolvedValueOnce("http://localhost:3000/f/doc-2");
      render(<Composer channelId="c1" onSend={vi.fn()} workspaceId="ws" />);
      const file = new File(["x"], "notes.txt");
      const zone = box().parentElement!;
      const dataTransfer = { types: ["Files"], files: [file], dropEffect: "" };
      expect(fireEvent.dragOver(zone, { dataTransfer })).toBe(false);
      fireEvent.drop(zone, { dataTransfer });
      await vi.waitFor(() =>
        expect(box()).toHaveValue("http://localhost:3000/f/doc-2 "),
      );
    });

    it("uploads from the paperclip", async () => {
      shareFile.mockResolvedValueOnce("http://localhost:3000/f/doc-3");
      render(<Composer channelId="c1" onSend={vi.fn()} workspaceId="ws" />);
      expect(screen.getByRole("button", { name: "Upload a file" })).toBeInTheDocument();
      const file = new File(["x"], "a.pdf");
      fireEvent.change(screen.getByTestId("composer-file-input"), {
        target: { files: [file] },
      });
      expect(shareFile).toHaveBeenCalledWith("ws", file);
      await vi.waitFor(() =>
        expect(box()).toHaveValue("http://localhost:3000/f/doc-3 "),
      );
    });

    it("keeps a URL that lands after the reader moved on with the old draft", async () => {
      let resolve!: (url: string) => void;
      shareFile.mockReturnValueOnce(new Promise((r) => (resolve = r)));
      const view = render(
        <Composer channelId="c1" userId={1} onSend={vi.fn()} workspaceId="ws" />,
      );
      paste({ files: [new File(["x"], "a.png")] });
      view.rerender(
        <Composer channelId="c2" userId={1} onSend={vi.fn()} workspaceId="ws" />,
      );
      await act(async () => resolve("http://localhost:3000/f/doc-4"));
      expect(box()).toHaveValue("");
      view.rerender(
        <Composer channelId="c1" userId={1} onSend={vi.fn()} workspaceId="ws" />,
      );
      expect(box()).toHaveValue("http://localhost:3000/f/doc-4 ");
    });

    it("keeps every URL when uploads land together", async () => {
      shareFile
        .mockResolvedValueOnce("http://localhost:3000/f/a")
        .mockResolvedValueOnce("http://localhost:3000/f/b");
      render(<Composer channelId="c1" onSend={vi.fn()} workspaceId="ws" />);
      paste({ files: [new File(["x"], "a.png"), new File(["y"], "b.png")] });
      await vi.waitFor(() => expect(screen.queryByRole("status")).toBeNull());
      expect(box()).toHaveValue("http://localhost:3000/f/a http://localhost:3000/f/b ");
    });

    it("puts a URL in the box that took the draft's place", async () => {
      let resolve!: (url: string) => void;
      shareFile.mockReturnValueOnce(new Promise((r) => (resolve = r)));
      const view = render(
        <Composer key="one" channelId="c1" userId={1} onSend={vi.fn()} workspaceId="ws" />,
      );
      type("see");
      paste({ files: [new File(["x"], "a.png")] });
      // The conversation remounts (same channel, a new box).
      view.rerender(
        <Composer key="two" channelId="c1" userId={1} onSend={vi.fn()} workspaceId="ws" />,
      );
      await act(async () => resolve("http://localhost:3000/f/doc-5"));
      expect(box()).toHaveValue("see http://localhost:3000/f/doc-5 ");
    });

    it("offers no upload without a workspace, and pastes files as usual", () => {
      render(<Composer channelId="c1" onSend={vi.fn()} />);
      expect(screen.queryByRole("button", { name: "Upload a file" })).toBeNull();
      expect(paste({ files: [new File(["x"], "a.png")] })).toBe(true);
      expect(shareFile).not.toHaveBeenCalled();
    });

    it("turns a URL pasted over a selection into a named link", () => {
      const onType = vi.fn();
      render(<Composer channelId="c1" onSend={vi.fn()} onType={onType} />);
      type("see the plan here");
      const ta = box() as HTMLTextAreaElement;
      ta.setSelectionRange(8, 12);
      expect(paste({ text: "https://example.com/plan" })).toBe(false);
      expect(ta).toHaveValue("see the [plan](https://example.com/plan) here");
      expect(onType).toHaveBeenLastCalledWith(ta.value);
    });

    it("pastes text as usual without a selection or a URL", () => {
      render(<Composer channelId="c1" onSend={vi.fn()} />);
      type("see the plan");
      const ta = box() as HTMLTextAreaElement;
      ta.setSelectionRange(4, 4);
      expect(paste({ text: "https://example.com" })).toBe(true);
      ta.setSelectionRange(0, 3);
      expect(paste({ text: "not a url" })).toBe(true);
    });
  });
});

/** matchMedia answering yes to the queries containing one of `on`. */
function stubMedia(...on: string[]) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: on.some((q) => query.includes(q)),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
}

describe("Composer on a touch screen", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("leaves Return to the textarea and sends with the button or Mod+Enter", () => {
    stubMedia("pointer: coarse");
    const onSend = vi.fn();
    render(<Composer channelId="c1" userId={1} onSend={onSend} />);
    type("one");
    // Not prevented: the textarea breaks the line itself.
    expect(fireEvent.keyDown(box(), { key: "Enter" })).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    // An Enter the IME commits with is never a send, Mod or not.
    fireEvent.keyDown(box(), { key: "Enter", metaKey: true, isComposing: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(onSend).toHaveBeenCalledWith("one");
  });

  it("sends with Mod+Enter", () => {
    stubMedia("pointer: coarse");
    const onSend = vi.fn();
    render(<Composer channelId="c1" userId={1} onSend={onSend} />);
    type("two");
    fireEvent.keyDown(box(), { key: "Enter", metaKey: true });
    expect(onSend).toHaveBeenCalledWith("two");
  });

  it("still picks a mention with Return", () => {
    stubMedia("pointer: coarse");
    const onSend = vi.fn();
    render(
      <Composer
        channelId="c1"
        userId={1}
        onSend={onSend}
        members={[{ userId: "2", username: "minji" }]}
      />,
    );
    fireEvent.change(combo(), { target: { value: "@min", selectionStart: 4 } });
    fireEvent.keyDown(combo(), { key: "Enter" });
    expect(combo()).toHaveValue("@minji ");
    expect(onSend).not.toHaveBeenCalled();
  });
});
