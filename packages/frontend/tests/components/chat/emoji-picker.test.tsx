import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EmojiPickerPanel, {
  EMOJIBASE_URL,
} from "@/components/chat/emoji-picker";
import { loadSkinTone, saveSkinTone } from "@/components/chat/skin-tone";
import { indexCustomEmoji } from "@/components/chat/use-custom-emoji";
import type { CustomEmojiDto } from "@/api/chat-emoji";

beforeEach(() => {
  // The dataset never arrives here: the wrapper's own parts are under test.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  try {
    localStorage.clear();
  } catch {
    // jsdom always has it; a stubbed one may not.
  }
});

describe("EmojiPickerPanel", () => {
  it("self-hosts the dataset under the pinned version", () => {
    expect(EMOJIBASE_URL).toBe(`/emoji/${__EMOJIBASE_VERSION__}`);
  });

  it("puts Recently used above the library's list, and picks from it", () => {
    const onPick = vi.fn();
    render(<EmojiPickerPanel recents={["✅", "👀"]} onPick={onPick} />);

    const recent = screen.getByRole("group", { name: "Recently used" });
    const search = screen.getByRole("searchbox", { name: "Search emoji" });
    expect(
      search.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "✅" }));
    expect(onPick).toHaveBeenCalledWith("✅", false);
    fireEvent.click(screen.getByRole("button", { name: "👀" }), {
      shiftKey: true,
    });
    expect(onPick).toHaveBeenLastCalledWith("👀", true);
  });

  it("takes focus for its search, but not on a touch screen", () => {
    const { unmount } = render(<EmojiPickerPanel recents={[]} onPick={vi.fn()} />);
    expect(screen.getByRole("searchbox")).toHaveFocus();
    unmount();
    render(<EmojiPickerPanel recents={[]} onPick={vi.fn()} coarse />);
    expect(screen.getByRole("searchbox")).not.toHaveFocus();
  });

  it("hides Recently used while searching", () => {
    render(<EmojiPickerPanel recents={["✅"]} onPick={vi.fn()} />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search emoji" }), {
      target: { value: "party" },
    });
    expect(screen.queryByRole("group", { name: "Recently used" })).toBeNull();
  });

  it("remembers the skin tone across opens", () => {
    const { unmount } = render(
      <EmojiPickerPanel recents={[]} onPick={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Skin tone" }));
    unmount();
    expect(loadSkinTone()).toBe("light");
  });
});

const SHIPIT = "11111111-1111-4111-8111-111111111111";
const PARROT = "22222222-2222-4222-8222-222222222222";
const FOREIGN = "33333333-3333-4333-8333-333333333333";
const emoji = (id: string, name: string): CustomEmojiDto => ({
  id,
  name,
  url: `/api/v1/workspaces/w1/images/${id}.png`,
  createdBy: null,
  createdAt: "2026-12-01T00:00:00.000Z",
});
const custom = indexCustomEmoji([
  emoji(PARROT, "party-parrot"),
  emoji(SHIPIT, "shipit"),
]);

describe("EmojiPickerPanel's Workspace section", () => {
  it("offers the workspace's emoji after Recently used and picks custom:<id>", () => {
    const onPick = vi.fn();
    render(
      <EmojiPickerPanel recents={["✅"]} custom={custom} onPick={onPick} />,
    );
    const recent = screen.getByRole("group", { name: "Recently used" });
    const workspace = screen.getByRole("group", { name: "Workspace" });
    expect(
      recent.compareDocumentPosition(workspace) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const ship = screen.getByRole("button", { name: ":shipit:" });
    expect(workspace).toContainElement(ship);
    expect(ship.querySelector("img")).toHaveAttribute("alt", ":shipit:");

    fireEvent.click(ship);
    expect(onPick).toHaveBeenCalledWith(`custom:${SHIPIT}`, false);
    fireEvent.click(screen.getByRole("button", { name: ":party-parrot:" }), {
      shiftKey: true,
    });
    expect(onPick).toHaveBeenLastCalledWith(`custom:${PARROT}`, true);
  });

  it("filters by name while searching, and hides with no match", () => {
    render(<EmojiPickerPanel recents={[]} custom={custom} onPick={vi.fn()} />);
    const search = screen.getByRole("searchbox", { name: "Search emoji" });

    fireEvent.change(search, { target: { value: ":PARR" } });
    const workspace = screen.getByRole("group", { name: "Workspace" });
    expect(
      [...workspace.querySelectorAll("button")].map((b) =>
        b.getAttribute("aria-label"),
      ),
    ).toEqual([":party-parrot:"]);

    fireEvent.change(search, { target: { value: "zebra" } });
    expect(screen.queryByRole("group", { name: "Workspace" })).toBeNull();
  });

  it("ends with Add emoji, shown even before the workspace has any", () => {
    const onAddEmoji = vi.fn();
    render(
      <EmojiPickerPanel recents={[]} onPick={vi.fn()} onAddEmoji={onAddEmoji} />,
    );
    const workspace = screen.getByRole("group", { name: "Workspace" });
    fireEvent.click(within(workspace).getByRole("button", { name: "Add emoji" }));
    expect(onAddEmoji).toHaveBeenCalled();
  });

  it("has no Workspace section without emoji or Add emoji", () => {
    render(<EmojiPickerPanel recents={[]} onPick={vi.fn()} />);
    expect(screen.queryByRole("group", { name: "Workspace" })).toBeNull();
  });

  it("draws a custom recent as its image and drops another workspace's", () => {
    render(
      <EmojiPickerPanel
        recents={[`custom:${FOREIGN}`, `custom:${SHIPIT}`, "✅"]}
        custom={custom}
        onPick={vi.fn()}
      />,
    );
    const recent = screen.getByRole("group", { name: "Recently used" });
    const buttons = [...recent.querySelectorAll("button")];
    expect(buttons).toHaveLength(2);
    expect(buttons[0].querySelector("img")).toHaveAttribute("alt", ":shipit:");
    expect(buttons[1]).toHaveTextContent("✅");
  });
});

describe("skin tone storage", () => {
  it("survives a localStorage that throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(loadSkinTone()).toBe("none");
    expect(() => saveSkinTone("dark")).not.toThrow();
    expect(() =>
      render(<EmojiPickerPanel recents={[]} onPick={vi.fn()} />),
    ).not.toThrow();
  });

  it("ignores a value it did not write", () => {
    localStorage.setItem("wafflebase.chat.skinTone", "purple");
    expect(loadSkinTone()).toBe("none");
  });
});
