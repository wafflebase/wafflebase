import { useEffect } from "react";
import type { Shortcode } from "@wafflebase/core/emoji";

import { cn } from "@/lib/utils";
import { CustomEmojiImage } from "./emoji-glyph";
import type { ShortcodeItem } from "./shortcode-data";
import { emojiMessages } from "./emoji.messages";

interface ShortcodeListboxProps {
  id: string;
  optionId: (index: number) => string;
  open: boolean;
  items: ShortcodeItem[];
  /** The emoji a standard row shows, in the reader's skin tone. */
  emojiOf: (s: Shortcode) => string;
  activeIndex: number;
  onPick: (item: ShortcodeItem) => void;
}

/**
 * The `:` suggestion list `useShortcodeAutocomplete` renders: the same
 * combobox pattern as the `@` list (`MentionListbox`). Focus stays in the
 * textarea, a click lands on `mousedown`, and the result count is announced
 * from a live region that stays mounted.
 */
export function ShortcodeListbox({
  id,
  optionId,
  open,
  items,
  emojiOf,
  activeIndex,
  onPick,
}: ShortcodeListboxProps) {
  const count = open ? items.length : 0;
  useEffect(() => {
    if (!open) return;
    document.getElementById(optionId(activeIndex))?.scrollIntoView?.({
      block: "nearest",
    });
  }, [open, activeIndex, optionId]);
  return (
    <>
      <span aria-live="polite" className="sr-only">
        {count === 0 ? "" : emojiMessages().suggestions.found(count)}
      </span>
      {open && (
        <ul
          id={id}
          role="listbox"
          aria-label={emojiMessages().suggestions.label}
          className="absolute bottom-full left-0 z-50 mb-1 max-h-48 w-64 overflow-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {items.map((s, i) => (
            <li
              key={`${s.kind}:${s.name}`}
              id={optionId(i)}
              role="option"
              aria-selected={i === activeIndex}
              onMouseDown={(e) => {
                e.preventDefault();
                onPick(s);
              }}
              className={cn(
                "flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm pointer-coarse:min-h-11",
                i === activeIndex ? "bg-accent" : "hover:bg-accent",
              )}
            >
              <span aria-hidden="true" className="w-6 shrink-0 text-center text-lg leading-none">
                {s.kind === "custom" ? (
                  <CustomEmojiImage emoji={s.emoji} />
                ) : (
                  emojiOf(s.shortcode)
                )}
              </span>
              <span className="truncate">:{s.name}:</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
