---
title: docs-tables
target-version: 0.3.1
---

# Docs Tables

## Summary

Tables in Wafflebase Docs. A table is a single `Block` whose children are
a tree of `row → cell → block → inline → text` nodes in Yorkie. Each cell
is a **`Block[]` container** — paragraphs, lists, headings, even nested
tables — addressed by `blockId` like any other block. Cell-level
concurrent editing is granular: independent cells merge cleanly; same-cell
text is LWW at the cell node; structural ops (row/col insert/delete)
compose with text ops.

This doc is the umbrella reference for the table subsystem. UI affordances,
resize, copy-paste, row-splitting across pages, and nested-table specifics
each have their own dedicated doc — see the cluster index below.

### Goals

- Represent tables as a Block whose tree expresses `row → cell → block →
  inline`, persisted as Yorkie Tree nodes.
- Cells are `Block[]` containers; cell-internal blocks are first-class
  blocks indistinguishable from top-level blocks for editing purposes.
- Cell merge (colSpan/rowSpan), cell styling (background, borders,
  vertical align, padding), and proportional column widths.
- Granular Yorkie ops for row/column insert/delete and per-cell updates
  so concurrent edits don't collide on the whole table.
- Reuse the existing inline formatting engine and layout pipeline.
- Integrate with pagination (row-level page splitting; see
  [docs-table-row-splitting.md](tables/docs-table-row-splitting.md)).

### Non-Goals

- Cell-level images — deferred.
- Yorkie-native undo/redo — snapshot-based undo is reused (separate
  project).
- Horizontal rules inside cells.
- True character-level merge within a single cell — same-cell concurrent
  text edits remain LWW at the cell node; targeting
  `[tIdx, row, col, blockIdx, inlineIdx]` is deferred as a rare scenario
  with disproportionate complexity.
- Table of contents auto-generation from table content.
- CSV/spreadsheet import into tables.

## Table Cluster Index

| Doc | What it covers |
|---|---|
| **`docs-tables.md`** (this doc) | Data model, CRDT structure, cursor/navigation, layout, granular store ops, pagination basics, frontend UI (grid picker, context menu, IME cell routing) |
| [`tables/docs-table-resize.md`](tables/docs-table-resize.md) | Column/row border drag handles, guideline rendering |
| [`tables/docs-table-copy-paste.md`](tables/docs-table-copy-paste.md) | Cell-range clipboard, whole-table block, external HTML table paste |
| [`tables/docs-table-row-splitting.md`](tables/docs-table-row-splitting.md) | Split tall table rows across pages; recursive nested-table support |
| [`tables/docs-nested-tables.md`](tables/docs-nested-tables.md) | Tables inside cells; recursive `BlockParentMap`; CRDT path resolution |

## Data Model

### Type Extensions

```typescript
// Extend BlockType
type BlockType = ... | 'table';

// Extend Block
interface Block {
  // ... existing fields
  tableData?: TableData;
}
```

### Table Types

```typescript
interface TableData {
  rows: TableRow[];
  columnWidths: number[];              // Shares of the text width; sum = 1.0 unless imported from DOCX/HWP
  rowHeights?: (number | undefined)[]; // Optional per-row pixel heights (row resize)
  keepTogether?: boolean;              // Never split across pages when it fits one
  anchorHeight?: number;               // Hangs on a line this high (px), into the bottom margin (HWP imports only)
  cellLayout?: 'hwp' | 'word';         // Whose rules size the cells (imports only)
}

interface TableRow {
  cells: TableCell[];
  cantSplit?: boolean;                 // Never split this row when it fits one page
  repeatHeader?: boolean;              // Shown again on every page the table continues on
  exactHeight?: boolean;               // Its stored height is its height, not the least
}

interface TableCell {
  blocks: Block[];             // Mini-document: paragraphs, lists, headings, nested tables
  style: CellStyle;
  colSpan?: number;            // Default 1; 0 marks a covered cell
  rowSpan?: number;            // Default 1
}

interface CellStyle {
  backgroundColor?: string;
  borderTop?: BorderStyle;
  borderBottom?: BorderStyle;
  borderLeft?: BorderStyle;
  borderRight?: BorderStyle;
  borderDiagonalDown?: BorderStyle; // Top left to bottom right
  borderDiagonalUp?: BorderStyle;   // Bottom left to top right
  verticalAlign?: 'top' | 'middle' | 'bottom';  // Default 'top'
  padding?: number;            // Default 4 px
  paddingY?: number;           // Top and bottom; absent = `padding`
}

interface BorderStyle {
  width: number;               // px, default 1
  color: string;               // Default '#000000'
  style: 'solid' | 'dotted' | 'dashed' | 'double' | 'none'; // Default 'solid'
}
```

