import { useId, useRef, useState, type KeyboardEvent } from "react";
import { EmojiPicker, type SkinTone } from "frimousse";
import { IconPlus } from "@tabler/icons-react";
import { customEmojiKey } from "@wafflebase/core/emoji";
import { cn } from "@/lib/utils";
import { CustomEmojiImage, EmojiGlyph } from "./emoji-glyph";
import { emojiMessages } from "./emoji.messages";
import { loadSkinTone, saveSkinTone } from "./skin-tone";
import {
  NO_CUSTOM_EMOJI,
  usableEmoji,
  type CustomEmojiSet,
} from "./use-custom-emoji";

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
   * An emoji was picked: a Unicode emoji, or `custom:<id>` for one of the
   * workspace's own. `keepOpen` when Shift was held, to add several without
   * reopening.
   */
  onPick: (emoji: string, keepOpen: boolean) => void;
  /** A coarse pointer: 44px cells, 8 columns, a 16px search box. */
  coarse?: boolean;
  /** The workspace's custom emoji, offered in a Workspace section. */
  custom?: CustomEmojiSet;
  /** Ends the Workspace section with Add emoji, which calls this. */
  onAddEmoji?: () => void;
}

/** The search text as a custom name fragment: `:ship` and `ship:` match too. */
function nameQuery(search: string): string {
  return search.trim().toLowerCase().replace(/^:+|:+$/g, "");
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
  custom = NO_CUSTOM_EMOJI,
  onAddEmoji,
}: EmojiPickerPanelProps) {
  const t = emojiMessages().picker;
  const [skinTone, setSkinTone] = useState<SkinTone>(loadSkinTone);
  const [search, setSearch] = useState("");
  // Shift held on the pick (Shift+Enter, Shift+click): keep the picker open.
  const shift = useRef(false);
  const listId = useId();
  const cell = coarse ? "size-11" : "size-9";
  // Recents span workspaces; another workspace's custom emoji is not here.
  const usable = usableEmoji(custom, recents);
  const query = nameQuery(search);
  const workspace = query
    ? custom.list.filter((e) => e.name.includes(query))
    : custom.list;
  // While searching, only matches; otherwise the section is where Add
  // emoji lives, so it shows even before the workspace has any.
  const showWorkspace = query
    ? workspace.length > 0
    : workspace.length > 0 || !!onAddEmoji;
  const cellButton = cn(
    "inline-flex items-center justify-center rounded-md outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50",
    cell,
  );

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
          aria-label={t.search}
          aria-controls={listId}
          placeholder={t.search}
          // On a touch screen the keyboard would cover the emoji to pick from.
          autoFocus={!coarse}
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
              aria-label={t.skinTone}
              title={t.skinTone}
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
      {usable.length > 0 && search === "" && (
        <div className="border-b px-2 pt-1.5 pb-1">
          <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">
            {t.recent}
          </p>
          <div role="group" aria-label={t.recent} className="flex flex-wrap">
            {usable.slice(0, coarse ? 8 : 9).map((emoji) => (
              <button
                key={emoji}
                type="button"
                className={cn(cellButton, "text-xl")}
                onClick={(e) => onPick(emoji, e.shiftKey)}
              >
                <EmojiGlyph emoji={emoji} set={custom} />
              </button>
            ))}
          </div>
        </div>
      )}
      {showWorkspace && (
        <div className="border-b px-2 pt-1.5 pb-1">
          <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">
            {t.workspace}
          </p>
          {/* Two rows, then it scrolls: a workspace can hold hundreds. */}
          <div
            role="group"
            aria-label={t.workspace}
            className={cn(
              "flex flex-wrap overflow-y-auto",
              coarse ? "max-h-[5.5rem]" : "max-h-[4.5rem]",
            )}
          >
            {workspace.map((emoji) => (
              <button
                key={emoji.id}
                type="button"
                aria-label={`:${emoji.name}:`}
                className={cellButton}
                onClick={(e) => onPick(customEmojiKey(emoji.id), e.shiftKey)}
              >
                <CustomEmojiImage
                  emoji={emoji}
                  className={coarse ? "size-7" : "size-6"}
                />
              </button>
            ))}
            {onAddEmoji && (
              <button
                type="button"
                aria-label={t.add}
                title={t.add}
                className={cn(cellButton, "text-muted-foreground")}
                onClick={onAddEmoji}
              >
                <IconPlus aria-hidden className="size-5" />
              </button>
            )}
          </div>
        </div>
      )}
      <EmojiPicker.Viewport className="relative min-h-0 flex-1 outline-none">
        <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
          {t.loading}
        </EmojiPicker.Loading>
        <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-muted-foreground">
          {({ search: s }) => <>{t.noMatch(s)}</>}
        </EmojiPicker.Empty>
        <EmojiPicker.List
          id={listId}
          aria-label={t.list}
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
              <span>{t.footer}</span>
            )}
          </div>
        )}
      </EmojiPicker.ActiveEmoji>
    </EmojiPicker.Root>
  );
}
