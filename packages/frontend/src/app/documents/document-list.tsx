import { avatarInitials } from "@/components/avatar-size";
import {
  ComponentProps,
  FormEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Column,
  ColumnDef,
  ColumnFiltersState,
  OnChangeFn,
  PaginationState,
  Row,
  RowSelectionState,
  SortingState,
  Table as TanStackTable,
  TableMeta,
  VisibilityState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  Copy,
  Download,
  FileText,
  FileUp,
  Folder as FolderIcon,
  FolderOutput,
  Frame,
  LayoutTemplate,
  ListFilter,
  Plus,
  SearchX,
  Trash2,
  X,
} from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import type { Document, DocumentType, Folder } from "@/types/documents";
import {
  allManageable,
  decodeDocDrag,
  encodeDocDrag,
  isDocDrag,
} from "./document-bulk";
import { DateCell } from "./date-cell";
import { useDateFormat } from "@/lib/date-format-preference";
import { ROW_FOCUS_ATTR, useFocusRecovery } from "./use-focus-recovery";
import { useListKeyboard } from "./use-list-keyboard";
import { DiscussionChip } from "./discussion-chip";
import { DocumentPresenceAvatars } from "./document-presence-avatars";
import { FolderBreadcrumb } from "./folder-breadcrumb";
import {
  DocumentSearchBox,
  HighlightedTitle,
  ResultLocation,
  SearchScopeBar,
} from "./document-search";
import {
  useDocumentSearch,
  type DocumentSearchState,
} from "./use-document-search";
import { folderPath } from "./folder-path";
import {
  compareDates,
  formatListDate,
  getDocumentPath,
  isBlobBacked,
  lastModified,
  matchesSearch,
  matchesTypes,
} from "./document-list-utils";
import {
  BulkCopyError,
  copyDocuments,
  createDocument,
  deleteDocuments,
  moveDocuments,
  renameDocument,
  restoreDocuments,
} from "@/api/documents";
import { userFacingError } from "@/api/http-error";
import { SampleBadge } from "./sample-badge";
import { RemoveSamplesButton } from "./remove-samples-button";
import { useDiscussedDocuments } from "@/components/chat/use-discussion-signal";
import {
  createFolder,
  deleteFolder,
  fetchFolders,
  moveFolder,
  renameFolder,
} from "@/api/folders";
import {
  createWorkspaceDocument,
  fetchWorkspaces,
  type Workspace,
} from "@/api/workspaces";
import { downloadDocuments } from "./download-queue";
import { useWindowFileDrop } from "./use-window-file-drop";
import {
  MAX_DROP_ENTRIES,
  type DroppedFolder,
  type DroppedItems,
} from "./dropped-tree";
import { uploadFolderTree } from "./upload-folder-tree";
import { enqueue, startUploads, type UploadItem } from "./upload-queue";
import { pickFiles } from "./pick-files";
import { DocThumbnail } from "./doc-thumbnail";
import { DocRowMenu, FolderRowMenu } from "./document-row";
import { DocumentGrid, ViewControls } from "./document-grid";
import {
  useRowInteractionProps,
  type RowInteractions,
} from "./use-row-interactions";
import { useDocumentsView } from "./use-documents-view";
import { QuickLook } from "./quick-look";
import { WorkspaceRecents } from "./workspace-recents";
import {
  rowKey,
  rowTitle,
  type ListRow,
  type RowActions,
} from "./document-row-model";
import { MiroImportDialog } from "./miro-import-dialog";
import { CREATE_ITEMS } from "./create-items";
import { TYPE_META, TYPE_OPTIONS } from "./document-type-meta";
import { ListEmptyState } from "./list-empty-state";
import { StartNewPanel } from "./start-new-panel";
import { NewFromTemplateDialog } from "@/app/templates/new-from-template-dialog";
import { documentListMessages } from "./document-list.messages";

/**
 * The `folders` default, hoisted so its IDENTITY is stable across renders.
 *
 * Written inline as `folders = []` it was a fresh array on every render, and the
 * whole row model hangs off it: `childFolders` memoises on `folders`, `rows`
 * memoises on `childFolders`, and `rows` is the table's `data`. A new `data`
 * array re-runs the core row model, whose `onChange` queues `resetPageIndex()`
 * on a microtask, which sets table state, which renders again — a microtask
 * loop that never yields, so the tab stops responding rather than merely
 * re-rendering too often.
 *
 * `/documents` (the no-workspace list) omits the prop, so it was one state
 * change away from that. Found by mounting this component in the design editor
 * with only `data` supplied.
 */
const NO_FOLDERS: Folder[] = [];

/** The value used for the row's "Modified" column. */
const rowModified = (row: ListRow): string =>
  row.kind === "folder" ? row.item.createdAt : lastModified(row.item);

/** The value used for the row's "Created" column. */
const rowCreated = (row: ListRow): string => row.item.createdAt;

const DOC_KEY_PREFIX = "doc:";
const FOLDER_KEY_PREFIX = "folder:";

/**
 * Per-column width and breakpoint classes, applied to the header cell and to
 * every body cell alike.
 *
 * Header and body cells carry the same tokens, so the columns agree
 * whichever rows render (an empty body drops the header altogether). The
 * breakpoints are container queries on the table's
 * own box, not the viewport, because the open sidebar takes 256px of a
 * 640–900px tablet viewport (an unfolded iPhone Duo is 669pt): Modified needs
 * a 28rem table, Owner 36rem and Created 48rem (Owner widens to show the
 * name beside the avatar at 56rem), so on a phone the checkbox,
 * the title and the row menu are all that compete for 356px. The title takes
 * whatever is left and truncates inside it (`max-w-0` is what lets a
 * `table-layout: auto` cell shrink below its content).
 */
const COLUMN_CLASS: Record<string, string> = {
  select: "w-10 pointer-coarse:relative pointer-coarse:min-w-[44px]",
  title: "w-full max-w-0 @3xl:min-w-64",
  owner: "hidden w-20 @xl:table-cell @4xl:w-40",
  updatedAt: "hidden w-32 @md:table-cell",
  createdAt: "hidden w-32 @3xl:table-cell",
  actions: "w-12",
};

/**
 * A miss on the 16x16 box would open the document instead of selecting it,
 * so it takes a widened hit area: 32px for a mouse, and for a finger the
 * whole cell, at least 44px wide and as tall as the row. The box gives up its
 * own positioning there, so its `::after` fills the cell (`COLUMN_CLASS`).
 */
const SELECT_BOX_CLASS =
  "after:absolute after:-inset-2 pointer-coarse:static pointer-coarse:after:inset-0";

/**
 * A mixed delete trashes its documents, then deletes its folders, as separate
 * requests. This is the second one failing after the first succeeded: it
 * carries the ids that did reach the Trash, so they can still be undone.
 */
class FolderDeleteError extends Error {
  constructor(
    readonly trashedDocIds: string[],
    readonly cause: unknown,
  ) {
    super("Couldn't delete the folder");
    this.name = "FolderDeleteError";
  }
}

/**
 * The toast for documents that just moved to the Trash. Names the document
 * when there is one, since "Moved to Trash" alone does not say which.
 */
function trashedMessage(titles: string[]): string {
  const t = documentListMessages().toast;
  return titles.length === 1
    ? t.trashedOne(titles[0])
    : t.trashedMany(titles.length);
}


/**
 * Clickable column header that toggles this column's sort and shows the
 * active direction. Reused across the sortable columns.
 */
function SortableHeader<TData>({
  column,
  children,
  align = "left",
}: {
  column: Column<TData, unknown>;
  children: ReactNode;
  align?: "left" | "right";
}) {
  const sorted = column.getIsSorted();
  return (
    <div className={align === "right" ? "text-right" : ""}>
      <Button
        variant="ghost"
        size="sm"
        className={`h-8 ${align === "right" ? "-mr-3" : "-ml-3"}`}
        onClick={column.getToggleSortingHandler()}
      >
        {children}
        {sorted === "asc" ? (
          <ArrowUp aria-hidden className="ml-1 h-3.5 w-3.5" />
        ) : sorted === "desc" ? (
          <ArrowDown aria-hidden className="ml-1 h-3.5 w-3.5" />
        ) : (
          <ChevronsUpDown aria-hidden className="ml-1 h-3.5 w-3.5 opacity-40" />
        )}
      </Button>
    </div>
  );
}

/**
 * What the hidden Modified and Owner columns would say, as one muted line
 * under the title. Only below the table's `@md` size, where those columns
 * drop out and a phone row was otherwise the title alone.
 */
function CompactRowMeta({ doc }: { doc: Document }) {
  const format = useDateFormat();
  const author = doc.author?.username;
  return (
    <span className="max-w-full truncate text-xs text-muted-foreground @md:hidden">
      {formatListDate(lastModified(doc), format)}
      {author && ` · ${author}`}
    </span>
  );
}

/** Rows per page. TanStack's default of 10 filled half a desktop screen. */
const PAGE_SIZE = 50;

/**
 * A right-aligned, time-based sortable column. Used by the Modified and
 * Created columns. Sorting compares the raw accessor values, so the order is
 * independent of how the cell chooses to display them.
 */
function dateColumn(
  id: string,
  label: () => string,
  accessor: (row: ListRow) => string,
): ColumnDef<ListRow> {
  return {
    id,
    accessorFn: accessor,
    header: ({ column }) => (
      <SortableHeader column={column} align="right">
        {label()}
      </SortableHeader>
    ),
    sortingFn: (a, b, colId) =>
      compareDates(a.getValue<string>(colId), b.getValue<string>(colId)),
    cell: ({ row }) => <DateCell value={row.getValue<string>(id)} />,
  };
}

/** A table row carrying a row's interactions (a component, for the hook). */
function InteractiveTableRow({
  interactions,
  ...props
}: ComponentProps<typeof TableRow> & { interactions: RowInteractions }) {
  return <TableRow {...props} {...useRowInteractionProps(interactions)} />;
}

/** The list's `RowActions`, which `DocumentList` hands the table as `meta`. */
const rowActions = (table: TanStackTable<ListRow>) =>
  table.options.meta as unknown as RowActions;

/** The leading 40px slot every list row has, so titles line up. */
const ROW_THUMB_CLASS = "size-[40px] rounded-sm";

/**
 * A row's title: one line, except where large text leaves the table under
 * 18rem wide. One line there is a letter or two, so it wraps instead.
 */
const ROW_TITLE_CLASS =
  "focus-ring min-w-0 max-w-full truncate rounded-xs @max-2xs:line-clamp-3 @max-2xs:break-words @max-2xs:whitespace-normal";

/**
 * A document's leading visual in a list row: its 40px preview, or — with
 * none yet — its type icon on the same 40px tile. One size for every row,
 * so titles share a start and rows a height whether or not they have a
 * preview.
 */
