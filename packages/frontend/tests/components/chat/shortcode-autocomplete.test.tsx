import { useRef, useState, type KeyboardEvent } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Shortcode } from "@wafflebase/core/emoji";

const NAMES: Shortcode[] = [
  { name: "+1", emoji: "👍", skins: ["👍🏻", "👍🏼", "👍🏽", "👍🏾", "👍🏿"] },
  { name: "thumbsdown", emoji: "👎" },
  { name: "thumbsup", emoji: "👍" },
  { name: "joy", emoji: "😂" },
  { name: "joy_cat", emoji: "😹" },
  { name: "tada", emoji: "🎉" },
];

vi.mock("@/components/chat/shortcode-data", async (importActual) => {
  const actual =
    await importActual<typeof import("@/components/chat/shortcode-data")>();
  return {
    ...actual,
    peekShortcodes: () => null,
    loadShortcodes: () => Promise.resolve(NAMES),
  };
});

import { useMentionAutocomplete } from "@/components/chat/use-mention-autocomplete";
import { useShortcodeAutocomplete } from "@/components/chat/use-shortcode-autocomplete";
import { Composer } from "@/components/chat/composer";

const MEMBERS = [{ userId: "1", username: "alice" }];

function Harness({
  onKeyDown,
  members = MEMBERS,
  workspaceId,
}: {
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  members?: typeof MEMBERS;
  workspaceId?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const m = useMentionAutocomplete({
    textareaRef: ref,
    onChange: setText,
    members,
    onKeyDown,
  });
  const s = useShortcodeAutocomplete({
    textareaRef: ref,
    onChange: setText,
    inner: m.inputProps,
    workspaceId,
  });
  return (
    <div className="relative">
      <textarea ref={ref} value={text} aria-label="Body" {...s.inputProps} />
      {m.listbox}
      {s.listbox}
    </div>
  );
}

const input = () => screen.getByLabelText("Body") as HTMLTextAreaElement;
/** Type `value` with the caret at its end; lets the names load. */
async function typeAt(value: string) {
  await act(async () => {
    fireEvent.change(input(), {
      target: { value, selectionStart: value.length },
    });
  });
}
const options = () =>
  screen.queryAllByRole("option").map((o) => o.textContent);

afterEach(() => {
  try {
    localStorage.clear();
  } catch {
    // jsdom has it.
  }
});

describe("useShortcodeAutocomplete", () => {
  it("opens on a colon and two characters, exact name first", async () => {
    render(<Harness />);
    await typeAt("so :jo");
    expect(screen.getByRole("listbox", { name: "Emoji suggestions" }))
      .toBeInTheDocument();
    expect(options()).toEqual(["😂:joy:", "😹:joy_cat:"]);
    const listbox = screen.getByRole("listbox");
    expect(input()).toHaveAttribute("aria-expanded", "true");
    expect(input()).toHaveAttribute("aria-controls", listbox.id);
    expect(screen.getByText("2 emoji found")).toHaveAttribute(
      "aria-live",
      "polite",
    );
  });

  it("ranks the reader's recents, then popular emoji, before name order", async () => {
    const client = new QueryClient();
    client.setQueryData(["chat", "emoji-recent"], ["😹"]);
    render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>,
    );
    await typeAt(":jo");
    expect(options()).toEqual(["😹:joy_cat:", "😂:joy:"]);
  });

  it("offers 👍 before 👎 to a reader with no recents", async () => {
    render(<Harness />);
    await typeAt(":thu");
    expect(options()).toEqual(["👍:thumbsup:", "👎:thumbsdown:"]);
  });

  it("stays closed for times, URLs and one character", async () => {
    render(<Harness />);
    await typeAt("at 10:30");
    await typeAt("see https://ex");
    await typeAt(":j");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("stays closed inside code", async () => {
    render(<Harness />);
    await typeAt("run `:jo");
    expect(screen.queryByRole("listbox")).toBeNull();
    await typeAt("```\n:jo");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("picks on Enter with the emoji, not the code", async () => {
    const onKeyDown = vi.fn();
    render(<Harness onKeyDown={onKeyDown} />);
    await typeAt("so :jo");
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(input()).toHaveValue("so 😹 ");
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox", { name: "Emoji suggestions" }))
      .toBeNull();
  });

  it("picks on Tab and by click", async () => {
    render(<Harness />);
    await typeAt(":ta");
    fireEvent.keyDown(input(), { key: "Tab" });
    expect(input()).toHaveValue("🎉 ");
    await typeAt("🎉 :jo");
    fireEvent.mouseDown(screen.getByRole("option", { name: ":joy_cat:" }));
    expect(input()).toHaveValue("🎉 😹 ");
  });

  it("uses the picker's skin tone", async () => {
    localStorage.setItem("wafflebase.chat.skinTone", "medium");
    render(<Harness />);
    await typeAt(":+1");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(input()).toHaveValue("👍🏽 ");
  });

  it("turns an exact closed name into its emoji", async () => {
    render(<Harness />);
    await typeAt("yay :ta");
    await typeAt("yay :tada:");
    expect(input()).toHaveValue("yay 🎉");
    // An unknown name is just text.
    await typeAt("yay 🎉 :nope:");
    expect(input()).toHaveValue("yay 🎉 :nope:");
  });

  it("passes Enter on when the list is closed", async () => {
    const onKeyDown = vi.fn();
    render(<Harness onKeyDown={onKeyDown} />);
    await typeAt("hello");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape without the consumer seeing it", async () => {
    const onKeyDown = vi.fn();
    render(<Harness onKeyDown={onKeyDown} />);
    await typeAt(":jo");
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it("leaves an IME composition alone", async () => {
    const onKeyDown = vi.fn();
    render(<Harness onKeyDown={onKeyDown} />);
    await typeAt(":jo");
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    expect(input()).toHaveValue(":jo");
    fireEvent.compositionStart(input());
    await typeAt(":joy");
    expect(screen.queryByRole("listbox")).toBeNull();
    await typeAt(":tada:");
    expect(input()).toHaveValue(":tada:");
  });

  it("leaves the @ list in charge of its own keys", async () => {
    render(<Harness />);
    await typeAt("@al");
    expect(screen.getByRole("listbox", { name: "Mention suggestions" }))
      .toBeInTheDocument();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(input()).toHaveValue("@alice ");
  });

  it("lets the Composer's Enter pick while open and send once closed", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<Composer channelId="c1" onSend={onSend} placeholder="Message" />);
    const box = screen.getByRole("textbox", { name: "Message" });
    await act(async () => {
      fireEvent.change(box, {
        target: { value: "ship it :ta", selectionStart: 11 },
      });
    });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box).toHaveValue("ship it 🎉 ");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("ship it 🎉");
    expect(
      screen.getByRole("button", { name: "Insert emoji" }),
    ).toBeInTheDocument();
  });

  describe("custom emoji", () => {
    const emoji = (id: string, name: string) => ({
      id,
      name,
      url: `/emoji/${name}.png`,
      createdBy: null,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    function renderCustom(workspaceId?: string) {
      const client = new QueryClient();
      client.setQueryData(
        ["chat", "custom-emoji", "w1"],
        [emoji("e2", "jolly"), emoji("e1", "ojo"), emoji("e3", "shipit")],
      );
      render(
        <QueryClientProvider client={client}>
          <Harness workspaceId={workspaceId} />
        </QueryClientProvider>,
      );
    }

    it("joins the suggestions, first within each match group", async () => {
      renderCustom("w1");
      await typeAt("so :jo");
      expect(options()).toEqual([
        ":jolly:",
        "😂:joy:",
        "😹:joy_cat:",
        ":ojo:",
      ]);
      const img = screen
        .getByRole("option", { name: ":jolly:" })
        .querySelector("img.custom-emoji");
      expect(img).toHaveAttribute("alt", ":jolly:");
      await typeAt("so :shipit");
      expect(options()).toEqual([":shipit:"]);
    });

    it("stays out of the list without a workspace", async () => {
      renderCustom();
      await typeAt(":jo");
      expect(options()).toEqual(["😂:joy:", "😹:joy_cat:"]);
    });

    it("inserts :name: and a space when picked", async () => {
      renderCustom("w1");
      await typeAt("so :jo");
      fireEvent.keyDown(input(), { key: "Enter" });
      expect(input()).toHaveValue("so :jolly: ");
      await typeAt("so :jolly: :sh");
      fireEvent.mouseDown(screen.getByRole("option", { name: ":shipit:" }));
      expect(input()).toHaveValue("so :jolly: :shipit: ");
    });

    it("leaves an exact closed name as typed and closes the list", async () => {
      renderCustom("w1");
      await typeAt("ship :shipi");
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      await typeAt("ship :shipit:");
      expect(input()).toHaveValue("ship :shipit:");
      expect(screen.queryByRole("listbox")).toBeNull();
      // Lowercased, since the body syntax reads lowercase names only.
      await typeAt("ship :SHIPIT:");
      expect(input()).toHaveValue("ship :shipit:");
    });
  });

  it("works where nobody can be mentioned", async () => {
    render(<Harness members={[]} />);
    expect(screen.getByRole("textbox", { name: "Body" })).toBeInTheDocument();
    await typeAt(":ta");
    expect(screen.getByRole("combobox", { name: "Body" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});
