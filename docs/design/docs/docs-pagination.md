---
title: docs-pagination
target-version: 0.3.0
---

# Document Pagination

## Summary

Add word-processor-style pagination to the Canvas-based document editor
(`packages/docs`). The document is divided into discrete pages with configurable
paper size, orientation, and margins. Pages are rendered with Google-Docs-style
visual separation (gray background, shadow, gap between pages). Lines that
overflow a page boundary are pushed to the next page.

This change introduces a **post-processing pagination layer** that sits between
the existing layout engine and the renderer, keeping changes to existing code
minimal.

### Goals

- Add `PageSetup` data model (paper size, orientation, margins) to `Document`.
- Implement `paginateLayout()` that splits a continuous `DocumentLayout` into
  pages at line boundaries.
- Render pages with shadow, gap, and centered alignment on canvas.
- Update coordinate mapping (click → position, position → pixel) for page
  coordinates.
- Preserve existing pageless layout logic; changes to `computeLayout()` are
  limited to accepting `contentWidth` instead of `canvasWidth`.

### Non-Goals

- Page setup UI (modal dialog, side panel) — was deferred to frontend
  integration; it has since shipped, see [Page setup UI](#page-setup-ui).
- Headers, footers, and page numbers — future extension.
- Section breaks — future extension.
- Horizontal scroll for narrow viewports.

## Data Model

### PageSetup

Added to `packages/docs/src/model/types.ts`:

```typescript
interface PageSetup {
  paperSize: PaperSize;
  orientation: 'portrait' | 'landscape';
  margins: PageMargins;
}

interface PageMargins {
  top: number;    // px (96dpi)
  bottom: number;
  left: number;
  right: number;
}

interface PaperSize {
  name: string;
  width: number;  // px at 96dpi
  height: number;
}
```

### Paper Size Presets

All values in CSS pixels (1px = 1/96 inch):

| Name   | Width | Height | Physical        |
|--------|-------|--------|-----------------|
| Letter | 816   | 1056   | 8.5" × 11"     |
| A4     | 794   | 1123   | 210mm × 297mm  |
| Legal  | 816   | 1344   | 8.5" × 14"     |

### Defaults

- Paper size: Letter (816 × 1056 px)
- Orientation: portrait
- Margins: 96px all sides (1 inch)

Matches Google Docs defaults.

### Document Extension

```typescript
interface Document {
  blocks: Block[];
  pageSetup?: PageSetup;  // optional; defaults to DEFAULT_PAGE_SETUP
}
```

When `pageSetup` is undefined, all consumers use `DEFAULT_PAGE_SETUP`. This
avoids a breaking change — existing `Document` construction sites
(`MemDocStore`, `Doc.create()`, tests) continue to work without modification.

### `resolvePageSetup` — the single read path

`resolvePageSetup(setup: PageSetup | undefined): PageSetup` began as plain
defaulting (`setup ?? DEFAULT_PAGE_SETUP`). It is now the **sanitisation
boundary** for stored page geometry, and the one place every consumer goes
through: the editor, the ruler, `MemDocStore`, `YorkieDocStore`, the CLI's
pagination, the DOCX importer, and both exporters (`PdfExporter`,
`DocxExporter`) all read a page setup through it. Callers still pass
`doc.document.pageSetup`; what changed is what comes back.

Given a stored setup it returns a fresh, fully populated `PageSetup` in which:

- a missing `paperSize` / `margins` / `orientation` falls back to
  `DEFAULT_PAGE_SETUP`, field by field rather than whole-object — a stored
  `NaN` width does not drag the margins down with it;
- every paper dimension is finite and `> 0`, every margin finite and `>= 0`;
- the margins leave at least `MIN_CONTENT_PX` (1 px) of content box, measured
  against the *effective* (orientation-rotated) page. A pair that does not is
  scaled down proportionally, so a document whose margins are merely too large
  for its page keeps the ratio its author chose;
- the result is a copy, so document state is never aliased to a caller's
  object.

**It clamps rather than throws, deliberately.** The geometry reaching it is
data this replica did not validate: a collaborator's CRDT write lands in
`document.pageSetup` with no local check at all (and `YorkieDocStore`'s
`Number(undefined)` renders a missing field as `NaN`), and a `.docx` import
stores parsed geometry through `setDocument`. There is no caller to report an
error to on those paths, and a remote peer must not be able to make this
replica's document un-openable — so the read path repairs instead of refusing.

The *deliberate* write path is the opposite: `EditorAPI.setPageSetup` throws a
`RangeError` (`assertUsablePageSetup`), because a caller that can be told it
passed nonsense should be, and silently storing a different page than it asked
for is the kind of repair noticed months later. The two floors are the same
constant, `MIN_CONTENT_PX`, exported from `model/types.ts` for exactly that
reason: `writePageSetup` stores `resolvePageSetup(setup)`, so anything the
assert accepted but the resolver would rescale would be precisely the silent
substitution the throw exists to prevent.

## Pagination Engine

New file: `packages/docs/src/view/pagination.ts`

### Output Types

```typescript
interface PageLine {
  blockIndex: number;   // index into DocumentLayout.blocks
  lineIndex: number;    // index into LayoutBlock.lines
  line: LayoutLine;     // reference to original line
  x: number;            // margins.left (alignment is already in LayoutRun.x)
  y: number;            // y within page (from margins.top)
}

interface LayoutPage {
  pageIndex: number;
  lines: PageLine[];
  width: number;        // full paper width
  height: number;       // full paper height
}

interface PaginatedLayout {
  pages: LayoutPage[];
  pageSetup: PageSetup;
  continuous?: true;    // one endless page, for the reflowed phone view
}
```

### Algorithm: `paginateLayout(layout, pageSetup, { continuous }) → PaginatedLayout`

With `continuous`, everything goes on one page that grows with its content and
page breaks take no room; see [document-zoom.md](../document-zoom.md), "Docs on
a phone". Otherwise:

1. Compute effective dimensions (swap width/height if landscape).
2. Compute content height: `effectiveHeight - margins.top - margins.bottom`.
3. Walk all lines across all blocks sequentially:
   - Apply block `marginTop` before first line of a block (skip if at page top).
   - If `currentY + line.height > contentHeight`, start a new page and reset
     `currentY = 0`. With `BlockStyle.spacingOverflow` only the text of the line
     has to fit, not the space its line height puts below; with
     `hangulWidths` too, the room its paragraph takes at the page end and
     `hideAtPageTop` follow [docs-hwp-import.md](docs-hwp-import.md), "Top and
     bottom of a page". `widowControl`, `keepLines` and `keepNext` move
     this break up so that lines kept together share a page. Only the DOCX
     import sets them; without them a page may end after any line.
   - A block with `pageTop` and `pageBottom` gives the page it starts, or else
     the next one, its margins, up to the next block that has them. Values that
     would leave the text less than a quarter of the page are ignored.
   - Assign `PageLine.y = margins.top + currentY`.
   - Advance `currentY += line.height`.
   - Apply block `marginBottom` after last line of a block.
4. Push final page. Guarantee at least one page even if document is empty.

### Edge Cases

- **Line taller than content area:** place on its own page.
- **Block marginTop at page top:** skip (standard word processor behavior).
- **Block split across pages:** when a block's lines span two pages, suppress
  `marginBottom` on the first page and suppress `marginTop` continuation on
  the second page. Only the first line group of a block gets `marginTop`; only
  the last line group gets `marginBottom`.
- **Empty document:** single empty page.

## Rendering

### Page Visual Style (Google Docs Style)

- Canvas background: `#f0f0f0` (light gray)
- Page background: `#ffffff`
- Page gap: 40px between pages, 40px at top and bottom
- Page shadow: `offset(0, 4)`, blur 8px, `rgba(0, 0, 0, 0.15)`
- Pages horizontally centered: `pageX = Math.max(0, (canvasWidth - paperWidth) / 2)`

### Render Loop

```
for each page:
  pageY = pageIndex * (pageHeight + pageGap) + pageGap - scrollY

  1. Viewport culling: skip if page is entirely off-screen
  2. Draw drop shadow
  3. Draw white page rectangle
  4. Draw selection highlights (only rects belonging to this page)
  5. Draw text: iterate page.lines → runs → fillText
  6. Draw cursor if on this page
```

### Content Area Clipping

Each page's content area is clipped with `ctx.save()` / `ctx.clip()` /
`ctx.restore()` before drawing text and selection highlights. This prevents
descenders, selection rects, and underlines from bleeding into margin areas.
The clip rectangle is `(pageX + margins.left, pageY + margins.top,
contentWidth, contentHeight)`.

### Total Scroll Height and Canvas Sizing

```
totalHeight = pages.length * pageHeight + (pages.length + 1) * pageGap
```

`DocCanvas.resize()` and `packages/docs/src/view/editor.ts` use this `totalHeight` to size the
canvas element, replacing the previous `layout.totalHeight` calculation.
The container's scroll range is set to `totalHeight` so the browser
scrollbar reflects the full paginated document.

### Theme Changes

Remove: `pagePaddingX`, `pagePaddingTop`

Add:

```typescript
pageGap: 40,
pageShadowColor: 'rgba(0, 0, 0, 0.15)',
pageShadowBlur: 8,
pageShadowOffsetX: 0,
pageShadowOffsetY: 4,
canvasBackground: '#f0f0f0',
```

## Coordinate Mapping

The existing `positionToPixel` and `pixelToPosition` in `packages/docs/src/view/layout.ts` are
replaced by new paginated versions. The original functions are removed (not
wrapped) since all rendering is now page-based.

### New Function Signatures

```typescript
// view/pagination.ts

function paginatedPixelToPosition(
  paginatedLayout: PaginatedLayout,
  px: number,   // absolute canvas x
  py: number,   // absolute canvas y (scrollY already added by caller)
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
): DocPosition;

function paginatedPositionToPixel(
  paginatedLayout: PaginatedLayout,
  blockId: string,
  offset: number,
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
): { x: number; y: number; height: number };
```

Both functions take `canvasWidth` to compute `pageX` (horizontal centering).

### pixelToPosition (click → document position)

1. Determine which page was clicked using cumulative page Y offsets.
2. Compute local coordinates within the page.
3. Handle margin/gap clicks:
   - Top margin → first line of page.
   - Bottom margin → last line of page.
   - Left/right margin → line start/end.
   - Page gap → nearest page boundary.
4. For content area clicks, reuse the line-level binary search logic
   (extracted as a shared helper from the existing `pixelToPosition`).

### positionToPixel (document position → cursor pixel)

1. Find the `PageLine` matching `blockId + offset`.
2. Compute absolute Y: `pageIndex * (pageHeight + pageGap) + pageGap + pageLine.y`.
3. Compute absolute X: `pageX + pageLine.x + (inline offset within line)`.

### Callers to Update

- `TextEditor`: mouse handlers call `paginatedPixelToPosition`; cursor
  rendering calls `paginatedPositionToPixel`.
- `Cursor.getPixelPosition()`: delegates to `paginatedPositionToPixel`.
- `Selection.getSelectionRects()`: computes rects in continuous layout space
  (using existing line geometry), then transforms each rect to absolute page
  coordinates via a `toPageCoords(rect, paginatedLayout, canvasWidth)` helper.
  This keeps the multi-line rect logic untouched.

## computeLayout Integration

### Signature Change

```typescript
// before
computeLayout(blocks, ctx, canvasWidth)
// after
computeLayout(blocks, ctx, contentWidth)
```

The caller computes `contentWidth = effectiveWidth - margins.left - margins.right`
and passes it directly. Internal `pagePaddingX` subtraction is removed.

### Origin Reset

`computeLayout` must produce coordinates starting at `y = 0`, `x = 0`:
- Remove `let y = Theme.pagePaddingTop` → start at `y = 0`.
- Remove `pagePaddingX` from `LayoutBlock.x` → start at `x = 0`.

The pagination layer adds margin offsets (`PageLine.x = margins.left`,
`PageLine.y = margins.top + currentY`), so the layout engine must output
margin-free coordinates to avoid double-offsetting.

### Full Pipeline

```
pageSetup → effective dimensions
         → contentWidth

computeLayout(blocks, ctx, contentWidth)
  → DocumentLayout (continuous line layout, unchanged logic)

paginateLayout(documentLayout, pageSetup)
  → PaginatedLayout (lines distributed across pages)

docCanvas.render(paginatedLayout, scrollY, cursor, selectionRects)
  → Canvas pixels (pages with gaps, shadows, centered)
```

## Store Changes

`DocStore` interface gains:

```typescript
getPageSetup(): PageSetup;
setPageSetup(setup: PageSetup): void;
```

`MemDocStore` implements these by reading/writing `document.pageSetup`.
`setPageSetup` pushes to undo stack like other mutations.

## Page setup UI

Originally a non-goal here ("deferred to frontend integration"). It shipped
as a modal dialog, `packages/frontend/src/app/docs/docs-page-setup-dialog.tsx`,
opened from a toolbar button (desktop) and the mobile overflow menu.

The dialog exposes exactly the three fields `PageSetup` carries — paper size
(the `PAPER_SIZES` presets), orientation, and the four margins — and nothing
else. Margins are entered in **inches**, which is how a word processor states
them; the model stores CSS px at 96 dpi, so the conversion is a factor of 96
and rounds only for display. A setup whose margins would leave no room for
content is refused before it is written, measured against the *effective*
page box so the check follows the orientation being picked rather than the
one already stored — the dialog disables **Apply** and says why, and
`writePageSetup` itself throws a `RangeError` rather than storing geometry
`paginateLayout` cannot lay out. The engine-side check is the load-bearing
one: it also covers the ruler drag and any programmatic caller, so the
invariant is stated once on the write instead of once per UI that respects
it. It refuses a content box below `MIN_CONTENT_PX` (and non-finite or
negative values); the ruler keeps a stricter 20 px in hand while dragging.

The dialog imports that same `MIN_CONTENT_PX` rather than re-stating the
floor as "> 0". A looser check there is not a friendlier dialog: Apply calls
a setter that *throws*, so any setup the dialog accepts and the assert
refuses is an uncaught `RangeError` out of a React event handler, which
unmounts the editor. The band between the two is only reachable when the
effective page box is fractional — the dialog rounds every typed margin to a
whole pixel — which is routine for geometry that arrived from a collaborator
or the CLI, since `resolvePageSetup` preserves any finite positive paper
dimension.

Apply is nonetheless defensive on top of that check, not instead of it:
`setPageSetup` is a public engine API whose floor moved once already, and the
dialog's check is a second implementation of it rather than a proof of
exhaustiveness. A throw is caught and shown verbatim in the same
`role="alert"` line the form validation uses, the dialog stays open, and
nothing is applied — the failure is surfaced, never swallowed.

Two `EditorAPI` members carry it:

```typescript
getPageSetup(): PageSetup;          // resolved against the defaults; a copy
setPageSetup(setup: PageSetup): void;
```

`setPageSetup` is not a thin pass-through to the store: a page-setup write
also needs `docStore.snapshot()` (so the change is one undo step),
`doc.refresh()`, layout invalidation and a repaint. That sequence already
existed for the ruler's margin drag, and both now share the single
`writePageSetup` path inside `initialize()` — there is no second way to write
a page setup.

## File Change Summary

| File | Change |
|------|--------|
| `packages/docs/src/model/types.ts` | `PageSetup`, `PageMargins`, `PaperSize`, presets, `Document.pageSetup` |
| `packages/docs/src/view/pagination.ts` | **New** — `paginateLayout()`, `PaginatedLayout`, `LayoutPage`, `PageLine` |
| `packages/docs/src/view/layout.ts` | Signature: `canvasWidth` → `contentWidth`, remove `pagePaddingX` usage |
| `packages/docs/src/view/doc-canvas.ts` | Page-based rendering with shadow, gap, background |
| `packages/docs/src/view/editor.ts` | Wire paginate step, pass `pageSetup` through pipeline |
| `packages/docs/src/view/theme.ts` | Remove `pagePaddingX/Top`, add page gap/shadow constants |
| `packages/docs/src/view/selection.ts` | Convert selection rects to page coordinates |
| `packages/docs/src/view/cursor.ts` | Minimal — `positionToPixel` returns page-aware coordinates |
| `packages/docs/src/store/store.ts` | `getPageSetup()`, `setPageSetup()` |
| `packages/docs/src/store/memory.ts` | Implement pageSetup in `MemDocStore` |

## Manual Page Break

### Data Model

`Block.type = 'page-break'` — a content-free block (empty `inlines`, same
pattern as `horizontal-rule`). No additional fields required.

```typescript
type BlockType = '...' | 'page-break';
```

`createBlock('page-break')` produces `{ id, type: 'page-break', inlines: [], style }`.

### Pagination Behavior

When `paginateLayout()` encounters a `page-break` block:

1. Add the page-break block's line to the current page (for rendering the
   visual indicator on the page where the break was inserted).