function RowThumb({ doc }: { doc: Document }) {
  return <DocThumbnail doc={doc} size="sm" className={ROW_THUMB_CLASS} />;
}

/**
 * The table's columns, built once for the module. They must not be rebuilt
 * per render: `flexRender` mounts each `cell` function as a component type,
 * so a fresh function is a fresh component and every cell remounts. What the
 * cells need from the list arrives through `table.options.meta`
 * (`RowActions`), which is free to change every render.
 */
const COLUMNS: Array<ColumnDef<ListRow>> = [
  {
    id: "select",
    enableSorting: false,
    enableHiding: false,
    header: ({ table }) => (
      // The page, not every row: a select-all reaching rows on other
      // pages would hand Move to Trash items the person never saw. The
      // selection bar offers the wider "Select all N" explicitly.
      <Checkbox
        className={SELECT_BOX_CLASS}
        checked={
          table.getIsAllPageRowsSelected()
            ? true
            : table.getIsSomePageRowsSelected()
              ? "indeterminate"
              : false
        }
        onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
        onClick={(e) => e.stopPropagation()}
        aria-label={documentListMessages().selectAllOnPage}
      />
    ),
    cell: ({ row, table }) => (
      <Checkbox
        className={SELECT_BOX_CLASS}
        checked={row.getIsSelected()}
        onCheckedChange={(v) => row.toggleSelected(!!v)}
        onClick={(e) => rowActions(table).selectClick(row.id, e)}
        aria-label={documentListMessages().select(rowTitle(row.original))}
      />
    ),
  },
  {
    id: "kind",
    accessorFn: (row) => (row.kind === "folder" ? 0 : 1),
    enableHiding: true,
  },
  {
    id: "title",
    accessorFn: (row) => rowTitle(row),
    header: ({ column }) => (
      <SortableHeader column={column}>
        {documentListMessages().columns.title}
      </SortableHeader>
    ),
    filterFn: (row, _columnId, filterValue) =>
      matchesSearch(
        { title: rowTitle(row.original) },
        String(filterValue ?? ""),
      ),
    cell: ({ row, table }) => {
      const r = row.original;
      const actions = rowActions(table);
      // The title is the row's one real control: a link for a document (so
      // it opens with Enter and in a new tab with a modifier), a button for
      // a folder (which navigates in place). The row's own click handler is
      // only a larger pointer target for the same action.
      if (r.kind === "folder") {
        return (
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden
              className={`flex shrink-0 items-center justify-center bg-muted ${ROW_THUMB_CLASS}`}
            >
              <FolderIcon className="h-5 w-5 text-muted-foreground" />
            </span>
            <div className="flex min-w-0 flex-col items-start">
              <button
                type="button"
                {...{ [ROW_FOCUS_ATTR]: "" }}
                className={`${ROW_TITLE_CLASS} text-left`}
                title={r.item.name}
                onClick={() => actions.openFolder(r.item.id)}
              >
                <HighlightedTitle
                  title={r.item.name}
                  query={actions.shownQuery}
                />
              </button>
              {actions.searchActive && (
                <ResultLocation
                  folders={actions.folders}
                  folderId={r.item.parentId}
                  onOpen={(id) => actions.openFolder(id)}
                />
              )}
            </div>
          </div>
        );
      }
      const doc = r.item;
      return (
        <div className="flex min-w-0 items-center gap-2">
          <RowThumb doc={doc} />
          {/* Shown exactly as typed: the editor header and the folder rows
              beside it do not re-case titles, so neither does the list. */}
          <div className="flex min-w-0 flex-col items-start">
            <Link
              to={getDocumentPath(doc)}
              // The row is the drag source; a draggable link would start a
              // URL drag of its own instead of the document drag.
              draggable={false}
              {...{ [ROW_FOCUS_ATTR]: "" }}
              className={ROW_TITLE_CLASS}
              title={doc.title}
            >
              <HighlightedTitle title={doc.title} query={actions.shownQuery} />
            </Link>
            {/* Results from different folders look identical without it. */}
            {actions.searchActive ? (
              <ResultLocation
                folders={actions.folders}
                folderId={doc.folderId ?? null}
                onOpen={(id) => actions.openFolder(id)}
              />
            ) : (
              <CompactRowMeta doc={doc} />
            )}
          </div>
          {doc.sampleKey && <SampleBadge />}
          {/* Live "currently editing" avatars sit next to the title rather
              than in their own column. Presentational only — Title still
              sorts by its own value. */}
          <DocumentPresenceAvatars editors={doc.editors} />
          {/* Where it is being discussed: the one signal a phone shows,
              since the title is the column that survives there. */}
          <DiscussionChip
            doc={doc}
            signal={actions.discussed.get(String(doc.id))}
          />
        </div>
      );
    },
  },
  {
    id: "owner",
    accessorFn: (row) =>
      row.kind === "doc" ? (row.item.author?.username ?? "") : "",
    header: ({ column }) => (
      <SortableHeader column={column}>
        {documentListMessages().columns.owner}
      </SortableHeader>
    ),
    cell: ({ row }) => {
      const r = row.original;
      const author = r.kind === "doc" ? r.item.author : null;
      if (!author) {
        return null;
      }
      // The name joins the avatar only once the table is wide enough to
      // spare it (see COLUMN_CLASS.owner); below that the avatar alone
      // carries the owner, so the avatar keeps the accessible name and the
      // visible name is hidden from assistive tech to avoid reading it twice.
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="flex min-w-0 items-center gap-2">
              <Avatar
                className="h-6 w-6 shrink-0"
                role="img"
                aria-label={author.username}
                title={author.username}
              >
                {author.photo && (
                  <AvatarImage src={author.photo} alt={author.username} />
                )}
                <AvatarFallback className="text-2xs">
                  {avatarInitials(author.username)}
                </AvatarFallback>
              </Avatar>
              <span
                aria-hidden="true"
                className="hidden max-w-28 truncate text-muted-foreground @4xl:inline"
              >
                {author.username}
              </span>
            </div>
          </TooltipTrigger>
          <TooltipContent>{author.username}</TooltipContent>
        </Tooltip>
      );
    },
  },
  dateColumn(
    "updatedAt",
    () => documentListMessages().columns.modified,
    (row) => rowModified(row),
  ),
  dateColumn(
    "createdAt",
    () => documentListMessages().columns.created,
    (row) => rowCreated(row),
  ),
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row, table }) => {
      const r = row.original;
      return r.kind === "folder" ? (
        <FolderRowMenu folder={r.item} actions={rowActions(table)} />
      ) : (
        <DocRowMenu doc={r.item} actions={rowActions(table)} />
      );
    },
  },
];

/**
 * The outline "New" menu inside an empty folder. Outline, not primary: the
 * toolbar's "New" is the view's one primary action (DESIGN.md, One Accent
 * Rule). It offers "New from template" like the toolbar does (workspace lists
 * only: a template use needs a destination workspace).
 *
 * The folder keeps it while the root does not: the folder's empty state is a
 * bare message, so this menu is its only way to start something in place,
 * where the root's "Start a new…" panel already lays out every blank type
 * and the templates — a second New there only repeated the toolbar.
 */
