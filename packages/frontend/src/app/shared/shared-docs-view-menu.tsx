import { IconDotsVertical } from "@tabler/icons-react";
import type { EditorAPI } from "@wafflebase/docs";
import type { ZoomController } from "@/app/shared/zoom";
import { isTouchPhone } from "@/app/docs/docs-view-mode";
import {
  DocsHeaderViewMenu,
  DocsViewMenuItems,
} from "@/app/docs/docs-view-options";
import { docsToolbarMessages } from "@/app/docs/toolbar.messages";
import { HEADER_CONTROL_SIZE } from "@/components/header-placement";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * A phone's way to Find and the page view on a share link, whose header has
 * no More menu. A viewer never has the formatting toolbar that carries them,
 * so gets the menu throughout (the zoom has its own control beside it); an
 * editor gets it while reading, when that toolbar is away.
 */
export function SharedDocsViewMenu({
  editor,
  zoom,
  readOnly,
}: {
  editor: EditorAPI | null;
  zoom: ZoomController | null;
  readOnly: boolean;
}) {
  if (!readOnly) return <DocsHeaderViewMenu editor={editor} zoom={zoom} />;
  if (!isTouchPhone()) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={HEADER_CONTROL_SIZE}
          aria-label={docsToolbarMessages().viewOptions}
        >
          <IconDotsVertical size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DocsViewMenuItems editor={editor} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
