import { useRef, useState, type RefObject } from "react";
import { IconMoodSmile } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";
import { cn } from "@/lib/utils";
import { AddEmojiDialog } from "./add-emoji-dialog";
import { warmEmojiPicker } from "./emoji-picker-loader";
import { ReactionPicker } from "./reaction-picker";
import { emojiMessages } from "./emoji.messages";
import { resolveCustomKey, useCustomEmoji } from "./use-custom-emoji";
import { useEmojiRecents } from "./use-reactions";

interface EmojiInsertButtonProps {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Called with the box's new text after an insert. */
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  /**
   * The workspace whose custom emoji the picker offers; a pick inserts
   * `:name: `. Without one the picker is Unicode only.
   */
  workspaceId?: string;
}

/**
 * Where a custom emoji's `:name:` needs a space before it: the body syntax
 * opens one only at the start, after whitespace, or after `(`.
 */
function needsLeadingSpace(before: string): boolean {
  return before !== "" && !/[\s(]$/.test(before);
}

/**
 * ☺ beside a chat text box (docs/design/chat-reactions.md § Composer, R3):
 * opens the reaction picker in insert mode. A pick puts the emoji at the
 * caret (over any selection) and focus goes back to the box with the caret
 * after it; Shift keeps the picker open for several.
 */
export function EmojiInsertButton({
  textareaRef,
  onChange,
  disabled,
  className,
  workspaceId,
}: EmojiInsertButtonProps) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [coarse, setCoarse] = useState(false);
  // Where the next pick goes: the box's selection when the picker opened,
  // moved past each insert while it stays open.
  const range = useRef<[number, number]>([0, 0]);

  const openPicker = () => {
    const ta = textareaRef.current;
    const end = ta?.value.length ?? 0;
    range.current = [ta?.selectionStart ?? end, ta?.selectionEnd ?? end];
    setCoarse(isCoarsePointer());
    setOpen(true);
  };

  const backToBox = (caret: number) => {
    const ta = textareaRef.current;
    if (!ta) return;
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(caret, caret);
    });
  };

  // The picker closes itself unless Shift was held; closing restores focus.
  // `text` is a Unicode emoji, or a custom one's `:name: `.
  const insert = (text: string) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const [start, end] = range.current;
    const value = ta.value;
    const before = value.slice(0, start);
    const piece =
      text.startsWith(":") && needsLeadingSpace(before) ? ` ${text}` : text;
    const caret = start + piece.length;
    onChange(before + piece + value.slice(end));
    range.current = [caret, caret];
  };

  // The picker hangs from the button's top edge.
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={emojiMessages().picker.insert}
        title={emojiMessages().picker.insert}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onPointerEnter={warmEmojiPicker}
        onFocus={warmEmojiPicker}
        onClick={openPicker}
        className="size-8 pointer-coarse:size-11"
      >
        <IconMoodSmile />
      </Button>
      {open && (
        <InsertPicker
          coarse={coarse}
          workspaceId={workspaceId}
          onClose={() => {
            setOpen(false);
            backToBox(range.current[0]);
          }}
          onPick={insert}
          onAddEmoji={
            workspaceId
              ? () => {
                  setOpen(false);
                  setAdding(true);
                }
              : undefined
          }
        />
      )}
      {workspaceId && (
        <AddEmojiDialog
          workspaceId={workspaceId}
          open={adding}
          onOpenChange={(next) => {
            setAdding(next);
            if (!next) backToBox(range.current[0]);
          }}
        />
      )}
    </span>
  );
}

/**
 * Mounted only while open, so the recents query (and its provider) is
 * needed only once someone asks for the picker.
 */
function InsertPicker({
  coarse,
  workspaceId,
  onClose,
  onPick,
  onAddEmoji,
}: {
  coarse: boolean;
  workspaceId?: string;
  onClose: () => void;
  /** A Unicode emoji, or a custom one as `:name: `. */
  onPick: (text: string, keepOpen: boolean) => void;
  onAddEmoji?: () => void;
}) {
  const recents = useEmojiRecents();
  const custom = useCustomEmoji(workspaceId);
  return (
    <ReactionPicker
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      recents={recents.data ?? []}
      custom={custom}
      coarse={coarse}
      label={emojiMessages().picker.insert}
      returnFocus={false}
      onPick={(emoji, keepOpen) => {
        // A body names a custom emoji by name; the space lets the next
        // word, or the next pick, start clear of the closing colon.
        const named = resolveCustomKey(custom, emoji);
        if (named === null) return;
        onPick(named ? `:${named.name}: ` : emoji, keepOpen);
      }}
      onAddEmoji={onAddEmoji}
    >
      <span aria-hidden className="pointer-events-none absolute top-0 right-0 size-0" />
    </ReactionPicker>
  );
}
