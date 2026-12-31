import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { EditorAPI, TableMergeContext } from "@wafflebase/docs";
import { BG_COLORS } from "@/components/formatting-colors";
import {
  IconRowInsertTop,
  IconRowInsertBottom,
  IconColumnInsertLeft,
  IconColumnInsertRight,
  IconRowRemove,
  IconColumnRemove,
  IconArrowsJoin,
  IconArrowsSplit,
  IconDropletOff,
  IconPalette,
  IconTableOff,
  IconMessages,
} from "@tabler/icons-react";
import { InsertCommentMenuItem } from "./comments/InsertCommentMenuItem";
import {
  handleMenuKeyDown,
  handleMenuPointerMove,
  menuItems,
} from "@/components/menu-focus";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";
import { docsMessages } from "./messages";
import { placeClearOf, visibleHeight } from "./visible-height";

interface DocsTableContextMenuProps {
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
  /**
   * Called when the user picks "Insert comment" on a selection inside a
   * table cell. Runs `beginCompose`. Omitted / read-only hides the item.
   */
  onInsertComment?: () => void;
  /**
   * "Send to chat", given the right-clicked point — as in the body menu,
   * which leaves an editable in-table right-click to this one. Omitted
   * where there is no chat panel to send to.
   */
  onSendToChat?: (point: MenuPosition) => void;
}

interface MenuPosition {
  x: number;
  y: number;
}

/**
 * Context menu for table cell operations.
 *
 * Plain positioned overlay — avoids Radix ContextMenu which blocks
 * Canvas pointer events.
 */
