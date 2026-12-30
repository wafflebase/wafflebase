import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { EditorAPI, SpellError } from "@wafflebase/docs";
import {
  IconLink,
  IconScissors,
  IconCopy,
  IconClipboard,
  IconMessages,
} from "@tabler/icons-react";
import { InsertCommentMenuItem } from "./comments/InsertCommentMenuItem";
import { ariaKeyShortcuts, formatCombo } from "@wafflebase/core/keymap";
import { docsShortcut } from "@wafflebase/docs";
import {
  handleMenuKeyDown,
  handleMenuPointerMove,
} from "@/components/menu-focus";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";
import { docsMessages } from "./messages";
import { placeClearOf, visibleHeight } from "./visible-height";

interface Props {
  editor: EditorAPI | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  readOnly?: boolean;
  /**
   * Whether this session can create a comment at all, apart from having a
   * selection — `useDocsComments().canComment`. Required rather than
   * defaulted so a caller has to answer it: the menu only knows whether
   * commenting is available, never why, and an unanswered question here
   * is how the row came to be offered to an anonymous share-link editor.
   */
  canComment: boolean;
  /** Called when the user picks "Add comment". Should run beginCompose. */
  onInsertComment: () => void;
  /**
   * "Send to chat", given the right-clicked point (for a bare caret, whose
   * block is the one under the pointer). Omitted where there is no chat
   * panel to send to. Not a write, so a read-only editor offers it too.
   */
  onSendToChat?: (point: MenuPosition) => void;
}

interface MenuPosition {
  x: number;
  y: number;
}

type SuggestionsState =
  | { status: "loading" }
  | { status: "ready"; items: string[] };

interface OpenState {
  position: MenuPosition;
  /** Where the user right-clicked; `position` is later clamped on screen. */
  point: MenuPosition;
  spellErr: SpellError | undefined;
  hasSelection: boolean;
  /** A touch selection's box: the menu leaves it and its handles in reach. */
  clearOf?: { y: number; height: number };
}

/**
 * Unified context menu for body (non-table) text: spell suggestions,
 * clipboard actions (cut/copy/paste), and insert actions (link + comment).
 *
 * In-table right-clicks in an editable document are handled by
 * DocsTableContextMenu and are passed through here without interception
 * (isInTable() guard). A read-only editor has no table menu — every row of
 * it is an edit — so there this menu takes in-table right-clicks too.
 *
 * Plain positioned overlay — Radix ContextMenu blocks Canvas pointer
 * events, so we replicate the same pattern used by DocsTableContextMenu
 * and the former DocsCommentContextMenu.
 */
