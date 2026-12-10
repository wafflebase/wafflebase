import { useRef, useState, type RefObject } from "react";
import { IconMoodSmile } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";
import { cn } from "@/lib/utils";
import { warmEmojiPicker } from "./emoji-picker-loader";
import { ReactionPicker } from "./reaction-picker";
import { useEmojiRecents } from "./use-reactions";

interface EmojiInsertButtonProps {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Called with the box's new text after an insert. */
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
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
}: EmojiInsertButtonProps) {
  const [open, setOpen] = useState(false);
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
  const insert = (emoji: string) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const [start, end] = range.current;
    const value = ta.value;
    const caret = start + emoji.length;
    onChange(value.slice(0, start) + emoji + value.slice(end));
    range.current = [caret, caret];
  };

  // The picker hangs from the button's top edge.
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Insert emoji"
        title="Insert emoji"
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
          onClose={() => {
            setOpen(false);
            backToBox(range.current[0]);
          }}
          onPick={insert}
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
  onClose,
  onPick,
}: {
  coarse: boolean;
  onClose: () => void;
  onPick: (emoji: string, keepOpen: boolean) => void;
}) {
  const recents = useEmojiRecents();
  return (
    <ReactionPicker
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      recents={recents.data ?? []}
      coarse={coarse}
      label="Insert emoji"
      returnFocus={false}
      onPick={onPick}
    >
      <span aria-hidden className="pointer-events-none absolute top-0 right-0 size-0" />
    </ReactionPicker>
  );
}