**Border kinds.** `dotted` and `dashed` draw one line with a dash pattern
from `borderDashPattern` (segments scale with `width`, floored at 1 px so a
hairline still reads as dots); `double` draws two parallel lines of `width`
each with a `max(width, 1)` gap (`borderStrokeOffsets`). The canvas
`drawBorder` and the PDF `drawEdge` share both helpers. Borders never
affect layout. Readers that meet an unknown kind (`parseBorderStyle`, the
clipboard sanitizer) degrade it to `solid`, so a value from a newer client
still renders. DOCX maps `w:val` both ways (`single`/`dotted`/`dashed`/
`double`/`nil`; dash variants import as `dashed`, thin-thick stacks as
`double`) and the exporter writes explicit edges as `<w:tcBorders>`.

In a `cellLayout: 'hwp'` table the canvas draws borders as whole device pixels,
at least one, and ends fills on pixel boundaries (`view/device-pixels.ts`), as
PDF viewers do. Hangul's usual line is 0.12 mm, 0.45 px: antialiased over two
rows of pixels, a black one looked pale gray. The clips of the page body and of
a split row grow to the pixels of a line on their edge. Other tables keep plain
strokes. Both cells at a shared edge draw their line, as in Hangul's own PDFs.

**Diagonals.** `borderDiagonalDown` and `borderDiagonalUp` cross a cell out,
as Korean forms do with cells that stay empty. They are optional and absent
means no line (an absent edge is drawn). Both painters take them from
`cellDiagonals`, clipped to the cell's box: the whole of a merged cell, and
on each page the part of a split cell that is there, corner to corner, since
its edges close there too. They come from imports only (HWP, HWPX, DOCX
`w:tl2br`/`w:tr2bl`) and go back out; the editor has no control for them.

### Key Decisions

- **Block[] cells.** Cells are mini-documents. Cell-internal blocks are
  ordinary `Block` instances addressed by `blockId`. There is no
  `cellAddress` on `DocPosition`; the editing pipeline does not branch on
  "inside cell" vs "top-level".
- **Proportional column widths.** `columnWidths` stores ratios (e.g.,
  `[0.3, 0.7]`). Pixel widths are computed at layout time as
  `ratio × contentWidth`, so tables scale with page width and orientation.
  They add up to 1 except in a table imported from DOCX or HWP, which keeps its
  width and, as the table block's `marginLeft`, its place. That indent is part
  of `columnXOffsets`; adding, removing and resizing columns keep the sum. A
  reflowed document lays every table out as wide as the column.
- **Independent cell borders.** Each cell has 4 sides. Adjacent shared
  edges pick the thicker/darker border (CSS `border-collapse`).
- **Merged cell representation.** The top-left cell of a merged region
  carries `colSpan` / `rowSpan` > 1. Cells covered by the merge are
  marked with `colSpan: 0` and `blocks: []`. The renderer skips them.

## Yorkie Tree Structure

Tables are stored as a Yorkie Tree subtree, not a JSON-stringified
attribute. This is what enables granular merge.

