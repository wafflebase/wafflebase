import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { InsertKind, SlidesEditor } from "@wafflebase/slides";
import {
  IconDots,
  IconHandStop,
  IconLasso,
  IconLetterT,
  IconNote,
  IconPhoto,
  IconPlus,
  IconPointer,
  IconShape,
} from "@tabler/icons-react";
import { Toggle } from "@/components/ui/toggle";
import { Button } from "@/components/ui/button";
import { Toolbar, ToolbarSeparator } from "@/components/ui/toolbar";
import { useCanvasFocusRelease } from "@/components/toolbar-focus-release";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuShortcut,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { ShapeIconButton, ShapePicker } from "../slides/shape-picker";
import { LineIconButton } from "../slides/line-picker";
import { linePickerEntries } from "../slides/line-picker-helpers";
import { shapesMessages } from "../slides/shapes.messages";
import { STICKY_COLORS } from "./sticky";
import {
  SHAPE_TOOL_HINTS,
  TOOL_HINTS,
  isTextEntryTarget,
} from "./board-shortcuts";
import {
  ariaKeyShortcuts,
  formatCombo,
  isImeKeyEvent,
  withShortcut,
} from "@wafflebase/core/keymap";
import type { HandTool } from "./board-hand";
import { isInkArmed, type InkTool } from "./board-ink";
import { BoardDrawTool, BoardDrawTray } from "./board-ink-controls";
import { useSectionToolArmed, type BoardSections } from "./board-sections";
import { SectionToolToggle } from "./board-section-toolbar";
import { BoardStickerTool, BoardStickerTray } from "./stickers/sticker-controls";
import { stickersMessages } from "./stickers/messages";
import type { StickerTool } from "./stickers/sticker-tool";
import { useStickerTool } from "./stickers/use-sticker-tool";
import { BOARD_LINE_EXCLUDE, boardLineLabels } from "./board-vocabulary";
import { boardShapes } from "./board-shapes";
import { BOARD_OVERLAY_ATTR } from "./fit-insets";
import { lassoHint, type DrawingTools } from "./board-drawing-extras";
import { useToggleOn } from "./use-toggle-on";
import {
  SplitTool,
  SplitToolChevron,
  ToolCommandButton,
} from "./board-split-tool-button";
import { dockLayout, type DockLayout } from "./board-dock-layout";
import { boardToolsMessages } from "./tools.messages";
import { boardRitualsMessages } from "./rituals/messages";
import type { RitualMode } from "./rituals/ritual-tool";
import { boardColorLabel } from "@wafflebase/board";

/** Shape and line tool keys, spoken in the Shape tool's tooltip. */
const SHAPE_HINT = SHAPE_TOOL_HINTS.map((c) => formatCombo(c)).join(", ");

/** What the Shape tool arms before any shape has been picked. */
const DEFAULT_SHAPE: InsertKind = "rect";

/** The tray shown above the dock: the live tool's choices. */
export type DockTray = "draw" | "sticky" | "shape" | "stamp" | "sticker";

/** The three ways to point: select, lasso-select and pan. */
type PointerTool = "select" | "lasso" | "hand";

/** Whether an insert mode is a shape or a connector: the Shape tool's. */
function isShapeFamily(kind: InsertKind | null): boolean {
  return kind !== null && kind !== "text" && !isInkArmed(kind);
}

export interface BoardToolDockProps {
  editor: SlidesEditor | null;
  /** The hand (drag-to-pan) tool, shared with the board's `H` key. */
  hand?: HandTool | null;
  /** The marker / highlighter pen choice, shared with the M keys. */
  ink?: InkTool | null;
  /** The laser pointer and lasso-select toggles (`board-drawing-extras.ts`). */
  drawingTools?: DrawingTools | null;
  /** Board sections: the section tool (Shift+S). */
  sections?: BoardSections | null;
  disabled?: boolean;
  /** Drop a sticky of the given fill color at the viewport center. */
  onInsertSticky?: (colorValue: string) => void;
  /** Upload + insert the picked file at the viewport center. */
  onInsertImage?: (file: File) => void;
  /**
   * Recolours the selected stickies and says whether there were any. A
   * sticky-tray colour does that first (the sticky just dropped is the
   * selection), else drops a sticky of that colour. Plumbing rather than
   * an `on*` control: unwired, the swatch still drops a sticky.
   */
  recolorSelectedStickies?: (colorValue: string) => boolean;
  /** The Stamp tool (rituals); renders nothing on a share link. */
  stampTool?: ReactNode;
  /** The stamp kinds, shown in the tray while the Stamp tool is armed. */
  stampTray?: ReactNode;
  /** The Sticker tool (`stickers/sticker-tool.ts`); no button without it. */
  stickerTool?: StickerTool | null;
  /** The Comment tool, under `+`. */
  commentTool?: ReactNode;
  /** Which ritual tool is armed, so Select and `+` show the right state. */
  ritualMode?: RitualMode;
  /**
   * Disarms the ritual tools; called when a pointer tool is picked.
   * Deliberately not an `on*` name: it is plumbing between two tool
   * owners, not a control a host may leave unwired (the UI-hunter rubric
   * treats every optional `on*` prop as one, see
   * `scripts/agent-arms/hunt-ui.test.mjs`).
   */
  disarmExtraTools?: () => void;
}

