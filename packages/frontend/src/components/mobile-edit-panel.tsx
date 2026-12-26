import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  insertReference,
  isReferenceInsertPosition,
} from "@wafflebase/sheets";
import { IconCheck, IconCornerDownLeft, IconX } from "@tabler/icons-react";
import { toolbarMessages } from "@/components/toolbar.messages";

const MaxLines = 4;
const LineHeight = 20;

/** What a phone keyboard hides behind its symbol layers. */
const FORMULA_KEYS = ["=", "(", ")", ":", ",", "+", "-", "*", "/"];
const FORMULA_FUNCTIONS = ["SUM", "AVERAGE", "COUNT", "IF", "MAX", "MIN"];

export interface MobileEditPanelHandle {
  /**
   * Puts a tapped cell's reference into the formula. Returns false when the
   * text is not a formula waiting for one, so the tap leaves the cell.
   */
  insertReference: (reference: string) => boolean;
  insertFunction: (name: string) => void;
}

interface MobileEditPanelProps {
  ref?: Ref<MobileEditPanelHandle>;
  /** The panel's box, for the grid to make room for it. */
  panelRef?: Ref<HTMLDivElement>;
  cellRef: string;
  initialValue: string;
  /**
   * Changes when the panel is opened on a cell, the same one or the next. The
   * panel takes the new value without remounting: a new field would drop the
   * software keyboard between rows.
   */
  session: number;
  onCommit: (value: string) => void;
  /**
   * Return: commit and move to the row below, which changes `session`.
   * Resolves to false when the value was rejected and the panel stays put.
   */
  onCommitAndNext: (value: string) => Promise<boolean>;
  onCancel: () => void;
  onValueChange?: (value: string) => void;
}

