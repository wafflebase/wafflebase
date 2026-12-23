import type { MouseEvent } from "react";
import {
  Copy,
  Download,
  Eye,
  FolderOutput,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Document, Folder } from "@/types/documents";
import { rowKey, type RowActions } from "./document-row-model";
import { getDocumentPath, isBlobBacked } from "./document-list-utils";
import { OpenInNewWindowItem } from "./open-in-new-window-item";
import { documentListMessages } from "./document-list.messages";

const stop = (e: MouseEvent<HTMLElement>) => e.stopPropagation();

/**
 * A row menu's open state, kept in the list so a hold on the row can open
 * it. Closing only clears its own row: another row's menu may have opened
 * in the same gesture.
 */
const menuState = (actions: RowActions, key: string) => ({
  open: actions.menuRowId === key,
  onOpenChange: (open: boolean) =>
    actions.setMenuRowId((cur) => (open ? key : cur === key ? null : cur)),
});

/** The "…" menu of a folder row or card. */
export function FolderRowMenu({
  folder,
  actions,
}: {
  folder: Folder;
  actions: RowActions;
}) {
  const t = documentListMessages().actions;
  return (
    <DropdownMenu
      {...menuState(actions, rowKey({ kind: "folder", item: folder }))}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={t.actionsFor(folder.name)}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onClick={(e: MouseEvent<HTMLElement>) => {
            stop(e);
            actions.renameFolder(folder);
          }}
        >
          <Pencil className="mr-2 h-4 w-4" />
          {t.rename}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={(e: MouseEvent<HTMLElement>) => {
            stop(e);
            actions.moveFolder(folder);
          }}
        >
          <FolderOutput className="mr-2 h-4 w-4" />
          {t.moveTo}
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onClick={(e: MouseEvent<HTMLElement>) => {
            stop(e);
            actions.deleteFolder(folder);
          }}
        >
          <Trash2 className="mr-2 h-4 w-4" />
          {t.delete}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The "…" menu of a document row or card. */
export function DocRowMenu({
  doc,
  actions,
}: {
  doc: Document;
  actions: RowActions;
}) {
  const t = documentListMessages().actions;
  return (
    <DropdownMenu {...menuState(actions, rowKey({ kind: "doc", item: doc }))}>
      <DropdownMenuTrigger asChild>
        {/* `icon`, not a bare `h-8 w-8`: the icon size is what takes
            the 44px width floor on a coarse pointer. */}
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={t.actionsFor(doc.title)}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onClick={(e: MouseEvent<HTMLElement>) => {
            stop(e);
            actions.quickLook(doc);
          }}
        >
          <Eye className="mr-2 h-4 w-4" />
          {t.quickLook}
        </DropdownMenuItem>
        <OpenInNewWindowItem path={getDocumentPath(doc)} />
        {isBlobBacked(doc.type) && (
          <DropdownMenuItem
            onClick={(e: MouseEvent<HTMLElement>) => {
              stop(e);
              actions.download(doc);
            }}
          >
            <Download className="mr-2 h-4 w-4" />
            {t.download}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onClick={(e: MouseEvent<HTMLElement>) => {
            stop(e);
            actions.renameDoc(doc);
          }}
        >
          <Pencil className="mr-2 h-4 w-4" />
          {t.rename}
        </DropdownMenuItem>
        <DropdownMenuItem
          // Same pending guard as the bulk button: copying is not
          // idempotent, so a second click while the first is in flight
          // would create a second copy.
          disabled={actions.copyPending}
          onClick={(e: MouseEvent<HTMLElement>) => {
            stop(e);
            actions.copyDoc(doc);
          }}
        >
          <Copy className="mr-2 h-4 w-4" />
          {t.makeCopy}
        </DropdownMenuItem>
        {doc.canManage && (
          <DropdownMenuItem
            onClick={(e: MouseEvent<HTMLElement>) => {
              stop(e);
              actions.moveDoc(doc);
            }}
          >
            <FolderOutput className="mr-2 h-4 w-4" />
            {t.moveTo}
          </DropdownMenuItem>
        )}
        {doc.canManage && (
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onClick={(e: MouseEvent<HTMLElement>) => {
              stop(e);
              actions.trashDoc(doc);
            }}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            {t.moveToTrash}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
