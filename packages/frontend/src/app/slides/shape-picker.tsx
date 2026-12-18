import { useEffect, useRef, useState } from "react";
import { IconShape } from "@tabler/icons-react";
import { renderShapeIcon, type ShapeKind } from "@wafflebase/slides";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { useTheme } from "@/components/theme-provider";
import {
  shapePickerCategories,
  type CategoryEntry,
} from "./shape-picker-helpers";
import { shapesMessages } from "./shapes.messages";

interface IconButtonProps {
  kind: ShapeKind;
  label: string;
  active: boolean;
  onSelect: (kind: ShapeKind) => void;
  disabled?: boolean;
}

/**
 * One canvas-rendered shape preview button. The 24×24 canvas is
 * painted from the same `PATH_BUILDERS` registry the slide canvas
 * uses (via `renderShapeIcon`) so the picker preview can never drift
 * from the geometry the user gets after dragging on the slide. Exported
 * for the board's shape tray.
 */
export function ShapeIconButton({ kind, label, active, onSelect, disabled }: IconButtonProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  // Repainted on a theme change too: the stroke is read from the cascaded
  // colour, and the board's tray stays mounted across one.
  const { resolvedTheme, colorTheme } = useTheme();
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = 24 * dpr;
    canvas.height = 24 * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, 24, 24);
    // Canvas 2D doesn't understand the CSS "currentColor" keyword and
    // silently falls back to black — invisible against the dark popover
    // surface. Resolve the cascaded color from the canvas element so
    // the stroke follows `text-foreground` for both light and dark modes.
    ctx.strokeStyle = window.getComputedStyle(canvas).color || "#000";
    renderShapeIcon(kind, ctx, { w: 24, h: 24 });
  }, [kind, resolvedTheme, colorTheme]);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-active={active || undefined}
      disabled={disabled}
      onClick={() => onSelect(kind)}
      className="focus-ring flex size-8 cursor-pointer items-center justify-center rounded text-foreground hover:bg-accent data-[active=true]:bg-selected disabled:pointer-events-none disabled:opacity-50"
    >
      <canvas ref={ref} className="size-6" />
    </button>
  );
}

export interface ShapePickerProps {
  /** Currently-active `ShapeKind` insert kind, or `null` when no
   * shape insert is armed (e.g. user is in text-box / connector
   * insert mode or no insert mode at all). Used to highlight the
   * matching button. */
  activeKind: ShapeKind | null;
  /** Called when the user picks an entry. Caller is responsible for
   * arming insert mode (`editor.setInsertMode(kind)`). */
  onSelect: (kind: ShapeKind) => void;
  /** Disables the trigger button when the editor isn't ready yet. */
  disabled?: boolean;
  /** Override the default toolbar trigger button — used by the mobile
   * Insert sheet to match the surrounding `SheetActionButton` row.
   * The element is wrapped with `<DropdownMenuTrigger asChild>` so it
   * must forward ref/handlers (a plain `<button>` works). Typed as
   * `ReactElement` rather than `ReactNode` so the `asChild` slot can
   * actually bind to it. */
  trigger?: React.ReactElement;
  /**
   * A short curated list shown first, for a host whose users need a few
   * shapes rather than the whole OOXML catalogue (the board). A "More
   * shapes…" button below it switches the popover to the full catalogue.
   * Omitted: the full catalogue, as Slides shows it.
   */
  featured?: readonly CategoryEntry[];
  /** The trigger's tooltip. Omitted: "Shape" in the UI language. */
  tooltip?: string;
}

/**
 * "Shape ▾" toolbar control. Single trigger button opens a popover
 * with eight labelled categories — Shapes, Block arrows, Banners,
 * Flowchart, Callouts, Equation, Stars, Action buttons — laid out as
 * 6-column grids of canvas previews. Connector "lines" live in the
 * sibling `<LinePicker />` (endpoint-anchored insertion UX is
 * different enough to warrant its own dropdown).
 */
export function ShapePicker({
  activeKind,
  onSelect,
  disabled,
  trigger,
  featured,
  tooltip,
}: ShapePickerProps) {
  const t = shapesMessages();
  // Controlled open state so we can close the picker as soon as the
  // user picks a shape. The grid buttons are plain <button>s (not
  // `DropdownMenuItem`), so Radix doesn't auto-close on click —
  // without this the menu stays open after `onSelect`, requiring a
  // second click off-menu to dismiss it.
  const [open, setOpen] = useState(false);
  // With a curated list, the full catalogue is one click further in. Reset
  // on every open so the curated list is always what the picker opens on.
  const [showAll, setShowAll] = useState(false);
  const pick = (k: ShapeKind) => {
    onSelect(k);
    setOpen(false);
  };
  const defaultTrigger = (
    <button
      type="button"
      aria-label={t.shapeTooltip}
      // data-state mirrors the Toggle component so the pressed
      // visual (bg-selected / text-selected-foreground) matches the
      // Select / Text Toggles next to it.
      data-state={activeKind !== null ? "on" : "off"}
      disabled={disabled}
      className="focus-ring inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-md px-1.5 text-sm hover:bg-muted hover:text-muted-foreground data-[state=on]:bg-selected data-[state=on]:text-selected-foreground disabled:pointer-events-none disabled:opacity-50"
    >
      <IconShape size={16} />
    </button>
  );
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setShowAll(false);
      }}
    >
      {trigger ? (
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>{defaultTrigger}</DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{tooltip ?? t.shapeTooltip}</TooltipContent>
        </Tooltip>
      )}
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        collisionPadding={8}
        className="z-50 max-h-[min(480px,var(--radix-dropdown-menu-content-available-height))] w-[280px] overflow-y-auto p-2"
      >
        {featured && !showAll ? (
          <>
            <div className="grid grid-cols-6 gap-1">
              {featured.map((entry) => (
                <ShapeIconButton
                  key={entry.kind}
                  kind={entry.kind}
                  label={entry.label}
                  active={entry.kind === activeKind}
                  onSelect={pick}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="focus-ring mt-2 w-full cursor-pointer rounded px-2 py-1.5 text-left text-sm hover:bg-accent pointer-coarse:min-h-11"
            >
              {t.moreShapes}
            </button>
          </>
        ) : (
          shapePickerCategories().map((cat) => (
            <section key={cat.id} className="mb-2 last:mb-0">
              <h4 className="mb-1 px-1 text-xs font-medium text-muted-foreground">
                {cat.title}
              </h4>
              <div className="grid grid-cols-6 gap-1">
                {cat.kinds.map((entry) => (
                  <ShapeIconButton
                    key={entry.kind}
                    kind={entry.kind}
                    label={entry.label}
                    active={entry.kind === activeKind}
                    onSelect={pick}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
