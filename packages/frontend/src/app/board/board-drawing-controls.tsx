import { IconLasso, IconPointerBolt, IconWand } from "@tabler/icons-react";
import { Toggle } from "@/components/ui/toggle";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ariaKeyShortcuts, withShortcut } from "@wafflebase/core/keymap";
import { LASER_SHORTCUT, lassoHint, type ToggleTool } from "./board-drawing-extras";
import { useToggleOn } from "./use-toggle-on";
import type { InkTool } from "./board-ink";
import { boardToolsMessages } from "./tools.messages";

/** The lasso-select toggle, beside Select: an empty-canvas drag draws a loop. */
export function BoardLassoToggle({
  tool,
  disabled,
}: {
  tool: ToggleTool | null;
  disabled?: boolean;
}) {
  const on = useToggleOn(tool);
  const t = boardToolsMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={on}
          onPressedChange={(pressed) => tool?.set(pressed)}
          aria-label={t.lasso}
          disabled={disabled || !tool}
        >
          <IconLasso size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{t.lassoTooltip(lassoHint())}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The laser pointer (Shift+K): a fading trail peers see, nothing saved.
 * A presenting tool rather than a drawing one, so it sits in the top
 * bar's Facilitate group (`board-facilitate-controls.tsx`).
 */
export function BoardLaserToggle({
  tool,
  disabled,
}: {
  tool: ToggleTool | null;
  disabled?: boolean;
}) {
  const on = useToggleOn(tool);
  const t = boardToolsMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={on}
          onPressedChange={(pressed) => tool?.set(pressed)}
          aria-label={t.laser}
          aria-keyshortcuts={ariaKeyShortcuts(LASER_SHORTCUT)}
          disabled={disabled || !tool}
        >
          <IconPointerBolt size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{withShortcut(t.laser, LASER_SHORTCUT)}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The draw tray's smart-shapes switch, remembered with the pen choice
 * (`board-ink.ts`). An icon switch: the tray is one row.
 */
export function BoardInkExtras({
  ink,
  smartShapes,
}: {
  ink: InkTool | null;
  smartShapes: boolean;
}) {
  const t = boardToolsMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="sm"
          variant={smartShapes ? "secondary" : "ghost"}
          role="switch"
          aria-checked={smartShapes}
          aria-label={t.smartShapes}
          className="h-8 px-2"
          disabled={!ink}
          onClick={() => ink?.setSmartShapes(!smartShapes)}
        >
          <IconWand size={16} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {t.smartShapes}: {smartShapes ? t.on : t.off}. {t.smartShapesHint}
      </TooltipContent>
    </Tooltip>
  );
}
