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

/**
 * The Draw tool's tray: `[Marker][Highlighter][Eraser] │ colours │ widths
 * │ smart shapes`. The pen, colour and width are chosen BEFORE drawing
 * (FigJam) rather than by restyling a stroke after it exists, and
 * choosing any of them arms that pen.
 */
export function BoardDrawTray({ editor, ink, insertMode, disabled }: BoardInkControlsProps) {
  const state = useInkState(ink);
  if (!state) return null;
  const off = disabled || !editor || !ink;
  const pen = state.pen;
  const style = state[pen];
  const arm = (next: InkPen) => {
    if (editor && ink) armInkPen(editor, ink, next);
  };
  const tt = boardToolsMessages();
  const t = tt.ink;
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
      <div role="group" aria-label={t.colour} className="flex flex-wrap items-center gap-0.5">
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
                arm(pen);
              }}
              className={SWATCH}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-5 rounded-full border border-black/15",
                  pressed && "ring-2 ring-primary ring-offset-1 ring-offset-background",
                )}
                style={{ backgroundColor: c.value }}
              />
            </button>
          );
        })}
      </div>
      <ToolbarSeparator className="mx-1" />
      <div role="group" aria-label={t.width} className="flex items-center gap-0.5">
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
              arm(pen);
            }}
          >
            <span
              aria-hidden="true"
              className="block w-5 rounded-full bg-current"
              // A preview of the weight, capped so a thick
              // highlighter still fits the button.
              style={{ height: Math.min(10, Math.max(2, INK_WIDTHS[pen][w] / 3)) }}
            />
          </Button>
        ))}
      </div>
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
