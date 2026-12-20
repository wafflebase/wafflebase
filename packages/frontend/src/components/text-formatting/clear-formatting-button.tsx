import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ariaKeyShortcuts, withShortcut } from "@wafflebase/core/keymap";
import { docsShortcut } from "@wafflebase/docs";
import { textFormattingMessages } from "./messages";
import { IconClearFormatting } from "@tabler/icons-react";

interface ClearFormattingButtonProps {
  onClick: () => void;
  disabled?: boolean;
}

export function ClearFormattingButton({
  onClick,
  disabled,
}: ClearFormattingButtonProps) {
  const t = textFormattingMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={t.clearFormatting}
          aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("clearFormatting"))}
          disabled={disabled}
          onClick={onClick}
          className="focus-ring inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md hover:bg-muted disabled:opacity-50"
        >
          <IconClearFormatting size={16} />
        </button>
      </TooltipTrigger>
      <TooltipContent>
        {withShortcut(t.clearFormatting, docsShortcut("clearFormatting"))}
      </TooltipContent>
    </Tooltip>
  );
}
