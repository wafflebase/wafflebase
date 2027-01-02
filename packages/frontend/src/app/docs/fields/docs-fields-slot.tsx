import type { ComponentProps } from "react";
import { IconForms } from "@tabler/icons-react";
import { ChunkBoundary } from "@/components/chunk-boundary";
import { useHeaderPlacement } from "@/components/header-placement";
import { Toggle } from "@/components/ui/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { docsFieldsMessages } from "./messages";

// Few documents are forms, so the panel is no part of the editor's chunk.
const DocsFieldsPanel = lazyWithRetry(() => import("./docs-fields-panel"));

export function LazyDocsFieldsPanel(props: ComponentProps<typeof DocsFieldsPanel>) {
  return (
    <ChunkBoundary fallback={null}>
      <DocsFieldsPanel {...props} />
    </ChunkBoundary>
  );
}

/**
 * Shows and hides the panel. With its name, unlike the other panels' toggles:
 * for a form it is what the document is opened for. A phone's header has room
 * for the icon alone.
 */
export function DocsFieldsToggle({
  pressed,
  readOnly = false,
  onPressedChange,
}: {
  pressed: boolean;
  readOnly?: boolean;
  onPressedChange: (pressed: boolean) => void;
}) {
  const placement = useHeaderPlacement();
  const t = docsFieldsMessages();
  const title = readOnly ? t.readOnlyTitle : t.title;
  if (placement === "menu") return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          className="border px-2 pointer-coarse:min-w-11"
          aria-label={title}
          pressed={pressed}
          onPressedChange={onPressedChange}
        >
          <IconForms size={16} />
          <span className="max-sm:hidden">{title}</span>
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{title}</TooltipContent>
    </Tooltip>
  );
}
