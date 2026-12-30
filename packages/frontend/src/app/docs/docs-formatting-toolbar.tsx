import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorAPI, EditContext } from "@wafflebase/docs";
import { DEFAULT_BLOCK_STYLE, DEFAULT_INLINE_STYLE } from "@wafflebase/docs";
import { Toolbar, ToolbarButton, ToolbarSeparator } from "@/components/ui/toolbar";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { TEXT_COLORS, BG_COLORS } from "@/components/formatting-colors";
import { ColorPickerGrid } from "@/components/color-picker-grid";
import { ColorSwatchButton } from "@/components/color-swatch-button";
import { useMenuCloseHandlers } from "@/components/menu-focus";
import {
  IconBold,
  IconItalic,
  IconUnderline,
  IconAlignLeft,
  IconAlignCenter,
  IconAlignRight,
  IconAlignJustified,
  IconTypography,
  IconHighlight,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconList,
  IconListNumbers,
  IconIndentDecrease,
  IconIndentIncrease,
  IconLink,
  IconTable,
  IconHash,
  IconSuperscript,
  IconPhoto,
  IconDotsVertical,
  IconChevronDown,
  IconClearFormatting,
  IconBrush,
  IconFileSettings,
  IconKeyboard,
  IconSearch,
} from "@tabler/icons-react";
import { Toggle } from "@/components/ui/toggle";
import { TableGridPicker } from "@/components/table-grid-picker";
import {
  insertImageFromFile,
  insertImageFromUrl,
  type DocsImageUpload,
} from "./image-insert";
import { DocsPageSetupDialog } from "./docs-page-setup-dialog";
import { docsToolbarMessages } from "./toolbar.messages";
import { ZoomControl, type ZoomController } from "@/app/shared/zoom";
import {
  TextStyleGroup,
  TextFormatGroup,
  TextParagraphGroup,
  FontFamilyPicker,
  FontSizePicker,
  LineSpacingPicker,
  InsertLinkButton,
  ensureFontLink,
  clampFontSize,
  isStyleOn,
} from "@/components/text-formatting";
import { STYLE_OPTIONS } from "@/components/text-formatting/text-style-options";
import { fetchMyDocStyles, saveMyDocStyles } from "@/api/doc-styles";
import { toast } from "sonner";
import {
  ariaKeyShortcuts,
  formatCombo,
  withShortcut,
} from "@wafflebase/core/keymap";
import {
  DOCS_HOST_SHORTCUTS,
  docsKeyCombos,
  docsShortcut,
  type DocsKeyCommand,
} from "@wafflebase/docs";
import { DocsShortcutsHelp } from "./docs-shortcuts-help";
import { ToolbarOverflow } from "@/components/toolbar-overflow";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { DocsDoneButton, DocsViewMenuItems } from "./docs-view-options";
import { useDocsReading } from "./docs-view-mode";

// ─── Docs-specific sub-components ────────────────────────────────────────────

/**
 * Format painter — the button form of the docs engine's `Mod+Alt+C` /
 * `Mod+Alt+V` pair. It drives `EditorAPI.copyFormat()` /
 * `pasteFormat()`; nothing about the behaviour lives here.
 *
 * Pressing it picks the caret's format up, and the toggle stays lit while a
 * format is held. Pressing it again applies that format to the current
 * selection and lets it go — a single-shot paint, the way Google Docs
 * behaves. With nothing selected the second press just lets it go, which is
 * how the painter is cancelled.
 *
 * The lit state is read back from the editor rather than tracked locally, so
 * a format picked up with the keyboard lights the button too — and the
 * keyboard flow keeps its own semantics (the shortcut pair is *sticky*: one
 * pick-up can be pasted onto several selections).
 *
 * The two subscription members are called through `supportsPainter` rather
 * than directly. This toggle is the only place in the toolbar that reaches a
 * *new* `EditorAPI` member at **mount** — every other new member is reached
 * from a click handler, where a missing method costs one press. Here it would
 * throw inside an effect and take the whole toolbar down with it, and this
 * package has no `tsc` to catch an `EditorAPI` that is missing them (the
 * frontend's only type gate is `eslint`, and its test doubles are built with
 * `as unknown as EditorAPI`). `EditorAPI` is also exported from
 * `@wafflebase/docs`, so an out-of-tree adapter can be behind by a version.
 * An editor that cannot report a held format renders the button disabled —
 * the same state a null editor gets — instead of blanking the document.
 */
function supportsPainter(editor: EditorAPI | null): editor is EditorAPI {
  return (
    !!editor &&
    typeof editor.hasCopiedFormat === "function" &&
    typeof editor.onCopiedFormatChange === "function"
  );
}

