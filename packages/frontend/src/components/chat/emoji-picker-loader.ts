/*
 * The emoji picker's lazy entry (docs/design/chat-reactions.md § The
 * picker). `emoji-picker.tsx` is reached only through this dynamic import,
 * so neither `frimousse` nor the dataset lands in an eager chunk.
 */

export const loadEmojiPicker = () => import('./emoji-picker');

let warmed = false;

/**
 * Start loading the picker before it is opened — on hover or focus of an
 * Add-reaction control — so the first open is usually ready: its chunk and
 * its dataset (the browser keeps the response for the library's own fetch).
 */
export function warmEmojiPicker(): void {
  if (warmed) return;
  warmed = true;
  void loadEmojiPicker().catch(() => {
    warmed = false;
  });
  if (typeof fetch === 'function') {
    void fetch(`/emoji/${__EMOJIBASE_VERSION__}/en/data.json`).catch(() => {});
  }
}
