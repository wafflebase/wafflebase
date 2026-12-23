import { useEffect, useState } from "react";
import type { InsertKind, SlidesEditor } from "@wafflebase/slides";
import {
  IconEraser,
  IconHighlight,
  IconPencil,
} from "@tabler/icons-react";
import { Toggle } from "@/components/ui/toggle";
import { Button } from "@/components/ui/button";
import { ToolbarSeparator } from "@/components/ui/toolbar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import {
  INK_COLORS,
  INK_HINTS,
  INK_WIDTHS,
  armInkPen,
  isInkArmed,
  type InkPen,
  type InkTool,
} from "./board-ink";
import { BoardInkExtras } from "./board-drawing-controls";
import { boardToolsMessages } from "./tools.messages";
import { boardColorLabel } from "@wafflebase/board";
import { ariaKeyShortcuts, withShortcut } from "@wafflebase/core/keymap";

export interface BoardInkControlsProps {
  editor: SlidesEditor | null;
  ink: InkTool | null;
  insertMode: InsertKind | null;
  disabled?: boolean;
}

/** The ink state, followed as it changes (the M keys, the tray). */
function useInkState(ink: InkTool | null) {
  const [state, setState] = useState(() => ink?.get() ?? null);
  useEffect(() => {
    if (!ink) return;
    setState(ink.get());
    return ink.subscribe(() => setState(ink.get()));
  }, [ink]);
  return state;
}

/**
 * The dock's Draw tool: arms the last pen (marker or highlighter), and is
 * pressed while any ink tool, the eraser included, is live. Its choices
 * are in `BoardDrawTray`, which the dock shows above it while it is.
 */
export function BoardDrawTool({ editor, ink, insertMode, disabled }: BoardInkControlsProps) {
  const state = useInkState(ink);
  const off = disabled || !editor || !ink || !state;
  const pen = state?.pen ?? "marker";
  const live = isInkArmed(insertMode);
  const t = boardToolsMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={live}
          onPressedChange={(pressed) => {
            if (!pressed) editor?.setInsertMode(null);
            else if (editor && ink) armInkPen(editor, ink, pen);
          }}
          aria-label={t.draw}
          aria-keyshortcuts={ariaKeyShortcuts(INK_HINTS.marker)}
          disabled={off}
        >
          <IconPencil
            size={16}
            style={{ color: insertMode === "freeform" ? state?.[pen].color : undefined }}
          />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{withShortcut(t.draw, INK_HINTS.marker)}</TooltipContent>
    </Tooltip>
  );
}

const SWATCH =
  "focus-ring inline-flex size-7 cursor-pointer items-center justify-center rounded-md hover:bg-muted pointer-coarse:size-11";

type TrayState = NonNullable<ReturnType<InkTool["get"]>>;

interface ChoiceProps {
  ink: InkTool | null;
  pen: InkPen;
  style: TrayState[InkPen];
  off: boolean;
  /** Arms the pen after a pick; also closes a phone picker. */
  onPicked: () => void;
}

/** A dot of an ink colour, ringed when it is the pen's. */
function ColourDot({ color, pressed }: { color: string; pressed?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-5 rounded-full border border-black/15",
        pressed && "ring-2 ring-primary ring-offset-1 ring-offset-background",
      )}
      style={{ backgroundColor: color }}
    />
  );
}

/** A bar as thick as the pen's stroke, capped to fit a button. */
function WidthBar({ pen, width }: { pen: InkPen; width: TrayState[InkPen]["width"] }) {
  return (
    <span
      aria-hidden="true"
      className="block w-5 rounded-full bg-current"
      // A preview of the weight, capped so a thick highlighter still fits.
      style={{ height: Math.min(10, Math.max(2, INK_WIDTHS[pen][width] / 3)) }}
    />
  );
}

function ColourChoices({ ink, pen, style, off, onPicked }: ChoiceProps) {
  return (
    <>
      {INK_COLORS.map((c) => {
        const pressed = style.color.toUpperCase() === c.value.toUpperCase();
        return (
          <button
            key={c.value}
            type="button"
            aria-label={boardColorLabel(c.name)}
            title={boardColorLabel(c.name)}
            aria-pressed={pressed}
            disabled={off}
            onClick={() => {
              ink?.setStyle(pen, { color: c.value });
              onPicked();
            }}
            className={SWATCH}
          >
            <ColourDot color={c.value} pressed={pressed} />
          </button>
        );
      })}
    </>
  );
}

function WidthChoices({ ink, pen, style, off, onPicked }: ChoiceProps) {
  const t = boardToolsMessages().ink;
  return (
    <>
      {(["thin", "medium", "thick"] as const).map((w) => (
        <Button
          key={w}
          size="sm"
          variant={style.width === w ? "secondary" : "ghost"}
          aria-pressed={style.width === w}
          aria-label={t[w]}
          title={t[w]}
          disabled={off}
          className="h-8 w-9 px-1"
          onClick={() => {
            ink?.setStyle(pen, { width: w });
            onPicked();
          }}
        >
          <WidthBar pen={pen} width={w} />
        </Button>
      ))}
    </>
  );
}