function FormatPainterToggle({ editor }: { editor: EditorAPI | null }) {
  const [active, setActive] = useState(false);
  const supported = supportsPainter(editor);

  useEffect(() => {
    if (!supportsPainter(editor)) {
      setActive(false);
      return;
    }
    setActive(editor.hasCopiedFormat());
    return editor.onCopiedFormatChange(() => setActive(editor.hasCopiedFormat()));
  }, [editor]);

  const t = docsToolbarMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          className="h-7 w-7 cursor-pointer"
          pressed={active}
          disabled={!supported}
          aria-label={t.formatPainter}
          aria-keyshortcuts={ariaKeyShortcuts(
            docsShortcut(active ? "pasteFormat" : "copyFormat"),
          )}
          // Keep the caret / selection in the canvas: the second press writes
          // to whatever is selected, so a blur before the click would be the
          // difference between painting and doing nothing. Same guard the
          // shared B/I/U toggles use.
          onMouseDown={(e) => e.preventDefault()}
          onPressedChange={(pressed) => {
            if (!supportsPainter(editor)) return;
            if (pressed) {
              editor.copyFormat();
            } else {
              // No selection → nothing is written and the press reads as
              // "cancel", which is exactly what clearing it afterwards means.
              editor.pasteFormat();
              editor.clearCopiedFormat();
            }
            editor.focus();
          }}
        >
          <IconBrush size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>
        {active
          ? t.applyFormatting(formatCombo(docsShortcut("pasteFormat")))
          : t.copyFormatting(formatCombo(docsShortcut("copyFormat")))}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Toolbar entry point for the Page Setup dialog (paper size / orientation /
 * margins). The dialog itself is mounted once by the toolbar, because the
 * mobile overflow menu opens it too and a dialog rendered inside a
 * `DropdownMenuItem` unmounts with the menu.
 */
function PageSetupButton({
  editor,
  onOpen,
}: {
  editor: EditorAPI | null;
  onOpen: () => void;
}) {
  const t = docsToolbarMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToolbarButton onClick={onOpen} disabled={!editor} aria-label={t.pageSetup}>
          <IconFileSettings size={16} />
        </ToolbarButton>
      </TooltipTrigger>
      <TooltipContent>{t.pageSetup}</TooltipContent>
    </Tooltip>
  );
}