export function DocsTableContextMenu({
  editor,
  containerRef,
  readOnly = false,
  canComment,
  onInsertComment,
  onSendToChat,
}: DocsTableContextMenuProps) {
  const t = docsMessages().table;
  const [position, setPosition] = useState<MenuPosition | null>(null);
  // Where the user right-clicked; `position` is later clamped on screen.
  const [point, setPoint] = useState<MenuPosition | null>(null);
  // A touch selection's box: the menu leaves it and its handles in reach.
  const [clearOf, setClearOf] = useState<{ y: number; height: number }>();
  const [showColors, setShowColors] = useState(false);
  const [mergeCtx, setMergeCtx] = useState<TableMergeContext>({ state: 'none' });
  // Whether a non-empty selection existed when the menu opened — comments
  // need a text range to anchor to (`getActiveSelection` is null for a
  // collapsed caret), so the item only appears when there's text selected.
  const [hasSelection, setHasSelection] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const colorsTriggerRef = useRef<HTMLButtonElement>(null);
  const colorsMenuRef = useRef<HTMLDivElement>(null);
  // Set when the keyboard opens the colour submenu, so focus follows into
  // it; a mouse click only toggles it open.
  const focusColorsOnOpenRef = useRef(false);
  const rowLabelId = useId();
  const columnLabelId = useId();

  const handleContextMenu = useCallback(
    (e: MouseEvent) => {
      // Every item in this menu edits the table (insert/delete row+column,
      // merge/unmerge, cell background). In read-only viewer mode the caret
      // can now enter a table cell (the editor's pointer handling is active
      // so text is selectable), which would make `isInTable()` true — but
      // opening a table-edit menu there would defeat the read-only guarantee.
      // Bail so the (edit-free) body context menu handles the right-click.
      if (readOnly) return;
      if (!editor?.isInTable()) return;
      e.preventDefault();
      setPosition({ x: e.clientX, y: e.clientY });
      setPoint({ x: e.clientX, y: e.clientY });
      setClearOf(isCoarsePointer() ? editor.getSelectionScreenRect?.() : undefined);
      setMergeCtx(editor.getTableMergeContext());
      setHasSelection(!!editor.getActiveSelection());
      setShowColors(false);
    },
    [editor, readOnly],
  );

  const close = useCallback(() => {
    setPosition(null);
    setShowColors(false);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.addEventListener("contextmenu", handleContextMenu);
    return () => el.removeEventListener("contextmenu", handleContextMenu);
  }, [containerRef, handleContextMenu]);

  useEffect(() => {
    if (!position) return;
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
  }, [position, close]);

  // Move focus into the menu when it opens, so the arrow keys reach it.
  // Keyed on open/closed: the viewport clamp below rewrites `position`,
  // which must not pull focus back out of a row.
  const isOpen = position !== null;
  useEffect(() => {
    if (isOpen) menuRef.current?.focus({ preventScroll: true });
  }, [isOpen]);

  useEffect(() => {
    if (!showColors || !focusColorsOnOpenRef.current) return;
    focusColorsOnOpenRef.current = false;
    const submenu = colorsMenuRef.current;
    if (submenu) menuItems(submenu)[0]?.focus();
  }, [showColors]);

  // Keep the menu inside the viewport. Measures after render and shifts
  // left/up if the menu would overflow the right/bottom edges. Re-runs
  // when `showColors` toggles because that changes the menu's height.
  //
  // Uses offsetWidth/offsetHeight (not getBoundingClientRect) because the
  // menu has a zoom-in CSS animation — during the animation the bounding
  // rect reports the scaled size, which would leave the bottom clipped
  // after the animation finishes.
  //
  // The menu is also capped at the viewport height and scrolls: with the
  // phone keyboard up the window is ~400px tall, and the expanded colour
  // grid makes the menu ~590px — pinning it to the top alone left most
  // rows cut off and unreachable.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!position || !el) return;
    const vpW = window.innerWidth;
    const vpH = visibleHeight();
    const PAD = 8;
    el.style.maxHeight = `${Math.max(0, vpH - 2 * PAD)}px`;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    // Bring a just-expanded colour grid into the scrolled view.
    if (showColors) colorsMenuRef.current?.scrollIntoView?.({ block: "nearest" });

    let x = position.x;
    let y = position.y;
    if (x + width + PAD > vpW) {
      x = Math.max(PAD, vpW - width - PAD);
    }
    if (y + height + PAD > vpH) {
      y = Math.max(PAD, vpH - height - PAD);
    }
    const clear = clearOf && placeClearOf(clearOf, height, vpH, PAD);
    if (clear) {
      y = clear.top;
      el.style.maxHeight = `${clear.maxHeight}px`;
    }
    if (x !== position.x || y !== position.y) {
      setPosition({ x, y });
    }
  }, [position, showColors, clearOf]);

  if (!position || !editor) return null;

  // The highlight is focus, not hover: the pointer moves focus (see
  // `handleMenuPointerMove`), so the mouse and the arrow keys light the
  // same single row.
  const item =
    "flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 pointer-coarse:min-h-11 text-sm outline-none focus:bg-accent focus:text-accent-foreground";
  const sep = "my-1 h-px bg-border -mx-1";
  const label = "px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground";
  const iconSize = 16;

  /** Escape: close, and hand focus back to the editor's caret. */
  const dismiss = () => {
    close();
    editor.focus();
  };

  /** ArrowLeft / Escape inside the colour submenu: back to its trigger. */
  const closeColors = () => {
    setShowColors(false);
    colorsTriggerRef.current?.focus();
  };

  const act = (fn: () => void) => () => {
    fn();
    editor.focus();
    close();
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-orientation="vertical"
      tabIndex={-1}
      className="fixed z-50 min-w-[12rem] overflow-y-auto overflow-x-hidden overscroll-contain rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none animate-in fade-in-0 zoom-in-95"
      style={{ left: position.x, top: position.y }}
      onKeyDown={(e) =>
        handleMenuKeyDown(e, {
          onClose: dismiss,
          onOpenSubmenu: (el) => {
            if (el !== colorsTriggerRef.current) return false;
            focusColorsOnOpenRef.current = true;
            if (showColors) {
              // Already open from a click: just step inside.
              focusColorsOnOpenRef.current = false;
              const submenu = colorsMenuRef.current;
              if (submenu) menuItems(submenu)[0]?.focus();
            } else {
              setShowColors(true);
            }
            return true;
          },
        })
      }
      onPointerMove={handleMenuPointerMove}
      onPointerLeave={handleMenuPointerMove}
    >
      {/* Row */}
      <div role="group" aria-labelledby={rowLabelId}>
        <div id={rowLabelId} className={label}>{t.row}</div>
        <button role="menuitem" tabIndex={-1} className={item} onClick={act(() => editor.insertTableRow(true))}>
          <IconRowInsertTop size={iconSize} className="text-muted-foreground" />
          {t.insertAbove}
        </button>
        <button role="menuitem" tabIndex={-1} className={item} onClick={act(() => editor.insertTableRow(false))}>
          <IconRowInsertBottom size={iconSize} className="text-muted-foreground" />
          {t.insertBelow}
        </button>
        <button role="menuitem" tabIndex={-1} className={item} onClick={act(() => editor.deleteTableRow())}>
          <IconRowRemove size={iconSize} className="text-muted-foreground" />
          {t.deleteRow}
        </button>
      </div>

      <div role="separator" className={sep} />

      {/* Column */}
      <div role="group" aria-labelledby={columnLabelId}>
        <div id={columnLabelId} className={label}>{t.column}</div>
        <button role="menuitem" tabIndex={-1} className={item} onClick={act(() => editor.insertTableColumn(true))}>
          <IconColumnInsertLeft size={iconSize} className="text-muted-foreground" />
          {t.insertLeft}
        </button>
        <button role="menuitem" tabIndex={-1} className={item} onClick={act(() => editor.insertTableColumn(false))}>
          <IconColumnInsertRight size={iconSize} className="text-muted-foreground" />
          {t.insertRight}
        </button>
        <button role="menuitem" tabIndex={-1} className={item} onClick={act(() => editor.deleteTableColumn())}>
          <IconColumnRemove size={iconSize} className="text-muted-foreground" />
          {t.deleteColumn}
        </button>
      </div>

      <div role="separator" className={sep} />

      {/* Cell merge / unmerge — single hybrid slot */}
      {mergeCtx.state === 'canUnmerge' ? (
        <button role="menuitem" tabIndex={-1} className={item} onClick={act(() => editor.splitTableCell())}>
          <IconArrowsSplit size={iconSize} className="text-muted-foreground" />
          {t.unmergeCells}
        </button>
      ) : (
        <button
          role="menuitem"
          tabIndex={-1}
          className={`${item} disabled:opacity-50 disabled:pointer-events-none`}
          disabled={mergeCtx.state !== 'canMerge'}
          onClick={
            mergeCtx.state === 'canMerge'
              ? act(() => editor.mergeTableCells(mergeCtx.range))
              : undefined
          }
        >
          <IconArrowsJoin size={iconSize} className="text-muted-foreground" />
          {t.mergeCells}
        </button>
      )}
      <button
        ref={colorsTriggerRef}
        role="menuitem"
        tabIndex={-1}
        aria-haspopup="menu"
        aria-expanded={showColors}
        className={item}
        onClick={(e) => {
          e.stopPropagation();
          setShowColors((v) => !v);
        }}
      >
        <IconPalette size={iconSize} className="text-muted-foreground" />
        {t.cellBackground}
      </button>
      {showColors && (
        <div
          ref={colorsMenuRef}
          role="menu"
          aria-label={t.cellBackground}
          tabIndex={-1}
          className="px-2 py-1.5 outline-none"
          onKeyDown={(e) =>
            handleMenuKeyDown(e, { isSubmenu: true, onClose: closeColors })
          }
          onPointerMove={handleMenuPointerMove}
          onPointerLeave={handleMenuPointerMove}
        >
          <button
            role="menuitem"
            tabIndex={-1}
            className="mb-2 flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1 pointer-coarse:min-h-11 text-xs outline-none focus:bg-muted"
            onClick={act(() =>
              // Clear the fill rather than storing an empty string, so the
              // attribute is removed from the CRDT node instead of merged
              // over with a value nothing paints (issue #728). The stores
              // fold a `""` into that same removal (issue #793), but the
              // call site says what it means.
              editor.applyTableCellStyle({ backgroundColor: undefined }),
            )}
          >
            <IconDropletOff size={14} />
            {t.reset}
          </button>
          <div className="grid grid-cols-5 gap-1 pointer-coarse:gap-2">
            {BG_COLORS.map((color) => (
              <button
                key={color}
                role="menuitem"
                tabIndex={-1}
                className="h-5 w-5 cursor-pointer rounded border border-border pointer-coarse:h-8 pointer-coarse:w-8 focus-ring focus:scale-125 transition-transform motion-reduce:transition-none"
                style={{ backgroundColor: color }}
                onClick={act(() =>
                  editor.applyTableCellStyle({ backgroundColor: color }),
                )}
                aria-label={t.background(color)}
              />
            ))}
          </div>
        </div>
      )}

      {/*
        `beginCompose` refuses without a selection *and* without a signed-in
        author, silently in both cases. `canComment` carries the second half:
        an editor-role share link opened anonymously is editable
        (`readOnly === false`) with no user, so `!readOnly` does not imply it.
      */}
      {onInsertComment && !readOnly && canComment && hasSelection && editor?.getEditContext() !== "footnote" && (
        <>
          <div role="separator" className={sep} />
          <InsertCommentMenuItem
            className={item}
            onSelect={() => {
              onInsertComment();
              close();
            }}
          />
        </>
      )}

      {onSendToChat && point && (
        <>
          <div role="separator" className={sep} />
          <button
            role="menuitem"
            tabIndex={-1}
            className={item}
            // Not `act`: the chat panel's composer takes focus, and handing
            // it back to the caret would pull it away again.
            onClick={() => {
              onSendToChat(point);
              close();
            }}
          >
            <IconMessages size={iconSize} className="text-muted-foreground" />
            {docsMessages().contextMenu.sendToChat}
          </button>
        </>
      )}

      <div role="separator" className={sep} />

      {/* Table */}
      <button
        role="menuitem"
        tabIndex={-1}
        className={item}
        onClick={act(() => {
          editor.deleteTable();
        })}
      >
        <IconTableOff size={iconSize} className="text-muted-foreground" />
        {t.deleteTable}
      </button>
    </div>
  );
}