2. Call `startNewPage()` immediately after — the next block starts on a fresh
   page.

The marker line never opens a page itself: on a full page it hangs into the
bottom margin. So does the empty paragraph that ends a document after a table
with `cellLayout: 'hwp'`, which only gives the caret a place; see
[docs-hwp-import.md](docs-hwp-import.md). That line stays on the paper, and
opens a page when the margin is lower than the line. Once it has text, it starts a page
as any other line does. Its `PageLine` has `hangs`, which lets a single click
in the bottom margin reach it; a double-click still opens the footer.

If the page-break is at the very top of a page (nothing before it), it still
occupies one line on that page and the next block goes to the following page.

### Layout

`computeLayout()` treats `page-break` like `horizontal-rule`: a single
fixed-height line with no runs.

```
const PAGE_BREAK_HEIGHT = 20;
lines = [{ runs: [], y: 0, height: PAGE_BREAK_HEIGHT, width: availableWidth }];
```

### Rendering

Google Docs style — gray dashed line with centered "Page break" label:

- Dashed line: `setLineDash([4, 4])`, color `#ccc`, spanning content width.
- Center label: `"Page break"` in 9px gray text above the dashed line.
- Rendered in `doc-canvas.ts` alongside the `horizontal-rule` branch.

### Input

- **Ctrl+Enter** (⌘+Enter on Mac): split the current block at cursor, insert a
  `page-break` block between the two halves.
