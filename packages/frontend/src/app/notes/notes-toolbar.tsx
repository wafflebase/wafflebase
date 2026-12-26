import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  NOTE_FORMAT_SHORTCUTS,
  type NoteEditorAPI,
  type NoteViewMode,
  type NoteInlineFormats,
  type NoteKeymap,
  type NoteHeadingLevel,
} from "@wafflebase/notes";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Toolbar,
  ToolbarSeparator,
  ToolbarButton,
} from "@/components/ui/toolbar";
import { TableGridPicker } from "@/components/table-grid-picker";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePanelsDocked } from "@/lib/breakpoints";
import { ariaKeyShortcuts, formatCombo, isMac } from "@wafflebase/core/keymap";
import { readShowCursors } from "./notes-settings";
import { ZoomControl, type ZoomController } from "@/app/shared/zoom";
import { cn } from "@/lib/utils";
import {
  IconPencil,
  IconLayoutColumns,
  IconEye,
  IconChevronDown,
  IconBold,
  IconItalic,
  IconStrikethrough,
  IconLink,
  IconBlockquote,
  IconCode,
  IconSourceCode,
  IconFold,
  IconTable,
  IconPhoto,
  IconAdjustmentsHorizontal,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconUserCode,
  IconUsers,
  IconList,
  IconListNumbers,
  IconListCheck,
  IconIndentIncrease,
  IconIndentDecrease,
  IconDotsVertical,
} from "@tabler/icons-react";
import { notesMessages } from "./messages";

const KEYMAPS: readonly NoteKeymap[] = ["default", "vim"];

/** A keymap's menu label; Vim is a product name and stays as is. */
function keymapLabel(key: NoteKeymap): string {
  return key === "vim" ? "Vim" : notesMessages().toolbar.keymapDefault;
}

const MODES: { mode: NoteViewMode; Icon: typeof IconEye }[] = [
  { mode: "edit", Icon: IconPencil },
  { mode: "both", Icon: IconLayoutColumns },
  { mode: "view", Icon: IconEye },
];

const EMPTY_FORMATS: NoteInlineFormats = {
  bold: false,
  italic: false,
  strikethrough: false,
  code: false,
  link: false,
  list: null,
  canIndent: false,
  canOutdent: false,
  heading: 0,
};

/** A shortcut in `@wafflebase/core/keymap` tokens. */
type Shortcut = string;

type FormatId = (typeof NOTE_FORMAT_SHORTCUTS)[number]["id"];

/**
 * The formatting shortcuts exactly as `packages/notes` binds them, read from
 * its catalog so a tooltip cannot advertise a chord the editor does not have.
 */
const SHORTCUTS = Object.fromEntries(
  NOTE_FORMAT_SHORTCUTS.map(({ id, combo }) => [id, combo]),
) as Record<FormatId, Shortcut>;

/**
 * Keys the editor binds outside the formatting catalog: the store history
 * (bound in every keymap) and the list nesting chords (`listKeyBindings` in
 * `packages/notes`, bound only where the formatting keys are).
 */
const HISTORY_SHORTCUTS = { undo: "Mod+Z", redo: "Mod+Shift+Z" } as const;
const LIST_SHORTCUTS = { indent: "Mod+]", outdent: "Mod+[" } as const;

/**
 * Markdown has six heading levels and no Title / Subtitle, so this is the
 * docs style picker's list minus those two, with the same Mod+Alt+<n> keys.
 * Each item previews its level by weight and size, as that picker does.
 */
const HEADINGS: { level: NoteHeadingLevel; className: string }[] = [
  { level: 0, className: "text-sm" },
  { level: 1, className: "text-lg font-semibold" },
  { level: 2, className: "text-base font-semibold" },
  { level: 3, className: "text-sm font-semibold" },
  { level: 4, className: "text-sm font-medium" },
  { level: 5, className: "text-xs font-medium text-muted-foreground" },
  { level: 6, className: "text-xs font-medium italic text-muted-foreground" },
];

/**
 * Tooltip text for a control: its name, plus its shortcut when the editor
 * actually has one bound (see `NotesToolbar`'s `shortcutsBound`).
 */
function tooltipText(label: string, shortcut?: Shortcut): string {
  return shortcut
    ? notesMessages().toolbar.withShortcut(label, formatCombo(shortcut))
    : label;
}

