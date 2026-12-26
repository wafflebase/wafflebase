import type { EditorAPI } from "@wafflebase/docs";
import {
  IconCheck,
  IconDotsVertical,
  IconFileText,
  IconPencil,
  IconSearch,
  IconZoomIn,
  IconZoomOut,
} from "@tabler/icons-react";
import type { ZoomController } from "@/app/shared/zoom";
import { useHeaderPlacement, HEADER_CONTROL_SIZE } from "@/components/header-placement";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  isTouchPhone,
  setDocsViewMode,
  useDocsReading,
  useDocsViewMode,
} from "./docs-view-mode";
import { docsToolbarMessages } from "./toolbar.messages";

/**
 * Run `action` once the menu holding `row` is gone. A closing menu gives
 * focus back to its trigger, which would take it from what `action` focuses.
 */
function afterMenuCloses(row: EventTarget | null, action: () => void): void {
  const menu = (row as Element | null)?.closest('[role="menu"]');
  const check = () => {
    if (menu?.isConnected) requestAnimationFrame(check);
    else setTimeout(action);
  };
  check();
}

/** Menu rows for looking at a document rather than changing it. */
export function DocsViewMenuItems({
  editor,
  inset,
}: {
  editor: EditorAPI | null;
  /** Lines up with a menu whose rows are indented for a check mark. */
  inset?: boolean;
}) {
  const mode = useDocsViewMode();
  const t = docsToolbarMessages();
  const icon = inset ? undefined : "mr-2";
  return (
    <>
      <DropdownMenuItem
        inset={inset}
        disabled={!editor}
        onSelect={(e) => afterMenuCloses(e.currentTarget, () => editor?.requestFind())}
      >
        <IconSearch size={16} className={icon} />
        {t.findInDocument}
      </DropdownMenuItem>
      {isTouchPhone() && (
        <DropdownMenuItem
          inset={inset}
          role="menuitemcheckbox"
          aria-checked={mode === "pages"}
          onSelect={() => setDocsViewMode(mode === "pages" ? "reflow" : "pages")}
        >
          <IconFileText size={16} className={icon} />
          {t.pageView}
          {mode === "pages" && <IconCheck size={16} className="ml-auto" />}
        </DropdownMenuItem>
      )}
    </>
  );
}

/**
 * A phone's way to Find, the page view and the text size while reading, when
 * the formatting toolbar is away: rows of the header's More menu, or a menu
 * of its own where the header has none (a phone held sideways).
 */
export function DocsHeaderViewMenu({
  editor,
  zoom,
}: {
  editor: EditorAPI | null;
  zoom: ZoomController | null;
}) {
  const placement = useHeaderPlacement();
  const reading = useDocsReading(editor);
  const mode = useDocsViewMode();
  const t = docsToolbarMessages();
  if (!isTouchPhone() || placement === "compact") return null;

  const items = (
    <>
      <DocsViewMenuItems editor={editor} inset />
      {/* The menu stays open, so a size is stepped to rather than guessed. */}
      <DropdownMenuItem
        inset
        onSelect={(e) => {
          e.preventDefault();
          zoom?.zoomIn("menu");
        }}
      >
        <IconZoomIn size={16} />
        {mode === "reflow" ? t.largerText : t.zoomIn}
      </DropdownMenuItem>
      <DropdownMenuItem
        inset
        onSelect={(e) => {
          e.preventDefault();
          zoom?.zoomOut("menu");
        }}
      >
        <IconZoomOut size={16} />
        {mode === "reflow" ? t.smallerText : t.zoomOut}
      </DropdownMenuItem>
    </>
  );
  if (placement === "menu") return items;
  if (!reading) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className={HEADER_CONTROL_SIZE} aria-label={t.viewOptions}>
          <IconDotsVertical size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{items}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Starts editing from reading mode, over the document's bottom corner. */
export function DocsEditButton({ editor }: { editor: EditorAPI }) {
  return (
    <Button
      type="button"
      className="fixed right-[calc(1rem+var(--safe-right))] bottom-[calc(1rem+var(--safe-bottom)+var(--keyboard-inset))] z-30 h-12 rounded-full px-5 text-base shadow-lg"
      // In the tap itself: iOS opens the keyboard for nothing else.
      onClick={() => editor.startEditing()}
    >
      <IconPencil size={18} />
      {docsToolbarMessages().edit}
    </Button>
  );
}

/** Ends editing on a phone: the keyboard closes and the document reads. */
export function DocsDoneButton({ editor }: { editor: EditorAPI | null }) {
  if (!isTouchPhone()) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="sticky right-0 ml-auto h-7 shrink-0 bg-background px-3 font-semibold text-primary"
      disabled={!editor}
      onClick={() => editor?.setReading(true)}
    >
      {docsToolbarMessages().done}
    </Button>
  );
}
