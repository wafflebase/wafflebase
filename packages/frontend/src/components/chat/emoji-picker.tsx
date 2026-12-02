import { useId, useRef, useState, type KeyboardEvent } from "react";
import { EmojiPicker, type SkinTone } from "frimousse";
import { cn } from "@/lib/utils";
import { loadSkinTone, saveSkinTone } from "./skin-tone";

/*
 * The emoji picker (docs/design/chat-reactions.md § The picker). The only
 * importer of `frimousse`, and loaded lazily (`emoji-picker-lazy.tsx`), so
 * neither the library nor its data is in any eager chunk. Every part is
 * styled with app tokens; the dataset is our own copy of `emojibase-data`
 * (`emojibaseAssets` in vite.config.ts), so no request leaves the app.
 */

/** Where `emojibaseAssets` serves `<locale>/data.json` from. */
export const EMOJIBASE_URL = `/emoji/${__EMOJIBASE_VERSION__}`;

export interface EmojiPickerPanelProps {
  /** The reader's recently used emoji, newest first. */
  recents: readonly string[];
  /**
   * An emoji was picked. `keepOpen` when Shift was held, to add several
   * without reopening.
   */
  onPick: (emoji: string, keepOpen: boolean) => void;
  /** A coarse pointer: 44px cells, 8 columns, a 16px search box. */
  coarse?: boolean;
}

const TONES: Exclude<SkinTone, "none">[] = [
  "light",
  "medium-light",
  "medium",
  "medium-dark",
  "dark",
];

export default function EmojiPickerPanel({
  recents,
  onPick,
  coarse = false,
}: EmojiPickerPanelProps) {
  const [skinTone, setSkinTone] = useState<SkinTone>(loadSkinTone);
  const [search, setSearch] = useState("");
  // Shift held on the pick (Shift+Enter, Shift+click): keep the picker open.
  const shift = useRef(false);
  const listId = useId();
  const cell = coarse ? "size-11" : "size-9";

  const pick = (emoji: string) => onPick(emoji, shift.current);
  const noteShift = (e: { shiftKey: boolean }) => {
    shift.current = e.shiftKey;
  };

  return (
    <EmojiPicker.Root
      className="isolate flex h-full w-full flex-col"
      columns={coarse ? 8 : 9}
      skinTone={skinTone}
      emojibaseUrl={EMOJIBASE_URL}
      onEmojiSelect={({ emoji }) => pick(emoji)}
      onKeyDownCapture={(e: KeyboardEvent) => noteShift(e)}
      onPointerDownCapture={noteShift}
    >
      <div className="flex items-center gap-2 border-b p-2">
        <EmojiPicker.Search
          aria-label="Search emoji"
          aria-controls={listId}
          placeholder="Search emoji"
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={cn(
            "h-8 min-w-0 flex-1 rounded-md border border-input-border bg-transparent px-2 text-sm outline-none",
            "placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
            coarse && "h-11 text-base",
          )}
        />
        <EmojiPicker.SkinTone>
          {({ skinToneVariations }) => (
            <button
              type="button"
              aria-label="Skin tone"
              title="Skin tone"
              className={cn(
                "inline-flex shrink-0 items-center justify-center rounded-md text-lg outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50",
                coarse ? "size-11" : "size-8",
              )}
              onClick={() => {
                const i = skinTone === "none" ? -1 : TONES.indexOf(skinTone);
                const next: SkinTone = i + 1 < TONES.length ? TONES[i + 1] : "none";
                setSkinTone(next);
                saveSkinTone(next);
              }}
            >
              {skinToneVariations.find((v) => v.skinTone === skinTone)?.emoji ??
                "✋"}
            </button>
          )}
        </EmojiPicker.SkinTone>
      </div>
      {recents.length > 0 && search === "" && (
        <div className="border-b px-2 pt-1.5 pb-1">
          <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">
            Recently used
          </p>
          <div role="group" aria-label="Recently used" className="flex flex-wrap">
            {recents.slice(0, coarse ? 8 : 9).map((emoji) => (
              <button
                key={emoji}
                type="button"
                className={cn(
                  "inline-flex items-center justify-center rounded-md text-xl outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  cell,
                )}
                onClick={(e) => onPick(emoji, e.shiftKey)}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}
      <EmojiPicker.Viewport className="relative min-h-0 flex-1 outline-none">
        <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
          Loading emoji…
        </EmojiPicker.Loading>
        <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-muted-foreground">
          {({ search: s }) => <>No emoji match “{s}”</>}
        </EmojiPicker.Empty>
        <EmojiPicker.List
          id={listId}
          aria-label="Emoji"
          className="select-none pb-1.5"
          components={{
            CategoryHeader: ({ category, ...props }) => (
              <div
                {...props}
                className="bg-popover px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground"
              >
                {category.label}
              </div>
            ),
            Row: ({ children, ...props }) => (
              <div {...props} className="scroll-my-1.5 px-1.5">
                {children}
              </div>
            ),
            Emoji: ({ emoji, ...props }) => (
              <button
                {...props}
                aria-label={emoji.label}
                className={cn(
                  "inline-flex items-center justify-center rounded-md text-xl data-[active]:bg-muted",
                  cell,
                )}
              >
                {emoji.emoji}
              </button>
            ),
          }}
        />
      </EmojiPicker.Viewport>
      <EmojiPicker.ActiveEmoji>
        {({ emoji }) => (
          // The footer names the active emoji; polite, so a screen reader
          // hears what the arrows landed on while focus stays in the search.
          <div
            aria-live="polite"
            className="flex h-9 shrink-0 items-center gap-2 border-t px-3 text-xs text-muted-foreground"
          >
            {emoji ? (
              <>
                <span aria-hidden className="text-lg">
                  {emoji.emoji}
                </span>
                <span className="truncate">{emoji.label}</span>
              </>
            ) : (
              <span>Pick an emoji · Shift to add several</span>
            )}
          </div>
        )}
      </EmojiPicker.ActiveEmoji>
    </EmojiPicker.Root>
  );
}
