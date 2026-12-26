import { lazy, Suspense, useRef, type ReactNode } from 'react';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@/components/ui/popover';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';
import { focusSurface } from '@/lib/focus-surface';
import { loadEmojiPicker } from './emoji-picker-loader';
import type { CustomEmojiSet } from './use-custom-emoji';
import { emojiMessages } from './emoji.messages';

/*
 * The shell around the emoji picker: a popover on a fine pointer, a bottom
 * sheet on a coarse one. The picker itself (`emoji-picker.tsx`, the only
 * importer of `frimousse`) is a lazy chunk, and its dataset a non-JS asset
 * fetched on first open, so neither grows any eager chunk.
 */

const EmojiPickerPanel = lazy(loadEmojiPicker);

interface ReactionPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recents: readonly string[];
  /**
   * A Unicode emoji or `custom:<id>`. `keepOpen` when Shift was held: add
   * several without reopening.
   */
  onPick: (emoji: string, keepOpen: boolean) => void;
  /** The workspace's custom emoji, offered in the picker's Workspace row. */
  custom?: CustomEmojiSet;
  /**
   * The Workspace row's Add emoji. The caller closes the picker and opens
   * the upload dialog.
   */
  onAddEmoji?: () => void;
  coarse: boolean;
  /** What a popover hangs from. */
  children: ReactNode;
  /** The surface's name; "Insert emoji" when opened from a text box. */
  label?: string;
  /**
   * Give focus back to whatever had it on open (the default). A text box's
   * ☺ passes false and puts the caret back itself.
   */
  returnFocus?: boolean;
}

/**
 * Holds the 352 × 360 space while the chunk loads: the search box's place,
 * then a status line.
 */
function Skeleton() {
  const t = emojiMessages().picker;
  return (
    <div className="flex h-full flex-col">
      <div className="border-b p-2">
        <div
          aria-hidden
          className="flex h-8 w-full items-center rounded-md border border-input-border px-2 text-sm text-muted-foreground"
        >
          {t.search}
        </div>
      </div>
      <div
        role="status"
        className="flex flex-1 items-center justify-center text-sm text-muted-foreground"
      >
        {t.loading}
      </div>
    </div>
  );
}

export function ReactionPicker({
  open,
  onOpenChange,
  recents,
  onPick,
  custom,
  onAddEmoji,
  coarse,
  children,
  label: labelProp,
  returnFocus = true,
}: ReactionPickerProps) {
  const t = emojiMessages().picker;
  const label = labelProp ?? t.addReaction;
  // Whatever had focus when the picker opened gets it back on close: the
  // Add-reaction button, the row (R), or the composer (Mod+Shift+\).
  const opener = useRef<HTMLElement | null>(null);
  const remember = () => {
    opener.current = document.activeElement as HTMLElement | null;
  };
  const restore = (e: Event) => {
    const el = opener.current;
    opener.current = null;
    if (!returnFocus) {
      e.preventDefault();
      return;
    }
    if (el && el.isConnected) {
      e.preventDefault();
      el.focus({ preventScroll: true });
    }
  };
  const panel = (
    <Suspense fallback={<Skeleton />}>
      <EmojiPickerPanel
        recents={recents}
        coarse={coarse}
        custom={custom}
        onAddEmoji={onAddEmoji}
        onPick={(emoji, keepOpen) => {
          onPick(emoji, keepOpen);
          if (!keepOpen) onOpenChange(false);
        }}
      />
    </Suspense>
  );

  if (coarse) {
    return (
      <>
        {children}
        <Sheet open={open} onOpenChange={onOpenChange}>
          <SheetContent
            side="bottom"
            // The sheet itself, not its search box: focusing that would raise
            // the keyboard over the emoji.
            onOpenAutoFocus={(e) => {
              remember();
              focusSurface(e);
            }}
            onCloseAutoFocus={restore}
            className="h-[70dvh] max-h-[70dvh] gap-0 overflow-hidden rounded-t-xl p-0 pt-12 pb-[env(safe-area-inset-bottom)]"
          >
            <SheetTitle className="sr-only">{label}</SheetTitle>
            <SheetDescription className="sr-only">
              {t.sheetDescription}
            </SheetDescription>
            {panel}
          </SheetContent>
        </Sheet>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>{children}</PopoverAnchor>
      <PopoverContent
        align="end"
        collisionPadding={16}
        aria-label={label}
        onOpenAutoFocus={remember}
        onCloseAutoFocus={restore}
        className="h-[360px] w-[352px] max-w-[calc(100vw-32px)] overflow-hidden p-0"
      >
        {panel}
      </PopoverContent>
    </Popover>
  );
}
