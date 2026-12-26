/**
 * Mobile slides toolbar — morphing renderer.
 *
 * State machine (`state.kind`) is shared with the desktop toolbar and
 * computed by `getToolbarState` in `state.ts`:
 *
 * While the deck is being read (`phone.editing` is false) the bar holds only
 * Edit and ⋮; every editing bar ends in ✓Done.
 *
 * - idle      → +Slide · +Insert (sheet) · ⋮
 * - object    → +Slide · 🎨Format (sheet) · ≡Arrange (dropdown) · ⋮
 * - text-edit → +Slide · B/I/U · Aa Format (sheet) · ✓Done
 *
 * Each contextual sheet reuses the same desktop controls (ShapeControls,
 * ImageControls, TextElementControls, TextFormatGroup,
 * TextParagraphGroup, ArrangeMenu, ShapePicker, LinePicker) so the
 * editing surface area stays in lockstep — no parallel mobile API. The
 * block-style picker is intentionally omitted on both surfaces; see
 * `text-edit-section.tsx` for the rationale.
 */

import { useCallback, useState, useSyncExternalStore } from "react";
import type {
  InsertKind,
  SlidesEditor,
  SlidesStore,
  Theme,
} from "@wafflebase/slides";
import { findElementPath } from "@wafflebase/slides";
import {
  IconBold,
  IconCheck,
  IconDotsVertical,
  IconItalic,
  IconLetterT,
  IconLine,
  IconPencil,
  IconPhoto,
  IconPlus,
  IconShape,
  IconTable,
  IconTrash,
  IconTypography,
  IconUnderline,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Toolbar, ToolbarButton, ToolbarSeparator } from "@/components/ui/toolbar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FIT_ZOOM, type ZoomController } from "@/app/shared/zoom/zoom-controller";
import { formatZoomPercent } from "@/app/shared/zoom/zoom-ladder";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Toggle } from "@/components/ui/toggle";
import {
  TextFormatGroup,
  TextParagraphGroup,
  FontFamilyPicker,
  FontSizePicker,
  useResolvedFontSize,
  useResolvedFontFamily,
  ensureFontLink,
  clampFontSize,
  isStyleOn,
} from "@/components/text-formatting";
import { cn } from "@/lib/utils";
import { applySlideFontFamily } from "./apply-font-family";
import type { ToolbarState } from "./state";
import { UndoRedoGroup } from "./global-controls";
import { ShapeControls } from "./shape-controls";
import { ImageControls } from "./image-controls";
import { TextElementControls } from "./text-element-controls";
import { ArrangeMenu } from "./arrange-menu";
import { ShapePicker } from "../shape-picker";
import { LinePicker } from "../line-picker";
import { TablePicker } from "../table-picker";
import { toolbarMessages } from "./messages";
import type { SlidesPhoneMode } from "../slides-phone";

export interface MobileSlidesToolbarProps {
  editor: SlidesEditor | null;
  store: SlidesStore | null;
  state: ToolbarState;
  theme?: Theme | null;
  onImagePick: () => void;
  upload?: (file: File) => Promise<{ url: string; w: number; h: number }>;
  onToggleThemePanel?: () => void;
  onToggleFormatPanel?: () => void;
  onToggleMotionPanel?: () => void;
  onToggleBackgroundPanel?: () => void;
  /**
   * The phone canvas's zoom. There is no room for the dropdown in this
   * bar, so the ⋮ menu lists the levels instead.
   */
  zoomController?: ZoomController | null;
  phone?: SlidesPhoneMode;
}