export function DocsContextMenu({
  editor,
  containerRef,
  readOnly = false,
  canComment,
  onInsertComment,
  onSendToChat,
}: Props) {
  const t = docsMessages().contextMenu;
  const [open, setOpen] = useState<OpenState | null>(null);
  const [suggestions, setSuggestions] = useState<SuggestionsState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Monotonic generation counter: incremented each time the menu opens so
  // a stale async getSpellSuggestions result can be discarded.
  const genRef = useRef(0);

  const close = useCallback(() => {
    setOpen(null);
    setSuggestions(null);
  }, []);

  const handleContextMenu = useCallback(
    (e: MouseEvent) => {
      if (!editor) return;
      if (!readOnly && editor.isInTable()) return;
      e.preventDefault();

      const spellErr = readOnly
        ? undefined
        : editor.getSpellErrorAt(e.clientX, e.clientY);
      const hasSelection = !!editor.getActiveSelection();

      // Compute group visibility before opening so we can bail if empty.
      const hasSpellGroup = !!spellErr;
      // Paste always shows when editable, so it covers the group there. In
      // read-only the group is Copy alone, which needs a selection.
      const hasClipboardGroup = !readOnly || hasSelection;
      const hasInsertGroup = !readOnly || !!onSendToChat;

      // Don't open a blank overlay — every group is empty.
      if (!hasSpellGroup && !hasClipboardGroup && !hasInsertGroup) return;

      // Increment generation on every open so a slow getSpellSuggestions
      // from a prior open can never land in state after this new open.
      const gen = ++genRef.current;

      const point = { x: e.clientX, y: e.clientY };
      setOpen({
        position: point,
        point,
        spellErr,
        hasSelection,
        clearOf: isCoarsePointer() ? editor.getSelectionScreenRect?.() : undefined,
      });

      if (spellErr && !readOnly) {
        setSuggestions({ status: "loading" });
        editor.getSpellSuggestions(spellErr.word).then((items) => {
          if (genRef.current !== gen) return; // stale — menu reopened
          setSuggestions({ status: "ready", items });
        }).catch(() => {
          if (genRef.current !== gen) return;
          setSuggestions({ status: "ready", items: [] });
        });
      } else {
        setSuggestions(null);
      }
    },
    [editor, readOnly, onSendToChat],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.addEventListener("contextmenu", handleContextMenu);
    return () => el.removeEventListener("contextmenu", handleContextMenu);
  }, [containerRef, handleContextMenu]);

  // Outside-click + Escape close.
  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        close();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", handleClick);
    // A touch that scrolls or drags a selection handle sends no mousedown.
    document.addEventListener("pointerdown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("pointerdown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open, close]);

  // Move focus into the menu when it opens, so the arrow keys reach it.
  // Keyed on open/closed rather than on `open` itself: the viewport clamp
  // below rewrites `open` with a new position, which must not re-focus.
  const isOpen = open !== null;
  useEffect(() => {
    if (isOpen) menuRef.current?.focus({ preventScroll: true });
  }, [isOpen]);

  // Viewport clamp — offsetWidth/offsetHeight avoids the zoom-in
  // animation distorting getBoundingClientRect mid-animation.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!open || !el) return;
    const vpW = window.innerWidth;
    const vpH = visibleHeight();
    const PAD = 8;
    // Cap at the viewport height (the menu scrolls) so a short window —
    // a phone with its keyboard up — cannot cut rows off unreachably.
    el.style.maxHeight = `${Math.max(0, vpH - 2 * PAD)}px`;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    let x = open.position.x;
    let y = open.position.y;
    if (x + width + PAD > vpW) x = Math.max(PAD, vpW - width - PAD);
    if (y + height + PAD > vpH) y = Math.max(PAD, vpH - height - PAD);
    const clear = open.clearOf && placeClearOf(open.clearOf, height, vpH, PAD);
    if (clear) {
      y = clear.top;
      el.style.maxHeight = `${clear.maxHeight}px`;
    }
    if (x !== open.position.x || y !== open.position.y) {
      setOpen((prev) => prev ? { ...prev, position: { x, y } } : null);
    }
  }, [open, suggestions]);

  if (!open) return null;

  const { position, point, spellErr, hasSelection } = open;

  // The highlight is focus, not hover: the pointer moves focus (see
  // `handleMenuPointerMove`), so the mouse and the arrow keys light the
  // same single row.
  const item =
    "flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 pointer-coarse:min-h-11 text-sm outline-none focus:bg-accent focus:text-accent-foreground";
  const itemDisabled =
    "flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 pointer-coarse:min-h-11 text-sm outline-none opacity-50 pointer-events-none";
  const sep = "my-1 h-px bg-border -mx-1";
  const shortcut = "ml-auto text-xs text-muted-foreground pointer-coarse:hidden";
  const iconSize = 16;

  /** Escape: close, and hand focus back to the editor's caret. */
  const dismiss = () => {
    close();
    editor?.focus();
  };

  /** Wraps an action: runs it, focuses the editor, and closes the menu. */
  const act = (fn: () => void) => () => {
    fn();
    editor?.focus();
    close();
  };

  // ---- Group visibility ----
  const hasSpellGroup = !!spellErr;

  // Cut: needs selection + editable
  const showCut = hasSelection && !readOnly;
  // Copy: needs a selection only. A read-only editor still constructs its
  // TextEditor and hidden textarea, so `editor.copy()` works there — same as
  // keyboard ⌘C, which `handleKeyDown` deliberately lets through in
  // read-only mode.
  const showCopy = hasSelection;
  // Paste: editable only
  const showPaste = !readOnly;
  const hasClipboardGroup = showCut || showCopy || showPaste;

  // Insert actions — hidden in readOnly. Add link covers the group there, so
  // it is non-empty whenever the editor is editable. "Send to chat" sits with
  // them and is the one entry a read-only editor keeps.
  const showAddLink = !readOnly;
  // Insert comment: needs a selection *and* a session that can comment.
  // `beginCompose` has two preconditions and refuses on either, silently —
  // it anchors the thread to a text range, so it returns early for a bare
  // caret, and it attributes the thread to an author, so it returns early
  // with no signed-in user. The second is not implied by `!readOnly`: an
  // editor-role share link opened anonymously is editable with no user.
  // `canComment` carries that half (see `useDocsComments`). Hidden rather
  // than disabled: every other unavailable action here (Cut, Copy, Paste)
  // is hidden, and the table menu hides this same row on the same
  // conditions. The disabled style is reserved for the spell group's status
  // text ("Checking…"), which is not an action.
  // A phone's reading mode is view-only here, yet can comment.
  // The text of a footnote takes no comments.
  const showInsertComment =
    hasSelection && canComment && editor?.getEditContext() !== "footnote";

  const hasInsertGroup = showAddLink || showInsertComment || !!onSendToChat;

  // Separators: only between groups that both exist
  const sepAfterSpell = hasSpellGroup && (hasClipboardGroup || hasInsertGroup);
  const sepAfterClipboard = hasClipboardGroup && hasInsertGroup;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-orientation="vertical"
      tabIndex={-1}
      className="fixed z-50 min-w-[12rem] overflow-y-auto overflow-x-hidden overscroll-contain rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none animate-in fade-in-0 zoom-in-95"
      style={{ left: position.x, top: position.y }}
      onKeyDown={(e) => handleMenuKeyDown(e, { onClose: dismiss })}
      onPointerMove={handleMenuPointerMove}
      onPointerLeave={handleMenuPointerMove}
    >
      {/* ── Group 1: Spell suggestions ── */}
      {hasSpellGroup && (
        <>
          {suggestions === null || suggestions.status === "loading" ? (
            <span role="menuitem" aria-disabled="true" className={itemDisabled}>
              {t.checking}
            </span>
          ) : suggestions.items.length === 0 ? (
            <span role="menuitem" aria-disabled="true" className={itemDisabled}>
              {t.noSuggestions}
            </span>
          ) : (
            suggestions.items.map((s) => (
              <button
                key={s}
                role="menuitem"
                tabIndex={-1}
                className={item}
                onClick={act(() => {
                  editor!.applySpellSuggestion(spellErr!, s);
                })}
              >
                {s}
              </button>
            ))
          )}
          {sepAfterSpell && <div role="separator" className={sep} />}
        </>
      )}

      {/* ── Group 2: Clipboard ── */}
      {hasClipboardGroup && (
        <>
          {showCut && (
            <button
              role="menuitem"
              tabIndex={-1}
              className={item}
              aria-keyshortcuts={ariaKeyShortcuts("Mod+X")}
              onClick={act(() => editor!.cut())}
            >
              <IconScissors size={iconSize} className="text-muted-foreground" />
              {t.cut}
              <span className={shortcut}>{formatCombo("Mod+X")}</span>
            </button>
          )}
          {showCopy && (
            <button
              role="menuitem"
              tabIndex={-1}
              className={item}
              aria-keyshortcuts={ariaKeyShortcuts("Mod+C")}
              onClick={act(() => editor!.copy())}
            >
              <IconCopy size={iconSize} className="text-muted-foreground" />
              {t.copy}
              <span className={shortcut}>{formatCombo("Mod+C")}</span>
            </button>
          )}
          {showPaste && (
            <button
              role="menuitem"
              tabIndex={-1}
              className={item}
              aria-keyshortcuts={ariaKeyShortcuts("Mod+V")}
              onClick={act(() => {
                void editor!.paste();
              })}
            >
              <IconClipboard size={iconSize} className="text-muted-foreground" />
              {t.paste}
              <span className={shortcut}>{formatCombo("Mod+V")}</span>
            </button>
          )}
          {sepAfterClipboard && <div role="separator" className={sep} />}
        </>
      )}

      {/* ── Group 3: Insert ── */}
      {hasInsertGroup && (
        <>
          {showAddLink && (
            <button
              role="menuitem"
              tabIndex={-1}
              className={item}
              aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("link"))}
              onClick={act(() => editor!.requestLink())}
            >
              <IconLink size={iconSize} className="text-muted-foreground" />
              {t.addLink}
              <span className={shortcut}>{formatCombo(docsShortcut("link"))}</span>
            </button>
          )}
          {showInsertComment && (
            <InsertCommentMenuItem
              className={item}
              onSelect={() => {
                onInsertComment();
                editor?.focus();
                close();
              }}
            />
          )}
          {onSendToChat && (
            <button
              role="menuitem"
              tabIndex={-1}
              className={item}
              // Not `act`: the chat panel's composer takes focus, and
              // handing it back to the caret would pull it away again.
              onClick={() => {
                onSendToChat(point);
                close();
              }}
            >
              <IconMessages size={iconSize} className="text-muted-foreground" />
              {t.sendToChat}
            </button>
          )}
        </>
      )}
    </div>
  );
}
