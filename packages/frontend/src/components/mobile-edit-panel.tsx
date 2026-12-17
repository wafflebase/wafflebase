import { useCallback, useEffect, useRef, useState } from "react";
import { IconCheck, IconX } from "@tabler/icons-react";
import { useKeyboardOffset } from "../hooks/use-keyboard-offset";
import { toolbarMessages } from "@/components/toolbar.messages";

const MaxLines = 4;
const LineHeight = 20;

interface MobileEditPanelProps {
  cellRef: string;
  initialValue: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
  onValueChange?: (value: string) => void;
}

export function MobileEditPanel({
  cellRef,
  initialValue,
  onCommit,
  onCancel,
  onValueChange,
}: MobileEditPanelProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(initialValue);
  const keyboardOffset = useKeyboardOffset();

  const autoGrow = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, LineHeight * MaxLines)}px`;
  }, []);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  useEffect(() => {
    const el = textareaRef.current;
    if (el) {
      el.focus({ preventScroll: true });
      el.setSelectionRange(0, el.value.length);
      autoGrow();
    }
  }, [autoGrow]);

  const handleCommit = useCallback(() => {
    onCommit(value);
  }, [onCommit, value]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    },
    [onCancel],
  );

  return (
    <div
      className="fixed inset-x-0 z-50 border-t bg-background px-2 py-1.5 shadow-lg"
      style={{
        bottom: keyboardOffset,
        paddingBottom: keyboardOffset > 0 ? 6 : `max(var(--safe-bottom), 6px)`,
      }}
    >
      <div className="flex items-start gap-2">
        <span className="mt-1 pointer-coarse:mt-3 shrink-0 rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
          {cellRef}
        </span>
        <textarea
          ref={textareaRef}
          aria-label={toolbarMessages().cellEditor.edit(cellRef)}
          className="min-w-0 flex-1 resize-none rounded border border-input-border bg-background px-2 py-1 pointer-coarse:min-h-11 pointer-coarse:py-2.5 text-base leading-5 outline-none focus:ring-1 focus:ring-ring"
          rows={1}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            onValueChange?.(e.target.value);
            autoGrow();
          }}
          onKeyDown={handleKeyDown}
        />
        <button
          type="button"
          className={PANEL_BUTTON_CLASS + " text-muted-foreground"}
          onClick={onCancel}
          aria-label={toolbarMessages().cellEditor.cancel}
        >
          <IconX size={18} />
        </button>
        <button
          type="button"
          className={PANEL_BUTTON_CLASS + " text-primary"}
          onClick={handleCommit}
          aria-label={toolbarMessages().cellEditor.confirm}
        >
          <IconCheck size={18} />
        </button>
      </div>
    </div>
  );
}

/*
 * Cancel / Confirm sit level with the one-line textarea: 28px beside its
 * 30px box for a cursor, and 44px beside a 44px box on a coarse pointer,
 * which is every phone this panel shows on. Hover is the zinc wash for
 * both: Confirm's syrup glyph is the bar's one accent, and a syrup hover
 * wash would be a second.
 */
const PANEL_BUTTON_CLASS =
  "mt-px pointer-coarse:mt-0 inline-flex size-7 pointer-coarse:size-11 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-muted";
