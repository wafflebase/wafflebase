import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ToolbarButton } from "@/components/ui/toolbar";
import { IconLink } from "@tabler/icons-react";
import { modKey } from "./platform";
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
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClick}
        >
          <IconLink size={16} />
        </ToolbarButton>
      </TooltipTrigger>
      <TooltipContent>{t.withShortcut(t.insertLink, `${modKey}+K`)}</TooltipContent>
    </Tooltip>
  );
}
