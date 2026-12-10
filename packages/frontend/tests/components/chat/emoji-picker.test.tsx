import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EmojiPickerPanel, {
  EMOJIBASE_URL,
} from "@/components/chat/emoji-picker";
import { loadSkinTone, saveSkinTone } from "@/components/chat/skin-tone";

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