- **Backspace on page-break**: delete the page-break block (same as
  `horizontal-rule`).
- **Text input blocked**: non-editable block, cursor skips to adjacent block.
- **Arrow keys**: up/down through page-break selects it; further navigation
  moves to the neighboring block.

### Document Model

Reuses the `horizontal-rule` non-editable pattern in `document.ts`:

- `deleteBackward`: if current block is `page-break`, delete it.
- `setBlockType`: switching to `page-break` clears inlines.
- Merge prevention: cannot merge into or out of a `page-break` block.

### Yorkie Serialization

Block type attribute `'page-break'` stored in the Yorkie Tree node, following
the existing pattern for `horizontal-rule` and `table`.

## Table Row Splitting

See [tables/docs-table-row-splitting.md](tables/docs-table-row-splitting.md) for the full
design.

### Motivation

The original pagination treats table rows as atomic — a row is never split
across pages. This causes two problems when a row is tall (e.g. contains a
nested table, long text, or images):

1. The row is pushed to the next page, leaving large blank space on the
   previous page.
2. If the row exceeds page height, its content is clipped.

### Summary of Changes to Pagination

- `paginateLayout()` gains row-splitting logic: when a table row does not fit
  on the current page, the paginator walks each cell's content lines to find a
  safe split height (between atomic units — text lines or images).
  No line of any column may straddle it. Only a row taller than a page is
  cut through a line, when no such height lies in the lower half of the page.