export function MobileEditPanel({
  ref,
  panelRef,
  cellRef,
  initialValue,
  session,
  onCommit,
  onCommitAndNext,
  onCancel,
  onValueChange,
}: MobileEditPanelProps) {
  const t = toolbarMessages().cellEditor;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(initialValue);
  const shownSessionRef = useRef(session);
  /**
   * The values Return was pressed on while an earlier one was still being
   * committed; null when none is. Committing is asynchronous, and typing does
   * not wait for it.
   */
  const queuedRef = useRef<string[] | null>(null);
  /**
   * What was typed ahead of a value that was then rejected: the queue, and the
   * text in the field. It follows once the rejected value is corrected.
   */
  const heldRef = useRef<{ queue: string[]; typed: string } | null>(null);
  /** The cell the field last took over, and whether to select its value. */
  const [opened, setOpened] = useState({ session, select: true });
  /** Where the caret goes once an inserted text has rendered. */
  const caretRef = useRef<number | null>(null);
  /** Where a tap put the last reference, while nothing was typed since. */
  const tappedRef = useRef<{ start: number; end: number } | null>(null);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, LineHeight * MaxLines)}px`;
    if (caretRef.current !== null) {
      el.setSelectionRange(caretRef.current, caretRef.current);
      caretRef.current = null;
    }
  }, [value]);

  const commitAndNext = useCallback(
    (text: string) => {
      queuedRef.current ??= [];
      onCommitAndNext(text)
        .catch(() => false)
        .then((advanced) => {
          if (advanced) return;
          heldRef.current = {
            queue: queuedRef.current ?? [],
            typed: textareaRef.current?.value ?? "",
          };
          queuedRef.current = null;
          setValue(text);
        });
    },
    [onCommitAndNext],
  );

  // The panel was opened on a cell: take its value, unless the user has typed
  // ahead for it since Return.
  useLayoutEffect(() => {
    if (shownSessionRef.current === session) return;
    shownSessionRef.current = session;
    const next = queuedRef.current?.shift();
    if (next !== undefined) {
      commitAndNext(next);
      return;
    }
    const typed = queuedRef.current ? textareaRef.current?.value : "";
    queuedRef.current = null;
    heldRef.current = null;
    if (typed) onValueChange?.(typed);
    else setValue(initialValue);
    setOpened({ session, select: !typed });
  }, [session, initialValue, commitAndNext, onValueChange]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    tappedRef.current = null;
    el.focus({ preventScroll: true });
    if (!opened.select) return;
    // Typing replaces a value, and continues a formula.
    const end = el.value.length;
    el.setSelectionRange(el.value.startsWith("=") ? end : 0, end);
  }, [opened]);

  const change = useCallback(
    (next: string, caret?: number) => {
      tappedRef.current = null;
      if (caret !== undefined) caretRef.current = caret;
      setValue(next);
      // Until the next cell opens, this is not the shown cell's value.
      if (!queuedRef.current) onValueChange?.(next);
    },
    [onValueChange],
  );

  const insertText = useCallback(
    (text: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const { value: current, selectionStart, selectionEnd } = el;
      change(
        current.slice(0, selectionStart) + text + current.slice(selectionEnd),
        selectionStart + text.length,
      );
      el.focus({ preventScroll: true });
    },
    [change],
  );

  useImperativeHandle(
    ref,
    () => ({
      insertReference: (reference) => {
        const el = textareaRef.current;
        if (!el) return false;
        const { value: current, selectionStart, selectionEnd } = el;
        const tapped = tappedRef.current;
        const retap = tapped?.end === selectionEnd ? tapped : null;
        // Resting on a reference the user wrote is not waiting for another
        // one: a tap there means the edit is finished.
        const waiting =
          isReferenceInsertPosition(current, selectionEnd) &&
          !/[\p{L}\p{N}_$]/u.test(current.charAt(selectionEnd - 1));
        if (!retap && !waiting) return false;
        const { text, start, end } = insertReference(
          current,
          { start: selectionStart, end: selectionEnd },
          reference,
          retap,
        );
        change(text, end);
        tappedRef.current = { start, end };
        return true;
      },
      insertFunction: (name) => {
        const el = textareaRef.current;
        if (!el) return;
        if (el.value.startsWith("=")) insertText(`${name}(`);
        else change(`=${name}(`, name.length + 2);
        el.focus({ preventScroll: true });
      },
    }),
    [change, insertText],
  );

  // A phone keyboard's Return reports no reliable `keydown` (an IME sends
  // `Unidentified`); `beforeinput` names the line break it is about to make.
  // Listened to natively because React's `onBeforeInput` is another event.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const onBeforeInput = (e: InputEvent) => {
      if (
        e.inputType !== "insertLineBreak" &&
        e.inputType !== "insertParagraph"
      ) {
        return;
      }
      e.preventDefault();
      const text = el.value;
      const held = heldRef.current;
      heldRef.current = null;
      setValue(held?.typed ?? "");
      if (queuedRef.current) {
        queuedRef.current.push(text);
        return;
      }
      if (held) queuedRef.current = held.queue;
      commitAndNext(text);
    };
    el.addEventListener("beforeinput", onBeforeInput);
    return () => el.removeEventListener("beforeinput", onBeforeInput);
  }, [commitAndNext]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    } else if (
      e.key === "Enter" &&
      !e.nativeEvent.isComposing &&
      (e.altKey || e.metaKey || e.ctrlKey)
    ) {
      // The grid's own in-cell line break, from a hardware keyboard.
      e.preventDefault();
      insertText("\n");
    }
  };

  return (
    <div
      ref={panelRef}
      data-slot="mobile-edit-panel"
      className="fixed inset-x-0 bottom-(--keyboard-inset) z-50 border-t bg-background px-2 pt-1.5 pb-[max(var(--safe-bottom),6px)] shadow-lg"
      // A press on a key or button must not take focus: that would lower the
      // keyboard and lose the caret the key inserts at.
      onMouseDown={(e) => {
        if (e.target !== textareaRef.current) e.preventDefault();
      }}
    >
      {value.startsWith("=") && (
        <div
          role="toolbar"
          aria-label={t.formulaKeys}
          className="-mx-2 mb-1.5 flex gap-1 overflow-x-auto px-2 [scrollbar-width:none]"
        >
          {FORMULA_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              className={FORMULA_KEY_CLASS}
              onClick={() => insertText(key)}
            >
              {key}
            </button>
          ))}
          {FORMULA_FUNCTIONS.map((name) => (
            <button
              key={name}
              type="button"
              className={FORMULA_KEY_CLASS}
              onClick={() => insertText(`${name}(`)}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-start gap-2">
        <span className="mt-1 pointer-coarse:mt-3 shrink-0 rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
          {cellRef}
        </span>
        <textarea
          ref={textareaRef}
          aria-label={t.edit(cellRef)}
          className="min-w-0 flex-1 resize-none rounded border border-input-border bg-background px-2 py-1 pointer-coarse:min-h-11 pointer-coarse:py-2.5 text-base leading-5 outline-none focus:ring-1 focus:ring-ring"
          rows={1}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="next"
          value={value}
          onChange={(e) => change(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        <div className="flex shrink-0">
          <button
            type="button"
            className={PANEL_BUTTON_CLASS + " text-muted-foreground"}
            onClick={() => insertText("\n")}
            aria-label={t.newLine}
          >
            <IconCornerDownLeft size={18} />
          </button>
          <button
            type="button"
            className={PANEL_BUTTON_CLASS + " text-muted-foreground"}
            onClick={onCancel}
            aria-label={t.cancel}
          >
            <IconX size={18} />
          </button>
          <button
            type="button"
            className={PANEL_BUTTON_CLASS + " text-primary"}
            onClick={() => {
              if (!queuedRef.current) onCommit(value);
            }}
            aria-label={t.confirm}
          >
            <IconCheck size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}

/*
 * The buttons sit level with the one-line textarea: 28px beside its 30px box
 * for a cursor, and 44px beside a 44px box on a coarse pointer, which is
 * every phone this panel shows on. Hover is the zinc wash for all: Confirm's
 * syrup glyph is the bar's one accent, and a syrup hover wash would be a
 * second. Pixels, not rem: at a 200% text size rem buttons leave the field
 * one character wide.
 */
const PANEL_BUTTON_CLASS =
  "mt-px pointer-coarse:mt-0 inline-flex size-7 pointer-coarse:size-[44px] shrink-0 cursor-pointer items-center justify-center rounded hover:bg-muted";

const FORMULA_KEY_CLASS =
  "inline-flex h-8 min-w-8 pointer-coarse:h-[44px] pointer-coarse:min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded bg-muted px-2 font-mono text-sm active:bg-accent";