```text
doc (root)
├─ block(type=paragraph)
│   └─ inline → text("normal paragraph")
├─ block(type=table, cols="0.333,0.334,0.333")
│   ├─ row
│   │   ├─ cell(backgroundColor="#fff2cc" verticalAlign="top" padding="4"
│   │   │       colSpan="1" rowSpan="1")
│   │   │   └─ block(type=paragraph)
│   │   │       └─ inline → text("cell A")
│   │   └─ cell(...)
│   │       ├─ block(type=paragraph)
│   │       │   └─ inline → text("cell B paragraph 1")
│   │       └─ block(type=list-item, listKind=unordered)
│   │           └─ inline → text("list item")
│   └─ row
│       ├─ cell(...) → block(paragraph) → inline → text
│       └─ cell(...) → block(paragraph) → inline → text
└─ block(type=paragraph)
    └─ inline → text("below table")
```

**New element node types:** `row` and `cell`.

**Table-level attributes** (on the `block` node):
- `cols` — comma-separated proportional widths (`"0.5,0.5"`).
- `rowHeights` — comma-separated pixel heights, empty for auto.
- `keepTogether` — `"true"` when set; absent otherwise.
- `anchorHeight` — pixels; absent otherwise.
- `cellLayout` — `"hwp"` or `"word"` when set; absent otherwise.

**Row-level attributes** (on each `row` node):
- `cantSplit`, `repeatHeader`, `exactHeight` — `"true"` when set; absent
  otherwise. `TABLE_ROW_FLAGS` (`model/crdt-attrs.ts`) lists them for every
  reader and writer.

**Cell-level attributes** (on each `cell` node, individually for LWW):
- `backgroundColor` — CSS color string.
- `verticalAlign` — `"top" | "middle" | "bottom"`.
- `padding` — pixel value as string.
- `paddingY` — pixel value as string; when absent, `padding` applies to
  the top and bottom too.
- `colSpan` — span count as string (default `"1"`).
- `rowSpan` — span count as string (default `"1"`).
- `borderTop`, `borderBottom`, `borderLeft`, `borderRight`,
  `borderDiagonalDown`, `borderDiagonalUp` — encoded as
  `"width,style,color"` (e.g., `"1,solid,#000000"`).

**Cell children:** standard `block → inline → text` hierarchy, identical
to top-level document blocks.

