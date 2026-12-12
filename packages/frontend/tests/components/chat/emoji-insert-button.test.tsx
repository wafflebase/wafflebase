import { useRef, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/chat/reaction-picker", () => ({
  // The picker's own behavior is tested elsewhere; this one picks on click.
  ReactionPicker: ({
    open,
    label,
    recents,
    onPick,
    onOpenChange,
  }: {
    open: boolean;
    label?: string;
    recents: string[];
    onPick: (emoji: string, keepOpen: boolean) => void;
    onOpenChange: (open: boolean) => void;
  }) =>
    open ? (
      <div role="dialog" aria-label={label}>
        <span>{recents.join(",")}</span>
        <button
          type="button"
          onClick={(e) => {
            onPick("🎉", e.shiftKey);
            if (!e.shiftKey) onOpenChange(false);
          }}
        >
          party
        </button>
        <button
          type="button"
          onClick={() => {
            onPick("custom:11111111-1111-4111-8111-111111111111", false);
            onOpenChange(false);
          }}
        >
          shipit
        </button>
      </div>
    ) : null,
}));
vi.mock("@/api/chat-reactions", async (importActual) => ({
  ...(await importActual<typeof import("@/api/chat-reactions")>()),
  fetchEmojiRecents: () => Promise.resolve(["✅"]),
}));

import { EmojiInsertButton } from "@/components/chat/emoji-insert-button";
import { chatKeys } from "@/components/chat/chat-cache";

function Harness({
  initial,
  workspaceId,
}: {
  initial: string;
  workspaceId?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initial);
  return (
    <>
      <textarea
        ref={ref}
        aria-label="Body"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <EmojiInsertButton
        textareaRef={ref}
        onChange={setText}
        workspaceId={workspaceId}
      />
    </>
  );
}

function renderHarness(initial: string, workspaceId?: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(chatKeys.customEmoji("w1"), [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "shipit",
      url: "/api/v1/workspaces/w1/images/a.png",
      createdBy: null,
      createdAt: "2026-12-01T00:00:00.000Z",
    },
  ]);
  render(
    <QueryClientProvider client={client}>
      <Harness initial={initial} workspaceId={workspaceId} />
    </QueryClientProvider>,
  );
  return screen.getByLabelText("Body") as HTMLTextAreaElement;
}

const flushFrames = () =>
  act(
    () => new Promise<void>((r) => requestAnimationFrame(() => r())),
  );

describe("EmojiInsertButton", () => {
  it("inserts at the caret, over the selection, and puts focus back", async () => {
    const box = renderHarness("hello world");
    box.setSelectionRange(6, 11);

    fireEvent.click(screen.getByRole("button", { name: "Insert emoji" }));
    const dialog = await screen.findByRole("dialog", { name: "Insert emoji" });
    // The recents load once the picker opens.
    expect(await screen.findByText("✅")).toBeInTheDocument();
    expect(dialog).toContainElement(screen.getByText("✅"));
    fireEvent.click(screen.getByRole("button", { name: "party" }));
    await flushFrames();

    expect(box).toHaveValue("hello 🎉");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(box);
    expect(box.selectionStart).toBe("hello 🎉".length);
  });

  it("adds several in a row while Shift keeps it open", async () => {
    const box = renderHarness("a");
    box.setSelectionRange(1, 1);

    fireEvent.click(screen.getByRole("button", { name: "Insert emoji" }));
    fireEvent.click(await screen.findByRole("button", { name: "party" }), {
      shiftKey: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "party" }));
    await flushFrames();

    expect(box).toHaveValue("a🎉🎉");
    expect(box.selectionStart).toBe("a🎉🎉".length);
  });

  it("inserts a custom emoji as :name: and a space, spaced from a word", async () => {
    const box = renderHarness("ship it", "w1");
    box.setSelectionRange(7, 7);

    fireEvent.click(screen.getByRole("button", { name: "Insert emoji" }));
    fireEvent.click(await screen.findByRole("button", { name: "shipit" }));
    await flushFrames();

    expect(box).toHaveValue("ship it :shipit: ");
    expect(box.selectionStart).toBe("ship it :shipit: ".length);
  });

  it("inserts :name: at a line start without a leading space", async () => {
    const box = renderHarness("", "w1");
    fireEvent.click(screen.getByRole("button", { name: "Insert emoji" }));
    fireEvent.click(await screen.findByRole("button", { name: "shipit" }));
    await flushFrames();
    expect(box).toHaveValue(":shipit: ");
  });
});