function TooltipToggle({
  label,
  pressed,
  onToggle,
  shortcut,
  children,
}: {
  label: string;
  pressed: boolean;
  onToggle: () => void;
  shortcut?: Shortcut;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={pressed}
          onPressedChange={onToggle}
          className="h-7 w-7 cursor-pointer"
          aria-label={label}
          aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined}
        >
          {children}
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{tooltipText(label, shortcut)}</TooltipContent>
    </Tooltip>
  );
}

/** Plain (non-toggle) toolbar action with a tooltip and disabled state. */
function TooltipButton({
  label,
  disabled,
  onClick,
  shortcut,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  shortcut?: Shortcut;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToolbarButton
          aria-label={label}
          aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </ToolbarButton>
      </TooltipTrigger>
      <TooltipContent>{tooltipText(label, shortcut)}</TooltipContent>
    </Tooltip>
  );
}

/** Table insert as a hover-grid size picker, mirroring the docs toolbar. */
function TableDropdown({ editor }: { editor: NoteEditorAPI }) {
  const [open, setOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const t = notesMessages().toolbar;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <ToolbarButton aria-label={t.insertTable}>
              <IconTable size={16} />
            </ToolbarButton>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{t.insertTable}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        ref={contentRef}
        align="start"
        sideOffset={4}
        // Radix focuses the menu container on open; redirect focus to the grid
        // so its arrow-key sizing handler is reachable.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          contentRef.current
            ?.querySelector<HTMLElement>('[role="grid"]')
            ?.focus();
        }}
      >
        <TableGridPicker
          onSelect={(rows, cols) => {
            editor.insertTable(rows, cols);
            editor.focus();
            setOpen(false);
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Paragraph style picker: Normal text / Heading 1–6, labelled with the caret
 * line's current level. On a phone the trigger shrinks to `Text` / `H1`…
 * so the strip still fits. Picking hands focus back to the editor rather than
 * to the trigger, so typing continues on the restyled line.
 */
function HeadingMenu({
  editor,
  level,
  showShortcuts,
  compact,
}: {
  editor: NoteEditorAPI;
  level: NoteHeadingLevel;
  showShortcuts: boolean;
  compact: boolean;
}) {
  const t = notesMessages().toolbar;
  const currentLabel = t.headings[level] ?? t.headings[0];
  const triggerLabel = compact
    ? level === 0
      ? t.compactNormal
      : `H${level}`
    : currentLabel;
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <ToolbarButton
              variant="menu"
              aria-label={t.textStyleCurrent(currentLabel)}
              className={cn(
                "justify-between text-xs",
                compact ? "min-w-11" : "min-w-[6.5rem]",
              )}
            >
              <span className="truncate">{triggerLabel}</span>
              <IconChevronDown size={12} className="ml-1 shrink-0 opacity-50" />
            </ToolbarButton>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{t.textStyle}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        className="w-56"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          editor.focus();
        }}
      >
        {HEADINGS.map((h) => (
          <DropdownMenuCheckboxItem
            key={h.level}
            checked={h.level === level}
            onCheckedChange={() => editor.setHeading(h.level)}
            className="justify-between gap-4"
          >
            <span className={h.className}>{t.headings[h.level]}</span>
            {showShortcuts && (
              <span className="text-xs text-muted-foreground">
                {formatCombo(`Mod+Alt+${h.level}`)}
              </span>
            )}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Image insert via a hidden file input — the keyboard/touch equivalent of
 * pasting or dropping a file, which the editor handles on its own. The accept
 * list mirrors the upload endpoint's allowed types so the picker filters what
 * the server would reject anyway.
 *
 * The input is mounted separately from its trigger because there are two
 * triggers: the toolbar button on desktop and the overflow-menu item on
 * mobile. Both open this one input via the ref.
 */
function ImageFileInput({
  inputRef,
  editor,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  editor: NoteEditorAPI;
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept="image/png,image/jpeg,image/gif,image/webp"
      multiple
      className="hidden"
      onChange={(e) => {
        if (e.target.files?.length) editor.insertImageFiles(e.target.files);
        // Clear the value so picking the same file again still fires change.
        e.target.value = "";
      }}
    />
  );
}

/**
 * Everything the strip cannot hold on a phone, in one `⋮` menu — the same
 * shape the docs toolbar uses (`docs-formatting-toolbar.tsx`): the inline text
 * formats stay on the strip, the list and insert controls move here under
 * labelled sections.
 *
 * Table is a fixed 3×3 insert rather than the desktop's `TableGridPicker`,
 * which sizes the table by hovering across a grid and so has no touch
 * equivalent. Docs' mobile menu settled on the same 3×3.
 */
function MobileOverflowMenu({
  editor,
  formats,
  onPickImage,
}: {
  editor: NoteEditorAPI;
  formats: NoteInlineFormats;
  onPickImage: () => void;
}) {
  const t = notesMessages().toolbar;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ToolbarButton aria-label={t.moreFormatting}>
          <IconDotsVertical size={16} />
        </ToolbarButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        // Radix returns focus to the trigger when the menu closes, which on a
        // phone means the caret leaves the document and the soft keyboard
        // drops — right after the user asked for a formatting change they
        // want to keep typing into. Hand focus back to the editor instead.
        // (`TableDropdown` calls `editor.focus()` inline for the same reason;
        // doing it here covers every item at once.)
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          editor.focus();
        }}
      >
        {/* Strikethrough and inline code live here on a phone so the strip
            keeps room for undo/redo, heading, bold and italic beside the
            pinned controls. */}
        <DropdownMenuCheckboxItem
          checked={formats.strikethrough}
          onCheckedChange={() => editor.toggleStrikethrough()}
          className="gap-2"
        >
          <IconStrikethrough size={16} />
          {t.strikethrough}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={formats.code}
          onCheckedChange={() => editor.toggleInlineCode()}
          className="gap-2"
        >
          <IconSourceCode size={16} />
          {t.inlineCode}
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel inset>{t.lists}</DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={formats.list === "bullet"}
          onCheckedChange={() => editor.toggleBulletList()}
          className="gap-2"
        >
          <IconList size={16} />
          {t.bulletList}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={formats.list === "ordered"}
          onCheckedChange={() => editor.toggleOrderedList()}
          className="gap-2"
        >
          <IconListNumbers size={16} />
          {t.numberedList}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={formats.list === "task"}
          onCheckedChange={() => editor.toggleTaskList()}
          className="gap-2"
        >
          <IconListCheck size={16} />
          {t.checkbox}
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem
          inset
          disabled={!formats.canIndent}
          onClick={() => editor.indentList()}
          className="gap-2"
        >
          <IconIndentIncrease size={16} />
          {t.indent}
        </DropdownMenuItem>
        <DropdownMenuItem
          inset
          disabled={!formats.canOutdent}
          onClick={() => editor.outdentList()}
          className="gap-2"
        >
          <IconIndentDecrease size={16} />
          {t.outdent}
        </DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuLabel inset>{t.insert}</DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={formats.link}
          onCheckedChange={() => editor.toggleLink()}
          className="gap-2"
        >
          <IconLink size={16} />
          {t.link}
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem
          inset
          onClick={() => editor.toggleQuote()}
          className="gap-2"
        >
          <IconBlockquote size={16} />
          {t.quote}
        </DropdownMenuItem>
        <DropdownMenuItem
          inset
          onClick={() => editor.insertCodeBlock()}
          className="gap-2"
        >
          <IconCode size={16} />
          {t.codeBlock}
        </DropdownMenuItem>
        <DropdownMenuItem
          inset
          onClick={() => editor.insertFoldout()}
          className="gap-2"
        >
          <IconFold size={16} />
          {t.foldout}
        </DropdownMenuItem>
        <DropdownMenuItem
          inset
          onClick={() => editor.insertTable(3, 3)}
          className="gap-2"
        >
          <IconTable size={16} />
          {t.table3x3}
        </DropdownMenuItem>
        {editor.canInsertImage() && (
          <DropdownMenuItem inset onClick={onPickImage} className="gap-2">
            <IconPhoto size={16} />
            {t.image}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Thin notes toolbar: a markdown-formatting group (bold / italic /
 * strikethrough toggles, link toggle, quote / code / foldout / table inserts)
 * on the left when editing, and on the right the view modes plus an
 * "Editor settings" menu (keyboard mode, show authors). The view modes are
 * visible toggles rather than a menu: switching between source, split and
 * the rendered note is the most frequent layout change in a note. Uses the
 * same Toggle + tooltip + tabler-icon look as the docs/sheets toolbars, and
 * each tooltip names its Google-Docs shortcut where one is bound.
 *
 * Two layouts. Above the mobile breakpoint the formatting group is the full
 * inline row and the modes are Editor / Split / Preview. Below it, only
 * undo/redo, the text style and the inline text formats stay on the strip —
 * the rest moves into `MobileOverflowMenu` — and the modes collapse to Edit
 * and Done, Split being a two-pane layout (a viewer keeps a Preview toggle).
 * On a touch phone the strip sits below the source while editing, right above
 * the keyboard. See the `isMobile` branches for why each is the way it is.
 */
export function NotesToolbar({
  mode,
  onModeChange,
  keymap,
  onKeymapChange,
  showAuthors,
  onShowAuthorsChange,
  showCursors,
  onShowCursorsChange,
  editor,
  readOnly,
  zoomController,
}: {
  mode: NoteViewMode;
  onModeChange: (mode: NoteViewMode) => void;
  keymap: NoteKeymap;
  onKeymapChange: (keymap: NoteKeymap) => void;
  /** Whether the blame gutter (who last edited each line) is shown. */
  showAuthors: boolean;
  onShowAuthorsChange: (show: boolean) => void;
  /**
   * Whether participants' cursors are drawn over the rendered preview.
   *
   * Optional, and in that it differs from the three settings above it: a mount
   * that owns no state for this one still gets a working menu item, because
   * the toolbar falls back to driving `editor.setShowCursors()` itself from
   * local state seeded with the same stored preference `NotesView` falls back
   * to. `shared-notes-layout.tsx` is such a mount: a required pair there would
   * have rendered the item unchecked while the markers were on, and its click
   * would have called `undefined`.
   */
  showCursors?: boolean;
  onShowCursorsChange?: (show: boolean) => void;
  editor: NoteEditorAPI | null;
  readOnly?: boolean;
  /**
   * The route's text zoom (`useNotesZoom`). Pinned with the view modes, so
   * it stays on a read-only mount and on a phone, where the formatting
   * group is gone or folded away.
   */
  zoomController?: ZoomController;
}) {
  const t = notesMessages().toolbar;
  const [formats, setFormats] = useState<NoteInlineFormats>(EMPTY_FORMATS);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const isMobile = useIsMobile();
  // Below `dock` (768px) the sidebar leaves Split two ~200px panes, and the
  // hosts demote a stored `both` to `edit` there, so it is not offered.
  const splitFits = usePanelsDocked();
  const modes = splitFits ? MODES : MODES.filter((m) => m.mode !== "both");
  const imageInputRef = useRef<HTMLInputElement>(null);

  // Uncontrolled fallback for the cursor markers. Seeded from the same stored
  // preference `NotesView` seeds *its* fallback from, so an unwired mount
  // starts with the item showing what the preview is actually drawing; the
  // change then goes straight to the editor, the one command on this menu the
  // toolbar can issue without the mount's help. Persisting is the mount's
  // business — the share-link route deliberately writes none of its settings
  // back — so this only lasts the session.
  const [localShowCursors, setLocalShowCursors] = useState(readShowCursors);
  const uncontrolled = showCursors === undefined;
  const cursorsOn = showCursors ?? localShowCursors;
  const handleShowCursorsChange = useCallback(
    (next: boolean) => {
      if (!uncontrolled) {
        onShowCursorsChange?.(next);
        return;
      }
      setLocalShowCursors(next);
    },
    [uncontrolled, onShowCursorsChange],
  );

  // Push the fallback at the editor from an effect rather than from the click
  // handler, and key it on the editor's identity as well as the value. A
  // one-shot imperative call does not survive the editor being replaced:
  // `NotesView`'s init effect lists `readOnly` in its deps, so a share-link
  // role downgrade (`/shared/:token` re-resolves on an interval) tears the
  // editor down mid-session and builds a new one seeded from the *stored*
  // preference — which silently re-enabled the markers while this menu still
  // read "off". Re-running against whatever editor is mounted now also covers
  // a click that lands before `onEditorReady` has handed us one. The mount
  // owns the setting whenever it passes `showCursors`, so this stays out of
  // the way there (`notes-detail.tsx` drives the editor through `NotesView`).
  useEffect(() => {
    if (!uncontrolled || !editor) return;
    editor.setShowCursors(localShowCursors);
  }, [uncontrolled, editor, localShowCursors]);

  useEffect(() => {
    if (!editor) {
      setFormats(EMPTY_FORMATS);
      setHistory({ canUndo: false, canRedo: false });
      return;
    }
    // The selection-change callback fires on every doc/selection change, which
    // is exactly when both inline formats and undo/redo depth can change — so
    // we refresh both from the one subscription.
    const refresh = (f: NoteInlineFormats) => {
      setFormats(f);
      setHistory({ canUndo: editor.canUndo(), canRedo: editor.canRedo() });
    };
    refresh(editor.getActiveFormats());
    editor.onSelectionChange(refresh);
    return () => editor.onSelectionChange(null);
  }, [editor]);

  const canFormat = !readOnly && mode !== "view";
  // The app's frame ends where the software keyboard starts, so the bottom of
  // the frame is right above it. For the whole edit rather than only while the
  // keyboard is up: opening a menu puts the keyboard away, and the strip must
  // not jump to the other end of the screen from under the menu.
  const coarse = useCoarsePointer();
  const atBottom = coarse && isMobile && canFormat;
  // Vim mode binds the formatting keys on a Mac only (Ctrl-B / Ctrl-I are
  // vim's own keys elsewhere — `formattingBindings` in `packages/notes`), so a
  // tooltip only advertises a shortcut the editor will actually honour.
  const shortcutsBound = keymap === "default" || isMac;
  const sc = (shortcut: Shortcut) => (shortcutsBound ? shortcut : undefined);

  return (
    // `role` makes the label below reachable: `aria-label` on a generic
    // container is not exposed to the accessibility tree.
    //
    // Two strips: the formatting controls scroll sideways in their own
    // inner strip, while the view-mode toggle and Editor settings stay
    // pinned at the right. On a phone the whole row used to scroll as one
    // (~524px in 393px), which put Preview — the primary mode switch —
    // off screen. The outer strip keeps the coarse-pointer sizing for both.
    <Toolbar
      role="toolbar"
      aria-label={t.label}
      className={cn("overflow-hidden", atBottom && "order-last border-t border-b-0")}
      // A press on a control must not take focus from the source: the keyboard
      // would close and reopen at every tap.
      onMouseDown={atBottom ? (e) => e.preventDefault() : undefined}
    >
      {canFormat && editor && (
        <Toolbar className="min-w-0 flex-1 border-b-0 bg-transparent p-0 pointer-coarse:py-0">
          <TooltipButton
            label={t.undo}
            disabled={!history.canUndo}
            onClick={() => editor.undo()}
            shortcut={HISTORY_SHORTCUTS.undo}
          >
            <IconArrowBackUp size={16} />
          </TooltipButton>
          <TooltipButton
            label={t.redo}
            disabled={!history.canRedo}
            onClick={() => editor.redo()}
            shortcut={HISTORY_SHORTCUTS.redo}
          >
            <IconArrowForwardUp size={16} />
          </TooltipButton>
          {!isMobile && <ToolbarSeparator />}
          <HeadingMenu
            editor={editor}
            level={formats.heading}
            showShortcuts={shortcutsBound}
            compact={isMobile}
          />
          {!isMobile && <ToolbarSeparator />}
          <TooltipToggle
            label={t.bold}
            pressed={formats.bold}
            onToggle={() => editor.toggleBold()}
            shortcut={sc(SHORTCUTS.bold)}
          >
            <IconBold size={16} />
          </TooltipToggle>
          <TooltipToggle
            label={t.italic}
            pressed={formats.italic}
            onToggle={() => editor.toggleItalic()}
            shortcut={sc(SHORTCUTS.italic)}
          >
            <IconItalic size={16} />
          </TooltipToggle>
          {!isMobile && (
            <TooltipToggle
              label={t.strikethrough}
              pressed={formats.strikethrough}
              onToggle={() => editor.toggleStrikethrough()}
              shortcut={sc(SHORTCUTS.strikethrough)}
            >
              <IconStrikethrough size={16} />
            </TooltipToggle>
          )}
          {!isMobile && (
            <TooltipToggle
              label={t.inlineCode}
              pressed={formats.code}
              onToggle={() => editor.toggleInlineCode()}
              shortcut={sc(SHORTCUTS.inlineCode)}
            >
              <IconSourceCode size={16} />
            </TooltipToggle>
          )}
          {!isMobile && <ToolbarSeparator />}

          {/* One hidden input for both triggers (button / overflow item). */}
          {editor.canInsertImage() && (
            <ImageFileInput inputRef={imageInputRef} editor={editor} />
          )}

          {/* Nineteen controls do not fit a phone: there only undo/redo,
              the heading menu and the inline formats stay in the strip, and
              the rest moves into the overflow menu pinned at the far right
              below. */}
          {!isMobile && (
            <>
              {/* List group: the three kinds are toggles (pressed when every
              selected line is of that kind), indent/outdent plain buttons that
              disable when the block cannot nest further in that direction.
              All five apply to every line the selection covers. */}
              <TooltipToggle
                label={t.bulletList}
                pressed={formats.list === "bullet"}
                onToggle={() => editor.toggleBulletList()}
                shortcut={sc(SHORTCUTS.bulletedList)}
              >
                <IconList size={16} />
              </TooltipToggle>
              <TooltipToggle
                label={t.numberedList}
                pressed={formats.list === "ordered"}
                onToggle={() => editor.toggleOrderedList()}
                shortcut={sc(SHORTCUTS.numberedList)}
              >
                <IconListNumbers size={16} />
              </TooltipToggle>
              <TooltipToggle
                label={t.checkbox}
                pressed={formats.list === "task"}
                onToggle={() => editor.toggleTaskList()}
                shortcut={sc(SHORTCUTS.checklist)}
              >
                <IconListCheck size={16} />
              </TooltipToggle>
              <TooltipButton
                label={t.indent}
                disabled={!formats.canIndent}
                onClick={() => editor.indentList()}
                shortcut={sc(LIST_SHORTCUTS.indent)}
              >
                <IconIndentIncrease size={16} />
              </TooltipButton>
              <TooltipButton
                label={t.outdent}
                disabled={!formats.canOutdent}
                onClick={() => editor.outdentList()}
                shortcut={sc(LIST_SHORTCUTS.outdent)}
              >
                <IconIndentDecrease size={16} />
              </TooltipButton>
              <ToolbarSeparator />
              <TooltipToggle
                label={t.link}
                pressed={formats.link}
                onToggle={() => editor.toggleLink()}
                shortcut={sc(SHORTCUTS.link)}
              >
                <IconLink size={16} />
              </TooltipToggle>
              <TooltipButton
                label={t.quote}
                onClick={() => editor.toggleQuote()}
                shortcut={sc(SHORTCUTS.quote)}
              >
                <IconBlockquote size={16} />
              </TooltipButton>
              <TooltipButton
                label={t.codeBlock}
                onClick={() => editor.insertCodeBlock()}
                shortcut={sc(SHORTCUTS.codeBlock)}
              >
                <IconCode size={16} />
              </TooltipButton>
              {/* Foldout is a plain insert, not a toggle: foldouts nest. */}
              <TooltipButton
                label={t.foldout}
                onClick={() => editor.insertFoldout()}
              >
                <IconFold size={16} />
              </TooltipButton>
              <TableDropdown editor={editor} />
              {editor.canInsertImage() && (
                <TooltipButton
                  label={t.insertImage}
                  onClick={() => imageInputRef.current?.click()}
                >
                  <IconPhoto size={16} />
                </TooltipButton>
              )}
            </>
          )}
          {/* On a phone the trigger goes last in this scrolling strip: in
              the pinned cluster it took 66px of a 393px row and pushed Bold
              and Italic off screen, though a pinch is the phone's main way
              in. */}
          {isMobile && zoomController && <ZoomControl controller={zoomController} />}
        </Toolbar>
      )}

      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {/* No Fit: a note re-wraps to any width, so 100% is its opening
            view and the ladder is the whole menu. */}
        {zoomController && (!isMobile || !(canFormat && editor)) && (
          <>
            <ZoomControl controller={zoomController} />
            {!isMobile && <ToolbarSeparator />}
          </>
        )}
        {isMobile ? (
          // Split is not offered on a phone (a fixed two-pane split is ~187px
          // a pane at 375px), which leaves reading and editing: Edit below,
          // Done at the far right. A viewer edits nothing, so it keeps one
          // toggle: pressed reads the note, released shows the source.
          readOnly && (
            <TooltipToggle
              label={t.modes.view}
              pressed={mode === "view"}
              onToggle={() => onModeChange(mode === "view" ? "edit" : "view")}
            >
              <IconEye size={16} />
            </TooltipToggle>
          )
        ) : (
          <div
            role="group"
            aria-label={t.viewMode}
            className="flex items-center gap-0.5"
          >
            {modes.map(({ mode: m, Icon }) => (
              <TooltipToggle
                key={m}
                label={t.modes[m]}
                pressed={mode === m}
                // A mode is always selected, so pressing the active one is not
                // a request to turn it off — and must not be reported either:
                // `mode` is the *effective* mode, and echoing it back would
                // persist whatever the host demoted it to.
                onToggle={() => {
                  if (m !== mode) onModeChange(m);
                }}
              >
                <Icon size={16} />
              </TooltipToggle>
            ))}
          </div>
        )}
        {!isMobile && <ToolbarSeparator />}
        {/* A phone's strip has no room for it beside the formats while
            editing; it is one tap away on the reading side. */}
        {!(isMobile && canFormat) && (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <ToolbarButton aria-label={t.editorSettings}>
                    <IconAdjustmentsHorizontal size={16} />
                  </ToolbarButton>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{t.editorSettings}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-52">
              {!readOnly && (
                <>
                  <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                    {t.keyboard}
                  </DropdownMenuLabel>
                  {KEYMAPS.map((key) => (
                    <DropdownMenuCheckboxItem
                      key={key}
                      checked={keymap === key}
                      onCheckedChange={() => {
                        if (key !== keymap) onKeymapChange(key);
                      }}
                    >
                      {keymapLabel(key)}
                    </DropdownMenuCheckboxItem>
                  ))}
                  <DropdownMenuSeparator />
                </>
              )}
              {/*
                Display only: every client records authorship, so this decides
                what you see, not what you leave behind. The title still says
                that a name is recorded — it is the part a user cannot see, and
                it is durable (it goes into the note's content, readable by
                anyone who can read the note), so this menu is where they find
                out.
              */}
              <DropdownMenuCheckboxItem
                checked={showAuthors}
                onCheckedChange={(next) => onShowAuthorsChange(next)}
                className="gap-2"
                title={t.showAuthorsHint}
              >
                <IconUserCode size={16} />
                {t.showAuthors}
              </DropdownMenuCheckboxItem>
              {/*
                The preview's presence layer. Unlike "Show authors" this is on
                by default — a note on screen is usually being presented — and
                it belongs in the same menu because it is the same kind of
                setting: what this reader sees, stored per browser, writing
                nothing into the note.
              */}
              <DropdownMenuCheckboxItem
                checked={cursorsOn}
                onCheckedChange={(next) => handleShowCursorsChange(next)}
                className="gap-2"
                title={t.showCursorsHint}
              >
                <IconUsers size={16} />
                {t.showCursors}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {/* At the right edge, where the Docs, Sheets and Slides phone
            toolbars pin their ⋮ too, with only Done after it. */}
        {isMobile && canFormat && editor && (
          <MobileOverflowMenu
            editor={editor}
            formats={formats}
            onPickImage={() => imageInputRef.current?.click()}
          />
        )}
        {isMobile && !readOnly && (
          <Button
            variant={mode === "view" ? "default" : "ghost"}
            size="sm"
            className={cn("min-w-11", mode !== "view" && "px-2 font-semibold text-primary")}
            onClick={() => {
              if (mode !== "view") {
                onModeChange("view");
                return;
              }
              // Before the host re-renders: iOS raises its keyboard only for
              // a focus taken inside the tap's own handler.
              editor?.startEditing();
              onModeChange("edit");
            }}
          >
            {mode === "view" ? (
              <>
                <IconPencil size={16} aria-hidden="true" />
                {t.startEditing}
              </>
            ) : (
              t.doneEditing
            )}
          </Button>
        )}
      </div>
    </Toolbar>
  );
}

export default NotesToolbar;
