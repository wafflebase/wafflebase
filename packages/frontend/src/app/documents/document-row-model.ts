import type { Dispatch, MouseEvent, SetStateAction } from "react";
import type { DiscussionSignal } from "@/components/chat/discussion-signal";
import type { Document, Folder } from "@/types/documents";

/**
 * A single row of the unified list: either a folder or a document. Folders and
 * documents share one `@tanstack/react-table` so they read as one list of
 * objects rather than a floating folder section above the file table. The
 * grid view draws the same rows as cards.
 */
export type ListRow =
  | { kind: "folder"; item: Folder }
  | { kind: "doc"; item: Document };

/** Selection key for a row — kind-prefixed so folder and doc ids never clash. */
export const rowKey = (row: ListRow) => `${row.kind}:${row.item.id}`;

/** Display title of a row (folder name or document title). */
export const rowTitle = (row: ListRow): string =>
  row.kind === "folder" ? row.item.name : row.item.title;

/**
 * Everything a row's cells and menus need from the list, handed to the table
 * as its `meta` rather than closed over by the column definitions.
 *
 * That split is what keeps the cells mounted. `flexRender` renders a `cell`
 * function as a component type, so column definitions rebuilt on every render
 * were a new component per cell per render: the 5 s presence poll remounted
 * every cell, and the image thumbnail flashed and re-downloaded. The columns
 * are now module constants and read this, which changes freely.
 */
export type RowActions = {
  /** A folder, or null for the workspace root (a result's location). */
  openFolder: (id: string | null) => void;
  renameFolder: (folder: Folder) => void;
  moveFolder: (folder: Folder) => void;
  deleteFolder: (folder: Folder) => void;
  renameDoc: (doc: Document) => void;
  copyDoc: (doc: Document) => void;
  /** Copying is not idempotent: no second copy while one is in flight. */
  copyPending: boolean;
  moveDoc: (doc: Document) => void;
  trashDoc: (doc: Document) => void;
  download: (doc: Document) => void;
  /** Open the quick-look lightbox on this document. */
  quickLook: (doc: Document) => void;
  /** A checkbox click; Shift selects the range from the last anchor. */
  selectClick: (rowId: string, e: MouseEvent<HTMLElement>) => void;
  /** The query the shown results answer ("" when not searching). */
  shownQuery: string;
  searchActive: boolean;
  folders: Folder[];
  discussed: Map<string, DiscussionSignal>;
  /**
   * The row whose "…" menu is open, by `rowKey`. Lifted out of the menu so
   * a long-press (or a right-click) anywhere on the row opens it too.
   */
  menuRowId: string | null;
  setMenuRowId: Dispatch<SetStateAction<string | null>>;
};