/**
 * Tracks the dock's placement against its host (the canvas wrapper the
 * dock's own wrapper is absolutely positioned in) and its natural width.
 * Without a `ResizeObserver` (jsdom) it keeps the wide default.
 */
function useDockLayout(dockRef: React.RefObject<HTMLDivElement | null>): DockLayout {
  const [layout, setLayout] = useState<DockLayout>(() => dockLayout(0, 0));
  useLayoutEffect(() => {
    const dock = dockRef.current;
    const host = dock?.parentElement?.parentElement;
    if (!dock || !host || typeof ResizeObserver === "undefined") return;
    // The expanded dock's natural width, kept while it is folded: a folded
    // dock is narrower, and deciding on that width would unfold it again.
    let expandedW = 0;
    const measure = () => {
      if (dock.dataset.compact !== "true") expandedW = dock.scrollWidth;
      const next = dockLayout(host.clientWidth, dock.scrollWidth, expandedW);
      setLayout((prev) =>
        prev.compact === next.compact &&
        prev.align === next.align &&
        prev.maxWidth === next.maxWidth
          ? prev
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [dockRef]);
  return layout;
}

/**
 * Arrow keys move between the dock's controls (the WAI-ARIA toolbar
 * pattern); Tab still reaches every one of them, so nothing depends on
 * knowing the arrows. Home/End jump to the ends.
 */
function onStripKeyDown(e: KeyboardEvent<HTMLDivElement>) {
  const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const buttons = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])"),
  );
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const next =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? buttons.length - 1
        : (at + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
  e.preventDefault();
  e.stopPropagation();
  buttons[next]?.focus();
}

/**
 * The board's tool dock, floating bottom-centre over the canvas, laid
 * out after FigJam: the dock holds one button per tool, and a tool with
 * variants shows them in a tray just above the dock while it is live.
 *
 * ```text
 *                  ┌ tray: the live tool's choices ┐
 * [Select▾] │ [Draw][Sticky][Shape][Text][Section][Stamp][Sticker] │ [+]
 * ```
 *
 * - Select▾: Select (V), Lasso, Hand (H); the button shows whichever is on.
 * - Draw: tray of Marker, Highlighter, Eraser, colours, widths, smart shapes.
 * - Sticky: drops one at once; its tray of colours stays up until the
 *   next click elsewhere, and recolours the sticky just dropped.
 * - Shape: arms the last shape; tray of shapes, More shapes…, and lines.
 * - Stamp: tray of stamp kinds.
 * - Sticker: arms the last sticker; tray of stickers by category.
 * - `+`: Insert image and Comment.
 *
 * When it does not fit (a phone, a narrowed canvas) it keeps only the
 * create tools a finger reaches for, at 44px each in the ~285px left of
 * the minimap toggle: `[Select][Draw][Sticky][Shape][+]`, no separators.
 * Lasso, Hand, Text, Section, Stamp and Sticker join `+`.
 *
 * The wrapper (dock and tray) is marked `data-board-overlay` so a fit
 * keeps content out from under it; each strip is `data-canvas-toolbar`
 * so a click hands the keyboard back to the canvas (issue #882).
 */
export function BoardToolDock({
  editor,
  hand = null,
  ink = null,
  drawingTools = null,
  sections = null,
  disabled,
  onInsertSticky,
  onInsertImage,
  recolorSelectedStickies,
  stampTool,
  stampTray,
  stickerTool = null,
  commentTool,
  ritualMode = "none",
  disarmExtraTools,
}: BoardToolDockProps) {
  const t = boardToolsMessages();
  const wrapRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const layout = useDockLayout(dockRef);
  const sectionArmed = useSectionToolArmed(sections);
  const laserOn = useToggleOn(drawingTools?.laser);
  const lassoOn = useToggleOn(drawingTools?.lasso);
  const stickerOn = useStickerTool(stickerTool)?.armed ?? false;
  const [insertMode, setInsertMode] = useState<InsertKind | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [stickyTrayOpen, setStickyTrayOpen] = useState(false);
  const [stickyColor, setStickyColor] = useState<string>(STICKY_COLORS[0].value);
  const [lastShape, setLastShape] = useState<InsertKind>(DEFAULT_SHAPE);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Hand focus back to the board after a pointer interaction with the
  // dock (issue #882). Keyboard (Tab) focus is left alone.
  useCanvasFocusRelease();

  const [handOn, setHandOn] = useState(() => hand?.get() ?? false);
  useEffect(() => {
    if (!hand) return;
    setHandOn(hand.get());
    return hand.subscribe(() => setHandOn(hand.get()));
  }, [hand]);

  useEffect(() => {
    if (!editor) return;
    setInsertMode(editor.getInsertMode());
    return editor.onInsertModeChange(() => setInsertMode(editor.getInsertMode()));
  }, [editor]);

  // The Shape tool re-arms whichever shape or line was used last, picked
  // from the tray or by its key (R, O, L…).
  useEffect(() => {
    if (isShapeFamily(insertMode)) setLastShape(insertMode as InsertKind);
  }, [insertMode]);

  // Any other tool going live closes the sticky tray, as does a press
  // anywhere outside the dock or Escape.
  const otherToolLive =
    insertMode !== null || handOn || lassoOn || laserOn || sectionArmed ||
    stickerOn || ritualMode !== "none";
  useEffect(() => {
    if (otherToolLive) setStickyTrayOpen(false);
  }, [otherToolLive]);
  useEffect(() => {
    if (!stickyTrayOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setStickyTrayOpen(false);
    };
    // Innermost first: the tray is the innermost thing an Esc can close,
    // so it takes the key — the editor must not also clear the selection
    // (the sticky just dropped) on the same press. This listener runs in
    // capture, before anything inside a dialog, menu or text field sees
    // the key, so an Esc aimed at one of those is theirs, not the tray's.
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || isImeKeyEvent(e)) return;
      if (isTextEntryTarget(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      setStickyTrayOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [stickyTrayOpen]);

  const off = disabled || !editor;
  const shapeLive = isShapeFamily(insertMode);
  const tray: DockTray | null = isInkArmed(insertMode)
    ? "draw"
    : shapeLive
      ? "shape"
      : ritualMode === "stamp" && stampTray
        ? "stamp"
        : stickerOn
          ? "sticker"
          : stickyTrayOpen
            ? "sticky"
            : null;

  const pointer: PointerTool = handOn ? "hand" : lassoOn ? "lasso" : "select";
  // Not while the sticky tray is up: the Sticky button is the live one
  // then, and only one tool should read as pressed.
  const pointerLive =
    pointer !== "select" ||
    (insertMode === null && !sectionArmed && ritualMode === "none" && !laserOn &&
      !stickerOn && tray !== "sticky");
  const armPointer = (next: PointerTool) => {
    // Picked inside the dock, so the outside-press rule does not close it.
    setStickyTrayOpen(false);
    drawingTools?.laser.set(false);
    drawingTools?.lasso.set(false);
    hand?.set(false);
    sections?.tool.set(false);
    stickerTool?.set(false);
    editor?.setInsertMode(null);
    disarmExtraTools?.();
    if (next === "hand") hand?.set(true);
    if (next === "lasso") drawingTools?.lasso.set(true);
  };
  const pointerName: Record<PointerTool, string> = {
    select: t.select,
    lasso: t.lasso,
    hand: t.hand,
  };
  const pointerHint: Record<PointerTool, string> = {
    select: formatCombo(TOOL_HINTS.select),
    lasso: lassoHint(),
    hand: formatCombo(TOOL_HINTS.hand),
  };
  // A tool key to announce; the lasso has a drag gesture, not a key.
  const pointerKeys: Record<PointerTool, string | undefined> = {
    select: ariaKeyShortcuts(TOOL_HINTS.select),
    lasso: undefined,
    hand: ariaKeyShortcuts(TOOL_HINTS.hand),
  };
  const PointerIcon =
    pointer === "hand" ? IconHandStop : pointer === "lasso" ? IconLasso : IconPointer;

  // FigJam's Move tool: the button is whichever pointer tool is on, and
  // the chevron switches between them.
  const selectButton = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          // onClick rather than onPressedChange so a second click while
          // already live is a no-op instead of toggling off.
          pressed={pointerLive}
          onClick={() => armPointer(pointer)}
          aria-label={pointerName[pointer]}
          aria-keyshortcuts={pointerKeys[pointer]}
          disabled={off}
        >
          <PointerIcon size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>
        {t.withHint(pointerName[pointer], pointerHint[pointer])}
      </TooltipContent>
    </Tooltip>
  );

  const select = layout.compact ? (
    selectButton
  ) : (
    <SplitTool>
      {selectButton}
      <DropdownMenu>
        <SplitToolChevron label={t.selectTools} disabled={off} />
        <DropdownMenuContent align="start" side="top" data-canvas-toolbar="">
          <DropdownMenuRadioGroup
            value={pointerLive ? pointer : ""}
            onValueChange={(value) => armPointer(value as PointerTool)}
          >
            {(["select", "lasso", "hand"] as const).map((p) => {
              const Icon =
                p === "hand" ? IconHandStop : p === "lasso" ? IconLasso : IconPointer;
              return (
                <DropdownMenuRadioItem
                  key={p}
                  value={p}
                  disabled={(p === "hand" && !hand) || (p === "lasso" && !drawingTools)}
                >
                  <Icon size={16} />
                  {pointerName[p]}
                  <DropdownMenuShortcut>{pointerHint[p]}</DropdownMenuShortcut>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </SplitTool>
  );

  // Folded under `+` when the dock is compact; the dock's Select button
  // still shows whichever pointer tool is on.
  const pointerToggle = (p: "lasso" | "hand") => {
    const Icon = p === "hand" ? IconHandStop : IconLasso;
    return (
      <Tooltip key={p}>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={pointer === p}
            onPressedChange={(on) => armPointer(on ? p : "select")}
            aria-label={pointerName[p]}
            aria-keyshortcuts={pointerKeys[p]}
            disabled={off || (p === "hand" ? !hand : !drawingTools)}
          >
            <Icon size={16} />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{t.withHint(pointerName[p], pointerHint[p])}</TooltipContent>
      </Tooltip>
    );
  };

  const draw = <BoardDrawTool editor={editor} ink={ink} insertMode={insertMode} disabled={disabled} />;

  // A click drops a sticky at once (`dropStickyAtViewportCenter`), so the
  // button is a command, not a Toggle; it also raises the colour tray.
  const sticky = (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToolCommandButton
          aria-label={t.stickyNote}
          aria-keyshortcuts={ariaKeyShortcuts(TOOL_HINTS.sticky)}
          // The look of a live tool while its tray is up. No
          // `aria-expanded`: the tray is not a popup, and focus release
          // (issue #882) keeps focus on any button that claims one.
          data-state={tray === "sticky" ? "on" : "off"}
          disabled={off}
          onClick={() => {
            // A sticky ends Lasso and Laser too, which the drop itself
            // leaves alone; `armPointer` closes the tray, reopened below.
            armPointer("select");
            onInsertSticky?.(stickyColor);
            setStickyTrayOpen(true);
          }}
        >
          <IconNote size={16} />
        </ToolCommandButton>
      </TooltipTrigger>
      <TooltipContent>{withShortcut(t.stickyNote, TOOL_HINTS.sticky)}</TooltipContent>
    </Tooltip>
  );

  const shape = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={shapeLive}
          onPressedChange={(pressed) => editor?.setInsertMode(pressed ? lastShape : null)}
          aria-label={t.shape}
          aria-keyshortcuts={ariaKeyShortcuts(SHAPE_TOOL_HINTS)}
          disabled={off}
        >
          <IconShape size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{t.withHint(t.shape, SHAPE_HINT)}</TooltipContent>
    </Tooltip>
  );

  const text = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={insertMode === "text"}
          onPressedChange={(pressed) => editor?.setInsertMode(pressed ? "text" : null)}
          aria-label={t.textBox}
          aria-keyshortcuts={ariaKeyShortcuts(TOOL_HINTS.text)}
          disabled={off}
        >
          <IconLetterT size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{withShortcut(t.textBox, TOOL_HINTS.text)}</TooltipContent>
    </Tooltip>
  );

  const section = <SectionToolToggle sections={sections} disabled={off} />;

  // Not `off`: a share-link mount disables the dock for want of a workspace,
  // which placing a sticker does not need.
  const sticker = <BoardStickerTool tool={stickerTool} disabled={!editor} />;

  // Opens a file picker; upload + insert is board-view's onInsertImage.
  // The <input> itself stays at the dock root (below), so it outlives the
  // `+` popover closing while the system file dialog is up. A command
  // with no armed state, so a plain button rather than a Toggle.
  const image = (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToolCommandButton
          onClick={() => fileInputRef.current?.click()}
          aria-label={t.insertImage}
          disabled={off || !onInsertImage}
        >
          <IconPhoto size={16} />
        </ToolCommandButton>
      </TooltipTrigger>
      <TooltipContent>{t.insertImage}</TooltipContent>
    </Tooltip>
  );

  // A folded tool is live: say so on the `+` trigger, the only part of
  // it on screen.
  const moreLive =
    ritualMode === "comment" ||
    (layout.compact && (insertMode === "text" || sectionArmed || stickerOn || ritualMode === "stamp"));

  const more = (
    <Popover open={moreOpen} onOpenChange={setMoreOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              aria-label={t.moreTools}
              className={cn("h-8 px-2", moreLive && "bg-selected text-selected-foreground")}
            >
              <IconPlus size={16} />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t.moreTools}</TooltipContent>
      </Tooltip>
      <PopoverContent
        side="top"
        align="end"
        // Off the screen edge: aligned to a trigger near the edge of a
        // phone dock, the popover otherwise sat flush against it.
        collisionPadding={12}
        data-canvas-toolbar=""
        aria-label={t.moreTools}
        className="flex w-auto max-w-[calc(100vw-2rem)] flex-wrap items-center gap-0.5 p-1 pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11"
        // A tool picked here closes the popover, so the canvas is free
        // for it; a control that opens a menu of its own keeps it open,
        // or its menu would unmount with it.
        onClick={(e) => {
          const button = (e.target as Element).closest("button");
          if (button && !button.hasAttribute("aria-haspopup")) setMoreOpen(false);
        }}
      >
        {layout.compact && (
          <>
            {pointerToggle("lasso")}
            {pointerToggle("hand")}
            <ToolbarSeparator className="mx-1" />
            {text}
            {section}
            {stampTool}
            {sticker}
            <ToolbarSeparator className="mx-1" />
          </>
        )}
        {image}
        {commentTool}
      </PopoverContent>
    </Popover>
  );

  return (
    <div
      ref={wrapRef}
      // The overlay a fit keeps content out from under: the dock AND the
      // tray above it.
      {...{ [BOARD_OVERLAY_ATTR]: "" }}
      className={cn(
        "absolute bottom-3 z-20 flex flex-col gap-2",
        layout.align === "center"
          ? "left-1/2 -translate-x-1/2 items-center"
          : "left-3 items-start",
      )}
      style={{ maxWidth: layout.maxWidth }}
    >
      {tray && (
        <Toolbar
          role="toolbar"
          aria-label={trayLabel(tray)}
          aria-orientation="horizontal"
          data-canvas-toolbar=""
          data-dock-tray={tray}
          onKeyDown={onStripKeyDown}
          // Wraps rather than scrolls: on a phone the shape tray is two
          // rows, so the lines at its end are not a swipe away.
          className="max-w-full flex-wrap rounded-lg border bg-background px-1 shadow-md"
        >
          {tray === "draw" && (
            <BoardDrawTray editor={editor} ink={ink} insertMode={insertMode} disabled={disabled} />
          )}
          {tray === "sticky" && (
            <StickyTray
              current={stickyColor}
              disabled={off}
              onPick={(color) => {
                setStickyColor(color);
                if (!recolorSelectedStickies?.(color)) onInsertSticky?.(color);
              }}
            />
          )}
          {tray === "shape" && (
            <ShapeTray
              active={insertMode}
              disabled={off}
              onPick={(kind) => editor?.setInsertMode(kind)}
            />
          )}
          {tray === "stamp" && stampTray}
          {tray === "sticker" && <BoardStickerTray tool={stickerTool} disabled={!editor} />}
        </Toolbar>
      )}
      <Toolbar
        ref={dockRef}
        role="toolbar"
        aria-label={t.boardTools}
        aria-orientation="horizontal"
        data-canvas-toolbar=""
        data-compact={layout.compact ? "true" : "false"}
        onKeyDown={onStripKeyDown}
        className="max-w-full rounded-lg border bg-background px-1 shadow-md"
      >
        {select}
        {!layout.compact && <ToolbarSeparator className="mx-1" />}
        {draw}
        {sticky}
        {shape}
        {!layout.compact && (
          <>
            {text}
            {section}
            {stampTool}
            {sticker}
            <ToolbarSeparator className="mx-1" />
          </>
        )}
        {more}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onInsertImage?.(file);
            e.target.value = ""; // allow re-selecting the same file
          }}
        />
      </Toolbar>
    </div>
  );
}

function trayLabel(tray: DockTray): string {
  const t = boardToolsMessages();
  switch (tray) {
    case "draw":
      return t.drawTools;
    case "sticky":
      return t.stickyNoteColor;
    case "shape":
      return t.shapesAndLines;
    case "stamp":
      return boardRitualsMessages().stamps.label;
    case "sticker":
      return stickersMessages().stickers;
  }
}

/**
 * The Sticky tool's tray: the six sticky colours. The one in use is
 * pressed; it is what the Sticky button and the next swatch drop.
 */
function StickyTray({
  current,
  disabled,
  onPick,
}: {
  current: string;
  disabled?: boolean;
  onPick: (color: string) => void;
}) {
  return (
    <>
      {STICKY_COLORS.map((c) => {
        const pressed = c.value.toUpperCase() === current.toUpperCase();
        return (
          <button
            key={c.value}
            type="button"
            aria-label={boardColorLabel(c.name)}
            title={boardColorLabel(c.name)}
            aria-pressed={pressed}
            disabled={disabled}
            onClick={() => onPick(c.value)}
            className="focus-ring inline-flex size-8 cursor-pointer items-center justify-center rounded-md hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-6 rounded border border-black/15",
                pressed && "ring-2 ring-primary ring-offset-1 ring-offset-background",
              )}
              style={{ backgroundColor: c.value }}
            />
          </button>
        );
      })}
    </>
  );
}

