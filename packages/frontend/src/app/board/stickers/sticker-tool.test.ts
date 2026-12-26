import { describe, expect, it, vi } from "vitest";
import { BOARD_STICKERS } from "./catalog";
import { createStickerTool } from "./sticker-tool";

describe("createStickerTool", () => {
  it("starts disarmed on the first sticker", () => {
    const tool = createStickerTool();
    expect(tool.getState()).toEqual({ armed: false, sticker: BOARD_STICKERS[0] });
  });

  it("arms with the picked sticker and keeps it when disarmed", () => {
    const tool = createStickerTool();
    tool.pick(BOARD_STICKERS[1]);
    expect(tool.get()).toBe(true);
    tool.set(false);
    expect(tool.getState()).toEqual({ armed: false, sticker: BOARD_STICKERS[1] });
  });

  it("notifies only on a change", () => {
    const tool = createStickerTool();
    const cb = vi.fn();
    const off = tool.subscribe(cb);
    tool.set(false);
    expect(cb).not.toHaveBeenCalled();
    tool.set(true);
    tool.pick(tool.getState().sticker);
    expect(cb).toHaveBeenCalledTimes(1);
    off();
    tool.set(false);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
