import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import type { Row } from "@tanstack/react-table";
import {
  Folder as FolderIcon,
  LayoutGrid,
  List as ListIcon,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { useDateFormat } from "@/lib/date-format-preference";
import type { Document, Folder } from "@/types/documents";
import { DiscussionChip } from "./discussion-chip";
import { DocThumbnail } from "./doc-thumbnail";
import {
  formatFullDateTime,
  formatListDate,
  getDocumentPath,
  lastModified,
} from "./document-list-utils";
import { DocumentPresenceAvatars } from "./document-presence-avatars";
import { DocRowMenu, FolderRowMenu } from "./document-row";
import { rowTitle, type ListRow, type RowActions } from "./document-row-model";
import { HighlightedTitle } from "./document-search";
import { typeMeta } from "./document-type-meta";
import {
  DENSITY_CARD_WIDTH,
  type DocumentsView,
  type GridDensity,
} from "./use-documents-view";
import { ROW_FOCUS_ATTR } from "./use-focus-recovery";
import {
  useRowInteractionProps,
  type RowInteractions,
} from "./use-row-interactions";
import { documentListMessages } from "./document-list.messages";

/**
 * Above `@md` (the list's own box), as many cards of at least the density's
 * width as fit, stretched to fill. A phone is too narrow for a minimum width
 * to mean much, so there the density picks a column count instead — Small
 * three, Medium two, Large one — and the Card size option still does
 * something. Folders, compact already, stay two-up.
 */
const gridClass = (phoneCols: string) =>
  `grid ${phoneCols} gap-3 @md:grid-cols-[repeat(auto-fill,minmax(var(--card),1fr))]`;
const PHONE_COLUMNS: Record<GridDensity, string> = {
  s: "grid-cols-3",
  m: "grid-cols-2",
  l: "grid-cols-1",
};

/**
 * The checkbox over a card's corner. Hidden until the card is hovered or
 * focused, or once anything is selected (a selection is in progress, so
 * every card offers to join it); a touch screen has no hover, so it always
 * shows there.
 */
function CardCheckbox({
  row,
  actions,
  anySelected,
}: {
  row: Row<ListRow>;
  actions: RowActions;
  anySelected: boolean;
}) {
  return (
    <Checkbox
      className={`bg-background after:absolute after:-inset-2 pointer-coarse:after:-inset-3.5 ${
        anySelected
          ? ""
          : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100"
      }`}
      checked={row.getIsSelected()}
      onCheckedChange={(v) => row.toggleSelected(!!v)}
      onClick={(e) => actions.selectClick(row.id, e)}
      aria-label={documentListMessages().select(rowTitle(row.original))}
    />
  );
}

function FolderCard({
  row,
  folder,
  actions,
  anySelected,
  dropTarget,
  interactions,
}: {
  row: Row<ListRow>;
  folder: Folder;
  actions: RowActions;
  anySelected: boolean;
  dropTarget: boolean;
  interactions: RowInteractions;
}) {
  const props = useRowInteractionProps(interactions);
  return (
    <div
      role="group"
      aria-label={folder.name}
      data-state={row.getIsSelected() ? "selected" : undefined}
      className={`group flex h-12 cursor-pointer items-center gap-2 rounded-md border bg-card pr-1 pl-3 hover:bg-muted focus-within:border-ring data-[state=selected]:bg-muted ${
        dropTarget ? "ring-2 ring-primary ring-inset" : ""
      }`}
      {...props}
    >
      <CardCheckbox row={row} actions={actions} anySelected={anySelected} />
      <FolderIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
      <button
        type="button"
        {...{ [ROW_FOCUS_ATTR]: "" }}
        className="focus-ring min-w-0 flex-1 truncate rounded-xs text-left text-sm"
        title={folder.name}
        onClick={() => actions.openFolder(folder.id)}
      >
        <HighlightedTitle title={folder.name} query={actions.shownQuery} />
      </button>
      <FolderRowMenu folder={folder} actions={actions} />
    </div>
  );
}

function DocCard({
  row,
  doc,
  actions,
  anySelected,
  interactions,
}: {
  row: Row<ListRow>;
  doc: Document;
  actions: RowActions;
  anySelected: boolean;
  interactions: RowInteractions;
}) {
  const format = useDateFormat();
  const { Icon, color } = typeMeta(doc.type);
  const modified = lastModified(doc);
  const props = useRowInteractionProps(interactions);
  return (
    <div
      role="group"
      aria-label={doc.title}
      data-state={row.getIsSelected() ? "selected" : undefined}
      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-md border bg-card hover:bg-muted focus-within:border-ring data-[state=selected]:bg-muted"
      {...props}
    >
      <div className="relative">
        <DocThumbnail
          doc={doc}
          size="lg"
          className="aspect-[16/10] w-full border-b"
        />
        <div className="absolute top-2 left-2 flex">
          <CardCheckbox row={row} actions={actions} anySelected={anySelected} />
        </div>
      </div>
      <div className="flex min-w-0 items-start gap-2 py-2 pr-1 pl-3">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Link
            to={getDocumentPath(doc)}
            // The card is the drag source; a draggable link would start a
            // URL drag of its own instead of the document drag.
            draggable={false}
            {...{ [ROW_FOCUS_ATTR]: "" }}
            className="focus-ring min-w-0 truncate rounded-xs text-sm font-medium"
            title={doc.title}
          >
            <HighlightedTitle title={doc.title} query={actions.shownQuery} />
          </Link>
          <span
            className="truncate text-xs text-muted-foreground tabular-nums"
            title={formatFullDateTime(modified)}
          >
            {formatListDate(modified, format)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <DocumentPresenceAvatars editors={doc.editors} />
          <DiscussionChip
            doc={doc}
            signal={actions.discussed.get(String(doc.id))}
          />
          <DocRowMenu doc={doc} actions={actions} />
        </div>
      </div>
    </div>
  );
}

/**
 * The documents list as cards: folders as a compact strip on top, then a
 * card per document with its large preview. It draws the table's own page of
 * rows, so selection, sorting, filtering, paging and the keyboard model
 * (`ROW_FOCUS_ATTR`, one per card in row order) are the list's, unchanged.
 */
export function DocumentGrid({
  rows,
  actions,
  density,
  anySelected,
  dragOverFolderId,
  interactions,
}: {
  rows: Array<Row<ListRow>>;
  actions: RowActions;
  density: GridDensity;
  anySelected: boolean;
  dragOverFolderId: string | null;
  interactions: (row: Row<ListRow>) => RowInteractions;
}) {
  const folderRows = rows.filter((r) => r.original.kind === "folder");
  const docRows = rows.filter((r) => r.original.kind === "doc");
  const style = { "--card": DENSITY_CARD_WIDTH[density] } as CSSProperties;
  return (
    <div className="@container flex flex-col gap-4" style={style}>
      {folderRows.length > 0 && (
        <ul
          aria-label={documentListMessages().grid.folders}
          className={gridClass("grid-cols-2")}
        >
          {folderRows.map((row) => {
            const r = row.original;
            if (r.kind !== "folder") return null;
            return (
              <li key={row.id}>
                <FolderCard
                  row={row}
                  folder={r.item}
                  actions={actions}
                  anySelected={anySelected}
                  dropTarget={dragOverFolderId === r.item.id}
                  interactions={interactions(row)}
                />
              </li>
            );
          })}
        </ul>
      )}
      {docRows.length > 0 && (
        <ul
          aria-label={documentListMessages().grid.documents}
          className={gridClass(PHONE_COLUMNS[density])}
        >
          {docRows.map((row) => {
            const r = row.original;
            if (r.kind !== "doc") return null;
            return (
              <li key={row.id}>
                <DocCard
                  row={row}
                  doc={r.item}
                  actions={actions}
                  anySelected={anySelected}
                  interactions={interactions(row)}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The sorts a grid offers, by table column id; a grid has no header row. */
const GRID_SORTS: ReadonlyArray<string> = [
  "updatedAt",
  "createdAt",
  "title",
  "owner",
];

const DENSITIES: ReadonlyArray<GridDensity> = ["s", "m", "l"];

/**
 * The toolbar's List/Grid switch, and in grid mode the options the table's
 * header would otherwise carry (sort) plus the card size. Two pressed-state
 * buttons rather than a single-key shortcut: the list's keyboard model
 * already owns the bare keys on a row.
 */
export function ViewControls({
  view,
  onViewChange,
  density,
  onDensityChange,
  sort,
  onSortChange,
}: {
  view: DocumentsView;
  onViewChange: (view: DocumentsView) => void;
  density: GridDensity;
  onDensityChange: (density: GridDensity) => void;
  /** The user's sort, or null for the server's order (search relevance). */
  sort: { id: string; desc: boolean } | null;
  onSortChange: (sort: { id: string; desc: boolean }) => void;
}) {
  const t = documentListMessages().grid;
  return (
    <div className="flex items-center gap-1">
      {/* Pinned to the row's control height (36px, 44px on touch) with the
          buttons filling it: sized by its buttons, the border and inset
          made it 6px taller than the search field and Type beside it, so
          the toolbar changed height against the selection bar, and the
          list jumped when a checkbox was ticked. */}
      <div className="flex h-9 items-stretch rounded-md border p-0.5 pointer-coarse:h-11">
        <Button
          type="button"
          variant={view === "list" ? "secondary" : "ghost"}
          size="icon"
          className="h-full w-8 pointer-coarse:min-h-0 pointer-coarse:w-10 pointer-coarse:min-w-0"
          aria-label={t.listView}
          aria-pressed={view === "list"}
          onClick={() => onViewChange("list")}
        >
          <ListIcon className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant={view === "grid" ? "secondary" : "ghost"}
          size="icon"
          className="h-full w-8 pointer-coarse:min-h-0 pointer-coarse:w-10 pointer-coarse:min-w-0"
          aria-label={t.gridView}
          aria-pressed={view === "grid"}
          onClick={() => onViewChange("grid")}
        >
          <LayoutGrid className="h-4 w-4" />
        </Button>
      </div>
      {view === "grid" && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t.viewOptions}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              {t.sortBy}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={sort?.id ?? ""}
              onValueChange={(id) =>
                // Dates newest first, names A to Z, as a header's first
                // click would not guess for you.
                onSortChange({
                  id,
                  desc: id === "updatedAt" || id === "createdAt",
                })
              }
            >
              {GRID_SORTS.map((id) => (
                <DropdownMenuRadioItem key={id} value={id}>
                  {t.sorts[id]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            {sort && (
              <DropdownMenuRadioGroup
                value={sort.desc ? "desc" : "asc"}
                onValueChange={(dir) =>
                  onSortChange({ id: sort.id, desc: dir === "desc" })
                }
              >
                <DropdownMenuSeparator />
                <DropdownMenuRadioItem value="asc">
                  {t.ascending}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="desc">
                  {t.descending}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              {t.cardSize}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={density}
              onValueChange={(d) => onDensityChange(d as GridDensity)}
            >
              {DENSITIES.map((id) => (
                <DropdownMenuRadioItem key={id} value={id}>
                  {t.densities[id]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
