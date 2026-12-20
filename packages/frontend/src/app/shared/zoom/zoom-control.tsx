import { useEffect, useReducer } from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { ariaKeyShortcuts } from "@wafflebase/core/keymap";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FIT_ZOOM, type ZoomController } from "./zoom-controller";
import { formatZoomPercent } from "./zoom-ladder";
import {
  ZOOM_ARIA_SHORTCUTS,
  zoomShortcutHint,
  zoomTooltip,
} from "./zoom-labels";
import { sharedMessages } from "../messages";

/** A rung is "the current value" within float noise from a write-back. */
const EPS = 1e-6;

/** Radio value for Fit; presets use their decimal string. */
const FIT_VALUE = "fit";

export interface ZoomControlProps {
  controller: ZoomController | null | undefined;
  /** Fit's name in this host, e.g. `Fit width` for a document. */
  fitLabel?: string;
}

/**
 * The zoom dropdown every editor's toolbar shows.
 *
 *   ┌─────────────────┐
 *   │ Zoom in     ⌘+  │ ← steps the ladder from the effective scale
 *   │ Zoom out    ⌘-  │
 *   ├─────────────────┤
 *   │ ● Fit · 43%     │ ← when the controller supports Fit
 *   │   25% … 400%    │ ← the ladder clamped to the type's range
 *   └─────────────────┘
 *
 * A radio group, because exactly one level is current; a wheel value
 * between rungs checks nothing. Each radio calls `set()` from its own
 * `onSelect` rather than from the group's `onValueChange`: the board's
 * Fit is an action ("re-frame now") that must run even when the value
 * already is Fit.
 *
 * The accessible name carries the level (`Zoom, 150%`), so a screen
 * reader hears it without opening the menu.
 */
export function ZoomControl({
  controller,
  fitLabel = sharedMessages().zoom.fit,
}: ZoomControlProps) {
  const t = sharedMessages().zoom;
  // The controller is the state; this only re-renders when it changes.
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => controller?.subscribe(rerender), [controller]);

  const value = controller?.get() ?? FIT_ZOOM;
  const fitScale = controller?.getFitScale() ?? null;
  const atFit = value === FIT_ZOOM;
  const label = atFit ? fitLabel : formatZoomPercent(value);
  const accessibleName = atFit
    ? t.accessibleName(
        `${fitLabel}${fitScale !== null ? ` (${formatZoomPercent(fitScale)})` : ""}`,
      )
    : t.accessibleName(label);
  const presets = controller?.presets ?? [];
  const checked = atFit
    ? FIT_VALUE
    : (presets.find((p) => Math.abs(p - value) < EPS)?.toString() ?? "");
  const effective = controller?.effective() ?? 1;
  const range = controller?.range;

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={accessibleName}
              disabled={!controller}
              className="inline-flex h-7 min-w-[64px] cursor-pointer items-center justify-between rounded-md px-2 text-xs tabular-nums hover:bg-muted disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-11"
            >
              <span>{label}</span>
              <IconChevronDown size={12} className="ml-1 opacity-50" />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{zoomTooltip()}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" className="min-w-40">
        <DropdownMenuItem
          disabled={!range || effective >= range.max - EPS}
          aria-keyshortcuts={ariaKeyShortcuts(ZOOM_ARIA_SHORTCUTS.in)}
          onSelect={() => controller?.zoomIn("menu")}
        >
          {t.zoomIn}
          <DropdownMenuShortcut className="pointer-coarse:hidden">{zoomShortcutHint("in")}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!range || effective <= range.min + EPS}
          aria-keyshortcuts={ariaKeyShortcuts(ZOOM_ARIA_SHORTCUTS.out)}
          onSelect={() => controller?.zoomOut("menu")}
        >
          {t.zoomOut}
          <DropdownMenuShortcut className="pointer-coarse:hidden">{zoomShortcutHint("out")}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={checked}>
          {controller?.supportsFit && (
            <DropdownMenuRadioItem
              value={FIT_VALUE}
              onSelect={() => controller.set(FIT_ZOOM, "menu")}
            >
              {fitScale !== null ? `${fitLabel} · ${formatZoomPercent(fitScale)}` : fitLabel}
            </DropdownMenuRadioItem>
          )}
          {presets.map((preset) => (
            <DropdownMenuRadioItem
              key={preset}
              value={preset.toString()}
              onSelect={() => controller?.set(preset, "menu")}
            >
              {formatZoomPercent(preset)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