function EmptyStateNewMenu({
  workspaceId,
  onCreate,
  onNewFromTemplate,
  onImport,
  onImportMiro,
}: {
  workspaceId?: string;
  onCreate: (payload: { title: string; type: DocumentType }) => void;
  onNewFromTemplate: () => void;
  onImport: (accept: string) => void;
  onImportMiro: () => void;
}) {
  const t = documentListMessages().actions;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus className="w-4 h-4 mr-1" />
          {t.new}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <CreateMenuItems onCreate={onCreate} />
        {workspaceId && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onNewFromTemplate}>
              <LayoutTemplate className="mr-2 h-4 w-4 text-muted-foreground" />
              {t.newFromTemplate}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <ImportMenuItems
          onImport={onImport}
          onImportMiro={onImportMiro}
          workspaceId={workspaceId}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The root empty state's way to bring files in. The "Start a new…" panel above
 * it covers creating, so all that is left to offer is the import its copy
 * promises — a quiet ghost button rather than a second "New" under the
 * toolbar's. Same picker as the menus' "Upload files…" (any file: the upload
 * queue picks the type from the extension); Miro stays in the toolbar's New.
 */
function EmptyStateImportButton({
  onImport,
}: {
  onImport: (accept: string) => void;
}) {
  return (
    // Pulled left by its own padding so the icon lines up with the panel.
    <Button
      size="sm"
      variant="ghost"
      className="-ml-2.5"
      onClick={() => onImport("")}
    >
      <FileUp className="mr-1 h-4 w-4 text-muted-foreground" />
      {documentListMessages().actions.uploadFiles}
    </Button>
  );
}

/**
 * The "create a blank document" entries shared by both "New" dropdown copies
 * (the toolbar one and the empty-state one). Icon and colour come from
 * `TYPE_META`, so a type's appearance is defined once for the menu, the title
 * cell, and the filter menu alike.
 */
function CreateMenuItems({
  onCreate,
}: {
  onCreate: (payload: { title: string; type: DocumentType }) => void;
}) {
  return (
    <>
      {CREATE_ITEMS.map(({ type, title, label }) => {
        const { Icon, color } = TYPE_META[type];
        return (
          <DropdownMenuItem
            key={type}
            onClick={() => onCreate({ title, type })}
          >
            <Icon className={`mr-2 h-4 w-4 ${color}`} />
            {label}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}

/**
 * The "bring something in" entries shared by both "New" dropdown copies.
 *
 * There is deliberately ONE file entry rather than one per format. Every
 * picker routes to the same place — `onImport` hands the batch to the upload
 * queue, which decides the document type from the extension via
 * `classifyUploadKind` — so the per-format entries differed only in the filter
 * string passed to the OS file dialog. Since the queue accepts any file (see
 * docs/design/generic-file-upload.md), that distinction stopped carrying
 * information and only made the user pick the right door.
 */
function ImportMenuItems({
  onImport,
  onImportMiro,
  workspaceId,
}: {
  onImport: (accept: string) => void;
  onImportMiro: () => void;
  /** Undefined on the workspace-less `/documents` route. */
  workspaceId?: string;
}) {
  return (
    <>
      <DropdownMenuItem onClick={() => onImport("")}>
        <FileUp className="mr-2 h-4 w-4 text-muted-foreground" />
        {documentListMessages().actions.uploadFiles}
      </DropdownMenuItem>
      {/*
        Workspace-scoped, like "New folder" above: the import needs a workspace
        to create the document in and to re-host the board's images into. On
        the workspace-less list the dialog could only open with its submit
        permanently disabled, which is a dead end, so the entry is hidden.
      */}
      {workspaceId && (
        <DropdownMenuItem onClick={onImportMiro}>
          <Frame className="mr-2 h-4 w-4 text-type-board" />
          {documentListMessages().actions.importMiro}
        </DropdownMenuItem>
      )}
    </>
  );
}

/**
 * Renders the DocumentList component.
 */
/** Every file in a dropped folder, nested ones included. */
function allFolderFiles(folder: DroppedFolder): File[] {
  return [...folder.files, ...folder.folders.flatMap(allFolderFiles)];
}

export function DocumentList({
  data,
  workspaceId,
  folders = NO_FOLDERS,
  folderId = null,
  onNavigateFolder,
  search: searchState,
  pageIndex: controlledPageIndex,
  onPageIndexChange,
}: {
  data: Document[];
  workspaceId?: string;
  folders?: Folder[];
  folderId?: string | null;
  onNavigateFolder?: (id: string | null) => void;
  /**
   * Workspace search (docs/design/document-search.md). Given, the box
   * searches the whole workspace on the server; absent (the cross-workspace
   * `/documents` list), it filters the loaded rows by title.
   */
  search?: DocumentSearchState;
  /**
   * The page shown (0-based), held by the caller so it can live in the URL
   * and survive Back and reload. Absent (the `/documents` list), the list
   * keeps its own.
   */
  pageIndex?: number;
  onPageIndexChange?: (pageIndex: number) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [deleting, setDeleting] = useState<{
    docIds: string[];
    folderIds: string[];
    title: string;
  } | null>(null);
  const [renamingDoc, setRenamingDoc] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [moving, setMoving] = useState<{
    docIds: string[];
    folderIds: string[];
    title: string;
    workspaceId: string;
  } | null>(null);
  const [targetWorkspaceId, setTargetWorkspaceId] = useState<string>("");
  const [targetFolderId, setTargetFolderId] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingFolder, setRenamingFolder] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [miroImportOpen, setMiroImportOpen] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  // The document quick look shows, by id rather than position, so a poll
  // that reorders the list keeps it on the same document.
  const [quickLookId, setQuickLookId] = useState<string | null>(null);
  const [menuRowId, setMenuRowId] = useState<string | null>(null);

  // Where each document is being discussed (docs/design/chat-first-workspace.md).
  // Empty on the cross-workspace list, which has no chat to point at.
  const discussed = useDiscussedDocuments(workspaceId);

  const [typeFilters, setTypeFilters] = useState<Set<DocumentType>>(new Set());
  const { view, setView, density, setDensity } = useDocumentsView();

  // Search mode: while the box holds a query, the rows are the workspace's
  // matches (or the current folder subtree's) instead of this folder's.
  const searchScopeFolderId =
    searchState?.scope === "folder" ? folderId : null;
  const search = useDocumentSearch({
    workspaceId: searchState ? workspaceId : undefined,
    query: searchState?.query ?? "",
    scopeFolderId: searchScopeFolderId,
    types: typeFilters,
    folders,
  });
  // The documents the rows, the selection and the bulk actions work on.
  const docs = search.active ? search.documents : data;

  // Folders that live directly under the folder currently being viewed.
  const childFolders = useMemo(
    () =>
      folders.filter((f) => (f.parentId ?? null) === (folderId ?? null)),
    [folders, folderId],
  );

  const firstDocument = data[0] ?? docs[0];
  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
    enabled: moving !== null || (!!workspaceId && !firstDocument),
  });

  // The current workspace's real UUID — where a folder in this list moves
  // from. Every document in a workspace-scoped list carries it; a view with
  // only folders in it has no document to read, and the prop may be the slug,
  // so there it comes from the workspaces themselves.
  const listWorkspaceId =
    firstDocument?.workspaceId ??
    workspaces.find((w) => w.id === workspaceId || w.slug === workspaceId)
      ?.id ??
    "";

  const { data: moveTargetFolders = [] } = useQuery<Folder[]>({
    queryKey: ["workspaces", targetWorkspaceId, "folders"],
    queryFn: () => fetchFolders(targetWorkspaceId),
    enabled: moving !== null && !!targetWorkspaceId,
  });

  const createDocumentMutation = useMutation({
    mutationFn: async (data: { title: string; type?: DocumentType }) =>
      workspaceId
        ? await createWorkspaceDocument(workspaceId, {
            ...data,
            folderId: folderId ?? undefined,
          })
        : await createDocument(data),
    onSuccess: (doc) => navigate(getDocumentPath(doc)),
    onError: (err) =>
      toast.error(
        userFacingError(err, documentListMessages().toast.createFailed),
      ),
  });

  // Route a picked batch through the upload queue instead of the old
  // single-file pick -> import -> create -> navigate -> toast path. The
  // queue owns progress/errors/retry (see upload-queue.ts); we just refresh
  // the documents list as each item lands so new rows appear without a
  // manual reload.
  // Coalesce the documents-list refetch: items in a batch land one by one, so
  // invalidating per item would fire N (x2) refetches. Collect the affected
  // workspaces and flush a single invalidation on a short trailing debounce.
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRefreshWorkspaces = useRef<Set<string>>(new Set());
  // Anchor row id for shift-click range selection. Stored as the row key
  // (not a row index) so it stays valid across re-sorts and type-filter changes
  // — it is resolved to the current row order at shift-click time.
  const lastSelectedId = useRef<string | null>(null);
  const scheduleListRefresh = useCallback(
    (wid?: string) => {
      if (wid) pendingRefreshWorkspaces.current.add(wid);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ["documents"] });
        for (const id of pendingRefreshWorkspaces.current) {
          queryClient.invalidateQueries({
            queryKey: ["workspaces", id, "documents"],
          });
        }
        pendingRefreshWorkspaces.current.clear();
      }, 400);
    },
    [queryClient],
  );
  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    [],
  );

  // The settled callback keys off each item's OWN captured workspaceId, not
  // the closed-over one — work may finish after the user has switched the list
  // to another workspace, and the queue keeps only the latest callback, so it
  // must not assume the current workspace.
  const onItemSettled = useCallback(
    (item: UploadItem) => {
      if (item.status === "done") {
        scheduleListRefresh(item.workspaceId);
        if (item.warning) {
          toast.warning(
            documentListMessages().toast.imported(item.fileName, item.warning),
          );
        }
      } else if (item.status === "error") {
        // "Upload" is wrong for a row that never had a file: an externally
        // driven import (Miro) fails at an import, not at an upload.
        const t = documentListMessages().toast;
        const isImport = item.kind === "board";
        toast.error(
          item.reason
            ? isImport
              ? t.importFailedReason(item.fileName, item.reason)
              : t.uploadFailedReason(item.fileName, item.reason)
            : isImport
              ? t.importFailed(item.fileName)
              : t.uploadFailed(item.fileName),
        );
      }
    },
    [scheduleListRefresh],
  );

  // Register on mount, not just when a file batch starts: an externally driven
  // row (the Miro import) settles through the same callback, and it can be the
  // first and only work the queue ever sees in this session. Without this the
  // list would never refresh to show the imported board.
  useEffect(() => {
    startUploads(onItemSettled);
  }, [onItemSettled]);

  const startBatch = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      // Pass the folder the list is currently viewing so dropped/picked files
      // land here, not the workspace root (matches the manual "New …" path).
      enqueue(files, workspaceId, folderId ?? undefined);
      startUploads(onItemSettled);
    },
    [workspaceId, folderId, onItemSettled],
  );

  // A dropped folder is recreated under the folder being viewed, its files
  // enqueued into the matching new folders. The cross-workspace list has no
  // folders to create, so there the folder's files land loose instead.
  const handleDrop = useCallback(
    async (items: DroppedItems) => {
      const t = documentListMessages().toast;
      if (items.overLimit) {
        toast.error(t.dropTooMany(MAX_DROP_ENTRIES));
        return;
      }
      if (items.unreadable > 0) toast.error(t.dropUnreadable(items.unreadable));
      if (!workspaceId) {
        startBatch([...items.files, ...items.folders.flatMap(allFolderFiles)]);
        return;
      }
      startBatch(items.files);
      if (items.folders.length === 0) return;
      const result = await uploadFolderTree(
        items.folders,
        workspaceId,
        folderId ?? null,
        {
          createFolder,
          enqueue: (files, wsId, targetId) => {
            enqueue(files, wsId, targetId);
            startUploads(onItemSettled);
          },
        },
      );
      if (result.foldersCreated > 0) {
        queryClient.invalidateQueries({
          queryKey: ["workspaces", workspaceId, "folders"],
        });
      }
      const failed = result.failedFolders;
      if (failed.length === 1) {
        toast.error(t.dropFolderFailed(failed[0], result.skippedFiles));
      } else if (failed.length > 1) {
        toast.error(t.dropFoldersFailed(failed.length, result.skippedFiles));
      }
    },
    [workspaceId, folderId, startBatch, onItemSettled, queryClient],
  );

  // Google-Drive-style whole-window drop: a file or folder dropped anywhere
  // (not just on the list) enqueues, and a stray drop never navigates the
  // tab. See useWindowFileDrop for the listener/overlay lifecycle.
  const dragging = useWindowFileDrop(handleDrop);

  const handleImportPick = async (accept: string) => {
    startBatch(await pickFiles(accept));
  };

  const invalidateLists = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["documents"] });
    queryClient.invalidateQueries({ queryKey: ["workspaces"] });
  }, [queryClient]);

  // Undo for a move to the Trash. Restoring puts each document back in its
  // folder (or the workspace root if that folder is gone), so the list only
  // needs a refetch.
  const restoreDocumentsMutation = useMutation({
    mutationFn: (ids: string[]) => restoreDocuments(ids),
    onSuccess: (_res, ids) =>
      toast.success(documentListMessages().toast.restored(ids.length)),
    onError: (err) =>
      toast.error(
        userFacingError(err, documentListMessages().toast.restoreFailed),
      ),
    // Settled, not success: a parallel restore that fails part-way has still
    // brought some documents back.
    onSettled: () => invalidateLists(),
  });

  // Tell the user what went to the Trash and offer the way back. Undo replaces
  // a confirm: a move to the Trash loses nothing, so asking first would only
  // slow down the common case (the Google Drive model).
  const announceTrashed = (docIds: string[]) => {
    const titles = docIds.map(
      (id) =>
        docs.find((d) => String(d.id) === id)?.title ??
        documentListMessages().untitled,
    );
    toast.success(trashedMessage(titles), {
      // Longer than the 4s default: the toast is the only way back short of
      // opening the Trash, so it has to stay long enough to be read and used.
      duration: 10_000,
      action: {
        label: documentListMessages().actions.undo,
        onClick: () => restoreDocumentsMutation.mutate(docIds),
      },
    });
  };

  // Documents alone go straight to the Trash, with an undo toast.
  const trashDocumentsMutation = useMutation({
    mutationFn: (ids: string[]) => deleteDocuments(ids),
    onSuccess: (_res, ids) => {
      invalidateLists();
      deselect(ids.map((id) => DOC_KEY_PREFIX + id));
      announceTrashed(ids);
    },
    onError: (err) =>
      toast.error(
        userFacingError(err, documentListMessages().toast.trashFailed),
      ),
  });

  // A selection that includes a folder goes through the confirm dialog, since
  // deleting a folder is not undoable (its documents return to the workspace
  // root; the folder itself is gone). The documents in it still go to the
  // Trash and get the same undo.
  const deleteItemsMutation = useMutation({
    mutationFn: async ({
      docIds,
      folderIds,
    }: {
      docIds: string[];
      folderIds: string[];
    }) => {
      if (docIds.length) await deleteDocuments(docIds);
      try {
        await Promise.all(folderIds.map((id) => deleteFolder(id)));
      } catch (cause) {
        // The documents are already in the Trash by now; say so in the error
        // so `onError` can still offer their Undo.
        throw new FolderDeleteError(docIds, cause);
      }
    },
    onSuccess: (_res, vars) => {
      invalidateLists();
      deselect([
        ...vars.docIds.map((id) => DOC_KEY_PREFIX + id),
        ...vars.folderIds.map((id) => FOLDER_KEY_PREFIX + id),
      ]);
      setDeleting(null);
      if (vars.docIds.length) {
        announceTrashed(vars.docIds);
      } else {
        toast.success(
          documentListMessages().toast.foldersDeleted(vars.folderIds.length),
        );
      }
    },
    onError: (err) => {
      if (err instanceof FolderDeleteError) {
        if (err.trashedDocIds.length) announceTrashed(err.trashedDocIds);
        toast.error(
          userFacingError(
            err.cause,
            documentListMessages().toast.folderDeleteFailed,
          ),
        );
      } else {
        toast.error(
          userFacingError(err, documentListMessages().toast.deleteFailed),
        );
      }
    },
    // A partial failure has still changed the server: refetch either way.
    onSettled: () => invalidateLists(),
  });

  // Route a delete: straight to the Trash when only documents are involved,
  // through the confirm when a folder is.
  const requestDelete = (target: {
    docIds: string[];
    folderIds: string[];
    title: string;
  }) => {
    if (target.folderIds.length === 0) {
      trashDocumentsMutation.mutate(target.docIds);
    } else {
      setDeleting(target);
    }
  };

  const renameDocumentMutation = useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) =>
      await renameDocument(id, title),
    onSuccess: () => {
      invalidateLists();
      setRenamingDoc(null);
    },
    onError: (err) =>
      toast.error(
        userFacingError(err, documentListMessages().toast.renameFailed),
      ),
  });

  // Duplicate documents. Each copy is an independent server-side operation
  // (`POST /documents/:id/copy`), so unlike bulk move/delete there is no
  // atomic endpoint to hit — they run sequentially, the same shape as bulk
  // Download. The copies land beside their sources and the list refetches; we
  // deliberately do NOT navigate, because a bulk copy has no single document
  // to open. Ungated by `canManage`: copying never touches the source.
  const copyDocumentsMutation = useMutation({
    mutationFn: async ({ ids }: { ids: string[] }) => await copyDocuments(ids),
    onSuccess: (_res, vars) => {
      toast.success(documentListMessages().toast.copiesCreated(vars.ids.length));
    },
    // A bulk copy that fails part-way has already created the copies before
    // the failure; say so rather than reporting a flat failure for work that
    // partly succeeded.
    onError: (err) =>
      toast.error(
        err instanceof BulkCopyError && err.copied.length > 0
          ? documentListMessages().toast.copyPartial(err.copied.length)
          : userFacingError(
              err instanceof BulkCopyError ? err.cause : err,
              documentListMessages().toast.copyFailed,
            ),
      ),
    // Refetch on settled, not just on success: a bulk copy that fails partway
    // has already created the copies before it, and they must appear in the
    // list rather than wait for the next poll.
    onSettled: () => invalidateLists(),
  });

  // Move documents and folders, possibly to another workspace, in one confirm.
  const moveItemsMutation = useMutation({
    mutationFn: async ({
      docIds,
      folderIds,
      workspaceId: targetWs,
      folderId: targetFid,
    }: {
      docIds: string[];
      folderIds: string[];
      workspaceId: string;
      folderId: string | null;
    }) => {
      // Folders first, one by one: the server refuses a folder holding
      // something the person doesn't manage, which this list cannot foresee,
      // and a refusal should stop the rest rather than leave them half moved.
      for (const id of folderIds) await moveFolder(id, targetFid, targetWs);
      if (docIds.length) {
        await moveDocuments(docIds, {
          workspaceId: targetWs,
          folderId: targetFid,
        });
      }
    },
    onSuccess: (_res, vars) => {
      const moved = vars.docIds.length + vars.folderIds.length;
      const t = documentListMessages().toast;
      toast.success(
        moved > 1
          ? t.itemsMoved(moved)
          : vars.docIds.length === 1
            ? t.documentMoved
            : t.folderMoved,
      );
      setMoving(null);
      setTargetWorkspaceId("");
      setTargetFolderId(null);
      deselect([
        ...vars.docIds.map((id) => DOC_KEY_PREFIX + id),
        ...vars.folderIds.map((id) => FOLDER_KEY_PREFIX + id),
      ]);
    },
    onError: (err) =>
      toast.error(
        userFacingError(err, documentListMessages().toast.moveFailed),
      ),
    // Settled, not success: folders moved before a refused one have moved.
    onSettled: () => invalidateLists(),
  });

  // Document-only move used by drag-and-drop onto a folder row and onto the
  // breadcrumb root. Kept separate from the dialog path (which can also carry
  // folders) so a drag never accidentally reparents folders.
  const moveDocumentsMutation = useMutation({
    mutationFn: async ({
      ids,
      folderId: targetFid,
    }: {
      ids: string[];
      folderId?: string | null;
    }) => await moveDocuments(ids, { folderId: targetFid }),
    onSuccess: (_res, vars) => {
      invalidateLists();
      toast.success(documentListMessages().toast.documentsMoved(vars.ids.length));
      deselect(vars.ids.map((id) => DOC_KEY_PREFIX + id));
    },
    onError: (err) =>
      toast.error(
        userFacingError(err, documentListMessages().toast.moveDocsFailed),
      ),
  });

  const createFolderMutation = useMutation({
    mutationFn: (name: string) =>
      createFolder(workspaceId!, { name, parentId: folderId ?? null }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspaces", workspaceId, "folders"],
      });
      setCreatingFolder(false);
      setNewFolderName("");
    },
    onError: (err) =>
      toast.error(
        userFacingError(err, documentListMessages().toast.createFolderFailed),
      ),
  });

  const renameFolderMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      renameFolder(id, name),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspaces", workspaceId, "folders"],
      });
      setRenamingFolder(null);
    },
    onError: (err) =>
      toast.error(
        userFacingError(err, documentListMessages().toast.renameFolderFailed),
      ),
  });

  // Default to most-recently-modified first (Google-Drive-style). Folders are
  // pinned above documents by an always-primary `kind` sort injected below, so
  // this state only holds the user-controllable secondary sort.
  const [sorting, setSorting] = useState<SortingState>([
    { id: "updatedAt", desc: true },
  ]);
  // Search results start in relevance order (the server's); a header click
  // sorts them like a folder, until the search ends.
  const [searchSorting, setSearchSorting] = useState<SortingState>([]);
  useEffect(() => {
    if (!search.active) setSearchSorting([]);
  }, [search.active]);
  const userSorting = search.active ? searchSorting : sorting;
  const setUserSorting = search.active ? setSearchSorting : setSorting;
  const handleSortingChange: OnChangeFn<SortingState> = (updater) =>
    setUserSorting((prev) => {
      const prevFull: SortingState = [{ id: "kind", desc: false }, ...prev];
      const next =
        typeof updater === "function" ? updater(prevFull) : updater;
      // Strip the pinned `kind` entry so it never lands in user state; it is
      // re-prepended every render via `fullSorting`.
      return next.filter((s) => s.id !== "kind");
    });
  // Folders first (kind asc), then the user's chosen column — independent of
  // the user's sort direction, so folders stay on top either way.
  const fullSorting: SortingState = useMemo(
    () => [{ id: "kind", desc: false }, ...userSorting],
    [userSorting],
  );

  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({
    kind: false,
  });
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  // The page is the caller's when it passes one (the URL's), else our own.
  const [ownPageIndex, setOwnPageIndex] = useState(0);
  const pageIndex = controlledPageIndex ?? ownPageIndex;
  const pagination = useMemo<PaginationState>(
    () => ({ pageIndex, pageSize: PAGE_SIZE }),
    [pageIndex],
  );
  const setPageIndex = useCallback(
    (next: number) => {
      if (next !== pageIndex) (onPageIndexChange ?? setOwnPageIndex)(next);
    },
    [pageIndex, onPageIndexChange],
  );

  // Reset the multi-selection when navigating to a different folder/workspace
  // so a stale selection can't leave the bulk bar showing disabled actions.
  // Likewise when the search results change underneath it.
  useEffect(() => {
    setRowSelection({});
    lastSelectedId.current = null;
  }, [folderId, workspaceId, search.active, search.shownQuery, searchScopeFolderId]);

  // Back to page 1 when what the pages slice changes. Not on a `data` change:
  // the 5 s presence poll replaces `data` constantly, and TanStack's own
  // auto-reset (turned off below) threw the person back to page 1 with it.
  // Only on an actual change, never on mount (nor StrictMode's replay of
  // it): the URL's page must survive Back and reload.
  const titleFilter = columnFilters.find((f) => f.id === "title")?.value;
  const slice = useMemo(
    () => ({
      folderId,
      workspaceId,
      active: search.active,
      query: search.shownQuery,
      scopeFolderId: searchScopeFolderId,
      typeFilters,
      titleFilter,
      userSorting,
    }),
    [folderId, workspaceId, search.active, search.shownQuery, searchScopeFolderId, typeFilters, titleFilter, userSorting],
  );
  const prevSlice = useRef(slice);
  // With the page in the URL, a folder, query or scope change is the URL's
  // to reset: `openFolder`/`setQuery`/`setScope` drop `page` themselves, and
  // Back to `?folder=a&page=3` restores both at once — a reset here would
  // wipe the page Back just brought back. Only what the URL doesn't hold
  // (type filter, title filter, sort) resets the page from in here.
  const urlOwnsSlice = controlledPageIndex !== undefined;

  // Which folder row is currently under an in-flight document drag, for hover
  // highlighting.
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);

  const toggleType = (type: DocumentType) => {
    setTypeFilters((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  /**
   * How many documents of each type are in view, for the filter menu's counts.
   *
   * Counted over `data` — the current folder's documents before type filtering
   * — deliberately: counting the filtered rows instead would zero every
   * unchecked type the moment one is checked, which is the opposite of what
   * the number is for.
   */
  const typeCounts = useMemo(() => {
    const counts = new Map<DocumentType, number>();
    for (const doc of data) {
      counts.set(doc.type, (counts.get(doc.type) ?? 0) + 1);
    }
    return counts;
  }, [data]);
  // Search results arrive already filtered by type on the server, so their
  // counts would zero every unchecked type; the menu shows none instead.
  const showTypeCounts = !search.active;

  const showFolders = !!workspaceId && !!onNavigateFolder;

  // The unified row model: folders (when this list supports them and no type
  // filter is active, since folders have no type) followed by documents. The
  // pinned `kind` sort keeps folders above documents regardless of the user's
  // chosen column, and type filtering runs here so it composes cleanly
  // with the table's own text search and sorting.
  const rows = useMemo<ListRow[]>(() => {
    const visibleFolders = search.active ? search.folders : childFolders;
    const folderRows: ListRow[] =
      showFolders && typeFilters.size === 0
        ? visibleFolders.map((f) => ({ kind: "folder", item: f }))
        : [];
    const docRows: ListRow[] = docs
      .filter((doc) => matchesTypes(doc, typeFilters))
      .map((d) => ({ kind: "doc", item: d }));
    return [...folderRows, ...docRows];
  }, [showFolders, typeFilters, childFolders, docs, search.active, search.folders]);

  // Drop selected rows that no longer exist — someone else moved or trashed
  // them — so the bar never counts, or bulk-moves, an item that is gone.
  // Checked against every selectable item, not `rows`: a type filter hides
  // rows without deselecting them.
  useEffect(() => {
    const present = new Set<string>([
      ...docs.map((d) => `${DOC_KEY_PREFIX}${d.id}`),
      ...(search.active ? search.folders : childFolders).map(
        (f) => `${FOLDER_KEY_PREFIX}${f.id}`,
      ),
    ]);
    setRowSelection((prev) => {
      const gone = Object.keys(prev).filter((k) => !present.has(k));
      if (gone.length === 0) return prev;
      const next = { ...prev };
      for (const k of gone) delete next[k];
      return next;
    });
  }, [docs, childFolders, search.active, search.folders]);

  // What the module-level columns (and the grid's cards) read from this
  // render; see `RowActions` for why it is not closed over by the columns.
  // The handlers run on events, after every `const` below is initialised.
  const rowActionsMeta: RowActions = {
    openFolder: (id) => onNavigateFolder?.(id),
    renameFolder: (folder) =>
      setRenamingFolder({ id: folder.id, name: folder.name }),
    moveFolder: (folder) => {
      setMoving({
        docIds: [],
        folderIds: [folder.id],
        title: folder.name,
        workspaceId: listWorkspaceId,
      });
      setTargetWorkspaceId(listWorkspaceId);
      setTargetFolderId(null);
    },
    deleteFolder: (folder) =>
      requestDelete({ docIds: [], folderIds: [folder.id], title: folder.name }),
    renameDoc: (doc) => setRenamingDoc({ id: String(doc.id), title: doc.title }),
    copyDoc: (doc) => copyDocumentsMutation.mutate({ ids: [String(doc.id)] }),
    copyPending: copyDocumentsMutation.isPending,
    moveDoc: (doc) => {
      setMoving({
        docIds: [String(doc.id)],
        folderIds: [],
        title: doc.title,
        workspaceId: doc.workspaceId,
      });
      setTargetWorkspaceId(doc.workspaceId);
      setTargetFolderId(null);
    },
    trashDoc: (doc) =>
      requestDelete({
        docIds: [String(doc.id)],
        folderIds: [],
        title: doc.title,
      }),
    download: (doc) => handleDownload(doc),
    quickLook: (doc) => setQuickLookId(String(doc.id)),
    selectClick: (rowId, e) => {
      e.stopPropagation();
      const sorted = table.getSortedRowModel().rows;
      // Resolve the anchor to its CURRENT position, so a sort or filter
      // change between clicks can't select the wrong range.
      const anchorIdx = lastSelectedId.current
        ? sorted.findIndex((r) => r.id === lastSelectedId.current)
        : -1;
      const idx = sorted.findIndex((r) => r.id === rowId);
      if (e.shiftKey && anchorIdx !== -1 && idx !== -1) {
        e.preventDefault(); // suppress Radix's own toggle; we own the range write
        const [lo, hi] = [anchorIdx, idx].sort((a, b) => a - b);
        const next: Record<string, boolean> = {};
        for (let i = lo; i <= hi; i++) next[sorted[i].id] = true;
        table.setRowSelection((prev) => ({ ...prev, ...next }));
      }
      lastSelectedId.current = rowId;
    },
    shownQuery: search.shownQuery,
    searchActive: search.active,
    folders,
    discussed,
    menuRowId,
    setMenuRowId,
  };

  const table = useReactTable({
    data: rows,
    columns: COLUMNS,
    // Stabilize row identity across the presence-driven 5 s poll so React
    // reconciles rows by id instead of array index — keeps any open dropdown /
    // dialog rooted in the row from remounting. Kind-prefixed so a folder and a
    // document can never collide on a shared uuid.
    getRowId: (row) => rowKey(row),
    meta: rowActionsMeta as unknown as TableMeta<ListRow>,
    onSortingChange: handleSortingChange,
    onColumnFiltersChange: setColumnFilters,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    onPaginationChange: (updater) =>
      setPageIndex(
        (typeof updater === "function" ? updater(pagination) : updater)
          .pageIndex,
      ),
    // Paging is reset by hand above; see there.
    autoResetPageIndex: false,
    state: {
      sorting: fullSorting,
      columnFilters,
      columnVisibility,
      rowSelection,
      pagination,
    },
  });

  // A refetch or a bulk Trash can shrink the list under the current page;
  // land on the last page that still exists rather than an empty one. A
  // search with no answer yet has no rows, which is not a shrink: coming
  // Back to page 3 of results must wait for them.
  //
  // One effect with the reset above, not two: both would read the same stale
  // page in one commit, and a clamp to "the last page" landing after a reset
  // to page 1 would win.
  const pageCount = table.getPageCount();
  const searchPending = search.active && search.pending;
  useEffect(() => {
    const prev = prevSlice.current;
    prevSlice.current = slice;
    const changed = (Object.keys(slice) as Array<keyof typeof slice>).some(
      (key) => {
        if (
          urlOwnsSlice &&
          (key === "folderId" ||
            key === "workspaceId" ||
            key === "active" ||
            key === "query" ||
            key === "scopeFolderId")
        ) {
          return false;
        }
        // `shownQuery` is "" until a search's first answer arrives; that
        // answer is the same search (coming Back to page 3 of it), not a
        // new one. Entering search flips `active`, which resets anyway.
        return key === "query"
          ? prev.query !== "" && prev.query !== slice.query
          : !Object.is(prev[key], slice[key]);
      },
    );
    if (changed) {
      setPageIndex(0);
      return;
    }
    if (searchPending) return;
    if (pageIndex > 0 && pageIndex >= pageCount) {
      setPageIndex(Math.max(0, pageCount - 1));
    }
  }, [slice, urlOwnsSlice, pageCount, pageIndex, searchPending, setPageIndex]);

  // An empty table means two different things: nothing is here, or the
  // search / type filter hid everything that is. Only the first earns "New".
  const titleQuery = searchState
    ? searchState.query
    : String(table.getColumn("title")?.getFilterValue() ?? "");
  const isFiltered = titleQuery.trim() !== "" || typeFilters.size > 0;
  const setTitleQuery = (value: string) => {
    if (searchState) searchState.onQueryChange(value);
    else table.getColumn("title")?.setFilterValue(value);
  };
  const clearFilters = () => {
    setTitleQuery("");
    setTypeFilters(new Set());
  };
  // Searching inside a folder narrowed to it, so an empty result can offer
  // the wider scope instead of a dead end.
  const currentFolderName = folderId
    ? (folders.find((f) => f.id === folderId)?.name ?? null)
    : null;
  const searchScopedToFolder =
    search.active && searchScopeFolderId !== null && currentFolderName !== null;
  const t = documentListMessages();
  const searchStatus = !search.active
    ? ""
    : search.pending
      ? ""
      : search.error
        ? t.search.failed
        : search.hasMore
          ? t.search.firstN(search.documents.length)
          : t.search.results(rows.length);

  const selectedKeys = Object.keys(rowSelection);
  const selectedDocIds = selectedKeys
    .filter((k) => k.startsWith(DOC_KEY_PREFIX))
    .map((k) => k.slice(DOC_KEY_PREFIX.length));
  const selectedFolderIds = selectedKeys
    .filter((k) => k.startsWith(FOLDER_KEY_PREFIX))
    .map((k) => k.slice(FOLDER_KEY_PREFIX.length));
  const selectedCount = selectedKeys.length;
  const rowTitleForKey = (key: string) => {
    const row = rows.find((r) => rowKey(r) === key);
    return row ? rowTitle(row) : t.itemCount(1);
  };

  // Resolve the selection against the FULL data set, not the filtered rows: a
  // type filter hides rows but does not deselect them, so gating the bulk
  // actions on filtered data would wrongly read a still-selected but hidden doc
  // as unmanageable. `manageableSource` covers every doc that can be selected.
  const manageableSource = docs.map((d) => ({
    id: String(d.id),
    canManage: d.canManage ?? false,
  }));
  // Folders are always client-manageable (the folder menu offers rename/delete
  // unconditionally; the server is the real gate). So the bulk actions are
  // enabled when every selected DOCUMENT is manageable.
  const selectedCanManage =
    selectedDocIds.length === 0 ||
    allManageable(selectedDocIds, manageableSource);

  // Common source workspace of the selected documents (for the move dialog's
  // initial target); "" when the selection spans workspaces (only possible on
  // the global /documents list). Falls back to the current workspace when only
  // folders are selected.
  const selectedWorkspaceId = (() => {
    const set = docs.filter((d) => selectedDocIds.includes(String(d.id)));
    const wss = new Set(set.map((d) => d.workspaceId));
    if (wss.size === 1) return [...wss][0];
    if (selectedDocIds.length === 0) return listWorkspaceId;
    return "";
  })();

  // Drop a set of selection keys (after a move/delete).
  const deselect = (keys: string[]) =>
    setRowSelection((prev) => {
      const next = { ...prev };
      for (const key of keys) delete next[key];
      return next;
    });

  const openBulkMove = () => {
    setMoving({
      docIds: selectedDocIds,
      folderIds: selectedFolderIds,
      title: `${selectedCount} items`,
      workspaceId: selectedWorkspaceId,
    });
    setTargetWorkspaceId(selectedWorkspaceId);
    setTargetFolderId(null);
  };

  // Move a set of dragged documents into `targetFolderId` (a folder id, or null
  // for the workspace root). Shared by folder rows and the breadcrumb.
  const dropDocsIntoFolder = (
    dt: DataTransfer,
    destinationFolderId: string | null,
  ) => {
    const ids = decodeDocDrag(dt);
    if (!ids || ids.length === 0 || !workspaceId) return;
    if (!allManageable(ids, manageableSource)) {
      toast.error(t.onlyMoveOwn);
      return;
    }
    // Skip docs already in the destination — a no-op move would still bump
    // updatedAt and reshuffle the list.
    const toMove = ids.filter(
      (id) =>
        (docs.find((d) => String(d.id) === id)?.folderId ?? null) !==
        destinationFolderId,
    );
    if (toMove.length === 0) return;
    // Same-workspace move: omit workspaceId so the server derives the target
    // workspace per document (the route `workspaceId` here may be a slug, which
    // the move DTO's @IsUUID would reject).
    moveDocumentsMutation.mutate({
      ids: toMove,
      folderId: destinationFolderId,
    });
  };

  // A row's drag, drop and pointer handlers, shared by the table rows and
  // the grid's cards so both views move and open documents the same way.
  const rowInteractions = (row: Row<ListRow>): RowInteractions => {
    const r = row.original;
    const isFolder = r.kind === "folder";
    return {
      draggable: !isFolder && r.item.canManage,
      onDragStart: isFolder
        ? undefined
        : (e) => {
            const id = String(r.item.id);
            const ids =
              row.getIsSelected() && selectedDocIds.length > 0
                ? selectedDocIds
                : [id];
            encodeDocDrag(e.dataTransfer, ids);
          },
      onDragOver: isFolder
        ? (e) => {
            if (!isDocDrag(e.dataTransfer)) return;
            e.preventDefault();
            setDragOverFolderId(r.item.id);
          }
        : undefined,
      onDragLeave: isFolder
        ? () =>
            setDragOverFolderId((cur) => (cur === r.item.id ? null : cur))
        : undefined,
      onDrop: isFolder
        ? (e) => {
            setDragOverFolderId(null);
            if (!isDocDrag(e.dataTransfer)) return;
            e.preventDefault();
            dropDocsIntoFolder(e.dataTransfer, r.item.id);
          }
        : undefined,
      // A press-and-hold (or a right-click) opens the row's own "…" menu,
      // the touch screen's way to its actions and to "Move to".
      onLongPress: () => setMenuRowId(row.id),
      // Pointer-only enhancement: the whole row is a target for the title's
      // action. Keyboard and assistive tech reach the title link/button
      // itself, so the row is not a button.
      onClick: (e) => {
        if ((e.target as HTMLElement).closest("input, button, a")) return;
        // A click that ends a text selection in this row is not an open. A
        // selection left elsewhere on the page must not eat the tap.
        const selection = window.getSelection();
        if (
          selection?.toString() &&
          selection.getRangeAt(0).intersectsNode(e.currentTarget)
        ) {
          return;
        }
        if (isFolder) onNavigateFolder?.(r.item.id);
        else navigate(getDocumentPath(r.item));
      },
    };
  };

  // Download blob-backed documents (pdf/image/file) through the authed file
  // endpoint. Other document types have nothing to download. Progress,
  // failures and retry live in the upload panel's download rows.
  const toDownload = (doc: Document) => ({
    id: String(doc.id),
    title: doc.title,
    fileId: doc.fileId,
  });
  const handleDownload = (doc: Document) => {
    void downloadDocuments([toDownload(doc)]);
  };

  // The blob-backed documents in the current selection — what a bulk
  // "Download" acts on.
  const downloadableSelected = docs.filter(
    (d) => selectedDocIds.includes(String(d.id)) && isBlobBacked(d.type),
  );

  const handleBulkDownload = () => {
    void downloadDocuments(downloadableSelected.map(toDownload));
  };

  const {
    containerRef: listRef,
    onFocus: onListFocus,
    onBlur: onListBlur,
  } = useFocusRecovery(
    'input[type="search"]',
  );

  // A menu whose row left the page (someone trashed or moved it, or a
  // filter hid it) closes with it: unmounting sends no `onOpenChange`, so
  // a later refresh bringing the row back would reopen it untouched. A
  // reorder keeps the row, and the menu.
  const renderedRowIds = table.getRowModel().rows.map((r) => r.id);
  const menuRowGone = menuRowId !== null && !renderedRowIds.includes(menuRowId);
  useEffect(() => {
    if (menuRowGone) setMenuRowId(null);
  }, [menuRowGone]);

  // Arrow keys, Space, Delete and F2 on the rows, `/` for search. Each key
  // reuses the path its mouse twin takes (checkbox, bulk bar, row menu), so
  // documents still get the Undo toast and folders the confirm dialog.
  const onListKeyDown = useListKeyboard(listRef, {
    rowIds: renderedRowIds,
    toggle: (id) => {
      table.getRow(id).toggleSelected();
      lastSelectedId.current = id;
    },
    preview: (id) => {
      const r = table.getRow(id).original;
      if (r.kind !== "doc") return false;
      setQuickLookId(String(r.item.id));
      return true;
    },
    extend: (ids) => {
      setRowSelection((prev) => ({
        ...prev,
        ...Object.fromEntries(ids.map((k) => [k, true])),
      }));
      lastSelectedId.current = ids[ids.length - 1];
    },
    remove: (id) => {
      if (trashDocumentsMutation.isPending) return;
      // On a selected row the key means the selection, like the bulk bar.
      if (rowSelection[id] && selectedCount > 0) {
        if (!selectedCanManage) {
          toast.error(t.onlyDeleteOwn);
          return;
        }
        requestDelete({
          docIds: selectedDocIds,
          folderIds: selectedFolderIds,
          title:
            selectedCount === 1
              ? rowTitleForKey(selectedKeys[0])
              : t.itemCount(selectedCount),
        });
        return;
      }
      const r = table.getRow(id).original;
      if (r.kind === "folder") {
        requestDelete({ docIds: [], folderIds: [r.item.id], title: r.item.name });
        return;
      }
      // The row menu hides Move to Trash on documents you can't manage.
      if (!r.item.canManage) {
        toast.error(t.onlyDeleteOwn);
        return;
      }
      requestDelete({
        docIds: [String(r.item.id)],
        folderIds: [],
        title: r.item.title,
      });
    },
    // The search box is swapped out while selecting; `/` leaves selection
    // mode so it has a box to land in.
    clearSelection: () => {
      setRowSelection({});
      lastSelectedId.current = null;
    },
    // Ungated, like the row menu's Rename: any member may rename.
    rename: (id) => {
      const r = table.getRow(id).original;
      if (r.kind === "folder") {
        setRenamingFolder({ id: r.item.id, name: r.item.name });
      } else {
        setRenamingDoc({ id: String(r.item.id), title: r.item.title });
      }
    },
  });

  // Every row the pages slice, and this page's window of it.
  const matchedCount = table.getPrePaginationRowModel().rows.length;
  const pageStart = pagination.pageIndex * pagination.pageSize;
  const pageEnd = Math.min(pageStart + pagination.pageSize, matchedCount);
  const canSelectAllMatched =
    pageCount > 1 &&
    table.getIsAllPageRowsSelected() &&
    !table.getIsAllRowsSelected();
  const goToPage = (move: () => void) => {
    move();
    // The pager sits below the rows; the next page starts at the top.
    listRef.current?.scrollIntoView?.({ block: "start" });
  };

  // Quick look steps through what the list shows — filtered and sorted,
  // across pages — skipping folders, which have no preview.
  const quickLookDocs = table
    .getPrePaginationRowModel()
    .rows.flatMap((r) => (r.original.kind === "doc" ? [r.original.item] : []));
  const quickLookIndex =
    quickLookId === null
      ? -1
      : quickLookDocs.findIndex((d) => String(d.id) === quickLookId);
  // Closed for good when its document leaves the list (trashed elsewhere),
  // so it does not spring back open if the document returns.
  useEffect(() => {
    if (quickLookId !== null && quickLookIndex === -1) setQuickLookId(null);
  }, [quickLookId, quickLookIndex]);
  const openDocument = (doc: Document) => navigate(getDocumentPath(doc));

  // Recents only where they answer "what was I working on": the workspace
  // root, unfiltered, past the samples-only start (its own panel covers
  // that), on the first page.
  const samplesOnly =
    rows.length > 0 &&
    rows.every((r) => r.kind === "doc" && !!r.item.sampleKey);
  const showRecents =
    !!workspaceId &&
    !folderId &&
    !search.active &&
    !isFiltered &&
    !samplesOnly &&
    pageIndex === 0;

  // The grid draws only rows; an empty page keeps the table, whose one
  // spanning cell holds the empty states.
  const showGrid = view === "grid" && table.getRowModel().rows.length > 0;

  // One live region for the list, mounted for its whole life so the first
  // change is announced too (a region inserted with its text often is not).
  const liveStatus =
    selectedCount > 0
      ? t.selected(selectedCount)
      : search.active && search.pending
        ? t.search.searching
        : searchStatus;

  return (
    <>
      <div
        ref={listRef}
        className="w-full"
        onFocus={onListFocus}
        onBlur={onListBlur}
        onKeyDown={onListKeyDown}
      >
      <p role="status" className="sr-only">
        {liveStatus}
      </p>
      {showFolders && (
        <div className="pt-2">
          <FolderBreadcrumb
            folders={folders}
            folderId={folderId}
            onNavigate={onNavigateFolder}
            onDropDocs={(destFolderId, dt) =>
              dropDocsIntoFolder(dt, destFolderId)
            }
          />
        </div>
      )}
      <div
        className={`flex flex-col gap-2 py-4 sm:flex-row sm:flex-nowrap sm:items-center ${
          // While selecting, the actions follow the person down the list
          // instead of waiting at the top of it.
          selectedCount > 0 ? "sticky top-0 z-10 bg-background" : ""
        }`}
      >
        {selectedCount > 0 ? (
          // Selection mode: swap the toolbar's contents in place. Both states
          // keep the same layout at every width (one row on sm+, two rows on
          // mobile), so toggling a selection never changes the toolbar height.
          // That only holds if neither row wraps: Clear (✕) leads the count
          // row rather than trailing the actions, and on a phone the actions
          // drop their labels (kept for screen readers) and share the width.
          <>
            {/* No fixed height: the ✕ sizes the row as the search field
                sizes the other state's (36px, or the 44px coarse floor). */}
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="-ml-2"
                aria-label={t.clearSelection}
                onClick={() => {
                  setRowSelection({});
                  lastSelectedId.current = null;
                }}
              >
                <X className="h-4 w-4" />
              </Button>
              <span className="text-sm font-medium tabular-nums">
                {t.selected(selectedCount)}
              </span>
              {canSelectAllMatched && (
                <Button
                  variant="link"
                  size="sm"
                  className="px-1"
                  onClick={() => table.toggleAllRowsSelected(true)}
                >
                  {t.selectAll(matchedCount)}
                </Button>
              )}
            </div>
            <div className="flex w-full items-center gap-2 sm:w-auto sm:flex-1 sm:justify-end [&>button]:flex-1 sm:[&>button]:flex-none">
              {downloadableSelected.length > 0 && (
                <Button variant="outline" onClick={handleBulkDownload}>
                  <Download className="h-4 w-4" />
                  <span className="sr-only sm:not-sr-only">
                    {t.actions.download}
                  </span>
                </Button>
              )}
              {/* Documents only — copying a folder tree is a different
                  feature, so a folder in the selection is ignored. */}
              {selectedDocIds.length > 0 && (
                <Button
                  variant="outline"
                  disabled={copyDocumentsMutation.isPending}
                  onClick={() =>
                    copyDocumentsMutation.mutate({ ids: selectedDocIds })
                  }
                >
                  <Copy className="h-4 w-4" />
                  <span className="sr-only sm:not-sr-only">
                    {t.actions.makeCopy}
                  </span>
                </Button>
              )}
              <Button
                variant="outline"
                disabled={!selectedCanManage}
                title={selectedCanManage ? undefined : t.onlyMoveOwn}
                onClick={openBulkMove}
              >
                <FolderOutput className="h-4 w-4" />
                <span className="sr-only sm:not-sr-only">{t.actions.moveTo}</span>
              </Button>
              <Button
                variant="outline"
                className="text-destructive"
                disabled={!selectedCanManage || trashDocumentsMutation.isPending}
                title={selectedCanManage ? undefined : t.onlyDeleteOwn}
                onClick={() =>
                  requestDelete({
                    docIds: selectedDocIds,
                    folderIds: selectedFolderIds,
                    title:
                      selectedCount === 1
                        ? rowTitleForKey(selectedKeys[0])
                        : t.itemCount(selectedCount),
                  })
                }
              >
                <Trash2 className="h-4 w-4" />
                <span className="sr-only sm:not-sr-only">
                  {selectedFolderIds.length > 0
                    ? t.actions.delete
                    : t.actions.moveToTrash}
                </span>
              </Button>
            </div>
          </>
        ) : (
          <>
        {/* Search and New share the first row on a phone, so this state is
            two rows like the selection bar above: the list no longer jumps
            when a checkbox is ticked. On sm+ the row dissolves (`contents`)
            and New goes back to the end of the one-line toolbar. */}
        <div className="flex flex-wrap items-center gap-2 sm:contents">
        <DocumentSearchBox
          value={titleQuery}
          onChange={setTitleQuery}
          placeholder={
            searchState ? t.search.placeholderAll : t.search.placeholderTitle
          }
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="flex shrink-0 items-center gap-2 sm:order-last sm:ml-auto">
              <Plus className="w-4 h-4" />
              {t.actions.new}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <CreateMenuItems
              onCreate={(payload) => createDocumentMutation.mutate(payload)}
            />
            {workspaceId && (
              <>
                <DropdownMenuSeparator />
                {/* Workspace-only: a template use needs a destination
                    workspace, and the all-workspaces list has no single one
                    to offer (docs/design/template-gallery.md). */}
                <DropdownMenuItem onClick={() => setTemplatePickerOpen(true)}>
                  <LayoutTemplate className="mr-2 h-4 w-4 text-muted-foreground" />
                  {t.actions.newFromTemplate}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setCreatingFolder(true)}>
                  <FolderIcon className="mr-2 h-4 w-4 text-muted-foreground" />
                  {t.actions.newFolder}
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <ImportMenuItems
              onImport={handleImportPick}
              onImportMiro={() => setMiroImportOpen(true)}
              workspaceId={workspaceId}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        </div>
        {/* Type, Remove samples and the view switch fit one 393px row once
            New sits beside the search. */}
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-1 sm:flex-nowrap">
        {/*
          One menu rather than a toggle button per type. Icon-only chips grew
          with every new document type and were unlabelled without a hover —
          which touch devices never deliver. Here the labels are text, the
          trigger carries the active count, and adding a type widens nothing.
        */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/*
              No `aria-label` here on purpose: it would replace the button's
              inner content as the accessible name, so the active-filter badge
              below would never be announced and a screen-reader user would
              hear the same thing whether or not the list was filtered. The
              visible "Type" text is the name; the badge adds the state.
            */}
            <Button
              type="button"
              variant={typeFilters.size > 0 ? "secondary" : "outline"}
              className="flex items-center gap-2"
            >
              <ListFilter className="h-4 w-4" />
              {t.filter.type}
              {typeFilters.size > 0 && (
                // Neutral, not `bg-primary`: the New button beside it is the
                // view's one syrup control (DESIGN.md, One Accent Rule).
                // The outline Badge keeps the 2.8px control radius; a pill is
                // reserved for avatars in workspace screens (DESIGN.md).
                <Badge
                  variant="outline"
                  className="bg-background px-1.5 tabular-nums"
                >
                  {typeFilters.size}
                  <span className="sr-only">{t.filter.filtersActive}</span>
                </Badge>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {/* Inset to the items' text, and a Label (12px muted) so it reads
                as a section caption rather than one more option. */}
            <DropdownMenuLabel
              inset
              className="text-xs text-muted-foreground"
            >
              {t.filter.filterByType}
            </DropdownMenuLabel>
            {TYPE_OPTIONS.map((type) => {
              const { label, Icon, color } = TYPE_META[type];
              return (
                <DropdownMenuCheckboxItem
                  key={type}
                  checked={typeFilters.has(type)}
                  onCheckedChange={() => toggleType(type)}
                  // Keep the menu open: these filters are multi-select, and
                  // closing after each tick would make picking two a chore.
                  onSelect={(e) => e.preventDefault()}
                >
                  <Icon className={`h-4 w-4 ${color}`} />
                  <span className="flex-1">{label}</span>
                  {showTypeCounts && (
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {typeCounts.get(type) ?? 0}
                    </span>
                  )}
                </DropdownMenuCheckboxItem>
              );
            })}
            {typeFilters.size > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setTypeFilters(new Set())}>
                  {t.filter.clearFilters}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {workspaceId && (
          <RemoveSamplesButton workspaceId={workspaceId} documents={data} />
        )}
        <ViewControls
          view={view}
          onViewChange={setView}
          density={density}
          onDensityChange={setDensity}
          sort={userSorting[0] ?? null}
          onSortChange={(next) => setUserSorting([next])}
        />
        </div>
          </>
        )}
      </div>
      {/* A brand-new workspace holds only the seeded samples, so the list is
          never empty for the user who most needs the starting points
          (docs/design/onboarding.md section 3). */}
      {workspaceId && !folderId && !isFiltered && samplesOnly && (
          <StartNewPanel
            variant="compact"
            workspaceId={workspaceId}
            onCreate={(payload) => createDocumentMutation.mutate(payload)}
            onBrowseTemplates={() => setTemplatePickerOpen(true)}
          />
        )}
      {showRecents && workspaceId && (
        <WorkspaceRecents workspaceId={workspaceId} onOpen={openDocument} />
      )}
      {search.active && searchState && (
        <SearchScopeBar
          folderName={currentFolderName}
          scope={searchState.scope}
          onScopeChange={searchState.onScopeChange}
          status={searchStatus}
        />
      )}
      {showGrid ? (
        <div
          className={`transition-opacity ${
            search.active && search.refreshing && !search.pending
              ? "opacity-70"
              : ""
          }`}
          aria-busy={search.active && search.refreshing}
        >
          <DocumentGrid
            rows={table.getRowModel().rows}
            actions={rowActionsMeta}
            density={density}
            anySelected={selectedCount > 0}
            dragOverFolderId={dragOverFolderId}
            interactions={rowInteractions}
          />
        </div>
      ) : (
      <div
        className={`@container rounded-md border transition-opacity ${
          search.active && search.refreshing && !search.pending
            ? "opacity-70"
            : ""
        }`}
        aria-busy={search.active && search.refreshing}
      >
        <Table>
          {/*
            No header over an empty body: sort buttons and a "Select all on
            this page" box with nothing under them are controls that do
            nothing. The empty state's one cell spans every column, so the
            column widths have nothing to hold still while it shows.
          */}
          {table.getRowModel().rows.length > 0 && (
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const sorted = header.column.getIsSorted();
                  return (
                    <TableHead
                      key={header.id}
                      className={COLUMN_CLASS[header.column.id]}
                      aria-sort={
                        !header.column.getCanSort()
                          ? undefined
                          : sorted === "asc"
                            ? "ascending"
                            : sorted === "desc"
                              ? "descending"
                              : "none"
                      }
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          )}
          <TableBody>
            {table.getRowModel().rows?.length ? (
              table.getRowModel().rows.map((row) => {
                const r = row.original;
                const isFolder = r.kind === "folder";
                return (
                  <InteractiveTableRow
                    key={row.id}
                    data-state={row.getIsSelected() && "selected"}
                    className={`cursor-pointer hover:bg-muted ${
                      isFolder && dragOverFolderId === r.item.id
                        ? "ring-2 ring-primary ring-inset"
                        : ""
                    }`}
                    interactions={rowInteractions(row)}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={COLUMN_CLASS[cell.column.id]}
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </TableCell>
                    ))}
                  </InteractiveTableRow>
                );
              })
            ) : (
              <TableRow>
                {/* Visible columns, not `columns.length`: the sort-only
                    `kind` column never renders a cell. */}
                <TableCell
                  colSpan={table.getVisibleLeafColumns().length}
                  className="h-48"
                >
                  {search.active && search.pending ? (
                    <p className="text-center text-sm text-muted-foreground">
                      {t.search.searching}
                    </p>
                  ) : search.active && search.error ? (
                    <ListEmptyState
                      icon={SearchX}
                      title={t.empty.searchFailed}
                      hint={t.empty.searchFailedHint}
                      action={
                        <Button size="sm" variant="outline" onClick={search.retry}>
                          {t.empty.tryAgain}
                        </Button>
                      }
                    />
                  ) : searchScopedToFolder ? (
                    <ListEmptyState
                      icon={SearchX}
                      title={t.empty.noResultsInFolder(currentFolderName ?? "")}
                      hint={t.empty.noResultsInFolderHint}
                      action={
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => searchState?.onScopeChange("all")}
                        >
                          {t.empty.searchEverywhere}
                        </Button>
                      }
                    />
                  ) : search.active ? (
                    <ListEmptyState
                      icon={SearchX}
                      title={t.empty.noMatch(search.shownQuery)}
                      hint={
                        typeFilters.size > 0
                          ? t.empty.clearTypeHint
                          : t.empty.spellingHint
                      }
                      action={
                        <Button size="sm" variant="outline" onClick={clearFilters}>
                          {typeFilters.size > 0
                            ? t.filter.clearFilters
                            : t.empty.clearSearch}
                        </Button>
                      }
                    />
                  ) : isFiltered ? (
                    <ListEmptyState
                      icon={SearchX}
                      title={t.empty.noFilterMatch}
                      hint={t.empty.noFilterMatchHint}
                      action={
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={clearFilters}
                        >
                          {t.filter.clearFilters}
                        </Button>
                      }
                    />
                  ) : folderId ? (
                    <ListEmptyState
                      icon={FileText}
                      title={t.empty.folderEmpty}
                      hint={t.empty.folderEmptyHint}
                      action={
                        <EmptyStateNewMenu
                          workspaceId={workspaceId}
                          onCreate={(payload) => createDocumentMutation.mutate(payload)}
                          onNewFromTemplate={() => setTemplatePickerOpen(true)}
                          onImport={handleImportPick}
                          onImportMiro={() => setMiroImportOpen(true)}
                        />
                      }
                    />
                  ) : (
                    // The root's empty state is the first-run "Start a new…"
                    // panel (docs/design/onboarding.md section 3). It covers
                    // creating, so beneath it is only the import its copy
                    // promises, not a second New under the toolbar's.
                    <>
                      <StartNewPanel
                        variant="empty"
                        workspaceId={workspaceId}
                        onCreate={(payload) =>
                          createDocumentMutation.mutate(payload)
                        }
                        onBrowseTemplates={() => setTemplatePickerOpen(true)}
                      />
                      <div className="px-2 pb-4">
                        <EmptyStateImportButton onImport={handleImportPick} />
                      </div>
                    </>
                  )}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      )}
      {pageCount > 1 && (
      <nav
        aria-label={t.pages}
        className="flex items-center justify-end gap-2 py-4"
      >
        <p className="mr-auto text-sm text-muted-foreground tabular-nums">
          {t.pageRange(pageStart + 1, pageEnd, matchedCount)}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => goToPage(() => table.previousPage())}
          disabled={!table.getCanPreviousPage()}
        >
          {t.previous}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => goToPage(() => table.nextPage())}
          disabled={!table.getCanNextPage()}
        >
          {t.next}
        </Button>
      </nav>
      )}

      <Dialog
        open={renamingDoc !== null}
        onOpenChange={(open) => {
          if (!open) setRenamingDoc(null);
        }}
      >
        <DialogContent
          phone="sheet"
          className="sm:max-w-md"
          aria-describedby={undefined}
        >
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (!renamingDoc) return;
              const formData = new FormData(e.target as HTMLFormElement);
              const title = formData.get("title") as string;
              if (title.trim()) {
                renameDocumentMutation.mutate({
                  id: renamingDoc.id,
                  title: title.trim(),
                });
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{t.dialogs.renameDocument}</DialogTitle>
            </DialogHeader>
            <div className="grid gap-4 py-2">
              <div className="grid gap-2">
                <Label htmlFor="rename-title">{t.dialogs.title}</Label>
                <Input
                  id="rename-title"
                  name="title"
                  defaultValue={renamingDoc?.title ?? ""}
                  key={renamingDoc?.id}
                  autoFocus
                  enterKeyHint="done"
                  // Renaming usually replaces the name; select it so typing does.
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRenamingDoc(null)}
              >
                {t.dialogs.cancel}
              </Button>
              <Button type="submit" disabled={renameDocumentMutation.isPending}>
                {t.dialogs.rename}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={moving !== null}
        onOpenChange={(open) => {
          if (!open) {
            setMoving(null);
            setTargetWorkspaceId("");
            setTargetFolderId(null);
          }
        }}
      >
        <DialogContent phone="sheet" className="sm:max-w-md">
          {/* pr-6 keeps a long title out from under the close button. */}
          <DialogHeader className="pr-6">
            <DialogTitle className="[overflow-wrap:anywhere]">
              {t.dialogs.moveTitle(moving?.title ?? "")}
            </DialogTitle>
            <DialogDescription>
              {t.dialogs.moveDescription}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="move-workspace">{t.dialogs.workspace}</Label>
              <Select
                value={targetWorkspaceId}
                onValueChange={(v) => {
                  setTargetWorkspaceId(v);
                  setTargetFolderId(null);
                }}
              >
                <SelectTrigger id="move-workspace">
                  <SelectValue placeholder={t.dialogs.selectWorkspace} />
                </SelectTrigger>
                <SelectContent>
                  {workspaces.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="move-folder">{t.dialogs.folder}</Label>
              <Select
                value={targetFolderId ?? "__root__"}
                onValueChange={(v) =>
                  setTargetFolderId(v === "__root__" ? null : v)
                }
              >
                <SelectTrigger id="move-folder">
                  <SelectValue placeholder={t.home} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__root__">{t.home}</SelectItem>
                  {moveTargetFolders.map((f) => {
                    const depth = folderPath(moveTargetFolders, f.id).length - 1;
                    return (
                      <SelectItem key={f.id} value={f.id}>
                        {"  ".repeat(depth) + f.name}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
            {/* Always mounted, so a screen reader hears the note appear; out of
                flow while empty, so it takes no gap. */}
            <p
              role="status"
              className="text-sm text-muted-foreground empty:absolute"
            >
              {moving &&
              targetWorkspaceId &&
              targetWorkspaceId !== moving.workspaceId
                ? moving.folderIds.length > 0
                  ? t.dialogs.moveFolderAccessNote
                  : t.dialogs.moveAccessNote
                : null}
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setMoving(null);
                setTargetWorkspaceId("");
                setTargetFolderId(null);
              }}
            >
              {t.dialogs.cancel}
            </Button>
            <Button
              disabled={!targetWorkspaceId || moveItemsMutation.isPending}
              onClick={() => {
                if (moving && targetWorkspaceId) {
                  moveItemsMutation.mutate({
                    docIds: moving.docIds,
                    folderIds: moving.folderIds,
                    workspaceId: targetWorkspaceId,
                    folderId: targetFolderId,
                  });
                }
              }}
            >
              {t.dialogs.move}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader className="pr-6">
            <DialogTitle className="[overflow-wrap:anywhere]">
              {deleting &&
              deleting.docIds.length + deleting.folderIds.length > 1
                ? t.dialogs.deleteMany(
                    deleting.docIds.length + deleting.folderIds.length,
                  )
                : t.dialogs.deleteOne(deleting?.title ?? "")}
            </DialogTitle>
            {/* Only a selection with a folder reaches this dialog: documents
                alone go straight to the Trash with an undo toast. */}
            <DialogDescription>
              {deleting && deleting.docIds.length > 0
                ? deleting.folderIds.length > 1
                  ? t.dialogs.foldersDeletedWithDocs
                  : t.dialogs.folderDeletedWithDocs
                : deleting && deleting.folderIds.length > 1
                  ? t.dialogs.foldersDeleted
                  : t.dialogs.folderDeleted}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleting(null)}
            >
              {t.dialogs.cancel}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteItemsMutation.isPending}
              onClick={() => {
                if (deleting) {
                  deleteItemsMutation.mutate({
                    docIds: deleting.docIds,
                    folderIds: deleting.folderIds,
                  });
                }
              }}
            >
              {t.dialogs.delete}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={creatingFolder}
        onOpenChange={(open) => {
          if (!open) {
            setCreatingFolder(false);
            setNewFolderName("");
          }
        }}
      >
        <DialogContent
          phone="sheet"
          className="sm:max-w-md"
          aria-describedby={undefined}
        >
          {/* A form, not an Enter handler on the input: the browser holds
              the submit while an IME is composing (the Enter that commits a
              Korean syllable is not a create), and the disabled submit
              button blocks a second Enter while the first is in flight. */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = newFolderName.trim();
              if (name && !createFolderMutation.isPending) {
                createFolderMutation.mutate(name);
              }
            }}
          >
          <DialogHeader>
            <DialogTitle>{t.dialogs.newFolder}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label htmlFor="new-folder-name">{t.dialogs.name}</Label>
            <Input
              id="new-folder-name"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder={t.dialogs.untitledFolder}
              autoFocus
              enterKeyHint="done"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCreatingFolder(false);
                setNewFolderName("");
              }}
            >
              {t.dialogs.cancel}
            </Button>
            <Button
              type="submit"
              disabled={!newFolderName.trim() || createFolderMutation.isPending}
            >
              {t.dialogs.create}
            </Button>
          </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={renamingFolder !== null}
        onOpenChange={(open) => {
          if (!open) setRenamingFolder(null);
        }}
      >
        <DialogContent
          phone="sheet"
          className="sm:max-w-md"
          aria-describedby={undefined}
        >
          {/* A form for the same reasons as New folder's. */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = renamingFolder?.name.trim();
              if (renamingFolder && name && !renameFolderMutation.isPending) {
                renameFolderMutation.mutate({ id: renamingFolder.id, name });
              }
            }}
          >
          <DialogHeader>
            <DialogTitle>{t.dialogs.renameFolder}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label htmlFor="rename-folder-name">{t.dialogs.name}</Label>
            <Input
              id="rename-folder-name"
              value={renamingFolder?.name ?? ""}
              onChange={(e) =>
                setRenamingFolder((p) =>
                  p ? { ...p, name: e.target.value } : p,
                )
              }
              autoFocus
              enterKeyHint="done"
              onFocus={(e) => e.currentTarget.select()}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRenamingFolder(null)}
            >
              {t.dialogs.cancel}
            </Button>
            <Button
              type="submit"
              disabled={
                !renamingFolder?.name.trim() || renameFolderMutation.isPending
              }
            >
              {t.dialogs.rename}
            </Button>
          </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <MiroImportDialog
        open={miroImportOpen}
        onOpenChange={setMiroImportOpen}
        workspaceId={workspaceId}
        folderId={folderId}
      />
      {workspaceId && (
        <NewFromTemplateDialog
          open={templatePickerOpen}
          onOpenChange={setTemplatePickerOpen}
          workspaceId={workspaceId}
          folderId={folderId ?? undefined}
        />
      )}
      </div>
      {/* Outside the list's box: the dialog's keys and focus moves bubble
          through React's tree, and the list's keyboard and focus recovery
          must not see them. */}
      <QuickLook
        docs={quickLookDocs}
        index={quickLookIndex === -1 ? null : quickLookIndex}
        onIndexChange={(i) =>
          setQuickLookId(i === null ? null : String(quickLookDocs[i].id))
        }
        onOpen={(doc) => {
          setQuickLookId(null);
          openDocument(doc);
        }}
      />
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 m-2 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary/5">
          <span className="text-lg font-medium text-primary">
            {t.dropToUpload}
          </span>
        </div>
      )}
    </>
  );
}