/**
 * A phone's pen style: one button showing the current colour and width,
 * its options in a popover above it. Laid out in full, eight 44px
 * swatches and three widths wrapped the tray to four rows over the canvas.
 */
function TrayPicker({
  label,
  off,
  face,
  children,
}: {
  label: string;
  off: boolean;
  face: React.ReactNode;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          disabled={off}
          className={cn(SWATCH, open && "bg-muted")}
        >
          {face}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" className="flex w-auto gap-0.5 p-1">
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The Draw tool's tray: `[Marker][Highlighter][Eraser] │ colours │ widths
 * │ smart shapes`. The pen, colour and width are chosen BEFORE drawing
 * (FigJam) rather than by restyling a stroke after it exists, and
 * choosing any of them arms that pen. On a phone the colours and widths
 * fold into one style picker, so the tray is a single row.
 */
export function BoardDrawTray({ editor, ink, insertMode, disabled }: BoardInkControlsProps) {
  const state = useInkState(ink);
  const compact = useIsMobile();
  if (!state) return null;
  const off = disabled || !editor || !ink;
  const pen = state.pen;
  const style = state[pen];
  const arm = (next: InkPen) => {
    if (editor && ink) armInkPen(editor, ink, next);
  };
  const tt = boardToolsMessages();
  const t = tt.ink;
  const colourName =
    INK_COLORS.find((c) => c.value.toUpperCase() === style.color.toUpperCase())?.name;
  const choice = { ink, pen, style, off };
  return (
    <>
      <div role="group" aria-label={t.pen} className="flex items-center gap-0.5">
        {(["marker", "highlighter"] as const).map((p) => {
          const Icon = p === "marker" ? IconPencil : IconHighlight;
          return (
            <Tooltip key={p}>
              <TooltipTrigger asChild>
                <Toggle
                  size="sm"
                  pressed={insertMode === "freeform" && pen === p}
                  onPressedChange={() => arm(p)}
                  aria-label={t[p]}
                  aria-keyshortcuts={ariaKeyShortcuts(INK_HINTS[p])}
                  disabled={off}
                >
                  <Icon size={16} />
                </Toggle>
              </TooltipTrigger>
              <TooltipContent>{withShortcut(t[p], INK_HINTS[p])}</TooltipContent>
            </Tooltip>
          );
        })}
        <BoardEraserToggle editor={editor} insertMode={insertMode} disabled={disabled} />
      </div>
      <ToolbarSeparator className="mx-1" />
      {compact ? (
        <TrayPicker
          label={`${t.pen}: ${colourName ? boardColorLabel(colourName) : style.color}, ${t[style.width]}`}
          off={off}
          face={
            <span aria-hidden="true" className="flex flex-col items-center gap-1">
              <ColourDot color={style.color} />
              <WidthBar pen={pen} width={style.width} />
            </span>
          }
        >
          {(close) => (
            <div className="flex flex-col gap-1">
              <div role="group" aria-label={t.colour} className="grid grid-cols-4 gap-0.5">
                <ColourChoices {...choice} onPicked={() => { arm(pen); close(); }} />
              </div>
              <div role="group" aria-label={t.width} className="flex items-center justify-center gap-0.5 border-t pt-1">
                <WidthChoices {...choice} onPicked={() => { arm(pen); close(); }} />
              </div>
            </div>
          )}
        </TrayPicker>
      ) : (
        <>
          <div role="group" aria-label={t.colour} className="flex flex-wrap items-center gap-0.5">
            <ColourChoices {...choice} onPicked={() => arm(pen)} />
          </div>
          <ToolbarSeparator className="mx-1" />
          <div role="group" aria-label={t.width} className="flex items-center gap-0.5">
            <WidthChoices {...choice} onPicked={() => arm(pen)} />
          </div>
        </>
      )}
      <ToolbarSeparator className="mx-1" />
      <BoardInkExtras ink={ink} smartShapes={state.smartShapes === true} />
    </>
  );
}

/** The Eraser toggle (Shift+E): drag across strokes to remove them. */
export function BoardEraserToggle({
  editor,
  insertMode,
  disabled,
}: Pick<BoardInkControlsProps, "editor" | "insertMode" | "disabled">) {
  const t = boardToolsMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={insertMode === "eraser"}
          onPressedChange={(pressed) =>
            editor?.setInsertMode(pressed ? "eraser" : null)
          }
          aria-label={t.ink.eraser}
          aria-keyshortcuts={ariaKeyShortcuts(INK_HINTS.eraser)}
          disabled={disabled || !editor}
        >
          <IconEraser size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{withShortcut(t.ink.eraser, INK_HINTS.eraser)}</TooltipContent>
    </Tooltip>
  );
}