/**
 * The Shape tool's tray: the twelve board shapes and More shapes… (the
 * full catalogue), then the lines and connectors.
 */
function ShapeTray({
  active,
  disabled,
  onPick,
}: {
  active: InsertKind | null;
  disabled?: boolean;
  onPick: (kind: InsertKind) => void;
}) {
  const t = boardToolsMessages();
  const s = shapesMessages();
  const labels = boardLineLabels();
  return (
    <>
      {/* `contents`: the groups name the parts for a screen reader, while
          their buttons flow as one wrapping row in the tray. */}
      <div role="group" aria-label={t.shape} className="contents">
        {boardShapes().map((entry) => (
          <ShapeIconButton
            key={entry.kind}
            kind={entry.kind}
            label={entry.label}
            active={entry.kind === active}
            onSelect={onPick}
            disabled={disabled}
          />
        ))}
        <ShapePicker
          activeKind={null}
          onSelect={onPick}
          disabled={disabled}
          trigger={
            <button
              type="button"
              aria-label={s.moreShapes}
              title={s.moreShapes}
              disabled={disabled}
              className="focus-ring inline-flex size-8 cursor-pointer items-center justify-center rounded-md hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
            >
              <IconDots size={16} />
            </button>
          }
        />
      </div>
      <ToolbarSeparator className="mx-1" />
      <div role="group" aria-label={t.line} className="contents">
        {linePickerEntries()
          .filter((entry) => !BOARD_LINE_EXCLUDE.includes(entry.kind))
          .map((entry) => (
            <LineIconButton
              key={entry.kind}
              kind={entry.kind}
              label={labels[entry.kind] ?? entry.label}
              active={entry.kind === active}
              onSelect={onPick}
              disabled={disabled}
              iconOnly
            />
          ))}
      </div>
    </>
  );
}