export function MobileSlidesToolbar(props: MobileSlidesToolbarProps) {
  if (props.phone && !props.phone.editing) {
    return <ReadingMobileBar phone={props.phone} zoomController={props.zoomController} />;
  }
  if (props.state.kind === "text-edit") return <TextEditMobileBar {...props} state={props.state} />;
  if (props.state.kind === "object") return <ObjectMobileBar {...props} state={props.state} />;
  return <IdleMobileBar {...props} />;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function ReadingMobileBar({
  phone,
  zoomController,
}: {
  phone: SlidesPhoneMode;
  zoomController?: ZoomController | null;
}) {
  const t = toolbarMessages().mobile;
  return (
    <Toolbar
      touchTargets="fit"
      className={BAR_CLASS}
    >
      <div className="flex-1" />
      {phone.canEdit && (
        <Button size="sm" onClick={() => phone.setEditing(true)}>
          <IconPencil size={16} aria-hidden="true" />
          {t.edit}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <ToolbarButton aria-label={t.moreSlideOptions} className={MOBILE_ICON_TARGET}>
            <IconDotsVertical size={16} />
          </ToolbarButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => phone.setNotesOpen(true)}>
            {t.speakerNotes}
          </DropdownMenuItem>
          {zoomController && <ZoomMenuItems controller={zoomController} />}
        </DropdownMenuContent>
      </DropdownMenu>
    </Toolbar>
  );
}

/** Back to reading, at the right edge of the bars with nothing being typed. */
function DoneButton({ phone }: { phone?: SlidesPhoneMode }) {
  if (!phone) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="sticky right-0 min-w-11 shrink-0 bg-background px-2 font-semibold text-primary"
      onClick={() => phone.setEditing(false)}
    >
      {toolbarMessages().mobile.done}
    </Button>
  );
}

// ---------------------------------------------------------------------------
// Idle
// ---------------------------------------------------------------------------

function IdleMobileBar({
  editor,
  store,
  theme,
  onImagePick,
  onToggleThemePanel,
  onToggleFormatPanel,
  onToggleMotionPanel,
  onToggleBackgroundPanel,
  zoomController,
  phone,
}: MobileSlidesToolbarProps) {
  return (
    <Toolbar
      touchTargets="fit"
      className={BAR_CLASS}
    >
      <UndoRedoGroup store={store} />
      <ToolbarSeparator className="mx-1" />
      <InsertSheet editor={editor} onImagePick={onImagePick} />
      <div className="flex-1" />
      <OverflowMenu
        editor={editor}
        store={store}
        theme={theme}
        onToggleThemePanel={onToggleThemePanel}
        onToggleFormatPanel={onToggleFormatPanel}
        onToggleMotionPanel={onToggleMotionPanel}
        onToggleBackgroundPanel={onToggleBackgroundPanel}
        zoomController={zoomController}
        phone={phone}
      />
      <DoneButton phone={phone} />
    </Toolbar>
  );
}

// ---------------------------------------------------------------------------
// Object
// ---------------------------------------------------------------------------

function ObjectMobileBar({
  editor,
  store,
  state,
  theme,
  onImagePick,
  upload,
  onToggleThemePanel,
  onToggleFormatPanel,
  onToggleMotionPanel,
  onToggleBackgroundPanel,
  zoomController,
  phone,
}: MobileSlidesToolbarProps & {
  state: Extract<ToolbarState, { kind: "object" }>;
}) {
  // Same "single group selected" check the desktop ObjectSection performs
  // — drives whether Ungroup is enabled in the Arrange menu.
  const slideId = editor?.getCurrentSlideId();
  const slide =
    store && slideId
      ? store.read().slides.find((s) => s.id === slideId)
      : undefined;
  const canUngroup =
    !!slide &&
    state.ids.length === 1 &&
    (() => {
      const path = findElementPath(slide.elements, state.ids[0]);
      return path?.[path.length - 1]?.type === "group";
    })();

  const onDelete = useCallback(() => {
    editor?.deleteSelected();
  }, [editor]);
  const t = toolbarMessages().mobile;

  return (
    <Toolbar
      touchTargets="fit"
      className={BAR_CLASS}
    >
      <UndoRedoGroup store={store} />
      <ToolbarSeparator className="mx-1" />
      <FormatSheet
        editor={editor}
        store={store}
        state={state}
        theme={theme}
        onImagePick={onImagePick}
        upload={upload}
      />
      <ArrangeMenu
        editor={editor}
        selectionSize={state.ids.length}
        canUngroup={canUngroup}
      />
      <div className="flex-1" />
      <ToolbarButton
        onClick={onDelete}
        aria-label={t.deleteSelection}
        className={cn(MOBILE_ICON_TARGET, "text-destructive")}
      >
        <IconTrash size={16} />
      </ToolbarButton>
      <OverflowMenu
        editor={editor}
        store={store}
        theme={theme}
        onToggleThemePanel={onToggleThemePanel}
        onToggleFormatPanel={onToggleFormatPanel}
        onToggleMotionPanel={onToggleMotionPanel}
        onToggleBackgroundPanel={onToggleBackgroundPanel}
        zoomController={zoomController}
        phone={phone}
      />
      <DoneButton phone={phone} />
    </Toolbar>
  );
}

// ---------------------------------------------------------------------------
// Text edit
// ---------------------------------------------------------------------------

function TextEditMobileBar({
  editor,
  store,
  state,
}: MobileSlidesToolbarProps & {
  state: Extract<ToolbarState, { kind: "text-edit" }>;
}) {
  const t = toolbarMessages().mobile;
  const textEditor = state.textEditor;
  // Read pressed state synchronously; SlidesToolbar's onTextEditingChange +
  // store.onChange listeners trigger a re-render after every applyStyle, so
  // the toggles flip after the click — same staleness model as desktop.
  // Read the *range* summary, not the caret style: a backward
  // (right-to-left) selection parks the caret at the range's start, where
  // `getSelectionStyle()` reports the run *preceding* the selection and the
  // toggle inverts the wrong value (issue #715). Same decision as the
  // shared `TextFormatGroup` rendered in the sheet below, so the two agree.
  const summary = textEditor.getRangeStyleSummary();
  const onBold = useCallback(() => {
    textEditor.applyStyle({
      bold: !isStyleOn(textEditor.getRangeStyleSummary().bold),
    });
  }, [textEditor]);
  const onItalic = useCallback(() => {
    textEditor.applyStyle({
      italic: !isStyleOn(textEditor.getRangeStyleSummary().italic),
    });
  }, [textEditor]);
  const onUnderline = useCallback(() => {
    textEditor.applyStyle({
      underline: !isStyleOn(textEditor.getRangeStyleSummary().underline),
    });
  }, [textEditor]);

  return (
    <Toolbar
      touchTargets="fit"
      className={BAR_CLASS}
      // A press here must not take focus from the text: the keyboard would
      // close and reopen at every tap.
      onMouseDown={(e) => e.preventDefault()}
    >
      <UndoRedoGroup store={store} />
      <ToolbarSeparator className="mx-0" />
      <Toggle
        size="sm"
        className={MOBILE_ICON_TARGET}
        pressed={isStyleOn(summary.bold)}
        onPressedChange={onBold}
        aria-label={t.bold}
      >
        <IconBold size={16} />
      </Toggle>
      <Toggle
        size="sm"
        className={MOBILE_ICON_TARGET}
        pressed={isStyleOn(summary.italic)}
        onPressedChange={onItalic}
        aria-label={t.italic}
      >
        <IconItalic size={16} />
      </Toggle>
      <Toggle
        size="sm"
        className={MOBILE_ICON_TARGET}
        pressed={isStyleOn(summary.underline)}
        onPressedChange={onUnderline}
        aria-label={t.underline}
      >
        <IconUnderline size={16} />
      </Toggle>
      <ToolbarSeparator className="mx-0" />
      <TextFormatSheet textEditor={textEditor} editor={editor} />
      <div className="flex-1" />
      <button
        type="button"
        onClick={() => editor?.exitTextEditing()}
        className="sticky right-0 inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md bg-primary px-3 pointer-coarse:px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover focus-ring"
      >
        <IconCheck size={14} />
        {t.done}
      </button>
    </Toolbar>
  );
}

// ---------------------------------------------------------------------------
// Insert sheet (idle)
// ---------------------------------------------------------------------------

function InsertSheet({
  editor,
  onImagePick,
}: {
  editor: SlidesEditor | null;
  onImagePick: () => void;
}) {
  const messages = toolbarMessages();
  const t = messages.mobile;
  const [open, setOpen] = useState(false);

  const enterMode = useCallback(
    (kind: InsertKind) => {
      editor?.setInsertMode(kind);
      setOpen(false);
    },
    [editor],
  );
  const pickImage = useCallback(() => {
    onImagePick();
    setOpen(false);
  }, [onImagePick]);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <ToolbarButton
          variant="menu"
          aria-label={t.insert}
          disabled={!editor}
          className={SHEET_TRIGGER_CLASS}
        >
          <IconPlus size={16} />
          {t.insert}
        </ToolbarButton>
      </SheetTrigger>
      <SheetContent side="bottom">
        <SheetHeader>
          <SheetTitle>{t.insert}</SheetTitle>
          <SheetDescription className="sr-only">
            {t.insertDescription}
          </SheetDescription>
        </SheetHeader>
        <div className="grid grid-cols-2 gap-2 px-4 pb-4">
          <SheetActionButton
            icon={<IconLetterT size={20} />}
            label={messages.textBox}
            onClick={() => enterMode("text")}
            disabled={!editor}
          />
          <SheetActionButton
            icon={<IconPhoto size={20} />}
            label={t.image}
            onClick={pickImage}
            disabled={!editor}
          />
          <ShapePicker
            activeKind={null}
            onSelect={(k) => {
              editor?.setInsertMode(k);
              setOpen(false);
            }}
            disabled={!editor}
            trigger={
              <button
                type="button"
                aria-label={t.shape}
                disabled={!editor}
                className={SHEET_ACTION_BUTTON_CLASS}
              >
                <IconShape size={20} />
                {t.shape}
              </button>
            }
          />
          <LinePicker
            activeKind={null}
            onSelect={(k) => {
              editor?.setInsertMode(k);
              setOpen(false);
            }}
            disabled={!editor}
            trigger={
              <button
                type="button"
                aria-label={t.line}
                disabled={!editor}
                className={SHEET_ACTION_BUTTON_CLASS}
              >
                <IconLine size={20} />
                {t.line}
              </button>
            }
          />
          <TablePicker
            editor={editor}
            disabled={!editor}
            onInsert={() => setOpen(false)}
            trigger={
              <button
                type="button"
                aria-label={t.table}
                disabled={!editor}
                className={SHEET_ACTION_BUTTON_CLASS}
              >
                <IconTable size={20} />
                {t.table}
              </button>
            }
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Format sheet (object)
// ---------------------------------------------------------------------------

function FormatSheet({
  editor,
  store,
  state,
  theme,
  onImagePick,
  upload,
}: {
  editor: SlidesEditor | null;
  store: SlidesStore | null;
  state: Extract<ToolbarState, { kind: "object" }>;
  theme?: Theme | null;
  onImagePick: () => void;
  upload?: (file: File) => Promise<{ url: string; w: number; h: number }>;
}) {
  const t = toolbarMessages().mobile;
  const [open, setOpen] = useState(false);
  const isImage = state.selectionType === "image";
  const isText = state.selectionType === "text-element";
  const isShape =
    state.selectionType === "shape" || state.selectionType === "connector";
  const isMixed = state.selectionType === "mixed";

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <ToolbarButton
          variant="menu"
          aria-label={t.format}
          className={SHEET_TRIGGER_CLASS}
          disabled={isMixed}
        >
          <IconTypography size={16} />
          {t.format}
        </ToolbarButton>
      </SheetTrigger>
      <SheetContent side="bottom">
        <SheetHeader>
          <SheetTitle>{t.format}</SheetTitle>
          <SheetDescription className="sr-only">
            {t.formatDescription}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4 pb-4">
          {isShape && (
            <div className="flex flex-wrap items-center gap-1">
              <ShapeControls
                editor={editor}
                store={store}
                theme={theme}
                ids={state.ids}
              />
            </div>
          )}
          {isImage && (
            <div className="flex flex-wrap items-center gap-1">
              <ImageControls
                editor={editor}
                store={store}
                ids={state.ids}
                upload={upload}
              />
            </div>
          )}
          {isText && (
            <div className="flex flex-wrap items-center gap-1">
              <TextElementControls
                editor={editor}
                store={store}
                theme={theme}
                ids={state.ids}
              />
            </div>
          )}
          {/* Image element re-uses the same picker the desktop's Replace
              button does. Keep a quick-action here so the user doesn't
              have to hunt inside ImageControls' submenu. */}
          {isImage && (
            <SheetActionButton
              icon={<IconPhoto size={20} />}
              label={t.replaceImage}
              onClick={() => {
                onImagePick();
                setOpen(false);
              }}
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Text format sheet (text-edit)
// ---------------------------------------------------------------------------

function TextFormatSheet({
  textEditor,
  editor,
}: {
  textEditor: Extract<ToolbarState, { kind: "text-edit" }>["textEditor"];
  editor: SlidesEditor | null;
}) {
  const t = toolbarMessages().mobile;
  const [open, setOpen] = useState(false);
  const sizeValue = useResolvedFontSize(textEditor);
  const familyValue = useResolvedFontFamily(textEditor);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <ToolbarButton
          variant="menu"
          aria-label={t.textFormatting}
          className={cn(SHEET_TRIGGER_CLASS, MOBILE_ICON_TARGET)}
        >
          <IconTypography size={16} />
          {/* A phone's width goes to the 44px format buttons beside it. */}
          <span className="pointer-coarse:sr-only">{t.format}</span>
        </ToolbarButton>
      </SheetTrigger>
      <SheetContent side="bottom">
        <SheetHeader>
          <SheetTitle>{t.textFormatting}</SheetTitle>
          <SheetDescription className="sr-only">
            {t.textFormattingDescription}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4 pb-4">
          {/*
           * Block-style picker + Strikethrough + Highlight intentionally
           * omitted on slides surfaces — see text-edit-section.tsx for
           * rationale (theme/layout owns block-level typography in
           * slides; Strike and Highlight are not first-class needs in
           * a deck). Keep this row mirrored with the desktop text-edit
           * toolbar.
           */}
          <div className="flex flex-wrap items-center gap-1">
            <FontFamilyPicker
              value={familyValue}
              onChange={(family) =>
                applySlideFontFamily(textEditor, family, editor)
              }
              onPrefetch={ensureFontLink}
            />
            <FontSizePicker
              value={sizeValue}
              onChange={(size) => {
                textEditor.applyStyle({ fontSize: size });
                textEditor.focus();
              }}
              onStepMixed={(delta) => {
                textEditor.stepSelectionFontSize(delta, clampFontSize);
                textEditor.focus();
              }}
            />
            <TextFormatGroup
              editor={textEditor}
              showStrikethrough={false}
              showHighlight={false}
              showRemoveLink
            />
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <TextParagraphGroup editor={textEditor} />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Overflow menu (always-present right-side)
// ---------------------------------------------------------------------------

function OverflowMenu({
  editor,
  store,
  theme,
  onToggleThemePanel,
  onToggleFormatPanel,
  onToggleMotionPanel,
  onToggleBackgroundPanel,
  zoomController,
  phone,
}: {
  editor: SlidesEditor | null;
  store: SlidesStore | null;
  theme?: Theme | null;
  onToggleThemePanel?: () => void;
  onToggleFormatPanel?: () => void;
  onToggleMotionPanel?: () => void;
  onToggleBackgroundPanel?: () => void;
  zoomController?: ZoomController | null;
  phone?: SlidesPhoneMode;
}) {
  const slideId = editor?.getCurrentSlideId();
  // Slide background routes through the shared `rightPanel` bottom Sheet
  // (same as Theme/Format/Motion) rather than a toolbar-local sheet.
  const canBackground = !!store && !!slideId && !!theme;
  // Theme reads the deck (store); Format/Motion panels need a live editor
  // selection context. Gate the items on real readiness so a tap before
  // the editor/store mounts can't open an empty header-only sheet — the
  // `onToggle*` props are always-defined closures and never gate alone.
  const canTheme = !!onToggleThemePanel && !!store;
  const canPanels = !!store && !!editor;
  const t = toolbarMessages().mobile;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ToolbarButton
          aria-label={t.moreSlideOptions}
          className={MOBILE_ICON_TARGET}
        >
          <IconDotsVertical size={16} />
        </ToolbarButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t.design}</DropdownMenuLabel>
        <DropdownMenuItem
          onClick={() => onToggleThemePanel?.()}
          disabled={!canTheme}
        >
          {t.theme}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => onToggleBackgroundPanel?.()}
          disabled={!onToggleBackgroundPanel || !canBackground}
        >
          {t.slideBackground}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => onToggleFormatPanel?.()}
          disabled={!onToggleFormatPanel || !canPanels}
        >
          {t.formatOptions}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => onToggleMotionPanel?.()}
          disabled={!onToggleMotionPanel || !canPanels}
        >
          {t.motion}
        </DropdownMenuItem>
        {phone && (
          <DropdownMenuItem onClick={() => phone.setNotesOpen(true)}>
            {t.speakerNotes}
          </DropdownMenuItem>
        )}
        {zoomController && <ZoomMenuItems controller={zoomController} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A rung is "the current value" within float noise from a write-back. */
const ZOOM_EPS = 1e-6;
const FIT_VALUE = "fit";

/**
 * The zoom levels as one radio group: Fit (with the scale it shows) and
 * the presets this device's range allows. A pinch between rungs checks
 * nothing. Each radio sets from its own `onSelect`, as `ZoomControl` does.
 */
function ZoomMenuItems({ controller }: { controller: ZoomController }) {
  const t = toolbarMessages().mobile;
  const value = useSyncExternalStore(controller.subscribe, controller.get);
  const fitScale = useSyncExternalStore(controller.subscribe, controller.getFitScale);
  const checked =
    value === FIT_ZOOM
      ? FIT_VALUE
      : (controller.presets.find((p) => Math.abs(p - value) < ZOOM_EPS)?.toString() ?? "");
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t.zoom}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={checked} aria-label={t.zoom}>
        <DropdownMenuRadioItem
          value={FIT_VALUE}
          onSelect={() => controller.set(FIT_ZOOM, "menu")}
        >
          {fitScale !== null ? t.fitAt(formatZoomPercent(fitScale)) : t.fit}
        </DropdownMenuRadioItem>
        {controller.presets.map((p) => (
          <DropdownMenuRadioItem
            key={p}
            value={p.toString()}
            onSelect={() => controller.set(p, "menu")}
          >
            {formatZoomPercent(p)}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** No gaps under a finger: the 44px targets need the width at 375px. */
const BAR_CLASS =
  "flex h-10 pointer-coarse:h-auto pointer-coarse:min-h-14 items-center gap-1 pointer-coarse:gap-0 border-b px-2";

/**
 * These bars use `touchTargets="fit"`, which floors only the height on a
 * coarse pointer so the trailing Done stays on a 390px screen. The icon
 * buttons that fit anyway (Undo/Redo, Delete, ⋮) take the 44px width
 * floor themselves, or a fingertip gets a 28px-wide sliver.
 */
const MOBILE_ICON_TARGET = "pointer-coarse:min-w-11";

/**
 * The sheet triggers (Insert, Format) read as the same flat labelled
 * toolbar buttons as Arrange beside them, not as outlined pills: no other
 * phone toolbar borders a text button.
 */
const SHEET_TRIGGER_CLASS = "gap-1";

const SHEET_ACTION_BUTTON_CLASS =
  "inline-flex cursor-pointer h-12 items-center gap-3 rounded-md border bg-background px-4 text-sm hover:bg-muted disabled:opacity-50";

function SheetActionButton({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={SHEET_ACTION_BUTTON_CLASS}
    >
      {icon}
      {label}
    </button>
  );
}

