import { useEffect, useId, useState } from "react";
import { IconDownload } from "@tabler/icons-react";
import { toast } from "sonner";
import type { SlidesDocument, SlidesEditor, SlidesStore } from "@wafflebase/slides";
import { isAuthExpiredError } from "@/api/auth";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HEADER_CONTROL_SIZE, useHeaderPlacement } from "@/components/header-placement";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { BOARD_OVERLAY_ATTR } from "./fit-insets";
import type { BoardExportFormat } from "./board-export";
import { boardMessages } from "./messages";

export interface BoardExportMenuProps {
  store: SlidesStore | null;
  editor: SlidesEditor | null;
  /** Download file name (the document title). */
  title: string;
  /**
   * Render as the `SiteHeader`'s `export` slot, like Docs and Slides: a
   * header button on a wide screen, rows of the More menu on a phone.
   * Without it the menu floats over the canvas's top-right corner, for a
   * host with no `SiteHeader` (the share-link layout).
   */
  inHeader?: boolean;
}

/**
 * The selected ids an export can frame: top-level elements only. A member
 * selected inside a drilled-into group has a group-local frame, which would
 * frame the wrong place.
 */
function exportableSelection(store: SlidesStore, editor: SlidesEditor): string[] {
  const top = new Set((store.read().slides[0]?.elements ?? []).map((e) => e.id));
  return editor.getSelection().filter((id) => top.has(id));
}

/**
 * "Download as PNG / PDF" for the board — in the header's export slot
 * (`inHeader`), or a floating button over the canvas's top-right corner
 * where there is no header. Never a toolbar entry, because the toolbar is
 * withheld on a read-only mount and a viewer must be able to export too.
 * The exporter is loaded on first use, keeping it (and pdf-lib) out of
 * the board chunk.
 */
export function BoardExportMenu({ store, editor, title, inHeader }: BoardExportMenuProps) {
  const placement = useHeaderPlacement();
  const inMenu = inHeader && placement === "menu";
  const labelId = useId();
  const [hasSelection, setHasSelection] = useState(false);
  useEffect(() => {
    if (!editor || !store) return;
    const refresh = () => setHasSelection(exportableSelection(store, editor).length > 0);
    refresh();
    return editor.onSelectionChange(refresh);
  }, [editor, store]);

  const run = async (format: BoardExportFormat, selectionOnly: boolean) => {
    if (!store) return;
    const ids = selectionOnly && editor ? exportableSelection(store, editor) : undefined;
    const label = format === "png" ? "PNG" : "PDF";
    const t = boardMessages().export;
    const toastId = toast.loading(t.exporting(title, label));
    try {
      const { exportBoard } = await import("./board-export");
      await exportBoard({
        doc: store.read() as SlidesDocument,
        format,
        title,
        ids,
      });
      toast.success(t.exported(title, label), { id: toastId });
    } catch (err) {
      if (isAuthExpiredError(err)) {
        toast.dismiss(toastId);
        return;
      }
      console.error("Board export failed", err);
      toast.error(
        err instanceof Error && err.message === "Nothing to export."
          ? t.empty
          : t.failed,
        { id: toastId },
      );
    }
  };

  const m = boardMessages().export;
  // Inset in the header's More menu so the rows line up with its checked
  // panel rows, as the Docs and Slides export rows do.
  const items = (
    <>
      <DropdownMenuItem inset={inMenu} disabled={!store} onSelect={() => void run("png", false)}>
        {m.png}
      </DropdownMenuItem>
      <DropdownMenuItem
        inset={inMenu}
        disabled={!store || !hasSelection}
        onSelect={() => void run("png", true)}
      >
        {m.selectionPng}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem inset={inMenu} disabled={!store} onSelect={() => void run("pdf", false)}>
        {m.pdf}
      </DropdownMenuItem>
      <DropdownMenuItem
        inset={inMenu}
        disabled={!store || !hasSelection}
        onSelect={() => void run("pdf", true)}
      >
        {m.selectionPdf}
      </DropdownMenuItem>
    </>
  );

  // On a phone the formats are rows of the header's More menu: a flat
  // labelled group, as `SlidesExportButton` renders there.
  if (inMenu) {
    return (
      <>
        <DropdownMenuSeparator className="first:hidden [[role=separator]+&]:hidden" />
        <DropdownMenuGroup aria-labelledby={labelId}>
          <DropdownMenuLabel inset id={labelId}>
            {m.export}
          </DropdownMenuLabel>
          {items}
        </DropdownMenuGroup>
      </>
    );
  }

  const menu = (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={m.download}
              disabled={!store}
              className={
                inHeader
                  ? // The header's square controls: the Docs and Slides
                    // export buttons' size and bordered treatment.
                    `focus-ring inline-flex ${HEADER_CONTROL_SIZE} cursor-pointer items-center justify-center rounded-md border hover:bg-muted disabled:pointer-events-none disabled:opacity-50`
                  : /*
                     * The tool dock's floating surface (border, background,
                     * shadow-md) so the controls over the plane read as one
                     * family with it and the minimap's Map toggle. The icon
                     * is foreground, not muted: a muted glyph on the white
                     * plane all but vanished.
                     */
                    "focus-ring inline-flex size-8 items-center justify-center rounded-lg border bg-background text-foreground shadow-md hover:bg-muted disabled:opacity-50 pointer-coarse:size-11"
              }
            >
              <IconDownload size={16} />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{m.download}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">{items}</DropdownMenuContent>
    </DropdownMenu>
  );

  if (inHeader) return menu;
  return (
    <div
      {...{ [BOARD_OVERLAY_ATTR]: "" }}
      className="absolute right-3 top-2 z-20"
    >
      {menu}
    </div>
  );
}
