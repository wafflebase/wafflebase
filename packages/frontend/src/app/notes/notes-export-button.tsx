import { useId } from "react";
import { IconDownload, IconFileDownload } from "@tabler/icons-react";
import { toast } from "sonner";
import type { NoteEditorAPI } from "@wafflebase/notes";
import { userFacingError } from "@/api/http-error";
import { downloadBlob, safeFilename } from "@/app/docs/export-utils";
import {
  HEADER_CONTROL_SIZE,
  useHeaderPlacement,
} from "@/components/header-placement";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { notesMessages } from "./messages";

interface NotesExportButtonProps {
  editor: Pick<NoteEditorAPI, "getText"> | null;
  title: string | undefined;
}

/**
 * Header "Export" menu for a note, laid out like the Docs one. A note is its
 * markdown source, so the export is the editor's text as it stands.
 *
 * The text is read from the editor when the entry is picked, never held as a
 * prop: the header must not re-render on every keystroke (see
 * `useNotesDocSelector` in `notes-detail.tsx`). The write is synchronous, so
 * unlike the Docs and Slides exports there is no busy state to keep.
 */
export function NotesExportButton({ editor, title }: NotesExportButtonProps) {
  const placement = useHeaderPlacement();
  // Inset in the menu so the row lines up with its checked panel rows.
  const inMenu = placement === "menu";
  const labelId = useId();
  const m = notesMessages().export;

  const exportMarkdown = () => {
    if (!editor) return;
    const name = title || m.fallbackTitle;
    try {
      // A Blob encodes strings as UTF-8 and adds no BOM.
      downloadBlob(
        new Blob([editor.getText()], { type: "text/markdown;charset=utf-8" }),
        safeFilename(name, "md"),
      );
      toast.success(m.exported(name));
    } catch (err) {
      console.error("Note export failed", err);
      toast.error(userFacingError(err, m.failed(name)));
    }
  };

  const formats = (
    <DropdownMenuItem
      className="cursor-pointer"
      inset={inMenu}
      // The menu placement has no trigger to disable, so the row carries it.
      disabled={!editor}
      onSelect={exportMarkdown}
    >
      <IconFileDownload size={16} />
      Markdown (.md)
    </DropdownMenuItem>
  );

  // On a phone the format is a row of the header's More menu, in a group
  // named by its label.
  if (inMenu) {
    return (
      <>
        {/* Hidden when it would open the menu or follow the primary's. */}
        <DropdownMenuSeparator className="first:hidden [[role=separator]+&]:hidden" />
        <DropdownMenuGroup aria-labelledby={labelId}>
          <DropdownMenuLabel inset id={labelId}>
            {m.export}
          </DropdownMenuLabel>
          {formats}
        </DropdownMenuGroup>
      </>
    );
  }

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={!editor}
              aria-label={m.exportNote}
              className={`focus-ring inline-flex ${HEADER_CONTROL_SIZE} cursor-pointer items-center justify-center rounded-md border hover:bg-muted disabled:pointer-events-none disabled:opacity-50`}
            >
              <IconDownload size={16} />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{m.export}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">{formats}</DropdownMenuContent>
    </DropdownMenu>
  );
}