**Clearing a cell attribute.** An attribute that is *absent* means "unset"
— there is no empty-string form of a cell style. Clearing one (the "No
fill" reset of issue #728) therefore has to *remove* the attribute from
the `cell` node: `styleByPath` only merges, so writing the cleared style
would silently leave the previous value behind, and storing `""` instead
would put a value the paint and export paths must each special-case into
the CRDT.

Removal is node-scoped, which needs care. `removeStyleByPath(cellPath,
cellPath+1, …)` reads as "this cell" but spans the cell's whole subtree,
and Yorkie removes the attribute from every element node in the range —
that would strip `backgroundColor` from the text highlight of every inline
in the cell and from every nested-table cell as well. Yorkie has no
single-node removal, so `removeNodeStyle` (`yorkie-doc-store.ts`) converts
the path to an index and removes over `[idx, idx + 1)`, the range covering
the node's opening tag alone: the first child starts exactly at `idx + 1`, a
zero-width overlap the range walk excludes. It is not cell-specific — the
same helper backs the block-level stale-attribute removal in `setBlockType`,
which on a table block would otherwise strip `listKind`/`listLevel`/
`headingLevel` from every block nested in its cells — but `applyCellStyle`
and `applyCellSpan` are the cell-level call sites.

### Concurrent Editing Behavior

| Scenario | Outcome |
|---|---|
| Different cells edited simultaneously | Independent node edits — **merged** |
| Same cell text edited simultaneously | LWW on cell node — last writer wins within cell |
| Cell styles changed simultaneously | Per-attribute LWW — **property-level merge** |
| Rows/columns added simultaneously | Tree structure edit — **merged** |
| Cell style + different cell text | Independent nodes — **both preserved** |
| Row inserted + cell edited | Independent tree ops — **both preserved** |
| Column width + cell edit | Table attrs vs cell node — **both preserved** |

## Cursor & Navigation

`DocPosition` is uniformly `{ blockId, offset }` — there is **no
`cellAddress` field**. Cell-internal blocks are referenced by `blockId`
like any other block.

### Block → Cell Reverse Lookup

Cell-internal blocks need to know which table/cell they belong to for
navigation (Tab between cells, Enter at cell boundary, Arrow exit from
table). A reverse-lookup map is built during layout:

```typescript
interface BlockCellInfo {
  tableBlockId: string;
  rowIndex: number;
  colIndex: number;
}

// The reverse-lookup map is a plain Map<string, BlockCellInfo>, held on
// Doc as the private `_blockParentMap` field and exposed via the
// `blockParentMap` getter (set through `setBlockParentMap`). There is no
// exported `BlockParentMap` type alias — "BlockParentMap" is just the
// conceptual name used in code comments and this doc.
```

Built during layout computation by walking the table structure
(recursively, for nested tables — see
[`tables/docs-nested-tables.md`](tables/docs-nested-tables.md)). Cached
on `DocumentLayout` and invalidated when the table block is dirty.

**Usage:** only navigation decisions consult the block-parent map. Normal
text editing uses `blockId` directly.

### Navigation Rules

| Action | Behavior |
|---|---|
| **Tab** | Move to the first block of the next cell. At the last cell, insert a new row. |
| **Shift+Tab** | Move to the last block of the previous cell. |
| **Arrow at block boundary** | If the block is the last/first in the cell, move to the adjacent cell. If the cell is at the table edge, exit the table. |
| **Enter** | Insert a new paragraph block within the cell (not jump to next cell). |
| **Backspace at cell start** | If the cell has multiple blocks, merge with the previous block in the same cell. At the first block of the cell, no-op. |
| **Click outside table** | Exit the table, place cursor in the nearest paragraph. |
| **Cmd+A inside cell** | Select all text in the cell; second Cmd+A selects the entire table. |

### Selection

Drag and arrow selection within a cell uses the existing block-level
machinery — there are no cell-aware branches. Drag across a cell
boundary switches to **cell-range selection** (a blue overlay over the
affected cells). Cell-range delete clears cell content but keeps the
table structure.

### Allowed Cell Content

| Block type | Allowed in cell |
|---|---|
| `paragraph` | Yes |
| `list-item` | Yes |
| `heading` | Yes |
| `table` | **Yes** — recursive at any depth (see [`tables/docs-nested-tables.md`](tables/docs-nested-tables.md)) |
| `horizontal-rule` | No |
| `image` | Deferred |

## Layout & Rendering

### Layout Types

```typescript
interface LayoutTable {
  cells: LayoutTableCell[][];  // [row][col]
  columnXOffsets: number[];
  rowYOffsets: number[];
  rowHeights: number[];
}

interface LayoutTableCell {
  lines: LayoutLine[];         // produced by layoutBlock(cell.blocks[i], cellWidth)
  contentHeight: number;
}
```

### Computation

`computeTableLayout` runs `layoutBlock` on each block in each cell and
stacks the resulting lines vertically. Row height is the max content
height across cells in the row.

`cellLayout: 'hwp'` (set only by the HWP importer) switches these rules to
Hangul's, whose stored row heights are its own layout results:

- A row with a stored height is not raised to `MIN_ROW_HEIGHT` (20 px);
  Hangul forms use spacer rows of 8–10 px. Nor is one without: it is as low as
  its content. Stored heights are applied before merged cells spread their
  excess, as Hangul does.
- A cell's last line keeps only its tallest font size (or inline image):
  Hangul's line is font height plus the gap to the next line, and the
  last line has none. Not the font-relative glyph box: the imported
  multiplier is Hangul's pitch over the font's single line, so below
  ~188 % that box is the whole pitch, gap included. A cell with no blocks
  follows the same rule: its placeholder line is the default font size
  tall, not `defaultLineHeight()` (1.5×), exactly as a cell holding one
  empty default-size paragraph trims. Lines closer than their font is high
  (`lineHeightPt`) overlap, but the last is as high as its text.
- Every text line's baseline sits 0.85 × its tallest font size below the
  line top, Hangul's rule (rhwp `baseline_distance_hwp`), whatever the
  face; line heights are unchanged. The font-relative baseline (`above`
  scaled into the squeezed glyph box) put Noto Sans KR at 140 % ~1.02 em
  down and the trimmed last line at 1.0 em, 3–4 px below Hangul in the
  sample's title cell. A line whose inline image is taller than its text
  keeps the image rule.
- A merged cell runs through its rows as one text, as in a Word table below
  (`LayoutLine.acrossRows`), so step 5c does not grow its rows line by line.
- The space after a cell's last paragraph is left out, like that line's gap. Not
  so after a nested table, where it is the table's outer margin.
  All other paragraph spacing counts.
- A column too narrow for two characters takes one per line; elsewhere a line
  keeps at least two.
- Lines are centred, right-aligned or filled by their ink, without the letter
  spacing after the last character.
- A justified line that ends in a manual break is not stretched. Word stretches
  it, so other tables and the body do.
- A row whose lines all fit on the page, but whose height does not, moves to the
  next page whole, as in Word: only its blank rest would be split off. A
  `keepNext` paragraph before the table goes with it.

`cellLayout: 'word'` (set only by the DOCX importer) makes rows as low as their
content, and counts stored heights before merged cells spread theirs. All other
tables, DOCX ones imported before it included, keep the editor's rules. A Word
table also differs in these:

- The line over a row takes room: the text of the whole row starts below the
  widest of its top borders and the bottom borders of the row above
  (`view/word-rows.ts`). It is part of a least row height, not added to it.
- A merged cell runs through its rows as one text (`LayoutLine.acrossRows`);
  no line waits for the top of the next row.
- A row is not split in the blank rest of its least height: when all its lines
  fit but that height does not, it moves to the next page.
- A row whose first paragraph has `keepNext` shares a page with the next row, and
  the last row with what follows the table (`rowsKeptHeight`). A chain is
  followed for 200 rows at most.

### Line placement

`computeCellLineLayouts` (`view/table-geometry.ts`) is the one answer to
where a cell's lines sit: each line's table-logical `runLineY` and the
spanned row that owns it. The Canvas and PDF painters and every geometry
consumer — caret (`resolvePositionPixel`, header/footer caret), selection
rects, click hit-testing, nested-table offsets — call it, so what is
hit-tested is what is painted, under both cell layouts.

- **Top-aligned** cells flow their lines row by row
  (`computeMergedCellLineLayouts`): a line that no longer fits the
  current spanned row starts at the next row's top padding. For a
  single-row cell that is `cellPaddingY(cell) + line.y`.
- **Paragraph spacing** counts in full, as in Word: the space before a
  cell's first paragraph and after its last are part of the row height. A
  block's first line carries `spaceBefore` and its last `spaceAfter`
  (`LayoutLine`), and `cellLinesHeight` adds them up. Only docs hosts set
  them (`namedStyleSpacing`); slides and boards do not. A `cellLayout: 'hwp'`
  table leaves out the space after a cell's last paragraph.
- **Middle- and bottom-aligned** cells are aligned once across the whole
  span (the sum of the spanned row heights); each line is owned by the
  spanned row its top falls in. A painter skips lines whose owner row is
  not on the page it is drawing, so a split span paints each line once.
  The exception is a line that hangs into the next band when the pass that
  owns it had no room to show the rest (a split fragment clipped it, or the
  content area ended; in the PDF, which has no content clip, the paper): the next pass paints it too, so each shows its
  slice. `isLineInBand` decides this for every layer of the line, from how
  far every earlier pass could show it (`tableBandsBefore`).

```typescript
const cellLines: LayoutLine[] = [];
for (const block of cell.blocks) {
  const blockLines = layoutBlock(block, cellWidth);
  cellLines.push(...blockLines);
}
```

### Rendering Order (DocCanvas)

1. Cell backgrounds (per row, per cell).
2. Cell content (block lines + inline runs, the same run renderer used
   by top-level blocks).
3. Cell borders (computed against neighbors for `border-collapse`
   semantics), each cell's diagonals after its edges.
4. Selection overlays (block-level highlight inside cells, cell-range
   blue overlay across cells).

### Pagination

`paginateLayout` (`packages/docs/src/view/pagination.ts`) places a table
row by row. A row that fits goes whole; a row that does not is split
mid-row at a safe line boundary (tall rows, recursive nested-table
support) — see
[`docs/design/docs/tables/docs-table-row-splitting.md`](tables/docs-table-row-splitting.md).

Two optional flags restrain that, both imported rather than authored in
the editor today:

- **`TableData.keepTogether`** — before the first row, if the table is
  not at the top of a page, does not fit in what is left of it, but is no
  taller than an empty page, pagination starts a new page so the whole
  table lands there. A `cellLayout: 'hwp'` table that is taller than a page
  by no more than the bottom margin, and clear of the footer, is not split either (the bottom padding of its last
  row may even leave the paper): Hangul never splits
  it, and our fonts make its rows a few px off. The margin above a
  `cellLayout: 'hwp'` table is part of its line in Hangul: it is kept at the top
  of a page, and counts in these checks. HWP treat-as-char ("글자처럼 취급") and "나누지 않음"
  tables set it. Word has no table-level flag; it keeps a table on one
  page when every row is `w:cantSplit` and every paragraph of every row
  but the last is `w:keepNext`. The DOCX exporter writes exactly that for
  `keepTogether` (empty and vMerge-continuation cell paragraphs included),
  and the importer reads the pattern back — two rows or more, all
  `cantSplit`, direct `w:pPr/w:keepNext` on every paragraph of the rows
  before the last — as `keepTogether` with the rows' `cantSplit` dropped,
  so the round trip is lossless. A table that is merely `cantSplit` on
  every row has no keepNext and stays as it was; a single-row
  `keepTogether` table comes back as one `cantSplit` row (same
  pagination). `keepTogether` plus `cantSplit` on every row comes back as
  `keepTogether` alone, which differs only for a table taller than a page.
  Any other `keepNext` stays on the first paragraph of its cell, where a Word
  table reads it (see `cellLayout` above).
- **`TableRow.cantSplit`** — a row that does not fit but is no taller than
  an empty page moves whole to the next page instead of splitting.
  DOCX `w:trPr/w:cantSplit` sets it (and the DOCX exporter writes it
  back); HWP "셀 단위로 나눔" tables set it on every row.
- **`TableRow.repeatHeader`** (DOCX `w:tblHeader`) — the rows at the start of
  the table that carry it show again at the top of every page the table
  continues on (`LayoutPage.repeatedRows`). They are painted only: `page.lines`
  still holds each row once, and a click on a repeat goes to the row itself
  (`repeatedRowTarget`). A page leaves them out when what comes next would not
  fit below, and a table whose rows are all marked repeats none.
- **`TableRow.exactHeight`** (DOCX `w:hRule="exact"`) — the row is as high as
  `rowHeights` says and never splits. The canvas and the PDF clip what does not
  fit (`cellContentClip`). The caret does not know about the clip and can stand
  below the row. The reflow view, where text wraps more, lets these rows grow.

Anything taller than an empty page falls back to ordinary splitting —
moving it could not make it fit. The flags are per table and per row
because that is where the source formats keep them: HWP's page-break
policy is a table property, Word's `cantSplit` a row property. A
per-table flag alone could not carry Word's rows; per-row flags alone
could not stop a table splitting *between* rows.

### Dirty Block Cache

The existing dirty-block cache skips relayout of unchanged tables. Per-cell
cache is deferred — current granularity is acceptable for typical sizes.

## Frontend UI

### Table Insert

A toolbar grid picker (`TableGridPicker`) lives inside a Radix
`DropdownMenuContent`. The grid starts at 5×5 and expands up to 10×10 as
the pointer nears an edge. Hovering highlights the `(0,0) → hovered`
region and a label shows the dimensions (e.g., `"3 x 4"`); clicking calls
`editor.insertTable(rows, cols)`.

### Cell Operations Context Menu

A Radix `ContextMenu` wraps the editor container. It shows table
operations only when `editor.isInTable()` is true; otherwise it falls
through to the default browser menu. The menu groups:

- **Rows / columns** — insert/delete row, insert/delete column.
- **Cells** — merge cell, split cell (disabled when the target has no
  existing merge), cell background color (shared color palette).
- **Table** — delete table.

### IME in Cells

IME composition (and all text editing) inside a cell uses the ordinary
block-level path — there is no cell-specific routing. Because cells are
mini-documents whose blocks are ordinary `Block` instances addressed by
`blockId` (see Key Decisions: no `cellAddress` on `DocPosition`), the
composition handlers in `text-editor.ts` need no "inside cell" branch.

> Earlier table UI (v0.3.1) routed IME through dedicated
> `insertTextInCell` / `deleteTextInCell` ops keyed on a
> `position.cellAddress`; the later Block[]-cells redesign removed that
> branch. `git log` has the original design.

## Store & Undo

### Granular DocStore Operations

The `Doc` class already knows the exact intent (insert row, change cell
style, etc.). Passing that intent to the store lets `YorkieDocStore` emit
the minimal Yorkie Tree edit, while a diff-based `updateBlock` inside the
store would be fragile for structural changes and wasteful since the
intent was already known.

```typescript
interface DocStore {
  // ... existing methods ...

  insertTableRow(tableBlockId: string, atIndex: number, row: TableRow): void;
  deleteTableRow(tableBlockId: string, rowIndex: number): void;
  insertTableColumn(tableBlockId: string, atIndex: number, cells: TableCell[]): void;
  deleteTableColumn(tableBlockId: string, colIndex: number): void;
  updateTableCell(
    tableBlockId: string, rowIndex: number, colIndex: number, cell: TableCell,
  ): void;
  updateTableAttrs(
    tableBlockId: string,
    attrs: { cols: number[]; rowHeights?: (number | undefined)[] },
  ): void;
}
```

### Yorkie Tree Path Mapping

```text
doc (root)
├─ [0] block(paragraph)
├─ [1] block(table)            ← tableIndex (tIdx)
│   ├─ [0] row
│   │   ├─ [0] cell
│   │   │   └─ [0] block → [0] inline → text
│   │   └─ [1] cell
│   └─ [1] row
│       ├─ [0] cell
│       └─ [1] cell
└─ [2] block(paragraph)
```

| Operation | `editByPath` call |
|---|---|
| Insert row at index 1 | `editByPath([tIdx, 1], [tIdx, 1], rowNode)` |
| Delete row at index 0 | `editByPath([tIdx, 0], [tIdx, 1])` |
| Insert column at index 1 | Per row: `editByPath([tIdx, r, 1], [tIdx, r, 1], cellNode)` |
| Delete column at index 0 | Per row: `editByPath([tIdx, r, 0], [tIdx, r, 1])` |
| Update cell (row 0, col 1) | `editByPath([tIdx, 0, 1], [tIdx, 0, 2], cellNode)` |
| Update table attrs | Whole-block replacement (no attribute-only Yorkie API) |

Column insert/delete iterates all rows within a single `doc.update()`
callback for atomicity.

### Serialization / Deserialization

```typescript
// YorkieDocStore.buildBlockNode — block(type='table') case
if (block.type === 'table' && block.tableData) {
  const attributes: Record<string, string> = {
    id: block.id,
    type: 'table',
    cols: block.tableData.columnWidths.join(','),
  };
  // rowHeights is persisted (empty slot = '', so column-only tables stay compact).
  if (block.tableData.rowHeights && block.tableData.rowHeights.length > 0) {
    attributes.rowHeights = block.tableData.rowHeights
      .map((h) => h ?? '')
      .join(',');
  }
  return {
    type: 'block',
    attributes,
    children: block.tableData.rows.map((row) => ({
      type: 'row',
      attributes: {},
      children: row.cells.map((cell) => ({
        type: 'cell',
        attributes: serializeCellStyle(cell),
        children: cell.blocks.map(buildBlockNode),
      })),
    })),
  };
}

// YorkieDocStore.treeNodeToBlock — table case (sketch)
// Restores columnWidths from `cols` and, when present, rowHeights from the
// `rowHeights` attribute ('' slots deserialize back to undefined).
function treeNodeToBlock(node: TreeNode): Block { /* recursive walk */ }
function treeNodeToRow(node: TreeNode): TableRow { /* filter type==='row' */ }
function treeNodeToCell(node: TreeNode): TableCell {
  return {
    blocks: (node.children ?? [])
      .filter((c) => c.type === 'block')
      .map(treeNodeToBlock),
    style: parseCellStyle(node.attributes ?? {}),
    colSpan: Number(node.attributes?.colSpan ?? 1),
    rowSpan: Number(node.attributes?.rowSpan ?? 1),
  };
}
```

### Undo Strategy

Snapshot-based, unchanged. Remote change reception is unchanged — the
`subscribe` callback sets `dirty = true` and the next `getDocument()`
re-reads the full Tree.

### Cell Merge Rules

- Merge selection: rectangular cell range. The top-left cell of the
  range absorbs `colSpan = w` / `rowSpan = h`; covered cells are marked
  `colSpan: 0` (and `blocks: []`).
- Unmerge: clear `colSpan`/`rowSpan` on the anchor and re-seed each
  covered cell with one empty paragraph.
- Adjacent merged regions may not overlap. Merge over an existing merge
  expands the outer rect; the inner anchor's content is preserved on the
  new outer anchor.

## Risks and Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| Large tables slow down layout | High | Dirty-block cache skips unchanged tables; per-cell cache is a future optimization |
| Cell merge creates inconsistent state | Medium | Validate merge/split operations; covered cells always have `colSpan: 0` |
| Pagination edge case: row taller than page | Low | Default places oversized row on its own page; opt-in splitting lives in [`tables/docs-table-row-splitting.md`](tables/docs-table-row-splitting.md) |
| Cursor navigation across merged cells | Medium | Skip merged cells in Tab/arrow navigation; jump to next visible cell |
| Undo granularity too coarse (whole table snapshot) | Low | Acceptable for Phase 3; cell-level snapshots can be added if needed |
| Yorkie Tree `editByPath` complexity for column operations | Medium | Column ops iterate rows sequentially — atomic within `doc.update()` |
| Performance regression from deeper tree traversal | Low | Cache `BlockParentMap`; existing dirty-block optimization applies |
| Cell blocks with no content (empty cell) | Low | Every cell starts with one empty paragraph block |
| `deleteRow`/`deleteColumn` span adjustment requires multiple store calls | Medium | Span-adjusted cells updated via `updateTableCell()` within the same `Doc` method call |
| `updateTableAttrs` still replaces whole table block | Low | Column-width changes are infrequent and low-conflict |
| Same-cell concurrent text loses one edit (LWW) | Low | True character-level merge within a single cell is deferred as a rare scenario |