/** Opens the Mod+/ shortcut sheet — the visible way in to it. */
function ShortcutsButton({ onOpen }: { onOpen: () => void }) {
  const t = docsToolbarMessages();
  const combo = DOCS_HOST_SHORTCUTS.showShortcuts;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToolbarButton
          onClick={onOpen}
          aria-label={t.keyboardShortcuts}
          aria-keyshortcuts={ariaKeyShortcuts(combo)}
        >
          <IconKeyboard size={16} />
        </ToolbarButton>
      </TooltipTrigger>
      <TooltipContent>{withShortcut(t.keyboardShortcuts, combo)}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A phone overflow-menu row's shortcut hint, for a hardware keyboard. A
 * touch-only screen has no keys to press, so it hides there.
 */
function MenuShortcut({ command }: { command: DocsKeyCommand }) {
  return (
    <span className="ml-auto pl-4 text-xs text-muted-foreground pointer-coarse:hidden">
      {formatCombo(docsShortcut(command))}
    </span>
  );
}

function TableDropdown({ editor }: { editor: EditorAPI | null }) {
  const [open, setOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const t = docsToolbarMessages();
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
        // Radix focuses the menu content container on open; redirect
        // focus to the grid so its arrow-key handler is reachable.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          contentRef.current
            ?.querySelector<HTMLElement>('[role="grid"]')
            ?.focus();
        }}
      >
        <TableGridPicker
          onSelect={(rows, cols) => {
            editor?.insertTable(rows, cols);
            editor?.focus();
            setOpen(false);
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function InsertImageDropdown({
  editor,
  uploadImage,
}: {
  editor: EditorAPI | null;
  uploadImage?: DocsImageUpload;
}) {
  const [open, setOpen] = useState(false);
  const [urlMode, setUrlMode] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const t = docsToolbarMessages();

  // Reset the dropdown's internal view back to the two-item menu. Used
  // by every code path that closes the dropdown — both the Radix
  // `onOpenChange` callback (user clicked outside / pressed Esc) and
  // our own programmatic closes (Upload / Insert submit). Setting the
  // controlled `open` prop to `false` does NOT re-fire `onOpenChange`,
  // so programmatic closes used to leave `urlMode === true` behind
  // and the dropdown reopened on the URL form next time.
  const closeAndReset = () => {
    setOpen(false);
    setUrlMode(false);
    setUrlInput("");
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      closeAndReset();
    } else {
      setOpen(true);
    }
  };

  const handlePickFile = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset the input so selecting the same file twice still fires the
    // change event next time.
    e.target.value = "";
    if (!file || !editor) return;
    closeAndReset();
    await insertImageFromFile(editor, file, undefined, uploadImage);
  };

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    const inserted = await insertImageFromUrl(editor, urlInput);
    // Only close the dropdown when the image was successfully
    // inserted. On validation / load failure the form stays open so
    // the user can correct the URL instead of retyping it.
    if (inserted) {
      closeAndReset();
    }
  };

  // One box for the input and its trigger: the toolbar's fold strip
  // measures its top-level children, and a bare `display: none` input
  // would be a zero-width child the fold arithmetic cannot place.
  return (
    <span className="inline-flex">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={handleFileChange}
      />
      <DropdownMenu open={open} onOpenChange={handleOpenChange}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <ToolbarButton aria-label={t.insertImage}>
                <IconPhoto size={16} />
              </ToolbarButton>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{t.insertImage}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="start" sideOffset={4} className="min-w-[220px]">
          {urlMode ? (
            <form className="flex flex-col gap-2 p-2" onSubmit={handleUrlSubmit}>
              <label className="text-xs text-muted-foreground" htmlFor="insert-image-url">
                {t.imageUrl}
              </label>
              <input
                id="insert-image-url"
                type="url"
                autoFocus
                placeholder="https://…"
                value={urlInput}
                onChange={(ev) => setUrlInput(ev.target.value)}
                className="h-7 rounded border border-input-border bg-background px-2 text-base md:pointer-fine:text-sm focus-ring"
              />
              <div className="flex items-center justify-end gap-1">
                <button
                  type="button"
                  className="cursor-pointer rounded px-2 py-1 text-xs hover:bg-muted"
                  onClick={() => {
                    setUrlMode(false);
                    setUrlInput("");
                  }}
                >
                  {t.back}
                </button>
                <button
                  type="submit"
                  className="cursor-pointer rounded bg-primary px-2 py-1 text-xs text-primary-foreground hover:bg-primary-hover focus-ring"
                >
                  {t.insert}
                </button>
              </div>
            </form>
          ) : (
            <>
              <DropdownMenuItem onClick={handlePickFile}>
                {t.uploadFromComputer}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={(ev) => {
                  // Keep the menu open so the URL input can render
                  // inside it. Without preventDefault, Radix closes
                  // the menu on `select`.
                  ev.preventDefault();
                  setUrlMode(true);
                }}
              >
                {t.byUrl}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

interface DocsFormattingToolbarProps {
  editor: EditorAPI | null;
  editContext?: EditContext;
  /**
   * Which route the Insert → Image file pick uploads through. Omitted on the
   * owner route, which uses the authenticated default; an anonymous
   * share-link mount passes its editor-token uploader (issue #1037).
   */
  uploadImage?: DocsImageUpload;
  /**
   * The view's zoom. The dropdown sits after Paint format, where Google
   * Docs keeps it; omitted, no dropdown renders.
   */
  zoom?: ZoomController | null;
}

/**
 * On a phone, the formatting controls scroll sideways in their own inner
 * strip so the controls after it (the overflow menu) stay pinned on
 * screen. Elsewhere it renders its children straight into the toolbar.
 */
function ScrollingStrip({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  if (!enabled) return <>{children}</>;
  return (
    <Toolbar className="min-w-0 flex-1 border-b-0 bg-transparent p-0 pointer-coarse:py-0">
      {children}
    </Toolbar>
  );
}

export function DocsFormattingToolbar({ editor, editContext = 'body', uploadImage, zoom }: DocsFormattingToolbarProps) {
  const isMobile = useIsMobile();
  const coarse = useCoarsePointer();
  const reading = useDocsReading(editor);
  const t = docsToolbarMessages();
  // Controlled open state for the header/footer slim color palettes — the
  // swatches are plain <button>s, not DropdownMenuItem, so Radix can't
  // auto-close them.
  const [slimTextColorOpen, setSlimTextColorOpen] = useState(false);
  const [slimHighlightOpen, setSlimHighlightOpen] = useState(false);
  // Mounted once at the toolbar root — the desktop button and the mobile
  // overflow menu both open it, and the menu unmounts its own children.
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  // The toolbar's own entry point to the Mod+/ sheet, mounted here for the
  // same reason as Page setup.
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Defer the slim-toolbar alignment commit to onCloseAutoFocus (same pattern
  // as TextParagraphGroup) so `editor.focus()` runs after Radix's FocusScope
  // teardown and sticks, instead of the scope stealing focus back to the trigger.
  const pendingSlimAlignRef = useRef<
    "left" | "center" | "right" | "justify" | null
  >(null);
  // The phone's menu was closed by what one types in next: the note of a new
  // footnote. The menu would give the focus back to its button.
  const typesNextRef = useRef(false);
  // Only refocus the editor when the palette was dismissed by a swatch
  // click. Outside-click / Esc fall through to Radix's default so we
  // don't yank focus from the user's actual click target.
  const slimTextColorMenu = useMenuCloseHandlers(() => editor?.focus());
  const slimHighlightMenu = useMenuCloseHandlers(() => editor?.focus());

  const handleUndo = useCallback(() => editor?.undo(), [editor]);
  const handleRedo = useCallback(() => editor?.redo(), [editor]);

  const handleSaveDefaultStyles = useCallback(async () => {
    if (!editor) return;
    try {
      await saveMyDocStyles(editor.getDocStyles());
      toast.success(docsToolbarMessages().savedDefaultStyles);
    } catch {
      toast.error(docsToolbarMessages().saveDefaultStylesFailed);
    }
  }, [editor]);

  const handleUseDefaultStyles = useCallback(async () => {
    if (!editor) return;
    try {
      const styles = await fetchMyDocStyles();
      editor.setDocStyles(styles);
      toast.success(docsToolbarMessages().appliedDefaultStyles);
    } catch {
      toast.error(docsToolbarMessages().loadDefaultStylesFailed);
    }
  }, [editor]);

  const handleInsertPageNumber = useCallback(() => {
    editor?.insertPageNumber();
    editor?.focus();
  }, [editor]);

  const handleInsertFootnote = useCallback(() => {
    editor?.insertFootnote();
    editor?.focus();
  }, [editor]);

  // ── Reactive selection summary ────────────────────────────────────────────
  // Drives the FontFamily / FontSize / LineSpacing pickers. Placed above the
  // header/footer early return so the slim toolbar (Task 12) can read the
  // same state. `editor.onCursorMove` is multi-listener and returns an
  // unsubscribe function — we MUST call it on cleanup so we do not leak
  // stale closures into the editor across remounts (and to keep parity
  // with the presence broadcaster registered in docs-view.tsx).
  type RangeSummary = ReturnType<NonNullable<typeof editor>["getRangeStyleSummary"]>;
  const [summary, setSummary] = useState<Partial<RangeSummary>>({});
  // Seeded from the model default rather than a literal 1.5: `getBlockStyle()`
  // returns the *named-style-resolved* leading (a Title reads 1.15), so the only
  // place a bare number belongs is the pre-editor initial state, and even that
  // should name where it comes from.
  const [lineHeight, setLineHeight] = useState<number>(
    DEFAULT_BLOCK_STYLE.lineHeight,
  );

  useEffect(() => {
    if (!editor) return;
    // The Google Fonts <link> is now injected by `useGoogleFontsLink()`
    // in `docs-view.tsx` so read-only viewers get the same web fonts;
    // the toolbar itself no longer needs to trigger it.
    const refresh = () => {
      setSummary(editor.getRangeStyleSummary());
      const bs = editor.getBlockStyle();
      setLineHeight(
        typeof bs.lineHeight === "number"
          ? bs.lineHeight
          : DEFAULT_BLOCK_STYLE.lineHeight,
      );
    };
    refresh();
    const unsubscribe = editor.onCursorMove(refresh);
    return unsubscribe;
  }, [editor]);

  // Distinguish "unset throughout the selection" (use the document default,
  // matching what the renderer paints) from "mixed values" (show empty in the
  // picker). Without this fallback a fresh document — whose only inline has
  // an empty `style: {}` — would render the family picker with an em-dash
  // and the size input empty, even though the renderer is laying out at the
  // default Arial 11.
  const familyValue =
    summary.fontFamily === "mixed"
      ? undefined
      : (summary.fontFamily ?? DEFAULT_INLINE_STYLE.fontFamily);
  const sizeValue =
    summary.fontSize === "mixed"
      ? undefined
      : (summary.fontSize ?? DEFAULT_INLINE_STYLE.fontSize);

  // DocStore does not currently expose a `fonts` registry, so the
  // ensureFont prefetch hook is best-effort: cast to read it without
  // adding a typing dependency on a yet-to-be-wired field.
  const ensureFont = (family: string) => {
    if (!editor) return;
    // Inject the per-family Google Fonts <link> first so the @font-face
    // exists before the registry's document.fonts.load(). No-ops for
    // curated/system families already covered by the bootstrap link.
    ensureFontLink(family);
    const store = editor.getStore() as unknown as {
      fonts?: { ensureFont?: (f: string) => void };
    };
    store.fonts?.ensureFont?.(family);
  };

  const handleFontFamily = (family: string) => {
    if (!editor) return;
    ensureFont(family);
    editor.applyStyle({ fontFamily: family });
    editor.focus();
  };
  const handleFontSize = (size: number) => {
    editor?.applyStyle({ fontSize: size });
    editor?.focus();
  };
  const handleFontSizeStepMixed = (delta: number) => {
    editor?.stepSelectionFontSize(delta, clampFontSize);
    editor?.focus();
  };
  const handleLineSpacing = (lh: number) => {
    editor?.applyBlockStyle({ lineHeight: lh });
    editor?.focus();
  };
  const handleClearFormatting = () => {
    editor?.clearInlineFormatting();
    editor?.focus();
  };

  // Nothing here applies to a document being read.
  if (reading) return null;

  const isHeaderFooter = editContext === 'header' || editContext === 'footer';
  const contextLabel = editContext === 'header' ? t.header : t.footer;

  // ── Header / Footer editing context ──────────────────────────────────────
  // A slimmed-down toolbar: B/I/U, colors, alignment, page number.
  // Does not use the shared formatting groups because the header/footer
  // surface is intentionally narrower (no lists, no link, no styles dropdown).
  if (isHeaderFooter) {
    // Toggle off the range summary, not the caret style: with a backward
    // selection the caret sits at the range's start and `getSelectionStyle()`
    // reports the run *before* it, inverting the wrong value (issue #715).
    const toggleBold = () => {
      if (!editor) return;
      editor.applyStyle({ bold: !isStyleOn(editor.getRangeStyleSummary().bold) });
    };
    const toggleItalic = () => {
      if (!editor) return;
      editor.applyStyle({
        italic: !isStyleOn(editor.getRangeStyleSummary().italic),
      });
    };
    const toggleUnderline = () => {
      if (!editor) return;
      editor.applyStyle({
        underline: !isStyleOn(editor.getRangeStyleSummary().underline),
      });
    };
    // `undefined` — not `""` — clears the color: the store turns an
    // explicitly-undefined key into an attribute removal, while an empty
    // string would be stored as a real (invalid) color. See issue #728.
    const handleTextColor = (color: string | undefined) => {
      editor?.applyStyle({ color });
      slimTextColorMenu.markSwatchClicked();
      setSlimTextColorOpen(false);
    };
    const handleHighlightColor = (backgroundColor: string | undefined) => {
      editor?.applyStyle({ backgroundColor });
      slimHighlightMenu.markSwatchClicked();
      setSlimHighlightOpen(false);
    };
    const handleAlign = (alignment: "left" | "center" | "right" | "justify") => {
      editor?.applyBlockStyle({ alignment });
      editor?.focus();
    };

    const slimSelectionStyle = editor?.getSelectionStyle();
    // The pressed state comes from the same range summary the click decides
    // from, so the button can never render "on" while clicking it turns the
    // style on — the caret/range disagreement issue #715 is about. Matches
    // `TextFormatGroup`, which the slim toolbar deliberately does not share.
    const slimSummary = editor?.getRangeStyleSummary();
    const slimAlignment = editor?.getBlockStyle()?.alignment ?? "left";
    const SlimAlignIcon =
      slimAlignment === "center"
        ? IconAlignCenter
        : slimAlignment === "right"
          ? IconAlignRight
          : slimAlignment === "justify"
            ? IconAlignJustified
            : IconAlignLeft;

    return (
      <Toolbar>
        <span className="mr-2 text-xs text-muted-foreground">{contextLabel}</span>

        <ToolbarSeparator />
        {zoom && (
          <>
            <ZoomControl controller={zoom} fitLabel={t.fitWidth} />
            <ToolbarSeparator />
          </>
        )}
        <FontFamilyPicker
          value={familyValue}
          onChange={handleFontFamily}
          onPrefetch={ensureFont}
        />
        <FontSizePicker value={sizeValue} onChange={handleFontSize} onStepMixed={handleFontSizeStepMixed} />
        <ToolbarSeparator />

        {/* ── Font Styles ── */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle size="sm" pressed={isStyleOn(slimSummary?.bold)} onPressedChange={toggleBold} className="h-7 w-7 cursor-pointer" aria-label={t.bold} aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("bold"))}>
              <IconBold size={16} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>{withShortcut(t.bold, docsShortcut("bold"))}</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle size="sm" pressed={isStyleOn(slimSummary?.italic)} onPressedChange={toggleItalic} className="h-7 w-7 cursor-pointer" aria-label={t.italic} aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("italic"))}>
              <IconItalic size={16} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>{withShortcut(t.italic, docsShortcut("italic"))}</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle size="sm" pressed={isStyleOn(slimSummary?.underline)} onPressedChange={toggleUnderline} className="h-7 w-7 cursor-pointer" aria-label={t.underline} aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("underline"))}>
              <IconUnderline size={16} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>{withShortcut(t.underline, docsShortcut("underline"))}</TooltipContent>
        </Tooltip>

        <Popover modal open={slimTextColorOpen} onOpenChange={setSlimTextColorOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <ColorSwatchButton
                  icon={<IconTypography size={14} />}
                  color={slimSelectionStyle?.color || "var(--wb-ink)"}
                  label={t.textColor}
                />
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>{t.textColor}</TooltipContent>
          </Tooltip>
          <PopoverContent
            align="start"
            className="w-auto p-2"
            onCloseAutoFocus={slimTextColorMenu.onCloseAutoFocus}
          >
            <ColorPickerGrid colors={TEXT_COLORS} onSelect={handleTextColor} onReset={() => handleTextColor(undefined)} />
          </PopoverContent>
        </Popover>

        <Popover modal open={slimHighlightOpen} onOpenChange={setSlimHighlightOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <ColorSwatchButton
                  icon={<IconHighlight size={14} />}
                  color={slimSelectionStyle?.backgroundColor || "var(--wb-paper)"}
                  label={t.highlightColor}
                />
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>{t.highlightColor}</TooltipContent>
          </Tooltip>
          <PopoverContent
            align="start"
            className="w-auto p-2"
            onCloseAutoFocus={slimHighlightMenu.onCloseAutoFocus}
          >
            <ColorPickerGrid colors={BG_COLORS} onSelect={handleHighlightColor} onReset={() => handleHighlightColor(undefined)} noneLabel={t.none} />
          </PopoverContent>
        </Popover>

        <ToolbarSeparator />

        {/* ── Alignment ── */}
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <ToolbarButton variant="menu" aria-label={t.textAlignment}>
                  <SlimAlignIcon size={16} />
                  <IconChevronDown size={12} className="ml-0.5 opacity-50" />
                </ToolbarButton>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t.textAlignment}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent
            className="w-[200px]"
            onCloseAutoFocus={(e) => {
              const pick = pendingSlimAlignRef.current;
              if (pick === null) return;
              e.preventDefault();
              pendingSlimAlignRef.current = null;
              handleAlign(pick);
            }}
          >
            <DropdownMenuCheckboxItem checked={slimAlignment === "left"} aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("alignLeft"))} className="flex items-center justify-between" onClick={() => { pendingSlimAlignRef.current = "left"; }}>
              <span className="flex items-center"><IconAlignLeft size={16} className="mr-2" />{t.alignLeft}</span>
              <span className="text-xs text-muted-foreground pointer-coarse:hidden">{formatCombo(docsShortcut("alignLeft"))}</span>
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={slimAlignment === "center"} aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("alignCenter"))} className="flex items-center justify-between" onClick={() => { pendingSlimAlignRef.current = "center"; }}>
              <span className="flex items-center"><IconAlignCenter size={16} className="mr-2" />{t.alignCenter}</span>
              <span className="text-xs text-muted-foreground pointer-coarse:hidden">{formatCombo(docsShortcut("alignCenter"))}</span>
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={slimAlignment === "right"} aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("alignRight"))} className="flex items-center justify-between" onClick={() => { pendingSlimAlignRef.current = "right"; }}>
              <span className="flex items-center"><IconAlignRight size={16} className="mr-2" />{t.alignRight}</span>
              <span className="text-xs text-muted-foreground pointer-coarse:hidden">{formatCombo(docsShortcut("alignRight"))}</span>
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={slimAlignment === "justify"} aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("justify"))} className="flex items-center justify-between" onClick={() => { pendingSlimAlignRef.current = "justify"; }}>
              <span className="flex items-center"><IconAlignJustified size={16} className="mr-2" />{t.alignJustify}</span>
              <span className="text-xs text-muted-foreground">{formatCombo(docsShortcut("justify"))}</span>
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <ToolbarSeparator />

        {/* ── Page Number ── */}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className="inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded-md px-2 text-xs hover:bg-muted"
              onClick={handleInsertPageNumber}
              aria-label={t.insertPageNumber}
            >
              <IconHash size={16} />
              <span>{t.pageNumber}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>{t.insertPageNumber}</TooltipContent>
        </Tooltip>
        <DocsDoneButton editor={editor} />
      </Toolbar>
    );
  }

  // ── Body editing context ──────────────────────────────────────────────────
  // Full toolbar — uses shared text-formatting components for the text
  // formatting controls; docs-specific items (table, image, export, overflow
  // mobile menu) remain inline.

  // The mobile overflow menu still needs to drive the same operations.
  // Define minimal local callbacks for the mobile menu only.
  const handleAlignMobile = (alignment: "left" | "center" | "right" | "justify") => {
    editor?.applyBlockStyle({ alignment });
    editor?.focus();
  };
  const handleBlockTypeMobile = (type: Parameters<EditorAPI["setBlockType"]>[0], opts?: Parameters<EditorAPI["setBlockType"]>[1]) => {
    editor?.setBlockType(type, opts);
    editor?.focus();
  };
  const handleInsertLinkMobile = () => {
    editor?.requestLink();
  };

  // Strikethrough hidden in the Docs toolbar — it lives on the shared
  // component for the slides text-edit state, but the Docs toolbar keeps
  // the primary inline-format row compact (B/I/U + colors). Link is
  // hoisted out of the format group into the Insert cluster so "insert
  // something" actions (Link/Image/Table) sit together.
  const textFormatGroup = (
    <TextFormatGroup
      editor={editor}
      showStrikethrough={false}
      showLink={false}
      defaultTextColor="var(--wb-ink)"
      defaultHighlightColor="var(--wb-paper)"
    />
  );

  return (
    // Desktop: `[&>*]:shrink-0` keeps every pinned control at its size, so
    // only the `ToolbarOverflow` strip gives up room in a narrow window.
    <Toolbar className={isMobile ? "overflow-hidden" : "[&>*]:shrink-0"}>
      <ScrollingStrip enabled={isMobile}>
      {/* ── Undo / Redo ── */}
      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton onClick={handleUndo} aria-label={t.undo} aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("undo"))}>
            <IconArrowBackUp size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>{withShortcut(t.undo, docsShortcut("undo"))}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton onClick={handleRedo} aria-label={t.redo} aria-keyshortcuts={ariaKeyShortcuts(docsKeyCombos("redo"))}>
            <IconArrowForwardUp size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>
          {withShortcut(t.redo, docsShortcut("redo"))}
        </TooltipContent>
      </Tooltip>

      {/* Google Docs puts Paint format immediately after Undo/Redo. */}
      <FormatPainterToggle editor={editor} />

      <ToolbarSeparator />

      {/* ── Zoom ── after Paint format, as in Google Docs. On a phone it
          goes last in the strip instead (below), so it never pushes Bold,
          Italic and Underline off screen; a pinch is the phone's main way
          in. */}
      {zoom && !isMobile && (
        <>
          <ZoomControl controller={zoom} fitLabel={t.fitWidth} />
          <ToolbarSeparator />
        </>
      )}

      {isMobile ? (
        <>
          {textFormatGroup}
          {zoom && (
            <>
              <ToolbarSeparator />
              <ZoomControl controller={zoom} fitLabel={t.fitWidth} />
            </>
          )}
        </>
      ) : (
        // Everything after Undo/Redo, Paint format and Zoom folds, from
        // the tail, into a ⋮ More menu when the window (or the homepage
        // demo's frame) is too narrow. DOM order is the fold priority:
        // document-level and paragraph controls go first, text style,
        // font and B/I/U stay longest. Page setup and Shortcuts open
        // dialogs whose state lives at the toolbar root, outside the strip,
        // so the menu copy cannot mount a second one. A picker that owns
        // its dialog (Font's "More fonts") keeps it per instance: the copy
        // the user opened is the only one with it open.
        <ToolbarOverflow moreLabel={t.moreFormatting} moreTooltip={t.more}>
          <TextStyleGroup
            editor={editor}
            onSaveDefaultStyles={handleSaveDefaultStyles}
            onUseDefaultStyles={handleUseDefaultStyles}
          />
          <ToolbarSeparator />
          <FontFamilyPicker
            value={familyValue}
            onChange={handleFontFamily}
            onPrefetch={ensureFont}
          />
          <FontSizePicker value={sizeValue} onChange={handleFontSize} onStepMixed={handleFontSizeStepMixed} />
          <ToolbarSeparator />

          {textFormatGroup}

          <ToolbarSeparator />

          <InsertLinkButton
            onClick={() => editor?.requestLink()}
            disabled={!editor}
          />

          <InsertImageDropdown editor={editor} uploadImage={uploadImage} />

          <TableDropdown editor={editor} />

          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                onClick={handleInsertFootnote}
                disabled={!editor || editContext !== 'body'}
                aria-label={t.insertFootnote}
                aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("footnote"))}
              >
                <IconSuperscript size={16} />
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{withShortcut(t.insertFootnote, docsShortcut("footnote"))}</TooltipContent>
          </Tooltip>

          <ToolbarSeparator />

          {/* ── Paragraph styles (align, lists, indent) ── */}
          <TextParagraphGroup editor={editor} />

          <ToolbarSeparator />

          <LineSpacingPicker value={lineHeight} onChange={handleLineSpacing} />

          <ToolbarSeparator />

          {/* Document-level, not text formatting — so it sits at the end
              rather than among the inline/paragraph controls. */}
          <PageSetupButton editor={editor} onOpen={() => setPageSetupOpen(true)} />
          <ShortcutsButton onOpen={() => setShortcutsOpen(true)} />
          {/* A keyboard has Mod+F; a touch screen needs a button. */}
          {coarse && (
            <ToolbarButton
              onClick={() => editor?.requestFind()}
              disabled={!editor}
              aria-label={t.findInDocument}
            >
              <IconSearch size={16} />
            </ToolbarButton>
          )}
        </ToolbarOverflow>
      )}
      </ScrollingStrip>

      {/* ── Mobile overflow menu ── pinned outside the scrolling strip so
          the entry to everything the phone toolbar leaves out is always on
          screen, not a sideways swipe away. */}
      {isMobile && (
        <>
          <ToolbarSeparator />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <ToolbarButton aria-label={t.moreFormatting}>
                <IconDotsVertical size={16} />
              </ToolbarButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(e) => {
                if (!typesNextRef.current) return;
                typesNextRef.current = false;
                e.preventDefault();
                editor?.focus();
              }}
            >
              <DropdownMenuLabel>{t.menu.font}</DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={(e) => e.preventDefault()}
                className="flex flex-col items-stretch gap-1 p-2"
              >
                <FontFamilyPicker
                  value={familyValue}
                  onChange={handleFontFamily}
                />
                <FontSizePicker value={sizeValue} onChange={handleFontSize} onStepMixed={handleFontSizeStepMixed} />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t.menu.styles}</DropdownMenuLabel>
              {STYLE_OPTIONS.map((opt) => (
                <DropdownMenuItem
                  key={opt.label}
                  onClick={() =>
                    handleBlockTypeMobile(
                      opt.type,
                      "headingLevel" in opt ? { headingLevel: opt.headingLevel } : undefined,
                    )
                  }
                >
                  <span className={opt.className}>{opt.label}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t.menu.insert}</DropdownMenuLabel>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("link"))} onClick={handleInsertLinkMobile}>
                <IconLink size={16} className="mr-2" />
                {t.link}
                <MenuShortcut command="link" />
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  const input = document.createElement("input");
                  input.type = "file";
                  input.accept = "image/*";
                  input.onchange = async (e) => {
                    const file = (e.target as HTMLInputElement).files?.[0];
                    if (file && editor) {
                      await insertImageFromFile(
                        editor,
                        file,
                        undefined,
                        uploadImage,
                      );
                    }
                  };
                  input.click();
                }}
              >
                <IconPhoto size={16} className="mr-2" />
                {t.image}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  editor?.insertTable(3, 3);
                  editor?.focus();
                }}
              >
                <IconTable size={16} className="mr-2" />
                {t.table3x3}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={editContext !== 'body'}
                aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("footnote"))}
                onClick={() => {
                  typesNextRef.current = true;
                  handleInsertFootnote();
                }}
              >
                <IconSuperscript size={16} className="mr-2" />
                {t.footnote}
                <MenuShortcut command="footnote" />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t.menu.align}</DropdownMenuLabel>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("alignLeft"))} onClick={() => handleAlignMobile("left")}>
                <IconAlignLeft size={16} className="mr-2" />
                {t.alignLeft}
                <MenuShortcut command="alignLeft" />
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("alignCenter"))} onClick={() => handleAlignMobile("center")}>
                <IconAlignCenter size={16} className="mr-2" />
                {t.alignCenter}
                <MenuShortcut command="alignCenter" />
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("alignRight"))} onClick={() => handleAlignMobile("right")}>
                <IconAlignRight size={16} className="mr-2" />
                {t.alignRight}
                <MenuShortcut command="alignRight" />
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("justify"))} onClick={() => handleAlignMobile("justify")}>
                <IconAlignJustified size={16} className="mr-2" />
                {t.alignJustify}
                <MenuShortcut command="justify" />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t.menu.list}</DropdownMenuLabel>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("orderedList"))} onClick={() => { editor?.toggleList("ordered"); editor?.focus(); }}>
                <IconListNumbers size={16} className="mr-2" />
                {t.numberedList}
                <MenuShortcut command="orderedList" />
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("unorderedList"))} onClick={() => { editor?.toggleList("unordered"); editor?.focus(); }}>
                <IconList size={16} className="mr-2" />
                {t.bulletedList}
                <MenuShortcut command="unorderedList" />
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("outdent"))} onClick={() => { editor?.outdent(); editor?.focus(); }}>
                <IconIndentDecrease size={16} className="mr-2" />
                {t.decreaseIndent}
                <MenuShortcut command="outdent" />
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("indent"))} onClick={() => { editor?.indent(); editor?.focus(); }}>
                <IconIndentIncrease size={16} className="mr-2" />
                {t.increaseIndent}
                <MenuShortcut command="indent" />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t.menu.spacing}</DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={(e) => e.preventDefault()}
                className="p-2"
              >
                <LineSpacingPicker
                  value={lineHeight}
                  onChange={handleLineSpacing}
                />
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("clearFormatting"))} onClick={handleClearFormatting}>
                <IconClearFormatting size={16} className="mr-2" />
                {t.clearFormatting}
                <MenuShortcut command="clearFormatting" />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t.menu.document}</DropdownMenuLabel>
              <DocsViewMenuItems editor={editor} />
              <DropdownMenuItem onClick={() => setPageSetupOpen(true)}>
                <IconFileSettings size={16} className="mr-2" />
                {t.pageSetup}
              </DropdownMenuItem>
              <DropdownMenuItem
                aria-keyshortcuts={ariaKeyShortcuts(DOCS_HOST_SHORTCUTS.showShortcuts)}
                onClick={() => setShortcutsOpen(true)}
              >
                <IconKeyboard size={16} className="mr-2" />
                {t.keyboardShortcuts}
                <span className="ml-auto pl-4 text-xs text-muted-foreground pointer-coarse:hidden">
                  {formatCombo(DOCS_HOST_SHORTCUTS.showShortcuts)}
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      <DocsDoneButton editor={editor} />

      <DocsPageSetupDialog
        editor={editor}
        open={pageSetupOpen}
        onOpenChange={setPageSetupOpen}
      />
      <DocsShortcutsHelp open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </Toolbar>
  );
}
