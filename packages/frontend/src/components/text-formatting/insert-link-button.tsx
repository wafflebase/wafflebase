import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ToolbarButton } from "@/components/ui/toolbar";
import { IconLink } from "@tabler/icons-react";
import { ariaKeyShortcuts, withShortcut } from "@wafflebase/core/keymap";
import { docsShortcut } from "@wafflebase/docs";
import { textFormattingMessages } from "./messages";

interface InsertLinkButtonProps {
  onClick: () => void;
  disabled?: boolean;
}

export function InsertLinkButton({ onClick, disabled }: InsertLinkButtonProps) {
  const t = textFormattingMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToolbarButton
          aria-label={t.insertLink}
          aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("link"))}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClick}
        >
          <IconLink size={16} />
        </ToolbarButton>
      </TooltipTrigger>
      <TooltipContent>{withShortcut(t.insertLink, docsShortcut("link"))}</TooltipContent>
    </Tooltip>
  );
}