- `PageLine` gains optional `rowSplitOffset` and `rowSplitHeight` fields. A
  split row produces two or more `PageLine` entries (one per page fragment)
  sharing the same `blockIndex + lineIndex`.
- Nested tables are handled recursively — a nested table row can itself be
  split, and its partial height feeds into the parent cell's split calculation.
- rowSpan/colSpan merged cells are not yet split-aware — they render correctly
  only when the merge owner row is on the same page. Full merged-cell splitting
  is a planned future enhancement.
- The fragment loop bounds itself: one row may claim at most
  `MAX_ROW_PAGE_SPAN` (200) fragments, the last of which takes whatever height
  is left. A row height is derived from peer-writable attributes, so without
  the bound an `Infinity` one never terminates. See
  [tables/docs-table-row-splitting.md](tables/docs-table-row-splitting.md)
  §1.5.

### Atomic Units

| Unit | Splittable? |
|------|-------------|
| Text line | No |
| Image block | No |
| Table row | Yes — between text lines / blocks inside cells |
| Nested-table row | Yes — recursively |

### Rendering

Each page fragment of a split row renders with:
- Clipped cell content (translated by `rowSplitOffset`)
- Full cell borders on both fragment top and bottom
- Cell background fill for the visible area only
- Recursive rendering for nested table fragments

## Risks and Mitigation

| Risk | Mitigation |
|------|-----------|
| Performance on large documents (many pages) | Viewport culling skips off-screen pages; layout is already O(lines) |
| Existing tests break from signature change | Update `computeLayout` call sites in tests to pass `contentWidth` |
| Coordinate mapping bugs at page boundaries | Comprehensive tests for clicks on margins, gaps, and page edges |
| Future header/footer integration | `LayoutPage` structure is extensible; header/footer regions can be added to page model |
| Row splitting correctness with merges | Start with simple cases; add merge-specific tests |
| Deep nesting performance | Cache split results per row; only recompute dirty rows |
