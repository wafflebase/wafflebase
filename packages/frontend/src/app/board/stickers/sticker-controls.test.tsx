import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { setLocale } from "@wafflebase/core/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BoardStickerTool, BoardStickerTray } from "./sticker-controls";
import { createStickerTool } from "./sticker-tool";
import { BOARD_STICKERS } from "./catalog";

// A small catalogue of its own, so the tests do not depend on the artwork.
vi.mock("./catalog", () => ({
  STICKER_CATEGORIES: ["animals", "food"],
  BOARD_STICKERS: [
    { id: "dolphin", category: "animals", name: "Dolphin", w: 1, h: 1 },
    { id: "red-octopus", category: "animals", name: "Red octopus", w: 1, h: 1 },
    { id: "unnamed-pie", category: "food", name: "Unnamed pie", w: 1, h: 1 },
  ],
  stickerPath: (id: string) => `/stickers/trazo/${id}.svg`,
}));
vi.mock("./messages", async () => {
  const { defineMessages } = await import("@wafflebase/core/i18n");
  return {
    stickersMessages: defineMessages({
      en: {
        sticker: "Sticker",
        stickers: "Stickers",
        categories: { animals: "Animals", food: "Food" },
        names: { dolphin: "Dolphin", "red-octopus": "Red octopus" },
      },
      ko: {
        sticker: "꾸미기 스티커",
        stickers: "꾸미기 스티커",
        categories: { animals: "동물", food: "음식" },
        names: { dolphin: "돌고래", "red-octopus": "빨간 문어" },
      },
    }),
  };
});

const button = (name: string) => screen.getByRole("button", { name });
const pressed = (name: string) => button(name).getAttribute("aria-pressed");

function setup(tool = createStickerTool(), disabled = false) {
  render(
    <TooltipProvider>
      <BoardStickerTool tool={tool} disabled={disabled} />
      <BoardStickerTray tool={tool} disabled={disabled} />
    </TooltipProvider>,
  );
  return tool;
}

afterEach(() => setLocale("en"));

describe("BoardStickerTool", () => {
  it("toggles the tool and follows it", async () => {
    const tool = setup();
    expect(pressed("Sticker")).toBe("false");
    await userEvent.click(button("Sticker"));
    expect(tool.get()).toBe(true);
    expect(pressed("Sticker")).toBe("true");
    act(() => tool.set(false));
    expect(pressed("Sticker")).toBe("false");
  });
});

describe("BoardStickerTray", () => {
  it("shows one category at a time, and switching picks nothing", async () => {
    const tool = setup();
    expect(pressed("Animals")).toBe("true");
    expect(button("Dolphin")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unnamed pie" })).toBeNull();
    await userEvent.click(button("Food"));
    expect(pressed("Food")).toBe("true");
    expect(pressed("Animals")).toBe("false");
    // No translation: falls back to the catalogue's name.
    expect(within(screen.getByRole("group", { name: "Food" })).getByRole("button", { name: "Unnamed pie" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Dolphin" })).toBeNull();
    expect(tool.getState().sticker.id).toBe("dolphin");
  });

  it("picks a sticker, and keeps it chosen when pressed again", async () => {
    const tool = setup();
    for (let i = 0; i < 2; i++) {
      await userEvent.click(button("Red octopus"));
      expect(tool.getState()).toMatchObject({ armed: true, sticker: { id: "red-octopus" } });
      expect(pressed("Red octopus")).toBe("true");
      expect(pressed("Dolphin")).toBe("false");
    }
  });

  it("opens on the current sticker's category", () => {
    const tool = createStickerTool();
    tool.pick(BOARD_STICKERS[2]);
    setup(tool);
    expect(pressed("Food")).toBe("true");
    expect(pressed("Unnamed pie")).toBe("true");
  });

  it("draws each sticker as a decorative, undraggable, lazy image", () => {
    setup();
    const img = button("Dolphin").querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/stickers/trazo/dolphin.svg");
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.getAttribute("draggable")).toBe("false");
  });

  it("is named in Korean", () => {
    setLocale("ko");
    setup();
    for (const name of ["꾸미기 스티커", "동물", "돌고래"]) expect(button(name)).toBeTruthy();
  });

  it("disables every button", () => {
    setup(undefined, true);
    for (const b of screen.getAllByRole("button")) {
      expect((b as HTMLButtonElement).disabled).toBe(true);
    }
  });
});
