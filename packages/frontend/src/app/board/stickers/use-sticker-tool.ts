import { useSyncExternalStore } from "react";
import type { StickerTool, StickerToolState } from "./sticker-tool";

const noop = () => () => undefined;

/** The Sticker tool's state as React state; `null` without a tool. */
export function useStickerTool(tool: StickerTool | null | undefined): StickerToolState | null {
  return useSyncExternalStore(
    tool ? tool.subscribe : noop,
    () => tool?.getState() ?? null,
  );
}
