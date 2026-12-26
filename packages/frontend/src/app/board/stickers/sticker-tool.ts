import { BOARD_STICKERS, type BoardSticker } from "./catalog";

export interface StickerToolState {
  readonly armed: boolean;
  /** What the next click places. Kept while disarmed, so re-arming resumes it. */
  readonly sticker: BoardSticker;
}

/**
 * The Sticker tool: board-local state like the hand tool (`board-hand.ts`),
 * since the slides editor has no notion of it. While armed, every click
 * places one sticker (`sticker-placement.ts`) and the tray is up.
 */
export interface StickerTool {
  /** Whether the tool is armed; `get` / `set` match the board's other toggles. */
  get(): boolean;
  set(on: boolean): void;
  /** Immutable snapshot; a new object only when something changed. */
  getState(): StickerToolState;
  /** Choose a sticker and arm the tool with it. */
  pick(sticker: BoardSticker): void;
  subscribe(cb: () => void): () => void;
}

export function createStickerTool(): StickerTool {
  let state: StickerToolState = { armed: false, sticker: BOARD_STICKERS[0] };
  const listeners = new Set<() => void>();
  const update = (next: StickerToolState) => {
    if (next.armed === state.armed && next.sticker === state.sticker) return;
    state = next;
    for (const cb of listeners) cb();
  };
  return {
    get: () => state.armed,
    set: (armed) => update({ ...state, armed }),
    getState: () => state,
    pick: (sticker) => update({ armed: true, sticker }),
    subscribe: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
